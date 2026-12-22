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

function requireAuth(req, res, next) {
  const m = /^Bearer ([0-9a-f]{64})$/.exec(req.get('authorization') || '');
  if (!m) return res.status(401).json({ error: 'Not logged in' });
  const row = db
    .prepare(
      `SELECT u.id, u.username, u.role, s.expires_at FROM sessions s
       JOIN users u ON u.id = s.user_id WHERE s.token = ?`,
    )
    .get(m[1]);
  if (!row || row.expires_at < new Date().toISOString()) {
    if (row) db.prepare('DELETE FROM sessions WHERE token = ?').run(m[1]);
    return res.status(401).json({ error: 'Session expired' });
  }
  req.user = { id: row.id, username: row.username, role: row.role };
  req.token = m[1];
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

module.exports = { createSession, requireAuth, requireAdmin, bearerToken };
