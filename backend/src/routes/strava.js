// Bulk import of Strava's account export (see parsers/strava.js).
//   POST /api/import/strava?tz=…   the ZIP as raw body, streamed to disk and kept for two hours,
//        answered with a preview per Strava activity type and a token
//   POST /api/import/strava/:token  { skip: ['Workout', …], tz } -> imports
// Every Strava activity becomes an activity of the day it happened on (in
// the browser's time zone): an existing day of that date gets it added, else
// a new day is made (source 'strava'). The original file becomes its track.
// Activities already imported (external_id 'strava:<id>') or whose track
// starts at the same time as one the user already has are skipped, so
// running the import again only adds what is new.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { db, DATA_DIR } = require('../db');
const { requireAuth } = require('../auth');
const store = require('../days-store');
const gearStore = require('../gear');
const { readStravaExport, mapStravaType } = require('../parsers/strava');
const { saveTrack, linkTrack } = require('./tracks');
const { fillDay } = require('../place-guess');

const router = express.Router();
router.use(requireAuth);

const TMP_DIR = path.join(DATA_DIR, 'tmp');
const KEEP_MS = 2 * 3600 * 1000;
const MAX_UPLOAD = 1024 ** 3; // 1 GB
const tmpFile = (userId, token) => path.join(TMP_DIR, `strava-${userId}-${token}.zip`);
const pause = () => new Promise((resolve) => setImmediate(resolve));

// Keep this much free on the data disk (a Pi's SD card fills up fast: an
// export ZIP plus the inner ZIPs unpacked next to it is about twice its size).
const SPARE = 200 * 1024 ** 2;
function freeBytes(dir) {
  try { const s = fs.statfsSync(dir); return s.bavail * s.bsize; } catch { return Infinity; }
}
function noSpace() {
  const err = new Error('Not enough free disk space for this upload');
  err.httpStatus = 507; err.code = 'no_space';
  return err;
}

/** Writes the request body to `file` (never all in memory); resolves to its size. */
function saveUpload(req, file, max = MAX_UPLOAD) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let failed = false;
    const dir = path.dirname(file);
    const announced = Number(req.get('content-length')) || 0;
    if (announced && freeBytes(dir) < announced * 2 + SPARE) { req.resume(); reject(noSpace()); return; }
    let checkedAt = 0;
    const out = fs.createWriteStream(file);
    const fail = (err) => {
      if (failed) return;
      failed = true;
      req.unpipe(out);
      out.destroy();
      fs.rm(file, { force: true }, () => reject(err));
    };
    req.on('data', (chunk) => {
      size += chunk.length;
      // unknown size (or the disk fills meanwhile): look again every 64 MB
      if (size - checkedAt > 64 * 1024 ** 2) {
        checkedAt = size;
        if (freeBytes(dir) < SPARE) { req.resume(); fail(noSpace()); return; }
      }
      if (size > max) {
        const err = new Error('File too large');
        err.type = 'entity.too.large';
        req.resume(); // drain the rest so the answer can be sent
        fail(err);
      }
    });
    req.on('error', fail);
    out.on('error', fail);
    out.on('finish', () => { if (!failed) resolve(size); });
    req.pipe(out);
  });
}

function cleanupUploads() {
  if (!fs.existsSync(TMP_DIR)) return;
  for (const f of fs.readdirSync(TMP_DIR)) {
    const p = path.join(TMP_DIR, f);
    // files of the Strava import, folders of the bulk import (routes/files.js)
    try { if (Date.now() - fs.statSync(p).mtimeMs > KEEP_MS) fs.rmSync(p, { force: true, recursive: true }); } catch { /* gone already */ }
  }
}

/** Local calendar date of an ISO time, given the browser's getTimezoneOffset(). */
function localDate(iso, tz) {
  if (!iso) return null;
  return new Date(Date.parse(iso) - (tz || 0) * 60000).toISOString().slice(0, 10);
}

function preview(userId, activities) {
  const done = new Set(db.prepare("SELECT external_id FROM activities WHERE user_id = ? AND external_id LIKE 'strava:%'").all(userId).map((r) => r.external_id));
  const byType = new Map();
  // what the Strava type itself becomes; flights found by their name are
  // counted apart (flightsByName) and have their own checkbox
  for (const a of activities) {
    let e = byType.get(a.type);
    if (!e) {
      const mapped = mapStravaType(a.type, '');
      // indoor types (sport "fitness") start as "don't import" in the UI
      e = { type: a.type, count: 0, withFile: 0, imported: 0, mapped, indoor: !!(mapped && store.SPORTS.find((x) => x.key === mapped.sport)?.indoor) };
    }
    e.count++;
    if (a.file) e.withFile++;
    if (done.has(`strava:${a.id}`)) e.imported++;
    byType.set(a.type, e);
  }
  const starts = activities.map((a) => a.start).filter(Boolean).sort();
  return {
    total: activities.length,
    withFile: activities.filter((a) => a.file).length,
    imported: activities.filter((a) => done.has(`strava:${a.id}`)).length,
    flightsByName: activities.filter((a) => a.mapped?.sport === 'paragliding').length,
    from: starts[0] || null,
    to: starts[starts.length - 1] || null,
    types: [...byType.values()].sort((a, b) => b.count - a.count),
  };
}

router.post('/', async (req, res, next) => {
  cleanupUploads();
  fs.mkdirSync(TMP_DIR, { recursive: true });
  const token = crypto.randomBytes(12).toString('hex');
  const file = tmpFile(req.user.id, token);
  let parsed;
  try {
    const size = await saveUpload(req, file);
    if (!size) {
      fs.rmSync(file, { force: true });
      return res.status(400).json({ error: 'Empty upload', code: 'empty' });
    }
  } catch (e) {
    return next(e);
  }
  try {
    parsed = readStravaExport(file);
    parsed.close();
  } catch (e) {
    fs.rmSync(file, { force: true });
    return res.status(400).json({ error: e.message, code: 'bad_file' });
  }
  res.json({ token, ...preview(req.user.id, parsed.activities) });
});

router.post('/:token', express.json(), (req, res, next) => {
  runImport(req, res).catch(next);
});

/** The user's mapping { "<Strava type>": "sport:type" }; throws InputError for unknown pairs. */
function mapFrom(body) {
  const map = new Map();
  for (const [k, v] of Object.entries(body?.map && typeof body.map === 'object' ? body.map : {})) {
    const [sport, type] = String(v).split(':');
    const def = store.SPORTS.find((x) => x.key === sport);
    if (!def || !def.types.some((x) => x.key === type)) throw new store.InputError(`Unknown sport/type in map: ${v}`);
    map.set(k, { sport, type });
  }
  return map;
}

async function runImport(req, res) {
  if (!/^[0-9a-f]{24}$/.test(req.params.token)) return res.status(404).json({ error: 'Not found' });
  const map = mapFrom(req.body); // before claiming: a bad request leaves the upload usable
  const upload = tmpFile(req.user.id, req.params.token);
  // claim the upload first: the token is single use, also when two imports race
  const file = `${upload}.importing`;
  try { fs.renameSync(upload, file); } catch { return res.status(404).json({ error: 'Upload expired', code: 'expired' }); }
  const now = new Date();
  fs.utimesSync(file, now, now); // the hourly cleanup goes by age: a long import starts its clock now
  let exp;
  try { exp = readStravaExport(file); } catch (e) { fs.rmSync(file, { force: true }); throw e; }
  try {
    await importActivities(req, res, exp, map);
  } finally {
    exp.close();
    fs.rmSync(file, { force: true });
  }
}

async function importActivities(req, res, { activities, readFile }, map) {
  const skip = new Set(Array.isArray(req.body?.skip) ? req.body.skip.map(String) : []);
  const remap = req.body?.remap === true;
  /** Where an activity goes, or null to leave it out. Flights spotted by
      name win over their type unless "__flights__" is skipped. */
  const target = (a) => {
    if (a.mapped?.sport === 'paragliding' && !skip.has('__flights__')) return a.mapped;
    if (skip.has(a.type)) return null;
    return map.get(a.type) || mapStravaType(a.type, '') || { sport: 'other', type: 'other' };
  };
  const tz = Number.isFinite(Number(req.body?.tz)) ? Number(req.body.tz) : 0;
  const userId = req.user.id;
  const done = new Set(db.prepare("SELECT external_id FROM activities WHERE user_id = ? AND external_id LIKE 'strava:%'").all(userId).map((r) => r.external_id));
  const report = { imported: 0, daysCreated: 0, daysAdded: 0, tracks: 0, noGps: 0, alreadyImported: 0, remapped: 0, duplicates: 0, skipped: 0, errors: [] };
  const existingByExt = db.prepare("SELECT * FROM activities WHERE user_id = ? AND external_id = ?");
  const dayByDate = new Map();
  const findDay = db.prepare("SELECT id FROM days WHERE user_id = ? AND date = ? AND date_precision = 'day' ORDER BY id LIMIT 1");
  const sameTrack = db.prepare('SELECT id, activity_id FROM tracks WHERE user_id = ? AND start_time = ? AND activity_id IS NOT NULL LIMIT 1');

  let n = 0;
  for (const a of [...activities].sort((x, y) => String(x.start).localeCompare(String(y.start)))) {
    // a big export takes minutes: let other requests through now and then
    if (++n % 25 === 0) await pause();
    const mapped = target(a);
    // Strava's gear (by name; a new name becomes a gear item) is linked – also
    // to activities imported before, and to a watch twin: it only adds links
    const gearId = () => (a.gear ? gearStore.gearByName(userId, a.gear, mapped?.sport) : null);
    const linkGear = (activityId) => {
      const g = gearId();
      if (g && !gearStore.gearOfActivity(activityId).includes(g)) { gearStore.addActivityGear(activityId, [g]); report.gearLinked = (report.gearLinked || 0) + 1; }
    };
    if (done.has(`strava:${a.id}`)) {
      report.alreadyImported++;
      if (a.gear) {
        const ex = existingByExt.get(userId, `strava:${a.id}`);
        if (ex) linkGear(ex.id);
      }
      if (remap && mapped) {
        const ex = existingByExt.get(userId, `strava:${a.id}`);
        if (ex && (ex.sport !== mapped.sport || ex.type !== mapped.type)) {
          try {
            db.transaction(() => {
              const act = store.normalizeActivity({ sport: mapped.sport, type: mapped.type }, ex);
              if (store.isAssisted(mapped)) act.vertical_m = null;
              else if (act.vertical_m == null && a.elevation_m != null && a.elevation_m <= 20000) act.vertical_m = Math.round(a.elevation_m);
              store.updateActivity(ex.id, act);
              store.fillActivityFromTracks(ex.id);
              store.pinDayToTrack(ex.day_id);
              store.touchDay(ex.day_id);
            })();
            report.remapped++;
          } catch (e) {
            if (report.errors.length < 30) report.errors.push(`${a.name || a.id}: ${e.message}`);
          }
        }
      }
      continue;
    }
    if (!mapped) { report.skipped++; continue; }
    let track = null;
    if (a.file) {
      try {
        track = saveTrack(userId, path.basename(a.file), readFile(a.file), { tz, hint: `${a.type} ${a.name}` });
      } catch (e) {
        // indoor sessions (treadmill, strength …) have a file without positions:
        // imported without a track, not an error
        if (e.code === 'no_gps') report.noGps++;
        else if (report.errors.length < 30) report.errors.push(`${a.name || a.id} (${path.basename(a.file)}): ${e.message}`);
      }
    }
    const twin = track?.start_time ? sameTrack.get(userId, track.start_time) : null;
    if (twin) {
      db.prepare('DELETE FROM tracks WHERE id = ?').run(track.id);
      store.deleteTrackFiles([track]);
      // the same recording came in from the watch already: it keeps its data
      // and gets Strava's name and description (once) and, if it has none, the Strava id
      const note = [a.name, a.description].filter(Boolean).join('\n');
      const ex = db.prepare('SELECT * FROM activities WHERE id = ?').get(twin.activity_id);
      if (ex && ((note && !(ex.notes || '').includes(note)) || !ex.external_id)) {
        store.updateActivity(ex.id, {
          ...ex,
          details: JSON.parse(ex.details || '{}'),
          notes: note && !(ex.notes || '').includes(note) ? [ex.notes, note].filter(Boolean).join('\n\n').slice(0, 5000) : ex.notes,
          external_id: ex.external_id || `strava:${a.id}`,
        });
        report.merged = (report.merged || 0) + 1;
      }
      if (ex) linkGear(ex.id);
      report.duplicates++;
      continue;
    }
    const date = track?.local_date || localDate(a.start, tz);
    if (!date) {
      if (report.errors.length < 30) report.errors.push(`${a.name || a.id}: kein Datum`);
      continue;
    }
    try {
      db.transaction(() => {
        let dayId = dayByDate.get(date) || findDay.get(userId, date)?.id;
        const note = [a.name, a.description].filter(Boolean).join('\n');
        if (!dayId) {
          const day = store.normalizeDay({ date });
          day.source = 'strava';
          dayId = store.insertDay(userId, day);
          report.daysCreated++;
        } else if (!dayByDate.has(date)) report.daysAdded++;
        dayByDate.set(date, dayId);
        const act = store.normalizeActivity({
          sport: mapped.sport,
          type: mapped.type,
          distance_m: a.distance_m != null && a.distance_m <= 2000000 ? a.distance_m : null,
          duration_s: a.moving_s || a.elapsed_s || null,
          vertical_m: a.elevation_m != null && a.elevation_m <= 20000 && !store.isAssisted(mapped) ? Math.round(a.elevation_m) : null,
          notes: note, // Strava's name and description belong to this activity
        });
        const pos = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM activities WHERE day_id = ?').get(dayId).p;
        const g = gearId();
        const actId = store.insertActivity(userId, dayId, { ...act, position: pos, external_id: `strava:${a.id}` }, g ? [g] : undefined);
        if (g) report.gearLinked = (report.gearLinked || 0) + 1;
        if (track) { linkTrack(track.id, actId); report.tracks++; } else store.pinDayToTrack(dayId);
      })();
      fillDay(userId, dayByDate.get(date)); // empty place and summits from the track
      report.imported++;
    } catch (e) {
      if (track && db.prepare('DELETE FROM tracks WHERE id = ? AND activity_id IS NULL').run(track.id).changes) store.deleteTrackFiles([track]);
      if (report.errors.length < 30) report.errors.push(`${a.name || a.id}: ${e.message}`);
    }
  }
  res.json(report);
}

module.exports = router;
module.exports.cleanupUploads = cleanupUploads;
module.exports.saveUpload = saveUpload;
module.exports.TMP_DIR = TMP_DIR;
