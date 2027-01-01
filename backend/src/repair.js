// One-off repairs of stored data, run on every start (each finds nothing
// once done, so a second run changes nothing).
//
// Null Island (1.0.11): imports before 1.0.11 took 0°/0° positions, which
// some indoor recordings write instead of none, as real track points. Days
// were pinned in the Gulf of Guinea, and FIT files that are no activity at
// all (device, sport profile, monitoring …) were imported as activities.
// Every stored track with a 0/0 point is read again from its original file:
//   - still a track            -> summary, points, preview and bbox renewed
//   - no position left         -> the track goes; its activity stays if the
//                                 file names a sport (an indoor FIT session)
//   - no sport and no position -> (Sports Tracker's GPX twin of an indoor
//     or no activity file at all  session, a device file) the track goes, and
//                                 the activity too if it came from an import
//                                 and has no other track (and the day, if
//                                 nothing is left on it)
// Then the days concerned get their pin again from their tracks. A place
// name that the place guess spread over several 0/0 days (another day
// "within 2 km" of 0/0) is cleared on the days left without a track.
const fs = require('fs');
const { db } = require('./db');
const store = require('./days-store');
const { processTrack, probeTrack, liftShare } = require('./parsers/track');

function repairNullIsland() {
  const rows = db.prepare(
    `SELECT id, user_id, activity_id, day_id, filename, format, summary FROM tracks
     WHERE points LIKE '%[0,0,%' OR (json_extract(summary, '$.start_lat') = 0 AND json_extract(summary, '$.start_lon') = 0)`,
  ).all();
  if (!rows.length) return { renewed: 0, tracksRemoved: 0, activitiesRemoved: 0, daysRemoved: 0, placesCleared: 0, missing: 0 };
  const out = { renewed: 0, tracksRemoved: 0, activitiesRemoved: 0, daysRemoved: 0, placesCleared: 0, missing: 0 };
  const days = new Set();
  // days pinned at 0/0 now, and how many of them share each place name
  const nullDays = db.prepare("SELECT id, location FROM days WHERE coord_source = 'track' AND lat BETWEEN -0.00001 AND 0.00001 AND lon BETWEEN -0.00001 AND 0.00001").all();
  const shared = new Map();
  for (const d of nullDays) if (d.location) shared.set(d.location, (shared.get(d.location) || 0) + 1);
  const dropActivity = (t) => {
    const a = t.activity_id ? db.prepare('SELECT id, external_id FROM activities WHERE id = ?').get(t.activity_id) : null;
    const imported = a && /^(fit|file|garmin):/.test(a.external_id || '');
    const otherTracks = a && db.prepare('SELECT 1 FROM tracks WHERE activity_id = ? LIMIT 1').get(a.id);
    if (imported && !otherTracks) {
      db.prepare('DELETE FROM activities WHERE id = ?').run(a.id);
      out.activitiesRemoved++;
    }
  };
  const dropTrack = (t) => {
    db.prepare('DELETE FROM tracks WHERE id = ?').run(t.id);
    store.deleteTrackFiles([t]);
    out.tracksRemoved++;
  };
  for (const t of rows) {
    let buf;
    try { buf = fs.readFileSync(store.trackFile(t)); } catch { out.missing++; continue; }
    if (t.day_id) days.add(t.day_id);
    let parsed;
    try {
      parsed = processTrack(t.filename || `track.${t.format}`, buf);
    } catch (e) {
      if (e.code === 'no_gps') {
        let label = null;
        try { label = probeTrack(t.filename || `track.${t.format}`, buf).label; } catch { /* no label */ }
        dropTrack(t);
        if (!label) dropActivity(t);
        continue;
      }
      if (e.code !== 'not_activity') { console.error(`[repair] track ${t.id}: ${e.message}`); continue; }
      dropTrack(t);
      dropActivity(t);
      continue;
    }
    const old = JSON.parse(t.summary || '{}');
    const summary = { ...parsed.summary, local_date: old.local_date };
    db.prepare('UPDATE tracks SET summary = ?, points = ?, preview = ?, bbox = ?, start_time = ? WHERE id = ?')
      .run(JSON.stringify(summary), JSON.stringify(parsed.points), JSON.stringify(parsed.preview), JSON.stringify(parsed.bbox), summary.start_time, t.id);
    out.renewed++;
  }
  for (const id of days) {
    const left = db.prepare('SELECT COUNT(*) AS n FROM activities WHERE day_id = ?').get(id).n;
    const day = db.prepare('SELECT source FROM days WHERE id = ?').get(id);
    if (!day) continue;
    if (!left && day.source !== 'manual') {
      db.prepare('DELETE FROM days WHERE id = ?').run(id);
      out.daysRemoved++;
      continue;
    }
    // positions close the gaps the deleted activities left
    db.prepare('SELECT id FROM activities WHERE day_id = ? ORDER BY position, id').all(id)
      .forEach((a, i) => db.prepare('UPDATE activities SET position = ? WHERE id = ?').run(i, a.id));
    const before = nullDays.find((d) => d.id === id);
    const hasTrack = db.prepare('SELECT 1 FROM tracks WHERE day_id = ? LIMIT 1').get(id);
    if (before && !hasTrack && before.location && shared.get(before.location) > 1) {
      db.prepare("UPDATE days SET location = '' WHERE id = ?").run(id);
      db.prepare('UPDATE activities SET location = NULL WHERE day_id = ? AND lower(trim(location)) = lower(trim(?))').run(id, before.location);
      out.placesCleared++;
    }
    store.pinDayToTrack(id);
  }
  console.log(`[repair] 0°/0° tracks: ${JSON.stringify(out)}`);
  return out;
}

// GPX twins (1.0.11): Sports Tracker exports every recording as FIT and as
// GPX. Imported in separate runs, the GPX (it names no sport) became a
// second, guessed activity ("Laufen + Skitour"), as the FIT track starts
// at the GPS fix, minutes after the recording. A GPX/TCX track without a
// sport that covers the same time as a FIT track of the same day (80 % of
// the shorter one) goes, with its activity if that came from an import.
function repairGpxTwins() {
  const rows = db.prepare(
    `SELECT t.id, t.activity_id, t.day_id, t.filename, t.format, t.summary FROM tracks t
     WHERE t.format IN ('gpx', 'tcx') AND t.day_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM tracks f WHERE f.day_id = t.day_id AND f.id != t.id AND f.format = 'fit')`,
  ).all();
  const out = { tracksRemoved: 0, activitiesRemoved: 0 };
  const span = (s) => [Date.parse(s.start_time || ''), Date.parse(s.end_time || '')];
  const days = new Set();
  for (const g of rows) {
    const [a0, a1] = span(JSON.parse(g.summary || '{}'));
    if (!Number.isFinite(a0) || !Number.isFinite(a1) || a1 <= a0) continue;
    const fits = db.prepare("SELECT summary FROM tracks WHERE day_id = ? AND format = 'fit' AND id != ?").all(g.day_id, g.id);
    const twin = fits.some((f) => {
      const [b0, b1] = span(JSON.parse(f.summary || '{}'));
      if (!Number.isFinite(b0) || !Number.isFinite(b1) || b1 <= b0) return false;
      return Math.min(a1, b1) - Math.max(a0, b0) >= 0.8 * Math.min(a1 - a0, b1 - b0);
    });
    if (!twin) continue;
    let label = 'unknown';
    try { label = probeTrack(g.filename || `track.${g.format}`, fs.readFileSync(store.trackFile(g))).label; } catch { /* file gone or unreadable: keep */ }
    if (label) continue;
    db.prepare('DELETE FROM tracks WHERE id = ?').run(g.id);
    store.deleteTrackFiles([g]);
    out.tracksRemoved++;
    const a = g.activity_id ? db.prepare('SELECT id, external_id FROM activities WHERE id = ?').get(g.activity_id) : null;
    if (a && /^(fit|file|garmin):/.test(a.external_id || '') && !db.prepare('SELECT 1 FROM tracks WHERE activity_id = ? LIMIT 1').get(a.id)) {
      db.prepare('DELETE FROM activities WHERE id = ?').run(a.id);
      out.activitiesRemoved++;
    }
    days.add(g.day_id);
  }
  for (const id of days) {
    db.prepare('SELECT id FROM activities WHERE day_id = ? ORDER BY position, id').all(id)
      .forEach((a, i) => db.prepare('UPDATE activities SET position = ? WHERE id = ?').run(i, a.id));
    store.pinDayToTrack(id);
  }
  if (out.tracksRemoved) console.log(`[repair] GPX twins: ${JSON.stringify(out)}`);
  return out;
}

/**
 * Lift and piste distance (1.1.9) for tracks stored before: from the stored
 * points ([lat, lon, ele, sec, hr, metres]). Tracks without elevation get
 * JSON null, so each track is looked at once.
 */
function repairLiftDistance() {
  // ids first, then one track's points at a time (all at once is too much for a Pi)
  const ids = db.prepare("SELECT id FROM tracks WHERE json_type(summary, '$.lift_m') IS NULL").pluck().all();
  const one = db.prepare('SELECT id, summary, points FROM tracks WHERE id = ?');
  const upd = db.prepare('UPDATE tracks SET summary = ? WHERE id = ?');
  let done = 0;
  for (const id of ids) {
    const r = one.get(id);
    const sum = JSON.parse(r.summary);
    let pts = [];
    try { pts = JSON.parse(r.points || '[]'); } catch { /* keep empty */ }
    const share = pts.length > 1 && pts.every((p) => Number.isFinite(p[5])) ? liftShare(pts.map((p) => p[2] ?? null), pts.map((p) => p[5])) : null;
    if (share != null && sum.distance_m) {
      sum.lift_m = Math.round(share * sum.distance_m);
      sum.piste_m = sum.distance_m - sum.lift_m;
      done++;
    } else { sum.lift_m = null; sum.piste_m = null; }
    upd.run(JSON.stringify(sum), r.id);
  }
  return { tracks: ids.length, withElevation: done };
}

/**
 * 1.2.9: ski and splitboard tours have no place of their own any more – their
 * place is their first summit. A tour's earlier place joins its summits (the
 * user's call: "merge the Ort into Summit / Ziel"), then the place is set to
 * the first summit. Finds nothing once done: afterwards every such tour's
 * place equals its first summit.
 */
function repairTourPlaces() {
  const store = require('./days-store');
  const rows = db.prepare(`SELECT id, day_id, location, details FROM activities
    WHERE sport = 'ski' AND type IN ('tour', 'splitboard') AND (trim(COALESCE(location, '')) != '' OR details LIKE '%"summit"%')`).all();
  const days = new Set();
  for (const a of rows) {
    const d = (() => { try { return JSON.parse(a.details || '{}'); } catch { return {}; } })();
    const list = store.splitList(d.summit);
    const loc = String(a.location || '').trim();
    if ((list[0] || '') === loc) continue; // done
    if (loc && !list.some((x) => x.toLowerCase() === loc.toLowerCase())) list.push(loc.slice(0, 120));
    while (list.length > 1 && list.join(store.LIST_SEP).length > 400) list.pop();
    if (list.length) d.summit = list.join(store.LIST_SEP);
    db.prepare('UPDATE activities SET location = ?, details = ? WHERE id = ?').run(list[0], JSON.stringify(d), a.id);
    days.add(a.day_id);
  }
  for (const id of days) store.syncDay(id); // not touchDay: an Excel day must not count as edited (re-import)
  if (days.size) console.log(`[repair] ski tours: place merged into the summits on ${days.size} day(s)`);
}

module.exports = { repairTourPlaces: db.transaction(repairTourPlaces), repairNullIsland: db.transaction(repairNullIsland), repairGpxTwins: db.transaction(repairGpxTwins), repairLiftDistance: db.transaction(repairLiftDistance) };
