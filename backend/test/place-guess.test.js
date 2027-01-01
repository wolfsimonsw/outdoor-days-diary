// Place names and summits from tracks (place-guess.js), with the real place
// list (public/app/data/places.json). Own temp DATA_DIR.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-places-'));
const express = require('express');
const { db } = require('../src/db');
const { createSession } = require('../src/auth');
const store = require('../src/days-store');
const { saveTrack, linkTrack } = require('../src/routes/tracks');
const pg = require('../src/place-guess');
const { gpx } = require('./fit-builder');

let userId;
let token;
let server;
let base;

/** Points from (lat0, lon0, ele0) to (lat1, lon1, ele1) in n steps, 30 s apart. */
function path3(a, b, n, startIso = '2026-02-01T08:00:00Z') {
  const t0 = Date.parse(startIso) / 1000;
  return Array.from({ length: n + 1 }, (_, i) => ({
    t: t0 + i * 30,
    lat: a[0] + ((b[0] - a[0]) * i) / n,
    lon: a[1] + ((b[1] - a[1]) * i) / n,
    ele: a[2] + ((b[2] - a[2]) * i) / n,
  }));
}

/** A day with one activity and a track, as an import leaves it (no place). */
function dayWithTrack(date, sport, type, points, location = '') {
  const day = store.normalizeDay({ date, location });
  day.source = 'strava';
  const dayId = store.createDay(userId, day, [store.normalizeActivity({ sport, type })]);
  const actId = db.prepare('SELECT id FROM activities WHERE day_id = ?').get(dayId).id;
  const t = saveTrack(userId, 'x.gpx', Buffer.from(gpx(points)));
  linkTrack(t.id, actId);
  return { dayId, actId };
}
const dayRow = (id) => db.prepare('SELECT * FROM days WHERE id = ?').get(id);
const summitOf = (actId) => JSON.parse(db.prepare('SELECT details FROM activities WHERE id = ?').get(actId).details).summit;

test.before(async () => {
  userId = db.prepare("INSERT INTO users (username, password_hash) VALUES ('p', 'x')").run().lastInsertRowid;
  token = createSession(userId);
  const app = express();
  app.use(express.json());
  app.use('/api/days', require('../src/routes/days'));
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

// Glungezer 2677 m (47.2076, 11.5284), from Tulfein below it
const GLUNGEZER = [47.2076, 11.5284, 2672];
const TULFEIN = [47.2280, 11.5330, 2000];

test('a ski tour to a summit: summit and place', () => {
  const { dayId, actId } = dayWithTrack('2026-02-01', 'ski', 'tour', path3(TULFEIN, GLUNGEZER, 120));
  const r = pg.fillDay(userId, dayId);
  assert.deepStrictEqual(r, { location: false, summits: 1 }); // the place comes with the summit (1.2.9)
  assert.strictEqual(summitOf(actId), 'Glungezer');
  assert.strictEqual(dayRow(dayId).location, 'Glungezer');
});

test('passing below a peak is no summit', () => {
  // ends 50 m from the summit but 400 m lower
  const { dayId, actId } = dayWithTrack('2026-02-02', 'hiking', 'hike', path3(TULFEIN, [47.2080, 11.5284, 2270], 80));
  pg.fillDay(userId, dayId);
  assert.strictEqual(summitOf(actId), undefined);
});

test('a resort day gets the ski area, by its FTT name', () => {
  // laps around the Axamer Lizum (ski area 47.1893, 11.2978)
  const pts = [...path3([47.1880, 11.3000, 1600], [47.1950, 11.2900, 2300], 40), ...path3([47.1950, 11.2900, 2300], [47.1880, 11.3000, 1600], 20, '2026-02-03T08:20:00Z')];
  const { dayId } = dayWithTrack('2026-02-03', 'ski', 'resort', pts);
  pg.fillDay(userId, dayId);
  assert.strictEqual(dayRow(dayId).location, 'Lizum');
});

test('own places win; a road ride gets only own places; nothing is overwritten', () => {
  // the user's own name for the Patscherkofel (2246 m, 47.2088, 11.4606)
  const own = store.normalizeDay({ date: '2026-01-05', location: 'Kofel', lat: 47.2095, lon: 11.4600 });
  store.createDay(userId, own, [store.normalizeActivity({ sport: 'hiking', type: 'hike' })]);
  assert.strictEqual(dayRow(db.prepare("SELECT id FROM days WHERE location = 'Kofel'").get().id).coord_source, 'manual');
  const hike = dayWithTrack('2026-02-04', 'hiking', 'hike', path3([47.2250, 11.4500, 1300], [47.2088, 11.4606, 2240], 120, '2026-02-04T08:00:00Z'));
  pg.fillDay(userId, hike.dayId);
  assert.strictEqual(dayRow(hike.dayId).location, 'Kofel');
  assert.strictEqual(summitOf(hike.actId), 'Patscherkofel');
  // a ski tour has no place of its own (1.2.9): its place is its summit
  const tour = dayWithTrack('2026-02-07', 'ski', 'tour', path3([47.2250, 11.4500, 1300], [47.2088, 11.4606, 2240], 120, '2026-02-07T08:00:00Z'));
  pg.fillDay(userId, tour.dayId);
  assert.strictEqual(summitOf(tour.actId), 'Patscherkofel');
  assert.strictEqual(dayRow(tour.dayId).location, 'Patscherkofel');

  // a road ride in the Inn valley: no own place near, no OSM suggestions for road cycling
  const ride = dayWithTrack('2026-02-05', 'bike', 'road', path3([47.2700, 11.4000, 570], [47.2800, 11.5000, 560], 60, '2026-02-05T08:00:00Z'));
  assert.strictEqual(pg.guessDay(userId, ride.dayId), null);

  // typed-in values stay
  const typed = dayWithTrack('2026-02-06', 'ski', 'tour', path3(TULFEIN, GLUNGEZER, 120, '2026-02-06T08:00:00Z'), 'Tulfes');
  db.prepare('UPDATE activities SET details = ? WHERE id = ?').run(JSON.stringify({ summit: 'Tulfeinjöchl' }), typed.actId);
  assert.strictEqual(pg.guessDay(userId, typed.dayId), null);
  assert.deepStrictEqual(pg.applyGuess(userId, typed.dayId, { location: 'X', summits: { [typed.actId]: 'Y' } }), { location: false, summits: 0 });
  assert.strictEqual(dayRow(typed.dayId).location, 'Tulfes');
});

test('proposals for older days: list, then apply the chosen ones', async () => {
  // two imported days without place or summit, filled by nobody yet
  const a = dayWithTrack('2026-03-01', 'ski', 'tour', path3(TULFEIN, GLUNGEZER, 120, '2026-03-01T08:00:00Z'));
  const b = dayWithTrack('2026-03-02', 'hiking', 'hike', path3(TULFEIN, GLUNGEZER, 120, '2026-03-02T08:00:00Z'));
  const H = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
  const list = await fetch(`${base}/api/days/place-proposals`, { headers: H }).then((r) => r.json());
  const pa = list.find((p) => p.dayId === a.dayId);
  assert.ok(pa, JSON.stringify(list));
  assert.strictEqual(pa.location, null); // a ski tour's place is its summit: only that is proposed
  assert.deepStrictEqual(pa.summits, { [a.actId]: 'Glungezer' });
  assert.ok(list.find((p) => p.dayId === b.dayId));
  // the user keeps the summit of a, changes the place of b, and leaves out everything else
  const res = await fetch(`${base}/api/days/place-proposals`, {
    method: 'POST', headers: H, body: JSON.stringify({ items: [{ dayId: a.dayId, summits: pa.summits }, { dayId: b.dayId, location: 'Tulfein' }] }),
  }).then((r) => r.json());
  assert.deepStrictEqual(res, { places: 1, summits: 1 });
  assert.strictEqual(summitOf(a.actId), 'Glungezer');
  assert.strictEqual(dayRow(a.dayId).location, 'Glungezer'); // the tour's place followed its summit
  assert.strictEqual(dayRow(b.dayId).location, 'Tulfein');
  assert.strictEqual(summitOf(b.actId), undefined);
  // another user's day can't be touched
  const other = db.prepare("INSERT INTO users (username, password_hash) VALUES ('q', 'x')").run().lastInsertRowid;
  assert.deepStrictEqual(pg.applyGuess(other, a.dayId, { location: 'Hack' }), { location: false, summits: 0 });
});

test('FTT short names', () => {
  assert.strictEqual(pg.resortName('Schlick 2000'), 'Schlick');
  assert.strictEqual(pg.resortName('Stubaier Gletscher'), 'Stubai');
  assert.strictEqual(pg.resortName('Elferlifte Neustift im Stubaital'), 'Elferlifte Neustift im Stubaital');
});
