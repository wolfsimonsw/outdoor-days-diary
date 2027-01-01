// Turning one activity file (FIT/GPX/TCX/IGC from a Garmin or Suunto export,
// a folder of watch files, or the Garmin sync) into an activity of its day.
// Shared by routes/files.js (bulk import) and garmin.js (sync).
//
// An activity is skipped when
// - its external_id ('fit:<serial>:<created>', 'file:<sha1>', 'garmin:<id>')
//   was imported before (alreadyImported),
// - its FIT file id belongs to an activity or a track the user already has
//   (the same recording from an export and the sync: alreadyImported), or
// - a track of the user starts within two minutes of it (the same recording
//   imported from Strava or recorded twice: duplicates).
// Otherwise it joins the day of its date (a new day if there is none, with
// `source`), and its file becomes the activity's track.
const crypto = require('crypto');
const { db } = require('./db');
const store = require('./days-store');
const { suggestSport, probeTrack } = require('./parsers/track');
const { saveTrack, linkTrack } = require('./routes/tracks');
const { fillDay } = require('./place-guess');
const { diveFromFit } = require('./parsers/dive-log');
const diveImport = require('./dive-import');

const DUP_WINDOW_MS = 2 * 60 * 1000;

/** Local calendar date of an ISO time; offsetMin = minutes ahead of UTC. */
function dateAt(iso, offsetMin) {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return null;
  return new Date(t + (offsetMin || 0) * 60000).toISOString().slice(0, 10);
}

const isIndoor = (mapped) => !!store.SPORTS.find((s) => s.key === mapped?.sport)?.indoor;

function newReport() {
  return { imported: 0, daysCreated: 0, daysAdded: 0, tracks: 0, noGps: 0, alreadyImported: 0, duplicates: 0, skipped: 0, placesNamed: 0, summitsFound: 0, errors: [] };
}

/**
 * An importer for one user and one run. `source` is the days.source of new
 * days ('garmin' | 'suunto' | 'track'), `tz` the browser's
 * getTimezoneOffset() for files that don't carry their own offset.
 */
function createImporter(userId, { tz = 0 } = {}) {
  const report = newReport();
  const dayByDate = new Map();
  const hasExt = db.prepare('SELECT 1 FROM activities WHERE user_id = ? AND external_id = ?');
  const fitTrack = db.prepare("SELECT 1 FROM tracks WHERE user_id = ? AND activity_id IS NOT NULL AND json_extract(summary, '$.fit_key') = ? LIMIT 1");
  /** An activity of the user has this id, or a track with this FIT id. */
  const known = (id) => !!(id && (hasExt.get(userId, id) || (id.startsWith('fit:') && fitTrack.get(userId, id))));
  const findDay = db.prepare("SELECT id FROM days WHERE user_id = ? AND date = ? AND date_precision = 'day' ORDER BY id LIMIT 1");
  const nearTrack = db.prepare("SELECT id FROM tracks WHERE user_id = ? AND activity_id IS NOT NULL AND (start_time BETWEEN ? AND ? OR json_extract(summary, '$.rec_start') BETWEEN ? AND ?) LIMIT 1");
  const err = (label, msg) => { if (report.errors.length < 30) report.errors.push(`${label}: ${msg}`); };

  /** A track of the user starting within two minutes of `iso`? */
  function startsNear(...isos) {
    return isos.some((iso) => {
      const t = Date.parse(iso || '');
      if (!Number.isFinite(t)) return false;
      const from = new Date(t - DUP_WINDOW_MS).toISOString();
      const to = new Date(t + DUP_WINDOW_MS).toISOString();
      return !!nearTrack.get(userId, from, to, from, to);
    });
  }

  /**
   * Imports one file. Options:
   *   buf, filename          the file (may be gzipped)
   *   externalId             stable id; default: the FIT file id, else 'file:<sha1>'
   *   mapped                 { sport, type } chosen by the user, or null for the
   *                          device's own sport (suggestSport)
   *   skipIndoor             leave out activities that end up as an indoor sport
   *   hint                   extra label for the sport guess (Garmin's type, a name)
   *   name, description      go into the activity's notes (else the file's own
   *                          GPX name/desc or TCX notes)
   *   date                   the local date if known (Garmin's startTimeLocal)
   *   source                 days.source for a new day
   *   probe                  probeTrack() result, for files without GPS
   *   totals                 { start, elapsed_s, moving_s, distance_m, ascent_m,
   *                          label } when there is no file at all (Garmin manual entries)
   * Returns 'imported' | 'already' | 'duplicate' | 'skipped' | 'error'.
   */
  function add(o) {
    const label = o.name || o.filename || o.externalId || '?';
    let externalId = o.externalId || o.probe?.fitKey || (o.buf ? `file:${crypto.createHash('sha1').update(o.buf).digest('hex').slice(0, 20)}` : null);
    if (known(externalId) || (o.probe?.fitKey && known(o.probe.fitKey))) { report.alreadyImported++; return 'already'; }

    let track = null;
    let noGps = false;
    if (o.buf) {
      try {
        track = saveTrack(userId, o.filename || 'track', o.buf, { tz, hint: o.hint || '', fileTz: true });
      } catch (e) {
        if (e.code === 'no_gps') noGps = true;
        else if (e.code === 'not_activity') { report.skipped++; return 'skipped'; }
        else { err(label, e.message); return 'error'; }
      }
    }
    const dropTrack = () => {
      if (!track) return;
      db.prepare('DELETE FROM tracks WHERE id = ? AND activity_id IS NULL').run(track.id);
      store.deleteTrackFiles([track]);
      track = null;
    };
    // the FIT id is known only now for a file that wasn't probed (Garmin sync)
    if (track?.fit_key && known(track.fit_key)) {
      dropTrack();
      report.alreadyImported++;
      return 'already';
    }
    if (!o.externalId && track?.fit_key) externalId = track.fit_key;

    const p = o.probe || {};
    const t = o.totals || {};
    const start = track?.start_time || p.start || t.start || null;
    if (track && startsNear(track.start_time, track.rec_start)) { dropTrack(); report.duplicates++; return 'duplicate'; }

    // no position and no sport label (Sports Tracker's GPX twin of an indoor
    // session: every point 0°/0°, no <type>): nothing to import – it would
    // only become a guessed "ski tour" next to the real FIT activity
    if (!o.mapped && !track && !o.totals && !(p.label || o.hint)) {
      let label = null;
      if (!o.probe && o.buf) { try { label = probeTrack(o.filename || 'track', o.buf).label; } catch { /* unreadable: decided below */ } }
      if (!label) { report.skipped++; return 'skipped'; }
    }

    let mapped = o.mapped || null;
    if (!mapped) {
      if (track) mapped = { sport: track.suggested_sport, type: track.suggested_type };
      else {
        const labels = [p.label || t.label || '', o.hint || ''];
        mapped = suggestSport(labels, p.format || 'fit', { start_time: start, ascent_m: null, descent_m: null, climb_rate: null });
      }
    }
    if (o.skipIndoor && isIndoor(mapped)) { dropTrack(); report.skipped++; return 'skipped'; }

    // a dive computer's FIT file: depth, water temperature and the depth
    // profile come from all its records – most have no GPS at all (no_gps:
    // no track), a Descent only at the surface (the track's depth is shallow)
    let dive = null;
    if (mapped.sport === 'diving' && o.buf) {
      try { dive = diveFromFit(o.buf, { tz }); } catch { dive = null; }
    }

    const offset = p.utcOffsetMin ?? track?.utc_offset_min;
    const date = o.date || track?.local_date || (offset != null ? dateAt(start, offset) : dateAt(start, -tz)) || dive?.start_local?.slice(0, 10);
    if (!date) { dropTrack(); err(label, 'kein Datum'); return 'error'; }

    // the same dive from a dive log (UDDF, Subsurface) already there: only its
    // empty fields are filled, the track (if any) joins it
    const twin = dive ? diveImport.findTwin(userId, dive, { tz }) : null;
    if (twin) {
      try {
        db.transaction(() => {
          const hasTracks = !!track || !!db.prepare('SELECT 1 FROM tracks WHERE activity_id = ?').get(twin.id);
          const { row, fields } = diveImport.mergeDive(twin, dive, { hasTracks });
          if (!twin.external_id && externalId && !known(externalId)) { row.external_id = externalId; fields.push('external_id'); }
          if (fields.length) store.updateActivity(twin.id, row);
          diveImport.saveProfile(twin.id, dive);
          if (track) { linkTrack(track.id, twin.id); report.tracks++; } else store.touchDay(twin.day_id);
        })();
      } catch (e) {
        dropTrack();
        err(label, e.message);
        return 'error';
      }
      report.duplicates++;
      return 'duplicate';
    }

    let dayId;
    try {
      db.transaction(() => {
        dayId = dayByDate.get(date) || findDay.get(userId, date)?.id;
        // the title and description: given (Strava, Garmin), else the file's own (GPX name/desc, TCX notes)
        const own = track || o.probe || {};
        const note = store.trackNote(o.name || own.name, o.description || own.desc);
        if (!dayId) {
          const day = store.normalizeDay({ date });
          day.source = o.source || 'track';
          dayId = store.insertDay(userId, day);
          report.daysCreated++;
        } else if (!dayByDate.has(date)) report.daysAdded++;
        dayByDate.set(date, dayId);
        const num = (v, max) => (v != null && Number.isFinite(Number(v)) && v >= 0 && v <= max ? Math.round(v) : null);
        const act = store.normalizeActivity({
          sport: mapped.sport,
          type: mapped.type,
          distance_m: track ? null : num(p.distance_m ?? t.distance_m, 2000000),
          duration_s: track ? null : num(p.moving_s ?? t.moving_s ?? p.elapsed_s ?? t.elapsed_s, 30 * 86400),
          vertical_m: track || store.isAssisted(mapped) ? null : num(p.ascent_m ?? t.ascent_m, 20000),
          notes: note, // the recording's name and description belong to this activity
          ...(dive ? diveImport.fitDiveFields(dive, mapped.type, { withTrack: !!track }) : {}),
        });
        const pos = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM activities WHERE day_id = ?').get(dayId).p;
        const actId = store.insertActivity(userId, dayId, { ...act, position: pos, external_id: externalId });
        if (dive) diveImport.saveProfile(actId, dive);
        if (track) { linkTrack(track.id, actId); report.tracks++; } else store.touchDay(dayId);
      })();
    } catch (e) {
      dropTrack();
      err(label, e.message);
      return 'error';
    }
    // an empty place and empty summits from the track (place-guess.js)
    const filled = fillDay(userId, dayId);
    if (filled.location) report.placesNamed++;
    report.summitsFound += filled.summits;
    if (noGps) report.noGps++;
    report.imported++;
    return 'imported';
  }

  return { add, report, startsNear };
}

module.exports = { createImporter, isIndoor, dateAt, newReport };
