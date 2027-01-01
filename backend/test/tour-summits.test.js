// 1.2.9: ski and splitboard tours – several summits per tour, the place is the
// first summit (no place of its own), an earlier place merged into the
// summits, and the turn-back point from the track. Made-up names and tracks only.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-summits-'));
const { db } = require('../src/db');
const store = require('../src/days-store');
const repair = require('../src/repair');
const { saveTrack, linkTrack } = require('../src/routes/tracks');
const SPORTS = require('../public/app/sports');

const user = db.prepare("INSERT INTO users (username, password_hash) VALUES ('tourer', 'x')").run().lastInsertRowid;
const act = (id) => {
  const a = store.getActivity(user, id);
  return { ...a, details: JSON.parse(a.details || '{}') };
};
const save = (date, activity) => store.saveActivity(user, { date, activity }).activityId;
// an edit of an activity on its own date
const upd = (id, activity) => store.saveActivity(user, { date: db.prepare('SELECT d.date FROM activities a JOIN days d ON d.id = a.day_id WHERE a.id = ?').get(id).date, activity }, id);

test('the tour fields: a summit list and the turn-back point', () => {
  const ski = SPORTS.find((s) => s.key === 'ski');
  const f = ski.fields.find((x) => x.key === 'summit');
  assert.strictEqual(f.kind, 'list');
  const turn = ski.fields.find((x) => x.key === 'turn_alt_m');
  assert.deepStrictEqual(turn.types, ['tour', 'splitboard']);
  assert.deepStrictEqual(turn.showIf, { outcome: 'turned' });
  assert.ok(ski.types.find((x) => x.key === 'tour').placeIsSummit);
  assert.ok(!ski.types.find((x) => x.key === 'resort').placeIsSummit);
});

test('several summits; the first is the place', () => {
  const id = save('2026-02-10', { sport: 'ski', type: 'tour', details: { summit: ['Made-up Spitze', 'Erfundener Kogel', 'made-up spitze', ''] } });
  let a = act(id);
  assert.strictEqual(a.details.summit, 'Made-up Spitze · Erfundener Kogel');
  assert.strictEqual(a.location, 'Made-up Spitze');
  // a joined string reads back the same; the place follows the new first summit
  upd(id, { details: { summit: 'Erfundener Kogel · Made-up Spitze' } });
  a = act(id);
  assert.strictEqual(a.location, 'Erfundener Kogel');
  // the form's place field is gone: a place sent by an older client joins the summits
  upd(id, { location: 'Testhütte' });
  a = act(id);
  assert.strictEqual(a.details.summit, 'Erfundener Kogel · Made-up Spitze · Testhütte');
  assert.strictEqual(a.location, 'Erfundener Kogel');
  // all summits out: no place either
  upd(id, { details: { summit: '' } });
  a = act(id);
  assert.strictEqual(a.details.summit, undefined);
  assert.strictEqual(a.location, null);
  // the day summary follows
  assert.strictEqual(db.prepare('SELECT location FROM days WHERE id = ?').get(a.day_id).location, '');
  // too long
  assert.throws(() => save('2026-02-11', { sport: 'ski', type: 'tour', details: { summit: Array.from({ length: 6 }, (_, i) => `${'x'.repeat(100)}${i}`) } }), /too long/);
});

test('other types keep their own place', () => {
  const id = save('2026-02-12', { sport: 'ski', type: 'resort', location: 'Made-up Resort' });
  assert.strictEqual(act(id).location, 'Made-up Resort');
  const h = save('2026-07-12', { sport: 'hiking', type: 'hike', location: 'Tal', details: { summit: 'Made-up Spitze' } });
  assert.strictEqual(act(h).location, 'Tal');
  // a hike turned into a ski tour: its place joins the summits
  store.bulkEditActivities(user, { activities: [h], retype: { sport: 'ski', type: 'tour' } });
  assert.strictEqual(act(h).details.summit, 'Made-up Spitze · Tal');
  assert.strictEqual(act(h).location, 'Made-up Spitze');
});

test('bulk edits keep place and summits in step', () => {
  const a = save('2026-02-13', { sport: 'ski', type: 'tour', details: { summit: 'Made-up Spitze' } });
  const b = save('2026-02-14', { sport: 'ski', type: 'splitboard', details: {} });
  store.bulkSetDetails(user, [a, b], { summit: 'Erfundener Kogel · Made-up Spitze' });
  assert.strictEqual(act(a).location, 'Erfundener Kogel');
  assert.strictEqual(act(b).location, 'Erfundener Kogel');
  store.bulkEditActivities(user, { activities: [a], details: { summit: 'Testjoch' } });
  assert.strictEqual(act(a).location, 'Testjoch');
  // the bulk dialog's place on a tour adds a summit
  store.bulkEditActivities(user, { activities: [b], set: { location: 'Testjoch' } });
  assert.strictEqual(act(b).details.summit, 'Erfundener Kogel · Made-up Spitze · Testjoch');
  assert.strictEqual(act(b).location, 'Erfundener Kogel');
});

test('start-up merge: an earlier place joins the summits, once', () => {
  const day = db.prepare("INSERT INTO days (user_id, date, date_precision, year, season, source) VALUES (?, '2025-03-01', 'day', 2025, '2024/25', 'manual')").run(user).lastInsertRowid;
  const ins = db.prepare(`INSERT INTO activities (user_id, day_id, position, sport, type, location, details) VALUES (${user}, ?, ?, 'ski', ?, ?, ?)`);
  const both = ins.run(day, 0, 'tour', 'Testalm', JSON.stringify({ summit: 'Made-up Spitze', avy: '2' })).lastInsertRowid;
  const same = ins.run(day, 1, 'tour', 'made-up spitze', JSON.stringify({ summit: 'Erfundener Kogel · Made-up Spitze' })).lastInsertRowid;
  const onlyPlace = ins.run(day, 2, 'splitboard', 'Testjoch', '{}').lastInsertRowid;
  const resort = ins.run(day, 3, 'resort', 'Made-up Resort', '{}').lastInsertRowid;
  const noPlace = ins.run(day, 4, 'tour', null, JSON.stringify({ summit: 'Testkopf' })).lastInsertRowid;
  repair.repairTourPlaces();
  assert.deepStrictEqual(act(both).details, { summit: 'Made-up Spitze · Testalm', avy: '2' });
  assert.strictEqual(act(both).location, 'Made-up Spitze');
  assert.strictEqual(act(same).details.summit, 'Erfundener Kogel · Made-up Spitze');
  assert.strictEqual(act(same).location, 'Erfundener Kogel');
  assert.strictEqual(act(onlyPlace).details.summit, 'Testjoch');
  assert.strictEqual(act(resort).location, 'Made-up Resort');
  assert.deepStrictEqual(act(resort).details, {});
  assert.strictEqual(act(noPlace).location, 'Testkopf');
  // the day summary was synced
  assert.match(db.prepare('SELECT location FROM days WHERE id = ?').get(day).location, /Made-up Spitze/);
  // a second run changes nothing
  const before = db.prepare('SELECT id, location, details FROM activities WHERE day_id = ? ORDER BY id').all(day);
  repair.repairTourPlaces();
  assert.deepStrictEqual(db.prepare('SELECT id, location, details FROM activities WHERE day_id = ? ORDER BY id').all(day), before);
});

test('turn-back point: the highest point of a turned-back tour', () => {
  // skinning 1200 → 2350 m, then back down
  const pts = Array.from({ length: 200 }, (_, i) => ({ lat: 47.1 + i * 0.0003, lon: 11.4, ele: i < 120 ? 1200 + i * (1150 / 119) : 2350 - (i - 120) * 12, t: Date.parse('2026-03-01T07:00:00Z') + i * 40000 }));
  const gpx = `<?xml version="1.0"?><gpx version="1.1"><trk><trkseg>${pts.map((q) => `<trkpt lat="${q.lat}" lon="${q.lon}"><ele>${q.ele.toFixed(1)}</ele><time>${new Date(q.t).toISOString()}</time></trkpt>`).join('')}</trkseg></trk></gpx>`;
  const id = save('2026-03-01', { sport: 'ski', type: 'tour', details: { summit: 'Made-up Spitze' } });
  const tr = saveTrack(user, 'up.gpx', Buffer.from(gpx));
  linkTrack(tr.id, id);
  assert.strictEqual(act(id).details.turn_alt_m, undefined); // reached the summit: no turn-back point
  // marked "turned back" later: the point comes from the track
  upd(id, { details: { summit: 'Made-up Spitze', outcome: 'turned', turn_reason: 'Wind' } });
  assert.strictEqual(act(id).details.turn_alt_m, 2350);
  // a typed-in value stays
  upd(id, { details: { summit: 'Made-up Spitze', outcome: 'turned', turn_alt_m: 2280 } });
  assert.strictEqual(act(id).details.turn_alt_m, 2280);
});
