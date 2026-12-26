// Bulk import of Garmin/Suunto exports through the real routes (own temp DATA_DIR).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-files-'));
const express = require('express');
const { db } = require('../src/db');
const { createSession } = require('../src/auth');
const { makeZip } = require('../src/xlsx-template');
const { readZip, openZipFile } = require('../src/parsers/xlsx');
const { probeTrack, processTrack } = require('../src/parsers/track');
const { readGarminSummaries } = require('../src/parsers/export-scan');
const store = require('../src/days-store');
const { buildFit, line, gpx } = require('./fit-builder');

/** A stored (uncompressed) ZIP64 archive: every size and offset in the extra field. */
function zip64(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name);
    const data = Buffer.from(f.data);
    const extra = Buffer.alloc(4 + 24);
    extra.writeUInt16LE(1, 0); extra.writeUInt16LE(24, 2);
    extra.writeBigUInt64LE(BigInt(data.length), 4); extra.writeBigUInt64LE(BigInt(data.length), 12); extra.writeBigUInt64LE(BigInt(offset), 20);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(45, 4);
    local.writeUInt32LE(0xffffffff, 18); local.writeUInt32LE(0xffffffff, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(45, 4); c.writeUInt16LE(45, 6);
    c.writeUInt32LE(0xffffffff, 20); c.writeUInt32LE(0xffffffff, 24);
    c.writeUInt16LE(name.length, 28); c.writeUInt16LE(extra.length, 30);
    c.writeUInt32LE(0xffffffff, 42);
    centrals.push(c, name, extra);
    offset += 30 + name.length + data.length;
  }
  const dir = Buffer.concat(centrals);
  const rec = Buffer.alloc(56);
  rec.writeUInt32LE(0x06064b50, 0); rec.writeBigUInt64LE(44n, 4); rec.writeUInt16LE(45, 12); rec.writeUInt16LE(45, 14);
  rec.writeBigUInt64LE(BigInt(files.length), 24); rec.writeBigUInt64LE(BigInt(files.length), 32);
  rec.writeBigUInt64LE(BigInt(dir.length), 40); rec.writeBigUInt64LE(BigInt(offset), 48);
  const loc = Buffer.alloc(20);
  loc.writeUInt32LE(0x07064b50, 0); loc.writeBigUInt64LE(BigInt(offset + dir.length), 8); loc.writeUInt32LE(1, 16);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0xffff, 8); eocd.writeUInt16LE(0xffff, 10);
  eocd.writeUInt32LE(0xffffffff, 12); eocd.writeUInt32LE(0xffffffff, 16);
  return Buffer.concat([...locals, dir, rec, loc, eocd]);
}

// Activities. All in January 2026, Innsbruck (UTC+1).
const tourPts = line('2026-01-10T07:30:00Z', 120); // ski tour, Garmin
const tourFit = buildFit(tourPts, { sport: 13, subSport: 37, manufacturer: 1, serial: 111, offsetMin: 60 });
const strengthFit = buildFit([], { sport: 10, subSport: 20, manufacturer: 1, serial: 111, start: Date.parse('2026-01-12T17:00:00Z') / 1000, elapsed: 2700, offsetMin: 60 });
// late evening in UTC, already the next day locally: the file's own offset decides
const bikePts = line('2026-01-15T23:20:00Z', 60, { lat: 47.26, ele: 600, climb: 1 });
const bikeFit = buildFit(bikePts, { sport: 2, subSport: 8, manufacturer: 23, serial: 222, offsetMin: 60 });
const hikePts = line('2026-01-20T09:00:00Z', 50, { lat: 47.3 });

const garminInner = makeZip([
  { name: 'user@example.com_9001.fit', data: tourFit },
  { name: 'user@example.com_9002.fit', data: strengthFit },
]);
const summaries = JSON.stringify([{ summarizedActivitiesExport: [
  { activityId: 9001, name: 'Skitour Rosskogel', activityType: 'backcountry_skiing', beginTimestamp: Date.parse('2026-01-10T07:30:00Z'), startTimeGmt: Date.parse('2026-01-10T07:30:00Z'), startTimeLocal: Date.parse('2026-01-10T08:30:00Z') },
  { activityId: 9002.0, name: 'Kraft', activityType: 'strength_training', startTimeGmt: Date.parse('2026-01-12T17:00:00Z'), startTimeLocal: Date.parse('2026-01-12T18:00:00Z') },
] }]);
const garminExport = makeZip([
  { name: 'DI_CONNECT/DI-Connect-Uploaded-Files/UploadedFiles_0-_Part1.zip', data: garminInner },
  { name: 'DI_CONNECT/DI-Connect-Fitness/user@example.com_0_summarizedActivities.json', data: summaries },
  { name: 'DI_CONNECT/DI-Connect-Wellness/sleep.json', data: '{}' },
]);
// Suunto: FIT and GPX of the same workout, plus JSON
const suuntoExport = makeZip([
  { name: 'workouts/20260115_bike.fit', data: bikeFit },
  { name: 'workouts/20260115_bike.gpx', data: gpx(bikePts) },
  { name: 'workouts/20260115_bike.json', data: '{"x":1}' },
]);

let base; let token; let server; let userId;
test.before(async () => {
  userId = db.prepare("INSERT INTO users (username, password_hash) VALUES ('f', 'x')").run().lastInsertRowid;
  token = createSession(userId);
  const app = express();
  app.use(express.json());
  app.use('/api/import/files', require('../src/routes/files'));
  app.use((err, req, res, next) => res.status(err instanceof store.InputError ? 400 : 500).json({ error: err.message }));
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

const req = (p, body, json = true) => fetch(base + p, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': json ? 'application/json' : 'application/octet-stream' },
  body: json ? JSON.stringify(body) : body,
}).then(async (r) => ({ status: r.status, body: await r.json() }));

async function uploadAll(files) {
  let tk;
  for (const [name, data] of files) {
    const r = await req(`/api/import/files/upload?name=${encodeURIComponent(name)}${tk ? `&token=${tk}` : ''}`, data, false);
    assert.strictEqual(r.status, 200, JSON.stringify(r.body));
    tk = r.body.token;
  }
  return tk;
}

test('FIT file id and UTC offset', () => {
  const p = probeTrack('a.fit', tourFit);
  assert.strictEqual(p.fitKey, `fit:111:${Date.parse('2026-01-10T07:30:00Z') / 1000 - 631065600}`);
  assert.strictEqual(p.utcOffsetMin, 60);
  assert.strictEqual(p.manufacturer, 1);
  assert.strictEqual(p.label, 'alpine_skiing / backcountry');
  assert.strictEqual(p.gps, true);
  const s = probeTrack('s.fit', strengthFit);
  assert.strictEqual(s.gps, false);
  assert.strictEqual(s.elapsed_s, 2700);
  const t = processTrack('a.fit', tourFit).summary;
  assert.strictEqual(t.fit_key, p.fitKey);
  assert.strictEqual(t.utc_offset_min, 60);
});

test('ZIP64 archives and streamed extraction', async () => {
  const z = readZip(zip64([{ name: 'a/b.txt', data: 'hello' }, { name: 'c.fit', data: tourFit }]));
  assert.deepStrictEqual(z.names(), ['a/b.txt', 'c.fit']);
  assert.strictEqual(z.read('a/b.txt'), 'hello');
  assert.ok(z.readBuffer('c.fit').equals(tourFit));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-zip-'));
  fs.writeFileSync(path.join(dir, 'outer.zip'), garminExport);
  const outer = openZipFile(path.join(dir, 'outer.zip'));
  await outer.extractTo('DI_CONNECT/DI-Connect-Uploaded-Files/UploadedFiles_0-_Part1.zip', path.join(dir, 'inner.zip'));
  outer.close();
  assert.ok(fs.readFileSync(path.join(dir, 'inner.zip')).equals(garminInner));
  fs.rmSync(dir, { recursive: true });
});

test('Garmin summaries', () => {
  const s = readGarminSummaries(summaries);
  assert.strictEqual(s.length, 2);
  assert.deepStrictEqual(s[1], { id: '9002', name: 'Kraft', description: null, type: 'strength_training', gmt: Date.parse('2026-01-12T17:00:00Z'), local: Date.parse('2026-01-12T18:00:00Z') });
  assert.deepStrictEqual(readGarminSummaries('not json'), []);
});

test('Garmin and Suunto exports: preview, import, import again', async () => {
  const tk = await uploadAll([['garmin.zip', garminExport], ['suunto.zip', suuntoExport], ['hike.gpx', gpx(hikePts)], ['notes.txt', 'x']]);
  const pv = await req(`/api/import/files/${tk}/scan`, {});
  assert.strictEqual(pv.status, 200, JSON.stringify(pv.body));
  assert.strictEqual(pv.body.total, 4); // tour, strength, bike (FIT), hike
  assert.strictEqual(pv.body.twins, 1); // the Suunto GPX next to its FIT
  assert.strictEqual(pv.body.named, 2);
  assert.strictEqual(pv.body.withGps, 3);
  const labels = Object.fromEntries(pv.body.groups.map((g) => [g.label, g]));
  assert.deepStrictEqual(labels['alpine_skiing / backcountry'].mapped, { sport: 'ski', type: 'tour' });
  assert.strictEqual(labels['training / strength_training'].indoor, true);
  assert.ok(labels['']); // the GPX without a sport

  const bad = await req(`/api/import/files/${tk}/import`, { map: { x: 'nope:nope' } });
  assert.strictEqual(bad.status, 400);
  const r = await req(`/api/import/files/${tk}/import`, { map: { 'training / strength_training': '', '': 'hiking:hike' }, tz: -60 });
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.strictEqual(r.body.imported, 3);
  assert.strictEqual(r.body.skipped, 1);
  assert.strictEqual(r.body.tracks, 3);
  assert.strictEqual(r.body.twins, 1);

  const acts = db.prepare('SELECT a.*, d.date, d.source, d.notes FROM activities a JOIN days d ON d.id = a.day_id WHERE a.user_id = ? ORDER BY d.date').all(userId);
  assert.deepStrictEqual(acts.map((a) => [a.date, a.sport, a.type, a.source]), [
    ['2026-01-10', 'ski', 'tour', 'garmin'],
    ['2026-01-16', 'bike', 'mtb', 'suunto'], // 23:20 UTC = 00:20 local
    ['2026-01-20', 'hiking', 'hike', 'track'],
  ]);
  assert.strictEqual(acts[0].external_id, 'garmin:9001');
  assert.strictEqual(acts[0].notes, 'Skitour Rosskogel');
  assert.match(acts[1].external_id, /^fit:222:/);
  assert.match(acts[2].external_id, /^file:[0-9a-f]{20}$/);
  assert.ok(acts[0].vertical_m > 400);
  // the session folder is gone; its token is single use
  assert.strictEqual((await req(`/api/import/files/${tk}/import`, {})).status, 404);

  // the same files again: everything is known
  const tk2 = await uploadAll([['garmin.zip', garminExport], ['suunto.zip', suuntoExport], ['hike.gpx', gpx(hikePts)]]);
  const pv2 = await req(`/api/import/files/${tk2}/scan`, {});
  assert.strictEqual(pv2.body.imported, 3);
  const r2 = await req(`/api/import/files/${tk2}/import`, { map: { 'training / strength_training': '' } });
  assert.strictEqual(r2.body.imported, 0);
  assert.strictEqual(r2.body.alreadyImported, 3);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM activities WHERE user_id = ?').get(userId).n, 3);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM tracks WHERE user_id = ?').get(userId).n, 3);
});

test('a recording already imported from elsewhere is a duplicate; indoor sessions without GPS are kept', async () => {
  // the tour's FIT, but sent to Strava and re-encoded (no file id): same start
  const tk = await uploadAll([['tour.gpx', gpx(tourPts)], ['kraft.fit', strengthFit]]);
  const pv = await req(`/api/import/files/${tk}/scan`, {});
  assert.strictEqual(pv.body.total, 2);
  const r = await req(`/api/import/files/${tk}/import`, { map: {}, tz: -60 });
  assert.strictEqual(r.body.duplicates, 1);
  assert.strictEqual(r.body.imported, 1);
  assert.strictEqual(r.body.noGps, 1);
  const k = db.prepare("SELECT a.*, d.date FROM activities a JOIN days d ON d.id = a.day_id WHERE a.user_id = ? AND a.sport = 'fitness'").get(userId);
  assert.strictEqual(k.type, 'strength');
  assert.strictEqual(k.date, '2026-01-12');
  assert.strictEqual(k.duration_s, 2700);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM tracks WHERE user_id = ? AND activity_id IS NULL').get(userId).n, 0);
});

test('uploads: unknown or expired sessions', async () => {
  assert.strictEqual((await req('/api/import/files/upload?token=abc', Buffer.from('x'), false)).status, 404);
  assert.strictEqual((await req(`/api/import/files/upload?token=${'0'.repeat(24)}`, Buffer.from('x'), false)).status, 404);
  assert.strictEqual((await req(`/api/import/files/${'0'.repeat(24)}/scan`, {})).status, 404);
  const empty = await req('/api/import/files/upload?name=x.fit', Buffer.alloc(0), false);
  assert.strictEqual(empty.status, 400);
});
