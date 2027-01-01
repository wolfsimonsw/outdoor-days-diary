// GPS tracks from the watch or vario (.fit / .gpx / .igc / .tcx, also gzipped).
//   POST /api/tracks?filename=…&tz=…   raw file body -> parsed, stored unattached,
//        answered with its summary and the user's days on the same date
//   POST /api/tracks/:id/attach   one of
//        { activityId }                          to an existing activity
//        { dayId, activity: { sport, type } }    as a new activity of an existing day
//        { day: {...}, activity: {...} }         as a new day with one activity
//   GET  /api/tracks/previews           light lines of all tracks, for the map
//   GET  /api/tracks/:id                full points, for the day map/profile
//   GET  /api/tracks/:id/file           the original file (unpacked)
//   DELETE /api/tracks/:id
const fs = require('fs');
const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../auth');
const store = require('../days-store');
const family = require('../family');
const { processTrack } = require('../parsers/track');
const { fillDay } = require('../place-guess');

const router = express.Router();
router.use(requireAuth);

function ownTrack(req, res) {
  const t = db.prepare('SELECT * FROM tracks WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!t) res.status(404).json({ error: 'Not found' });
  return t;
}

/** A track the user may read: their own, or the original's of a family copy (family.js). */
function readableTrack(req, res) {
  const t = db.prepare('SELECT * FROM tracks WHERE id = ?').get(req.params.id);
  if (!family.canReadTrack(req.user.id, t)) { res.status(404).json({ error: 'Not found' }); return null; }
  return t;
}

/** Local calendar date of an ISO time, given the browser's getTimezoneOffset(). */
function localDate(iso, tzOffsetMin) {
  if (!iso) return null;
  const d = new Date(Date.parse(iso) - (tzOffsetMin || 0) * 60000);
  return d.toISOString().slice(0, 10);
}

/**
 * Parses a track file and stores it unattached. Throws (German parser
 * message) for files that are not tracks. `hint` helps the sport guess.
 */
function saveTrack(userId, filename, buf, { tz = 0, hint = '', fileTz = false } = {}) {
  const parsed = processTrack(String(filename || 'track').slice(0, 200), buf, hint);
  const { summary, points, preview, bbox } = parsed;
  // fileTz: a FIT file's own UTC offset (activity message) wins over the
  // browser's, so a day abroad or across a DST change gets its own date
  const off = fileTz && summary.utc_offset_min != null ? -summary.utc_offset_min : tz;
  summary.local_date = localDate(summary.start_time, off);
  const info = db.prepare(
    `INSERT INTO tracks (user_id, filename, format, summary, points, preview, bbox, start_time)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(userId, parsed.filename, summary.format, JSON.stringify(summary), JSON.stringify(points),
    JSON.stringify(preview), JSON.stringify(bbox), summary.start_time);
  const id = info.lastInsertRowid;
  fs.writeFileSync(store.trackFile({ id, format: summary.format }), parsed.file);
  return { id, filename: parsed.filename, format: summary.format, bbox, preview, ...summary };
}

/** Links a stored track to an activity, fills the activity's totals and the day's pin. */
function linkTrack(trackId, activityId) {
  const a = db.prepare('SELECT id, day_id FROM activities WHERE id = ?').get(activityId);
  const before = store.currentTrackTotals(a.id); // what the tracks there already gave: updated, not frozen
  db.prepare('UPDATE tracks SET activity_id = ?, day_id = ? WHERE id = ?').run(a.id, a.day_id, trackId);
  store.fillActivityFromTracks(a.id, { before });
  store.pinDayToTrack(a.day_id);
  store.touchDay(a.day_id);
}

router.post('/', express.raw({ type: () => true, limit: '60mb' }), (req, res) => {
  if (!req.body?.length) return res.status(400).json({ error: 'Empty upload', code: 'empty' });
  const tz = Number(req.query.tz);
  let track;
  try {
    track = saveTrack(req.user.id, req.query.filename, req.body, { tz: Number.isFinite(tz) ? tz : 0 });
  } catch (e) {
    return res.status(400).json({ error: e.message, code: 'bad_file' });
  }
  // Same file uploaded before? Point at that day.
  const dup = db.prepare(
    'SELECT day_id FROM tracks WHERE user_id = ? AND start_time IS ? AND filename = ? AND day_id IS NOT NULL AND id != ?',
  ).get(req.user.id, track.start_time, track.filename, track.id);
  const date = track.local_date;
  const matches = date
    ? db.prepare('SELECT * FROM days WHERE user_id = ? AND (date = ? OR date = ?) ORDER BY date DESC').all(req.user.id, date, date.slice(0, 7))
      .map((d) => store.dayWithActivities(d))
    : [];
  res.status(201).json({ track, matches, duplicateOfDay: dup ? dup.day_id : null });
});

router.post('/:id/attach', express.json(), (req, res) => {
  const t = ownTrack(req, res);
  if (!t) return;
  const summary = JSON.parse(t.summary);
  const b = req.body || {};
  let activityId;
  // the file's title and description (GPX name/desc, TCX notes) go to the activity's notes
  const note = store.trackNote(summary.name, summary.desc);
  if (b.activityId) {
    const a = store.getActivity(req.user.id, b.activityId);
    if (!a) return res.status(404).json({ error: 'Activity not found' });
    if (a.shared_from) return res.status(400).json({ error: 'Shared activities can only be changed by the person who logged them' });
    activityId = a.id;
    store.appendNote(a.id, note);
    // An undated or month-only day gets the track's exact date.
    const day = store.getDay(req.user.id, a.day_id);
    if (day.date_precision !== 'day' && summary.local_date) store.updateDay(day.id, store.normalizeDay({ date: summary.local_date }, day));
  } else if (b.dayId) {
    const day = store.getDay(req.user.id, b.dayId);
    if (!day) return res.status(404).json({ error: 'Day not found' });
    const act = store.normalizeActivity({ sport: summary.suggested_sport, type: summary.suggested_type, notes: note, ...(b.activity || {}) });
    const pos = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM activities WHERE day_id = ?').get(day.id).p;
    activityId = store.insertActivity(req.user.id, day.id, { ...act, position: pos });
    if (day.date_precision !== 'day' && summary.local_date) store.updateDay(day.id, store.normalizeDay({ date: summary.local_date }, day));
  } else {
    // only an IGC launch site names the place; a GPX name ("Morning Ride") is a title, not a place
    const day = store.normalizeDay({ date: summary.local_date, location: summary.site || '', ...(b.day || {}) });
    day.source = 'track';
    const act = store.normalizeActivity({ sport: summary.suggested_sport, type: summary.suggested_type, notes: note, ...(b.activity || {}) });
    const dayId = store.createDay(req.user.id, day, [act]);
    activityId = db.prepare('SELECT id FROM activities WHERE day_id = ?').get(dayId).id;
  }
  linkTrack(t.id, activityId);
  const dayId = db.prepare('SELECT day_id FROM activities WHERE id = ?').get(activityId).day_id;
  fillDay(req.user.id, dayId); // an empty place and empty summits from the track
  res.json(store.dayWithActivities(store.getDay(req.user.id, dayId)));
});

router.get('/previews', (req, res) => {
  const rows = db.prepare(
    `SELECT t.id, t.day_id, t.activity_id, t.preview, a.sport, a.type, d.season, d.year, d.date, d.location
     FROM tracks t JOIN activities a ON a.id = t.activity_id JOIN days d ON d.id = t.day_id WHERE t.user_id = ?`,
  ).all(req.user.id);
  // family copies show their original's track, under the copy's day and activity
  const shared = db.prepare(
    `SELECT t.id, c.day_id, c.id AS activity_id, t.preview, c.sport, c.type, d.season, d.year, d.date, d.location
     FROM activities c JOIN tracks t ON t.activity_id = c.shared_from JOIN days d ON d.id = c.day_id WHERE c.user_id = ?`,
  ).all(req.user.id);
  res.json([...rows, ...shared].map((r) => ({ ...r, preview: JSON.parse(r.preview) })));
});

router.get('/:id', (req, res) => {
  const t = readableTrack(req, res);
  if (!t) return;
  res.json({ ...store.trackSummaryRow(t), points: JSON.parse(t.points) });
});

router.get('/:id/file', (req, res) => {
  const t = readableTrack(req, res);
  if (!t) return;
  const file = store.trackFile(t);
  if (!fs.existsSync(file)) return res.status(404).json({ error: 'File missing' });
  res.set('Content-Disposition', `attachment; filename="${t.filename.replace(/[^\w.\-() äöüÄÖÜß]/g, '_')}"`);
  res.sendFile(file);
});

router.delete('/:id', (req, res) => {
  const t = ownTrack(req, res);
  if (!t) return;
  db.prepare('DELETE FROM tracks WHERE id = ?').run(t.id);
  store.deleteTrackFiles([t]);
  if (t.day_id) store.pinDayToTrack(t.day_id);
  res.json({ ok: true });
});

/** Uploads never attached to a day are dropped after a day. */
function cleanupUnattached() {
  const old = db.prepare("SELECT id, format FROM tracks WHERE activity_id IS NULL AND created_at < datetime('now', '-1 day')").all();
  if (!old.length) return;
  db.prepare("DELETE FROM tracks WHERE activity_id IS NULL AND created_at < datetime('now', '-1 day')").run();
  store.deleteTrackFiles(old);
}

module.exports = router;
module.exports.cleanupUnattached = cleanupUnattached;
module.exports.saveTrack = saveTrack;
module.exports.linkTrack = linkTrack;
