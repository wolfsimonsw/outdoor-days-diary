// Immich (1.2.0): photos and videos from the user's own Immich server on the
// activities they were taken at. Per user (immich_settings: url, api_key,
// enabled, radius_km); the key never leaves the server (only its last 4
// characters), the browser gets the pictures through routes/immich.js.
//
// Immich REST API (checked against open-api/immich-openapi-specs.json of
// immich v4.0.1 and v2.0.0): header `x-api-key`; POST /api/search/metadata
// { takenAfter, takenBefore, withExif, page, size ≤ 1000 } → { assets: { items,
// nextPage } } (v3.2 added `cursor` / `nextCursor` and marked page/takenAfter
// deprecated – still accepted; both are followed here); GET /api/server/ping →
// { res: 'pong' }; GET /api/assets/:id/thumbnail?size=thumbnail|preview and
// /video/playback (Range). Asset: id, type IMAGE|VIDEO|AUDIO|OTHER,
// fileCreatedAt (UTC), localDateTime (the wall-clock time where it was taken,
// written with a Z), exifInfo.latitude/longitude/timeZone, duration (ms since
// v3.x, "H:MM:SS.ffffff" before). Key permissions: asset.read (search),
// asset.view (thumbnails, video) – or "all". GET /api/server/config (no key)
// → { externalDomain } – Immich's own "External domain" setting (Administration
// → Settings → Server), used for the "open in Immich" links. The web app shows
// a picture at <web address>/photos/<id> (web/src/routes/(user)/photos/
// [[assetId=id]] in v4.0.1).
//
// Two addresses (1.2.18): `url` is where THIS server reaches Immich (often a
// Docker service name or a LAN address); the browser's links use `web_url`
// (optional, typed in by the user), else Immich's external domain, else `url`
// (linkBase). The key never goes to the browser, so videos always run through
// this server (routes/immich.js).
//
// Matching (per activity, pure functions below):
// - time: the activity's span – hand-entered time_from/time_to (local), else
//   its tracks' start..end (UTC), an open end = start + duration, else the end
//   of the day – widened by 15 minutes each side. A picture with a known time
//   zone (exifInfo.timeZone) is compared by its UTC instant against a track
//   span, every other one by its local time (localDateTime). Without any span
//   (ski days with no times, no track): the whole local day of the date.
//   Month-only / undated activities get nothing.
// - place: GPS within radius_km of the activity's pin or inside the tracks'
//   bounding boxes grown by radius_km. With a closed span, pictures without GPS
//   (action cams) count too (no_gps); the whole-day mode needs GPS; an
//   activity without any position: span mode by time only, day mode nothing.
const { db } = require('./db');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const MARGIN_MS = 15 * MIN;
const QUERY_PAD_MS = 14 * HOUR; // time zones: localDateTime vs. the UTC takenAfter/Before
const PAGE_SIZE = 250;
const CAP_PER_QUERY = 2000;
const CAP_PER_ACTIVITY = 1000;
// Immich may be offline (the NAS asleep, the stack restarting): short
// timeouts, a breaker per user, and the last good answers kept for a while.
const FRESH_MS = Number(process.env.IMMICH_FRESH_MS) || 5 * MIN; // a search answer is used without asking again
const STALE_MS = Number(process.env.IMMICH_STALE_MS) || 14 * 24 * HOUR; // …and while Immich is down
const CACHE_MAX_ENTRIES = 300;
// across all entries (LRU); ~650 bytes each, so 20000 ≈ 13 MB – fine on a 512 MB Pi
const CACHE_MAX_ASSETS = Math.max(1000, Number(process.env.IMMICH_CACHE_ASSETS) || 20000);
const TIMEOUT_MS = Number(process.env.IMMICH_TIMEOUT_MS) || 4000; // connect + answer, per call
const BREAKER_MS = Number(process.env.IMMICH_BREAKER_MS) || 60 * 1000; // no calls after a failure
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class ImmichError extends Error {
  /** code: unreachable | unauthorized | forbidden | not_immich | http */
  constructor(message, code, status = null) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/* ---------------- settings ---------------- */

/** 'https://photos.example.org/' or '…/api' → 'https://photos.example.org'; null if not http(s).
    Plain http is fine (LAN, Tailscale – this server fetches Immich itself); without a
    scheme ("immich:2283", "192.168.1.20:2283", "[fd7a::1]:2283") http:// is assumed. */
function normalizeUrl(raw) {
  if (typeof raw !== 'string') return null;
  let s = raw.trim();
  if (!s || s.length > 500) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `http://${s.replace(/^\/+/, '')}`;
  let u;
  try { u = new URL(s); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  if (u.username || u.password) return null;
  s = `${u.origin}${u.pathname}`.replace(/\/+$/, '').replace(/\/api$/i, '').replace(/\/+$/, '');
  return s;
}

function settings(userId) {
  return db.prepare('SELECT * FROM immich_settings WHERE user_id = ?').get(userId) || null;
}

/** Does the browser most likely fail to reach this address? localhost / a loopback
    address (this server's own machine – inside a container that's the container) or a
    one-word host name (a Docker service name such as "immich-server"). */
function serverOnlyUrl(url) {
  let h;
  try { h = new URL(url).hostname.toLowerCase(); } catch { return false; }
  h = h.replace(/^\[|\]$/g, '');
  if (h === 'localhost' || h === '::1' || /^127\./.test(h) || h === '0.0.0.0') return true;
  return !h.includes('.') && !h.includes(':');
}

// Immich's "External domain" per server URL (GET /api/server/config), asked at
// most once an hour; bounded (a few entries – one per saved Immich).
const DOMAIN_TTL_MS = HOUR;
const domains = new Map(); // url -> { value: '' | 'https://…', at }

/** Immich's external domain for `url` ('' when none is set or Immich doesn't say). Never throws. */
async function externalDomain(url, { force = false } = {}) {
  const hit = domains.get(url);
  if (!force && hit && Date.now() - hit.at < DOMAIN_TTL_MS) return hit.value;
  let value = '';
  try {
    const c = await call(url, null, '/api/server/config');
    value = (c && typeof c.externalDomain === 'string' && normalizeUrl(c.externalDomain)) || '';
  } catch {
    if (hit) return hit.value; // keep the last answer while Immich is away
  }
  domains.delete(url);
  domains.set(url, { value, at: Date.now() });
  while (domains.size > 50) domains.delete(domains.keys().next().value);
  return value;
}

/** Where the browser's "open in Immich" links point: web_url › Immich's external domain › url. */
function linkBase(row) {
  if (!row) return '';
  return row.web_url || domains.get(row.url)?.value || row.url;
}

/** What the browser may see (never the key). */
function publicSettings(row) {
  if (!row) return { configured: false, url: '', web_url: '', link_base: '', link_source: null, link_warn: false, enabled: false, radius_km: 5, key_last4: null };
  const base = linkBase(row);
  const source = row.web_url ? 'web_url' : domains.get(row.url)?.value ? 'immich' : 'url';
  return {
    configured: true,
    url: row.url,
    web_url: row.web_url || '',
    link_base: base, // what the links use right now
    link_source: source,
    link_warn: source === 'url' && serverOnlyUrl(row.url), // the links likely don't work in the browser
    enabled: row.enabled === 1,
    radius_km: row.radius_km,
    key_last4: row.api_key.slice(-4),
  };
}

/* ---------------- client ---------------- */

async function call(url, key, path, { method = 'GET', body, signal } = {}) {
  let res;
  try {
    res = await fetch(url + path, {
      method,
      headers: { Accept: 'application/json', ...(key ? { 'x-api-key': key } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: signal || AbortSignal.timeout(TIMEOUT_MS),
      redirect: 'follow',
    });
  } catch (e) {
    const why = e.name === 'TimeoutError' || e.name === 'AbortError' ? 'no answer in time' : (e.cause?.code || e.name || 'network error');
    throw new ImmichError(`Immich is not reachable at ${url} (${why})`, 'unreachable');
  }
  if (res.status === 401) throw new ImmichError('Immich did not accept the API key', 'unauthorized', 401);
  if (res.status === 403) throw new ImmichError('The API key lacks a permission (it needs asset.read and asset.view)', 'forbidden', 403);
  if (!res.ok) throw new ImmichError(`Immich answered HTTP ${res.status}`, res.status === 404 ? 'not_immich' : 'http', res.status);
  const text = await res.text();
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    throw new ImmichError(`${url} does not answer like an Immich server`, 'not_immich', res.status);
  }
}

/** Checks URL and key before they are saved: reachable Immich, key accepted,
    asset.read (a search) and – when there is a picture to try it on –
    asset.view (its thumbnail). Returns { version } (null when not told). */
async function checkConnection(url, key) {
  const ping = await call(url, null, '/api/server/ping');
  if (!ping || ping.res !== 'pong') throw new ImmichError(`${url} does not answer like an Immich server`, 'not_immich');
  const found = await call(url, key, '/api/search/metadata', { method: 'POST', body: { size: 1, page: 1, withExif: false } });
  if (!found || !found.assets || !Array.isArray(found.assets.items)) throw new ImmichError(`${url} does not answer like an Immich server`, 'not_immich');
  const first = found.assets.items[0];
  if (first && UUID_RE.test(first.id || '')) {
    let res;
    try {
      res = await fetch(`${url}/api/assets/${first.id}/thumbnail?size=thumbnail`, { headers: { 'x-api-key': key }, signal: AbortSignal.timeout(TIMEOUT_MS) });
      await res.body?.cancel();
    } catch { res = null; }
    if (res && res.status === 403) throw new ImmichError('The API key may search but not show pictures (it needs asset.view too)', 'forbidden', 403);
  }
  let version = null;
  try {
    const v = await call(url, null, '/api/server/version');
    if (v && v.major != null) version = `${v.major}.${v.minor}.${v.patch}`;
  } catch { /* older or locked down: not needed */ }
  await externalDomain(url, { force: true });
  return { version };
}

/** "0:00:12.345000" (Immich ≤ 3.1) or 12345 (ms, later) → seconds, null for none. */
function parseDuration(v) {
  if (typeof v === 'number' && Number.isFinite(v)) return v > 0 ? Math.round(v / 100) / 10 : null;
  if (typeof v !== 'string') return null;
  const m = /^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(v.trim());
  if (!m) return null;
  const s = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return s > 0 ? Math.round(s * 10) / 10 : null;
}

/** An Immich asset → what matching needs; null for what is never shown. */
function normalizeAsset(a) {
  if (!a || typeof a.id !== 'string' || !UUID_RE.test(a.id)) return null;
  if (a.type !== 'IMAGE' && a.type !== 'VIDEO') return null;
  if (a.isTrashed || a.isVisible === false || a.visibility === 'hidden' || a.visibility === 'locked') return null;
  const local = Date.parse(a.localDateTime || '');
  const utc = Date.parse(a.fileCreatedAt || '');
  if (Number.isNaN(local) && Number.isNaN(utc)) return null;
  const ex = a.exifInfo || {};
  const lat = Number(ex.latitude);
  const lon = Number(ex.longitude);
  const gps = ex.latitude != null && ex.longitude != null && Number.isFinite(lat) && Number.isFinite(lon)
    && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
  return {
    id: a.id,
    type: a.type,
    local: Number.isNaN(local) ? utc : local, // wall-clock ms (written as if UTC)
    utc: Number.isNaN(utc) ? local : utc,
    tzKnown: !!ex.timeZone && !Number.isNaN(utc),
    lat: gps ? lat : null,
    lon: gps ? lon : null,
    duration: a.type === 'VIDEO' ? parseDuration(a.duration) : null,
  };
}

/** All pictures and videos taken (fileCreatedAt) between two UTC instants (ms), up to `cap`. */
async function searchAssets(cfg, fromMs, toMs, cap = CAP_PER_QUERY) {
  const out = [];
  const body = { takenAfter: new Date(fromMs).toISOString(), takenBefore: new Date(toMs).toISOString(), withExif: true, size: PAGE_SIZE, page: 1 };
  for (let guard = 0; guard < 50 && out.length < cap; guard++) {
    const r = await call(cfg.url, cfg.api_key, '/api/search/metadata', { method: 'POST', body });
    const page = r && r.assets;
    if (!page || !Array.isArray(page.items)) throw new ImmichError(`${cfg.url} does not answer like an Immich server`, 'not_immich');
    for (const a of page.items) {
      const n = normalizeAsset(a);
      if (n) out.push(n);
    }
    if (!page.items.length) break;
    const nextPage = page.nextPage != null && page.nextPage !== '' ? Number(page.nextPage) : NaN;
    if (Number.isInteger(nextPage) && nextPage > body.page) body.page = nextPage;
    else if (typeof page.nextCursor === 'string' && page.nextCursor && page.nextCursor !== body.cursor) { delete body.page; body.cursor = page.nextCursor; }
    else break;
  }
  return out.slice(0, cap);
}

/* ---------------- matching (pure) ---------------- */

const HM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** A time zone name the browser sent, if Intl knows it. */
function validZone(z) {
  if (typeof z !== 'string' || !z || z.length > 64) return null;
  try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return z; } catch { return null; }
}

/** Minutes east of UTC of `zone` at the instant `ms` (DST included). */
function zoneOffsetMin(zone, ms) {
  try {
    const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone || undefined, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms));
    const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
    const wall = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute), Number(p.second));
    return Math.round((wall - Math.floor(ms / 1000) * 1000) / MIN);
  } catch {
    return 0;
  }
}

/** The tracks' own span in UTC ms (like trackSpan in app.js), or null. */
function tracksSpan(act, summaries) {
  let start = Infinity;
  let end = -Infinity;
  for (const s of summaries) {
    const fix = Date.parse(s.start_time || '');
    const rec = Date.parse(s.rec_start || '');
    const st = Math.min(Number.isNaN(fix) ? Infinity : fix, Number.isNaN(rec) ? Infinity : rec);
    if (st === Infinity) continue;
    const dur = s.duration_s || s.elapsed_s || (summaries.length === 1 ? act.duration_s : 0) || 0;
    const e = Date.parse(s.end_time || '');
    start = Math.min(start, st);
    end = Math.max(end, st + dur * 1000, Number.isNaN(e) ? -Infinity : e);
  }
  if (start === Infinity) return null;
  return { start, end: Math.max(end, start + MIN) };
}

/**
 * When to look, for an activity `act` (time_from, time_to, duration_s) on
 * `date` with its tracks' `summaries`:
 *   null (no exact date) |
 *   { mode: 'day', date } |
 *   { mode: 'span', closed, wall: [from, to], utc: [from, to] | null }
 * wall = local wall-clock ms (as if UTC) incl. the 15-minute margin; utc is set
 * when a track gave a bound (then pictures with a known time zone are compared
 * by instant). `zone` converts between the two when only one side is known:
 * a FIT file's own offset wins, else the browser's zone.
 */
function activityWindow(act, date, summaries = [], zone = null) {
  if (typeof date !== 'string' || !DATE_RE.test(date)) return null;
  const dayStart = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(dayStart)) return null;
  const dayEnd = dayStart + 24 * HOUR;
  const hm = (v) => (typeof v === 'string' && HM_RE.test(v) ? Date.parse(`${date}T${v}:00Z`) : NaN);
  const f = hm(act.time_from);
  const to = hm(act.time_to);
  const tr = tracksSpan(act, summaries);
  const dur = (act.duration_s || 0) * 1000;
  if (Number.isNaN(f) && Number.isNaN(to) && !tr) return { mode: 'day', date };
  const fitOff = summaries.find((s) => Number.isFinite(s.utc_offset_min))?.utc_offset_min;
  const offAt = (utcMs) => (fitOff != null ? fitOff : zoneOffsetMin(zone, utcMs)) * MIN;
  // everything in wall-clock ms first
  let wf = !Number.isNaN(f) ? f : tr ? tr.start + offAt(tr.start) : NaN;
  let wt = !Number.isNaN(to) ? to : tr ? tr.end + offAt(tr.end) : NaN;
  let closed = true;
  if (Number.isNaN(wt)) { if (dur) wt = wf + dur; else { wt = dayEnd; closed = false; } }
  if (Number.isNaN(wf)) { if (dur) wf = wt - dur; else { wf = dayStart; closed = false; } }
  if (wt <= wf) wt = wf + MIN;
  const wall = [wf - MARGIN_MS, wt + MARGIN_MS];
  // a track gave a bound: the same window as UTC instants
  let utc = null;
  if (tr) {
    const uf = !Number.isNaN(f) ? f - offAt(tr.start) : tr.start;
    let ut = !Number.isNaN(to) ? to - offAt(tr.end) : tr.end;
    if (ut <= uf) ut = uf + MIN;
    utc = [uf - MARGIN_MS, ut + MARGIN_MS];
  }
  return { mode: 'span', closed, wall, utc };
}

const KM_PER_DEG = 111.32;

function distKm(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Where the activity was: { pin: [lat, lon] | null, boxes: [[minLat, minLon, maxLat, maxLon]] } or null. */
function activityArea(act, bboxes = []) {
  const pin = act.lat != null && act.lon != null && Number.isFinite(act.lat) && Number.isFinite(act.lon) && !(act.lat === 0 && act.lon === 0)
    ? [act.lat, act.lon] : null;
  const boxes = bboxes.filter((b) => Array.isArray(b) && b.length === 4 && b.every(Number.isFinite) && !(b[0] === 0 && b[1] === 0 && b[2] === 0 && b[3] === 0));
  if (!pin && !boxes.length) return null;
  return { pin, boxes };
}

function inArea(lat, lon, area, radiusKm) {
  if (area.pin && distKm(lat, lon, area.pin[0], area.pin[1]) <= radiusKm) return true;
  for (const [a, b, c, d] of area.boxes) {
    const dLat = radiusKm / KM_PER_DEG;
    const dLon = radiusKm / (KM_PER_DEG * Math.max(0.05, Math.cos((((a + c) / 2) * Math.PI) / 180)));
    if (lat >= a - dLat && lat <= c + dLat && lon >= b - dLon && lon <= d + dLon) return true;
  }
  return false;
}

/** The UTC range to ask Immich for (takenAfter/takenBefore), wide enough for any time zone. */
function queryRange(win) {
  if (!win) return null;
  const [a, b] = win.mode === 'day' ? [Date.parse(`${win.date}T00:00:00Z`), Date.parse(`${win.date}T00:00:00Z`) + 24 * HOUR] : win.wall;
  return [a - QUERY_PAD_MS, b + QUERY_PAD_MS];
}

const localIso = (ms) => new Date(ms).toISOString().slice(0, 19);

/** The pictures of `assets` (normalizeAsset) that belong to an activity with window `win` and area `area`. */
function matchAssets(assets, win, area, radiusKm, webBase = '') {
  if (!win) return [];
  if (win.mode === 'day' && !area) return [];
  const out = [];
  for (const a of assets) {
    let inTime;
    if (win.mode === 'day') inTime = localIso(a.local).slice(0, 10) === win.date;
    else if (win.utc && a.tzKnown) inTime = a.utc >= win.utc[0] && a.utc <= win.utc[1];
    else inTime = a.local >= win.wall[0] && a.local <= win.wall[1];
    if (!inTime) continue;
    const hasGps = a.lat != null;
    if (area) {
      if (hasGps ? !inArea(a.lat, a.lon, area, radiusKm) : !(win.mode === 'span' && win.closed)) continue;
    }
    out.push({
      id: a.id,
      type: a.type,
      taken: localIso(a.local),
      lat: a.lat,
      lon: a.lon,
      no_gps: !hasGps,
      duration: a.duration,
      web_url: webBase ? `${webBase}/photos/${a.id}` : null,
    });
    if (out.length >= CAP_PER_ACTIVITY) break;
  }
  return out.sort((x, y) => (x.taken < y.taken ? -1 : x.taken > y.taken ? 1 : 0));
}

/* ---------------- activities of the DB ---------------- */

/** The user's activity (own or family copy) with what matching needs, or null. */
function loadActivity(userId, activityId) {
  const a = db.prepare(`SELECT a.id, a.day_id, a.time_from, a.time_to, a.duration_s, a.lat, a.lon, a.shared_from, d.date, d.date_precision
    FROM activities a JOIN days d ON d.id = a.day_id WHERE a.id = ? AND a.user_id = ?`).get(activityId, userId);
  return a ? withTracks(a) : null;
}

function loadDayActivities(userId, dayId) {
  const day = db.prepare('SELECT id FROM days WHERE id = ? AND user_id = ?').get(dayId, userId);
  if (!day) return null;
  return db.prepare(`SELECT a.id, a.day_id, a.time_from, a.time_to, a.duration_s, a.lat, a.lon, a.shared_from, d.date, d.date_precision
    FROM activities a JOIN days d ON d.id = a.day_id WHERE a.day_id = ? AND a.user_id = ? ORDER BY a.position, a.id`).all(dayId, userId).map(withTracks);
}

/** A family copy shows its original's tracks (like withSharedTracks in days-store.js). */
function withTracks(a) {
  const rows = db.prepare('SELECT summary, bbox FROM tracks WHERE activity_id = ?').all(a.shared_from || a.id);
  const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
  a.summaries = rows.map((r) => parse(r.summary)).filter((s) => s && typeof s === 'object');
  a.bboxes = rows.map((r) => parse(r.bbox)).filter(Boolean);
  return a;
}

function windowOf(a, zone) {
  return a.date_precision === 'day' ? activityWindow(a, a.date, a.summaries, zone) : null;
}

/* ---------------- offline tolerance ---------------- */

// Per user, in memory: when Immich last answered / failed, and the breaker –
// after a network error, timeout or 5xx nobody calls that user's Immich for
// BREAKER_MS; answers come from the cache meanwhile. Reset by the first
// success and by a settings change.
const health = new Map(); // userId -> { lastOk, lastError, lastErrorCode, openUntil }

const healthOf = (userId) => {
  if (!health.has(userId)) health.set(userId, { lastOk: null, lastError: null, lastErrorCode: null, openUntil: 0 });
  return health.get(userId);
};

/** Is this failure "Immich is down" (breaker) rather than "Immich said no"? */
const isOutage = (e) => e instanceof ImmichError && (e.code === 'unreachable' || (e.code === 'http' && (e.status == null || e.status >= 500)));

function noteOk(userId) {
  const h = healthOf(userId);
  h.lastOk = Date.now();
  h.openUntil = 0;
  h.lastErrorCode = null;
}

function noteFailure(userId, e) {
  const h = healthOf(userId);
  h.lastError = Date.now();
  h.lastErrorCode = e instanceof ImmichError ? e.code : 'unreachable';
  if (!(e instanceof ImmichError) || isOutage(e)) h.openUntil = Date.now() + BREAKER_MS;
}

const breakerOpen = (userId) => healthOf(userId).openUntil > Date.now();

/** What the browser may know about the connection: online true | false | null (not tried yet). */
function healthStatus(userId) {
  const h = healthOf(userId);
  const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
  const online = h.lastErrorCode ? false : h.lastOk ? true : null;
  return { online, last_ok: iso(h.lastOk), last_error: iso(h.lastError), last_error_code: h.lastErrorCode, retry_at: h.openUntil > Date.now() ? iso(h.openUntil) : null };
}

/** A quick look whether Immich answers (GET /api/server/ping), breaker respected. */
async function ping(cfg, userId) {
  if (!breakerOpen(userId)) {
    try {
      const r = await call(cfg.url, null, '/api/server/ping');
      if (!r || r.res !== 'pong') throw new ImmichError(`${cfg.url} does not answer like an Immich server`, 'not_immich');
      if (healthOf(userId).lastErrorCode !== 'unauthorized' && healthOf(userId).lastErrorCode !== 'forbidden') noteOk(userId);
      await externalDomain(cfg.url);
    } catch (e) { noteFailure(userId, e); }
  }
  return healthStatus(userId);
}

/* ---------------- cache ---------------- */

// The last good answer per user + server + UTC range: fresh for FRESH_MS,
// then still served (stale) while Immich is down, up to STALE_MS; LRU by
// Map order, bounded by entries and total assets. Matching runs on every
// call, so an edited activity shows its new matches at once.
const cache = new Map(); // key -> { at, assets }
const pending = new Map(); // key -> promise (one search at a time per key)
let cachedAssets = 0;

const cacheKey = (cfg, userId, range) => `${userId}|${cfg.url}|${range[0]}|${range[1]}`;

function cachePut(key, assets) {
  const old = cache.get(key);
  if (old) { cachedAssets -= old.assets.length; cache.delete(key); }
  cache.set(key, { at: Date.now(), assets });
  cachedAssets += assets.length;
  const now = Date.now();
  for (const [k, v] of cache) {
    if (cache.size <= CACHE_MAX_ENTRIES && cachedAssets <= CACHE_MAX_ASSETS && now - v.at <= STALE_MS) break;
    if (k === key) continue;
    cache.delete(k);
    cachedAssets -= v.assets.length;
  }
}

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > STALE_MS) { cache.delete(key); cachedAssets -= hit.assets.length; return null; }
  cache.delete(key); // most recently used goes last
  cache.set(key, hit);
  return hit;
}

/**
 * The assets of a range: { assets, stale, at }. Fresh cache → no call; breaker
 * open or Immich failing → the last good answer (stale: true); nothing cached →
 * throws the ImmichError.
 */
async function cachedSearch(cfg, userId, range) {
  const key = cacheKey(cfg, userId, range);
  const hit = cacheGet(key);
  if (hit && Date.now() - hit.at < FRESH_MS) return { assets: hit.assets, stale: false, at: hit.at };
  if (breakerOpen(userId)) {
    if (hit) return { assets: hit.assets, stale: true, at: hit.at };
    const h = healthOf(userId);
    throw new ImmichError('Immich is not reachable (waiting before the next try)', h.lastErrorCode === 'http' ? 'http' : 'unreachable');
  }
  let p = pending.get(key);
  if (!p) {
    p = searchAssets(cfg, range[0], range[1]).finally(() => pending.delete(key));
    pending.set(key, p);
  }
  try {
    const assets = await p;
    noteOk(userId);
    cachePut(key, assets);
    return { assets, stale: false, at: Date.now() };
  } catch (e) {
    noteFailure(userId, e);
    if (hit && isOutage(e)) return { assets: hit.assets, stale: true, at: hit.at };
    throw e;
  }
}

/** Settings changed: the breaker starts over; `cache` also drops the user's answers (new server or key). */
function invalidate(userId, { cache: dropCache = true } = {}) {
  health.delete(userId);
  if (!dropCache) return;
  for (const [k, v] of cache) if (k.startsWith(`${userId}|`)) { cache.delete(k); cachedAssets -= v.assets.length; }
}

/**
 * Matches for a list of loaded activities (one Immich search for all of them):
 * { activities: { <activityId>: { assets, mode } }, stale, fetched_at } – mode null
 * for activities without an exact date. Throws an ImmichError when Immich
 * fails and nothing is cached.
 */
async function matchActivities(cfg, userId, acts, zone) {
  const wins = acts.map((a) => windowOf(a, zone));
  const ranges = wins.map(queryRange).filter(Boolean);
  let found = { assets: [], stale: false, at: null };
  if (ranges.length) {
    const range = [Math.min(...ranges.map((r) => r[0])), Math.max(...ranges.map((r) => r[1]))];
    // Immich's external domain (for the links) is asked alongside, at most hourly
    [found] = await Promise.all([cachedSearch(cfg, userId, range), cfg.web_url || breakerOpen(userId) ? null : externalDomain(cfg.url)]);
  }
  const radius = Number(cfg.radius_km) > 0 ? Number(cfg.radius_km) : 5;
  const activities = {};
  acts.forEach((a, i) => {
    activities[a.id] = { assets: matchAssets(found.assets, wins[i], activityArea(a, a.bboxes), radius, linkBase(cfg)), mode: wins[i]?.mode || null };
  });
  return { activities, stale: found.stale, fetched_at: found.at ? new Date(found.at).toISOString() : null };
}

module.exports = {
  ImmichError,
  UUID_RE,
  normalizeUrl,
  serverOnlyUrl,
  externalDomain,
  linkBase,
  settings,
  publicSettings,
  checkConnection,
  searchAssets,
  normalizeAsset,
  parseDuration,
  validZone,
  zoneOffsetMin,
  tracksSpan,
  activityWindow,
  activityArea,
  inArea,
  queryRange,
  matchAssets,
  loadActivity,
  loadDayActivities,
  matchActivities,
  invalidate,
  noteOk,
  noteFailure,
  breakerOpen,
  isOutage,
  healthStatus,
  ping,
  TIMEOUT_MS,
};
