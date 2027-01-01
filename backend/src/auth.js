// Opaque random session tokens in the sessions table, sent as "Authorization: Bearer <token>". Meant for a Tailscale-only
// deployment, where the tailnet is the security boundary.
const crypto = require('crypto');
const { db } = require('./db');

const SESSION_DAYS = 180;

function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expires = new Date(Date.now() + SESSION_DAYS * 86400000).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(token, userId, expires);
  return token;
}

/** What the browser gets to know about an account (users row -> JSON). */
const publicUser = (u) => ({ id: u.id, username: u.username, role: u.role, skiTab: u.ski_tab !== 0, south: u.south === 1, family: u.family !== 0, familyManage: u.family_manage === 1, showShared: u.show_shared !== 0, msAuto: u.ms_auto !== 0 });

/**
 * A 'kid' account (1.1.20) only looks: every write is refused here, in one
 * place, except its own session and settings, accepting a family pairing
 * (the one thing a child's account has to do once) and media tickets.
 */
const KID_ALLOWED = [
  ['POST', /^\/api\/auth\/logout$/], ['PUT', /^\/api\/auth\/(password|prefs)$/],
  ['POST', /^\/api\/crew\/links\/\d+$/, (req) => req.body?.accept === true],
  ['POST', /^\/api\/immich\/ticket$/],
];
function kidMayWrite(req) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
  const path = req.originalUrl.split('?')[0].replace(/\/+$/, '');
  return KID_ALLOWED.some(([m, re, ok]) => m === req.method && re.test(path) && (!ok || ok(req)));
}

function requireAuth(req, res, next) {
  const m = /^Bearer ([0-9a-f]{64})$/.exec(req.get('authorization') || '');
  if (!m) return res.status(401).json({ error: 'Not logged in' });
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.role, u.ski_tab, u.south, u.family, u.family_manage, u.show_shared, u.ms_auto, s.expires_at FROM sessions s
       JOIN users u ON u.id = s.user_id WHERE s.token = ?`,
    )
    .get(m[1]);
  if (!row || row.expires_at < new Date().toISOString()) {
    if (row) db.prepare('DELETE FROM sessions WHERE token = ?').run(m[1]);
    return res.status(401).json({ error: 'Session expired' });
  }
  req.user = publicUser(row);
  req.token = m[1];
  if (row.role === 'kid' && !kidMayWrite(req)) return res.status(403).json({ error: 'This account can only view', code: 'read_only' });
  next();
}

function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Admins only' });
  next();
}

/** The session token of a request (for download tickets), or null. */
function bearerToken(req) {
  const m = /^Bearer ([0-9a-f]{64})$/.exec(req.get('authorization') || '');
  return m ? m[1] : null;
}

module.exports = { createSession, requireAuth, requireAdmin, bearerToken, publicUser };
