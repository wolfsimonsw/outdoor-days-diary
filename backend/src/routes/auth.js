const express = require('express');
const bcrypt = require('bcryptjs');
const { db } = require('../db');
const { createSession, requireAuth, publicUser } = require('../auth');
const { restoreUpload, RestoreError, isBusy } = require('../restore');

const router = express.Router();

const userCount = () => db.prepare('SELECT COUNT(*) AS n FROM users').get().n;

// Lets the login page decide between "create the first account" and "log in".
router.get('/status', (req, res) => res.json({ needsBootstrap: userCount() === 0 }));

// Only works while there is no account yet: creates the first (admin) account.
router.post('/bootstrap', (req, res) => {
  const { username, password } = req.body || {};
  if (userCount() > 0 || isBusy()) return res.status(409).json({ error: 'Already set up' });
  const err = validate(username, password);
  if (err) return res.status(400).json({ error: err });
  const info = db
    .prepare("INSERT INTO users (username, password_hash, role) VALUES (?, ?, 'admin')")
    .run(username.trim(), bcrypt.hashSync(password, 10));
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
  res.json({ token: createSession(user.id), user: publicUser(user) });
});

// Fresh start only (no account yet): restore a backup archive instead of
// starting empty (restore.js). Raw body = the .tar from Mehr → Backups.
router.post('/restore', async (req, res, next) => {
  try {
    res.json(await restoreUpload(req));
  } catch (e) {
    if (!(e instanceof RestoreError)) return next(e);
    res.status(e.code === 'not_fresh' || e.code === 'busy' ? 409 : 400).json({ error: e.message, code: e.code });
  }
});

router.post('/login', (req, res) => {
  const { username, password } = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(String(username || '').trim());
  if (!user || !bcrypt.compareSync(String(password || ''), user.password_hash)) {
    return res.status(401).json({ error: 'Wrong username or password', code: 'bad_credentials' });
  }
  res.json({ token: createSession(user.id), user: publicUser(user) });
});

router.post('/logout', requireAuth, (req, res) => {
  db.prepare('DELETE FROM sessions WHERE token = ?').run(req.token);
  res.json({ ok: true });
});

router.get('/me', requireAuth, (req, res) => res.json({ user: req.user }));

// The account's own display settings: { skiTab?: bool, south?: bool, family?: bool } –
// south = southern hemisphere, ski seasons are calendar years; family = the
// family screens (pairing, dashboard, milestones; shared data stays either way);
// showShared = the family's shared activities in this log (kept either way);
// msAuto = milestones found automatically in the log (off: only recorded ones).
router.put('/prefs', requireAuth, (req, res) => {
  const b = req.body || {};
  const cols = { skiTab: 'ski_tab', south: 'south', family: 'family', showShared: 'show_shared', msAuto: 'ms_auto' };
  const keys = Object.keys(cols).filter((k) => k in b);
  if (!keys.length) return res.status(400).json({ error: 'skiTab, south or family is required' });
  for (const k of keys) if (typeof b[k] !== 'boolean') return res.status(400).json({ error: `${k} must be true or false` });
  for (const k of keys) db.prepare(`UPDATE users SET ${cols[k]} = ? WHERE id = ?`).run(b[k] ? 1 : 0, req.user.id);
  res.json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id)) });
});

router.put('/password', requireAuth, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!bcrypt.compareSync(String(currentPassword || ''), user.password_hash)) {
    return res.status(400).json({ error: 'Current password is wrong', code: 'bad_password' });
  }
  const err = validate(user.username, newPassword);
  if (err) return res.status(400).json({ error: err });
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync(newPassword, 10), user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND token != ?').run(user.id, req.token);
  res.json({ ok: true });
});

function validate(username, password) {
  if (typeof username !== 'string' || !/^[\p{L}\p{N}._-]{2,40}$/u.test(username.trim())) {
    return 'Username: 2–40 letters, digits, . _ -';
  }
  if (typeof password !== 'string' || password.length < 8) return 'Password: at least 8 characters';
  return null;
}

module.exports = router;
module.exports.validate = validate;
