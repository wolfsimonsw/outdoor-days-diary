// 0°/0° positions (Sports Tracker's GPX of indoor sessions) and FIT files
// that are no activity: never a track, never a guessed "ski tour"; and the
// repair of data imported before 1.0.11 (own temp DATA_DIR).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-null-'));
const { db } = require('../src/db');
const store = require('../src/days-store');
const { processTrack, probeTrack } = require('../src/parsers/track');
const { createImporter } = require('../src/activity-import');
const { repairNullIsland } = require('../src/repair');
const { buildFit, line, gpx } = require('./fit-builder');

/** An indoor session as Sports Tracker writes it: every point at 0/0, no <type>. */
const nullGpx = (startIso, n = 20) => Buffer.from(gpx(line(startIso, n).map((p) => ({ ...p, lat: 0, lon: 0 }))));

test('0/0 points are no position; a FIT file that is no activity is refused', () => {
  assert.strictEqual(probeTrack('row.gpx', nullGpx('2026-02-06T19:23:58Z')).gps, false);
  assert.throws(() => processTrack('row.gpx', nullGpx('2026-02-06T19:23:58Z')), (e) => e.code === 'no_gps');

  // a recording that starts at 0/0 before the GPS fix: pinned at the first real point
  const pts = line('2026-02-03T08:00:00Z', 40);
  const mixed = gpx(pts.map((p, i) => (i < 5 ? { ...p, lat: 0, lon: 0 } : p)));
  const s = processTrack('tour.gpx', Buffer.from(mixed)).summary;
  assert.ok(Math.abs(s.start_lat - pts[5].lat) < 1e-6);

  // file_id type 3 = a sport profile, 5 = a workout: not an activity
  const profile = buildFit([], { fileType: 3, sport: 15 });
  assert.throws(() => probeTrack('Rowing.fit', profile), (e) => e.code === 'not_activity');
  assert.throws(() => processTrack('Rowing.fit', profile), (e) => e.code === 'not_activity');
});

test('import: the 0/0 GPX twin of an indoor FIT is skipped, even in another run', () => {
  const uid = db.prepare("INSERT INTO users (username, password_hash) VALUES ('indoor', 'x')").run().lastInsertRowid;
  const start = Date.parse('2026-02-06T19:23:57Z') / 1000;
  const rowing = buildFit([], { sport: 15, start, elapsed: 900, serial: 0 });
  assert.strictEqual(createImporter(uid).add({ buf: rowing, filename: 'r.fit', source: 'suunto', probe: probeTrack('r.fit', rowing) }), 'imported');
  // as the bulk import hands it over (probed by the scan), and without a probe
  const imp = createImporter(uid);
  const twin = nullGpx('2026-02-06T19:23:58Z');
  assert.strictEqual(imp.add({ buf: twin, filename: 'r.gpx', source: 'suunto', probe: probeTrack('r.gpx', twin) }), 'skipped');
  assert.strictEqual(imp.add({ buf: twin, filename: 'r.gpx', source: 'suunto' }), 'skipped');
  assert.strictEqual(imp.add({ buf: buildFit([], { fileType: 3, sport: 2 }), filename: 'Bike.fit' }), 'skipped');
  const acts = db.prepare('SELECT sport, type FROM activities WHERE user_id = ?').all(uid);
  assert.strictEqual(acts.length, 1);
  assert.notStrictEqual(acts[0].sport, 'ski');
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM tracks WHERE user_id = ?').get(uid).n, 0);
});

test('repair: 0/0 tracks of earlier imports, their guessed ski tours and the spread place name', () => {
  const uid = db.prepare("INSERT INTO users (username, password_hash) VALUES ('old', 'x')").run().lastInsertRowid;
  // as an import before 1.0.11 left it: rowing (FIT, no track) + "ski tour" (GPX twin with a 0/0 track);
  // place and 0/0 pin on every activity, as the 1.0.17 migration copies them from the day
  const oldPin = (dayId, location) => {
    db.prepare("UPDATE activities SET location = ?, lat = 0, lon = 0, coord_source = 'track' WHERE day_id = ?").run(location, dayId);
    store.syncDay(dayId);
  };
  const mkDay = (date, location) => {
    const dayId = store.insertDay(uid, { ...store.normalizeDay({ date, location }), source: 'suunto' });
    store.insertActivity(uid, dayId, { ...store.normalizeActivity({ sport: 'water', type: 'rowing' }), position: 0, external_id: `file:row${date}` });
    const ski = store.insertActivity(uid, dayId, { ...store.normalizeActivity({ sport: 'ski', type: 'tour' }), position: 1, external_id: `file:gpx${date}` });
    oldPin(dayId, location);
    const buf = nullGpx(`${date}T19:23:58Z`);
    const tid = db.prepare(`INSERT INTO tracks (user_id, activity_id, day_id, filename, format, summary, points, preview, bbox, start_time)
      VALUES (?, ?, ?, 'r.gpx', 'gpx', ?, ?, '[]', '[0,0,0,0]', ?)`)
      .run(uid, ski, dayId, JSON.stringify({ start_lat: 0, start_lon: 0, local_date: date }), JSON.stringify([[0, 0, 1600, 0, null, 0]]), `${date}T19:23:58Z`).lastInsertRowid;
    fs.writeFileSync(store.trackFile({ id: tid, format: 'gpx' }), buf);
    return { dayId, tid };
  };
  const a = mkDay('2026-02-04', 'Testhütte');
  const b = mkDay('2026-02-06', 'Testhütte');
  // a real tour whose recording began at 0/0 before the GPS fix: kept, pin moves
  const tourPts = line('2026-02-03T08:00:00Z', 40);
  const tourDay = store.insertDay(uid, { ...store.normalizeDay({ date: '2026-02-03', location: 'Testgipfel' }), source: 'suunto' });
  const tourAct = store.insertActivity(uid, tourDay, { ...store.normalizeActivity({ sport: 'ski', type: 'tour' }), position: 0, external_id: 'file:tour' });
  oldPin(tourDay, 'Testgipfel');
  const tourBuf = Buffer.from(gpx(tourPts.map((p, i) => (i < 5 ? { ...p, lat: 0, lon: 0 } : p))));
  const tourTrack = db.prepare(`INSERT INTO tracks (user_id, activity_id, day_id, filename, format, summary, points, preview, bbox, start_time)
    VALUES (?, ?, ?, 't.gpx', 'gpx', ?, ?, '[]', '[0,0,47,11]', ?)`)
    .run(uid, tourAct, tourDay, JSON.stringify({ start_lat: 0, start_lon: 0, local_date: '2026-02-03' }), JSON.stringify([[0, 0, 1600, 0, null, 0]]), '2026-02-03T08:00:00Z').lastInsertRowid;
  fs.writeFileSync(store.trackFile({ id: tourTrack, format: 'gpx' }), tourBuf);

  const r = repairNullIsland();
  assert.deepStrictEqual(r, { renewed: 1, tracksRemoved: 2, activitiesRemoved: 2, daysRemoved: 0, placesCleared: 2, missing: 0 });
  for (const { dayId, tid } of [a, b]) {
    const d = db.prepare('SELECT * FROM days WHERE id = ?').get(dayId);
    assert.deepStrictEqual([d.location, d.lat, d.lon], ['', null, null]);
    assert.deepStrictEqual(db.prepare('SELECT sport, type FROM activities WHERE day_id = ?').all(dayId), [{ sport: 'water', type: 'rowing' }]);
    assert.ok(!db.prepare('SELECT 1 FROM tracks WHERE id = ?').get(tid));
  }
  const t = db.prepare('SELECT * FROM days WHERE id = ?').get(tourDay);
  assert.strictEqual(t.location, 'Testgipfel');
  assert.ok(t.lat > 47 && t.lon > 11, 'pinned on the real track');
  assert.ok(!db.prepare('SELECT points FROM tracks WHERE id = ?').get(tourTrack).points.includes('[0,0,'));

  // a second start finds nothing
  assert.strictEqual(repairNullIsland().renewed, 0);
});

test('GPX twin of a FIT recording whose track starts at the GPS fix: a duplicate on import, removed by the repair', () => {
  const { repairGpxTwins } = require('../src/repair');
  const uid = db.prepare("INSERT INTO users (username, password_hash) VALUES ('twins', 'x')").run().lastInsertRowid;
  // the watch starts recording at 11:54, the first fix comes 4 min later
  const rec = Date.parse('2026-01-27T11:54:00Z') / 1000;
  const fixed = line('2026-01-27T11:58:00Z', 60, { climb: 0 });
  const fit = buildFit(fixed, { sport: 1, start: rec, serial: 0 });
  const twinPts = [...line('2026-01-27T11:54:00Z', 8, { climb: 0 }), ...fixed];
  const twin = Buffer.from(gpx(twinPts));
  assert.strictEqual(createImporter(uid).add({ buf: fit, filename: 'run.fit', probe: probeTrack('run.fit', fit) }), 'imported');
  assert.strictEqual(createImporter(uid).add({ buf: twin, filename: 'run.gpx', probe: probeTrack('run.gpx', twin) }), 'duplicate');

  // as an import before 1.0.11 left it: the twin as a second, guessed activity
  const dayId = db.prepare('SELECT day_id FROM activities WHERE user_id = ?').get(uid).day_id;
  const act = store.insertActivity(uid, dayId, { ...store.normalizeActivity({ sport: 'ski', type: 'tour' }), position: 1, external_id: 'file:twin' });
  const p = processTrack('run.gpx', twin);
  const tid = db.prepare(`INSERT INTO tracks (user_id, activity_id, day_id, filename, format, summary, points, preview, bbox, start_time)
    VALUES (?, ?, ?, 'run.gpx', 'gpx', ?, ?, ?, ?, ?)`)
    .run(uid, act, dayId, JSON.stringify(p.summary), JSON.stringify(p.points), JSON.stringify(p.preview), JSON.stringify(p.bbox), p.summary.start_time).lastInsertRowid;
  fs.writeFileSync(store.trackFile({ id: tid, format: 'gpx' }), twin);
  assert.deepStrictEqual(repairGpxTwins(), { tracksRemoved: 1, activitiesRemoved: 1 });
  assert.deepStrictEqual(db.prepare('SELECT sport FROM activities WHERE day_id = ?').all(dayId), [{ sport: 'running' }]);
  assert.deepStrictEqual(repairGpxTwins(), { tracksRemoved: 0, activitiesRemoved: 0 });
});
