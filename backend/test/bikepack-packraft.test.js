// 1.2.7: Bikepacking (bike) and Packrafting (water, a river type) – fields
// and the labels devices and services use. Made-up values only.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-bppr-'));
const { db } = require('../src/db');
const store = require('../src/days-store');
const { mapLabel } = require('../src/sport-map');
const SPORTS = require('../public/app/sports');

const user = db.prepare("INSERT INTO users (username, password_hash) VALUES ('tripper', 'x')").run().lastInsertRowid;
const key = (m) => (m ? `${m.sport}:${m.type}` : null);
const details = (id) => JSON.parse(store.getActivity(user, id).details);

test('the types exist and keep their own fields', () => {
  assert.ok(SPORTS.find((s) => s.key === 'bike').types.some((t) => t.key === 'bikepacking'));
  assert.ok(SPORTS.find((s) => s.key === 'water').types.some((t) => t.key === 'packraft'));
  const b = store.saveActivity(user, { date: '2026-05-02', activity: { sport: 'bike', type: 'bikepacking', details: { route: 'Made-up Trail', stage: 2, overnight: 'bivvy', load_kg: 9.5, ww_grade: 'III' } } });
  assert.deepStrictEqual(details(b.activityId), { route: 'Made-up Trail', stage: 2, overnight: 'bivvy', load_kg: 9.5 });
  // packrafting is a river trip: flow, gauge, put-in and take-out, plus its own
  const p = store.saveActivity(user, { date: '2026-05-03', activity: { sport: 'water', type: 'packraft', details: { ww_grade: 'II', approach: 'foot', approach_km: 6.5, boat: 'Made-up Raft', flow_m3s: 18, put_in: '47.300000,11.400000', stage: 3 } } });
  assert.deepStrictEqual(details(p.activityId), { ww_grade: 'II', approach: 'foot', approach_km: 6.5, boat: 'Made-up Raft', flow_m3s: 18, put_in: '47.300000,11.400000' });
  // a plain mountain bike ride doesn't get them; a kayak or canoe trip has the whitewater class (1.2.8), not the approach
  const m = store.saveActivity(user, { date: '2026-05-04', activity: { sport: 'bike', type: 'mtb', details: { route: 'x', overnight: 'tent' } } });
  assert.deepStrictEqual(details(m.activityId), {});
  const k = store.saveActivity(user, { date: '2026-05-05', activity: { sport: 'water', type: 'kayak', details: { ww_grade: 'III', flow_m3s: 30, approach: 'foot', boat: 'x' } } });
  assert.deepStrictEqual(details(k.activityId), { ww_grade: 'III', flow_m3s: 30 });
  const c = store.saveActivity(user, { date: '2026-05-07', activity: { sport: 'water', type: 'canoe', details: { ww_grade: 'I' } } });
  assert.deepStrictEqual(details(c.activityId), { ww_grade: 'I' });
  const s = store.saveActivity(user, { date: '2026-05-08', activity: { sport: 'water', type: 'sup', details: { ww_grade: 'II' } } });
  assert.deepStrictEqual(details(s.activityId), {});
  assert.throws(() => store.saveActivity(user, { date: '2026-05-06', activity: { sport: 'water', type: 'packraft', details: { ww_grade: 'VII' } } }));
});

test('labels map onto them (packrafting is not rafting)', () => {
  for (const [label, want] of [['Packrafting', 'water:packraft'], ['Packraft Isar', 'water:packraft'], ['Rafting', 'water:whitewater'],
    ['Bikepacking', 'bike:bikepacking'], ['Bike touring', 'bike:bikepacking'], ['Radreise Tag 3', 'bike:bikepacking'], ['Mountain Bike', 'bike:mtb']]) {
    assert.strictEqual(key(mapLabel(label)), want, label);
  }
});
