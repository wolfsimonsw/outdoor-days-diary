// 1.2.6: Skitour & Fly (paragliding:skifly) and the "legs" types (Hike & Fly,
// Skitour & Fly): the walk/skin-up and the flight as separate tracks of one
// activity – vertical from the ascent only, airtime and flights from the flight.
// Made-up tracks only.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-skifly-'));
const { db } = require('../src/db');
const store = require('../src/days-store');
const { mapLabel } = require('../src/sport-map');
const { mapStravaType } = require('../src/parsers/strava');
const { saveTrack, linkTrack } = require('../src/routes/tracks');
const SPORTS = require('../public/app/sports');

const user = db.prepare("INSERT INTO users (username, password_hash) VALUES ('flyer', 'x')").run().lastInsertRowid;
const key = (m) => (m ? `${m.sport}:${m.type}` : null);

// n points from `start`, `step` s apart, height from ele(i)
const pts = (startIso, n, ele, step = 30) => Array.from({ length: n }, (_, i) => ({ lat: 47.1 + i * 0.0003, lon: 11.4 + i * 0.0002, ele: Math.round(ele(i)), t: Date.parse(startIso) + i * step * 1000 }));
const gpx = (p) => `<?xml version="1.0"?><gpx version="1.1"><trk><trkseg>${p.map((q) => `<trkpt lat="${q.lat}" lon="${q.lon}"><ele>${q.ele}</ele><time>${new Date(q.t).toISOString()}</time></trkpt>`).join('')}</trkseg></trk></gpx>`;
const igc = (p) => ['AXXX1', 'HFDTE150326', 'HFGTYGLIDERTYPE:Made-up Wing 2',
  ...p.map((q) => {
    const d = new Date(q.t); const two = (v) => String(v).padStart(2, '0');
    const la = `${two(Math.floor(q.lat))}${String(Math.round((q.lat % 1) * 60000)).padStart(5, '0')}N`;
    const lo = `${String(Math.floor(q.lon)).padStart(3, '0')}${String(Math.round((q.lon % 1) * 60000)).padStart(5, '0')}E`;
    return `B${two(d.getUTCHours())}${two(d.getUTCMinutes())}${two(d.getUTCSeconds())}${la}${lo}A${String(q.ele).padStart(5, '0')}${String(q.ele).padStart(5, '0')}`;
  })].join('\r\n');

// skinning up 1000 → 2100 m in ~2 h; then a flight from 2100 m that climbs 400 m in a thermal and lands at 1000 m
const ascent = () => Buffer.from(gpx(pts('2026-03-15T07:00:00Z', 240, (i) => 1000 + i * (1100 / 239))));
const flight = () => Buffer.from(igc(pts('2026-03-15T10:00:00Z', 180, (i) => (i < 60 ? 2100 + i * (400 / 59) : 2500 - (i - 60) * (1500 / 119)), 10)));

test('Skitour & Fly is a paragliding type with the tour fields', () => {
  const fly = SPORTS.find((s) => s.key === 'paragliding');
  const t = fly.types.find((x) => x.key === 'skifly');
  assert.ok(t && t.legs && t.summit && !t.assisted);
  assert.ok(fly.types.find((x) => x.key === 'hikefly').legs);
  for (const f of ['summit', 'aspect_up', 'avy', 'avy_problems', 'alarm']) assert.deepStrictEqual(fly.fields.find((x) => x.key === f).types, ['skifly']);
  // the ski sport keeps its own
  assert.deepStrictEqual(SPORTS.find((s) => s.key === 'ski').fields.find((x) => x.key === 'avy').types, ['tour', 'splitboard']);
  const r = store.saveActivity(user, { date: '2026-03-14', activity: { sport: 'paragliding', type: 'skifly', details: { summit: 'Made-up Spitze', avy: '2', aspect_up: 'NE', glider: 'Made-up Wing 2', launch: 'Gipfel' } } });
  assert.deepStrictEqual(JSON.parse(store.getActivity(user, r.activityId).details), { summit: 'Made-up Spitze', avy: '2', aspect_up: 'NE', glider: 'Made-up Wing 2', launch: 'Gipfel' });
  // a Hike & Fly has no avalanche fields
  const h = store.saveActivity(user, { date: '2026-07-01', activity: { sport: 'paragliding', type: 'hikefly', details: { avy: '2', glider: 'x' } } });
  assert.deepStrictEqual(JSON.parse(store.getActivity(user, h.activityId).details), { glider: 'x' });
});

test('labels and Strava names map onto it', () => {
  for (const l of ['Ski & Fly', 'Skitour & Fly', 'ski tour and fly', 'Skitour mit Gleitschirm', 'skitour und flug']) assert.strictEqual(key(mapLabel(l)), 'paragliding:skifly', l);
  assert.strictEqual(key(mapLabel('Hike & Fly')), 'paragliding:hikefly');
  assert.strictEqual(key(mapLabel('Skitour')), 'ski:tour');
  assert.strictEqual(key(mapLabel('Backcountry Ski')), 'ski:tour');
  assert.strictEqual(key(mapStravaType('BackcountrySki', 'Ski & Fly Made-up Spitze')), 'paragliding:skifly');
  assert.strictEqual(key(mapStravaType('Hike', 'Hike & Fly am Hausberg')), 'paragliding:hikefly');
});

test('ascent and flight as two tracks: vertical from the ascent, airtime and flights from the flight', () => {
  const r = store.saveActivity(user, { date: '2026-03-15', activity: { sport: 'paragliding', type: 'skifly' } });
  linkTrack(saveTrack(user, 'up.gpx', ascent()).id, r.activityId);
  linkTrack(saveTrack(user, 'flight.igc', flight()).id, r.activityId);
  const a = store.getActivity(user, r.activityId);
  assert.ok(a.vertical_m >= 1050 && a.vertical_m <= 1150, `vertical ${a.vertical_m}`); // not + the thermal's 400 m
  const d = JSON.parse(a.details);
  assert.strictEqual(d.flights, 1);
  assert.ok(d.airtime_min >= 29 && d.airtime_min <= 31, `airtime ${d.airtime_min}`); // the flight's 30 min, not the 2 h ascent
  assert.ok(d.max_alt_m >= 2490);
});

test('one combined recording keeps the old rule (no vertical from a track with a flight in it)', () => {
  const r = store.saveActivity(user, { date: '2026-03-16', activity: { sport: 'paragliding', type: 'hikefly' } });
  linkTrack(saveTrack(user, 'all.igc', flight()).id, r.activityId);
  const a = store.getActivity(user, r.activityId);
  assert.strictEqual(a.vertical_m, null);
  assert.strictEqual(JSON.parse(a.details).flights, 1);
  // a plain flying day with two flights still counts both
  const f = store.saveActivity(user, { date: '2026-03-17', activity: { sport: 'paragliding', type: 'flight' } });
  linkTrack(saveTrack(user, 'f1.igc', flight()).id, f.activityId);
  linkTrack(saveTrack(user, 'f2.igc', flight()).id, f.activityId);
  assert.strictEqual(JSON.parse(store.getActivity(user, f.activityId).details).flights, 2);
});

test('a second track updates what the first gave, typed-in values stay', () => {
  // a ride recorded in two parts (made-up): distance, duration and vertical add up
  const part = (iso) => Buffer.from(gpx(pts(iso, 100, (i) => 500 + i * 2)));
  const r = store.saveActivity(user, { date: '2026-06-01', activity: { sport: 'bike', type: 'mtb' } });
  linkTrack(saveTrack(user, 'part1.gpx', part('2026-06-01T08:00:00Z')).id, r.activityId);
  const one = store.getActivity(user, r.activityId);
  linkTrack(saveTrack(user, 'part2.gpx', part('2026-06-01T10:00:00Z')).id, r.activityId);
  const two = store.getActivity(user, r.activityId);
  assert.ok(one.distance_m > 0 && Math.abs(two.distance_m - 2 * one.distance_m) <= 2, `${one.distance_m} → ${two.distance_m}`);
  assert.ok(Math.abs(two.duration_s - 2 * one.duration_s) <= 2);
  assert.ok(Math.abs(two.vertical_m - 2 * one.vertical_m) <= 2);
  // typed in: kept
  const h = store.saveActivity(user, { date: '2026-06-02', activity: { sport: 'bike', type: 'mtb', vertical_m: 777 } });
  linkTrack(saveTrack(user, 'p1.gpx', part('2026-06-02T08:00:00Z')).id, h.activityId);
  linkTrack(saveTrack(user, 'p2.gpx', part('2026-06-02T10:00:00Z')).id, h.activityId);
  assert.strictEqual(store.getActivity(user, h.activityId).vertical_m, 777);
  // Skitour & Fly: the whole outing's duration once the flight joins
  const s = store.saveActivity(user, { date: '2026-03-18', activity: { sport: 'paragliding', type: 'skifly' } });
  linkTrack(saveTrack(user, 'flight.igc', flight()).id, s.activityId);
  linkTrack(saveTrack(user, 'up.gpx', ascent()).id, s.activityId);
  const a = store.getActivity(user, s.activityId);
  assert.ok(a.duration_s >= 2 * 3600 + 29 * 60, `duration ${a.duration_s}`);
  assert.ok(a.vertical_m >= 1050 && a.vertical_m <= 1150, `vertical ${a.vertical_m}`);
  assert.strictEqual(JSON.parse(a.details).flights, 1);
});
