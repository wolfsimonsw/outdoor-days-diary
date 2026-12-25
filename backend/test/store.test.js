// Days with activities on a fresh database (its own temp DATA_DIR).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-store-'));
const { db } = require('../src/db');
const store = require('../src/days-store');

const user = db.prepare("INSERT INTO users (username, password_hash) VALUES ('t', 'x')").run().lastInsertRowid;

test('a day with a ski tour and a paragliding flight', () => {
  const day = store.normalizeDay({ date: '2026-03-14', location: 'Hochfügen', squad: 'Anna, Ben' });
  assert.strictEqual(day.year, 2026);
  assert.strictEqual(day.season, '2025/26');
  const acts = [
    store.normalizeActivity({ sport: 'ski', type: 'tour', vertical_m: 1200, details: { avy: '2', pass: 'FTT' } }),
    store.normalizeActivity({ sport: 'paragliding', type: 'hikefly', details: { airtime_min: '35', xc_km: '4,5', launch: 'Pfaffenbichl' } }),
  ];
  // fields of other types/sports are dropped, numbers parsed
  assert.deepStrictEqual(acts[0].details, { avy: '2' });
  assert.deepStrictEqual(acts[1].details, { launch: 'Pfaffenbichl', airtime_min: 35, xc_km: 4.5 });
  const id = store.createDay(user, day, acts);
  const full = store.dayWithActivities(store.getDay(user, id));
  assert.deepStrictEqual(full.activities.map((a) => `${a.sport}:${a.type}`), ['ski:tour', 'paragliding:hikefly']);
  assert.strictEqual(store.listDays(user).length, 1);
});

test('invalid input is refused', () => {
  assert.throws(() => store.normalizeActivity({ sport: 'golf' }), store.InputError);
  assert.throws(() => store.normalizeActivity({ sport: 'ski', type: 'heli' }), store.InputError);
  assert.throws(() => store.normalizeActivity({ sport: 'ski', type: 'tour', details: { avy: '7' } }), store.InputError);
  assert.throws(() => store.normalizeDay({ location: 'x' }), store.InputError); // no date, year or season
});

test('undated days keep a year or a season', () => {
  assert.deepStrictEqual(
    (({ year, season }) => ({ year, season }))(store.normalizeDay({ date: null, year: 2019 })), { year: 2019, season: null },
  );
  assert.deepStrictEqual(
    (({ year, season }) => ({ year, season }))(store.normalizeDay({ date: null, season: '2018/19' })), { year: null, season: '2018/19' },
  );
});

test('a default type is chosen when none is given', () => {
  assert.strictEqual(store.normalizeActivity({ sport: 'bike' }).type, 'mtb');
});

test('start and end time are optional, alone or together', () => {
  // none, only a start, only an end, both – all fine
  assert.strictEqual(store.normalizeActivity({ sport: 'hiking', type: 'hike' }).time_from, null);
  assert.strictEqual(store.normalizeActivity({ sport: 'hiking', type: 'hike', time_from: '', time_to: '' }).time_to, null);
  assert.strictEqual(store.normalizeActivity({ sport: 'hiking', type: 'hike', time_from: '9:05' }).time_from, '09:05');
  assert.strictEqual(store.normalizeActivity({ sport: 'hiking', type: 'hike', time_to: '17.30' }).time_to, '17:30');
  const both = store.normalizeActivity({ sport: 'hiking', type: 'hike', time_from: '08:00', time_to: '12:15' });
  assert.deepStrictEqual([both.time_from, both.time_to], ['08:00', '12:15']);
  // only a wrong time or an end before the start is refused
  assert.throws(() => store.normalizeActivity({ sport: 'hiking', type: 'hike', time_from: '25:00' }), /time like 14:30/);
  assert.throws(() => store.normalizeActivity({ sport: 'hiking', type: 'hike', time_from: '12:00', time_to: '11:00' }), /End time must be after/);
  // stored and read back; clearing works
  const id = store.createDay(user, store.normalizeDay({ date: '2026-06-01', location: 'Times' }), [both]);
  const a = store.dayWithActivities(store.getDay(user, id)).activities[0];
  assert.deepStrictEqual([a.time_from, a.time_to], ['08:00', '12:15']);
  const cleared = store.normalizeActivity({ time_from: '', time_to: '' }, a);
  assert.deepStrictEqual([cleared.time_from, cleared.time_to], [null, null]);
});

test('many days at once: set fields, add crew, conditions, delete', () => {
  const mk = (date, loc, squad, sport = 'hiking', type = 'hike') => store.createDay(user, store.normalizeDay({ date, location: loc, squad, weather: 'Sonne', rating: 2 }),
    [store.normalizeActivity({ sport, type, conditions: 'trocken' }), store.normalizeActivity({ sport: 'running', type: 'trail' })]);
  const a = mk('2026-07-01', 'A', 'Anna');
  const b = mk('2026-07-02', 'B', 'Ben, anna');
  const other = db.prepare("INSERT INTO users (username, password_hash) VALUES ('bulk-other', 'x')").run().lastInsertRowid;
  const get = (id) => store.dayWithActivities(store.getDay(user, id));
  // only the given fields change; '' clears
  assert.strictEqual(store.bulkEditDays(user, { days: [a, b, a], set: { weather: 'Föhn', rating: '', notes: 'Sommer' } }), 2);
  for (const id of [a, b]) {
    const d = get(id);
    assert.deepStrictEqual([d.weather, d.rating, d.notes], ['Föhn', null, 'Sommer']);
  }
  assert.deepStrictEqual([get(a).location, get(b).location], ['A', 'B']);
  // crew: add without doubles (any case)
  store.bulkEditDays(user, { days: [a, b], addSquad: 'Anna, Clara' });
  assert.deepStrictEqual([get(a).squad, get(b).squad], ['Anna, Clara', 'Ben, anna, Clara']);
  // conditions only on the given activities of those days
  const hikes = [a, b].map((id) => get(id).activities.find((x) => x.sport === 'hiking').id);
  store.bulkEditDays(user, { days: [a, b], activities: hikes, conditions: 'nass' });
  assert.deepStrictEqual(get(a).activities.map((x) => x.conditions), ['nass', null]);
  assert.deepStrictEqual(get(a).activities[0].details, {}); // details survive as an object
  // refusals change nothing
  assert.throws(() => store.bulkEditDays(user, { days: [a], set: { date: '2026-01-01' } }), /cannot be set/);
  assert.throws(() => store.bulkEditDays(user, { days: [a], set: {} }), /Nothing to change/);
  assert.throws(() => store.bulkEditDays(user, { days: [a], set: { squad: 'X' }, addSquad: 'Y' }), /Either set or add/);
  assert.throws(() => store.bulkEditDays(other, { days: [a, b], set: { weather: 'Regen' } }), /not found/);
  assert.throws(() => store.bulkEditDays(user, { days: [a], activities: [hikes[1]], conditions: 'x' }), /not one of these days/);
  assert.throws(() => store.bulkEditDays(user, { days: [a, 999999], set: { weather: 'Regen' } }), /not found/);
  assert.strictEqual(get(a).weather, 'Föhn');
  // type change: only the given activities; details that don't fit are dropped
  const tour = store.createDay(user, store.normalizeDay({ date: '2026-07-03', location: 'C' }),
    [store.normalizeActivity({ sport: 'ski', type: 'tour', details: { summit: 'Gipfel', avy: '2' } }), store.normalizeActivity({ sport: 'hiking', type: 'hike' })]);
  const skiAct = get(tour).activities[0].id;
  store.bulkEditDays(user, { days: [tour], retype: { sport: 'ski', type: 'resort', activities: [skiAct] } });
  assert.deepStrictEqual(get(tour).activities.map((x) => `${x.sport}:${x.type}`), ['ski:resort', 'hiking:hike']);
  assert.ok(!('summit' in get(tour).activities[0].details));
  store.bulkEditDays(user, { days: [tour], retype: { sport: 'running', type: 'road', activities: [skiAct] } });
  assert.strictEqual(get(tour).activities[0].sport, 'running');
  assert.throws(() => store.bulkEditDays(user, { days: [tour], retype: { sport: 'running', type: 'nope', activities: [skiAct] } }), /Unknown type/);
  assert.throws(() => store.bulkEditDays(user, { days: [a], retype: { sport: 'ski', type: 'resort', activities: [skiAct] } }), /not one of these days/);
  assert.throws(() => store.bulkEditDays(user, { days: [tour], retype: { sport: 'ski', type: 'resort', activities: [] } }), /retype needs/);
  store.bulkDeleteDays(user, [tour]);
  // delete: someone else's day or a missing one stops all
  assert.throws(() => store.bulkDeleteDays(other, [a]), /not found/);
  assert.throws(() => store.bulkDeleteDays(user, [a, 999999]), /not found/);
  assert.ok(store.getDay(user, a));
  assert.strictEqual(store.bulkDeleteDays(user, [a, b]).deleted, 2);
  assert.strictEqual(store.getDay(user, a), null);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM activities WHERE day_id IN (?, ?)').get(a, b).n, 0);
});
