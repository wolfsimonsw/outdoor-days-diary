// Restoring a backup archive (backup.js) through the app, on a fresh start:
// only while there is no account yet (the login page offers it next to
// "create the first account"), so it can never overwrite someone's data.
//
// Steps (POST /api/auth/restore, the tar as raw body):
// 1. the upload is streamed to DATA_DIR/tmp (never held in memory);
// 2. the tar is read entry by entry: ./backup.db goes to a temporary file,
//    ./tracks/<id>.<format> into a staging folder; everything else in the
//    archive (old uploads in tmp/ …) is ignored;
// 3. the database is checked before anything changes: SQLite's
//    integrity_check, and at least one account in it;
// 4. the snapshot is copied into the live app.db with SQLite's backup API
//    (the open connection sees the new contents at once), the tracks folder
//    is replaced, and db.migrate() brings an older version – or a Ski Season
//    Stats backup – to the current schema, as a restart would.
// Logins (sessions) in the backup stay valid.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const Database = require('better-sqlite3');
const { db, DATA_DIR, TRACK_DIR, migrate } = require('./db');

const TMP_DIR = path.join(DATA_DIR, 'tmp');
const MAX_UPLOAD = Number(process.env.RESTORE_MAX_BYTES) || 20 * 1024 ** 3; // 20 GB
const TRACK_RE = /^\d+\.(fit|gpx|igc|tcx)$/;

class RestoreError extends Error {
  constructor(message, code = 'bad_backup') { super(message); this.code = code; }
}

let busy = false;
const isBusy = () => busy;
const userCount = () => db.prepare('SELECT COUNT(*) AS n FROM users').get().n;

/** Streams the request body to `file`; resolves to its size. */
function saveUpload(req, file) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let failed = false;
    const out = fs.createWriteStream(file);
    const fail = (err) => {
      if (failed) return;
      failed = true;
      req.unpipe(out);
      out.destroy();
      fs.rm(file, { force: true }, () => reject(err));
    };
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_UPLOAD) {
        const err = new Error('File too large');
        err.type = 'entity.too.large';
        req.resume();
        fail(err);
      }
    });
    req.on('error', fail);
    out.on('error', fail);
    out.on('finish', () => { if (!failed) resolve(size); });
    req.pipe(out);
  });
}

// ---- tar reading (ustar, as backup.js writes it; also GNU long names and
// pax headers, in case an archive was repacked with the tar command) ----

const BLOCK = 512;

function readNumber(h, offset, length) {
  if (h[offset] & 0x80) { // base-256 (sizes over 8 GiB)
    let v = 0n;
    for (let i = offset + 1; i < offset + length; i++) v = (v << 8n) | BigInt(h[i]);
    return Number(v);
  }
  const s = h.toString('ascii', offset, offset + length).replace(/\0.*$/s, '').trim();
  return s ? parseInt(s, 8) : 0;
}

const cString = (h, offset, length) => h.toString('utf8', offset, offset + length).replace(/\0.*$/s, '');

/** Calls onEntry({ name, type, size, copyTo(path), read() }) for every entry of the tar file. */
function walkTar(file, onEntry) {
  const fd = fs.openSync(file, 'r');
  try {
    const { size: total } = fs.fstatSync(fd);
    const h = Buffer.alloc(BLOCK);
    let pos = 0;
    let longName = null;
    while (pos + BLOCK <= total) {
      fs.readSync(fd, h, 0, BLOCK, pos);
      if (h.every((b) => b === 0)) break; // end of archive
      // checksum: header bytes summed with the checksum field as spaces
      let sum = 0;
      for (let i = 0; i < BLOCK; i++) sum += i >= 148 && i < 156 ? 32 : h[i];
      if (sum !== readNumber(h, 148, 8)) throw new RestoreError('Not a backup archive (no tar header)');
      const size = readNumber(h, 124, 12);
      const type = String.fromCharCode(h[156] || 48); // '0' file, '5' dir, 'L' GNU long name, 'x'/'g' pax
      const prefix = h.toString('ascii', 257, 262) === 'ustar' ? cString(h, 345, 155) : '';
      let name = longName || (prefix ? `${prefix}/${cString(h, 0, 100)}` : cString(h, 0, 100));
      longName = null;
      const dataPos = pos + BLOCK;
      if (dataPos + size > total) throw new RestoreError('The backup archive is incomplete (cut off)');
      const read = () => {
        const b = Buffer.alloc(size);
        if (size) fs.readSync(fd, b, 0, size, dataPos);
        return b;
      };
      if (type === 'L') longName = read().toString('utf8').replace(/\0.*$/s, '');
      else if (type === 'x') {
        const m = /\d+ path=([^\n]*)\n/.exec(read().toString('utf8'));
        if (m) longName = m[1];
      } else if (type !== 'g') {
        name = name.replace(/^(\.\/)+/, '').replace(/^\/+/, '');
        onEntry({
          name, type, size, read,
          copyTo(dest) {
            const out = fs.openSync(dest, 'w');
            try {
              const buf = Buffer.allocUnsafe(1024 * 1024);
              let done = 0;
              while (done < size) {
                const n = fs.readSync(fd, buf, 0, Math.min(buf.length, size - done), dataPos + done);
                if (!n) throw new RestoreError('The backup archive is incomplete (cut off)');
                fs.writeSync(out, buf, 0, n);
                done += n;
              }
            } finally { fs.closeSync(out); }
          },
        });
      }
      pos = dataPos + size + ((BLOCK - (size % BLOCK)) % BLOCK);
    }
  } finally {
    fs.closeSync(fd);
  }
}

/** Unpacks into staging and checks the database. Returns { dbFile, trackDir, tracks, users }. */
function unpack(tarFile, stage) {
  const dbFile = `${stage}.db`;
  const trackDir = `${stage}-tracks`;
  fs.mkdirSync(trackDir, { recursive: true });
  let haveDb = false;
  let tracks = 0;
  walkTar(tarFile, (e) => {
    if (e.type !== '0' && e.type !== '\0' && e.type !== '7') return;
    if (e.name === 'backup.db') { e.copyTo(dbFile); haveDb = true; return; }
    const m = /^tracks\/([^/]+)$/.exec(e.name);
    if (m && TRACK_RE.test(m[1])) { e.copyTo(path.join(trackDir, m[1])); tracks++; }
  });
  if (!haveDb) throw new RestoreError('No backup.db in the archive – is this a backup from this app?');
  let check;
  try {
    check = new Database(dbFile, { readonly: true, fileMustExist: true });
  } catch {
    throw new RestoreError('backup.db is not a database');
  }
  try {
    let ok;
    try { ok = check.pragma('integrity_check', { simple: true }); } catch { ok = 'not a database'; }
    if (ok !== 'ok') throw new RestoreError(`backup.db is damaged (${ok})`);
    let users;
    try { users = check.prepare('SELECT COUNT(*) AS n FROM users').get().n; } catch { users = 0; }
    if (!users) throw new RestoreError('backup.db has no accounts – is this a backup from this app?');
    return { dbFile, trackDir, tracks, users };
  } finally {
    check.close();
  }
}

/**
 * Restores an uploaded archive. Only on a fresh start (no accounts);
 * throws RestoreError with code 'not_fresh' | 'busy' | 'bad_backup'.
 */
async function restoreUpload(req) {
  if (busy) throw new RestoreError('A restore is already running', 'busy');
  if (userCount() > 0) throw new RestoreError('Restore is only possible before the first account exists', 'not_fresh');
  busy = true;
  fs.mkdirSync(TMP_DIR, { recursive: true });
  const stage = path.join(TMP_DIR, `restore-${crypto.randomBytes(8).toString('hex')}`);
  const tarFile = `${stage}.tar`;
  let staged = null;
  try {
    const size = await saveUpload(req, tarFile);
    if (!size) throw new RestoreError('Empty upload', 'empty');
    staged = unpack(tarFile, stage);
    // someone may have created an account meanwhile: then nothing is touched
    if (userCount() > 0) throw new RestoreError('Restore is only possible before the first account exists', 'not_fresh');

    const src = new Database(staged.dbFile, { readonly: true, fileMustExist: true });
    try {
      await src.backup(path.join(DATA_DIR, 'app.db'));
    } finally {
      src.close();
    }
    for (const f of fs.readdirSync(TRACK_DIR)) fs.rmSync(path.join(TRACK_DIR, f), { force: true, recursive: true });
    for (const f of fs.readdirSync(staged.trackDir)) fs.renameSync(path.join(staged.trackDir, f), path.join(TRACK_DIR, f));
    db.pragma('foreign_keys = ON');
    migrate();
    const days = db.prepare('SELECT COUNT(*) AS n FROM days').get().n;
    const missing = db.prepare('SELECT id, format FROM tracks').all().filter((t) => !fs.existsSync(path.join(TRACK_DIR, `${t.id}.${t.format}`))).length;
    console.log(`[restore] restored ${staged.users} accounts, ${days} days, ${staged.tracks} track files`);
    return { users: staged.users, days, tracks: staged.tracks, missingTrackFiles: missing };
  } finally {
    busy = false;
    for (const p of [tarFile, `${stage}.db`, `${stage}.db-journal`, `${stage}.db-wal`, `${stage}.db-shm`, `${stage}-tracks`]) fs.rmSync(p, { force: true, recursive: true });
  }
}

module.exports = { restoreUpload, RestoreError, isBusy, walkTar };
