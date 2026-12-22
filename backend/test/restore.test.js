// Restoring a backup on a fresh start (POST /api/auth/restore): a real
// archive made by backup.js in a child process, restored into a fresh data
// folder through the route; plus an old Ski Season Stats backup, and the
// cases that must not touch anything.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-restore-'));
const SRC_DATA = path.join(root, 'src-data');
const SRC_BACKUPS = path.join(root, 'src-backups');

// 1. Some data and a real backup of it, in another process (own DATA_DIR).
execFileSync(process.execPath, ['-e', `
  const fs = require('fs');
  const path = require('path');
  const bcrypt = require('bcryptjs');
  const { db, TRACK_DIR } = require('./src/db');
  const store = require('./src/days-store');
  const backup = require('./src/backup');
  const uid = db.prepare("INSERT INTO users (username, password_hash, role) VALUES ('anna', ?, 'admin')").run(bcrypt.hashSync('secret123', 4)).lastInsertRowid;
  const dayId = store.createDay(uid, store.normalizeDay({ date: '2026-02-14', location: 'Kühtai' }), [store.normalizeActivity({ sport: 'ski', type: 'tour', vertical_m: 900 })]);
  const actId = db.prepare('SELECT id FROM activities WHERE day_id = ?').get(dayId).id;
  const t = db.prepare("INSERT INTO tracks (user_id, activity_id, day_id, filename, format, summary, points, preview, bbox) VALUES (?, ?, ?, 'tour.gpx', 'gpx', '{}', '[]', '[]', '[0,0,0,0]')").run(uid, actId, dayId).lastInsertRowid;
  fs.writeFileSync(path.join(TRACK_DIR, t + '.gpx'), '<gpx>tour</gpx>');
  backup.setEnabled(true);
  backup.start('manual');
  const wait = setInterval(async () => {
    const list = await backup.listArchives();
    if (list.length) { clearInterval(wait); process.exit(0); }
  }, 50);
`], { cwd: path.join(__dirname, '..'), env: { ...process.env, DATA_DIR: SRC_DATA, BACKUP_DIR: SRC_BACKUPS, BACKUP_TIME: 'off' }, stdio: 'pipe' });
const ARCHIVE = path.join(SRC_BACKUPS, fs.readdirSync(SRC_BACKUPS).find((f) => f.endsWith('.tar')));

// 2. This process: a fresh data folder and the real routes.
process.env.DATA_DIR = path.join(root, 'fresh');
const express = require('express');
const { db, TRACK_DIR } = require('../src/db');

let base; let server;
test.before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', require('../src/routes/auth'));
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

const send = (p, body, type = 'application/octet-stream') => fetch(base + p, { method: 'POST', headers: { 'Content-Type': type }, body })
  .then(async (r) => ({ status: r.status, body: await r.json() }));

/** A minimal ustar archive (for archives the app did not write). */
function tar(entries) {
  const blocks = [];
  for (const [name, data] of entries) {
    const h = Buffer.alloc(512);
    h.write(name, 0, 100);
    h.write('0000644\0', 100); h.write('0001750\0', 108); h.write('0001750\0', 116);
    h.write(data.length.toString(8).padStart(11, '0') + '\0', 124);
    h.write('00000000000\0', 136);
    h.write('        ', 148); h.write('0', 156); h.write('ustar\u000000', 257);
    let sum = 0; for (const b of h) sum += b;
    h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    blocks.push(h, data, Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  return Buffer.concat([...blocks, Buffer.alloc(1024)]);
}

test('broken uploads are refused and change nothing', async () => {
  const notTar = await send('/api/auth/restore', Buffer.from('hello'));
  assert.strictEqual(notTar.status, 400);
  const noDb = await send('/api/auth/restore', tar([['./tracks/1.gpx', Buffer.from('<gpx/>')]]));
  assert.strictEqual(noDb.status, 400);
  assert.match(noDb.body.error, /backup\.db/);
  const badDb = await send('/api/auth/restore', tar([['./backup.db', Buffer.from('SQLite format 3\0 but not really')]]));
  assert.strictEqual(badDb.status, 400);
  const traversal = await send('/api/auth/restore', tar([['../../evil.db', Buffer.from('x')]]));
  assert.strictEqual(traversal.status, 400);
  assert.strictEqual(fs.existsSync(path.join(root, 'evil.db')), false);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM users').get().n, 0);
  assert.deepStrictEqual(fs.readdirSync(path.join(process.env.DATA_DIR, 'tmp')), []);
});

test('a backup restores on a fresh start, and only then', async () => {
  const r = await send('/api/auth/restore', fs.readFileSync(ARCHIVE));
  assert.strictEqual(r.status, 200, JSON.stringify(r.body));
  assert.deepStrictEqual(r.body, { users: 1, days: 1, tracks: 1, missingTrackFiles: 0 });
  // nothing left behind (the snapshot is in WAL mode: checking it makes -wal/-shm files)
  assert.deepStrictEqual(fs.readdirSync(path.join(process.env.DATA_DIR, 'tmp')), []);
  // the live connection sees it at once
  const day = db.prepare('SELECT * FROM days').get();
  assert.strictEqual(day.location, 'Kühtai');
  assert.strictEqual(db.prepare('SELECT vertical_m FROM activities').get().vertical_m, 900);
  const t = db.prepare('SELECT id, format FROM tracks').get();
  assert.strictEqual(fs.readFileSync(path.join(TRACK_DIR, `${t.id}.${t.format}`), 'utf8'), '<gpx>tour</gpx>');
  // the account from the backup can log in; nobody can bootstrap any more
  const login = await send('/api/auth/login', JSON.stringify({ username: 'anna', password: 'secret123' }), 'application/json');
  assert.strictEqual(login.status, 200);
  const status = await fetch(`${base}/api/auth/status`).then((x) => x.json());
  assert.strictEqual(status.needsBootstrap, false);
  // a second restore would overwrite real data: refused
  const again = await send('/api/auth/restore', fs.readFileSync(ARCHIVE));
  assert.strictEqual(again.status, 409);
  assert.strictEqual(again.body.code, 'not_fresh');
});

test('an old Ski Season Stats backup is converted', () => {
  const Database = require('better-sqlite3');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-restore-ski-'));
  const oldDb = path.join(dir, 'old.db');
  const old = new Database(oldDb);
  old.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE COLLATE NOCASE, password_hash TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'user', created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at TEXT NOT NULL DEFAULT (datetime('now')), expires_at TEXT NOT NULL);
    CREATE TABLE days (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, type TEXT NOT NULL, date TEXT, date_precision TEXT NOT NULL DEFAULT 'day', season TEXT NOT NULL, location TEXT NOT NULL DEFAULT '', conditions TEXT, squad TEXT, weather TEXT, avy TEXT, vertical_m INTEGER, pass TEXT, ticket_price TEXT, day_count INTEGER NOT NULL DEFAULT 1, notes TEXT, rating INTEGER, lat REAL, lon REAL, coord_source TEXT, source TEXT NOT NULL DEFAULT 'manual', sort_key INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE tracks (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, day_id INTEGER REFERENCES days(id) ON DELETE CASCADE, filename TEXT NOT NULL, format TEXT NOT NULL, summary TEXT NOT NULL, points TEXT NOT NULL, preview TEXT NOT NULL, bbox TEXT NOT NULL, start_time TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    INSERT INTO users (username, password_hash, role) VALUES ('ben', 'x', 'admin');
    INSERT INTO days (user_id, type, date, season, location, avy, vertical_m) VALUES (1, 'tour', '2025-01-20', '2024/25', 'Glungezer', '2', 1200);
  `);
  old.close();
  fs.writeFileSync(path.join(dir, 'old.tar'), tar([['./backup.db', fs.readFileSync(oldDb)]]));
  // run in a child: this process already restored (not fresh any more)
  const out = execFileSync(process.execPath, ['-e', `
    const { restoreUpload } = require('./src/restore');
    const { Readable } = require('stream');
    const req = Readable.from([require('fs').readFileSync(process.argv[1])]);
    restoreUpload(req).then((r) => {
      const { db } = require('./src/db');
      const a = db.prepare('SELECT sport, type, vertical_m, details FROM activities').get();
      console.log(JSON.stringify({ r, a, year: db.prepare('SELECT year FROM days').get().year }));
    }).catch((e) => { console.error(e.message); process.exit(1); });
  `, path.join(dir, 'old.tar')], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, DATA_DIR: path.join(dir, 'fresh') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const { r, a, year } = JSON.parse(String(out).trim().split('\n').pop());
  assert.deepStrictEqual(r, { users: 1, days: 1, tracks: 0, missingTrackFiles: 0 });
  assert.deepStrictEqual({ sport: a.sport, type: a.type, vertical_m: a.vertical_m }, { sport: 'ski', type: 'tour', vertical_m: 1200 });
  assert.strictEqual(JSON.parse(a.details).avy, '2');
  assert.strictEqual(year, 2025);
});
