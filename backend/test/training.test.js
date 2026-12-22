// Training model (training.js) on synthetic days, and the routes.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-training-'));
const express = require('express');
const { db } = require('../src/db');
const { createSession } = require('../src/auth');
const store = require('../src/days-store');
const T = require('../src/training');

const addDays = (ymd, n) => new Date(Date.parse(ymd) + n * 86400000).toISOString().slice(0, 10);
let nextId = 1;
const day = (date, acts, extra = {}) => ({ id: nextId++, date, date_precision: 'day', day_count: 1, ...extra, activities: acts.map((a) => ({ id: nextId++, tracks: [], details: {}, ...a })) });
const run = (h, extra = {}) => ({ sport: 'running', type: 'road', duration_s: h * 3600, ...extra });

test('one hour at threshold heart rate is about 100', () => {
  const P = T.resolveProfile({ hr_max: 190, hr_rest: 50, lthr: 170 }, null, '2026-12-22');
  const pts = Array.from({ length: 721 }, (_, i) => [47, 11, 1000, i * 5, 170, i * 15]);
  const L = T.activityLoad({ sport: 'running', type: 'road', tracks: [{ id: 1, duration_s: 3600 }] }, new Map([[1, T.hrStream(pts, P)]]), P);
  assert.strictEqual(L.source, 'hr');
  assert.ok(Math.abs(L.load - 100) < 1, String(L.load));
  assert.ok(L.zoneSec[4] > 3500); // 170/190 = 89 % -> zone 4
});

test('without heart rate: duration × intensity², typical length as a fallback, no vertical bonus when assisted', () => {
  const P = T.resolveProfile(null, null, '2026-12-22');
  const easy = T.activityLoad({ sport: 'hiking', type: 'walk', duration_s: 3600 }, new Map(), P);
  const hard = T.activityLoad({ sport: 'running', type: 'track', duration_s: 3600 }, new Map(), P);
  assert.ok(hard.load > 3 * easy.load);
  const tour = T.activityLoad({ sport: 'ski', type: 'tour', vertical_m: 1500, duration_s: 4 * 3600 }, new Map(), P);
  const resort = T.activityLoad({ sport: 'ski', type: 'resort', vertical_m: 1500, duration_s: 4 * 3600 }, new Map(), P);
  assert.ok(tour.load > resort.load);
  const guess = T.activityLoad({ sport: 'climbing', type: 'alpine' }, new Map(), P);
  assert.strictEqual(guess.source, 'typical');
  assert.ok(guess.load > 200);
});

test('fitness builds, form drops under a block, status follows', () => {
  const today = '2026-12-22';
  // 8 weeks of 4 runs a week, then nothing for 3 weeks
  const days = [];
  for (let k = 0; k < 56; k++) if (k % 7 < 4) days.push(day(addDays('2026-10-01', k), [run(1)]));
  const built = T.analyse({ days, today: '2026-11-25' });
  assert.ok(built.current.fitness > 25, String(built.current.fitness));
  assert.ok(built.series.length > 50);
  const later = T.analyse({ days, today });
  assert.ok(later.current.fitness < built.current.fitness);
  assert.strictEqual(later.current.status, 'detraining');
  assert.ok(later.current.form > 0);
  // a hard week on top
  const hard = [...days];
  for (let k = 0; k < 7; k++) hard.push(day(addDays('2026-11-19', k), [run(2.5, { type: 'track' })]));
  const peak = T.analyse({ days: hard, today: '2026-11-25' });
  assert.ok(peak.current.form < -10, String(peak.current.form));
  assert.ok(peak.current.acwr > 1.3);
  assert.ok(['overreaching', 'productive'].includes(peak.current.status));
  assert.ok(peak.current.recoveryH > 0);
  assert.strictEqual(T.analyse({ days: [], today }).current.status, 'none');
});

test('weeks, sport mix and goals with history', () => {
  const today = '2026-12-22'; // a Tuesday
  const days = [
    day('2026-12-21', [{ sport: 'ski', type: 'tour', vertical_m: 1200, duration_s: 4 * 3600 }, { sport: 'paragliding', type: 'flight', details: { airtime_min: 30 } }]),
    day('2026-12-15', [{ sport: 'ski', type: 'tour', vertical_m: 900, duration_s: 3 * 3600 }]),
    day('2026-12-08', [{ sport: 'ski', type: 'resort', vertical_m: 5000, duration_s: 5 * 3600 }]),
    day('2026-12', [{ sport: 'ski', type: 'resort' }], { date_precision: 'month' }),
  ];
  const goals = [
    { id: 1, metric: 'vertical', period: 'week', target: 1000, sport: 'ski', type: 'tour' },
    { id: 2, metric: 'days', period: 'month', target: 10, sport: null, type: null },
    { id: 3, metric: 'airtime', period: 'year', target: 50, sport: null, type: null },
    { id: 4, metric: 'km', period: 'custom', target: 10, start_date: '2027-01-01', end_date: '2027-01-31' },
  ];
  const r = T.analyse({ days, goals, today });
  const w = r.weeks[r.weeks.length - 1];
  assert.strictEqual(w.start, '2026-12-21');
  assert.strictEqual(w.vertical, 1200); // the flight adds no vertical
  assert.ok(w.bySport.ski > w.bySport.paragliding);
  const [g1, g2, g3, g4] = r.goals;
  assert.strictEqual(g1.value, 1200);
  assert.strictEqual(g1.done, true);
  assert.deepStrictEqual(g1.history.slice(-2).map((h) => h.value), [0, 900]);
  assert.strictEqual(g2.value, 4); // 3 dated days + the month entry
  assert.strictEqual(g3.value, 0.5);
  assert.strictEqual(g4.upcoming, true);
  assert.strictEqual(r.coverage.undated, 1);
});

test('VO2max from a steady run with heart rate, race times, fitness age', () => {
  const P = T.resolveProfile({ hr_max: 190, hr_rest: 50, birth_year: 1986, sex: 'm' }, null, '2026-12-22');
  // 40 min at 12 km/h (200 m/min, VO2 43.5) on the flat at 75 % of the reserve -> 3.5 + 40/0.75 = 56.8
  const pts = Array.from({ length: 481 }, (_, i) => [47, 11, 600, i * 5, 155, i * 5 * (200 / 60)]);
  const v = T.vo2FromPoints(pts, P);
  assert.ok(Math.abs(v - 56.8) < 1, String(v));
  const t5 = T.raceTime(50, 5000);
  assert.ok(t5 > 19 * 60 && t5 < 20 * 60, String(t5)); // Daniels: VDOT 50 ≈ 19:57
  assert.strictEqual(T.fitnessAge(54, 'm'), 25);
  const days = [day('2026-12-20', [run(40 / 60, { tracks: [{ id: 77, duration_s: 2400, max_hr: 160 }] })])];
  const r = T.analyse({ days, streams: new Map([[77, pts]]), profile: { hr_max: 190, hr_rest: 50, birth_year: 1986, sex: 'm' }, today: '2026-12-22' });
  assert.strictEqual(r.vo2max.source, 'run');
  assert.strictEqual(r.vo2max.races.length, 4);
  assert.ok(r.vo2max.fitnessAge < 40);
  assert.strictEqual(r.coverage.withHr, 1);
});

test('routes: profile, goals, analysis', async () => {
  const uid = db.prepare("INSERT INTO users (username, password_hash) VALUES ('t', 'x')").run().lastInsertRowid;
  const token = createSession(uid);
  const app = express();
  app.use(express.json());
  app.use('/api/training', require('../src/routes/training'));
  app.use((err, req, res, next) => res.status(err instanceof store.InputError ? 400 : 500).json({ error: err.message }));
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}/api/training`;
  const call = (method, p, body) => fetch(base + p, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
    .then(async (r) => ({ status: r.status, body: await r.json() }));
  try {
    store.createDay(uid, store.normalizeDay({ date: '2026-12-20', location: 'Kühtai' }), [store.normalizeActivity({ sport: 'ski', type: 'tour', vertical_m: 1200, duration_s: 14400 })]);
    assert.strictEqual((await call('PUT', '/profile', { hr_max: 100 })).status, 400);
    assert.strictEqual((await call('PUT', '/profile', { hr_max: 188, hr_rest: 48, birth_year: 1985, sex: 'm' })).body.hr_max, 188);
    assert.strictEqual((await call('POST', '/goals', { metric: 'vertical', period: 'week', target: 0 })).status, 400);
    assert.strictEqual((await call('POST', '/goals', { metric: 'km', period: 'custom', target: 5 })).status, 400);
    assert.strictEqual((await call('POST', '/goals', { metric: 'days', period: 'year', target: 5, sport: 'ski', type: 'nope' })).status, 400);
    const goals = (await call('POST', '/goals', { metric: 'vertical', period: 'month', target: 10000, sport: 'ski', title: 'Höhenmeter' })).body;
    assert.strictEqual(goals.length, 1);
    const r = await call('GET', '/?today=2026-12-22');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.body.profile.hrMax, 188);
    assert.strictEqual(r.body.goals[0].value, 1200);
    assert.ok(r.body.current.fitness > 0);
    assert.strictEqual((await call('PUT', `/goals/${goals[0].id}`, { metric: 'days', period: 'week', target: 3 })).body[0].metric, 'days');
    assert.deepStrictEqual((await call('DELETE', `/goals/${goals[0].id}`)).body, []);
  } finally { server.close(); }
});

test('every sport/type has an intensity and typical duration', () => {
  const SPORTS = require('../public/app/sports');
  const missing = SPORTS.flatMap((s) => s.types.map((t) => `${s.key}:${t.key}`)).filter((k) => !T.TYPE_DEFAULTS[k]);
  assert.deepStrictEqual(missing, []);
});
