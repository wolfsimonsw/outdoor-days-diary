// Days and their activities.
//   GET    /api/days          all of the user's days, each with activities[] (each with tracks[])
//   GET    /api/days/:id
//   POST   /api/days          { date …, activities: [{ sport, type, conditions, vertical_m,
//                              distance_m, duration_s, time_from, time_to, location, squad,
//                              weather, rating, notes, lat, lon, details, gear: [gear ids] }],
//                              applyPinToSameLocation } (no gear list = the default gear)
//                              (place … at day level still work: they go to activities without)
//   PUT    /api/days/:id      same; activities given = the day's new list: an entry with the id
//                              of an existing activity updates it, one without id is added,
//                              existing ones left out are deleted (with their tracks)
//   DELETE /api/days/:id
//   POST   /api/days/activities       { date | year/season, day_count?, activity: {...},
//                                      applyPinToSameLocation } – one activity: joins the day
//                                      of that date (or a new day); answers that day
//   PUT    /api/days/activities/:id   same for an existing activity (a new date moves it)
//   POST   /api/days/bulk-details        { activities: [ids], details: { field: value } } – the
//                                         same detail values on many activities ('' clears)
//   POST   /api/days/bulk-edit           { activities: [ids], set: { location, weather, squad,
//                                         rating, notes, conditions }, addSquad, retype: { sport,
//                                         type }, addGear: [ids], removeGear: [ids], details: { field:
//                                         value } – only where the (new) type has the field }
//                                         (Tage → "Mehrere bearbeiten")
//   POST   /api/days/bulk-delete         { activities: [ids] } – with tracks; emptied days go too
//   POST   /api/days/:id/merge            { from: dayId } – that day's activities into this one
//   POST   /api/days/:id/merge-activities { keep, drop } – two activities of this day into one
//   GET    /api/days/place-proposals      places and summits the tracks suggest for days
//                                         where they are empty (place-guess.js)
//   POST   /api/days/place-proposals      { items: [{ dayId, locations?: { activityId: name } (or one
//                                         location?), summits?: { activityId: name } }] }
//                                         – fills the chosen ones, only where still empty
const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../auth');
const store = require('../days-store');
const family = require('../family');
const placeGuess = require('../place-guess');

const router = express.Router();
router.use(requireAuth);

// the family copies are brought up to date first; "also there" is added per activity
router.get('/', (req, res) => {
  family.syncShared(req.user.id);
  let days = family.attachCompanions(req.user.id, store.listDays(req.user.id));
  // shared activities switched off for this account: left out (they stay stored)
  if (!req.user.showShared) days = days.map((d) => ({ ...d, activities: d.activities.filter((a) => !a.shared_from) })).filter((d) => d.activities.length);
  res.json(days);
});

router.get('/place-proposals', (req, res) => res.json(placeGuess.proposals(req.user.id)));

router.post('/place-proposals', (req, res) => {
  const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 5000) : [];
  let places = 0;
  let summits = 0;
  for (const it of items) {
    if (!it || !Number.isInteger(Number(it.dayId))) continue;
    const summitsIn = it.summits && typeof it.summits === 'object' ? it.summits : {};
    const locations = it.locations && typeof it.locations === 'object' ? it.locations : null;
    const r = placeGuess.applyGuess(req.user.id, Number(it.dayId), { location: typeof it.location === 'string' ? it.location : null, locations, summits: summitsIn });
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
  const acts = store.inheritDayFields(req.body, list).map((a) => store.normalizeActivity(a));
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
    store.inheritDayFields(req.body, list).forEach((a, i) => {
      const old = a.id != null ? byId.get(Number(a.id)) : null;
      if (a.id != null && !old) throw new store.InputError('Activity does not belong to this day');
      const row = { ...store.normalizeActivity(a, old), position: i };
      if (old?.shared_from) { keep.add(old.id); return; } // a family copy stays as it is
      if (old) { store.updateActivity(old.id, row); keep.add(old.id); } else store.insertActivity(req.user.id, existing.id, row);
    });
    family.hide(req.user.id, current.filter((a) => !keep.has(a.id)).map((a) => a.id));
    for (const a of current) {
      if (keep.has(a.id)) continue;
      removedTracks.push(...db.prepare('SELECT id, format FROM tracks WHERE activity_id = ?').all(a.id));
      db.prepare('DELETE FROM activities WHERE id = ?').run(a.id);
    }
  })();
  store.deleteTrackFiles(removedTracks);
  // Removing a manual pin (or a track) falls back to the track's position; then the day's summary.
  store.pinDayToTrack(existing.id);
  if (req.body?.applyPinToSameLocation) applyPin(req.user.id, existing.id);
  res.json(store.dayWithActivities(store.getDay(req.user.id, existing.id)));
});

// Bulk edit (Tourenbuch).
router.post('/bulk-details', (req, res) => {
  try {
    res.json({ updated: store.bulkSetDetails(req.user.id, req.body?.activities, req.body?.details) });
  } catch (e) {
    if (e instanceof family.FamilyPermissionError) return res.status(403).json({ error: e.message, code: 'family_permission' });
    if (e instanceof store.InputError) return res.status(400).json({ error: e.message });
    throw e;
  }
});

// One activity on its own (the app's "+" and "Bearbeiten").
const saveOne = (req, res, actId = null) => {
  try {
    const { dayId } = store.saveActivity(req.user.id, req.body, actId);
    if (req.body?.applyPinToSameLocation) applyPin(req.user.id, dayId);
    res.status(actId == null ? 201 : 200).json(store.dayWithActivities(store.getDay(req.user.id, dayId)));
  } catch (e) {
    if (e instanceof family.FamilyPermissionError) return res.status(403).json({ error: e.message, code: 'family_permission' });
    if (e instanceof store.InputError) return res.status(400).json({ error: e.message });
    throw e;
  }
};
router.post('/activities', (req, res) => saveOne(req, res));
router.put('/activities/:id', (req, res) => saveOne(req, res, Number(req.params.id)));

// Many activities at once (Tage → "Mehrere bearbeiten").
router.post('/bulk-edit', (req, res) => {
  try {
    res.json({ updated: store.bulkEditActivities(req.user.id, req.body) });
  } catch (e) {
    if (e instanceof family.FamilyPermissionError) return res.status(403).json({ error: e.message, code: 'family_permission' });
    if (e instanceof store.InputError) return res.status(400).json({ error: e.message });
    throw e;
  }
});
router.post('/bulk-delete', (req, res) => {
  try {
    // removing a family copy needs the permission (throws); it is not copied again
    // a deleted family copy is not copied again
    const { deleted, daysDeleted, tracks } = db.transaction(() => {
      if (Array.isArray(req.body?.activities)) family.hide(req.user.id, req.body.activities.map(Number));
      return store.bulkDeleteActivities(req.user.id, req.body?.activities);
    })();
    store.deleteTrackFiles(tracks);
    res.json({ deleted, daysDeleted });
  } catch (e) {
    if (e instanceof family.FamilyPermissionError) return res.status(403).json({ error: e.message, code: 'family_permission' });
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
    if (e instanceof family.FamilyPermissionError) return res.status(403).json({ error: e.message, code: 'family_permission' });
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
    if (e instanceof family.FamilyPermissionError) return res.status(403).json({ error: e.message, code: 'family_permission' });
    if (e instanceof store.InputError) return res.status(400).json({ error: e.message });
    throw e;
  }
});

router.delete('/:id', (req, res) => {
  const day = store.getDay(req.user.id, req.params.id);
  if (!day) return res.status(404).json({ error: 'Not found' });
  const tracks = db.prepare('SELECT id, format FROM tracks WHERE day_id = ?').all(day.id);
  try {
    family.hide(req.user.id, db.prepare('SELECT id FROM activities WHERE day_id = ?').all(day.id).map((a) => a.id));
  } catch (e) {
    if (e instanceof family.FamilyPermissionError) return res.status(403).json({ error: e.message, code: 'family_permission' });
    throw e;
  }
  db.prepare('DELETE FROM days WHERE id = ?').run(day.id);
  store.deleteTrackFiles(tracks);
  res.json({ ok: true });
});

/** Copies the day's manual pins to the user's other activities at the same place that have no better position. */
function applyPin(userId, dayId) {
  const pins = db.prepare("SELECT id, location, lat, lon FROM activities WHERE day_id = ? AND user_id = ? AND coord_source = 'manual' AND trim(COALESCE(location, '')) != ''").all(dayId, userId);
  const touched = new Set();
  for (const p of pins) {
    const others = db.prepare(
      `SELECT id, day_id FROM activities WHERE user_id = ? AND id != ? AND lower(trim(location)) = lower(trim(?))
         AND (coord_source IS NULL OR coord_source = 'approx')`,
    ).all(userId, p.id, p.location);
    for (const o of others) {
      db.prepare("UPDATE activities SET lat = ?, lon = ?, coord_source = 'manual' WHERE id = ?").run(p.lat, p.lon, o.id);
      touched.add(o.day_id);
    }
  }
  for (const d of touched) store.syncDay(d);
}

module.exports = router;
