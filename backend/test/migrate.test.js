// An older ski-only data folder is converted to days with one ski activity.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Database = require('better-sqlite3');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-migrate-'));
process.env.DATA_DIR = dir;
{
  const old = new Database(path.join(dir, 'app.db'));
  old.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user', created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE days (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      season TEXT NOT NULL, date TEXT, date_precision TEXT NOT NULL DEFAULT 'day', type TEXT NOT NULL CHECK (type IN ('resort', 'tour')),
      location TEXT NOT NULL DEFAULT '', conditions TEXT, squad TEXT, weather TEXT, avy TEXT, vertical_m INTEGER,
      day_count INTEGER NOT NULL DEFAULT 1, pass TEXT, ticket_price TEXT, notes TEXT, rating INTEGER, lat REAL, lon REAL,
      coord_source TEXT, source TEXT NOT NULL DEFAULT 'manual', sort_key INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE INDEX days_user ON days(user_id, season, date);
    CREATE TABLE tracks (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day_id INTEGER REFERENCES days(id) ON DELETE CASCADE, filename TEXT NOT NULL, format TEXT NOT NULL, summary TEXT NOT NULL,
      points TEXT NOT NULL, preview TEXT NOT NULL, bbox TEXT NOT NULL, start_time TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE INDEX tracks_day ON tracks(day_id);
    CREATE INDEX tracks_user ON tracks(user_id);
    INSERT INTO users (username, password_hash) VALUES ('tester', 'x');
    INSERT INTO days (user_id, season, date, date_precision, type, location, avy, vertical_m) VALUES (1, '2025/26', '2026-01-10', 'day', 'tour', 'Kühtai', '3', 1100);
    INSERT INTO days (user_id, season, date, date_precision, type, location, pass, ticket_price) VALUES (1, '2018/19', NULL, 'none', 'resort', 'Ischgl', 'FTT', '62€');
    INSERT INTO tracks (user_id, day_id, filename, format, summary, points, preview, bbox) VALUES (1, 1, 'a.fit', 'fit', '{}', '[]', '[]', '[0,0,0,0]');
  `);
  old.close();
}
const { db } = require('../src/db');
const store = require('../src/days-store');

test('old ski days become days with one ski activity, tracks follow', () => {
  const days = store.listDays(1).sort((a, b) => a.id - b.id);
  assert.strictEqual(days.length, 2);
  assert.strictEqual(days[0].year, 2026);
  assert.strictEqual(days[1].year, null);
  assert.strictEqual(days[1].season, '2018/19');
  assert.deepStrictEqual(days[0].activities.map((a) => [a.sport, a.type, a.vertical_m, a.details]), [['ski', 'tour', 1100, { avy: '3' }]]);
  assert.deepStrictEqual(days[1].activities[0].details, { pass: 'FTT', ticket_price: '62€' });
  assert.strictEqual(days[0].activities[0].tracks.length, 1);
  assert.deepStrictEqual(days.map((d) => d.activities[0].location), ['Kühtai', 'Ischgl']); // per activity since 1.0.17
  assert.deepStrictEqual(db.pragma('foreign_key_check'), []);
  assert.ok(!db.prepare("SELECT name FROM sqlite_master WHERE name LIKE '%_ski'").get());
});
