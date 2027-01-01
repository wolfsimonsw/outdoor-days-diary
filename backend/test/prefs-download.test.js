// The account's ski tab switch (PUT /api/auth/prefs) and "Backup
// herunterladen" (a fresh archive streamed to the browser, also without
// BACKUP_DIR): the download restores like a stored backup and leaves the
// transient tmp/ folder out.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-dl-'));
process.env.DATA_DIR = path.join(root, 'data');
delete process.env.BACKUP_DIR; // the download must work without it
const express = require('express');
const { TRACK_DIR } = require('../src/db');
const { walkTar } = require('../src/restore');

let base; let server; let token;
test.before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  app.use('/api/backups', require('../src/routes/backups'));
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

const call = (method, p, body, tok = token) => fetch(base + p, {
  method,
  headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) },
  body: body && JSON.stringify(body),
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

test('the ski tab is on by default and can be switched off per account', async () => {
  const boot = await call('POST', '/api/auth/bootstrap', { username: 'anna', password: 'secret123' }, null);
  assert.strictEqual(boot.status, 200);
  token = boot.body.token;
  assert.strictEqual(boot.body.user.skiTab, true);

  assert.strictEqual((await call('PUT', '/api/auth/prefs', { skiTab: 'no' })).status, 400);
  const off = await call('PUT', '/api/auth/prefs', { skiTab: false });
  assert.strictEqual(off.body.user.skiTab, false);
  assert.strictEqual((await call('GET', '/api/auth/me')).body.user.skiTab, false);
  const login = await call('POST', '/api/auth/login', { username: 'anna', password: 'secret123' }, null);
  assert.strictEqual(login.body.user.skiTab, false);
  assert.strictEqual((await call('PUT', '/api/auth/prefs', { skiTab: true })).body.user.skiTab, true);
  assert.strictEqual((await call('PUT', '/api/auth/prefs', { skiTab: true }, null)).status, 401);
});

test('milestone auto-detection can be switched off per account (PUT /api/auth/prefs { msAuto })', async () => {
  assert.strictEqual((await call('GET', '/api/auth/me')).body.user.msAuto, true); // default on
  assert.strictEqual((await call('PUT', '/api/auth/prefs', { msAuto: 'off' })).status, 400);
  assert.strictEqual((await call('PUT', '/api/auth/prefs', { msAuto: false })).body.user.msAuto, false);
  assert.strictEqual((await call('GET', '/api/auth/me')).body.user.msAuto, false);
  assert.strictEqual((await call('PUT', '/api/auth/prefs', { msAuto: true })).body.user.msAuto, true);
});

test('"Backup herunterladen" streams a restorable archive without BACKUP_DIR', async () => {
  fs.writeFileSync(path.join(TRACK_DIR, '7.gpx'), '<gpx>ride</gpx>');
  fs.mkdirSync(path.join(process.env.DATA_DIR, 'tmp'), { recursive: true });
  fs.writeFileSync(path.join(process.env.DATA_DIR, 'tmp', 'strava-upload.zip'), 'big upload');

  // a ticket is needed: the session token alone in a URL is not accepted
  assert.strictEqual((await fetch(`${base}/api/backups/now/download`)).status, 401);
  const { body: { url } } = await call('POST', '/api/backups/now/download-ticket');
  const res = await fetch(base + url);
  assert.strictEqual(res.status, 200);
  assert.match(res.headers.get('content-disposition'), /attachment; filename="outdoor-days-diary-\d{4}-\d{2}-\d{2}_\d{6}\.tar"/);
  const file = path.join(root, 'download.tar');
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));

  const names = [];
  let dbBytes = null;
  walkTar(file, (e) => { names.push(e.name); if (e.name === 'backup.db') dbBytes = e.read(); });
  assert.strictEqual(names[0], 'backup.db');
  assert.ok(names.includes('tracks/7.gpx'), names.join(', '));
  assert.ok(!names.some((n) => n.startsWith('tmp')), `tmp/ must not be in it: ${names.join(', ')}`);
  assert.strictEqual(dbBytes.subarray(0, 15).toString(), 'SQLite format 3');

  // the snapshot is gone again (removed right after the last byte is sent)
  const left = () => fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('odd-snapshot-'));
  for (let i = 0; i < 50 && left().length; i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepStrictEqual(left(), []);
});
