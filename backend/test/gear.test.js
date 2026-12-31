// Gear tracker: items, links, usage, default gear, bulk edit, Strava's gear column.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-gear-'));
const express = require('express');
const { db } = require('../src/db');
const { createSession } = require('../src/auth');
const { makeZip } = require('../src/xlsx-template');
const store = require('../src/days-store');
const gear = require('../src/gear');

const user = db.prepare("INSERT INTO users (username, password_hash) VALUES ('g', 'x')").run().lastInsertRowid;
const other = db.prepare("INSERT INTO users (username, password_hash) VALUES ('h', 'x')").run().lastInsertRowid;
const byName = (n) => gear.listGear(user).find((g) => g.name === n);

test('items are validated', () => {
  assert.throws(() => gear.normalizeGear({}), gear.GearInputError); // no name
  assert.throws(() => gear.normalizeGear({ name: 'X', kind: 'hovercraft' }), gear.GearInputError);
  assert.throws(() => gear.normalizeGear({ name: 'X', life_value: 800 }), gear.GearInputError); // no unit
  assert.throws(() => gear.normalizeGear({ name: 'X', defaults: ['ski:heli'] }), gear.GearInputError);
  assert.throws(() => gear.normalizeGear({ name: 'X', bought: '2026-05-01', retired: '2026-01-01' }), gear.GearInputError);
  const row = gear.normalizeGear({ name: '  Tourenski   Blizzard ', kind: 'ski', start_days: '3.4', defaults: ['ski:tour', 'ski:tour'] });
  assert.strictEqual(row.name, 'Tourenski Blizzard');
  assert.strictEqual(row.start_days, 3);
  assert.strictEqual(row.defaults, '["ski:tour"]');  // purchase price (1.1.7): euros, "€" and a comma accepted, cents kept, empty = none
  assert.strictEqual(gear.normalizeGear({ name: 'X', price: '649,90 €' }).price, 649.9);
  assert.strictEqual(gear.normalizeGear({ name: 'X', price: 120 }).price, 120);
  assert.strictEqual(gear.normalizeGear({ name: 'X', price: '' }).price, null);
  assert.throws(() => gear.normalizeGear({ name: 'X', price: -5 }), gear.GearInputError);
  const id = gear.createGear(other, { name: 'Priced', price: 300 });
  assert.strictEqual(gear.listGear(other).find((g) => g.id === id).price, 300);
  gear.updateGear(other, id, { notes: 'x' }); // left out: kept
  assert.strictEqual(gear.listGear(other).find((g) => g.id === id).price, 300);
  gear.deleteGear(other, id);
});

test('default gear on new activities; usage, service and start values', () => {
  gear.createGear(user, { name: 'Tourenski', kind: 'ski', defaults: ['ski:tour'], bought: '2026-01-01', life_value: 100, life_unit: 'days', service_value: 2, service_unit: 'days', serviced_at: '2026-01-05' });
  gear.createGear(user, { name: 'Alte Ski', kind: 'ski', defaults: ['ski:tour'], retired: '2025-12-31' });
  gear.createGear(user, { name: 'Bike', kind: 'bike', defaults: ['bike'], start_km: 1000 });
  const save = (date, activity) => store.saveActivity(user, { date, activity });
  const a = save('2026-01-04', { sport: 'ski', type: 'tour', vertical_m: 1000 });
  const b = save('2026-01-06', { sport: 'ski', type: 'tour', vertical_m: 800 });
  save('2026-01-06', { sport: 'ski', type: 'tour', vertical_m: 300 }); // same day: still one day
  save('2025-12-20', { sport: 'ski', type: 'tour' }); // before buying: the old skis
  save('2026-06-01', { sport: 'bike', type: 'mtb', distance_m: 42000, duration_s: 7200 });
  // explicit empty list: no gear at all
  const none = save('2026-01-07', { sport: 'ski', type: 'tour', gear: [] });
  assert.deepStrictEqual(store.dayWithActivities(store.getDay(user, none.dayId)).activities.find((x) => x.id === none.activityId).gear, []);
  const ski = byName('Tourenski');
  assert.deepStrictEqual([ski.usage.activities, ski.usage.days, ski.usage.hm, ski.usage.first, ski.usage.last], [3, 2, 2100, '2026-01-04', '2026-01-06']);
  assert.deepStrictEqual([ski.since_service.activities, ski.since_service.days], [2, 1]);
  assert.strictEqual(byName('Alte Ski').usage.activities, 1);
  const bike = byName('Bike');
  assert.deepStrictEqual([bike.usage.km, bike.usage.h], [1042, 2]);
  // the activity list carries the gear ids
  const day = store.listDays(user).find((d) => d.id === a.dayId);
  assert.deepStrictEqual(day.activities[0].gear, [ski.id]);
  // editing with a list replaces it; without a list it stays
  store.saveActivity(user, { date: '2026-01-06', activity: { rating: 4 } }, b.activityId);
  assert.deepStrictEqual(gear.gearOfActivity(b.activityId), [ski.id]);
  store.saveActivity(user, { date: '2026-01-06', activity: { gear: [byName('Alte Ski').id] } }, b.activityId);
  assert.deepStrictEqual(gear.gearOfActivity(b.activityId), [byName('Alte Ski').id]);
  // someone else's gear is refused
  const foreign = gear.createGear(other, { name: 'Fremd' });
  assert.throws(() => store.saveActivity(user, { date: '2026-01-06', activity: { gear: [foreign] } }, b.activityId), store.InputError);
});

test('bulk edit adds and removes gear; merge keeps both; delete leaves activities', () => {
  const ski = byName('Tourenski').id;
  const old = byName('Alte Ski').id;
  const ids = store.listDays(user).flatMap((d) => d.activities).filter((x) => x.sport === 'ski').map((x) => x.id);
  store.bulkEditActivities(user, { activities: ids, addGear: [ski], removeGear: [old] });
  for (const id of ids) assert.deepStrictEqual(gear.gearOfActivity(id), [ski]);
  // merging two activities of a day: the kept one gets the other's gear
  const { dayId, activityId: x } = store.saveActivity(user, { date: '2026-02-02', activity: { sport: 'ski', type: 'tour', gear: [] } });
  const { activityId: y } = store.saveActivity(user, { date: '2026-02-02', activity: { sport: 'ski', type: 'tour', gear: [old] } });
  store.mergeActivities(user, x, y);
  assert.deepStrictEqual(gear.gearOfActivity(x), [old]);
  assert.ok(dayId);
  const before = store.listDays(user).flatMap((d) => d.activities).length;
  gear.deleteGear(user, old);
  assert.deepStrictEqual(gear.gearOfActivity(x), []);
  assert.strictEqual(store.listDays(user).flatMap((d) => d.activities).length, before);
  // deleting an activity removes its links
  store.bulkDeleteActivities(user, [x]);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM activity_gear WHERE activity_id = ?').get(x).n, 0);
});

let base; let server;
const tok = createSession(user);
test.before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/gear', require('../src/routes/gear'));
  app.use('/api/import/strava', require('../src/routes/strava'));
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());
const call = (method, p, body, json = true) => fetch(base + p, {
  method, headers: { Authorization: `Bearer ${tok}`, 'Content-Type': json ? 'application/json' : 'application/octet-stream' },
  body: body == null ? undefined : json ? JSON.stringify(body) : body,
}).then(async (r) => ({ status: r.status, body: await r.json() }));

test('the API: list, add, change, delete; other users stay apart', async () => {
  const list = await call('GET', '/api/gear');
  assert.ok(list.body.every((g) => g.name !== 'Fremd'));
  const bad = await call('POST', '/api/gear', { name: '' });
  assert.strictEqual(bad.status, 400);
  const add = await call('POST', '/api/gear', { name: 'Laufschuh', kind: 'shoes', life_value: 800, life_unit: 'km' });
  assert.strictEqual(add.status, 201);
  const shoe = add.body.find((g) => g.name === 'Laufschuh');
  const put = await call('PUT', `/api/gear/${shoe.id}`, { retired: '2026-12-01' });
  assert.strictEqual(put.body.find((g) => g.id === shoe.id).retired, '2026-12-01');
  assert.strictEqual(put.body.find((g) => g.id === shoe.id).life_value, 800, 'fields left out stay');
  const foreign = gear.listGear(other)[0];
  assert.strictEqual((await call('PUT', `/api/gear/${foreign.id}`, { name: 'x' })).status, 404);
  assert.strictEqual((await call('DELETE', `/api/gear/${foreign.id}`)).status, 404);
  assert.strictEqual((await call('DELETE', `/api/gear/${shoe.id}`)).status, 200);
});

test('Strava: the gear column links gear by name, new names become items, earlier imports get it too', async () => {
  const H = 'Activity ID,Activity Date,Activity Name,Activity Type,Activity Description,Elapsed Time,Distance,Activity Gear,Filename,Moving Time,Distance,Elevation Gain';
  const row = (id, date, type, gearName) => [id, `"${date}"`, `"Ride ${id}"`, type, '', 3600, 20, gearName, '', 3000, 20000, 100].join(',');
  const zip = (rows) => makeZip([{ name: 'e/activities.csv', data: [H, ...rows].join('\n') }]);
  const up = await call('POST', '/api/import/strava?tz=-60', zip([row(901, 'Aug 1, 2026, 8:00:00 AM', 'Ride', 'Canyon Grail'), row(902, 'Aug 2, 2026, 8:00:00 AM', 'Ride', '')]), false);
  const run = await call('POST', `/api/import/strava/${up.body.token}`, { tz: -60 });
  assert.strictEqual(run.status, 200, JSON.stringify(run.body));
  const grail = gear.listGear(user).find((g) => g.name === 'Canyon Grail');
  assert.ok(grail, 'made from the name');
  assert.strictEqual(grail.kind, 'bike');
  const acts = store.listDays(user).flatMap((d) => d.activities);
  const ext = (id) => acts.find((a) => a.external_id === `strava:${id}`);
  assert.deepStrictEqual(ext(901).gear, [grail.id]);
  assert.deepStrictEqual(ext(902).gear, [byName('Bike').id], 'no gear named: the default bike');
  // a later export names gear for an activity imported before: it is added, nothing else changes
  const up2 = await call('POST', '/api/import/strava?tz=-60', zip([row(902, 'Aug 2, 2026, 8:00:00 AM', 'Ride', 'canyon grail')]), false);
  const run2 = await call('POST', `/api/import/strava/${up2.body.token}`, { tz: -60 });
  assert.strictEqual(run2.body.alreadyImported, 1);
  assert.strictEqual(run2.body.gearLinked, 1);
  assert.deepStrictEqual(gear.gearOfActivity(ext(902).id).sort(), [grail.id, byName('Bike').id].sort());
  assert.strictEqual(gear.listGear(user).filter((g) => /canyon/i.test(g.name)).length, 1, 'names match in any case');
});
