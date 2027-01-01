// Milestones (Meilensteine, 1.1.21, milestones.js): firsts in skiing and
// snowboarding for the user and the user's crew (the kids).
//   GET    /api/milestones      { people: [{ id: 'self' | 'crew:<id>', name, crewId, account,
//                                 items: [{ id, key, title, date, activity_id, activity_from,
//                                 note, place, editable, by }] }] } – other accounts' records
//                                 read-only; activity_from = the original when activity_id is
//                                 a shared copy (the other side finds its own activity by it)
//   POST   /api/milestones      { crew_id (none = yourself), key, title (custom), date,
//                                 activity_id, note } – one per person + key (updates),
//                                 'custom' adds one → the list (201)
//   PUT    /api/milestones/:id  { date, activity_id, note, title } – fields left out stay
//   DELETE /api/milestones/:id  → the list
const express = require('express');
const { requireAuth } = require('../auth');
const milestones = require('../milestones');

const router = express.Router();
router.use(requireAuth);

const guard = (fn) => (req, res) => {
  try {
    fn(req, res);
  } catch (e) {
    if (e instanceof milestones.MilestoneError) return res.status(400).json({ error: e.message });
    throw e;
  }
};

router.get('/', (req, res) => res.json(milestones.listFor(req.user.id)));
router.post('/', guard((req, res) => {
  milestones.save(req.user.id, req.body);
  res.status(201).json(milestones.listFor(req.user.id));
}));
router.put('/:id', guard((req, res) => {
  if (!milestones.update(req.user.id, req.params.id, req.body)) return res.status(404).json({ error: 'Milestone not found' });
  res.json(milestones.listFor(req.user.id));
}));
router.delete('/:id', (req, res) => {
  if (!milestones.remove(req.user.id, req.params.id)) return res.status(404).json({ error: 'Milestone not found' });
  res.json(milestones.listFor(req.user.id));
});

module.exports = { router };
