// Garmin sync against a local stand-in for the Personal API (own temp DATA_DIR).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-garmin-'));
process.env.GARMIN_PAUSE_MS = '0';
const express = require('express');
const { db } = require('../src/db');
const { createSession } = require('../src/auth');
const { makeZip } = require('../src/xlsx-template');
const store = require('../src/days-store');
const garmin = require('../src/garmin');
const { buildFit, line, gpx } = require('./fit-builder');
const { readZip } = require('../src/parsers/xlsx');

const readZipFit = (zipBuf) => { const z = readZip(zipBuf); return z.readBuffer(z.names()[0]); };

const KEY = 'test-key-1234';
const jwt = `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 86400 })).toString('base64url')}.sig`;

const tourPts = line('2026-02-01T08:00:00Z', 120);
const bikePts = line('2026-02-03T14:00:00Z', 80, { lat: 47.26, ele: 600, climb: 2 });
const ACTIVITIES = [
  // newest first, as Garmin lists them
  { activityId: 5004, activityName: 'Laufband', activityType: { typeKey: 'treadmill_running' }, startTimeLocal: '2026-02-04 19:00:00', startTimeGMT: '2026-02-04 18:00:00', duration: 1800, distance: 5000 },
  { activityId: 5003, activityName: 'Kraft', activityType: { typeKey: 'strength_training' }, startTimeLocal: '2026-02-04 07:00:00', startTimeGMT: '2026-02-04 06:00:00', duration: 2400 },
  { activityId: 5002, activityName: 'Feierabendrunde', activityType: { typeKey: 'mountain_biking' }, startTimeLocal: '2026-02-03 15:00:00', startTimeGMT: '2026-02-03 14:00:00', duration: 2400, distance: 15000, elevationGain: 160 },
  { activityId: 5001, activityName: 'Skitour Rosskogel', activityType: { typeKey: 'backcountry_skiing' }, startTimeLocal: '2026-02-01 09:00:00', startTimeGMT: '2026-02-01 08:00:00', duration: 3570 },
  { activityId: 5000, activityName: 'Schon von Strava da', activityType: { typeKey: 'hiking' }, startTimeLocal: '2026-01-25 10:00:00', startTimeGMT: '2026-01-25 09:00:00', duration: 3000 },
];
const FILES = {
  5001: makeZip([{ name: '5001_ACTIVITY.fit', data: buildFit(tourPts, { sport: 13, subSport: 37, manufacturer: 1, serial: 77, offsetMin: 60 }) }]),
  5002: makeZip([{ name: '5002_ACTIVITY.fit', data: buildFit(bikePts, { sport: 2, subSport: 8, manufacturer: 1, serial: 77, offsetMin: 60 }) }]),
  5004: makeZip([{ name: '5004_ACTIVITY.fit', data: buildFit([], { sport: 1, subSport: 1, manufacturer: 1, serial: 77, start: Date.parse('2026-02-04T18:00:00Z') / 1000, elapsed: 1800 }) }]),
};

const calls = [];
let mock; let api; let server; let base; let token; let userId; let failWith = null;
test.before(async () => {
  mock = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    calls.push(`${req.method} ${u.pathname}${u.search}`);
    if (failWith) { res.writeHead(failWith); return res.end(); }
    if (u.pathname === '/personalapitoken-service/personal-api/personal-api-key/token') {
      if (req.method !== 'POST' || req.headers.authorization !== `ApiKey ${KEY}`) { res.writeHead(401); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      return res.end(jwt);
    }
    if (req.headers.authorization !== `Bearer ${jwt}`) { res.writeHead(401); return res.end(); }
    if (u.pathname === '/activitylist-service/activities/search/activities') {
      const from = u.searchParams.get('startDate');
      const to = u.searchParams.get('endDate');
      const start = Number(u.searchParams.get('start'));
      const limit = Number(u.searchParams.get('limit'));
      const list = ACTIVITIES.filter((a) => a.startTimeLocal.slice(0, 10) >= from && a.startTimeLocal.slice(0, 10) <= to).slice(start, start + limit);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify(list));
    }
    const m = /^\/download-service\/files\/activity\/(\d+)$/.exec(u.pathname);
    if (m && FILES[m[1]]) { res.writeHead(200, { 'Content-Type': 'application/zip' }); return res.end(FILES[m[1]]); }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  process.env.GARMIN_API_BASE = `http://127.0.0.1:${mock.address().port}`;

  userId = db.prepare("INSERT INTO users (username, password_hash) VALUES ('g', 'x')").run().lastInsertRowid;
  token = createSession(userId);
  // a hike imported from Strava before: same start as Garmin's 5000
  const dayId = store.createDay(userId, Object.assign(store.normalizeDay({ date: '2026-01-25' }), { source: 'strava' }), [store.normalizeActivity({ sport: 'hiking', type: 'hike' })]);
  const actId = db.prepare('SELECT id FROM activities WHERE day_id = ?').get(dayId).id;
  const { saveTrack, linkTrack } = require('../src/routes/tracks');
  const t = saveTrack(userId, 'hike.gpx', Buffer.from(gpx(line('2026-01-25T09:00:20Z', 40)))); // 20 s later than Garmin's start
  linkTrack(t.id, actId);

  api = express();
  api.use(express.json());
  api.use('/api/garmin', require('../src/routes/garmin'));
  api.use('/api/import/files', require('../src/routes/files'));
  api.use((err, req, res, next) => res.status(500).json({ error: err.message }));
  await new Promise((r) => { server = api.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => { server.close(); mock.close(); });

const call = (method, p, body) => fetch(base + p, {
  method,
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: body === undefined ? undefined : JSON.stringify(body),
}).then(async (r) => ({ status: r.status, body: await r.json() }));

async function waitIdle() {
  for (let i = 0; i < 200 && garmin.isRunning(userId); i++) await new Promise((r) => setTimeout(r, 20));
}

test('setup checks the key and never sends it back', async () => {
  assert.deepStrictEqual((await call('GET', '/api/garmin')).body, { configured: false, running: false });
  const wrong = await call('PUT', '/api/garmin', { apiKey: 'wrong', since: '2026-01-01' });
  assert.strictEqual(wrong.status, 400);
  assert.strictEqual(wrong.body.code, 'garmin_auth');
  assert.strictEqual((await call('PUT', '/api/garmin', { apiKey: KEY, since: '2026-13-01' })).status, 400);
  assert.strictEqual((await call('POST', '/api/garmin/sync')).status, 400); // not set up yet
  const ok = await call('PUT', '/api/garmin', { apiKey: KEY, since: '2026-01-01', includeIndoor: false });
  assert.strictEqual(ok.status, 200, JSON.stringify(ok.body));
  assert.strictEqual(ok.body.keyHint, '…1234');
  assert.ok(!JSON.stringify(ok.body).includes(KEY));
});

test('a sync imports new activities with their FIT files and skips the rest', async () => {
  calls.length = 0;
  const st = await call('POST', '/api/garmin/sync');
  assert.strictEqual(st.status, 202);
  await waitIdle();
  const s = (await call('GET', '/api/garmin')).body;
  assert.strictEqual(s.lastError, null);
  const r = s.lastReport;
  assert.strictEqual(r.checked, 5);
  assert.strictEqual(r.imported, 2); // tour, bike
  assert.strictEqual(r.duplicates, 1); // the hike from Strava, found without a download
  assert.strictEqual(r.skipped, 2); // strength and treadmill: indoor by their Garmin type
  // neither the duplicate nor the indoor sessions were downloaded
  for (const id of [5000, 5003, 5004]) assert.ok(!calls.some((c) => c.includes(`/activity/${id}`)), id);
  assert.ok(calls.some((c) => c.includes('/activity/5001')));

  const acts = db.prepare("SELECT a.*, d.date, d.source, d.notes FROM activities a JOIN days d ON d.id = a.day_id WHERE a.user_id = ? AND a.external_id LIKE 'garmin:%' ORDER BY d.date").all(userId);
  assert.deepStrictEqual(acts.map((a) => [a.external_id, a.date, a.sport, a.type, a.source, a.notes]), [
    ['garmin:5001', '2026-02-01', 'ski', 'tour', 'garmin', 'Skitour Rosskogel'],
    ['garmin:5002', '2026-02-03', 'bike', 'mtb', 'garmin', 'Feierabendrunde'],
  ]);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM tracks WHERE user_id = ?').get(userId).n, 3);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM tracks WHERE user_id = ? AND activity_id IS NULL').get(userId).n, 0);
  assert.strictEqual(s.seen, 5);
});

test('the next run downloads nothing again; reset and indoor bring the rest', async () => {
  calls.length = 0;
  db.prepare('UPDATE garmin_sync SET last_run_at = NULL WHERE user_id = ?').run(userId);
  await garmin.syncDue();
  assert.ok(!calls.some((c) => c.includes('/download-service/')), calls.join('\n'));
  assert.strictEqual((await call('GET', '/api/garmin')).body.lastReport.checked, 0);
  // the list starts a few days before the last run, not at "since"
  assert.ok(calls.some((c) => !c.includes('startDate=2026-01-01')));

  await call('PUT', '/api/garmin', { includeIndoor: true });
  await call('POST', '/api/garmin/reset');
  await call('POST', '/api/garmin/sync');
  await waitIdle();
  const r = (await call('GET', '/api/garmin')).body.lastReport;
  assert.strictEqual(r.alreadyImported, 2);
  assert.strictEqual(r.duplicates, 1);
  assert.strictEqual(r.imported, 2); // strength (no file: from Garmin's totals) and treadmill (FIT without GPS)
  const k = db.prepare("SELECT * FROM activities WHERE user_id = ? AND external_id = 'garmin:5003'").get(userId);
  assert.strictEqual(k.sport, 'fitness');
  assert.strictEqual(k.duration_s, 2400);
});

test('an export with a synced recording knows it by its FIT id', async () => {
  const fit = readZipFit(FILES[5001]);
  const up = await fetch(`${base}/api/import/files/upload?name=x.fit`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream' }, body: fit }).then((r) => r.json());
  const pv = await call('POST', `/api/import/files/${up.token}/scan`, {});
  assert.strictEqual(pv.body.imported, 1);
  const r = await call('POST', `/api/import/files/${up.token}/import`, { map: {} });
  assert.strictEqual(r.body.alreadyImported, 1);
  assert.strictEqual(r.body.imported, 0);
});

test('a refused key is reported, and the setup can be removed', async () => {
  failWith = 401;
  garmin._tokens.clear();
  await call('POST', '/api/garmin/sync');
  await waitIdle();
  assert.strictEqual((await call('GET', '/api/garmin')).body.lastError, 'auth');
  failWith = null;
  const del = await call('DELETE', '/api/garmin');
  assert.deepStrictEqual(del.body, { configured: false, running: false });
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM garmin_seen WHERE user_id = ?').get(userId).n, 0);
});
