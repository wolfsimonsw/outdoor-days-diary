// 1.2.1: surfing and diving are sports of their own – mapping, the move of
// older water:surf / water:dive entries, and a dive computer's depth.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-surfdive-'));
const { db, migrate } = require('../src/db');
const store = require('../src/days-store');
const { mapLabel } = require('../src/sport-map');
const { processTrack } = require('../src/parsers/track');
const { saveTrack, linkTrack } = require('../src/routes/tracks');
const { FIT_EPOCH } = require('./fit-builder');
const SPORTS = require('../public/app/sports');

const user = db.prepare("INSERT INTO users (username, password_hash) VALUES ('diver', 'x')").run().lastInsertRowid;
const key = (m) => (m ? `${m.sport}:${m.type}` : null);

test('the new sports and their fields exist', () => {
  const surf = SPORTS.find((s) => s.key === 'surfing'), dive = SPORTS.find((s) => s.key === 'diving');
  assert.deepStrictEqual(surf.types.map((t) => t.key), ['surf', 'bodyboard', 'foil', 'river', 'wavepool']);
  assert.deepStrictEqual(dive.types.map((t) => t.key), ['scuba', 'freedive', 'snorkel']);
  assert.ok(!SPORTS.find((s) => s.key === 'water').types.some((t) => t.key === 'surf' || t.key === 'dive'));
  // a scuba dive stores its fields; a snorkel trip has no gas
  const r = store.saveActivity(user, { date: '2025-08-10', activity: { sport: 'diving', type: 'scuba', details: { max_depth_m: 18.4, gas: 'nitrox', o2_pct: 32, dive_kind: 'wreck,reef', bar_start: 200, bar_end: 60 } } });
  const a = store.getActivity(user, r.activityId);
  assert.deepStrictEqual(JSON.parse(a.details), { max_depth_m: 18.4, gas: 'nitrox', o2_pct: 32, dive_kind: 'reef,wreck', bar_start: 200, bar_end: 60 });
  const s = store.saveActivity(user, { date: '2025-08-11', activity: { sport: 'diving', type: 'snorkel', details: { gas: 'air', visibility_m: 12 } } });
  assert.deepStrictEqual(JSON.parse(store.getActivity(user, s.activityId).details), { visibility_m: 12 });
  const w = store.saveActivity(user, { date: '2025-08-12', activity: { sport: 'surfing', type: 'river', details: { flow_m3s: 22.5, tide: 'high', waves: 14 } } });
  assert.deepStrictEqual(JSON.parse(store.getActivity(user, w.activityId).details), { flow_m3s: 22.5, waves: 14 });
});

test('devices and services map onto them', () => {
  const g = (label) => key(mapLabel(label));
  assert.strictEqual(g('surfing'), 'surfing:surf');
  assert.strictEqual(g('Surfing'), 'surfing:surf');
  assert.strictEqual(g('windsurfing'), 'water:windsurf');
  assert.strictEqual(g('kitesurfing'), 'water:kitesurf');
  assert.strictEqual(g('wakesurfing'), 'water:wakeboard');
  assert.strictEqual(g('Wingfoil am See'), 'water:wingfoil');
  assert.strictEqual(g('Pumpfoil'), 'surfing:foil');
  assert.strictEqual(g('Bodyboard session'), 'surfing:bodyboard');
  assert.strictEqual(g('Flusswelle Abend'), 'surfing:river');
  assert.strictEqual(g('Surfpark'), 'surfing:wavepool');
  assert.strictEqual(g('diving single_gas_diving'), 'diving:scuba');
  assert.strictEqual(g('diving ccr_diving'), 'diving:scuba');
  assert.strictEqual(g('diving apnea_diving'), 'diving:freedive');
  assert.strictEqual(g('pool_apnea'), 'diving:freedive');
  assert.strictEqual(g('snorkeling'), 'diving:snorkel');
  assert.strictEqual(g('Tauchen am Riff'), 'diving:scuba');
  assert.strictEqual(g('sky_diving'), 'paragliding:skydive');
});

test('older water:surf / water:dive entries, goals and gear defaults move along', () => {
  const day = store.insertDay(user, store.normalizeDay({ date: '2024-07-01' }));
  db.prepare("INSERT INTO activities (user_id, day_id, position, sport, type, details) VALUES (?, ?, 0, 'water', 'surf', '{}'), (?, ?, 1, 'water', 'dive', '{}')").run(user, day, user, day);
  db.prepare("INSERT INTO training_goals (user_id, metric, period, target, sport, type) VALUES (?, 'days', 'year', 20, 'water', 'surf')").run(user);
  db.prepare("INSERT INTO gear (user_id, name, kind, defaults) VALUES (?, 'Longboard', 'board', '[\"water:surf\",\"water\"]')").run(user);
  migrate();
  assert.deepStrictEqual(db.prepare('SELECT sport, type FROM activities WHERE day_id = ? ORDER BY position').all(day).map((a) => `${a.sport}:${a.type}`), ['surfing:surf', 'diving:scuba']);
  assert.deepStrictEqual(db.prepare('SELECT sport, type FROM training_goals WHERE user_id = ?').get(user), { sport: 'surfing', type: 'surf' });
  assert.deepStrictEqual(JSON.parse(db.prepare("SELECT defaults FROM gear WHERE name = 'Longboard'").get().defaults), ['surfing:surf', 'water']);
});

/** A made-up dive: records with position, depth (field 92, mm) and temperature (field 13). */
function diveFit() {
  const t0 = Date.UTC(2025, 7, 10, 9, 0) / 1000;
  const chunks = [];
  const def = (local, global, fields) => {
    const b = Buffer.alloc(6 + fields.length * 3);
    b[0] = 0x40 | local; b.writeUInt16LE(global, 3); b[5] = fields.length;
    fields.forEach(([num, size, base], i) => { b[6 + i * 3] = num; b[7 + i * 3] = size; b[8 + i * 3] = base; });
    chunks.push(b);
  };
  def(0, 0, [[0, 1, 0x00], [1, 2, 0x84], [4, 4, 0x86]]);
  const fid = Buffer.alloc(8); fid[1] = 4; fid.writeUInt16LE(1, 2); fid.writeUInt32LE(t0 - FIT_EPOCH, 4); chunks.push(fid);
  def(1, 20, [[253, 4, 0x86], [0, 4, 0x85], [1, 4, 0x85], [92, 4, 0x86], [13, 1, 0x01]]);
  const SEMI = 2 ** 31 / 180;
  const depths = [0, 4.2, 9.8, 17.6, 21.35, 15.1, 6, 0];
  depths.forEach((d, i) => {
    const b = Buffer.alloc(18); b[0] = 1;
    b.writeUInt32LE(t0 + i * 300 - FIT_EPOCH, 1);
    b.writeInt32LE(Math.round((43.5 + i * 0.0002) * SEMI), 5); b.writeInt32LE(Math.round((16.4 + i * 0.0002) * SEMI), 9);
    b.writeUInt32LE(Math.round(d * 1000), 13); b.writeInt8(d > 15 ? 17 : 21, 17);
    chunks.push(b);
  });
  def(2, 18, [[253, 4, 0x86], [2, 4, 0x86], [5, 1, 0x00], [6, 1, 0x00], [7, 4, 0x86]]);
  const s = Buffer.alloc(15); s[0] = 2; s.writeUInt32LE(t0 + 2100 - FIT_EPOCH, 1); s.writeUInt32LE(t0 - FIT_EPOCH, 5); s[9] = 53; s[10] = 53; s.writeUInt32LE(2100000, 11);
  chunks.push(s);
  const data = Buffer.concat(chunks);
  const h = Buffer.alloc(14); h[0] = 14; h[1] = 0x20; h.writeUInt16LE(2100, 2); h.writeUInt32LE(data.length, 4); h.write('.FIT', 8, 'ascii');
  return Buffer.concat([h, data, Buffer.alloc(2)]);
}

test("a dive computer's file fills max depth and water temperature", () => {
  const { summary } = processTrack('dive.fit', diveFit());
  assert.strictEqual(summary.max_depth_m, 21.4);
  assert.strictEqual(summary.min_temp, 17);
  assert.strictEqual(`${summary.suggested_sport}:${summary.suggested_type}`, 'diving:scuba');
  const r = store.saveActivity(user, { date: '2025-08-10', activity: { sport: 'diving', type: 'scuba', details: { visibility_m: 15 } } });
  linkTrack(saveTrack(user, 'dive.fit', diveFit()).id, r.activityId);
  assert.deepStrictEqual(JSON.parse(store.getActivity(user, r.activityId).details), { visibility_m: 15, max_depth_m: 21.4, water_temp_c: 17 });
  // typed-in values win
  const r2 = store.saveActivity(user, { date: '2025-08-10', activity: { sport: 'diving', type: 'scuba', details: { max_depth_m: 20 } } });
  linkTrack(saveTrack(user, 'dive2.fit', diveFit()).id, r2.activityId);
  assert.strictEqual(JSON.parse(store.getActivity(user, r2.activityId).details).max_depth_m, 20);
});
