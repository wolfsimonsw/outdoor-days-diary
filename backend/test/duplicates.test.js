// Merging duplicates (Mehr → Duplikate): two days of one date into one, and
// two activities of one day (by hand + from Strava) into one – nothing lost,
// and the Strava id stays, so a re-import doesn't bring the duplicate back.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-dup-'));
const { db } = require('../src/db');
const store = require('../src/days-store');

const uid = db.prepare("INSERT INTO users (username, password_hash) VALUES ('anna', 'x')").run().lastInsertRowid;
const other = db.prepare("INSERT INTO users (username, password_hash) VALUES ('ben', 'x')").run().lastInsertRowid;
const day = (fields, acts) => store.createDay(uid, store.normalizeDay({ date: '2026-02-14', ...fields }), acts.map((a) => store.normalizeActivity(a)));
const track = (actId, dayId) => db.prepare("INSERT INTO tracks (user_id, activity_id, day_id, filename, format, summary, points, preview, bbox) VALUES (?, ?, ?, 't.gpx', 'gpx', '{}', '[]', '[]', '[0,0,0,0]')").run(uid, actId, dayId).lastInsertRowid;
const acts = (dayId) => db.prepare('SELECT * FROM activities WHERE day_id = ? ORDER BY position').all(dayId);

test('two activities of one day: the kept one gets tracks, missing numbers and the Strava id', () => {
  const d = day({ location: 'Kühtai' }, [
    { sport: 'ski', type: 'tour', vertical_m: 900, conditions: 'Powder' },
    { sport: 'ski', type: 'tour', vertical_m: 880, distance_m: 9000, duration_s: 10800 },
  ]);
  const [manual, strava] = acts(d);
  db.prepare("UPDATE activities SET external_id = 'strava:42' WHERE id = ?").run(strava.id);
  const t = track(strava.id, d);

  assert.throws(() => store.mergeActivities(other, manual.id, strava.id), /Two different activities/);
  store.mergeActivities(uid, manual.id, strava.id);
  const [kept, ...rest] = acts(d);
  assert.strictEqual(rest.length, 0);
  assert.strictEqual(kept.id, manual.id);
  assert.strictEqual(kept.vertical_m, 900); // the kept one's own value wins
  assert.strictEqual(kept.conditions, 'Powder');
  assert.strictEqual(kept.distance_m, 9000); // filled from the other
  assert.strictEqual(kept.duration_s, 10800);
  assert.strictEqual(kept.external_id, 'strava:42');
  assert.strictEqual(db.prepare('SELECT activity_id FROM tracks WHERE id = ?').get(t).activity_id, manual.id);
});

test('two days of one date: activities, tracks, empty fields and notes end up in the first', () => {
  const a = day({ location: 'Glungezer', notes: 'Mit Anna' }, [{ sport: 'ski', type: 'tour' }]);
  const b = day({ weather: 'Bluebird', squad: 'Ben', notes: 'Strava: Morgentour' }, [{ sport: 'paragliding', type: 'flight' }, { sport: 'hiking', type: 'hike' }]);
  const bAct = acts(b)[0];
  const t = track(bAct.id, b);

  assert.throws(() => store.mergeDays(uid, a, a), /Two different days/);
  store.mergeDays(uid, a, b);
  assert.strictEqual(store.getDay(uid, b), null);
  const kept = store.getDay(uid, a);
  assert.strictEqual(kept.location, 'Glungezer');
  assert.strictEqual(kept.weather, 'Bluebird');
  assert.strictEqual(kept.squad, 'Ben');
  assert.strictEqual(kept.notes, 'Mit Anna\n\nStrava: Morgentour');
  assert.deepStrictEqual(acts(a).map((x) => [x.sport, x.position]), [['ski', 0], ['paragliding', 1], ['hiking', 2]]);
  assert.deepStrictEqual(db.prepare('SELECT day_id, activity_id FROM tracks WHERE id = ?').get(t), { day_id: a, activity_id: bAct.id });
});
