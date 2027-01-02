// The user's Immich (see immich.js), mounted at /api/immich:
//   GET    /settings              { configured, url, web_url, link_base, link_source, link_warn,
//                                   enabled, radius_km, key_last4, status }
//   GET    /status                a quick ping (breaker respected) → { online, last_ok, last_error, … }
//   PUT    /settings              { url, web_url?, api_key?, enabled?, radius_km?, test? } – a new URL or key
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
//   GET    /assets/:id/video?t=<ticket>   (Range passed through: 206 + Content-Range as Immich sends them)
// tz = the browser's time zone (IANA name): converts hand-entered local times
// and track times into each other when a track has no offset of its own.
// Immich being offline is normal (a NAS asleep): the day view gets 200 with
// the last good answer (stale) or `unavailable`, media 503 at once – never a hang.
const crypto = require('crypto');
const http = require('http');
const https = require('https');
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
    // the address for the browser's links: optional, not checked from here (only the browser may reach it)
    let webUrl = row ? row.web_url || null : null;
    if (b.web_url !== undefined) {
      webUrl = b.web_url === null || String(b.web_url).trim() === '' ? null : immich.normalizeUrl(b.web_url);
      if (webUrl === null && b.web_url !== null && String(b.web_url).trim() !== '') return res.status(400).json({ error: 'Invalid Immich link address (http:// or https://)', code: 'invalid' });
    }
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
      db.prepare('INSERT INTO immich_settings (user_id, url, web_url, api_key, enabled, radius_km) VALUES (?, ?, ?, ?, ?, ?)').run(userId, url, webUrl, key, enabled, radius);
    } else {
      db.prepare("UPDATE immich_settings SET url = ?, web_url = ?, api_key = ?, enabled = ?, radius_km = ?, updated_at = datetime('now') WHERE user_id = ?")
        .run(url, webUrl, key, enabled, radius, userId);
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
// The key never reaches the browser, so every picture and video runs through
// here. node:http straight into the response, read in 256 KB pieces (no web
// streams: fetch + Readable.fromWeb cost ~30 % more JS CPU per byte, ~15 % more
// in all – measured; it counts on a Pi),
// backpressure by pipeline (a paused <video> pauses the read from Immich, so
// memory stays flat), kept-alive connections (a video is many Range requests),
// never compressed (the gzip in index.js only touches res.json).
// the raw body goes through unchanged (no Accept-Encoding is sent, so Immich doesn't compress; if it does, the encoding goes along)
const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'content-encoding', 'etag', 'last-modified'];
const AGENT_OPTS = { keepAlive: true, keepAliveMsecs: 15000, maxSockets: 16, maxFreeSockets: 4, timeout: 60000 };
const agents = { 'http:': new http.Agent(AGENT_OPTS), 'https:': new https.Agent(AGENT_OPTS) };

/** GET `url` → the IncomingMessage once its headers are in. Follows up to 3
    redirects on the same host (http → https behind a reverse proxy), no others:
    the key goes along. */
function upstreamGet(url, headers, signal, redirects = 3) {
  return new Promise((resolve, reject) => {
    let u;
    try { u = new URL(url); } catch (e) { reject(e); return; }
    const mod = u.protocol === 'https:' ? https : http;
    const req = mod.request(u, { method: 'GET', headers, agent: agents[u.protocol], signal, highWaterMark: 256 * 1024 }, (up) => {
      if ([301, 302, 303, 307, 308].includes(up.statusCode) && up.headers.location && redirects > 0) {
        up.resume();
        let next = null;
        try { next = new URL(up.headers.location, u); } catch { /* below */ }
        if (!next || next.hostname !== u.hostname || !/^https?:$/.test(next.protocol)) { reject(new Error('redirected elsewhere')); return; }
        upstreamGet(next.href, headers, signal, redirects - 1).then(resolve, reject);
        return;
      }
      resolve(up);
    });
    req.on('error', reject);
    req.end();
  });
}

const offline = (res) => res.status(503).set({ 'Retry-After': '60', 'Cache-Control': 'no-store' }).json({ error: 'Immich is not reachable', code: 'immich_unreachable' });

async function proxy(req, res, path, { range = false } = {}) {
  if (!immich.UUID_RE.test(req.params.id)) return res.status(404).json({ error: 'Not found' });
  const userId = req.user.id;
  const cfg = activeSettings(userId);
  if (!cfg) return res.status(404).json({ error: 'Immich is not set up', code: 'immich_off' });
  if (immich.breakerOpen(userId)) return offline(res); // down a moment ago: answer at once
  const ac = new AbortController();
  let gone = false;
  res.on('close', () => { if (!res.writableFinished) { gone = true; ac.abort(); } });
  const timer = setTimeout(() => ac.abort(), MEDIA_TIMEOUT_MS); // until the first byte only
  const headers = { 'x-api-key': cfg.api_key, Accept: '*/*' };
  if (range && typeof req.headers.range === 'string') headers.Range = req.headers.range;
  if (typeof req.headers['if-none-match'] === 'string') headers['If-None-Match'] = req.headers['if-none-match'];
  let up;
  try {
    up = await upstreamGet(cfg.url + path, headers, ac.signal);
  } catch {
    clearTimeout(timer);
    if (gone) return;
    immich.noteFailure(userId, new immich.ImmichError('Immich is not reachable', 'unreachable'));
    if (!res.headersSent) offline(res);
    return;
  }
  clearTimeout(timer);
  const status = up.statusCode;
  if (status >= 500) {
    up.resume();
    immich.noteFailure(userId, new immich.ImmichError(`Immich answered HTTP ${status}`, 'http', status));
    return offline(res);
  }
  if (status === 304) { up.resume(); return res.status(304).end(); }
  if (status < 200 || status >= 300) {
    up.resume();
    const code = status === 401 ? 'immich_unauthorized' : status === 403 ? 'immich_forbidden' : status === 416 ? 'range' : 'not_found';
    return res.status(code === 'not_found' ? 404 : code === 'range' ? 416 : 502).json({ error: `Immich answered HTTP ${status}`, code });
  }
  immich.noteOk(userId);
  res.status(status); // 206 stays 206, with Immich's Content-Range
  for (const h of PASS_HEADERS) if (up.headers[h]) res.set(h, up.headers[h]);
  res.set('Cache-Control', 'private, max-age=86400');
  try {
    await pipeline(up, res);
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
