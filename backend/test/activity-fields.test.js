// 1.0.17: place, crew, weather, rating, notes and pin move from the day to its
// activities. A 1.0.16 data folder is built in a child process (current schema
// minus the new columns), then opened here, which runs the migration.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-actfields-'));
execFileSync(process.execPath, ['-e', `
  const { db } = require(${JSON.stringify(path.join(__dirname, '../src/db'))});
  db.exec(\`
    INSERT INTO users (username, password_hash) VALUES ('old', 'x');
    INSERT INTO days (user_id, date, date_precision, year, season, location, squad, weather, rating, notes, lat, lon, coord_source)
      VALUES (1, '2026-02-01', 'day', 2026, '2025/26', 'Kühtai', 'Anna, Ben', 'Sonne', 4, 'Pulver!', 47.2, 11.0, 'manual');
    INSERT INTO activities (user_id, day_id, sport, type, position) VALUES (1, 1, 'ski', 'tour', 0), (1, 1, 'paragliding', 'hikefly', 1);
  \`);
  for (const c of ['location', 'squad', 'weather', 'rating', 'notes', 'lat', 'lon', 'coord_source']) db.exec('ALTER TABLE activities DROP COLUMN ' + c);
`], { env: { ...process.env, DATA_DIR: dir } });

process.env.DATA_DIR = dir;
const { db } = require('../src/db');
const store = require('../src/days-store');

test('a 1.0.16 day hands its place, crew, weather, rating and pin to every activity, its notes to the first', () => {
  const acts = db.prepare('SELECT * FROM activities ORDER BY position').all();
  assert.deepStrictEqual(acts.map((a) => [a.location, a.squad, a.weather, a.rating, a.notes, a.lat, a.lon, a.coord_source]), [
    ['Kühtai', 'Anna, Ben', 'Sonne', 4, 'Pulver!', 47.2, 11.0, 'manual'],
    ['Kühtai', 'Anna, Ben', 'Sonne', 4, null, 47.2, 11.0, 'manual'],
  ]);
  // the day's summary is unchanged by the next write
  store.syncDay(1);
  const d = store.getDay(1, 1);
  assert.deepStrictEqual([d.location, d.squad, d.weather, d.rating, d.notes, d.lat], ['Kühtai', 'Anna, Ben', 'Sonne', 4, 'Pulver!', 47.2]);
});

test('a second start copies nothing again', () => {
  db.prepare("UPDATE activities SET location = 'Patscherkofel' WHERE position = 1").run();
  require('../src/db').migrate();
  assert.strictEqual(db.prepare('SELECT location FROM activities WHERE position = 1').get().location, 'Patscherkofel');
});
