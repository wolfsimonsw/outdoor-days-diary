// The user's saved crew (family, friends): quick picks for a day's crew field.
// Family (1.1.18, family.js): a crew member can be paired with another account.
//   GET    /api/crew/family           { crew: [{ id, name, link: { id, status, username } | null }],
//                                       incoming: [{ id, status, name, owner }] }
//   GET    /api/crew/family/stats     the paired accounts' activities in short (family dashboard)
//   PUT    /api/crew/:id/link         { username } – asks that account (pending)
//   DELETE /api/crew/:id/link[?copies=remove]  ends the pairing (accepted: needs the
//                                     family permission; copies stay unless copies=remove)
//   POST   /api/crew/links/:id        { accept: true | false } – the asked account answers
//                                     (false also leaves an accepted pairing)
const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../auth');
const family = require('../family');

const router = express.Router();
router.use(requireAuth);

// The saved crew plus the paired family accounts not saved under a name of
// their own (1.1.20, always in the crew): { id: null, name, family: true }.
const list = (userId) => {
  const own = db.prepare('SELECT id, name FROM crew_members WHERE user_id = ? ORDER BY name COLLATE NOCASE').all(userId);
  const paired = new Set(db.prepare("SELECT crew_id FROM crew_links WHERE owner_id = ? AND status = 'accepted'").all(userId).map((r) => r.crew_id));
  return [...own.map((c) => (paired.has(c.id) ? { ...c, family: true } : c)),
    ...family.crewExtras(userId, own.map((c) => c.name)).map((name) => ({ id: null, name, family: true }))]
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
};

router.get('/', (req, res) => res.json(list(req.user.id)));

router.post('/', (req, res) => {
  const name = String(req.body?.name ?? '').replace(/\s+/g, ' ').trim();
  if (!name || name.length > 60) return res.status(400).json({ error: 'Name must be 1-60 characters' });
  if (/[,&/+]/.test(name)) return res.status(400).json({ error: 'Name must not contain , & / +' });
  db.prepare('INSERT OR IGNORE INTO crew_members (user_id, name) VALUES (?, ?)').run(req.user.id, name);
  res.status(201).json(list(req.user.id));
});

router.delete('/:id', (req, res) => {
  try { family.assertMayRemoveCrew(req.user.id, Number(req.params.id)); } catch (e) { return res.status(403).json({ error: e.message, code: 'family_permission' }); }
  family.unlink(req.user.id, Number(req.params.id)); // copies stay (permanent)
  db.prepare('DELETE FROM crew_members WHERE id = ? AND user_id = ?').run(Number(req.params.id), req.user.id);
  res.json(list(req.user.id));
});

const guard = (fn) => (req, res) => {
  try { fn(req, res); } catch (e) {
    if (e instanceof family.FamilyPermissionError) return res.status(403).json({ error: e.message, code: 'family_permission' });
    if (e instanceof family.FamilyError) return res.status(400).json({ error: e.message });
    throw e;
  }
};
router.get('/family', (req, res) => res.json(family.links(req.user.id)));
router.get('/family/stats', (req, res) => res.json(family.familyStats(req.user.id)));
router.put('/:id/link', guard((req, res) => { family.requestLink(req.user.id, Number(req.params.id), req.body?.username); res.json(family.links(req.user.id)); }));
router.delete('/:id/link', guard((req, res) => { family.unlink(req.user.id, Number(req.params.id), { removeCopies: req.query.copies === 'remove' }); res.json(family.links(req.user.id)); }));
router.post('/links/:id', guard((req, res) => { family.answer(req.user.id, Number(req.params.id), req.body?.accept === true, { removeCopies: req.body?.removeCopies === true }); res.json(family.links(req.user.id)); }));

module.exports = { router, list };
