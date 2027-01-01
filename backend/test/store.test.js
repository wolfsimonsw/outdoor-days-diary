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

test('place, crew, weather, rating, notes and pin per activity; the day is their summary', () => {
  // day-level values (an import, an older client) go to the activities that have none – notes to the first only
  const id = store.createDay(user, store.normalizeDay({ date: '2026-08-01', location: 'Kühtai', squad: 'Anna', weather: 'Sonne', rating: 3, notes: 'Notiz' }), [
    store.normalizeActivity({ sport: 'ski', type: 'tour' }),
    store.normalizeActivity({ sport: 'paragliding', type: 'hikefly', location: 'Patscherkofel', squad: 'Ben, anna', rating: 5 }),
  ]);
  const d = store.dayWithActivities(store.getDay(user, id));
  assert.deepStrictEqual(d.activities.map((a) => [a.location, a.squad, a.weather, a.rating, a.notes]), [
    ['Kühtai', 'Anna', 'Sonne', 3, 'Notiz'],
    ['Patscherkofel', 'Ben, anna', 'Sonne', 5, null],
  ]);
  // the summary: places and crews without repeats, the best rating
  assert.deepStrictEqual([d.location, d.squad, d.weather, d.rating, d.notes], ['Kühtai · Patscherkofel', 'Anna, Ben', 'Sonne', 5, 'Notiz']);
  // a manual pin wins the day's pin
  store.updateActivity(d.activities[1].id, store.normalizeActivity({ lat: 47.2, lon: 11.4 }, d.activities[1]));
  const d2 = store.getDay(user, id);
  assert.deepStrictEqual([d2.lat, d2.lon, d2.coord_source], [47.2, 11.4, 'manual']);
  // rating out of range is refused
  assert.throws(() => store.normalizeActivity({ rating: 6 }), /out of range/);
});

test('many activities at once: set fields, add crew, conditions, type, delete', () => {
  const mk = (date, loc, squad) => store.createDay(user, store.normalizeDay({ date }),
    [store.normalizeActivity({ sport: 'hiking', type: 'hike', location: loc, squad, weather: 'Sonne', rating: 2, conditions: 'trocken' }),
      store.normalizeActivity({ sport: 'running', type: 'trail', location: loc })]);
  const a = mk('2026-07-01', 'A', 'Anna');
  const b = mk('2026-07-02', 'B', 'Ben, anna');
  const other = db.prepare("INSERT INTO users (username, password_hash) VALUES ('bulk-other', 'x')").run().lastInsertRowid;
  const get = (id) => store.dayWithActivities(store.getDay(user, id));
  const hikes = [a, b].map((id) => get(id).activities[0].id);
  // only the given fields of the given activities change; '' clears
  assert.strictEqual(store.bulkEditActivities(user, { activities: [...hikes, hikes[0]], set: { weather: 'Föhn', rating: '', notes: 'Sommer', conditions: 'nass' } }), 2);
  for (const id of [a, b]) {
    const [h, r] = get(id).activities;
    assert.deepStrictEqual([h.weather, h.rating, h.notes, h.conditions], ['Föhn', null, 'Sommer', 'nass']);
    assert.deepStrictEqual([r.weather, r.conditions], [null, null]);
    assert.deepStrictEqual(h.details, {});
  }
  assert.strictEqual(get(a).weather, 'Föhn'); // the day's summary follows
  // crew: add without doubles (any case)
  store.bulkEditActivities(user, { activities: hikes, addSquad: 'Anna, Clara' });
  assert.deepStrictEqual(hikes.map((h, i) => get([a, b][i]).activities[0].squad), ['Anna, Clara', 'Ben, anna, Clara']);
  // type change; details the new type lacks are dropped
  const tour = store.createDay(user, store.normalizeDay({ date: '2026-07-03' }),
    [store.normalizeActivity({ sport: 'ski', type: 'tour', details: { summit: 'Gipfel', avy: '2' } })]);
  const skiAct = get(tour).activities[0].id;
  store.bulkEditActivities(user, { activities: [skiAct], retype: { sport: 'ski', type: 'resort' } });
  assert.strictEqual(get(tour).activities[0].type, 'resort');
  assert.ok(!('summit' in get(tour).activities[0].details));
  // detail fields: set where the type has them (a hike has a pass field, no price or lift rides); '' clears
  assert.strictEqual(store.bulkEditActivities(user, { activities: [skiAct, hikes[1]], details: { pass: 'Tageskarte', ticket_price: '62€', lift_rides: '14' } }), 2);
  assert.deepStrictEqual(get(tour).activities[0].details, { pass: 'Tageskarte', ticket_price: '62€', lift_rides: 14 });
  assert.deepStrictEqual(get(b).activities[0].details, { pass: 'Tageskarte' });
  store.bulkEditActivities(user, { activities: [skiAct], details: { ticket_price: '' } });
  assert.deepStrictEqual(get(tour).activities[0].details, { pass: 'Tageskarte', lift_rides: 14 });
  // after a type change in the same request: the new type's fields
  const tour2 = store.createDay(user, store.normalizeDay({ date: '2026-07-04' }), [store.normalizeActivity({ sport: 'ski', type: 'tour' })]);
  const tourAct = get(tour2).activities[0].id;
  store.bulkEditActivities(user, { activities: [tourAct], retype: { sport: 'ski', type: 'resort' }, details: { pass: 'FTT' } });
  assert.deepStrictEqual([get(tour2).activities[0].type, get(tour2).activities[0].details], ['resort', { pass: 'FTT' }]);
  // a field none of them has, or a bad value, changes nothing
  assert.throws(() => store.bulkEditActivities(user, { activities: [hikes[1]], details: { lift_rides: 3 } }), /None of these activities has the field lift_rides/);
  assert.throws(() => store.bulkEditActivities(user, { activities: [skiAct, tourAct], details: { pass: 'X', lift_rides: 9999 } }), /activity/);
  assert.strictEqual(get(tour).activities[0].details.pass, 'Tageskarte');
  // refusals change nothing
  assert.throws(() => store.bulkEditActivities(user, { activities: [skiAct], set: { date: '2026-01-01' } }), /cannot be set/);
  assert.throws(() => store.bulkEditActivities(user, { activities: [skiAct], set: {} }), /Nothing to change/);
  assert.throws(() => store.bulkEditActivities(user, { activities: [skiAct], set: { squad: 'X' }, addSquad: 'Y' }), /Either set or add/);
  assert.throws(() => store.bulkEditActivities(user, { activities: [skiAct], retype: { sport: 'running', type: 'nope' } }), /Unknown type/);
  assert.throws(() => store.bulkEditActivities(other, { activities: hikes, set: { weather: 'Regen' } }), /not found/);
  assert.throws(() => store.bulkEditActivities(user, { activities: [hikes[0], 999999], set: { weather: 'Regen' } }), /not found/);
  assert.strictEqual(get(a).activities[0].weather, 'Föhn');
  // delete: one activity of a day keeps the day; the last one takes the day along
  assert.throws(() => store.bulkDeleteActivities(other, [hikes[0]]), /not found/);
  const r1 = store.bulkDeleteActivities(user, [hikes[0]]);
  assert.deepStrictEqual([r1.deleted, r1.daysDeleted], [1, 0]);
  assert.deepStrictEqual(get(a).activities.map((x) => [x.sport, x.position]), [['running', 0]]);
  const r2 = store.bulkDeleteActivities(user, [get(a).activities[0].id, skiAct]);
  assert.deepStrictEqual([r2.deleted, r2.daysDeleted], [2, 2]);
  assert.strictEqual(store.getDay(user, a), null);
  store.bulkDeleteActivities(user, get(b).activities.map((x) => x.id));
});

test('one activity at a time: joins the day of its date, moves with a new date, undated entries stay apart', () => {
  const save = (body, id) => store.saveActivity(user, body, id);
  const a = save({ date: '2026-03-01', activity: { sport: 'ski', type: 'tour', location: 'Kühtai' } });
  const b = save({ date: '2026-03-01', activity: { sport: 'paragliding', type: 'hikefly', location: 'Patscherkofel' } });
  assert.strictEqual(a.dayId, b.dayId, 'same date, same day');
  const d = store.dayWithActivities(store.getDay(user, a.dayId));
  assert.deepStrictEqual(d.activities.map((x) => [x.sport, x.position]), [['ski', 0], ['paragliding', 1]]);
  assert.strictEqual(d.location, 'Kühtai · Patscherkofel');
  // editing keeps the day and changes only that activity
  save({ date: '2026-03-01', activity: { rating: 5 } }, b.activityId);
  assert.strictEqual(store.getActivity(user, b.activityId).rating, 5);
  assert.strictEqual(store.getActivity(user, b.activityId).location, 'Patscherkofel');
  // a new date moves the activity to that day (made if needed); the old day keeps the rest
  const moved = save({ date: '2026-03-02', activity: {} }, b.activityId);
  assert.notStrictEqual(moved.dayId, a.dayId);
  assert.deepStrictEqual(store.dayWithActivities(store.getDay(user, a.dayId)).activities.map((x) => x.sport), ['ski']);
  assert.strictEqual(store.getDay(user, a.dayId).location, 'Kühtai');
  // moving the last activity away takes the empty day along
  const back = save({ date: '2026-03-01', activity: {} }, b.activityId);
  assert.strictEqual(back.dayId, a.dayId);
  assert.strictEqual(store.getDay(user, moved.dayId), null);
  // undated / month-only entries never join others; an edit keeps its own
  const u1 = save({ season: '2018/19', day_count: 3, activity: { sport: 'ski', type: 'resort' } });
  const u2 = save({ season: '2018/19', activity: { sport: 'ski', type: 'resort' } });
  assert.notStrictEqual(u1.dayId, u2.dayId);
  assert.strictEqual(store.getDay(user, u1.dayId).day_count, 3);
  assert.strictEqual(save({ season: '2018/19', activity: { conditions: 'Pulver' } }, u1.activityId).dayId, u1.dayId);
  const m1 = save({ date: '2019-02', activity: { sport: 'ski', type: 'resort' } });
  assert.notStrictEqual(save({ date: '2019-02', activity: { sport: 'ski', type: 'resort' } }).dayId, m1.dayId);
  // refusals
  assert.throws(() => save({ activity: { sport: 'ski', type: 'tour' } }), /date, a year or a season/);
  assert.throws(() => save({ date: '2026-03-01', activity: {} }, 999999), /not found/);
  for (const id of [a.dayId, u1.dayId, u2.dayId, m1.dayId]) db.prepare('DELETE FROM days WHERE id = ?').run(id);
  db.prepare("DELETE FROM days WHERE user_id = ? AND date = '2019-02'").run(user);
});

test('river trips: flow, gauge, put-in and take-out as map points', () => {
  const k = store.normalizeActivity({ sport: 'water', type: 'kayak', details: { flow_m3s: '35,5', gauge_cm: 142, put_in: '47.2683, 11.3933', take_out: [47.25, 11.5] } });
  assert.deepStrictEqual(k.details, { flow_m3s: 35.5, gauge_cm: 142, put_in: '47.268300,11.393300', take_out: '47.250000,11.500000' });
  // without a pin of its own the activity sits at its put-in
  assert.deepStrictEqual([k.lat, k.lon, k.coord_source], [47.2683, 11.3933, 'manual']);
  // an own pin stays
  const pinned = store.normalizeActivity({ sport: 'water', type: 'whitewater', lat: 46.9, lon: 10.9, details: { put_in: '47.1,11.1' } });
  assert.deepStrictEqual([pinned.lat, pinned.lon], [46.9, 10.9]);
  // only river types have them; bad points are refused, 0/0 is none
  assert.deepStrictEqual(store.normalizeActivity({ sport: 'water', type: 'swim', details: { put_in: '47,11' } }).details, {});
  assert.throws(() => store.normalizeActivity({ sport: 'water', type: 'canoe', details: { take_out: '95,11' } }), /take_out must be a position/);
  assert.throws(() => store.normalizeActivity({ sport: 'water', type: 'canoe', details: { put_in: 'Brücke' } }), /put_in must be a position/);
  assert.deepStrictEqual(store.normalizeActivity({ sport: 'water', type: 'canoe', details: { put_in: '0,0' } }).details, {});
});
