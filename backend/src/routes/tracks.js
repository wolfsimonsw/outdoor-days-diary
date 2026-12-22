// GPS tracks from the watch (.fit / .gpx).
//   POST /api/tracks?filename=…&tz=…   raw file body -> parsed, stored unattached,
//        answered with its summary and the user's days on the same date
//   POST /api/tracks/:id/attach         { dayId } or { day: {...} } (new day)
//   GET  /api/tracks/previews           light lines of all tracks, for the map
//   GET  /api/tracks/:id                full points, for the day map/profile
//   GET  /api/tracks/:id/file           the original file
//   DELETE /api/tracks/:id
const fs = require('fs');
const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../auth');
const store = require('../days-store');
const { processTrack } = require('../parsers/track');

const router = express.Router();
router.use(requireAuth);

function ownTrack(req, res) {
  const t = db.prepare('SELECT * FROM tracks WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!t) res.status(404).json({ error: 'Not found' });
  return t;
}

/** Local calendar date of an ISO time, given the browser's getTimezoneOffset(). */
function localDate(iso, tzOffsetMin) {
  if (!iso) return null;
  const d = new Date(Date.parse(iso) - (tzOffsetMin || 0) * 60000);
  return d.toISOString().slice(0, 10);
}

router.post('/', express.raw({ type: () => true, limit: '60mb' }), (req, res) => {
  if (!req.body?.length) return res.status(400).json({ error: 'Empty upload', code: 'empty' });
  const filename = String(req.query.filename || 'track').slice(0, 200);
  let parsed;
  try {
    parsed = processTrack(filename, req.body);
  } catch (e) {
    return res.status(400).json({ error: e.message, code: 'bad_file' });
  }
  const { summary, points, preview, bbox } = parsed;
  const tz = Number(req.query.tz);
  const date = localDate(summary.start_time, Number.isFinite(tz) ? tz : 0);
  summary.local_date = date;

  // Same file uploaded again? Hand back the existing track instead.
  const dup = db.prepare(
    'SELECT * FROM tracks WHERE user_id = ? AND start_time IS ? AND filename = ? AND day_id IS NOT NULL',
  ).get(req.user.id, summary.start_time, filename);

  const info = db.prepare(
    `INSERT INTO tracks (user_id, filename, format, summary, points, preview, bbox, start_time)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(req.user.id, filename, summary.format, JSON.stringify(summary), JSON.stringify(points),
    JSON.stringify(preview), JSON.stringify(bbox), summary.start_time);
  const id = info.lastInsertRowid;
  fs.writeFileSync(store.trackFile({ id, format: summary.format }), req.body);

  const matches = date
    ? db.prepare(
      `SELECT d.*, (SELECT COUNT(*) FROM tracks t WHERE t.day_id = d.id) AS track_count
       FROM days d WHERE d.user_id = ? AND (d.date = ? OR d.date = ?) ORDER BY d.date DESC`,
    ).all(req.user.id, date, date.slice(0, 7))
    : [];
  res.status(201).json({
    track: { id, filename, format: summary.format, bbox, preview, ...summary },
    matches,
    duplicateOfDay: dup ? dup.day_id : null,
  });
});

router.post('/:id/attach', express.json(), (req, res) => {
  const t = ownTrack(req, res);
  if (!t) return;
  const summary = JSON.parse(t.summary);
  let dayId;
  if (req.body?.dayId) {
    const day = store.getDay(req.user.id, req.body.dayId);
    if (!day) return res.status(404).json({ error: 'Day not found' });
    dayId = day.id;
    // An undated or month-only entry gets the track's exact date; an empty
    // tour vertical the track's ascent.
    const patch = {};
    if (day.date_precision !== 'day' && summary.local_date) patch.date = summary.local_date;
    if (day.type === 'tour' && !day.vertical_m && summary.ascent_m) patch.vertical_m = summary.ascent_m;
    if (Object.keys(patch).length) store.updateDay(day.id, store.normalizeDay(patch, day));
  } else {
    const b = req.body?.day || {};
    const type = b.type || summary.suggested_type || 'tour';
    const day = store.normalizeDay({
      date: summary.local_date,
      vertical_m: type === 'tour' ? summary.ascent_m : null,
      location: summary.name || '',
      ...b,
      type,
    });
    day.source = 'track';
    dayId = store.insertDay(req.user.id, day);
  }
  db.prepare('UPDATE tracks SET day_id = ? WHERE id = ?').run(dayId, t.id);
  store.pinDayToTrack(dayId);
  res.json(store.dayWithTracks(store.getDay(req.user.id, dayId)));
});

router.get('/previews', (req, res) => {
  const rows = db.prepare(
    `SELECT t.id, t.day_id, t.preview, d.type, d.season, d.date, d.location
     FROM tracks t JOIN days d ON d.id = t.day_id WHERE t.user_id = ?`,
  ).all(req.user.id);
  res.json(rows.map((r) => ({ ...r, preview: JSON.parse(r.preview) })));
});

router.get('/:id', (req, res) => {
  const t = ownTrack(req, res);
  if (!t) return;
  res.json({ ...store.trackSummaryRow(t), points: JSON.parse(t.points) });
});

router.get('/:id/file', (req, res) => {
  const t = ownTrack(req, res);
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
  const old = db.prepare("SELECT id, format FROM tracks WHERE day_id IS NULL AND created_at < datetime('now', '-1 day')").all();
  if (!old.length) return;
  db.prepare("DELETE FROM tracks WHERE day_id IS NULL AND created_at < datetime('now', '-1 day')").run();
  store.deleteTrackFiles(old);
}

module.exports = router;
module.exports.cleanupUnattached = cleanupUnattached;
