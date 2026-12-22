// Admin-only account management. Each account keeps its own ski log.
const express = require('express');
const bcrypt = require('bcryptjs');
const { db } = require('../db');
const { requireAuth, requireAdmin } = require('../auth');
const { validate } = require('./auth');
const { deleteTrackFiles } = require('../days-store');

const router = express.Router();
router.use(requireAuth, requireAdmin);

router.get('/', (req, res) => {
  res.json(
    db.prepare(
      `SELECT u.id, u.username, u.role, u.created_at,
              (SELECT COUNT(*) FROM days d WHERE d.user_id = u.id) AS days
       FROM users u ORDER BY u.username`,
    ).all(),
  );
});

router.post('/', (req, res) => {
  const { username, password, role } = req.body || {};
  const err = validate(username, password);
  if (err) return res.status(400).json({ error: err });
  try {
    const info = db
      .prepare('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)')
      .run(username.trim(), bcrypt.hashSync(password, 10), role === 'admin' ? 'admin' : 'user');
    res.json({ id: info.lastInsertRowid });
  } catch (e) {
    if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: 'Username taken', code: 'taken' });
    throw e;
  }
});

router.put('/:id/password', (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'Not found' });
  const err = validate(user.username, req.body?.password);
  if (err) return res.status(400).json({ error: err });
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(req.body.password, 10), user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
  res.json({ ok: true });
});

router.delete('/:id', (req, res) => {
  if (Number(req.params.id) === req.user.id) return res.status(400).json({ error: 'You cannot delete yourself', code: 'self' });
  const tracks = db.prepare('SELECT id, format FROM tracks WHERE user_id = ?').all(req.params.id);
  const info = db.prepare('DELETE FROM users WHERE id = ?').run(req.params.id);
  if (!info.changes) return res.status(404).json({ error: 'Not found' });
  deleteTrackFiles(tracks);
  res.json({ ok: true });
});

module.exports = router;
