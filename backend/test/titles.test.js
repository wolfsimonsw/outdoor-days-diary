// Titles and descriptions from every source: GPX name/desc, TCX notes, the
// Garmin export's description; a GPX name is not a place, an IGC site is.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-titles-'));
const express = require('express');
const { db } = require('../src/db');
const { createSession } = require('../src/auth');
const { makeZip } = require('../src/xlsx-template');
const store = require('../src/days-store');
const { processTrack } = require('../src/parsers/track');

const pts = (startIso, n, lat = 47.25) => Array.from({ length: n }, (_, i) => ({ lat: lat + i * 0.0004, lon: 11.3 + i * 0.0003, ele: 900 + i * 4, t: Date.parse(startIso) + i * 30000 }));
const gpx = (p, { name, desc, wpt = '', meta = '' } = {}) => `<?xml version="1.0"?><gpx version="1.1">${meta}${wpt}<trk>${name ? `<name>${name}</name>` : ''}${desc ? `<desc>${desc}</desc>` : ''}<trkseg>${p.map((q) => `<trkpt lat="${q.lat.toFixed(6)}" lon="${q.lon.toFixed(6)}"><ele>${q.ele}</ele><time>${new Date(q.t).toISOString()}</time></trkpt>`).join('')}</trkseg></trk></gpx>`;
const tcx = (p, notes) => `<?xml version="1.0"?><TrainingCenterDatabase><Activities><Activity Sport="Running"><Id>${new Date(p[0].t).toISOString()}</Id><Lap><Notes>lap note</Notes><Track>${p.map((q) => `<Trackpoint><Time>${new Date(q.t).toISOString()}</Time><Position><LatitudeDegrees>${q.lat}</LatitudeDegrees><LongitudeDegrees>${q.lon}</LongitudeDegrees></Position><AltitudeMeters>${q.ele}</AltitudeMeters></Trackpoint>`).join('')}</Track></Lap><Notes>${notes}</Notes></Activity></Activities></TrainingCenterDatabase>`;
const igc = (p) => ['AXCT1', 'HFDTE100726', 'HFGTYGLIDERTYPE:Ozone Rush 6', 'HFSITSITE:Pfaffenbichl',
  ...p.map((q) => { const d = new Date(q.t); const hh = String(d.getUTCHours()).padStart(2, '0'); const mm = String(d.getUTCMinutes()).padStart(2, '0'); const ss = String(d.getUTCSeconds()).padStart(2, '0');
    const la = `${String(Math.floor(q.lat)).padStart(2, '0')}${String(Math.round((q.lat % 1) * 60000)).padStart(5, '0')}N`; const lo = `${String(Math.floor(q.lon)).padStart(3, '0')}${String(Math.round((q.lon % 1) * 60000)).padStart(5, '0')}E`;
    return `B${hh}${mm}${ss}${la}${lo}A${String(q.ele).padStart(5, '0')}${String(q.ele).padStart(5, '0')}`; })].join('\r\n');

test('parsers: GPX name and desc (not a waypoint\'s), TCX notes (not a lap\'s), IGC site apart from the title', () => {
  const g = processTrack('a.gpx', Buffer.from(gpx(pts('2026-07-01T07:00:00Z', 20), { name: 'Morning Ride', desc: 'Tolle Runde &amp; Kaffee', wpt: '<wpt lat="47" lon="11"><name>Hütte</name><desc>waypoint text</desc></wpt>' })), {});
  assert.strictEqual(g.summary.name, 'Morning Ride');
  assert.strictEqual(g.summary.desc, 'Tolle Runde & Kaffee');
  const m = processTrack('b.gpx', Buffer.from(gpx(pts('2026-07-01T07:00:00Z', 20), { meta: '<metadata><desc>from metadata</desc></metadata>', wpt: '<wpt lat="47" lon="11"><desc>waypoint text</desc></wpt>' })), {});
  assert.strictEqual(m.summary.desc, 'from metadata');
  const w = processTrack('c.gpx', Buffer.from(gpx(pts('2026-07-01T07:00:00Z', 20), { wpt: '<wpt lat="47" lon="11"><desc>waypoint text</desc></wpt>' })), {});
  assert.strictEqual(w.summary.desc, null);
  const t = processTrack('d.tcx', Buffer.from(tcx(pts('2026-07-02T07:00:00Z', 20), 'Intervalle 5×1 km &amp; locker')), {});
  assert.strictEqual(t.summary.desc, 'Intervalle 5×1 km & locker');
  const i = processTrack('e.igc', Buffer.from(igc(pts('2026-07-10T10:00:00Z', 20))), {});
  assert.strictEqual(i.summary.name, null);
  assert.strictEqual(i.summary.site, 'Pfaffenbichl');
  assert.strictEqual(store.trackNote('Lauf', 'Lauf'), 'Lauf', 'no doubles');
});

let base; let server; let userId; let token;
test.before(async () => {
  userId = db.prepare("INSERT INTO users (username, password_hash) VALUES ('ti', 'x')").run().lastInsertRowid;
  token = createSession(userId);
  const app = express();
  app.use(express.json());
  app.use('/api/tracks', require('../src/routes/tracks').router || require('../src/routes/tracks'));
  app.use('/api/import/files', require('../src/routes/files'));
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());
const post = (p, body, json = true) => fetch(base + p, {
  method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': json ? 'application/json' : 'application/octet-stream' },
  body: json ? JSON.stringify(body) : body,
}).then(async (r) => ({ status: r.status, body: await r.json() }));

test('one track upload: title and description go to the notes, the place stays empty; attaching adds them once', async () => {
  const up = await post('/api/tracks?filename=ride.gpx&tz=-120', gpx(pts('2026-07-03T06:00:00Z', 40, 46.0), { name: 'Morning Ride', desc: 'Mit Anna' }), false);
  assert.strictEqual(up.status, 201, JSON.stringify(up.body));
  const day = await post(`/api/tracks/${up.body.track.id}/attach`, {});
  assert.strictEqual(day.status, 200, JSON.stringify(day.body));
  assert.strictEqual(day.body.activities[0].notes, 'Morning Ride\nMit Anna');
  assert.ok(!day.body.activities[0].location, 'a GPX name is not a place');
  // a second file of the same recording session attached to that activity: its text once
  const actId = day.body.activities[0].id;
  for (const k of [1, 2]) {
    const up2 = await post(`/api/tracks?filename=part${k}.gpx&tz=-120`, gpx(pts(`2026-07-03T0${7 + k}:00:00Z`, 20, 46.1), { name: 'Teil 2' }), false);
    await post(`/api/tracks/${up2.body.track.id}/attach`, { activityId: actId });
  }
  assert.strictEqual(store.getActivity(userId, actId).notes, 'Morning Ride\nMit Anna\n\nTeil 2');
  // an IGC flight: the launch site is the place, no title in the notes
  const fl = await post('/api/tracks?filename=flight.igc&tz=-120', igc(pts('2026-07-10T10:00:00Z', 30, 47.2)), false);
  const fday = await post(`/api/tracks/${fl.body.track.id}/attach`, {});
  assert.strictEqual(fday.body.activities[0].location, 'Pfaffenbichl');
  assert.ok(!fday.body.activities[0].notes);
});

test('bulk import: the Garmin export\'s description, a loose GPX\'s name and desc, a TCX\'s notes', async () => {
  const { buildFit, line } = require('./fit-builder');
  const tour = line('2026-01-10T07:30:00Z', 120); // unix seconds, as the FIT builder wants
  const fit = buildFit(tour, { sport: 13, subSport: 37, manufacturer: 1, serial: 999, offsetMin: 60 });
  const summaries = JSON.stringify([{ summarizedActivitiesExport: [
    { activityId: 7001, name: 'Skitour Rosskogel', description: 'Pulver bis ins Tal', activityType: 'backcountry_skiing', startTimeGmt: Date.parse('2026-01-10T07:30:00Z'), startTimeLocal: Date.parse('2026-01-10T08:30:00Z') },
  ] }]);
  const zip = makeZip([
    { name: 'DI_CONNECT/DI-Connect-Uploaded-Files/u_7001.fit', data: fit },
    { name: 'DI_CONNECT/DI-Connect-Fitness/u_0_summarizedActivities.json', data: summaries },
  ]);
  let tk;
  for (const [name, data] of [['garmin.zip', zip], ['walk.gpx', gpx(pts('2026-02-01T09:00:00Z', 30, 47.4), { name: 'Abendrunde', desc: 'Nebel' })], ['run.tcx', tcx(pts('2026-02-02T09:00:00Z', 30, 47.5), 'Tempolauf')]]) {
    const r = await post(`/api/import/files/upload?name=${name}${tk ? `&token=${tk}` : ''}`, data, false);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    tk = r.body.token;
  }
  const scan = await post(`/api/import/files/${tk}/scan`, {});
  assert.strictEqual(scan.status, 200, JSON.stringify(scan.body));
  const map = Object.fromEntries(scan.body.groups.map((g) => [g.label, g.mapped ? `${g.mapped.sport}:${g.mapped.type}` : 'hiking:hike']));
  const r = await post(`/api/import/files/${tk}/import`, { map, tz: -60 });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  const notes = Object.fromEntries(db.prepare('SELECT d.date, a.notes FROM activities a JOIN days d ON d.id = a.day_id WHERE a.user_id = ? AND d.date < ?').all(userId, '2026-06-01').map((x) => [x.date, x.notes]));
  assert.deepStrictEqual(notes, { '2026-01-10': 'Skitour Rosskogel\nPulver bis ins Tal', '2026-02-01': 'Abendrunde\nNebel', '2026-02-02': 'Tempolauf' });
});
