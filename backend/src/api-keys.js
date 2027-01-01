// API keys (1.2.x): read access to one user's data for other tools, under
// the versioned API /api/v1 (routes/api-v1.js). Keys are managed with a
// session (routes/api-keys.js: Mehr → API-Schlüssel, Admin per account).
//
// - Token: 'odd_' + 32 random bytes in base64url (47 characters). Only its
//   sha256 is stored and looked up (a hash of 256 random bits: nothing to
//   guess, no timing to learn); the token is shown once, at creation.
// - Scopes are granular and read-only ('<area>:read'); a later write scope
//   fits the same pattern ('activities:write'). A key has at least one.
// - The internal /api/* routes only take sessions (auth.js matches 64 hex
//   characters): a key never reaches settings, admin, backups, key management
//   or Immich – deny by default. /api/v1 in turn takes only keys.
// - last_used_at is written at most once a minute per key (SD cards on a
//   Raspberry Pi), the rate limit is an in-memory token bucket per key with a
//   bounded number of buckets.
const crypto = require('crypto');
const { db } = require('./db');
const { publicUser } = require('./auth');

/** The scopes, in the order the app lists them. `sensitive`: the app marks them. */
const SCOPES = [
  { key: 'activities:read', what: 'days and activities with details, gear ids, companions and track summaries' },
  { key: 'tracks:read', what: 'GPS points (GeoJSON) and the original track files', sensitive: true },
  { key: 'gear:read', what: 'gear with usage' },
  { key: 'passes:read', what: 'season passes with prices and validity' },
  { key: 'training:read', what: 'training analysis, heart-rate profile and goals' },
  { key: 'family:read', what: 'crew, family pairings and the family dashboard data, milestones' },
  { key: 'profile:read', what: 'user name and preferences (never password or sessions)' },
  { key: 'export:read', what: 'the complete JSON export, as in the app (includes GPS points)', sensitive: true },
];
const SCOPE_KEYS = SCOPES.map((s) => s.key);

const TOKEN_RE = /^odd_[A-Za-z0-9_-]{43}$/;
const MAX_KEYS = 50; // active keys per user
const TOUCH_MS = 60 * 1000; // last_used_at at most once a minute
const RATE = Math.max(0.1, Number(process.env.API_RATE_PER_SEC) || 10); // tokens per second
const BURST = Math.max(1, Number(process.env.API_RATE_BURST) || 30);
const MAX_BUCKETS = 1000;

class ApiKeyError extends Error {
  constructor(message, status = 400, code = 'invalid') { super(message); this.httpStatus = status; this.code = code; }
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const nowIso = () => new Date().toISOString();

/** A key as the app and /api/v1/me show it – never the hash. */
function keyOut(r) {
  const now = nowIso();
  return {
    id: r.id, name: r.name, prefix: r.prefix, scopes: JSON.parse(r.scopes || '[]'), include_shared: r.include_shared === 1,
    created_at: r.created_at, created_by: r.created_by_name ?? null, last_used_at: r.last_used_at, expires_at: r.expires_at,
    revoked_at: r.revoked_at, expired: !!(r.expires_at && r.expires_at <= now),
  };
}

const LIST_SQL = `SELECT k.*, CASE WHEN k.created_by IS NOT NULL AND k.created_by != k.user_id THEN u.username END AS created_by_name
  FROM api_keys k LEFT JOIN users u ON u.id = k.created_by WHERE k.user_id = ? AND k.revoked_at IS NULL ORDER BY k.id DESC`;

/** The user's keys that are not revoked (expired ones stay listed, marked). */
function listKeys(userId) {
  return db.prepare(LIST_SQL).all(userId).map(keyOut);
}

/** 'YYYY-MM-DD' (end of that day, UTC) or an ISO time → ISO; null = never. Must lie ahead, at most 10 years. */
function expiryOf(body) {
  const b = body || {};
  let t = null;
  if (b.expires_in_days !== undefined && b.expires_in_days !== null && b.expires_in_days !== '') {
    const d = Number(b.expires_in_days);
    if (!Number.isInteger(d) || d < 1 || d > 3650) throw new ApiKeyError('expires_in_days must be 1 to 3650');
    t = Date.now() + d * 86400000;
  } else if (b.expires_at) {
    const s = String(b.expires_at).trim();
    t = /^\d{4}-\d{2}-\d{2}$/.test(s) ? Date.parse(`${s}T23:59:59.999Z`) : Date.parse(s);
    if (!Number.isFinite(t)) throw new ApiKeyError('expires_at must be a date like 2027-06-30');
  }
  if (t === null) return null;
  if (t <= Date.now()) throw new ApiKeyError('The expiry date must lie in the future');
  if (t > Date.now() + 3651 * 86400000) throw new ApiKeyError('A key is valid for ten years at most');
  return new Date(t).toISOString();
}

/**
 * A new key for `userId` (created by `createdBy`: the user, or an admin).
 * body = { name, scopes: [...], include_shared = true, expires_at | expires_in_days }.
 * Answers { key, token } – the only time the token is seen.
 */
function createKey(userId, body, createdBy = userId) {
  const b = body || {};
  const name = String(b.name ?? '').replace(/\s+/g, ' ').trim();
  if (!name || name.length > 60) throw new ApiKeyError('Name must be 1-60 characters');
  const scopes = Array.isArray(b.scopes) ? [...new Set(b.scopes.map(String))] : [];
  const bad = scopes.find((s) => !SCOPE_KEYS.includes(s));
  if (bad) throw new ApiKeyError(`Unknown scope: ${bad}`);
  if (!scopes.length) throw new ApiKeyError('A key needs at least one scope', 400, 'no_scope');
  if (b.include_shared !== undefined && typeof b.include_shared !== 'boolean') throw new ApiKeyError('include_shared must be true or false');
  const expires = expiryOf(b);
  if (!db.prepare('SELECT 1 FROM users WHERE id = ?').get(userId)) throw new ApiKeyError('Not found', 404, 'not_found');
  const n = db.prepare('SELECT COUNT(*) AS n FROM api_keys WHERE user_id = ? AND revoked_at IS NULL').get(userId).n;
  if (n >= MAX_KEYS) throw new ApiKeyError(`At most ${MAX_KEYS} keys per account`, 400, 'too_many_keys');
  const token = `odd_${crypto.randomBytes(32).toString('base64url')}`;
  const ordered = SCOPE_KEYS.filter((s) => scopes.includes(s));
  const id = db.prepare(`INSERT INTO api_keys (user_id, name, prefix, hash, scopes, include_shared, created_by, created_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(userId, name, token.slice(0, 12), sha256(token), JSON.stringify(ordered),
    b.include_shared === false ? 0 : 1, createdBy, nowIso(), expires).lastInsertRowid;
  const row = db.prepare('SELECT * FROM api_keys WHERE id = ?').get(id);
  return { key: keyOut({ ...row, created_by_name: createdBy !== userId ? db.prepare('SELECT username FROM users WHERE id = ?').get(createdBy)?.username : null }), token };
}

/** Revokes one of the user's keys; false when there is none with that id. */
function revokeKey(userId, id) {
  return db.prepare('UPDATE api_keys SET revoked_at = ? WHERE id = ? AND user_id = ? AND revoked_at IS NULL').run(nowIso(), Number(id), userId).changes > 0;
}

/** The token of a request: "Authorization: Bearer odd_…" or "X-API-Key: odd_…"; null if neither. */
function tokenOf(req) {
  const m = /^Bearer\s+(\S+)$/i.exec(req.get('authorization') || '');
  if (m) return m[1];
  const x = (req.get('x-api-key') || '').trim();
  return x || null;
}

/** The key row (joined with its user) of a token, or null: unknown, revoked, expired, user gone. */
function lookup(token) {
  if (!TOKEN_RE.test(token || '')) return null;
  const r = db.prepare(`SELECT k.*, u.username, u.role, u.ski_tab, u.south, u.family, u.family_manage, u.show_shared, u.ms_auto, u.created_at AS user_created_at
    FROM api_keys k JOIN users u ON u.id = k.user_id WHERE k.hash = ?`).get(sha256(token));
  if (!r || r.revoked_at || (r.expires_at && r.expires_at <= nowIso())) return null;
  return r;
}

// ---- rate limit: a token bucket per key, in memory, bounded ----
const buckets = new Map(); // key id -> { tokens, at }

/** Takes `cost` tokens from the key's bucket: 0 = allowed, else the seconds to wait. */
function take(keyId, cost = 1) {
  const now = Date.now();
  let b = buckets.get(keyId);
  if (b) buckets.delete(keyId); // re-inserted below: the Map's order is "least recently used first"
  else {
    if (buckets.size >= MAX_BUCKETS) buckets.delete(buckets.keys().next().value);
    b = { tokens: BURST, at: now };
  }
  b.tokens = Math.min(BURST, b.tokens + ((now - b.at) / 1000) * RATE);
  b.at = now;
  buckets.set(keyId, b);
  if (b.tokens >= cost) { b.tokens -= cost; return 0; }
  return Math.max(1, Math.ceil((cost - b.tokens) / RATE));
}

/**
 * Middleware for /api/v1: a valid key, or 401 { code: 'no_key' | 'invalid_key' };
 * then the rate limit (429 + Retry-After). Sets req.apiKey (scopes,
 * includeShared) and req.user (as a session would). Sessions are not taken.
 */
function apiKeyAuth(req, res, next) {
  const token = tokenOf(req);
  if (!token) return res.status(401).json({ error: 'API key missing: send "Authorization: Bearer odd_…" or "X-API-Key: odd_…"', code: 'no_key' });
  const r = lookup(token);
  if (!r) return res.status(401).json({ error: 'Invalid, revoked or expired API key', code: 'invalid_key' });
  const wait = take(r.id, req.apiCost || 1);
  if (wait) {
    res.set('Retry-After', String(wait));
    return res.status(429).json({ error: 'Too many requests', code: 'rate_limited', retry_after: wait });
  }
  if (!r.last_used_at || Date.parse(r.last_used_at) < Date.now() - TOUCH_MS) {
    db.prepare('UPDATE api_keys SET last_used_at = ? WHERE id = ?').run(nowIso(), r.id);
  }
  req.user = publicUser({ ...r, id: r.user_id });
  req.userCreatedAt = r.user_created_at;
  req.apiKey = { id: r.id, name: r.name, prefix: r.prefix, scopes: JSON.parse(r.scopes || '[]'), includeShared: r.include_shared === 1, expiresAt: r.expires_at, createdAt: r.created_at };
  next();
}

/** Route guard: the key must hold `scope`, else 403 { code: 'scope', needed }. */
function requireScope(scope) {
  return (req, res, next) => {
    if (!req.apiKey?.scopes.includes(scope)) return res.status(403).json({ error: `This key lacks the scope ${scope}`, code: 'scope', needed: scope });
    next();
  };
}

/** Both in one: requireApiKey('gear:read') – for a route outside the /api/v1 router. */
function requireApiKey(scope) {
  const guard = scope ? requireScope(scope) : (req, res, next) => next();
  return (req, res, next) => (req.apiKey ? guard(req, res, next) : apiKeyAuth(req, res, () => guard(req, res, next)));
}

module.exports = {
  SCOPES, SCOPE_KEYS, ApiKeyError, listKeys, createKey, revokeKey, lookup, tokenOf, apiKeyAuth, requireScope, requireApiKey,
  _buckets: buckets,
};
