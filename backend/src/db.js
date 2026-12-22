const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const TRACK_DIR = path.join(DATA_DIR, 'tracks');
fs.mkdirSync(TRACK_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'app.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user', -- 'admin' | 'user'
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL
  );

  -- One row per entry in the log. Every user has their own days.
  -- date is 'YYYY-MM-DD' (date_precision 'day'), 'YYYY-MM' ('month', e.g.
  -- "Sölden (Nov)" in an older log) or NULL ('none'); season is always set
  -- ('2025/26'), so undated entries still belong to a season. day_count > 1
  -- is a multi-day entry ("Ischgl (Feb) 2 Days").
  CREATE TABLE IF NOT EXISTS days (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    season TEXT NOT NULL,
    date TEXT,
    date_precision TEXT NOT NULL DEFAULT 'day',
    type TEXT NOT NULL CHECK (type IN ('resort', 'tour')),
    location TEXT NOT NULL DEFAULT '',
    conditions TEXT,
    squad TEXT,
    weather TEXT,
    avy TEXT,
    vertical_m INTEGER,
    day_count INTEGER NOT NULL DEFAULT 1,
    pass TEXT,
    ticket_price TEXT,
    notes TEXT,
    rating INTEGER,            -- 1..5 stars, optional
    lat REAL,
    lon REAL,
    coord_source TEXT,         -- 'track' | 'manual' | 'approx'
    source TEXT NOT NULL DEFAULT 'manual', -- 'manual' | 'xlsx' | 'track'
    sort_key INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS days_user ON days(user_id, season, date);

  -- A recorded GPS track (.fit/.gpx). day_id is NULL between upload and
  -- the user choosing which day it belongs to; such leftovers are removed
  -- after a day. The original file is kept under DATA_DIR/tracks/<id>.<format>.
  CREATE TABLE IF NOT EXISTS tracks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day_id INTEGER REFERENCES days(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    format TEXT NOT NULL,
    summary TEXT NOT NULL,     -- JSON, see parsers/track.js
    points TEXT NOT NULL,      -- JSON [[lat, lon, ele, sec, hr, metres], ...]
    preview TEXT NOT NULL,     -- JSON [[lat, lon], ...] (~160 points)
    bbox TEXT NOT NULL,        -- JSON [minLat, minLon, maxLat, maxLon]
    start_time TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS tracks_day ON tracks(day_id);
  CREATE INDEX IF NOT EXISTS tracks_user ON tracks(user_id);

  -- Server-wide settings as key/value strings (backups_enabled, see backup.js).
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  -- People the user often skis with (family, friends): offered as quick
  -- picks for the crew field and as a dropdown in the Excel template.
  CREATE TABLE IF NOT EXISTS crew_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL COLLATE NOCASE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (user_id, name)
  );
`);

module.exports = { db, DATA_DIR, TRACK_DIR };
