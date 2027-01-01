// API key management (api-keys.js) – with a session, never with a key.
//   GET    /api/api-keys                { scopes: [{ key, what, sensitive }], keys: [...] } – your keys
//   POST   /api/api-keys                { name, scopes: [...], include_shared, expires_at ('YYYY-MM-DD'
//                                        or ISO) | expires_in_days } → 201 { key, token } (token once)
//   DELETE /api/api-keys/:id            revokes it → { keys }
// Admins, for any account (a kid account can't create keys itself – its
// writes are refused in auth.js –, an admin makes one for it):
//   GET    /api/api-keys/users/:uid         { user, keys }
//   POST   /api/api-keys/users/:uid         same body → 201 { key, token }
//   DELETE /api/api-keys/users/:uid/:id     → { keys }
// A key is { id, name, prefix, scopes, include_shared, created_at, created_by (admin's name
// when an admin made it), last_used_at, expires_at, expired }; revoked keys are not listed.
const express = require('express');
const { db } = require('../db');
const { requireAuth, requireAdmin } = require('../auth');
const keys = require('../api-keys');

const router = express.Router();
router.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
router.use(requireAuth);

const guard = (fn) => (req, res) => {
  try { fn(req, res); } catch (e) {
    if (e instanceof keys.ApiKeyError) return res.status(e.httpStatus).json({ error: e.message, code: e.code });
    throw e;
  }
};
const scopeInfo = () => keys.SCOPES.map((s) => ({ key: s.key, what: s.what, sensitive: !!s.sensitive }));

router.get('/', (req, res) => res.json({ scopes: scopeInfo(), keys: keys.listKeys(req.user.id) }));
router.post('/', guard((req, res) => res.status(201).json(keys.createKey(req.user.id, req.body, req.user.id))));
router.delete('/:id(\\d+)', (req, res) => {
  if (!keys.revokeKey(req.user.id, req.params.id)) return res.status(404).json({ error: 'Not found' });
  res.json({ keys: keys.listKeys(req.user.id) });
});

const account = (req, res) => {
  const u = db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(Number(req.params.uid));
  if (!u) res.status(404).json({ error: 'Not found' });
  return u;
};
router.get('/users/:uid(\\d+)', requireAdmin, (req, res) => {
  const u = account(req, res);
  if (u) res.json({ user: u, scopes: scopeInfo(), keys: keys.listKeys(u.id) });
});
router.post('/users/:uid(\\d+)', requireAdmin, guard((req, res) => {
  const u = account(req, res);
  if (u) res.status(201).json(keys.createKey(u.id, req.body, req.user.id));
}));
router.delete('/users/:uid(\\d+)/:id(\\d+)', requireAdmin, (req, res) => {
  const u = account(req, res);
  if (!u) return;
  if (!keys.revokeKey(u.id, req.params.id)) return res.status(404).json({ error: 'Not found' });
  res.json({ keys: keys.listKeys(u.id) });
});

module.exports = router;
