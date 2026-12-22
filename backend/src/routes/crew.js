// The user's saved crew (family, friends): quick picks for a day's crew field.
const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../auth');

const router = express.Router();
router.use(requireAuth);

const list = (userId) => db.prepare('SELECT id, name FROM crew_members WHERE user_id = ? ORDER BY name COLLATE NOCASE').all(userId);

router.get('/', (req, res) => res.json(list(req.user.id)));

router.post('/', (req, res) => {
  const name = String(req.body?.name ?? '').replace(/\s+/g, ' ').trim();
  if (!name || name.length > 60) return res.status(400).json({ error: 'Name must be 1-60 characters' });
  if (/[,&/+]/.test(name)) return res.status(400).json({ error: 'Name must not contain , & / +' });
  db.prepare('INSERT OR IGNORE INTO crew_members (user_id, name) VALUES (?, ?)').run(req.user.id, name);
  res.status(201).json(list(req.user.id));
});

router.delete('/:id', (req, res) => {
  db.prepare('DELETE FROM crew_members WHERE id = ? AND user_id = ?').run(Number(req.params.id), req.user.id);
  res.json(list(req.user.id));
});

module.exports = { router, list };
