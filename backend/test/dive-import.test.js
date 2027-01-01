// Dive log import (dive-import.js, parsers/dive-log.js, routes/dives.js):
// UDDF and Subsurface XML, unit conversions, freedive detection, site GPS,
// re-import, merging into a dive that came from a FIT file, and the FIT dive
// without GPS. Made-up dives, sites and people only.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-dives-'));
const express = require('express');
const { db } = require('../src/db');
const { createSession } = require('../src/auth');
const store = require('../src/days-store');
const log = require('../src/parsers/dive-log');
const dives = require('../src/dive-import');
const { createImporter } = require('../src/activity-import');
const { probeTrack } = require('../src/parsers/track');
const { FIT_EPOCH } = require('./fit-builder');

const mk = (name) => db.prepare("INSERT INTO users (username, password_hash) VALUES (?, 'x')").run(name).lastInsertRowid;
const near = (a, b, eps = 0.05) => assert.ok(Math.abs(a - b) <= eps, `${a} ≉ ${b}`);
const K = (c) => (c + 273.15).toFixed(2);

/* ---- made-up logs ---- */

/** UDDF: a nitrox dive at a site with GPS and two buddies, and an apnea dive. SI units. */
function uddf() {
  const wps = [[0, 0, 22], [60, 6.5, 21], [300, 14.2, 19], [900, 21.3, 17.5], [1500, 12.0, 18], [1980, 4.9, 19], [2100, 0, 20]]
    .map(([s, d, c], i) => `<waypoint><depth>${d}</depth><divetime>${s}</divetime><temperature>${K(c)}</temperature>${i === 0 ? '<switchmix ref="ean32"/>' : ''}<tankpressure ref="t1">${20000000 - i * 2000000}</tankpressure></waypoint>`).join('\n');
  return `<?xml version="1.0" encoding="utf-8"?>
<uddf version="3.2.0" xmlns="http://www.streit.cc/uddf/3.2/">
  <generator><name>Made-up Logger</name></generator>
  <diver>
    <owner id="me"><personal><firstname>Test</firstname></personal>
      <equipment>
        <divecomputer id="dc1"><name>Fantasy DC</name><serialnumber>FAKE-0001</serialnumber></divecomputer>
        <suit id="suit1"><name>7 mm</name><suittype>wet-suit</suittype></suit>
      </equipment>
    </owner>
    <buddy id="b1"><personal><firstname>Erika</firstname><lastname>Muster</lastname></personal></buddy>
    <buddy id="b2"><personal><nickname>Maxi</nickname></personal></buddy>
  </diver>
  <divesite>
    <site id="s1"><name>Rocky &amp; Reef</name><geography><location>Made-up Bay</location><latitude>43.5123</latitude><longitude>16.4456</longitude></geography></site>
  </divesite>
  <gasdefinitions><mix id="ean32"><name>EAN32</name><o2>0.32</o2><n2>0.68</n2><he>0.0</he></mix></gasdefinitions>
  <profiledata>
    <repetitiongroup id="rg1">
      <dive id="d1">
        <informationbeforedive>
          <link ref="s1"/><link ref="b1"/><link ref="b2"/><link ref="dc1"/>
          <datetime>2025-08-10T09:05:00</datetime>
          <divenumber>42</divenumber>
        </informationbeforedive>
        <tankdata><link ref="ean32"/><tankvolume>0.012</tankvolume><tankpressurebegin>20000000</tankpressurebegin><tankpressureend>6000000</tankpressureend></tankdata>
        <samples>
${wps}
        </samples>
        <informationafterdive>
          <greatestdepth>21.3</greatestdepth><averagedepth>11.8</averagedepth><diveduration>2100</diveduration>
          <lowesttemperature>${K(17.5)}</lowesttemperature><visibility>15</visibility>
          <rating><ratingvalue>8</ratingvalue></rating>
          <notes><para>Two made-up octopuses.</para><para>Calm.</para></notes>
          <equipmentused><leadquantity>6</leadquantity><link ref="suit1"/></equipmentused>
        </informationafterdive>
      </dive>
      <dive id="d2">
        <informationbeforedive><link ref="s1"/><datetime>2025-08-11T15:30:00+02:00</datetime><divemode type="apnoe"/></informationbeforedive>
        <samples><waypoint><depth>0</depth><divetime>0</divetime></waypoint><waypoint><depth>18.2</depth><divetime>55</divetime></waypoint><waypoint><depth>0</depth><divetime>112</divetime></waypoint></samples>
        <informationafterdive><greatestdepth>18.2</greatestdepth><diveduration>112</diveduration></informationafterdive>
      </dive>
    </repetitiongroup>
  </profiledata>
</uddf>`;
}

/** Subsurface XML with imperial units, a dive site with GPS, a freedive. */
function ssrf() {
  return `<divelog program='subsurface' version='3'>
<settings><divecomputerid model='Made-up Puck' deviceid='0badc0de'/></settings>
<divesites>
<site uuid='1a2b3c4d' name='Fake Wreck' gps='-8.123456 115.654321'>
</site>
</divesites>
<dives>
<trip date='2025-09-01' time='08:00:00' location='Nowhere'>
<dive number='7' rating='4' visibility='3' divesiteid='1a2b3c4d' date='2025-09-02' time='10:15:00' duration='45:30 min'>
  <buddy>Kim Beispiel, Lou</buddy>
  <notes>Made-up wreck dive</notes>
  <suit>Drysuit Fantasy</suit>
  <cylinder size='80.0 cuft' workpressure='3000 psi' description='AL80' start='2900 psi' end='700 psi' o2='21.0%' />
  <weightsystem weight='13.2 lbs' description='belt' />
  <divecomputer model='Made-up Puck' deviceid='0badc0de' diveid='11223344'>
  <depth max='98.4 ft' mean='52.5 ft' />
  <temperature air='84.0 F' water='78.8 F' />
  <sample time='0:10 min' depth='3.3 ft' temp='82.4 F' />
  <sample time='5:00 min' depth='65.6 ft' />
  <sample time='20:00 min' depth='98.4 ft' temp='78.8 F' />
  <sample time='44:00 min' depth='9.8 ft' />
  <sample time='45:30 min' depth='0.0 ft' />
  </divecomputer>
</dive>
</trip>
<dive number='8' date='2025-09-03' time='07:00:00' duration='1:50 min'>
  <divecomputer model='Made-up Puck' deviceid='0badc0de' dctype='Freedive'>
  <depth max='15.0 m' />
  <sample time='0:00 min' depth='0.0 m' />
  <sample time='0:50 min' depth='15.0 m' />
  <sample time='1:50 min' depth='0.0 m' />
  </divecomputer>
</dive>
</dives>
</divelog>`;
}

/** A FIT dive computer file: depth (field 92) and temperature, no position at all. */
function diveFit({ start = Date.UTC(2025, 7, 10, 7, 4) / 1000, offsetMin = 120, depths = [0, 4.2, 9.8, 17.6, 21.35, 15.1, 6, 0], sport = 53, sub = 53 } = {}) {
  const chunks = [];
  const def = (local, global, fields) => {
    const b = Buffer.alloc(6 + fields.length * 3);
    b[0] = 0x40 | local; b.writeUInt16LE(global, 3); b[5] = fields.length;
    fields.forEach(([num, size, base], i) => { b[6 + i * 3] = num; b[7 + i * 3] = size; b[8 + i * 3] = base; });
    chunks.push(b);
  };
  def(0, 0, [[0, 1, 0x00], [1, 2, 0x84], [3, 4, 0x8c], [4, 4, 0x86]]);
  const fid = Buffer.alloc(12); fid[0] = 0; fid[1] = 4; fid.writeUInt16LE(1, 2); fid.writeUInt32LE(3900000001, 4); fid.writeUInt32LE(start - FIT_EPOCH, 8); chunks.push(fid);
  def(1, 20, [[253, 4, 0x86], [92, 4, 0x86], [13, 1, 0x01]]);
  depths.forEach((d, i) => {
    const b = Buffer.alloc(10); b[0] = 1;
    b.writeUInt32LE(start + i * 300 - FIT_EPOCH, 1); b.writeUInt32LE(Math.round(d * 1000), 5); b.writeInt8(d > 15 ? 17 : 21, 9);
    chunks.push(b);
  });
  const end = start + (depths.length - 1) * 300;
  def(2, 18, [[253, 4, 0x86], [2, 4, 0x86], [5, 1, 0x00], [6, 1, 0x00], [7, 4, 0x86]]);
  const s = Buffer.alloc(15); s[0] = 2; s.writeUInt32LE(end - FIT_EPOCH, 1); s.writeUInt32LE(start - FIT_EPOCH, 5); s[9] = sport; s[10] = sub; s.writeUInt32LE((end - start) * 1000, 11);
  chunks.push(s);
  def(3, 34, [[253, 4, 0x86], [5, 4, 0x86]]);
  const a = Buffer.alloc(9); a[0] = 3; a.writeUInt32LE(end - FIT_EPOCH, 1); a.writeUInt32LE(end - FIT_EPOCH + offsetMin * 60, 5); chunks.push(a);
  const data = Buffer.concat(chunks);
  const h = Buffer.alloc(14); h[0] = 14; h[1] = 0x20; h.writeUInt16LE(2100, 2); h.writeUInt32LE(data.length, 4); h.write('.FIT', 8, 'ascii');
  return Buffer.concat([h, data, Buffer.alloc(2)]);
}

/** As routes/files.js does it: the file with its probe (sport label, start). */
const fileOf = (buf, name, extra = {}) => ({ buf, filename: name, probe: probeTrack(name, buf), ...extra });
const tmpFile = (name, text) => { const f = path.join(process.env.DATA_DIR, name); fs.writeFileSync(f, text); return f; };
const divingActs = (user) => db.prepare("SELECT * FROM activities WHERE user_id = ? AND sport = 'diving' ORDER BY id").all(user);

/* ---- tests ---- */

test('unit conversions: UDDF SI units and Subsurface suffixes', () => {
  const u = log._units;
  near(u.kelvinToC(291.15), 18);
  near(u.kelvinToC(18), 18); // already °C: left as it is
  near(u.pascalToBar(20000000), 200);
  near(u.pascalToBar(200), 200);
  near(u.cubicToLitres(0.012), 12);
  near(u.cubicToLitres(12), 12);
  near(u.metres('98.4 ft'), 30, 0.01);
  near(u.metres('24,1 m'), 24.1);
  near(u.celsius('78.8 F'), 26);
  near(u.celsius('291.15 K'), 18);
  near(u.bar('3000 psi'), 206.8, 0.1);
  near(u.bar('200.0 bar'), 200);
  near(u.kilos('13.2 lbs'), 6, 0.02);
  near(u.litres('12.0 l'), 12);
  near(u.litres('80.0 cuft', 206.84), 11.1, 0.1); // an AL80 holds about 11 l of water
  assert.strictEqual(u.litres('80 cuft'), null); // no working pressure: unknown
  assert.strictEqual(u.seconds('45:30 min'), 2730);
  assert.strictEqual(u.seconds('1:05:00'), 3900);
  assert.strictEqual(u.seconds('2700 s'), 2700);
});

test('UDDF: fields, site GPS, buddies, gas, freedive', () => {
  const [a, b] = log.parseUddf(uddf());
  assert.strictEqual(a.start_local, '2025-08-10T09:05:00');
  assert.strictEqual(a.start_utc, null);
  assert.strictEqual(a.type, 'scuba');
  assert.strictEqual(a.dive_no, 42);
  assert.strictEqual(a.max_depth_m, 21.3);
  assert.strictEqual(a.avg_depth_m, 11.8);
  assert.strictEqual(a.duration_s, 2100);
  assert.strictEqual(a.min_temp_c, 17.5);
  assert.deepStrictEqual(a.site, { name: 'Rocky & Reef', lat: 43.5123, lon: 16.4456 });
  assert.deepStrictEqual(a.buddies, ['Erika Muster', 'Maxi']);
  assert.strictEqual(a.gas, 'nitrox');
  assert.strictEqual(a.o2_pct, 32);
  assert.strictEqual(a.tank_l, 12);
  assert.strictEqual(a.bar_start, 200);
  assert.strictEqual(a.bar_end, 60);
  assert.strictEqual(a.rating, 4); // 8 of 10
  assert.strictEqual(a.visibility_m, 15);
  assert.strictEqual(a.weight_kg, 6);
  assert.strictEqual(log.suitKind(a.suit), 'wet');
  assert.strictEqual(a.notes, 'Two made-up octopuses.\nCalm.');
  assert.strictEqual(a.device, 'FAKE-0001');
  assert.strictEqual(a.profile.length, 7);
  assert.deepStrictEqual(a.profile[3], [900, 21.3, 17.5]);
  // the apnea dive, with a zone in its time
  assert.strictEqual(b.type, 'freedive');
  assert.strictEqual(b.start_local, '2025-08-11T15:30:00');
  assert.strictEqual(b.start_utc, '2025-08-11T13:30:00.000Z');
  assert.strictEqual(b.max_depth_m, 18.2);
  assert.strictEqual(b.gas, null);
});

test('Subsurface XML: imperial units, site GPS, freedive mode', () => {
  const [a, b] = log.parseSubsurface(ssrf());
  assert.strictEqual(a.start_local, '2025-09-02T10:15:00');
  assert.strictEqual(a.duration_s, 2730);
  assert.strictEqual(a.dive_no, 7);
  near(a.max_depth_m, 30, 0.05);
  near(a.avg_depth_m, 16, 0.05);
  near(a.min_temp_c, 26);
  assert.deepStrictEqual(a.site, { name: 'Fake Wreck', lat: -8.123456, lon: 115.654321 });
  assert.deepStrictEqual(a.buddies, ['Kim Beispiel', 'Lou']);
  assert.strictEqual(a.gas, 'air');
  assert.strictEqual(a.o2_pct, null);
  near(a.tank_l, 11.1, 0.1);
  assert.strictEqual(a.bar_start, 200);
  assert.strictEqual(a.bar_end, 48);
  assert.strictEqual(a.weight_kg, 6);
  assert.strictEqual(a.rating, 4);
  assert.strictEqual(a.visibility_m, null); // Subsurface: stars, not metres
  assert.strictEqual(log.suitKind(a.suit), 'dry');
  assert.strictEqual(a.profile.length, 5);
  assert.deepStrictEqual(a.profile[1], [300, 20, 28]); // temperature carried forward
  assert.strictEqual(b.type, 'freedive');
  assert.strictEqual(b.max_depth_m, 15);
  assert.strictEqual(b.duration_s, 110);
});

test('long profiles are cut to 500 points and keep the deepest one', () => {
  const samples = Array.from({ length: 7200 }, (_, i) => [i, 10 + Math.sin(i / 300) * 5 + (i === 4321 ? 9 : 0), 15]);
  const p = log.downsample(samples);
  assert.ok(p.length <= 500, String(p.length));
  assert.strictEqual(Math.max(...p.map((x) => x[1])), Math.round((10 + Math.sin(4321 / 300) * 5 + 9) * 10) / 10);
  assert.deepStrictEqual([p[0][0], p[p.length - 1][0]], [0, 7199]);
});

test('import: one activity per dive on its day, profile stored; re-import adds nothing', async () => {
  const user = mk('diver1');
  // a day that exists already: the first dive joins it
  const hike = store.saveActivity(user, { date: '2025-08-10', activity: { sport: 'hiking', type: 'walk' } });
  const src = await dives.readDiveFile(tmpFile('log.uddf', uddf()));
  const pre = dives.preview(user, src);
  assert.deepStrictEqual(pre.counts, { dives: 2, new: 2, merge: 0, already: 0 });
  assert.strictEqual(pre.dives[0].site, 'Rocky & Reef');
  const done = await dives.importDives(user, src);
  assert.strictEqual(done.created, 2);
  assert.strictEqual(done.daysCreated, 1);
  assert.strictEqual(done.profiles, 2);
  const [a, b] = divingActs(user);
  assert.strictEqual(a.day_id, hike.dayId);
  assert.strictEqual(`${a.sport}:${a.type}`, 'diving:scuba');
  assert.strictEqual(a.time_from, '09:05');
  assert.strictEqual(a.time_to, '09:40');
  assert.strictEqual(a.duration_s, 2100);
  assert.strictEqual(a.location, 'Rocky & Reef');
  assert.deepStrictEqual([a.lat, a.lon], [43.5123, 16.4456]);
  assert.strictEqual(a.squad, 'Erika Muster, Maxi');
  assert.strictEqual(a.rating, 4);
  assert.match(a.external_id, /^dive:[0-9a-f]{20}$/);
  assert.deepStrictEqual(JSON.parse(a.details), {
    site: 'Rocky & Reef', dive_no: 42, max_depth_m: 21.3, avg_depth_m: 11.8, water_temp_c: 17.5, visibility_m: 15,
    gas: 'nitrox', o2_pct: 32, tank_l: 12, bar_start: 200, bar_end: 60, weight_kg: 6, suit: 'wet',
  });
  assert.strictEqual(`${b.sport}:${b.type}`, 'diving:freedive');
  assert.deepStrictEqual(JSON.parse(b.details), { site: 'Rocky & Reef', max_depth_m: 18.2, breath_hold_s: 112 });
  assert.strictEqual(db.prepare('SELECT source FROM days WHERE id = ?').get(b.day_id).source, 'divelog');
  const profiles = dives.profilesFor(user, [a.id, b.id, hike.activityId]);
  assert.deepStrictEqual(Object.keys(profiles).map(Number), [a.id, b.id]);
  assert.deepStrictEqual(profiles[a.id].points[0], [0, 0, 22]);
  // GET /api/days stays light: no profile in the day answer
  assert.strictEqual(store.listDays(user).flatMap((d) => d.activities).some((x) => 'profile' in x || 'points' in x), false);
  // again: nothing new, nothing changed
  const again = await dives.readDiveFile(tmpFile('log2.uddf', uddf()));
  assert.deepStrictEqual(dives.preview(user, again).counts, { dives: 2, new: 0, merge: 0, already: 2 });
  const done2 = await dives.importDives(user, again);
  assert.deepStrictEqual([done2.created, done2.merged, done2.already], [0, 0, 2]);
  assert.strictEqual(divingActs(user).length, 2);
  // deleting the activity drops its profile
  db.prepare('DELETE FROM activities WHERE id = ?').run(b.id);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM dive_profiles WHERE activity_id = ?').get(b.id).n, 0);
});

test('a FIT dive without GPS fills depth, water temperature, times and the profile', () => {
  const user = mk('diver2');
  const imp = createImporter(user);
  assert.strictEqual(imp.add(fileOf(diveFit(), 'dive.fit')), 'imported');
  assert.strictEqual(imp.report.noGps, 1);
  const [a] = divingActs(user);
  assert.strictEqual(`${a.sport}:${a.type}`, 'diving:scuba');
  assert.deepStrictEqual(JSON.parse(a.details), { max_depth_m: 21.4, avg_depth_m: 10.6, water_temp_c: 17 });
  assert.deepStrictEqual([a.time_from, a.time_to], ['09:04', '09:39']); // the FIT's own UTC offset (+2 h)
  assert.strictEqual(a.external_id, `fit:3900000001:${Date.UTC(2025, 7, 10, 7, 4) / 1000 - FIT_EPOCH}`);
  const p = dives.profilesFor(user, [a.id])[a.id];
  assert.strictEqual(p.points.length, 8);
  assert.deepStrictEqual(p.points[4], [1200, 21.4, 17]);
  assert.strictEqual(p.start_local, '2025-08-10T09:04:00');
  // other indoor sessions are untouched: no profile, still skipped when asked
  const run = diveFit({ start: Date.UTC(2025, 7, 12, 6, 0) / 1000, sport: 1, sub: 0 }); // running, a watch without GPS
  assert.strictEqual(imp.add(fileOf(run, 'run.fit', { skipIndoor: true })), 'imported');
  const strength = diveFit({ start: Date.UTC(2025, 7, 13, 6, 0) / 1000, sport: 10, sub: 20 }); // training / strength
  assert.strictEqual(imp.add(fileOf(strength, 'gym.fit', { skipIndoor: true })), 'skipped');
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM dive_profiles').get().n >= 1, true);
  const runAct = db.prepare("SELECT id FROM activities WHERE user_id = ? AND sport = 'running'").get(user);
  assert.deepStrictEqual(dives.profilesFor(user, [runAct.id]), {});
});

test('a logged dive merges into the same dive from a FIT file: only empty fields are filled', async () => {
  const user = mk('diver3');
  const imp = createImporter(user);
  // the watch's recording of the dive of the UDDF (09:04 local vs 09:05 in the log), no profile
  assert.strictEqual(imp.add(fileOf(diveFit(), 'dive.fit')), 'imported');
  const [fitAct] = divingActs(user);
  db.prepare('DELETE FROM dive_profiles WHERE activity_id = ?').run(fitAct.id);
  db.prepare("UPDATE activities SET notes = 'my own note' WHERE id = ?").run(fitAct.id);
  const src = await dives.readDiveFile(tmpFile('merge.uddf', uddf()));
  const pre = dives.preview(user, src);
  assert.deepStrictEqual(pre.counts, { dives: 2, new: 1, merge: 1, already: 0 });
  assert.ok(pre.dives[0].fills.includes('location') && pre.dives[0].fills.includes('profile'));
  const done = await dives.importDives(user, src);
  assert.deepStrictEqual([done.created, done.merged], [1, 1]);
  const acts = divingActs(user);
  assert.strictEqual(acts.length, 2);
  const a = acts.find((x) => x.id === fitAct.id);
  const details = JSON.parse(a.details);
  assert.strictEqual(details.max_depth_m, 21.4); // the FIT's own value stays
  assert.strictEqual(details.water_temp_c, 17);
  assert.strictEqual(details.dive_no, 42); // empty ones are filled
  assert.strictEqual(details.gas, 'nitrox');
  assert.strictEqual(a.location, 'Rocky & Reef');
  assert.strictEqual(a.squad, 'Erika Muster, Maxi');
  assert.strictEqual(a.notes, 'my own note'); // never overwritten
  assert.strictEqual(a.time_from, '09:04');
  assert.ok(a.external_id.startsWith('fit:'));
  assert.strictEqual(dives.profilesFor(user, [a.id])[a.id].points.length, 7); // the log's profile, the FIT's was gone
  assert.strictEqual(createImporter(user).add(fileOf(diveFit(), 'dive.fit')), 'already');
  // merging two activities keeps a profile
  const s = store.saveActivity(user, { date: '2025-08-10', activity: { sport: 'diving', type: 'scuba' } });
  store.mergeActivities(user, s.activityId, a.id);
  assert.ok(dives.profilesFor(user, [s.activityId])[s.activityId]);
});

test('the other way round: a FIT dive (Garmin sync) of a dive logged before fills it instead of adding one', async () => {
  const user = mk('diver5');
  await dives.importDives(user, await dives.readDiveFile(tmpFile('first.uddf', uddf())));
  const before = divingActs(user);
  const imp = createImporter(user);
  assert.strictEqual(imp.add(fileOf(diveFit(), 'dive.fit', { externalId: 'garmin:123' })), 'duplicate');
  assert.strictEqual(imp.report.duplicates, 1);
  const after = divingActs(user);
  assert.strictEqual(after.length, before.length);
  assert.strictEqual(JSON.parse(after[0].details).max_depth_m, 21.3); // the log's value stays
  assert.strictEqual(after[0].external_id, before[0].external_id);
  assert.strictEqual(dives.profilesFor(user, [after[0].id])[after[0].id].points.length, 7); // the log's profile stays
});

test('Subsurface through the HTTP route (preview, import) and the profile GET; ZIPs too', async () => {
  const user = mk('diver4');
  const other = mk('nosy');
  const S = createSession(user);
  const app = express();
  app.use('/api/dives', require('../src/routes/dives'));
  app.use((err, r, res, next) => res.status(err.httpStatus || 500).json({ error: err.message })); // eslint-disable-line no-unused-vars
  const server = await new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const post = (mode, body) => fetch(`${base}/api/dives/import?mode=${mode}&name=log.ssrf`, { method: 'POST', headers: { Authorization: `Bearer ${S}` }, body }).then(async (r) => ({ status: r.status, body: await r.json() }));
    const pre = await post('preview', ssrf());
    assert.strictEqual(pre.status, 200);
    assert.deepStrictEqual(pre.body.counts, { dives: 2, new: 2, merge: 0, already: 0 });
    assert.strictEqual(pre.body.dives[0].site, 'Fake Wreck');
    const bad = await post('preview', 'hello');
    assert.deepStrictEqual([bad.status, bad.body.code], [400, 'bad_file']);
    const done = await post('import', ssrf());
    assert.strictEqual(done.body.created, 2);
    const [a, b] = divingActs(user);
    assert.deepStrictEqual(JSON.parse(a.details), { site: 'Fake Wreck', dive_no: 7, max_depth_m: 30, avg_depth_m: 16, water_temp_c: 26, gas: 'air', tank_l: 11.1, bar_start: 200, bar_end: 48, weight_kg: 6, suit: 'dry' });
    assert.deepStrictEqual([a.lat, a.lon, a.squad], [-8.123456, 115.654321, 'Kim Beispiel, Lou']);
    assert.strictEqual(`${b.type}`, 'freedive');
    const prof = await fetch(`${base}/api/dives/profiles?ids=${a.id},${b.id}`, { headers: { Authorization: `Bearer ${S}` } }).then((r) => r.json());
    assert.deepStrictEqual(Object.keys(prof).map(Number), [a.id, b.id]);
    // somebody else's activities: nothing
    const nosy = await fetch(`${base}/api/dives/profiles?ids=${a.id}`, { headers: { Authorization: `Bearer ${createSession(other)}` } }).then((r) => r.json());
    assert.deepStrictEqual(nosy, {});
    // a ZIP holding the UDDF: read entry by entry
    const { buildZip } = zipHelper();
    const zipPre = await post('preview', buildZip([['export/log.uddf', uddf()], ['readme.txt', 'x']]));
    assert.deepStrictEqual(zipPre.body.counts, { dives: 2, new: 2, merge: 0, already: 0 });
  } finally {
    server.close();
  }
});

/** A tiny stored (uncompressed) ZIP writer for the test. */
function zipHelper() {
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc32 = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  function buildZip(entries) {
    const locals = []; const centrals = []; let offset = 0;
    for (const [name, text] of entries) {
      const data = Buffer.from(text); const nameBuf = Buffer.from(name); const crc = crc32(data);
      const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nameBuf.length, 26);
      locals.push(lh, nameBuf, data);
      const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nameBuf.length, 28); ch.writeUInt32LE(offset, 42);
      centrals.push(ch, nameBuf);
      offset += 30 + nameBuf.length + data.length;
    }
    const dir = Buffer.concat(centrals);
    const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, dir, end]);
  }
  return { buildZip };
}
