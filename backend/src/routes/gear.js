// Gear tracker (Mehr → Ausrüstung).
//   GET    /api/gear       the user's gear, each with usage { activities, days, km, hm, h,
//                          first, last } (start_* included) and since_service (same, from
//                          serviced_at on)
//   POST   /api/gear       { name, kind, brand, notes, bought, retired, start_km, start_days,
//                          start_hours, life_value, life_unit, service_value, service_unit,
//                          serviced_at, defaults: ["sport" | "sport:type"] } → the list
//   PUT    /api/gear/:id   same, fields left out stay → the list
//   DELETE /api/gear/:id   the item and its links (the activities stay) → the list
// Linking: activity.gear [ids] in POST/PUT /api/days/activities, addGear/removeGear in
// POST /api/days/bulk-edit; new activities without gear get the default gear.
const express = require('express');
const { requireAuth } = require('../auth');
const gear = require('../gear');

const router = express.Router();
router.use(requireAuth);

const guard = (fn) => (req, res) => {
  try {
    fn(req, res);
  } catch (e) {
    if (e instanceof gear.GearInputError) return res.status(400).json({ error: e.message });
    throw e;
  }
};

router.get('/', (req, res) => res.json(gear.listGear(req.user.id)));
router.post('/', guard((req, res) => {
  gear.createGear(req.user.id, req.body);
  res.status(201).json(gear.listGear(req.user.id));
}));
router.put('/:id', guard((req, res) => {
  if (!gear.updateGear(req.user.id, req.params.id, req.body)) return res.status(404).json({ error: 'Gear not found' });
  res.json(gear.listGear(req.user.id));
}));
router.delete('/:id', (req, res) => {
  if (!gear.deleteGear(req.user.id, req.params.id)) return res.status(404).json({ error: 'Gear not found' });
  res.json(gear.listGear(req.user.id));
});

module.exports = router;
