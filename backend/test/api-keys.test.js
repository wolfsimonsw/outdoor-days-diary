// API keys (api-keys.js) and the read API /api/v1 (routes/api-v1.js): keys per
// user with granular read scopes, refused by the internal /api routes, rate
// limited. Made-up accounts, places and tracks only.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-apikeys-'));
const express = require('express');
const { db } = require('../src/db');
const { createSession } = require('../src/auth');
const { InputError } = require('../src/days-store');
const apiKeys = require('../src/api-keys');

const mk = (name, role = 'user') => db.prepare('INSERT INTO users (username, password_hash, role) VALUES (?, ?, ?)').run(name, 'x', role).lastInsertRowid;
const admin = mk('chef', 'admin');
const anna = mk('anna');
const ben = mk('ben');
const kid = mk('kiki', 'kid');
const S = { admin: createSession(admin), anna: createSession(anna), ben: createSession(ben), kid: createSession(kid) };
let server; let base;

const req = async (method, url, { session, key, xkey, body, raw } = {}) => {
  const headers = {};
  if (session) headers.Authorization = `Bearer ${S[session]}`;
  if (key) headers.Authorization = `Bearer ${key}`;
  if (xkey) headers['X-API-Key'] = xkey;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const r = await fetch(`${base}${url}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let json = null;
  if (!raw) { try { json = JSON.parse(text); } catch { json = null; } }
  return { status: r.status, body: json, text, headers: r.headers };
};
const get = (url, key) => req('GET', url, { key });
const newKey = async (who, scopes, extra = {}) => {
  const r = await req('POST', '/api/api-keys', { session: who, body: { name: `test ${scopes.length === 1 ? scopes[0] : scopes.length}`, scopes, ...extra } });
  assert.strictEqual(r.status, 201, JSON.stringify(r.body));
  return r.body;
};
const ALL = apiKeys.SCOPE_KEYS;

const gpx = (start, n, lat0 = 47.1, lon0 = 11.2) => `<?xml version="1.0"?><gpx version="1.1"><trk><name>Made-up loop</name><trkseg>${
  Array.from({ length: n }, (_, i) => `<trkpt lat="${(lat0 + i * 0.0005).toFixed(6)}" lon="${(lon0 + i * 0.0004).toFixed(6)}"><ele>${1000 + i * 3}</ele><time>${new Date(Date.parse(start) + i * 30000).toISOString()}</time></trkpt>`).join('')}</trkseg></trk></gpx>`;

test.before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/days', require('../src/routes/days'));
  app.use('/api/crew', require('../src/routes/crew').router);
  app.use('/api/tracks', require('../src/routes/tracks'));
  app.use('/api/import', require('../src/routes/import'));
  app.use('/api/gear', require('../src/routes/gear'));
  app.use('/api/passes', require('../src/routes/passes'));
  app.use('/api/training', require('../src/routes/training'));
  app.use('/api/users', require('../src/routes/users'));
  app.use('/api/api-keys', require('../src/routes/api-keys'));
  app.use('/api/v1', require('../src/routes/api-v1'));
  app.use('/api', (r, res) => res.status(404).json({ error: 'Not found' }));
  app.use((err, r, res, next) => { // as index.js
    if (err instanceof InputError) return res.status(400).json({ error: err.message, code: 'invalid' });
    if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message, code: err.code });
    res.status(500).json({ error: err.message });
  });
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;

  // anna's made-up log: three dated activities (one with a track, one with gear) and an undated one
  const add = (who, date, activity) => req('POST', '/api/days/activities', { session: who, body: { date, activity } });
  await req('POST', '/api/gear', { session: 'anna', body: { name: 'Tourenski Test', kind: 'ski' } });
  const gearId = (await req('GET', '/api/gear', { session: 'anna' })).body[0].id;
  await add('anna', '2026-01-10', { sport: 'ski', type: 'tour', location: 'Testgipfel', vertical_m: 1200, gear: [gearId] });
  await add('anna', '2026-01-10', { sport: 'ski', type: 'resort', location: 'Testpiste' });
  await add('anna', '2026-02-03', { sport: 'hiking', type: 'hike', location: 'Probeweg', squad: 'Chris' });
  await req('POST', '/api/days', { session: 'anna', body: { season: '2019/20', activities: [{ sport: 'ski', type: 'resort', location: 'Irgendwann' }] } });
  const up = await fetch(`${base}/api/tracks?filename=loop.gpx`, { method: 'POST', headers: { Authorization: `Bearer ${S.anna}` }, body: gpx('2026-03-01T08:00:00Z', 40) }).then((r) => r.json());
  if (!up.track) throw new Error(JSON.stringify(up));
  await req('POST', `/api/tracks/${up.track.id}/attach`, { session: 'anna', body: { day: { date: '2026-03-01' }, activity: { sport: 'hiking', type: 'hike' } } });
  await req('PUT', '/api/passes', { session: 'anna', body: { season: '2025/26', name: 'FTT', price: 500 } });
  // ben: his own day, and he shares one with anna (pairing: ben's crew "Anna" ↔ account anna)
  await add('ben', '2026-01-20', { sport: 'bike', type: 'gravel', location: 'Bens Runde', squad: 'Anna' });
  const crew = (await req('POST', '/api/crew', { session: 'ben', body: { name: 'Anna' } })).body;
  await req('PUT', `/api/crew/${crew.find((c) => c.name === 'Anna').id}/link`, { session: 'ben', body: { username: 'anna' } });
  const inc = (await req('GET', '/api/crew/family', { session: 'anna' })).body.incoming;
  await req('POST', `/api/crew/links/${inc[0].id}`, { session: 'anna', body: { accept: true } });
  await req('GET', '/api/days', { session: 'anna' }); // makes anna's copy
});
test.after(() => server.close());

test('create, use, revoke and expire a key; the token is shown once, only its hash is stored', async () => {
  const { key, token } = await newKey('anna', ['activities:read']);
  assert.match(token, /^odd_[A-Za-z0-9_-]{43}$/);
  assert.strictEqual(key.prefix, token.slice(0, 12));
  assert.deepStrictEqual(key.scopes, ['activities:read']);
  assert.strictEqual(key.include_shared, true);
  assert.strictEqual(key.expires_at, null);
  const row = db.prepare('SELECT * FROM api_keys WHERE id = ?').get(key.id);
  assert.notStrictEqual(row.hash, token);
  assert.ok(!JSON.stringify(row).includes(token.slice(4)));
  const list = (await req('GET', '/api/api-keys', { session: 'anna' })).body;
  assert.ok(list.scopes.find((s) => s.key === 'tracks:read').sensitive);
  assert.ok(!JSON.stringify(list).includes(token.slice(4)), 'the token never comes back');
  // use it: both headers; last_used_at set
  const me = await get('/api/v1/me', token);
  assert.strictEqual(me.status, 200);
  assert.strictEqual(me.headers.get('cache-control'), 'no-store');
  assert.strictEqual(me.headers.get('access-control-allow-origin'), null, 'no CORS');
  assert.deepStrictEqual(me.body.user, { id: anna, username: 'anna' });
  assert.strictEqual(me.body.key.name, key.name);
  assert.strictEqual((await req('GET', '/api/v1/me', { xkey: token })).status, 200);
  const used = db.prepare('SELECT last_used_at FROM api_keys WHERE id = ?').get(key.id).last_used_at;
  assert.ok(used);
  await get('/api/v1/me', token);
  assert.strictEqual(db.prepare('SELECT last_used_at FROM api_keys WHERE id = ?').get(key.id).last_used_at, used, 'written at most once a minute');
  // no key, a wrong one, a session token: 401
  assert.strictEqual((await get('/api/v1/me')).body.code, 'no_key');
  assert.strictEqual((await get('/api/v1/me', `odd_${'A'.repeat(43)}`)).body.code, 'invalid_key');
  assert.strictEqual((await req('GET', '/api/v1/me', { session: 'anna' })).status, 401);
  // read-only
  assert.strictEqual((await req('POST', '/api/v1/activities', { key: token, body: {} })).status, 405);
  // revoke
  const after = await req('DELETE', `/api/api-keys/${key.id}`, { session: 'anna' });
  assert.ok(!after.body.keys.some((k) => k.id === key.id));
  const gone = await get('/api/v1/me', token);
  assert.deepStrictEqual([gone.status, gone.body.code], [401, 'invalid_key']);
  assert.strictEqual((await req('DELETE', `/api/api-keys/${key.id}`, { session: 'anna' })).status, 404);
  // expiry: a date in the past is refused; an expired key stops working (and is listed as expired)
  assert.strictEqual((await req('POST', '/api/api-keys', { session: 'anna', body: { name: 'x', scopes: ['gear:read'], expires_at: '2020-01-01' } })).status, 400);
  const soon = await newKey('anna', ['gear:read'], { expires_in_days: 30 });
  assert.ok(Date.parse(soon.key.expires_at) > Date.now() + 29 * 86400000);
  assert.strictEqual((await get('/api/v1/gear', soon.token)).status, 200);
  db.prepare('UPDATE api_keys SET expires_at = ? WHERE id = ?').run(new Date(Date.now() - 1000).toISOString(), soon.key.id);
  assert.strictEqual((await get('/api/v1/gear', soon.token)).body.code, 'invalid_key');
  assert.strictEqual((await req('GET', '/api/api-keys', { session: 'anna' })).body.keys.find((k) => k.id === soon.key.id).expired, true);
  // bad input
  assert.strictEqual((await req('POST', '/api/api-keys', { session: 'anna', body: { name: 'x', scopes: [] } })).body.code, 'no_scope');
  assert.strictEqual((await req('POST', '/api/api-keys', { session: 'anna', body: { name: 'x', scopes: ['activities:write'] } })).status, 400);
  assert.strictEqual((await req('POST', '/api/api-keys', { session: 'anna', body: { name: '', scopes: ['gear:read'] } })).status, 400);
});

test('a deleted account takes its keys along', async () => {
  const temp = mk('weg');
  const { token } = apiKeys.createKey(temp, { name: 'kurz', scopes: ['profile:read'] });
  assert.strictEqual((await get('/api/v1/profile', token)).status, 200);
  await req('DELETE', `/api/users/${temp}`, { session: 'admin' });
  assert.strictEqual((await get('/api/v1/profile', token)).body.code, 'invalid_key');
});

test('each scope opens its endpoints and nothing else', async () => {
  const ENDPOINTS = {
    'activities:read': ['/api/v1/activities', '/api/v1/days'],
    'tracks:read': [],
    'gear:read': ['/api/v1/gear'],
    'passes:read': ['/api/v1/passes'],
    'training:read': ['/api/v1/training'],
    'family:read': ['/api/v1/crew', '/api/v1/family', '/api/v1/milestones'],
    'profile:read': ['/api/v1/profile'],
    'export:read': ['/api/v1/export'],
  };
  const all = Object.values(ENDPOINTS).flat();
  for (const scope of ALL) {
    const { token } = await newKey('anna', [scope]);
    for (const url of all) {
      const r = await get(url, token);
      if (ENDPOINTS[scope].includes(url)) assert.strictEqual(r.status, 200, `${scope} ${url}`);
      else assert.deepStrictEqual([r.status, r.body.code], [403, 'scope'], `${scope} must not open ${url}`);
    }
    assert.strictEqual((await get('/api/v1/me', token)).status, 200, 'me works with any scope');
  }
  // what the answers hold, as the app has them
  const { token } = await newKey('anna', ALL);
  assert.deepStrictEqual((await get('/api/v1/gear', token)).body, (await req('GET', '/api/gear', { session: 'anna' })).body);
  assert.deepStrictEqual((await get('/api/v1/passes', token)).body, (await req('GET', '/api/passes', { session: 'anna' })).body);
  assert.strictEqual((await get('/api/v1/passes', token)).body[0].price, 500);
  assert.ok((await get('/api/v1/training', token)).body.profile);
  assert.deepStrictEqual((await get('/api/v1/crew', token)).body.map((c) => c.name), ['ben']);
  assert.deepStrictEqual((await get('/api/v1/family', token)).body.members.map((m) => m.username), ['ben']);
  const prof = (await get('/api/v1/profile', token)).body;
  assert.deepStrictEqual([prof.username, prof.role, prof.prefs.south], ['anna', 'user', false]);
  assert.ok(!('password_hash' in prof) && !JSON.stringify(prof).includes('token'));
  assert.strictEqual(db.prepare('SELECT scopes FROM api_keys WHERE hash IS NOT NULL ORDER BY id DESC LIMIT 1').get().scopes, JSON.stringify(ALL));
});

test('the export: the same JSON as the app\'s (its streamed writer)', async () => {
  const { token } = await newKey('anna', ['export:read']);
  const v1 = await get('/api/v1/export', token);
  const app = await req('GET', '/api/import/export', { session: 'anna' });
  assert.strictEqual(v1.status, 200);
  const strip = (x) => ({ ...x, exportedAt: null });
  assert.deepStrictEqual(strip(v1.body), strip(app.body));
  assert.strictEqual(v1.body.tracks.length, 1);
  assert.ok(v1.body.tracks[0].points.length > 10);
});

test('tracks: positions only with tracks:read – GeoJSON, GPX and the original file', async () => {
  const noGeo = (await newKey('anna', ['activities:read'])).token;
  const geo = (await newKey('anna', ['activities:read', 'tracks:read'])).token;
  const withTrack = (await get('/api/v1/activities?from=2026-03-01&to=2026-03-01', noGeo)).body.items[0];
  assert.strictEqual(withTrack.tracks.length, 1);
  assert.ok(withTrack.tracks[0].distance_m > 0);
  assert.ok(!('start_lat' in withTrack.tracks[0]) && !('bbox' in withTrack.tracks[0]), 'no track positions without tracks:read');
  const full = (await get(`/api/v1/activities/${withTrack.id}`, geo)).body;
  assert.ok(full.tracks[0].start_lat && full.tracks[0].bbox);
  assert.strictEqual((await get(`/api/v1/activities/${withTrack.id}/track`, noGeo)).body.needed, 'tracks:read');
  const gj = (await get(`/api/v1/activities/${withTrack.id}/track`, geo)).body;
  assert.strictEqual(gj.type, 'FeatureCollection');
  const f = gj.features[0];
  assert.strictEqual(f.geometry.type, 'LineString');
  assert.deepStrictEqual(f.geometry.coordinates[0], [11.2, 47.1, 1000]);
  assert.strictEqual(f.properties.coordTimes[0], '2026-03-01T08:00:00.000Z');
  assert.strictEqual(f.properties.coordTimes.length, f.geometry.coordinates.length);
  const orig = await req('GET', `/api/v1/activities/${withTrack.id}/track?format=gpx`, { key: geo, raw: true });
  assert.match(orig.text, /Made-up loop/);
  const file = await req('GET', `/api/v1/activities/${withTrack.id}/track?format=original`, { key: geo, raw: true });
  assert.strictEqual(file.text, orig.text);
  // a track-less activity
  const other = (await get('/api/v1/activities?from=2026-02-03&to=2026-02-03&sport=hiking', geo)).body.items[0];
  assert.strictEqual((await get(`/api/v1/activities/${other.id}/track`, geo)).body.code, 'no_track');
  assert.strictEqual((await get(`/api/v1/activities/${withTrack.id}/track?format=kml`, geo)).status, 400);
});

test('internal /api routes refuse keys: settings, admin, key management, data', async () => {
  const { token } = await newKey('anna', ALL);
  for (const [m, url] of [['GET', '/api/days'], ['GET', '/api/gear'], ['GET', '/api/api-keys'], ['POST', '/api/api-keys'],
    ['GET', '/api/users'], ['GET', '/api/import/export'], ['GET', '/api/crew/family'], ['PUT', '/api/passes']]) {
    for (const hdr of [{ key: token }, { xkey: token }]) {
      const r = await req(m, url, { ...hdr, body: m === 'GET' ? undefined : {} });
      assert.strictEqual(r.status, 401, `${m} ${url} must refuse an API key`);
    }
  }
});

test("another user's data never leaks", async () => {
  const { token } = await newKey('anna', ALL);
  const benKey = (await newKey('ben', ALL)).token;
  const benActs = (await get('/api/v1/activities', benKey)).body.items;
  const benOwn = benActs.find((a) => a.location === 'Bens Runde');
  // anna sees her copy of ben's activity (her id), never ben's row itself
  assert.strictEqual((await get(`/api/v1/activities/${benOwn.id}`, token)).status, 404);
  assert.strictEqual((await get(`/api/v1/activities/${benOwn.id}/track`, token)).status, 404);
  const annaActs = (await get('/api/v1/activities?limit=1000', token)).body.items;
  assert.ok(annaActs.every((a) => a.user_id === anna));
  const annaDays = (await get('/api/v1/days?limit=1000', token)).body.items;
  assert.ok(annaDays.every((d) => d.user_id === anna && d.activities.every((a) => a.user_id === anna)));
  const exp = (await get('/api/v1/export', token)).body;
  assert.ok(exp.days.every((d) => d.user_id === anna));
  // ben's export has no trace of anna's own places
  const benExp = (await get('/api/v1/export', benKey)).body;
  assert.ok(!JSON.stringify(benExp).includes('Testgipfel'));
  assert.ok(!JSON.stringify((await get('/api/v1/days?limit=1000', benKey)).body).includes('Probeweg'));
});

test('pagination, filters and limits', async () => {
  const { token } = await newKey('anna', ['activities:read']);
  const all = (await get('/api/v1/activities?limit=1000', token)).body;
  assert.strictEqual(all.total, 6); // 5 own + ben's shared one
  assert.strictEqual(all.next_offset, null);
  // dated ones by date, the undated one last; each carries its day's date
  assert.deepStrictEqual(all.items.map((a) => a.date), ['2026-01-10', '2026-01-10', '2026-01-20', '2026-02-03', '2026-03-01', null]);
  assert.strictEqual(all.items[5].season, '2019/20');
  assert.strictEqual(all.items[0].date_precision, 'day');
  assert.strictEqual(all.items[0].gear.length, 1);
  // pages of two add up to the whole list
  const seen = [];
  let offset = 0;
  while (offset !== null) {
    const p = (await get(`/api/v1/activities?limit=2&offset=${offset}`, token)).body;
    assert.ok(p.items.length <= 2);
    seen.push(...p.items.map((a) => a.id));
    offset = p.next_offset;
  }
  assert.deepStrictEqual(seen, all.items.map((a) => a.id));
  assert.deepStrictEqual((await get('/api/v1/activities?order=desc&limit=1', token)).body.items.map((a) => a.date), ['2026-03-01'], 'newest first, undated still last');
  // filters
  assert.deepStrictEqual((await get('/api/v1/activities?sport=ski&from=2026-01-01', token)).body.items.map((a) => a.type), ['tour', 'resort']);
  assert.strictEqual((await get('/api/v1/activities?from=2026-02&to=2026-02', token)).body.total, 1);
  assert.strictEqual((await get('/api/v1/activities?type=hike', token)).body.total, 2);
  assert.strictEqual((await get('/api/v1/activities?updated_since=2999-01-01', token)).body.total, 0);
  assert.strictEqual((await get('/api/v1/activities?updated_since=2000-01-01T00:00:00Z', token)).body.total, 6);
  // days: 2026-01-10 holds two activities
  const days = (await get('/api/v1/days?limit=2', token)).body;
  assert.strictEqual(days.total, 5);
  assert.deepStrictEqual(days.items[0].activities.map((a) => a.type), ['tour', 'resort']);
  assert.strictEqual(days.next_offset, 2);
  // limits
  for (const bad of ['limit=0', 'limit=1001', 'offset=-1', 'limit=abc', 'from=14.02.2026', 'updated_since=gestern']) {
    const r = await get(`/api/v1/activities?${bad}`, token);
    assert.deepStrictEqual([r.status, r.body.code], [400, 'invalid'], bad);
  }
  assert.strictEqual((await get('/api/v1/nothing-here', token)).status, 404);
});

test('include_shared: the family\'s copies only when the key says so', async () => {
  const yes = (await newKey('anna', ['activities:read', 'tracks:read', 'export:read'])).token;
  const no = (await newKey('anna', ['activities:read', 'tracks:read', 'export:read'], { include_shared: false })).token;
  const copyOf = (items) => items.find((a) => a.shared_from);
  const copy = copyOf((await get('/api/v1/activities', yes)).body.items);
  assert.ok(copy && copy.location === 'Bens Runde' && copy.shared.from === 'ben');
  const without = (await get('/api/v1/activities', no)).body;
  assert.strictEqual(without.total, 5);
  assert.ok(!copyOf(without.items));
  assert.strictEqual((await get(`/api/v1/activities/${copy.id}`, no)).status, 404);
  assert.strictEqual((await get(`/api/v1/activities/${copy.id}`, yes)).status, 200);
  assert.strictEqual((await get('/api/v1/days?limit=100', no)).body.total, 4, 'the copy\'s day (no own activity) is left out');
  // the export is the full backup: copies stay in it either way
  assert.ok((await get('/api/v1/export', no)).body.days.some((d) => d.activities.some((a) => a.shared_from)));
  assert.strictEqual((await get('/api/v1/me', no)).body.key.include_shared, false);
});

test('the rate limit answers 429 with Retry-After, per key', async () => {
  const { token } = await newKey('anna', ['profile:read']);
  const other = (await newKey('anna', ['profile:read'])).token;
  const rs = await Promise.all(Array.from({ length: 45 }, () => get('/api/v1/me', token)));
  const limited = rs.filter((r) => r.status === 429);
  assert.ok(limited.length >= 10, `expected 429s, got ${limited.length}`);
  assert.ok(Number(limited[0].headers.get('retry-after')) >= 1);
  assert.strictEqual(limited[0].body.code, 'rate_limited');
  assert.strictEqual((await get('/api/v1/me', other)).status, 200, 'another key has its own bucket');
  assert.ok(apiKeys._buckets.size <= 1000);
});

test('admins make and revoke keys for any account; a kid account cannot make one', async () => {
  // kid: writes refused by auth.js (read_only); listing its own keys is fine
  const denied = await req('POST', '/api/api-keys', { session: 'kid', body: { name: 'meins', scopes: ['activities:read'] } });
  assert.deepStrictEqual([denied.status, denied.body.code], [403, 'read_only']);
  assert.deepStrictEqual((await req('GET', '/api/api-keys', { session: 'kid' })).body.keys, []);
  // not an admin: refused
  assert.strictEqual((await req('POST', `/api/api-keys/users/${kid}`, { session: 'anna', body: { name: 'x', scopes: ['gear:read'] } })).status, 403);
  assert.strictEqual((await req('GET', `/api/api-keys/users/${anna}`, { session: 'ben' })).status, 403);
  // the admin makes one for the kid
  const made = await req('POST', `/api/api-keys/users/${kid}`, { session: 'admin', body: { name: 'Kikis Uhr', scopes: ['activities:read'] } });
  assert.strictEqual(made.status, 201);
  const me = (await get('/api/v1/me', made.body.token)).body;
  assert.deepStrictEqual(me.user, { id: kid, username: 'kiki' });
  assert.strictEqual(made.body.key.created_by, 'chef');
  const kidList = (await req('GET', '/api/api-keys', { session: 'kid' })).body.keys;
  assert.deepStrictEqual(kidList.map((k) => [k.name, k.created_by]), [['Kikis Uhr', 'chef']]);
  // the kid can't revoke it (a write), the admin can
  assert.strictEqual((await req('DELETE', `/api/api-keys/${made.body.key.id}`, { session: 'kid' })).status, 403);
  const adminView = (await req('GET', `/api/api-keys/users/${kid}`, { session: 'admin' })).body;
  assert.strictEqual(adminView.user.username, 'kiki');
  assert.strictEqual(adminView.keys.length, 1);
  assert.strictEqual((await req('DELETE', `/api/api-keys/users/${anna}/${made.body.key.id}`, { session: 'admin' })).status, 404, 'the key of another account');
  assert.deepStrictEqual((await req('DELETE', `/api/api-keys/users/${kid}/${made.body.key.id}`, { session: 'admin' })).body.keys, []);
  assert.strictEqual((await get('/api/v1/me', made.body.token)).body.code, 'invalid_key');
  assert.strictEqual((await req('GET', '/api/api-keys/users/99999', { session: 'admin' })).status, 404);
  // a user can't revoke someone else's key through their own endpoint
  const annaKey = await newKey('anna', ['gear:read']);
  assert.strictEqual((await req('DELETE', `/api/api-keys/${annaKey.key.id}`, { session: 'ben' })).status, 404);
  assert.strictEqual((await get('/api/v1/gear', annaKey.token)).status, 200);
});
