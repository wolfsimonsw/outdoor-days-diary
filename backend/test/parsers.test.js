// Run with: npm test (node --test). Synthetic FIT/GPX files are built here,
// so the parsers are checked without real watch exports in the repo.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { processTrack, legs } = require('../src/parsers/track');
const { parseWhereWhen, parseResortWhere, avyText } = require('../src/parsers/excel-import');

const FIT_EPOCH = 631065600;
const SEMI = 2 ** 31 / 180;

/** A small FIT writer: one definition per message type, little endian. */
function buildFit({ points, session }) {
  const chunks = [];
  const def = (local, global, fields) => {
    const b = Buffer.alloc(6 + fields.length * 3);
    b[0] = 0x40 | local; b[1] = 0; b[2] = 0; b.writeUInt16LE(global, 3); b[5] = fields.length;
    fields.forEach(([num, size, base], i) => { b[6 + i * 3] = num; b[7 + i * 3] = size; b[8 + i * 3] = base; });
    chunks.push(b);
  };
  // record: timestamp, lat, lon, enhanced altitude, heart rate
  def(0, 20, [[253, 4, 0x86], [0, 4, 0x85], [1, 4, 0x85], [78, 4, 0x86], [3, 1, 0x02]]);
  points.forEach((p, i) => {
    const b = Buffer.alloc(18);
    b[0] = 0;
    b.writeUInt32LE(p.t - FIT_EPOCH, 1);
    b.writeInt32LE(Math.round(p.lat * SEMI), 5);
    b.writeInt32LE(Math.round(p.lon * SEMI), 9);
    b.writeUInt32LE(Math.round((p.ele + 500) * 5), 13);
    b[17] = p.hr;
    chunks.push(b);
  });
  if (session) {
    def(2, 18, [[253, 4, 0x86], [2, 4, 0x86], [5, 1, 0x00], [6, 1, 0x00], [7, 4, 0x86], [9, 4, 0x86], [22, 2, 0x84], [23, 2, 0x84]]);
    const b = Buffer.alloc(1 + 4 + 4 + 1 + 1 + 4 + 4 + 2 + 2);
    let o = 0;
    b[o++] = 2;
    b.writeUInt32LE(points[points.length - 1].t - FIT_EPOCH, o); o += 4;
    b.writeUInt32LE(points[0].t - FIT_EPOCH, o); o += 4;
    b[o++] = session.sport; b[o++] = session.subSport;
    b.writeUInt32LE(session.elapsed * 1000, o); o += 4;
    b.writeUInt32LE(session.distance * 100, o); o += 4;
    b.writeUInt16LE(session.ascent, o); o += 2;
    b.writeUInt16LE(session.descent, o);
    chunks.push(b);
  }
  const data = Buffer.concat(chunks);
  const header = Buffer.alloc(14);
  header[0] = 14; header[1] = 0x20; header.writeUInt16LE(2100, 2); header.writeUInt32LE(data.length, 4);
  header.write('.FIT', 8, 'ascii');
  return Buffer.concat([header, data, Buffer.alloc(2)]);
}

/** Up 900 m in 90 min, down in 20 min. Start near Axamer Lizum. */
function tourPoints() {
  const pts = [];
  const start = Date.UTC(2026, 0, 10, 8, 0, 0) / 1000;
  for (let i = 0; i <= 540; i++) pts.push({ t: start + i * 10, lat: 47.19 + i * 0.00004, lon: 11.30 + i * 0.00002, ele: 1600 + i * (900 / 540) + Math.sin(i) * 1.5, hr: 140 });
  for (let i = 1; i <= 240; i++) pts.push({ t: start + 5400 + i * 5, lat: 47.2116 - i * 0.00009, lon: 11.3108 - i * 0.000045, ele: 2500 - i * (900 / 240), hr: 120 });
  return pts;
}

test('FIT: parses records and session, suggests a tour', () => {
  const pts = tourPoints();
  const buf = buildFit({ points: pts, session: { sport: 13, subSport: 37, elapsed: 6600, distance: 7000, ascent: 905, descent: 899 } });
  const { summary, points, preview, bbox } = processTrack('tour.fit', buf);
  assert.strictEqual(summary.format, 'fit');
  assert.strictEqual(summary.ascent_m, 905);
  assert.strictEqual(summary.descent_m, 899);
  assert.strictEqual(summary.distance_m, 7000);
  assert.strictEqual(summary.duration_s, 6600);
  assert.strictEqual(summary.suggested_type, 'tour');
  assert.match(summary.sport, /alpine_skiing \/ backcountry/);
  assert.strictEqual(summary.start_time, new Date(pts[0].t * 1000).toISOString());
  assert.ok(Math.abs(summary.max_ele - 2500) <= 2, `max_ele ${summary.max_ele}`);
  assert.ok(Math.abs(points[0][0] - 47.19) < 1e-5);
  assert.strictEqual(summary.climbs, 1);
  assert.strictEqual(summary.runs, 1);
  assert.ok(preview.length <= 170 && preview.length > 10);
  assert.ok(bbox[0] < bbox[2] && bbox[1] < bbox[3]);
  assert.ok(summary.max_speed > 2 && summary.max_speed < 20, `max_speed ${summary.max_speed}`);
});

test('FIT: compressed timestamp headers', () => {
  // Hand-made: definition without timestamp for local type 1, then compressed headers.
  const pts = tourPoints().slice(0, 40);
  const base = buildFit({ points: pts.slice(0, 1) });
  const header = base.subarray(0, 14);
  const body = [base.subarray(14, base.length - 2)];
  const d = Buffer.alloc(6 + 2 * 3);
  d[0] = 0x41; d[2] = 0; d.writeUInt16LE(20, 3); d[5] = 2;
  d[6] = 0; d[7] = 4; d[8] = 0x85; d[9] = 1; d[10] = 4; d[11] = 0x85;
  body.push(d);
  const t0 = pts[0].t - FIT_EPOCH;
  for (let i = 1; i < pts.length; i++) {
    const ts = t0 + i * 3; // 3 s steps, offsets wrap past 31
    const b = Buffer.alloc(9);
    b[0] = 0x80 | (1 << 5) | (ts & 0x1f);
    b.writeInt32LE(Math.round(pts[i].lat * SEMI), 1);
    b.writeInt32LE(Math.round(pts[i].lon * SEMI), 5);
    body.push(b);
  }
  const data = Buffer.concat(body);
  const h = Buffer.from(header); h.writeUInt32LE(data.length, 4);
  const { summary, points } = processTrack('x.fit', Buffer.concat([h, data, Buffer.alloc(2)]));
  assert.strictEqual(summary.duration_s, (pts.length - 1) * 3);
  assert.strictEqual(points[points.length - 1][3], (pts.length - 1) * 3);
});

test('GPX: track with heart rate, suggests a tour', () => {
  const pts = tourPoints();
  const xml = `<?xml version="1.0"?>
<gpx version="1.1" creator="test" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
<trk><name>Birgitzköpfl &amp; mehr</name><type>backcountry_skiing</type><trkseg>
${pts.map((p) => `<trkpt lat="${p.lat}" lon="${p.lon}"><ele>${p.ele.toFixed(1)}</ele><time>${new Date(p.t * 1000).toISOString()}</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${p.hr}</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>`).join('\n')}
</trkseg></trk></gpx>`;
  const { summary } = processTrack('tour.gpx', Buffer.from(xml));
  assert.strictEqual(summary.format, 'gpx');
  assert.strictEqual(summary.name, 'Birgitzköpfl & mehr');
  assert.strictEqual(summary.suggested_type, 'tour');
  assert.ok(Math.abs(summary.ascent_m - 900) < 25, `ascent ${summary.ascent_m}`);
  assert.ok(Math.abs(summary.descent_m - 900) < 25, `descent ${summary.descent_m}`);
  assert.strictEqual(summary.avg_hr, Math.round((541 * 140 + 240 * 120) / 781));
  assert.ok(summary.distance_m > 3000);
});

test('GPX: resort day with lifts is a resort day', () => {
  const pts = [];
  let t = Date.UTC(2026, 1, 1, 9) / 1000;
  let lat = 47.2;
  for (let run = 0; run < 6; run++) {
    for (let i = 0; i <= 40; i++) pts.push({ t: (t += 15), lat: (lat += 0.0001), lon: 11.0, ele: 1800 + i * 15 }); // lift
    for (let i = 0; i <= 40; i++) pts.push({ t: (t += 4), lat: (lat -= 0.0001), lon: 11.001, ele: 2400 - i * 15 }); // run
  }
  const xml = `<gpx version="1.1"><trk><trkseg>${pts.map((p) => `<trkpt lat="${p.lat}" lon="${p.lon}"><ele>${p.ele}</ele><time>${new Date(p.t * 1000).toISOString()}</time></trkpt>`).join('')}</trkseg></trk></gpx>`;
  const { summary } = processTrack('resort.gpx', Buffer.from(xml));
  assert.strictEqual(summary.runs, 6);
  assert.strictEqual(summary.suggested_type, 'resort');
});

test('rejects files that are not tracks', () => {
  assert.throws(() => processTrack('a.txt', Buffer.from('hello world, nothing here')), /Dateiformat/);
  assert.throws(() => processTrack('a.gpx', Buffer.from('<gpx></gpx>')), /keine GPS-Punkte/);
});

test('legs counts climbs and descents', () => {
  assert.deepStrictEqual(legs([1000, 1500, 1000, 1500, 1000]), { ups: 2, downs: 2 });
  assert.deepStrictEqual(legs([1000, 1010, 1005, 1012]), { ups: 0, downs: 0 });
});

test('Excel text cells', () => {
  // invented examples in the formats the old log used
  assert.deepStrictEqual(parseWhereWhen('Kühtai  28.11', 2024), { location: 'Kühtai', date: { y: 2024, m: 11, d: 28 }, notes: [] });
  assert.deepStrictEqual(parseWhereWhen('4.2.  Lizum', 2024).date, { y: 2025, m: 2, d: 4 });
  assert.strictEqual(parseWhereWhen('19.12. / Glungezer', 2024).location, 'Glungezer');
  const la = parseWhereWhen('Rosskogel 9.3. \n(lift assisted)', 2024);
  assert.strictEqual(la.location, 'Rosskogel');
  assert.deepStrictEqual(la.notes, ['Lift-unterstützt']);
  assert.strictEqual(parseWhereWhen('Kühtai Piste', 2024).date, null);
  assert.strictEqual(parseWhereWhen('22.01. / Sellrain / Zischgeles', 2024).location, 'Sellrain / Zischgeles');
  assert.deepStrictEqual(parseResortWhere('Ischgl (Feb) 2 Days', 2024), { location: 'Ischgl', month: { y: 2025, m: 2 }, dayCount: 2 });
  assert.deepStrictEqual(parseResortWhere('Kaunertal (April)', 2024).month, { y: 2025, m: 4 });
  assert.strictEqual(avyText(0.666666666666667), '2/3');
  assert.strictEqual(avyText('-'), null);
  assert.strictEqual(avyText(3), '3');
});

test('the real workbook, if present, matches its own totals', { skip: !fs.existsSync(path.join(__dirname, '..', '..', '..', 'Ski-Season-Stats.xlsx')) }, () => {
  const { parseExcel } = require('../src/parsers/excel-import');
  const seasons = parseExcel(fs.readFileSync(path.join(__dirname, '..', '..', '..', 'Ski-Season-Stats.xlsx')));
  for (const s of seasons) {
    if (s.totals.days != null) assert.strictEqual(s.counted.days, s.totals.days, s.season);
    if (s.totals.resort != null) assert.strictEqual(s.counted.resort, s.totals.resort, s.season);
    if (s.totals.tours != null) assert.strictEqual(s.counted.tours, s.totals.tours, s.season);
    if (s.totals.vertical != null) assert.strictEqual(s.counted.vertical, s.totals.vertical, s.season);
  }
});

test('Excel template reads back as an empty season', () => {
  const { buildTemplate } = require('../src/xlsx-template');
  const { readWorkbook } = require('../src/parsers/xlsx');
  const { parseExcel } = require('../src/parsers/excel-import');
  const FTT = require('../public/app/ftt-resorts');
  const buf = buildTemplate(2026, { resorts: FTT.map(([n]) => n), crew: ['Anna'] });
  assert.deepStrictEqual(readWorkbook(buf).map((s) => s.name), ['2026-2027 Ski Season', 'Listen']);
  const [season, ...rest] = parseExcel(buf);
  assert.strictEqual(rest.length, 0);
  assert.strictEqual(season.season, '2026/27');
  assert.strictEqual(season.days.length, 0);
  assert.strictEqual(FTT.length, 32);
});

test('English Excel template reads back too', () => {
  const { buildTemplate } = require('../src/xlsx-template');
  const { readWorkbook } = require('../src/parsers/xlsx');
  const { parseExcel } = require('../src/parsers/excel-import');
  const buf = buildTemplate(2026, { resorts: ['Kühtai'], crew: ['Anna'], lang: 'en' });
  const sheets = readWorkbook(buf);
  assert.deepStrictEqual(sheets.map((s) => s.name), ['2026-2027 Ski Season', 'Lists']);
  assert.match(String(sheets[0].rows[0][0]), /^Ski log – template/);
  const [season] = parseExcel(buf);
  assert.strictEqual(season.days.length, 0);
});

test('IGC: a flight with GNSS altitude, glider and site', () => {
  const { processTrack: pt } = require('../src/parsers/track');
  const lines = ['AXCT7b1e2f', 'HFDTEDATE:140326,01', 'HFGTYGLIDERTYPE:Ozone Swift 6', 'HFSITSITE:Pfaffenbichl'];
  for (let i = 0; i < 120; i++) {
    const sec = 11 * 3600 + i * 10;
    const hh = String(Math.floor(sec / 3600)).padStart(2, '0');
    const mm = String(Math.floor((sec % 3600) / 60)).padStart(2, '0');
    const ss = String(sec % 60).padStart(2, '0');
    const latMin = String(17000 + i * 20).padStart(5, '0');
    lines.push(`B${hh}${mm}${ss}47${latMin}N011${'52000'}EA${String(1800 - i).padStart(5, '0')}${String(1850 - i * 5).padStart(5, '0')}`);
  }
  const { summary } = pt('flight.igc', Buffer.from(lines.join('\r\n')));
  assert.strictEqual(summary.format, 'igc');
  assert.strictEqual(summary.suggested_sport, 'paragliding');
  assert.strictEqual(summary.glider, 'Ozone Swift 6');
  assert.strictEqual(summary.start_time, '2026-03-14T11:00:00.000Z');
  assert.strictEqual(summary.max_ele, 1850);
  assert.strictEqual(summary.duration_s, 1190);
});

test('TCX (gzipped, with leading whitespace) is read', () => {
  const zlib = require('zlib');
  const { processTrack: pt } = require('../src/parsers/track');
  const pts = Array.from({ length: 30 }, (_, i) => `<Trackpoint><Time>2026-07-01T08:${String(i).padStart(2, '0')}:00Z</Time><Position><LatitudeDegrees>${47.1 + i * 0.001}</LatitudeDegrees><LongitudeDegrees>11.3</LongitudeDegrees></Position><AltitudeMeters>${900 + i * 20}</AltitudeMeters><DistanceMeters>${i * 110}</DistanceMeters><HeartRateBpm><Value>${120 + i}</Value></HeartRateBpm></Trackpoint>`).join('');
  const xml = `\n   <?xml version="1.0"?><TrainingCenterDatabase><Activities><Activity Sport="Biking"><Lap><Track>${pts}</Track></Lap></Activity></Activities></TrainingCenterDatabase>`;
  const r = pt('123.tcx.gz', zlib.gzipSync(Buffer.from(xml)), 'Mountain Bike Ride');
  assert.strictEqual(r.summary.format, 'tcx');
  assert.strictEqual(r.filename, '123.tcx');
  assert.strictEqual(r.summary.suggested_sport, 'bike');
  assert.strictEqual(r.summary.suggested_type, 'mtb');
  assert.strictEqual(r.summary.distance_m, 3190);
  assert.strictEqual(r.summary.max_hr, 149);
  assert.ok(r.file.toString().includes('TrainingCenterDatabase'));
});

test('sport guess from labels', () => {
  const { suggestSport } = require('../src/parsers/track');
  const s = { ascent_m: null, descent_m: null };
  const g = (l) => { const r = suggestSport(l.toLowerCase(), 'fit', s); return `${r.sport}:${r.type}`; };
  assert.strictEqual(g('Backcountry Ski'), 'ski:tour');
  assert.strictEqual(g('Alpine Ski'), 'ski:resort');
  assert.strictEqual(g('alpine_skiing / backcountry'), 'ski:tour');
  assert.strictEqual(g('Hike'), 'hiking:hike');
  assert.strictEqual(g('Snowshoe'), 'hiking:snowshoe');
  assert.strictEqual(g('Trail Run'), 'running:trail');
  assert.strictEqual(g('cycling / mountain'), 'bike:mtb');
  assert.strictEqual(g('E-Bike Ride'), 'bike:ebike');
  assert.strictEqual(g('Gravel Ride'), 'bike:gravel');
  assert.strictEqual(g('Ride'), 'bike:road');
  assert.strictEqual(g('Rock Climb'), 'climbing:sport');
  assert.strictEqual(g('hang_gliding'), 'paragliding:hanggliding');
  assert.strictEqual(g('Workout Gleitschirm Flug'), 'paragliding:flight');
});

test('a very long recording (more points than fit on the call stack)', () => {
  const n = 150000; // 1 s for about 42 hours
  const t0 = Date.UTC(2026, 5, 1);
  const pts = [];
  for (let i = 0; i < n; i++) pts.push(`<trkpt lat="${(47 + i * 1e-5).toFixed(6)}" lon="11.4"><ele>${1000 + (i % 500)}</ele><time>${new Date(t0 + i * 1000).toISOString()}</time></trkpt>`);
  const r = processTrack('long.gpx', Buffer.from(`<?xml version="1.0"?><gpx><trk><trkseg>${pts.join('')}</trkseg></trk></gpx>`));
  assert.strictEqual(r.points.length, 3000);
  assert.strictEqual(r.summary.min_ele, 1000);
  assert.strictEqual(r.summary.max_ele, 1499);
  assert.ok(r.bbox[2] > 48.4);
});

test('a file without positions says so with a code', () => {
  assert.throws(() => processTrack('indoor.gpx', Buffer.from('<?xml version="1.0"?><gpx><trk><trkseg></trkseg></trk></gpx>')), (e) => e.code === 'no_gps');
});
