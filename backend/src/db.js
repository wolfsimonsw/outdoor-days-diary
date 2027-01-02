const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const TRACK_DIR = path.join(DATA_DIR, 'tracks');
fs.mkdirSync(TRACK_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'app.db'));
db.pragma('journal_mode = WAL');
// with WAL, NORMAL is still crash-safe (a power cut loses at most the last
// commits, never the database) and flushes far less often – kinder to a
// Raspberry Pi's SD card, and faster on it
db.pragma('synchronous = NORMAL');
db.pragma('foreign_keys = ON');

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user', -- 'admin' | 'user' | 'kid' (1.1.20: read-only, auth.js)
    ski_tab INTEGER NOT NULL DEFAULT 1, -- show the "Skisaison" tab
    south INTEGER NOT NULL DEFAULT 0,   -- southern hemisphere: a ski season is a calendar year
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    expires_at TEXT NOT NULL
  );

  -- One row per outdoor day in the log; what was done that day are its
  -- activities. date is 'YYYY-MM-DD' (date_precision 'day'), 'YYYY-MM'
  -- ('month', e.g. "Sölden (Nov)" in an older log) or NULL ('none').
  -- year (calendar) and season (ski season '2025/26', Aug 1 - Jul 31) follow
  -- from the date; an undated day keeps whichever of the two it was given.
  -- day_count > 1 is a multi-day entry ("Ischgl (Feb) 2 Days").
  CREATE TABLE IF NOT EXISTS days (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date TEXT,
    date_precision TEXT NOT NULL DEFAULT 'day',
    year INTEGER,
    season TEXT,
    location TEXT NOT NULL DEFAULT '',
    squad TEXT,
    weather TEXT,
    day_count INTEGER NOT NULL DEFAULT 1,
    notes TEXT,
    rating INTEGER,            -- 1..5 stars, optional
    lat REAL,
    lon REAL,
    coord_source TEXT,         -- 'track' | 'manual' | 'approx'
    source TEXT NOT NULL DEFAULT 'manual', -- 'manual' | 'xlsx' | 'track' | 'strava' | 'garmin' | 'suunto'
    sort_key INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS days_user ON days(user_id, date);

  -- What was done on a day: sport + type from public/app/sports.js, the
  -- sport's own fields as JSON in details. position orders a day's activities.
  CREATE TABLE IF NOT EXISTS activities (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    day_id INTEGER NOT NULL REFERENCES days(id) ON DELETE CASCADE,
    sport TEXT NOT NULL,
    type TEXT NOT NULL,
    position INTEGER NOT NULL DEFAULT 0,
    conditions TEXT,
    vertical_m INTEGER,
    distance_m INTEGER,
    duration_s INTEGER,
    time_from TEXT,            -- 'HH:MM' local, typed by hand (tracks carry their own times)
    time_to TEXT,
    -- where, with whom, how it was: per activity since 1.0.17 (the day's
    -- columns of the same names are a summary of these, see syncDay)
    location TEXT,
    squad TEXT,
    weather TEXT,
    rating INTEGER,
    notes TEXT,
    lat REAL,
    lon REAL,
    coord_source TEXT,         -- 'manual' | 'track' | 'approx', as on days
    details TEXT NOT NULL DEFAULT '{}',
    external_id TEXT,          -- 'strava:<id>', 'garmin:<id>', 'fit:<serial>:<created>', 'file:<sha1>': skips re-imports
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS activities_day ON activities(day_id);
  CREATE INDEX IF NOT EXISTS activities_user ON activities(user_id, sport);
  CREATE UNIQUE INDEX IF NOT EXISTS activities_external ON activities(user_id, external_id) WHERE external_id IS NOT NULL;

  -- A recorded GPS track (.fit/.gpx/.igc/.tcx). activity_id (and day_id, kept
  -- alongside for queries) is NULL between upload and the user choosing where
  -- it belongs; such leftovers are removed after a day. The original file is
  -- kept under DATA_DIR/tracks/<id>.<format>.
  CREATE TABLE IF NOT EXISTS tracks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    activity_id INTEGER REFERENCES activities(id) ON DELETE CASCADE,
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
  CREATE INDEX IF NOT EXISTS tracks_activity ON tracks(activity_id);
  CREATE INDEX IF NOT EXISTS tracks_user ON tracks(user_id);

  -- Server-wide settings as key/value strings (backups_enabled, see backup.js).
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  -- People the user is often out with (family, friends): offered as quick
  -- picks for the crew field and as a dropdown in the Excel template.
  CREATE TABLE IF NOT EXISTS crew_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL COLLATE NOCASE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (user_id, name)
  );

  -- Family (1.1.18, family.js): a crew member paired with another account.
  -- The owner asks (pending), that account accepts; then it gets a read-only
  -- copy of every activity the owner tagged the crew member in (activities.
  -- shared_from = the original's id), and both see each other's activities
  -- of the same date and sport ("also there").
  CREATE TABLE IF NOT EXISTS crew_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    crew_id INTEGER NOT NULL UNIQUE REFERENCES crew_members(id) ON DELETE CASCADE,
    owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'accepted'
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (owner_id, user_id)
  );
  -- shared activities an account removed from its log: never copied again
  CREATE TABLE IF NOT EXISTS shared_hidden (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    activity_id INTEGER NOT NULL,
    PRIMARY KEY (user_id, activity_id)
  );
  -- Milestones (1.1.21, milestones.js): a child's (or anyone's) progress in
  -- skiing / snowboarding – first chairlift, first black run … crew_id = the
  -- user's crew member it is about, NULL = the user themself. key = one of
  -- the catalogue in public/app/milestones-data.js, or 'custom' with a title.
  CREATE TABLE IF NOT EXISTS milestones (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    crew_id INTEGER REFERENCES crew_members(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    title TEXT,
    date TEXT,
    activity_id INTEGER REFERENCES activities(id) ON DELETE SET NULL,
    note TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS milestones_user ON milestones(user_id, crew_id);
  -- Immich (1.2.0, immich.js): per user, the photo server whose pictures and
  -- videos show on the activities they were taken at. The key is never sent
  -- back to the browser (only its last 4 characters). url = where this server
  -- reaches Immich; web_url (1.2.18, optional) = the address for the browser's
  -- "open in Immich" links when the browser can't use url (NULL = Immich's own
  -- external domain, else url).
  CREATE TABLE IF NOT EXISTS immich_settings (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    url TEXT NOT NULL,
    web_url TEXT,
    api_key TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    radius_km REAL NOT NULL DEFAULT 5,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- API keys (api-keys.js): read access to one user's data for other tools
  -- under /api/v1. Only the sha256 of the token is stored (the token is shown
  -- once); prefix = its first characters, for telling keys apart. scopes =
  -- JSON list ('activities:read' …); include_shared = the family's shared
  -- copies are part of the answers. Times are ISO strings; expires_at NULL =
  -- never; a revoked key stays (revoked_at) but never works again.
  CREATE TABLE IF NOT EXISTS api_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    prefix TEXT NOT NULL,
    hash TEXT NOT NULL UNIQUE,
    scopes TEXT NOT NULL DEFAULT '[]',
    include_shared INTEGER NOT NULL DEFAULT 1,
    created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    last_used_at TEXT,
    expires_at TEXT,
    revoked_at TEXT
  );
  CREATE INDEX IF NOT EXISTS api_keys_user ON api_keys(user_id);

  -- Training (see training.js): the user's heart-rate profile, all
  -- optional (missing values come from the tracks or the age) ...
  CREATE TABLE IF NOT EXISTS training_profile (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    birth_year INTEGER,
    sex TEXT,                  -- 'm' | 'f' | NULL
    hr_max INTEGER,
    hr_rest INTEGER,
    lthr INTEGER,              -- lactate threshold heart rate
    weekly_load_target INTEGER,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- ... and goals: a metric over a period, optionally for one sport/type.
  CREATE TABLE IF NOT EXISTS training_goals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT,
    metric TEXT NOT NULL,      -- days | activities | hours | km | vertical | load | airtime
    period TEXT NOT NULL,      -- week | month | year | season | custom
    target REAL NOT NULL,
    sport TEXT,
    type TEXT,
    start_date TEXT,           -- custom periods only
    end_date TEXT,
    position INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS training_goals_user ON training_goals(user_id);

  -- Season passes (routes/passes.js): what a season pass (FTT, ...) cost,
  -- per season as the app shows it ('2025/26', or '2026' in southern mode).
  -- name = the pass as written in the activities' "Liftkarte / Pass" field.
  -- family = 1: price is one family price, shared evenly by the user and
  -- members; else price is the user's own and each member has their own.
  -- members = JSON [{ name, price }]: crew names (matched in the activities'
  -- crew). day_price = a day ticket, for comparison (optional).
  -- valid_from / valid_to (1.1.6): when the pass is valid ('YYYY-MM-DD', the
  -- FTT 1 Oct – 30 Sep, a Gravity Card Apr – Nov); NULL = the whole season.
  CREATE TABLE IF NOT EXISTS season_passes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    season TEXT NOT NULL,
    name TEXT NOT NULL DEFAULT 'FTT',
    price REAL,
    family INTEGER NOT NULL DEFAULT 0,
    members TEXT NOT NULL DEFAULT '[]',
    day_price REAL,
    valid_from TEXT,
    valid_to TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (user_id, season, name)
  );

  -- Garmin sync (garmin.js): the user's Personal API key and settings. since
  -- = first date to fetch; synced_until = every activity up to that date has
  -- been looked at (the next run starts a few days before it).
  CREATE TABLE IF NOT EXISTS garmin_sync (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    api_key TEXT NOT NULL,
    since TEXT NOT NULL,
    include_indoor INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    synced_until TEXT,
    last_run_at TEXT,
    last_ok_at TEXT,
    last_error TEXT,           -- auth | rate_limited | unreachable | http | internal
    last_report TEXT,          -- JSON of the last run's counts
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  -- Garmin activities already looked at, with what became of them
  -- (imported | already | duplicate | skipped | error): never downloaded twice.
  CREATE TABLE IF NOT EXISTS garmin_seen (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    activity_id TEXT NOT NULL,
    outcome TEXT NOT NULL,
    PRIMARY KEY (user_id, activity_id)
  );

  -- Gear tracker (1.1): the user's skis, boots, bikes, shoes, gliders …
  -- (kind from public/app/gear-kinds.js). Usage is never stored: it is
  -- counted from the activities linked in activity_gear. start_* = use
  -- before the log (a second-hand bike's km). life_* = expected lifetime,
  -- service_* = service interval, counted from serviced_at. defaults =
  -- JSON list of "sport" / "sport:type": new activities of those types get
  -- this gear (form, imports, Garmin sync) unless the item is retired or
  -- bought after the activity's date.
  CREATE TABLE IF NOT EXISTS gear (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    kind TEXT NOT NULL DEFAULT 'other',
    brand TEXT,
    notes TEXT,
    bought TEXT,
    retired TEXT,
    start_km REAL,
    start_days INTEGER,
    start_hours REAL,
    life_value REAL,
    life_unit TEXT,
    service_value REAL,
    service_unit TEXT,
    serviced_at TEXT,
    defaults TEXT NOT NULL DEFAULT '[]',
    price REAL,                -- what it cost (€, 1.1.7), for the Kosten page
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS gear_user ON gear(user_id);
  CREATE TABLE IF NOT EXISTS activity_gear (
    activity_id INTEGER NOT NULL REFERENCES activities(id) ON DELETE CASCADE,
    gear_id INTEGER NOT NULL REFERENCES gear(id) ON DELETE CASCADE,
    PRIMARY KEY (activity_id, gear_id)
  );
  CREATE INDEX IF NOT EXISTS activity_gear_gear ON activity_gear(gear_id);

  -- A dive's depth profile (dive-import.js: UDDF, Subsurface, FIT of a dive
  -- computer). Not a track: dives usually have no positions. Loaded by the day
  -- view only (GET /api/dives/profiles), never with GET /api/days.
  CREATE TABLE IF NOT EXISTS dive_profiles (
    activity_id INTEGER PRIMARY KEY REFERENCES activities(id) ON DELETE CASCADE,
    start_local TEXT,          -- 'YYYY-MM-DDTHH:MM:SS', the dive's own time
    start_utc TEXT,            -- ISO, when the log says which zone
    points TEXT NOT NULL,      -- JSON [[sec, depth m, temp °C | null], ...] (≤ 500)
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`;

/**
 * An older ski-only data folder (days with type resort|tour and the ski
 * fields as columns) is converted in place: each old day becomes a day with
 * one ski activity of the same id, its tracks move to that activity.
 */
function migrateFromSkiSeasonStats() {
  const cols = db.prepare("SELECT name FROM pragma_table_info('days')").all().map((c) => c.name);
  if (!cols.includes('type')) return false;
  db.pragma('foreign_keys = OFF');
  db.transaction(() => {
    db.exec('ALTER TABLE days RENAME TO days_ski; ALTER TABLE tracks RENAME TO tracks_ski;');
    db.exec('DROP INDEX IF EXISTS days_user; DROP INDEX IF EXISTS tracks_day; DROP INDEX IF EXISTS tracks_user;');
    db.exec(SCHEMA);
    db.exec(`
      INSERT INTO days (id, user_id, date, date_precision, year, season, location, squad, weather, day_count, notes,
                        rating, lat, lon, coord_source, source, sort_key, created_at, updated_at)
        SELECT id, user_id, date, date_precision, CASE WHEN date IS NULL THEN NULL ELSE CAST(substr(date, 1, 4) AS INTEGER) END,
               season, location, squad, weather, day_count, notes, rating, lat, lon, coord_source, source, sort_key, created_at, updated_at
        FROM days_ski;
      INSERT INTO activities (id, user_id, day_id, sport, type, position, conditions, vertical_m, details, created_at)
        SELECT id, user_id, id, 'ski', type, 0, conditions, vertical_m,
               json_object('avy', avy, 'pass', pass, 'ticket_price', ticket_price), created_at
        FROM days_ski;
      UPDATE activities SET details = (SELECT json_group_object(key, value) FROM json_each(activities.details) WHERE value IS NOT NULL);
      UPDATE activities SET details = '{}' WHERE details IS NULL;
      INSERT INTO tracks (id, user_id, activity_id, day_id, filename, format, summary, points, preview, bbox, start_time, created_at)
        SELECT id, user_id, day_id, day_id, filename, format, summary, points, preview, bbox, start_time, created_at FROM tracks_ski;
      DROP TABLE tracks_ski;
      DROP TABLE days_ski;
    `);
    const bad = db.pragma('foreign_key_check');
    if (bad.length) throw new Error(`Migration left ${bad.length} broken references`);
  })();
  db.pragma('foreign_keys = ON');
  console.log('[db] converted an older ski-only database: every day now has one ski activity');
  return true;
}

// Types that moved to another sport (sports.js keys are stored). Each line
// runs on every start and changes nothing once done.
const MOVED_TYPES = [
  ['hiking', 'trail_run', 'running', 'trail'], // 0.4.0: running became a sport of its own
  ['water', 'surf', 'surfing', 'surf'], // 1.2.1: surfing and diving became sports of their own
  ['water', 'dive', 'diving', 'scuba'],
];

/**
 * Brings the database to the current schema: on every start, and again
 * after a backup was restored into it (restore.js) – the backup may be
 * from an older version, including the ski-only layout.
 */
function migrate() {
  const fromSki = migrateFromSkiSeasonStats();
  if (!fromSki) db.exec(SCHEMA);
  db.exec(SCHEMA); // tables added in later versions (all CREATE ... IF NOT EXISTS)
  // Columns added later (SCHEMA has them for new databases).
  const userCols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  // the "Skisaison" tab (season overview for skiing): shown unless switched off under Mehr
  if (!userCols.includes('ski_tab')) db.exec('ALTER TABLE users ADD COLUMN ski_tab INTEGER NOT NULL DEFAULT 1');
  // southern hemisphere mode (1.1.4): ski seasons are calendar years
  if (!userCols.includes('south')) db.exec('ALTER TABLE users ADD COLUMN south INTEGER NOT NULL DEFAULT 0');
  // family (1.1.20): the family screens on/off (Mehr → Ansicht), and the
  // permission to unpair and to delete shared activities (granted by an admin)
  if (!userCols.includes('family')) db.exec('ALTER TABLE users ADD COLUMN family INTEGER NOT NULL DEFAULT 1');
  if (!userCols.includes('family_manage')) db.exec('ALTER TABLE users ADD COLUMN family_manage INTEGER NOT NULL DEFAULT 0');
  // show the activities shared by the family in this log (1.1.20; they are kept either way)
  if (!userCols.includes('show_shared')) db.exec('ALTER TABLE users ADD COLUMN show_shared INTEGER NOT NULL DEFAULT 1');
  // milestones found automatically in the log (1.2.4; off = only recorded ones count)
  if (!userCols.includes('ms_auto')) db.exec('ALTER TABLE users ADD COLUMN ms_auto INTEGER NOT NULL DEFAULT 1');
  // Immich: the address for links in the browser (1.2.18)
  const immCols = db.prepare('PRAGMA table_info(immich_settings)').all().map((c) => c.name);
  if (!immCols.includes('web_url')) db.exec('ALTER TABLE immich_settings ADD COLUMN web_url TEXT');
  // gear: purchase price (1.1.7)
  const gearCols = db.prepare('PRAGMA table_info(gear)').all().map((c) => c.name);
  if (!gearCols.includes('price')) db.exec('ALTER TABLE gear ADD COLUMN price REAL');
  // season passes: validity dates (1.1.6)
  const passCols = db.prepare('PRAGMA table_info(season_passes)').all().map((c) => c.name);
  if (!passCols.includes('valid_from')) db.exec('ALTER TABLE season_passes ADD COLUMN valid_from TEXT; ALTER TABLE season_passes ADD COLUMN valid_to TEXT;');
  const actCols = db.prepare('PRAGMA table_info(activities)').all().map((c) => c.name);
  // family sharing (1.1.18): a copy of another account's activity
  if (!actCols.includes('shared_from')) db.exec('ALTER TABLE activities ADD COLUMN shared_from INTEGER');
  db.exec('CREATE INDEX IF NOT EXISTS activities_shared_from ON activities(shared_from)');
  // who shared it (1.1.20): copies stay when the original goes (permanent)
  if (!actCols.includes('shared_by')) {
    db.exec('ALTER TABLE activities ADD COLUMN shared_by INTEGER');
    db.exec('UPDATE activities SET shared_by = (SELECT o.user_id FROM activities o WHERE o.id = activities.shared_from) WHERE shared_from IS NOT NULL');
  }
  // hand-entered start and end time of an activity (1.0.14)
  if (!actCols.includes('time_from')) db.exec('ALTER TABLE activities ADD COLUMN time_from TEXT; ALTER TABLE activities ADD COLUMN time_to TEXT;');
  // place, crew, weather, rating, notes and pin per activity (1.0.17): each
  // activity takes its day's values once – the notes only the first one
  if (!actCols.includes('location') || fromSki) {
    db.transaction(() => {
      if (!actCols.includes('location') && !fromSki) {
        for (const c of ['location TEXT', 'squad TEXT', 'weather TEXT', 'rating INTEGER', 'notes TEXT', 'lat REAL', 'lon REAL', 'coord_source TEXT']) db.exec(`ALTER TABLE activities ADD COLUMN ${c}`);
      }
      const n = db.prepare(`UPDATE activities SET
          location = (SELECT NULLIF(trim(d.location), '') FROM days d WHERE d.id = activities.day_id),
          squad = (SELECT d.squad FROM days d WHERE d.id = activities.day_id),
          weather = (SELECT d.weather FROM days d WHERE d.id = activities.day_id),
          rating = (SELECT d.rating FROM days d WHERE d.id = activities.day_id),
          lat = (SELECT d.lat FROM days d WHERE d.id = activities.day_id),
          lon = (SELECT d.lon FROM days d WHERE d.id = activities.day_id),
          coord_source = (SELECT d.coord_source FROM days d WHERE d.id = activities.day_id)`).run().changes;
      db.exec(`UPDATE activities SET notes = (SELECT d.notes FROM days d WHERE d.id = activities.day_id)
        WHERE id IN (SELECT (SELECT a2.id FROM activities a2 WHERE a2.day_id = d.id ORDER BY a2.position, a2.id LIMIT 1) FROM days d)`);
      if (n) console.log(`[db] place, crew, weather, rating, notes and pin moved to ${n} activities`);
    })();
  }
  for (const [fromSport, fromType, toSport, toType] of MOVED_TYPES) {
    const n = db.prepare('UPDATE activities SET sport = ?, type = ? WHERE sport = ? AND type = ?').run(toSport, toType, fromSport, fromType).changes;
    if (n) console.log(`[db] moved ${n} activities from ${fromSport}:${fromType} to ${toSport}:${toType}`);
    // training goals and gear defaults name types too
    db.prepare('UPDATE training_goals SET sport = ?, type = ? WHERE sport = ? AND type = ?').run(toSport, toType, fromSport, fromType);
    const from = `${fromSport}:${fromType}`, to = `${toSport}:${toType}`;
    for (const g of db.prepare('SELECT id, defaults FROM gear WHERE defaults LIKE ?').all(`%"${from}"%`)) {
      let list; try { list = JSON.parse(g.defaults); } catch { continue; }
      if (!Array.isArray(list)) continue;
      db.prepare('UPDATE gear SET defaults = ? WHERE id = ?').run(JSON.stringify([...new Set(list.map((k) => (k === from ? to : k)))]), g.id);
    }
  }
}
migrate();

module.exports = { db, DATA_DIR, TRACK_DIR, migrate };
