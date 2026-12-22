const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../auth');
const store = require('../days-store');

const router = express.Router();
router.use(requireAuth);

router.get('/', (req, res) => res.json(store.listDays(req.user.id)));

router.get('/:id', (req, res) => {
  const day = store.getDay(req.user.id, req.params.id);
  if (!day) return res.status(404).json({ error: 'Not found' });
  res.json(store.dayWithTracks(day));
});

router.post('/', (req, res) => {
  const day = store.normalizeDay({ ...req.body, source: undefined });
  day.source = 'manual';
  const id = store.insertDay(req.user.id, day);
  if (req.body?.applyPinToSameLocation) applyPin(req.user.id, id);
  res.status(201).json(store.dayWithTracks(store.getDay(req.user.id, id)));
});

router.put('/:id', (req, res) => {
  const existing = store.getDay(req.user.id, req.params.id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  const body = { ...req.body };
  delete body.source;
  const day = store.normalizeDay(body, existing);
  store.updateDay(existing.id, day);
  // Removing a manual pin falls back to the track's position.
  if (day.coord_source !== 'manual') store.pinDayToTrack(existing.id);
  if (req.body?.applyPinToSameLocation) applyPin(req.user.id, existing.id);
  res.json(store.dayWithTracks(store.getDay(req.user.id, existing.id)));
});

router.delete('/:id', (req, res) => {
  const day = store.getDay(req.user.id, req.params.id);
  if (!day) return res.status(404).json({ error: 'Not found' });
  const tracks = db.prepare('SELECT id, format FROM tracks WHERE day_id = ?').all(day.id);
  db.prepare('DELETE FROM days WHERE id = ?').run(day.id);
  store.deleteTrackFiles(tracks);
  res.json({ ok: true });
});

/** Copies a day's manual pin to the user's other days at the same place that have no better position. */
function applyPin(userId, dayId) {
  const day = store.getDay(userId, dayId);
  if (!day || day.coord_source !== 'manual' || !day.location) return;
  db.prepare(
    `UPDATE days SET lat = ?, lon = ?, coord_source = 'manual'
     WHERE user_id = ? AND id != ? AND lower(trim(location)) = lower(trim(?))
       AND (coord_source IS NULL OR coord_source = 'approx')`,
  ).run(day.lat, day.lon, userId, day.id, day.location);
}

module.exports = router;
