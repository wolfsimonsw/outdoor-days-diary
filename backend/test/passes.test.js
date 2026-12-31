// Season passes (routes/passes.js), the southern hemisphere preference and
// the southern training season. Own temp DATA_DIR.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-passes-'));
const express = require('express');
const { db } = require('../src/db');
const { createSession } = require('../src/auth');
const { periodRange, dayNo } = require('../src/training');

const user = db.prepare("INSERT INTO users (username, password_hash) VALUES ('p', 'x')").run().lastInsertRowid;
const other = db.prepare("INSERT INTO users (username, password_hash) VALUES ('q', 'x')").run().lastInsertRowid;
const H = { Authorization: `Bearer ${createSession(user)}`, 'Content-Type': 'application/json' };
const H2 = { Authorization: `Bearer ${createSession(other)}`, 'Content-Type': 'application/json' };
let server;
let base;
const call = (method, url, body, headers = H) => fetch(`${base}${url}`, { method, headers, body: body ? JSON.stringify(body) : undefined })
  .then(async (r) => ({ status: r.status, body: await r.json() }));

test.before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/passes', require('../src/routes/passes'));
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test('a pass is saved, replaced by season + name, edited and deleted', async () => {
  let r = await call('PUT', '/api/passes', { season: '2025/26', price: '589,50 €' });
  assert.strictEqual(r.status, 200);
  assert.deepStrictEqual(r.body, [{ id: r.body[0].id, season: '2025/26', name: 'FTT', price: 589.5, family: false, members: [], day_price: null, valid_from: null, valid_to: null }]);
  // the same season and name again: replaced, not doubled
  r = await call('PUT', '/api/passes', { season: '2025/26', name: 'FTT', price: 600, day_price: 72, members: [{ name: ' Anna ', price: '300' }, { name: 'anna' }, { name: '' }] });
  assert.strictEqual(r.body.length, 1);
  assert.deepStrictEqual(r.body[0].members, [{ name: 'Anna', price: 300 }]);
  assert.strictEqual(r.body[0].day_price, 72);
  // a family pass: one price, members without their own
  r = await call('PUT', '/api/passes', { id: r.body[0].id, season: '2025/26', name: 'FTT', price: 1200, family: true, members: [{ name: 'Anna', price: 300 }, { name: 'Leo' }] });
  assert.strictEqual(r.body[0].family, true);
  assert.deepStrictEqual(r.body[0].members, [{ name: 'Anna', price: null }, { name: 'Leo', price: null }]);
  // southern seasons are years; a second pass in the season
  r = await call('PUT', '/api/passes', { season: '2026', name: 'Epic', price: 900 });
  r = await call('PUT', '/api/passes', { season: '2025/26', name: 'Stubai', price: 400 });
  assert.deepStrictEqual(r.body.map((p) => `${p.season} ${p.name}`), ['2026 Epic', '2025/26 FTT', '2025/26 Stubai']);
  // renaming onto an existing one is refused
  const stubai = r.body.find((p) => p.name === 'Stubai');
  assert.strictEqual((await call('PUT', '/api/passes', { id: stubai.id, season: '2025/26', name: 'FTT' })).status, 409);
  // nobody else sees or changes them
  assert.deepStrictEqual((await call('GET', '/api/passes', null, H2)).body, []);
  assert.strictEqual((await call('PUT', '/api/passes', { id: stubai.id, season: '2025/26', price: 1 }, H2)).status, 404);
  await call('DELETE', `/api/passes/${stubai.id}`, null, H2);
  assert.strictEqual((await call('GET', '/api/passes')).body.length, 3);
  r = await call('DELETE', `/api/passes/${stubai.id}`);
  assert.strictEqual(r.body.length, 2);
});

test('bad input is refused', async () => {
  for (const body of [
    { season: '25/26', price: 1 },
    { season: '2025/26', price: -5 },
    { season: '2025/26', price: 'free' },
    { season: '2025/26', price: 100, family: true, members: [] },
    { season: '2025/26', name: 'x'.repeat(61) },
    { season: '2025/26', members: Array.from({ length: 13 }, (_, i) => ({ name: `M${i}` })) },
    { season: '2025/26', valid_from: '2025-10-01' },
    { season: '2025/26', valid_from: '2026-10-01', valid_to: '2026-09-30' },
    { season: '2025/26', valid_from: '2025-10-01', valid_to: '2028-09-30' },
    { season: '2025/26', valid_from: '1.10.2025', valid_to: '2026-09-30' },
  ]) assert.strictEqual((await call('PUT', '/api/passes', body)).status, 400, JSON.stringify(body));
});

test('southern hemisphere preference', async () => {
  let r = await call('GET', '/api/auth/me');
  assert.strictEqual(r.body.user.south, false);
  r = await call('PUT', '/api/auth/prefs', { south: true });
  assert.strictEqual(r.body.user.south, true);
  assert.strictEqual(r.body.user.skiTab, true); // untouched
  assert.strictEqual((await call('GET', '/api/auth/me')).body.user.south, true);
  assert.strictEqual((await call('PUT', '/api/auth/prefs', { south: 'yes' })).status, 400);
  assert.strictEqual((await call('PUT', '/api/auth/prefs', {})).status, 400);
  r = await call('PUT', '/api/auth/prefs', { skiTab: false });
  assert.deepStrictEqual([r.body.user.skiTab, r.body.user.south], [false, true]);
});

test('a training goal per season: Aug–Jul, or the calendar year in the south', () => {
  const today = dayNo('2026-03-10');
  const fmt = ([s, e]) => [s, e].map((n) => new Date(n * 86400000).toISOString().slice(0, 10));
  assert.deepStrictEqual(fmt(periodRange({ period: 'season' }, today)), ['2025-08-01', '2026-07-31']);
  assert.deepStrictEqual(fmt(periodRange({ period: 'season' }, today, true)), ['2026-01-01', '2026-12-31']);
});

test('a lift pass on summer activities; the bike ticket only for downhill', () => {
  const store = require('../src/days-store');
  const det = (sport, type, details) => { const d = store.normalizeActivity({ sport, type, details }).details; return typeof d === 'string' ? JSON.parse(d) : d || {}; };
  assert.deepStrictEqual(det('hiking', 'hike', { pass: 'FTT' }), { pass: 'FTT' });
  assert.deepStrictEqual(det('paragliding', 'flight', { pass: 'FTT' }), { pass: 'FTT' });
  assert.deepStrictEqual(det('bike', 'downhill', { pass: 'FTT', bike_ticket: '25€' }), { pass: 'FTT', bike_ticket: '25€' });
  assert.deepStrictEqual(det('bike', 'road', { pass: 'FTT', bike_ticket: '25€' }), {});
});

test('validity dates: saved, changed, cleared', async () => {
  let r = await call('PUT', '/api/passes', { season: '2026/27', name: 'Gravity Card', price: 680, valid_from: '2026-04-04', valid_to: '2026-11-08' });
  let g = r.body.find((p) => p.name === 'Gravity Card');
  assert.deepStrictEqual([g.valid_from, g.valid_to], ['2026-04-04', '2026-11-08']);
  r = await call('PUT', '/api/passes', { id: g.id, season: '2026/27', name: 'Gravity Card', price: 680, valid_from: '2026-05-01', valid_to: '2026-10-31' });
  g = r.body.find((p) => p.name === 'Gravity Card');
  assert.deepStrictEqual([g.valid_from, g.valid_to], ['2026-05-01', '2026-10-31']);
  r = await call('PUT', '/api/passes', { id: g.id, season: '2026/27', name: 'Gravity Card', price: 680 });
  g = r.body.find((p) => p.name === 'Gravity Card');
  assert.deepStrictEqual([g.valid_from, g.valid_to], [null, null]);
});
