// Days and their activities.
//   GET    /api/days          all of the user's days, each with activities[] (each with tracks[])
//   GET    /api/days/:id
//   POST   /api/days          { ...day fields, activities: [{ sport, type, conditions, vertical_m,
//                              distance_m, duration_s, details }], applyPinToSameLocation }
//   PUT    /api/days/:id      same; activities given = the day's new list: an entry with the id
//                              of an existing activity updates it, one without id is added,
//                              existing ones left out are deleted (with their tracks)
//   DELETE /api/days/:id
//   POST   /api/days/bulk-details        { activities: [ids], details: { field: value } } – the
//                                         same detail values on many activities ('' clears)
//   POST   /api/days/bulk-edit           { days: [ids], set: { location, weather, squad, rating,
//                                         notes }, addSquad, activities: [ids], conditions,
//                                         retype: { sport, type, activities: [ids] } } (Tage)
//   POST   /api/days/bulk-delete         { days: [ids] } – with activities and track files
//   POST   /api/days/:id/merge            { from: dayId } – that day's activities into this one
//   POST   /api/days/:id/merge-activities { keep, drop } – two activities of this day into one
//   GET    /api/days/place-proposals      places and summits the tracks suggest for days
//                                         where they are empty (place-guess.js)
//   POST   /api/days/place-proposals      { items: [{ dayId, location?, summits?: { activityId: name } }] }
//                                         – fills the chosen ones, only where still empty
const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../auth');
const store = require('../days-store');
const placeGuess = require('../place-guess');

const router = express.Router();
router.use(requireAuth);

router.get('/', (req, res) => res.json(store.listDays(req.user.id)));

router.get('/place-proposals', (req, res) => res.json(placeGuess.proposals(req.user.id)));

router.post('/place-proposals', (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 5000) : [];
  let places = 0;
  let summits = 0;
  for (const it of items) {
    if (!it || !Number.isInteger(Number(it.dayId))) continue;
    const summitsIn = it.summits && typeof it.summits === 'object' ? it.summits : {};
    const r = placeGuess.applyGuess(req.user.id, Number(it.dayId), { location: typeof it.location === 'string' ? it.location : null, summits: summitsIn });
    if (r.location) places++;
    summits += r.summits;
  }
  res.json({ places, summits });
});

router.get('/:id', (req, res) => {
  const day = store.getDay(req.user.id, req.params.id);
  if (!day) return res.status(404).json({ error: 'Not found' });
  res.json(store.dayWithActivities(day));
});

function activitiesFrom(body) {
  const list = Array.isArray(body?.activities) ? body.activities : null;
  if (list && list.length > 20) throw new store.InputError('A day holds at most 20 activities');
  return list;
}

router.post('/', (req, res) => {
  const day = store.normalizeDay({ ...req.body, source: undefined });
  day.source = 'manual';
  const list = activitiesFrom(req.body);
  if (!list || !list.length) throw new store.InputError('A day needs at least one activity');
  const acts = list.map((a) => store.normalizeActivity(a));
  const id = store.createDay(req.user.id, day, acts);
  if (req.body?.applyPinToSameLocation) applyPin(req.user.id, id);
  res.status(201).json(store.dayWithActivities(store.getDay(req.user.id, id)));
});

router.put('/:id', (req, res) => {
  const existing = store.getDay(req.user.id, req.params.id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  const body = { ...req.body };
  delete body.source;
  const day = store.normalizeDay(body, existing);
  const list = activitiesFrom(req.body);
  const removedTracks = [];
  db.transaction(() => {
    store.updateDay(existing.id, day);
    if (!list) return;
    if (!list.length) throw new store.InputError('A day needs at least one activity');
    const current = db.prepare('SELECT * FROM activities WHERE day_id = ?').all(existing.id);
    const byId = new Map(current.map((a) => [a.id, a]));
    const keep = new Set();
    list.forEach((a, i) => {
      const old = a.id != null ? byId.get(Number(a.id)) : null;
      if (a.id != null && !old) throw new store.InputError('Activity does not belong to this day');
      const row = { ...store.normalizeActivity(a, old), position: i };
      if (old) { store.updateActivity(old.id, row); keep.add(old.id); } else store.insertActivity(req.user.id, existing.id, row);
    });
    for (const a of current) {
      if (keep.has(a.id)) continue;
      removedTracks.push(...db.prepare('SELECT id, format FROM tracks WHERE activity_id = ?').all(a.id));
      db.prepare('DELETE FROM activities WHERE id = ?').run(a.id);
    }
  })();
  store.deleteTrackFiles(removedTracks);
  // Removing a manual pin (or a track) falls back to the track's position.
  if (day.coord_source !== 'manual') store.pinDayToTrack(existing.id);
  if (req.body?.applyPinToSameLocation) applyPin(req.user.id, existing.id);
  res.json(store.dayWithActivities(store.getDay(req.user.id, existing.id)));
});

// Bulk edit (Tourenbuch).
router.post('/bulk-details', (req, res) => {
  try {
    res.json({ updated: store.bulkSetDetails(req.user.id, req.body?.activities, req.body?.details) });
  } catch (e) {
    if (e instanceof store.InputError) return res.status(400).json({ error: e.message });
    throw e;
  }
});

// Many days at once (Tage → "Mehrere bearbeiten").
router.post('/bulk-edit', (req, res) => {
  try {
    res.json({ updated: store.bulkEditDays(req.user.id, req.body) });
  } catch (e) {
    if (e instanceof store.InputError) return res.status(400).json({ error: e.message });
    throw e;
  }
});
router.post('/bulk-delete', (req, res) => {
  try {
    const { deleted, tracks } = store.bulkDeleteDays(req.user.id, req.body?.days);
    store.deleteTrackFiles(tracks);
    res.json({ deleted });
  } catch (e) {
    if (e instanceof store.InputError) return res.status(400).json({ error: e.message });
    throw e;
  }
});

// Duplicates (Mehr → Duplikate). Answers with the kept day.
router.post('/:id/merge', (req, res) => {
  try {
    const id = store.mergeDays(req.user.id, Number(req.params.id), Number(req.body?.from));
    res.json(store.dayWithActivities(store.getDay(req.user.id, id)));
  } catch (e) {
    if (e instanceof store.InputError) return res.status(400).json({ error: e.message });
    throw e;
  }
});

router.post('/:id/merge-activities', (req, res) => {
  const day = store.getDay(req.user.id, req.params.id);
  if (!day) return res.status(404).json({ error: 'Not found' });
  try {
    const keep = store.getActivity(req.user.id, Number(req.body?.keep));
    if (!keep || keep.day_id !== day.id) return res.status(404).json({ error: 'Not found' });
    store.mergeActivities(req.user.id, keep.id, Number(req.body?.drop));
    res.json(store.dayWithActivities(day));
  } catch (e) {
    if (e instanceof store.InputError) return res.status(400).json({ error: e.message });
    throw e;
  }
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
