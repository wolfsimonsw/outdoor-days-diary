// Piste and lift distance of resort tracks (1.1.9): the split at import and
// the repair that fills it in for tracks stored before.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-lift-'));
const { db } = require('../src/db');
const { processTrack, liftShare } = require('../src/parsers/track');
const { createImporter } = require('../src/activity-import');
const { repairLiftDistance } = require('../src/repair');
const { buildFit } = require('./fit-builder');

/** n laps: a lift of 10 minutes up (600 m), a run of 6 minutes down. */
function resortDay(n = 4) {
  const t0 = Date.parse('2026-03-14T08:45:00Z') / 1000;
  const pts = [];
  let t = t0;
  let ele = 1200;
  for (let r = 0; r < n; r++) {
    for (let i = 0; i < 10; i++) { pts.push({ t, lat: 47.2 + i * 4e-4, lon: 11.4, ele }); ele += 60; t += 60; }
    for (let i = 0; i < 10; i++) { pts.push({ t, lat: 47.204 - i * 4e-4, lon: 11.401, ele }); ele -= 60; t += 60; }
  }
  return pts;
}

test('liftShare: climbing legs are lift, the rest is piste; small bumps and no elevation are not', () => {
  // up 400 m over 1 km, down 400 m over 3 km: a quarter on the lift
  const eles = [0, 100, 200, 300, 400, 300, 200, 100, 0];
  const cum = [0, 250, 500, 750, 1000, 1750, 2500, 3250, 4000];
  assert.strictEqual(liftShare(eles, cum), 0.25);
  assert.strictEqual(liftShare([0, 20, 0, 20, 0], [0, 100, 200, 300, 400]), 0); // under the 25 m turn
  assert.strictEqual(liftShare([null, null], [0, 100]), null);
});

test('import: a resort track gets lift_m + piste_m = distance_m', () => {
  const s = processTrack('ski.fit', buildFit(resortDay(), { sport: 13, serial: 1 })).summary;
  assert.strictEqual(s.runs, 4);
  assert.ok(s.lift_m > 0 && s.piste_m > 0, JSON.stringify(s));
  assert.strictEqual(s.lift_m + s.piste_m, s.distance_m);
  // same distance up and down: about half each
  assert.ok(Math.abs(s.lift_m - s.piste_m) < s.distance_m * 0.15, `${s.lift_m} / ${s.piste_m}`);
});

test('repair: tracks stored before get the split from their points, once', () => {
  const user = db.prepare("INSERT INTO users (username, password_hash) VALUES ('l', 'x')").run().lastInsertRowid;
  assert.strictEqual(createImporter(user).add({ buf: buildFit(resortDay(3), { sport: 13, serial: 2 }), filename: 'old.fit' }), 'imported');
  const tr = db.prepare('SELECT id, summary FROM tracks WHERE user_id = ?').get(user);
  const want = JSON.parse(tr.summary);
  const old = { ...want };
  delete old.lift_m; delete old.piste_m; // as stored by 1.1.8
  db.prepare('UPDATE tracks SET summary = ? WHERE id = ?').run(JSON.stringify(old), tr.id);
  const r = repairLiftDistance();
  assert.ok(r.withElevation >= 1);
  const now = JSON.parse(db.prepare('SELECT summary FROM tracks WHERE id = ?').get(tr.id).summary);
  assert.strictEqual(now.lift_m + now.piste_m, now.distance_m);
  assert.ok(Math.abs(now.lift_m - want.lift_m) < want.distance_m * 0.05, `${now.lift_m} vs ${want.lift_m}`);
  assert.deepStrictEqual(repairLiftDistance(), { tracks: 0, withElevation: 0 }); // nothing left to do
});
