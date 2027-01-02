// Immich: settings, matching and the media proxy against a local stand-in for
// the Immich API (own temp DATA_DIR). All pictures, places and keys are made up.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-immich-'));
// short timeouts; every search asks Immich again (so the offline tests see calls)
process.env.IMMICH_TIMEOUT_MS = '700';
process.env.IMMICH_FRESH_MS = '1';
process.env.IMMICH_MEDIA_TIMEOUT_MS = '1500';
const express = require('express');
const { db } = require('../src/db');
const { createSession } = require('../src/auth');
const store = require('../src/days-store');
const immich = require('../src/immich');

const KEY = 'made-up-immich-key-AbCd';
const KEY_NO_VIEW = 'made-up-search-only-key-WxYz';
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c6360f8cfc000000301010018dd8db40000000049454e44ae426082', 'hex');
// 3 MB, no two neighbouring bytes alike: big enough to stream in many chunks
const VIDEO = Buffer.alloc(3 * 1024 * 1024);
for (let i = 0; i < VIDEO.length; i++) VIDEO[i] = i % 251;

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
// the made-up place: around 47.0 N / 11.0 E; "far" = 150 km away
const NEAR = { latitude: 47.01, longitude: 11.01 };
const FAR = { latitude: 48.2, longitude: 12.2 };
const asset = (n, { type = 'IMAGE', local, utc, tz = 'Europe/Vienna', gps = NEAR, duration = null }) => ({
  id: uuid(n), type, localDateTime: `${local}.000Z`, fileCreatedAt: `${utc}.000Z`, duration,
  isTrashed: false, visibility: 'timeline',
  exifInfo: { timeZone: tz, latitude: gps ? gps.latitude : null, longitude: gps ? gps.longitude : null },
});
const ASSETS = [
  // 14 Feb: an activity 09:00–12:00 local (UTC+1)
  asset(1, { local: '2026-02-14T10:30:00', utc: '2026-02-14T09:30:00' }), // inside, near
  asset(2, { local: '2026-02-14T13:00:00', utc: '2026-02-14T12:00:00' }), // after the span, near
  asset(3, { type: 'VIDEO', local: '2026-02-14T11:00:00', utc: '2026-02-14T11:00:00', tz: null, gps: null, duration: 12500 }), // action cam: no GPS, no zone
  asset(4, { local: '2026-02-14T10:00:00', utc: '2026-02-14T09:00:00', gps: FAR }), // far away
  asset(5, { local: '2026-02-14T08:50:00', utc: '2026-02-14T07:50:00' }), // 10 min before the start: inside the margin
  asset(6, { local: '2026-02-13T10:00:00', utc: '2026-02-13T09:00:00' }), // the day before
  // 15 Feb: a track 08:00Z–11:00Z (FIT offset +60 → 09:00–12:00 local)
  asset(10, { local: '2026-02-15T12:10:00', utc: '2026-02-15T11:10:00' }), // zone known: 11:10Z, inside the margin
  asset(11, { local: '2026-02-15T12:20:00', utc: '2026-02-15T11:20:00' }), // zone known: 11:20Z, outside
  asset(12, { local: '2026-02-15T11:50:00', utc: '2026-02-15T11:50:00', tz: null }), // no zone: compared by local time
  asset(13, { type: 'AUDIO', local: '2026-02-15T10:00:00', utc: '2026-02-15T09:00:00' }), // never shown
];

const searches = [];
let mock; let mockServer; let mockUrl; let app; let server; let base;
let extDomain = ''; // Immich's "External domain" setting of the stand-in
let hang = false; // the stand-in takes calls but never answers (a machine gone half-way)
let userId; let token; let otherId; let otherToken;
const ids = {};

test.before(async () => {
  mock = express();
  mock.use((req, res, next) => { if (!hang) next(); });
  mock.use(express.json());
  mock.get('/api/server/ping', (req, res) => res.json({ res: 'pong' }));
  mock.get('/api/server/version', (req, res) => res.json({ major: 4, minor: 0, patch: 1 }));
  mock.get('/api/server/config', (req, res) => res.json({ externalDomain: extDomain, isInitialized: true }));
  const auth = (req, res, next) => {
    const k = req.get('x-api-key');
    if (k !== KEY && k !== KEY_NO_VIEW) return res.status(401).json({ message: 'Invalid API key' });
    next();
  };
  mock.post('/api/search/metadata', auth, (req, res) => {
    const b = req.body || {};
    searches.push(b);
    const from = Date.parse(b.takenAfter || '1970-01-01T00:00:00Z');
    const to = Date.parse(b.takenBefore || '2100-01-01T00:00:00Z');
    const list = ASSETS.filter((a) => Date.parse(a.fileCreatedAt) >= from && Date.parse(a.fileCreatedAt) <= to)
      .map((a) => (b.withExif ? a : { ...a, exifInfo: undefined }));
    const size = Math.min(Number(b.size) || 250, 3); // small pages: the client must follow nextPage
    const page = Number(b.page) || 1;
    const items = list.slice((page - 1) * size, page * size);
    res.json({ assets: { total: list.length, count: items.length, items, facets: [], nextPage: page * size < list.length ? String(page + 1) : null } });
  });
  mock.get('/api/assets/:id/thumbnail', auth, (req, res) => {
    if (req.get('x-api-key') === KEY_NO_VIEW) return res.status(403).json({ message: 'Missing required permission: asset.view' });
    if (!ASSETS.some((a) => a.id === req.params.id)) return res.status(404).end();
    res.set('Content-Type', 'image/png').set('X-Size', String(req.query.size)).send(PNG);
  });
  mock.get('/api/assets/:id/video/playback', auth, (req, res) => {
    const m = /^bytes=(\d+)-(\d*)$/.exec(req.get('range') || '');
    if (m) {
      const a = Number(m[1]);
      const z = m[2] ? Number(m[2]) : VIDEO.length - 1;
      res.status(206).set({ 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${a}-${z}/${VIDEO.length}` });
      return res.send(VIDEO.subarray(a, z + 1));
    }
    res.set({ 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes' }).send(VIDEO);
  });
  await new Promise((r) => { mockServer = mock.listen(0, '127.0.0.1', r); });
  mockUrl = `http://127.0.0.1:${mockServer.address().port}`;

  userId = db.prepare("INSERT INTO users (username, password_hash) VALUES ('im', 'x')").run().lastInsertRowid;
  token = createSession(userId);
  otherId = db.prepare("INSERT INTO users (username, password_hash) VALUES ('im2', 'x')").run().lastInsertRowid;
  otherToken = createSession(otherId);

  const mk = (uid, date, acts) => {
    const dayId = store.createDay(uid, store.normalizeDay({ date }), acts.map(() => store.normalizeActivity({ sport: 'ski', type: 'resort' })));
    const rows = db.prepare('SELECT id FROM activities WHERE day_id = ? ORDER BY position, id').all(dayId);
    rows.forEach((r, i) => {
      const a = acts[i];
      db.prepare('UPDATE activities SET time_from = ?, time_to = ?, lat = ?, lon = ?, duration_s = ?, shared_from = ? WHERE id = ?')
        .run(a.from || null, a.to || null, a.lat ?? null, a.lon ?? null, a.dur || null, a.shared_from || null, r.id);
    });
    return { dayId, acts: rows.map((r) => r.id) };
  };
  const d14 = mk(userId, '2026-02-14', [
    { from: '09:00', to: '12:00', lat: 47.0, lon: 11.0 }, // span
    { lat: 47.0, lon: 11.0 }, // no times: whole day with location
    { from: '09:00', to: '12:00' }, // span without position: by time only
    {}, // whole day without position: nothing
  ]);
  ids.day14 = d14.dayId;
  [ids.span, ids.wholeDay, ids.spanNoPos, ids.dayNoPos] = d14.acts;
  const d15 = mk(userId, '2026-02-15', [{}]);
  ids.day15 = d15.dayId;
  ids.track = d15.acts[0];
  db.prepare(`INSERT INTO tracks (user_id, activity_id, day_id, filename, format, summary, points, preview, bbox, start_time)
    VALUES (?, ?, ?, 'made-up.fit', 'fit', ?, '[]', '[]', ?, ?)`).run(userId, ids.track, ids.day15,
    JSON.stringify({ start_time: '2026-02-15T08:00:00.000Z', end_time: '2026-02-15T11:00:00.000Z', duration_s: 10800, utc_offset_min: 60 }),
    JSON.stringify([46.98, 10.98, 47.03, 11.04]), '2026-02-15T08:00:00.000Z');
  ids.month = mk(userId, '2026-02', [{ lat: 47.0, lon: 11.0 }]).acts[0];
  // the other account: its own activity, and a family copy of the track activity
  ids.foreign = mk(otherId, '2026-02-14', [{ lat: 47.0, lon: 11.0 }]).acts[0];
  ids.copy = mk(otherId, '2026-02-15', [{ shared_from: ids.track }]).acts[0];

  app = express();
  app.use(express.json());
  app.use('/api/immich', require('../src/routes/immich'));
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});

test.after(() => { server?.close(); mockServer?.closeAllConnections?.(); mockServer?.close(); });

const req = async (method, p, body, tok = token) => {
  const res = await fetch(base + p, { method, headers: { Authorization: `Bearer ${tok}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, res };
};

test('pure helpers: URL, duration, zone offset', () => {
  assert.strictEqual(immich.normalizeUrl('https://photos.example.org/'), 'https://photos.example.org');
  assert.strictEqual(immich.normalizeUrl(' http://10.0.0.5:2283/api/ '), 'http://10.0.0.5:2283');
  assert.strictEqual(immich.normalizeUrl('https://example.org/immich/api'), 'https://example.org/immich');
  assert.strictEqual(immich.normalizeUrl('ftp://example.org'), null);
  assert.strictEqual(immich.normalizeUrl('not a url'), null);
  assert.strictEqual(immich.parseDuration('0:00:12.500000'), 12.5);
  assert.strictEqual(immich.parseDuration(12500), 12.5);
  assert.strictEqual(immich.parseDuration('0:00:00.00000'), null);
  assert.strictEqual(immich.zoneOffsetMin('Europe/Vienna', Date.parse('2026-02-14T10:00:00Z')), 60);
  assert.strictEqual(immich.zoneOffsetMin('Europe/Vienna', Date.parse('2026-07-14T10:00:00Z')), 120);
  assert.strictEqual(immich.validZone('Not/AZone'), null);
});

test('activityWindow: hand times, track, open end, no date', () => {
  const w = immich.activityWindow({ time_from: '09:00', time_to: '12:00' }, '2026-02-14');
  assert.strictEqual(w.mode, 'span');
  assert.strictEqual(w.closed, true);
  assert.strictEqual(new Date(w.wall[0]).toISOString(), '2026-02-14T08:45:00.000Z'); // wall 08:45
  assert.strictEqual(w.utc, null);
  const open = immich.activityWindow({ time_from: '09:00' }, '2026-02-14');
  assert.strictEqual(open.closed, false);
  assert.strictEqual(new Date(open.wall[1]).toISOString(), '2026-02-15T00:15:00.000Z');
  const dur = immich.activityWindow({ time_from: '09:00', duration_s: 3600 }, '2026-02-14');
  assert.strictEqual(dur.closed, true);
  assert.strictEqual(new Date(dur.wall[1]).toISOString(), '2026-02-14T10:15:00.000Z');
  // a track without an own offset: the browser's zone turns it into local time
  const tr = immich.activityWindow({}, '2026-07-10', [{ start_time: '2026-07-10T08:00:00Z', end_time: '2026-07-10T09:00:00Z' }], 'Europe/Vienna');
  assert.strictEqual(new Date(tr.wall[0]).toISOString(), '2026-07-10T09:45:00.000Z'); // 10:00 CEST − 15 min
  assert.strictEqual(new Date(tr.utc[0]).toISOString(), '2026-07-10T07:45:00.000Z');
  assert.deepStrictEqual(immich.activityWindow({}, '2026-02-14'), { mode: 'day', date: '2026-02-14' });
  assert.strictEqual(immich.activityWindow({ time_from: '09:00' }, '2026-02'), null);
});

test('settings: validation, key check, key never sent back', async () => {
  let r = await req('GET', '/api/immich/settings');
  assert.deepStrictEqual(r.data, { configured: false, url: '', web_url: '', link_base: '', link_source: null, link_warn: false, enabled: false, radius_km: 5, key_last4: null });
  r = await req('PUT', '/api/immich/settings', { url: 'javascript:alert(1)', api_key: KEY });
  assert.strictEqual(r.status, 400);
  r = await req('PUT', '/api/immich/settings', { url: mockUrl });
  assert.strictEqual(r.status, 400); // no key yet
  r = await req('PUT', '/api/immich/settings', { url: mockUrl, api_key: 'wrong-made-up-key' });
  assert.strictEqual(r.status, 400);
  assert.strictEqual(r.data.code, 'immich_unauthorized');
  r = await req('PUT', '/api/immich/settings', { url: 'http://127.0.0.1:1', api_key: KEY });
  assert.strictEqual(r.status, 502);
  assert.strictEqual(r.data.code, 'immich_unreachable');
  r = await req('PUT', '/api/immich/settings', { url: mockUrl, api_key: KEY_NO_VIEW });
  assert.strictEqual(r.status, 400);
  assert.strictEqual(r.data.code, 'immich_forbidden');
  r = await req('PUT', '/api/immich/settings', { url: `${mockUrl}/api/`, api_key: KEY, radius_km: 500 });
  assert.strictEqual(r.status, 400);
  r = await req('PUT', '/api/immich/settings', { url: `${mockUrl}/api/`, api_key: KEY, radius_km: 3 });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  const { status, ...rest } = r.data;
  // 127.0.0.1: a browser on another machine can't open that – link_warn
  assert.deepStrictEqual(rest, { configured: true, url: mockUrl, web_url: '', link_base: mockUrl, link_source: 'url', link_warn: true, enabled: true, radius_km: 3, key_last4: 'AbCd', server_version: '4.0.1' });
  assert.strictEqual(status.online, true);
  r = await req('GET', '/api/immich/settings');
  assert.ok(!JSON.stringify(r.data).includes(KEY));
  assert.strictEqual(r.data.key_last4, 'AbCd');
  // the other account has none of it
  r = await req('GET', '/api/immich/settings', null, otherToken);
  assert.strictEqual(r.data.configured, false);
  r = await req('GET', `/api/immich/activities/${ids.foreign}`, null, otherToken);
  assert.deepStrictEqual(r.data, { assets: [], off: true });
});

test('span: time window, margin, time zones, no-GPS asset, far away', async () => {
  const r = await req('GET', `/api/immich/activities/${ids.span}?tz=Europe/Vienna`);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.data.mode, 'span');
  assert.deepStrictEqual(r.data.assets.map((a) => a.id), [uuid(5), uuid(1), uuid(3)]);
  const video = r.data.assets.find((a) => a.id === uuid(3));
  assert.strictEqual(video.no_gps, true);
  assert.strictEqual(video.type, 'VIDEO');
  assert.strictEqual(video.duration, 12.5);
  assert.strictEqual(video.taken, '2026-02-14T11:00:00');
  assert.strictEqual(r.data.assets[1].web_url, `${mockUrl}/photos/${uuid(1)}`);
  assert.ok(searches.some((b) => b.page === 2), 'follows nextPage');
  assert.ok(searches.every((b) => b.withExif === true || b.size === 1));
  // without a position: by time only (the far one too)
  const np = await req('GET', `/api/immich/activities/${ids.spanNoPos}`);
  assert.deepStrictEqual(np.data.assets.map((a) => a.id), [uuid(5), uuid(4), uuid(1), uuid(3)]);
});

test('track span: zone-known pictures by UTC instant, others by local time', async () => {
  const r = await req('GET', `/api/immich/activities/${ids.track}?tz=UTC`); // the FIT offset wins over tz
  assert.strictEqual(r.data.mode, 'span');
  assert.deepStrictEqual(r.data.assets.map((a) => a.id), [uuid(12), uuid(10)]);
});

test('whole day: location needed, GPS needed', async () => {
  let r = await req('GET', `/api/immich/activities/${ids.wholeDay}`);
  assert.strictEqual(r.data.mode, 'day');
  assert.deepStrictEqual(r.data.assets.map((a) => a.id), [uuid(5), uuid(1), uuid(2)]); // not 3 (no GPS), 4 (far), 6 (day before)
  r = await req('GET', `/api/immich/activities/${ids.dayNoPos}`);
  assert.deepStrictEqual(r.data, { assets: [], mode: 'day' });
});

test('month-only activity gets nothing; other account\'s activity is 404', async () => {
  let r = await req('GET', `/api/immich/activities/${ids.month}`);
  assert.deepStrictEqual(r.data, { assets: [], mode: null });
  r = await req('GET', `/api/immich/activities/${ids.foreign}`);
  assert.strictEqual(r.status, 404);
  r = await req('GET', `/api/immich/day/${ids.day14}`, null, otherToken);
  assert.strictEqual(r.status, 404);
  r = await req('GET', '/api/immich/activities/abc');
  assert.strictEqual(r.status, 404);
});

test('day: every activity in one call', async () => {
  const r = await req('GET', `/api/immich/day/${ids.day14}?tz=Europe/Vienna`);
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(Object.keys(r.data.activities).map(Number).sort((a, b) => a - b), [ids.span, ids.wholeDay, ids.spanNoPos, ids.dayNoPos].sort((a, b) => a - b));
  assert.strictEqual(r.data.activities[ids.span].assets.length, 3);
  assert.strictEqual(r.data.activities[ids.wholeDay].assets.length, 3);
  assert.strictEqual(r.data.activities[ids.dayNoPos].assets.length, 0);
});

test('a family copy matches through its original\'s track', async () => {
  let r = await req('PUT', '/api/immich/settings', { url: mockUrl, api_key: KEY }, otherToken);
  assert.strictEqual(r.status, 200);
  r = await req('GET', `/api/immich/activities/${ids.copy}`, null, otherToken);
  assert.deepStrictEqual(r.data.assets.map((a) => a.id), [uuid(12), uuid(10)]);
  r = await req('DELETE', '/api/immich/settings', null, otherToken);
  assert.strictEqual(r.data.configured, false);
});

test('tickets: thumbnail and video without the bearer header, Range passed through', async () => {
  let r = await fetch(`${base}/api/immich/assets/${uuid(1)}/thumbnail?size=preview`);
  assert.strictEqual(r.status, 401);
  const { data } = await req('POST', '/api/immich/ticket');
  assert.match(data.ticket, /^[0-9a-f]{48}$/);
  r = await fetch(`${base}/api/immich/assets/${uuid(1)}/thumbnail?size=preview&t=${data.ticket}`);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.headers.get('content-type'), 'image/png');
  assert.deepStrictEqual(Buffer.from(await r.arrayBuffer()), PNG);
  r = await fetch(`${base}/api/immich/assets/${uuid(3)}/video?t=${data.ticket}`, { headers: { Range: 'bytes=10-19' } });
  assert.strictEqual(r.status, 206);
  assert.strictEqual(r.headers.get('content-range'), `bytes 10-19/${VIDEO.length}`);
  assert.strictEqual((await r.arrayBuffer()).byteLength, 10);
  // a browser's first request (open end) and a seek: 206 with Immich's Content-Range, exact bytes
  r = await fetch(`${base}/api/immich/assets/${uuid(3)}/video?t=${data.ticket}`, { headers: { Range: 'bytes=0-' } });
  assert.strictEqual(r.status, 206);
  assert.strictEqual(r.headers.get('content-range'), `bytes 0-${VIDEO.length - 1}/${VIDEO.length}`);
  assert.strictEqual(r.headers.get('content-length'), String(VIDEO.length));
  assert.strictEqual(r.headers.get('accept-ranges'), 'bytes');
  assert.strictEqual(r.headers.get('content-encoding'), null); // never compressed here
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(VIDEO));
  r = await fetch(`${base}/api/immich/assets/${uuid(3)}/video?t=${data.ticket}`, { headers: { Range: 'bytes=2000000-' } });
  assert.strictEqual(r.status, 206);
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(VIDEO.subarray(2000000)));
  // without Range: the whole file, 200
  r = await fetch(`${base}/api/immich/assets/${uuid(3)}/video?t=${data.ticket}`);
  assert.strictEqual(r.status, 200);
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(VIDEO));
  r = await fetch(`${base}/api/immich/assets/not-an-id/thumbnail?t=${data.ticket}`);
  assert.strictEqual(r.status, 404);
  r = await fetch(`${base}/api/immich/assets/${uuid(999)}/thumbnail?t=${data.ticket}`);
  assert.strictEqual(r.status, 404);
  r = await fetch(`${base}/api/immich/assets/${uuid(1)}/thumbnail?t=wrong`);
  assert.strictEqual(r.status, 401);
  // bearer header works too
  r = await fetch(`${base}/api/immich/assets/${uuid(1)}/thumbnail`, { headers: { Authorization: `Bearer ${token}` } });
  assert.strictEqual(r.status, 200);
  // the other account's ticket uses its own (missing) Immich
  const other = await req('POST', '/api/immich/ticket', null, otherToken);
  r = await fetch(`${base}/api/immich/assets/${uuid(1)}/thumbnail?t=${other.data.ticket}`);
  assert.strictEqual(r.status, 404);
});

test('plain http and URLs without a scheme (LAN, Tailscale)', () => {
  assert.strictEqual(immich.normalizeUrl('http://192.168.1.20:2283'), 'http://192.168.1.20:2283');
  assert.strictEqual(immich.normalizeUrl('http://immich:2283/'), 'http://immich:2283');
  assert.strictEqual(immich.normalizeUrl('http://immich.example-tailnet.ts.net:2283/api'), 'http://immich.example-tailnet.ts.net:2283');
  assert.strictEqual(immich.normalizeUrl('http://[fd7a:115c:a1e0::1]:2283'), 'http://[fd7a:115c:a1e0::1]:2283');
  assert.strictEqual(immich.normalizeUrl('immich:2283'), 'http://immich:2283');
  assert.strictEqual(immich.normalizeUrl('192.168.1.20:2283/'), 'http://192.168.1.20:2283');
  assert.strictEqual(immich.normalizeUrl('[fd7a::1]:2283'), 'http://[fd7a::1]:2283');
  assert.strictEqual(immich.normalizeUrl('photos.example.org'), 'http://photos.example.org');
  assert.strictEqual(immich.normalizeUrl('javascript:alert(1)'), null);
  assert.strictEqual(immich.normalizeUrl('ftp://example.org'), null);
});

test('links for the browser: web_url › Immich\'s external domain › url, port kept', async () => {
  assert.strictEqual(immich.serverOnlyUrl('http://immich-server:2283'), true); // Docker service name
  assert.strictEqual(immich.serverOnlyUrl('http://localhost:2283'), true);
  assert.strictEqual(immich.serverOnlyUrl('http://127.0.0.1:2283'), true);
  assert.strictEqual(immich.serverOnlyUrl('http://[::1]:2283'), true);
  assert.strictEqual(immich.serverOnlyUrl('http://192.168.1.20:2283'), false);
  assert.strictEqual(immich.serverOnlyUrl('https://photos.example.org'), false);
  assert.strictEqual(immich.serverOnlyUrl('http://[fd7a:115c::5]:2283'), false);
  const linkOf = async () => (await req('GET', `/api/immich/activities/${ids.span}`)).data.assets.find((a) => a.id === uuid(1)).web_url;
  // nothing set: the API address, with its port
  assert.strictEqual(await linkOf(), `${mockUrl}/photos/${uuid(1)}`);
  // Immich has an external domain: used after the next check
  extDomain = 'https://photos.example.org/';
  let r = await req('PUT', '/api/immich/settings', { test: true });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  assert.strictEqual(r.data.link_base, 'https://photos.example.org');
  assert.strictEqual(r.data.link_source, 'immich');
  assert.strictEqual(r.data.link_warn, false);
  assert.strictEqual(await linkOf(), `https://photos.example.org/photos/${uuid(1)}`);
  // typed in: wins, port kept, no check from the server (only the browser reaches it)
  r = await req('PUT', '/api/immich/settings', { web_url: 'nas.example.lan:2283/' });
  assert.strictEqual(r.status, 200, JSON.stringify(r.data));
  assert.strictEqual(r.data.web_url, 'http://nas.example.lan:2283');
  assert.strictEqual(r.data.link_source, 'web_url');
  assert.strictEqual(r.data.url, mockUrl); // the API address stays
  assert.strictEqual(await linkOf(), `http://nas.example.lan:2283/photos/${uuid(1)}`);
  r = await req('PUT', '/api/immich/settings', { web_url: 'ftp://nas.example.lan' });
  assert.strictEqual(r.status, 400);
  r = await req('GET', '/api/immich/settings');
  assert.strictEqual(r.data.web_url, 'http://nas.example.lan:2283');
  // emptied: back to automatic
  extDomain = '';
  r = await req('PUT', '/api/immich/settings', { web_url: '', test: true });
  assert.strictEqual(r.data.web_url, '');
  assert.strictEqual(r.data.link_base, mockUrl);
  assert.strictEqual(await linkOf(), `${mockUrl}/photos/${uuid(1)}`);
});

test('switched off → off', async () => {
  let r = await req('PUT', '/api/immich/settings', { enabled: false });
  assert.strictEqual(r.data.enabled, false);
  r = await req('GET', `/api/immich/activities/${ids.span}`);
  assert.deepStrictEqual(r.data, { assets: [], off: true });
  r = await req('PUT', '/api/immich/settings', { enabled: true });
  assert.strictEqual(r.data.enabled, true);
});

test('Immich offline: stale answers, breaker, unavailable, fast media', async () => {
  immich.invalidate(userId, { cache: false });
  let r = await req('GET', `/api/immich/day/${ids.day14}`);
  assert.strictEqual(r.data.activities[ids.span].assets.length, 3);
  assert.ok(!r.data.stale);
  // the machine stops answering: the last good answer, marked stale, within the timeout
  hang = true;
  await new Promise((r) => setTimeout(r, 5)); // past IMMICH_FRESH_MS (1 ms): the next call asks Immich
  let t0 = Date.now();
  r = await req('GET', `/api/immich/day/${ids.day14}`);
  assert.ok(Date.now() - t0 < 5000, 'answers fast');
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.data.stale, true);
  assert.ok(r.data.fetched_at);
  assert.strictEqual(r.data.activities[ids.span].assets.length, 3);
  // breaker: no call to Immich for a while
  const before = searches.length;
  t0 = Date.now();
  r = await req('GET', `/api/immich/day/${ids.day14}`);
  assert.strictEqual(r.data.stale, true);
  assert.ok(Date.now() - t0 < 300, 'no waiting while the breaker is open');
  assert.strictEqual(searches.length, before);
  // a day never fetched: nothing to show, but no error
  const fresh = store.createDay(userId, store.normalizeDay({ date: '2026-03-01' }), [store.normalizeActivity({ sport: 'ski', type: 'resort' })]);
  r = await req('GET', `/api/immich/day/${fresh}`);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.data.unavailable, true);
  assert.deepStrictEqual(r.data.activities, {});
  const act = db.prepare('SELECT id FROM activities WHERE day_id = ?').get(fresh).id;
  r = await req('GET', `/api/immich/activities/${act}`);
  assert.strictEqual(r.data.unavailable, true);
  assert.deepStrictEqual(r.data.assets, []);
  // media: 503 at once
  const { data } = await req('POST', '/api/immich/ticket');
  t0 = Date.now();
  let m = await fetch(`${base}/api/immich/assets/${uuid(1)}/thumbnail?t=${data.ticket}`);
  assert.strictEqual(m.status, 503);
  assert.ok(Date.now() - t0 < 300);
  // the card's state
  r = await req('GET', '/api/immich/status');
  assert.strictEqual(r.data.online, false);
  assert.ok(r.data.last_ok && r.data.retry_at);
  r = await req('GET', '/api/immich/settings');
  assert.strictEqual(r.data.status.online, false);
  // media without the breaker: the timeout ends the wait
  immich.invalidate(userId, { cache: false });
  t0 = Date.now();
  m = await fetch(`${base}/api/immich/assets/${uuid(1)}/thumbnail?t=${data.ticket}`);
  assert.strictEqual(m.status, 503);
  assert.ok(Date.now() - t0 < 5000);
  // back again: the breaker is still open (no call yet) …
  hang = false;
  r = await req('GET', `/api/immich/day/${ids.day14}`);
  assert.strictEqual(r.data.stale, true);
  // … until it is reset (the settings change, or the time is up)
  immich.invalidate(userId, { cache: false });
  r = await req('GET', `/api/immich/day/${ids.day14}`);
  assert.ok(!r.data.stale);
  r = await req('GET', '/api/immich/status');
  assert.strictEqual(r.data.online, true);
});

test('stand-in stopped: 200 unavailable quickly; settings saved with test: false', async () => {
  hang = false;
  mockServer.closeAllConnections?.();
  await new Promise((r) => mockServer.close(r));
  immich.invalidate(userId, { cache: false });
  const fresh = store.createDay(userId, store.normalizeDay({ date: '2026-03-02' }), [store.normalizeActivity({ sport: 'ski', type: 'resort' })]);
  const t0 = Date.now();
  let r = await req('GET', `/api/immich/day/${fresh}`);
  assert.ok(Date.now() - t0 < 5000);
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.data.unavailable, true);
  assert.strictEqual(r.data.reason, 'immich_unreachable');
  // a day seen before still shows its pictures
  r = await req('GET', `/api/immich/day/${ids.day14}`);
  assert.strictEqual(r.data.stale, true);
  assert.strictEqual(r.data.activities[ids.span].assets.length, 3);
  // saving a new address while it is down: refused with the check …
  r = await req('PUT', '/api/immich/settings', { url: 'http://immich:2283', api_key: KEY });
  assert.strictEqual(r.status, 502);
  assert.strictEqual(r.data.code, 'immich_unreachable');
  // … saved with test: false
  r = await req('PUT', '/api/immich/settings', { url: 'immich:2283', api_key: KEY, test: false });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.data.unverified, true);
  assert.strictEqual(r.data.url, 'http://immich:2283');
  assert.strictEqual(r.data.key_last4, 'AbCd');
  // the settings test of a saved server that is down: 502 (the caller needs to know)
  r = await req('PUT', '/api/immich/settings', { test: true });
  assert.strictEqual(r.status, 502);
  r = await req('DELETE', '/api/immich/settings');
  assert.strictEqual(r.data.configured, false);
});
