// Strava export import through the real routes (own temp DATA_DIR).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-strava-'));
const express = require('express');
const { db } = require('../src/db');
const { createSession } = require('../src/auth');
const { makeZip } = require('../src/xlsx-template');
const { parseStravaDate, parseCsv, mapStravaType } = require('../src/parsers/strava');
const store = require('../src/days-store');

function gpx(startIso, n, { lat = 47.2, lon = 11.3, ele = 1000, climb = 5 } = {}) {
  const t0 = Date.parse(startIso);
  const pts = Array.from({ length: n }, (_, i) => `<trkpt lat="${lat + i * 0.0003}" lon="${lon + i * 0.0002}"><ele>${ele + i * climb}</ele><time>${new Date(t0 + i * 30000).toISOString()}</time></trkpt>`).join('');
  return `<?xml version="1.0"?><gpx version="1.1"><trk><name>x</name><trkseg>${pts}</trkseg></trk></gpx>`;
}

// English header with Strava's doubled columns (display km first, metres later).
const HEADER = 'Activity ID,Activity Date,Activity Name,Activity Type,Activity Description,Elapsed Time,Distance,Max Heart Rate,Relative Effort,Commute,Activity Private Note,Activity Gear,Filename,Athlete Weight,Bike Weight,Elapsed Time,Moving Time,Distance,Max Speed,Average Speed,Elevation Gain';
const row = (id, date, name, type, desc, km, file, elev) => [id, `"${date}"`, `"${name}"`, type, `"${desc}"`, 3600, km, '', '', 'false', '', '', file, '', '', 3600, 3000, km * 1000, '', '', elev].join(',');
const CSV = [
  HEADER,
  row(101, 'Jan 10, 2026, 8:00:00 AM', 'Skitour Rosskogel', 'Backcountry Ski', 'Pulver, "super"\nzweite Zeile', 7.5, 'activities/101.gpx.gz', 1100),
  row(102, 'Jan 10, 2026, 1:30:00 PM', 'Gleitschirm Flug Hausberg', 'Workout', '', 0, '', 0),
  row(103, 'Jul 4, 2026, 6:00:00 AM', 'Morning Ride', 'Mountain Bike Ride', '', 42.3, 'activities/103.tcx.gz', 1250),
  row(104, 'Jul 5, 2026, 6:00:00 PM', 'Yoga', 'Yoga', '', 0, '', 0),
  row(105, 'Feb 1, 2026, 9:00:00 AM', 'Broken', 'Hike', '', 5, 'activities/105.fit.gz', 300),
  row(106, 'Feb 1, 2026, 6:00:00 PM', '', 'Run', 'Laufband, locker', 8, 'activities/106.gpx', 0),
].join('\n');

const tcx = (startIso, n) => {
  const t0 = Date.parse(startIso);
  const pts = Array.from({ length: n }, (_, i) => `<Trackpoint><Time>${new Date(t0 + i * 30000).toISOString()}</Time><Position><LatitudeDegrees>${47.3 + i * 0.001}</LatitudeDegrees><LongitudeDegrees>11.4</LongitudeDegrees></Position><AltitudeMeters>${600 + i * 3}</AltitudeMeters></Trackpoint>`).join('');
  return `  <?xml version="1.0"?><TrainingCenterDatabase><Activities><Activity Sport="Biking"><Lap><Track>${pts}</Track></Lap></Activity></Activities></TrainingCenterDatabase>`;
};

const ZIP = makeZip([
  { name: 'export_123/activities.csv', data: CSV },
  { name: 'export_123/activities/101.gpx.gz', data: zlib.gzipSync(gpx('2026-01-10T08:00:00Z', 80)) },
  { name: 'export_123/activities/103.tcx.gz', data: zlib.gzipSync(tcx('2026-07-04T06:00:00Z', 60)) },
  { name: 'export_123/activities/105.fit.gz', data: zlib.gzipSync(Buffer.from('not a fit file at all')) },
  { name: 'export_123/activities/106.gpx', data: '<?xml version="1.0"?><gpx><trk><trkseg></trkseg></trk></gpx>' },
  { name: 'export_123/profile.csv', data: 'x' },
]);

let base; let token; let server; let userId;
test.before(async () => {
  userId = db.prepare("INSERT INTO users (username, password_hash) VALUES ('s', 'x')").run().lastInsertRowid;
  token = createSession(userId);
  const app = express();
  app.use(express.json());
  app.use('/api/import/strava', require('../src/routes/strava'));
  app.use((err, req, res, next) => res.status(err instanceof store.InputError ? 400 : 500).json({ error: err.message }));
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

const post = (p, body, json = true) => fetch(base + p, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': json ? 'application/json' : 'application/octet-stream' },
  body: json ? JSON.stringify(body) : body,
}).then(async (r) => ({ status: r.status, body: await r.json() }));

test('dates, CSV and type mapping', () => {
  assert.strictEqual(parseStravaDate('Oct 22, 2026, 7:20:37 AM'), '2026-10-22T07:20:37.000Z');
  assert.strictEqual(parseStravaDate('Oct 22, 2026, 12:05:00 PM'), '2026-10-22T12:05:00.000Z');
  assert.strictEqual(parseStravaDate('22.10.2026, 19:20:37'), '2026-10-22T19:20:37.000Z');
  assert.strictEqual(parseStravaDate('22. Okt. 2026, 07:20:37'), '2026-10-22T07:20:37.000Z');
  assert.deepStrictEqual(parseCsv('a,"b,c","d ""e""\nf"\n1,2,3\n'), [['a', 'b,c', 'd "e"\nf'], ['1', '2', '3']]);
  assert.deepStrictEqual(mapStravaType('Yoga', 'Yoga'), { sport: 'fitness', type: 'yoga' });
  assert.deepStrictEqual(mapStravaType('Workout', 'Hike & Fly Hoher Burgstall'), { sport: 'paragliding', type: 'hikefly' });
  assert.deepStrictEqual(mapStravaType('Alpine Ski', 'Stubai'), { sport: 'ski', type: 'resort' });
});

test('preview, import, and a second run that adds nothing', async () => {
  const up = await post('/api/import/strava?tz=-60', ZIP, false);
  assert.strictEqual(up.status, 200, JSON.stringify(up.body));
  assert.strictEqual(up.body.total, 6);
  assert.strictEqual(up.body.withFile, 4);
  assert.strictEqual(up.body.flightsByName, 1);
  const yoga = up.body.types.find((x) => x.type === 'Yoga');
  assert.deepStrictEqual(yoga.mapped, { sport: 'fitness', type: 'yoga' });
  assert.strictEqual(yoga.indoor, true); // the UI starts it as "don't import"

  const run = await post(`/api/import/strava/${up.body.token}`, { skip: ['Yoga', 'Workout'], tz: -60 });
  assert.strictEqual(run.status, 200, JSON.stringify(run.body));
  // tour + flight (by name, though "Workout" is skipped) + ride + hike without its broken file
  // + a treadmill run whose file has no positions (counted, not an error)
  assert.strictEqual(run.body.imported, 5);
  assert.strictEqual(run.body.skipped, 1);
  assert.strictEqual(run.body.tracks, 2);
  assert.strictEqual(run.body.errors.length, 1);
  assert.strictEqual(run.body.noGps, 1);
  // no track file is left behind for anything that didn't become a track
  const trackFiles = fs.readdirSync(path.join(process.env.DATA_DIR, 'tracks'));
  assert.strictEqual(trackFiles.length, db.prepare('SELECT COUNT(*) AS n FROM tracks').get().n);
  // and the upload is gone once imported
  assert.deepStrictEqual(fs.readdirSync(path.join(process.env.DATA_DIR, 'tmp')), []);

  const days = store.listDays(userId).sort((a, b) => a.date.localeCompare(b.date));
  assert.deepStrictEqual(days.map((d) => d.date), ['2026-01-10', '2026-02-01', '2026-07-04']);
  // the morning tour and the afternoon flight share one day
  assert.deepStrictEqual(days[0].activities.map((a) => `${a.sport}:${a.type}`), ['ski:tour', 'paragliding:flight']);
  const tour = days[0].activities[0];
  assert.strictEqual(tour.vertical_m, 1100);
  assert.strictEqual(tour.distance_m, 7500);
  assert.strictEqual(tour.tracks.length, 1);
  assert.strictEqual(tour.tracks[0].format, 'gpx');
  assert.match(days[0].notes, /Skitour Rosskogel/);
  assert.match(days[0].notes, /Gleitschirm Flug Hausberg/);
  // each activity keeps its own name and description (notes are per activity)
  assert.match(tour.notes, /^Skitour Rosskogel\nPulver/);
  assert.strictEqual(days[0].activities[1].notes, 'Gleitschirm Flug Hausberg');
  // a description without a name still reaches the notes of an existing day
  assert.match(days[1].notes, /Laufband, locker/);
  assert.strictEqual(days[0].source, 'strava');
  assert.strictEqual(days[0].coord_source, 'track');
  const ride = days[2].activities[0];
  assert.strictEqual(`${ride.sport}:${ride.type}`, 'bike:mtb');
  assert.strictEqual(ride.distance_m, 42300);

  // the stored original is unpacked
  const file = path.join(process.env.DATA_DIR, 'tracks', `${tour.tracks[0].id}.gpx`);
  assert.match(fs.readFileSync(file, 'utf8'), /<gpx/);

  const again = await post('/api/import/strava?tz=-60', ZIP, false);
  assert.strictEqual(again.body.imported, 5);
  const run2 = await post(`/api/import/strava/${again.body.token}`, { skip: ['Yoga'], tz: -60 });
  assert.strictEqual(run2.body.imported, 0);
  assert.strictEqual(run2.body.alreadyImported, 5);
  assert.strictEqual(store.listDays(userId).length, 3);
});

test('own type mapping, and switching what was imported before', async () => {
  const bad = await post('/api/import/strava', ZIP, false);
  const r0 = await post(`/api/import/strava/${bad.body.token}`, { map: { Hike: 'hiking:nope' } });
  assert.strictEqual(r0.status, 400);
  // a bad request does not use up the upload
  const r1 = await post(`/api/import/strava/${bad.body.token}`, { skip: ['Yoga'], tz: -60 });
  assert.strictEqual(r1.status, 200, JSON.stringify(r1.body));

  const up = await post('/api/import/strava?tz=-60', ZIP, false);
  const run = await post(`/api/import/strava/${up.body.token}`, {
    skip: ['Yoga'], tz: -60, remap: true,
    map: { 'Mountain Bike Ride': 'bike:ebike', Hike: 'hiking:mountaineering', 'Backcountry Ski': 'ski:resort' },
  });
  assert.strictEqual(run.status, 200, JSON.stringify(run.body));
  assert.strictEqual(run.body.imported, 0);
  assert.strictEqual(run.body.remapped, 3);
  const acts = store.listDays(userId).flatMap((d) => d.activities);
  const byExt = (id) => acts.find((x) => x.external_id === `strava:${id}`);
  assert.strictEqual(`${byExt(103).sport}:${byExt(103).type}`, 'bike:ebike');
  assert.strictEqual(byExt(103).distance_m, 42300);
  assert.strictEqual(`${byExt(105).sport}:${byExt(105).type}`, 'hiking:mountaineering');
  // a resort day: the lift did the climbing, so no self-powered vertical
  assert.strictEqual(`${byExt(101).sport}:${byExt(101).type}`, 'ski:resort');
  assert.strictEqual(byExt(101).vertical_m, null);
  // the flight found by name stays a flight
  assert.strictEqual(byExt(102).sport, 'paragliding');

  // without remap, a new mapping leaves earlier imports alone
  const up2 = await post('/api/import/strava?tz=-60', ZIP, false);
  const run2 = await post(`/api/import/strava/${up2.body.token}`, { skip: ['Yoga'], map: { Hike: 'hiking:hike' } });
  assert.strictEqual(run2.body.remapped, 0);
  assert.strictEqual(store.listDays(userId).flatMap((d) => d.activities).find((x) => x.external_id === 'strava:105').type, 'mountaineering');
});

test('a token is single use and bound to the user', async () => {
  const up = await post('/api/import/strava', ZIP, false);
  await post(`/api/import/strava/${up.body.token}`, { skip: [] });
  const r = await post(`/api/import/strava/${up.body.token}`, { skip: [] });
  assert.strictEqual(r.status, 404);
});

test('the export is read from disk, entry by entry', () => {
  const { readStravaExport } = require('../src/parsers/strava');
  const file = path.join(process.env.DATA_DIR, 'disk.zip');
  fs.writeFileSync(file, ZIP);
  const exp = readStravaExport(file);
  try {
    assert.strictEqual(exp.activities.length, 6);
    assert.match(zlib.gunzipSync(exp.readFile('export_123/activities/101.gpx.gz')).toString(), /<gpx/);
  } finally { exp.close(); }
  fs.writeFileSync(file, 'not a zip');
  assert.throws(() => readStravaExport(file), /Not a zip/);
});

test('an empty upload is refused and leaves nothing behind', async () => {
  const r = await post('/api/import/strava', Buffer.alloc(0), false);
  assert.strictEqual(r.status, 400);
  assert.deepStrictEqual(fs.readdirSync(path.join(process.env.DATA_DIR, 'tmp')), []);
});

test('the same recording again (a watch import, here a second Strava id): not added, its name and description go to the existing activity once', async () => {
  const zipOf = (id, name, desc) => makeZip([
    { name: 'e/activities.csv', data: [HEADER, row(id, 'Sep 1, 2026, 8:00:00 AM', name, 'Hike', desc, 6, `activities/${id}.gpx`, 500)].join('\n') },
    { name: `e/activities/${id}.gpx`, data: gpx('2026-09-01T08:00:00Z', 60) },
  ]);
  const run = async (zip) => {
    const up = await post('/api/import/strava?tz=-60', zip, false);
    return (await post(`/api/import/strava/${up.body.token}`, { tz: -60 })).body;
  };
  const first = await run(zipOf(201, 'Watch hike', ''));
  assert.strictEqual(first.imported, 1);
  const day = () => store.listDays(userId).find((d) => d.date === '2026-09-01');
  const before = day().activities;
  assert.strictEqual(before.length, 1);
  const second = await run(zipOf(202, 'Hike to the hut', 'Great view'));
  assert.strictEqual(second.duplicates, 1);
  assert.strictEqual(second.merged, 1);
  const acts = day().activities;
  assert.strictEqual(acts.length, 1);
  assert.strictEqual(acts[0].notes, 'Watch hike\n\nHike to the hut\nGreat view');
  assert.strictEqual(acts[0].tracks.length, 1);
  // a third copy adds nothing twice
  await run(zipOf(203, 'Hike to the hut', 'Great view'));
  assert.strictEqual(day().activities[0].notes, 'Watch hike\n\nHike to the hut\nGreat view');
});
