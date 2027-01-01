// The user's Immich (see immich.js), mounted at /api/immich:
//   GET    /settings              { configured, url, enabled, radius_km, key_last4, status }
//   GET    /status                a quick ping (breaker respected) → { online, last_ok, last_error, … }
//   PUT    /settings              { url, api_key?, enabled?, radius_km?, test? } – a new URL or key
//                                 is checked with Immich first (test: true checks the saved ones,
//                                 test: false saves without asking – Immich offline right now)
//   DELETE /settings
//   GET    /activities/:id?tz=    { assets, mode: 'span'|'day'|null, stale? } ({ assets: [], off: true }
//                                 when not set up / switched off; { assets: [], unavailable: true }
//                                 when Immich is down and nothing was cached)
//   GET    /day/:dayId?tz=        { activities: { <activityId>: { assets, mode } }, stale?, fetched_at? }
//                                 | { activities: {}, unavailable: true, reason }
//   POST   /ticket                { ticket } – stands in for the session in <img>/<video> URLs (1 h)
//   GET    /assets/:id/thumbnail?size=thumbnail|preview&t=<ticket>
//   GET    /assets/:id/video?t=<ticket>   (Range passed through)
// tz = the browser's time zone (IANA name): converts hand-entered local times
// and track times into each other when a track has no offset of its own.
// Immich being offline is normal (a NAS asleep): the day view gets 200 with
// the last good answer (stale) or `unavailable`, media 503 at once – never a hang.
const crypto = require('crypto');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');
const express = require('express');
const { db } = require('../db');
const { requireAuth, bearerToken } = require('../auth');
const immich = require('../immich');

const router = express.Router();
// time to the first byte of a thumbnail or video (the stream itself may take longer)
const MEDIA_TIMEOUT_MS = Number(process.env.IMMICH_MEDIA_TIMEOUT_MS) || Math.max(2 * immich.TIMEOUT_MS, 8000);

// ---- Media tickets ----
// <img> and <video> can't send the Authorization header. A ticket is random,
// kept in memory for an hour and stands in for the session that asked for it
// (like the backup download tickets): the request still goes through
// requireAuth, so logging out ends it. The session token never goes into a URL.
const TICKET_TTL_MS = 60 * 60 * 1000;
const tickets = new Map(); // ticket -> { token, userId, expires }

router.use('/assets', (req, res, next) => {
  const t = typeof req.query.t === 'string' ? tickets.get(req.query.t) : null;
  if (t && t.expires > Date.now() && !req.get('authorization')) req.headers.authorization = `Bearer ${t.token}`;
  next();
});

router.use(requireAuth);

router.post('/ticket', (req, res) => {
  const now = Date.now();
  for (const [k, v] of tickets) if (v.expires <= now) tickets.delete(k);
  const ticket = crypto.randomBytes(24).toString('hex');
  tickets.set(ticket, { token: bearerToken(req), userId: req.user.id, expires: now + TICKET_TTL_MS });
  res.json({ ticket, expires_in: TICKET_TTL_MS / 1000 });
});

// ---- Settings ----
const settingsAnswer = (userId) => {
  const row = immich.settings(userId);
  return { ...immich.publicSettings(row), ...(row ? { status: immich.healthStatus(userId) } : {}) };
};

router.get('/settings', (req, res) => res.json(settingsAnswer(req.user.id)));

router.get('/status', async (req, res, next) => {
  try {
    const cfg = immich.settings(req.user.id);
    if (!cfg) return res.json({ online: null });
    res.json(await immich.ping(cfg, req.user.id));
  } catch (e) { next(e); }
});

const immichFailure = (res, e) => {
  const status = e.code === 'unreachable' || e.code === 'http' ? 502 : 400;
  return res.status(status).json({ error: e.message, code: `immich_${e.code}` });
};

router.put('/settings', express.json(), async (req, res, next) => {
  try {
    const b = req.body || {};
    const userId = req.user.id;
    const row = immich.settings(userId);
    const url = b.url === undefined && row ? row.url : immich.normalizeUrl(b.url);
    if (!url) return res.status(400).json({ error: 'Invalid Immich URL (http:// or https://)', code: 'invalid' });
    const newKey = typeof b.api_key === 'string' ? b.api_key.trim() : '';
    if (newKey && (newKey.length > 512 || /\s/.test(newKey))) return res.status(400).json({ error: 'Invalid API key', code: 'invalid' });
    if (!row && !newKey) return res.status(400).json({ error: 'API key missing', code: 'invalid' });
    const key = newKey || row.api_key;
    let radius = row ? row.radius_km : 5;
    if (b.radius_km !== undefined) {
      radius = Number(b.radius_km);
      if (!Number.isFinite(radius) || radius < 0.1 || radius > 100) return res.status(400).json({ error: 'Radius must be 0.1–100 km', code: 'invalid' });
      radius = Math.round(radius * 10) / 10;
    }
    let enabled = row ? row.enabled : 1;
    if (b.enabled !== undefined) enabled = b.enabled ? 1 : 0;
    const changed = !row || !!newKey || url !== row.url;
    // a new URL or key is tried first; `test: true` tries the saved ones again;
    // `test: false` saves without asking (Immich is offline right now – the
    // browser offers it after an "unreachable" answer). A reachable Immich that
    // refuses the key still refuses the save.
    let version = null;
    let unverified = false;
    let checked = false;
    if (b.test === false) unverified = changed;
    else if (changed || b.test === true) {
      try {
        ({ version } = await immich.checkConnection(url, key));
        checked = true;
      } catch (e) {
        if (e instanceof immich.ImmichError) {
          if (!changed) immich.noteFailure(userId, e); // the saved server: its state counts
          return immichFailure(res, e);
        }
        throw e;
      }
    }
    if (!row) {
      db.prepare('INSERT INTO immich_settings (user_id, url, api_key, enabled, radius_km) VALUES (?, ?, ?, ?, ?)').run(userId, url, key, enabled, radius);
    } else {
      db.prepare("UPDATE immich_settings SET url = ?, api_key = ?, enabled = ?, radius_km = ?, updated_at = datetime('now') WHERE user_id = ?")
        .run(url, key, enabled, radius, userId);
    }
    immich.invalidate(userId, { cache: changed });
    if (checked) immich.noteOk(userId);
    res.json({ ...settingsAnswer(userId), ...(version ? { server_version: version } : {}), ...(unverified ? { unverified: true } : {}) });
  } catch (e) { next(e); }
});

router.delete('/settings', (req, res) => {
  db.prepare('DELETE FROM immich_settings WHERE user_id = ?').run(req.user.id);
  immich.invalidate(req.user.id);
  res.json(immich.publicSettings(null));
});

// ---- Matches ----
const activeSettings = (userId) => {
  const s = immich.settings(userId);
  return s && s.enabled === 1 ? s : null;
};
const idParam = (v) => (/^\d{1,12}$/.test(v) ? Number(v) : null);
const staleInfo = (out) => (out.stale ? { stale: true, fetched_at: out.fetched_at } : {});

router.get('/activities/:id', async (req, res, next) => {
  try {
    const id = idParam(req.params.id);
    const act = id && immich.loadActivity(req.user.id, id);
    if (!act) return res.status(404).json({ error: 'Not found' });
    const cfg = activeSettings(req.user.id);
    if (!cfg) return res.json({ assets: [], off: true });
    const out = await immich.matchActivities(cfg, req.user.id, [act], immich.validZone(req.query.tz));
    res.json({ ...out.activities[act.id], ...staleInfo(out) });
  } catch (e) {
    if (e instanceof immich.ImmichError) return res.json({ assets: [], unavailable: true, reason: `immich_${e.code}`, last_ok: immich.healthStatus(req.user.id).last_ok });
    next(e);
  }
});

router.get('/day/:dayId', async (req, res, next) => {
  try {
    const id = idParam(req.params.dayId);
    const acts = id && immich.loadDayActivities(req.user.id, id);
    if (!acts) return res.status(404).json({ error: 'Not found' });
    const cfg = activeSettings(req.user.id);
    if (!cfg) return res.json({ activities: {}, off: true });
    const out = await immich.matchActivities(cfg, req.user.id, acts, immich.validZone(req.query.tz));
    res.json({ activities: out.activities, ...staleInfo(out) });
  } catch (e) {
    if (e instanceof immich.ImmichError) return res.json({ activities: {}, unavailable: true, reason: `immich_${e.code}`, last_ok: immich.healthStatus(req.user.id).last_ok });
    next(e);
  }
});

// ---- Media, streamed through with the user's key ----
const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified'];

const offline = (res) => res.status(503).set({ 'Retry-After': '60', 'Cache-Control': 'no-store' }).json({ error: 'Immich is not reachable', code: 'immich_unreachable' });

async function proxy(req, res, path, { range = false } = {}) {
  if (!immich.UUID_RE.test(req.params.id)) return res.status(404).json({ error: 'Not found' });
  const userId = req.user.id;
  const cfg = activeSettings(userId);
  if (!cfg) return res.status(404).json({ error: 'Immich is not set up', code: 'immich_off' });
  if (immich.breakerOpen(userId)) return offline(res); // down a moment ago: answer at once
  const ac = new AbortController();
  let gone = false;
  res.on('close', () => { gone = true; ac.abort(); });
  const timer = setTimeout(() => ac.abort(), MEDIA_TIMEOUT_MS); // until the first byte only
  const headers = { 'x-api-key': cfg.api_key, Accept: '*/*' };
  if (range && typeof req.headers.range === 'string') headers.Range = req.headers.range;
  if (typeof req.headers['if-none-match'] === 'string') headers['If-None-Match'] = req.headers['if-none-match'];
  let up;
  try {
    up = await fetch(cfg.url + path, { headers, signal: ac.signal });
  } catch {
    clearTimeout(timer);
    if (gone) return;
    immich.noteFailure(userId, new immich.ImmichError('Immich is not reachable', 'unreachable'));
    if (!res.headersSent) offline(res);
    return;
  }
  clearTimeout(timer);
  if (up.status >= 500) {
    await up.body?.cancel().catch(() => {});
    immich.noteFailure(userId, new immich.ImmichError(`Immich answered HTTP ${up.status}`, 'http', up.status));
    return offline(res);
  }
  if (up.status === 304) { await up.body?.cancel().catch(() => {}); return res.status(304).end(); }
  if (!up.ok) {
    await up.body?.cancel().catch(() => {});
    const code = up.status === 401 ? 'immich_unauthorized' : up.status === 403 ? 'immich_forbidden' : up.status === 416 ? 'range' : 'not_found';
    return res.status(code === 'not_found' ? 404 : code === 'range' ? 416 : 502).json({ error: `Immich answered HTTP ${up.status}`, code });
  }
  immich.noteOk(userId);
  res.status(up.status);
  for (const h of PASS_HEADERS) {
    const v = up.headers.get(h);
    if (v && !(h === 'content-length' && up.headers.get('content-encoding'))) res.set(h, v);
  }
  res.set('Cache-Control', 'private, max-age=86400');
  if (!up.body) return res.end();
  try {
    await pipeline(Readable.fromWeb(up.body), res);
  } catch { /* the browser went away (video seeking does that all the time) or Immich did */ }
}

router.get('/assets/:id/thumbnail', (req, res, next) => {
  const size = req.query.size === 'preview' ? 'preview' : 'thumbnail';
  proxy(req, res, `/api/assets/${req.params.id}/thumbnail?size=${size}`).catch(next);
});

router.get('/assets/:id/video', (req, res, next) => {
  proxy(req, res, `/api/assets/${req.params.id}/video/playback`, { range: true }).catch(next);
});

module.exports = router;
