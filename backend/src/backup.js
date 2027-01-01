// Backups of the data volume, made by the backend itself: a nightly run at
// BACKUP_TIME, and "Jetzt sichern" under Mehr → Backups (routes/backups.js).
//
// Each backup is one uncompressed tar in BACKUP_DIR (restore steps:
// docs/DEPLOYMENT.md → Data and backups):
//   ./backup.db   a consistent snapshot of app.db, taken by SQLite itself
//                 (better-sqlite3's backup API — copying app.db while the
//                 server writes could give a database and WAL that don't match)
//   ./tracks/…    the original .fit/.gpx files
// The snapshot is taken first and the files read second, so every track the
// database knows is in the archive (a track file is written once on upload
// and never changed; a file without a database row is harmless).
//
// BACKUP_DIR must be a different volume / host folder than DATA_DIR,
// otherwise the backups would end up inside each other and on the same disk
// anyway. Without BACKUP_DIR backups are unavailable.
//
// Optional on top of that: an admin switches them on or off under
// Mehr → Backups (settings.backups_enabled, off by default). Off means no nightly run
// and no "Back up now"; archives already made stay where they are.
//
// Independent of all that, "Backup herunterladen" (streamArchive) builds the
// same archive on the fly and streams it straight to the admin's browser:
// nothing is written on the server except the short-lived snapshot, so it
// works without BACKUP_DIR too.
//
// The tar is written by hand (ustar, see writeHeader): no new dependency,
// and the format is a fixed 512-byte header per entry plus the data padded
// to 512 bytes.

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const os = require('node:os');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { db, DATA_DIR: DB_DATA_DIR } = require('./db');

const DATA_DIR = path.resolve(DB_DATA_DIR);
const RAW_DIR = (process.env.BACKUP_DIR || '').trim();
const DIR = RAW_DIR ? path.resolve(RAW_DIR) : null;

// "HH:MM" in the server's time zone (TZ), or "off" for manual backups only.
const RAW_TIME = (process.env.BACKUP_TIME || '03:30').trim().toLowerCase();
const KEEP_DAYS = (() => {
  const n = Number(process.env.BACKUP_KEEP_DAYS || 14);
  return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 14;
})();

const NAME_RE = /^outdoor-days-diary-\d{4}-\d{2}-\d{2}_\d{6}\.tar$/;
const STATUS_FILE = 'last-run.json';
// Left behind by a run that was cut off (container stopped mid-backup).
const LEFTOVER_RE = /^(outdoor-days-diary-.*\.tar\.tmp|\.snapshot-[0-9a-f]+\.db(-journal|-wal|-shm)?)$/;
// Never put into the archive: the live database (the snapshot stands in for
// it), a manual snapshot (docs), and unfinished files.
// tmp/ holds only transient files (Strava uploads waiting for their import,
// a restore in progress) – up to a gigabyte that no backup needs.
const SKIP_IN_DATA = new Set(['app.db', 'app.db-wal', 'app.db-shm', 'backup.db', 'tmp']);

function parseTime(raw) {
  if (raw === 'off') return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return undefined;
  return { hour: Number(m[1]), minute: Number(m[2]) };
}

function insideOf(child, parent) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// Why backups are off despite BACKUP_DIR being set (shown under Mehr → Backups).
let configError = null;
const schedule = parseTime(RAW_TIME);
if (DIR && (insideOf(DIR, DATA_DIR) || insideOf(DATA_DIR, DIR))) {
  configError = `BACKUP_DIR (${DIR}) must not be inside the data folder (${DATA_DIR}) or contain it — use a separate volume or host folder`;
} else if (DIR && schedule === undefined) {
  configError = `BACKUP_TIME must be HH:MM (24-hour) or "off", not "${RAW_TIME}"`;
}
// The folder is usable; whether backups actually run is the admin's switch.
const available = Boolean(DIR) && !configError;

const SETTING = 'backups_enabled';
function isEnabled() {
  if (!available) return false;
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(SETTING);
  return Boolean(row && row.value === '1');
}

// ---- State ----

let running = null; // { startedAt, bytes } while a backup runs
let lastRun = null; // { startedAt, finishedAt, ok, trigger, file?, size?, error? }
let nextRunAt = null;
let timer = null;

function stamp(d) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// ---- tar (ustar) ----

const BLOCK = 512;
const ZEROS = Buffer.alloc(BLOCK);
const pad = (size) => (BLOCK - (size % BLOCK)) % BLOCK;

// Numeric header field: octal, NUL-terminated. Sizes past what fits (8 GiB
// for the 12-byte size field) use the base-256 form GNU tar and every
// modern tar read: high bit set, big-endian binary.
function writeNumber(buf, offset, length, value) {
  const octal = Math.floor(value).toString(8);
  if (octal.length < length) {
    buf.write(octal.padStart(length - 1, '0') + '\0', offset, length, 'ascii');
    return;
  }
  let v = BigInt(Math.floor(value));
  for (let i = length - 1; i > 0; i--) {
    buf[offset + i] = Number(v & 0xffn);
    v >>= 8n;
  }
  buf[offset] = 0x80;
}

// Ustar keeps names up to 100 bytes, or up to 255 when split at a "/" into
// prefix (155) + name (100). Our paths are short ("./tracks/12.fit").
function splitName(name) {
  if (Buffer.byteLength(name) <= 100) return { name, prefix: '' };
  for (let i = name.length - 1; i > 0; i--) {
    if (name[i] !== '/') continue;
    const prefix = name.slice(0, i);
    const rest = name.slice(i + 1);
    if (Buffer.byteLength(prefix) <= 155 && Buffer.byteLength(rest) <= 100 && rest) return { name: rest, prefix };
  }
  throw new Error(`path too long for the archive: ${name}`);
}

function header({ name, size = 0, mtime, dir = false }) {
  const h = Buffer.alloc(BLOCK);
  const parts = splitName(dir && !name.endsWith('/') ? name + '/' : name);
  h.write(parts.name, 0, 100, 'utf8');
  writeNumber(h, 100, 8, dir ? 0o755 : 0o644);
  writeNumber(h, 108, 8, 1000); // uid/gid of `node` in the image
  writeNumber(h, 116, 8, 1000);
  writeNumber(h, 124, 12, size);
  writeNumber(h, 136, 12, mtime.getTime() / 1000);
  h.write('        ', 148, 8, 'ascii'); // checksum is computed with spaces here
  h.write(dir ? '5' : '0', 156, 1, 'ascii');
  h.write('ustar\u000000', 257, 8, 'ascii');
  h.write('node', 265, 32, 'ascii');
  h.write('node', 297, 32, 'ascii');
  h.write(parts.prefix, 345, 155, 'utf8');
  let sum = 0;
  for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'ascii');
  return h;
}

// One regular file: header, contents, padding. The file is opened first and
// read through that handle, so a track deleted meanwhile is either skipped
// (gone before opening) or still read in full (Linux keeps it until closed).
async function* fileEntry(name, filePath) {
  let fh;
  try {
    fh = await fsp.open(filePath, 'r');
  } catch (e) {
    if (e.code === 'ENOENT') return;
    throw e;
  }
  try {
    const st = await fh.stat();
    yield header({ name, size: st.size, mtime: st.mtime });
    let left = st.size;
    const buf = Buffer.allocUnsafe(1024 * 1024);
    while (left > 0) {
      const { bytesRead } = await fh.read(buf, 0, Math.min(buf.length, left), null);
      if (bytesRead === 0) break; // shrank meanwhile (shouldn't happen): fill below
      left -= bytesRead;
      yield Buffer.from(buf.subarray(0, bytesRead));
    }
    if (left > 0) yield Buffer.alloc(left);
    const p = pad(st.size);
    if (p) yield ZEROS.subarray(0, p);
  } finally {
    await fh.close();
  }
}

// Everything in DATA_DIR except the live database and unfinished files,
// directories before their contents, in a stable order.
async function* dataEntries(dir, prefix) {
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch (e) {
    if (e.code === 'ENOENT') return; // removed meanwhile
    throw e;
  }
  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const ent of entries) {
    if (prefix === '.' && SKIP_IN_DATA.has(ent.name)) continue;
    if (ent.name.endsWith('.part')) continue;
    const full = path.join(dir, ent.name);
    const name = `${prefix}/${ent.name}`;
    if (ent.isDirectory()) {
      let st;
      try {
        st = await fsp.stat(full);
      } catch (e) {
        if (e.code === 'ENOENT') continue;
        throw e;
      }
      yield header({ name, mtime: st.mtime, dir: true });
      yield* dataEntries(full, name);
    } else if (ent.isFile()) {
      yield* fileEntry(name, full);
    }
  }
}

// Passes the archive through, counting bytes for the progress line.
async function* counted(chunks) {
  for await (const chunk of chunks) {
    running.bytes += chunk.length;
    yield chunk;
  }
}

async function* archive(snapshotPath) {
  yield* fileEntry('./backup.db', snapshotPath);
  yield* dataEntries(DATA_DIR, '.');
  yield ZEROS;
  yield ZEROS;
}

// ---- Running a backup ----

async function saveStatus() {
  try {
    await fsp.writeFile(path.join(DIR, STATUS_FILE), JSON.stringify(lastRun, null, 2));
  } catch (e) {
    console.warn(`[backup] could not save ${STATUS_FILE}: ${e.message}`);
  }
}

/**
 * Cheap "did anything change": size and time of the database files and the
 * tracks folder. A nightly run with the same fingerprint as the last good
 * backup is skipped – on a Raspberry Pi that saves writing the whole archive
 * (hundreds of MB with many tracks) to the SD card every night for nothing.
 */
async function fingerprint() {
  const parts = [];
  for (const f of ['app.db', 'app.db-wal', 'tracks']) {
    try { const s = await fsp.stat(path.join(DATA_DIR, f)); parts.push(`${f}:${s.size}:${Math.round(s.mtimeMs)}`); } catch { parts.push(`${f}:-`); }
  }
  return parts.join('|');
}

async function runBackup(trigger) {
  const startedAt = new Date();
  const name = `outdoor-days-diary-${stamp(startedAt)}.tar`;
  const out = path.join(DIR, name);
  const tmp = out + '.tmp';
  const snapshot = path.join(DIR, `.snapshot-${crypto.randomBytes(6).toString('hex')}.db`);
  running = { startedAt: startedAt.toISOString(), trigger, bytes: 0 };
  try {
    await fsp.mkdir(DIR, { recursive: true });
    const fp = await fingerprint();
    // 1. The database, by SQLite (pages copied in steps; the server keeps working).
    await db.backup(snapshot);
    // 2. Snapshot + track files into the archive, under a temporary name.
    await pipeline(Readable.from(counted(archive(snapshot))), fs.createWriteStream(tmp, { flags: 'wx' }));
    await fsp.rename(tmp, out);
    const { size } = await fsp.stat(out);
    lastRun = { startedAt: running.startedAt, finishedAt: new Date().toISOString(), trigger, ok: true, file: name, size, fingerprint: fp };
    console.log(`[backup] wrote ${name} (${(size / 1024 / 1024).toFixed(1)} MB)`);
  } catch (e) {
    lastRun = { startedAt: running.startedAt, finishedAt: new Date().toISOString(), trigger, ok: false, error: e.message };
    console.error(`[backup] failed: ${e.stack || e.message}`);
    await fsp.rm(tmp, { force: true }).catch(() => {});
  } finally {
    for (const f of [snapshot, snapshot + '-journal', snapshot + '-wal', snapshot + '-shm']) {
      await fsp.rm(f, { force: true }).catch(() => {});
    }
    running = null;
  }
  // Old archives only go once a new one is there.
  if (lastRun.ok) await prune().catch((e) => console.warn(`[backup] tidying up: ${e.message}`));
  await saveStatus();
  return lastRun;
}

/** Starts a backup unless one is running. Returns false if one was. */
function start(trigger = 'manual') {
  if (!isEnabled() || running) return false;
  runBackup(trigger);
  return true;
}

// Archives older than KEEP_DAYS go — except the newest, so a long outage
// (or a broken schedule) never leaves you with none.
async function prune() {
  const list = await listArchives();
  const cutoff = Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000;
  for (const a of list.slice(1)) {
    if (new Date(a.createdAt).getTime() < cutoff) {
      await fsp.rm(path.join(DIR, a.name), { force: true });
      console.log(`[backup] deleted ${a.name} (older than ${KEEP_DAYS} days)`);
    }
  }
}

/** Archives in BACKUP_DIR, newest first. */
async function listArchives() {
  if (!available) return [];
  let names;
  try {
    names = await fsp.readdir(DIR);
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  const list = [];
  for (const name of names.filter((n) => NAME_RE.test(n))) {
    try {
      const st = await fsp.stat(path.join(DIR, name));
      if (st.isFile()) list.push({ name, size: st.size, createdAt: st.mtime.toISOString() });
    } catch {}
  }
  return list.sort((a, b) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0));
}

/** Absolute path of an archive by its name, or null for anything else. */
function archivePath(name) {
  if (!available || typeof name !== 'string' || !NAME_RE.test(name)) return null;
  return path.join(DIR, name);
}

async function freeBytes() {
  try {
    const s = await fsp.statfs(DIR);
    return s.bavail * s.bsize;
  } catch {
    return null;
  }
}

async function status() {
  if (!available) return { available: false, enabled: false, configured: Boolean(DIR), error: configError };
  if (!isEnabled()) return { available: true, enabled: false, dir: DIR, running };
  return {
    available: true,
    enabled: true,
    dir: DIR,
    time: schedule ? RAW_TIME.padStart(5, '0') : null,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    keepDays: KEEP_DAYS,
    nextRunAt: nextRunAt && nextRunAt.toISOString(),
    running,
    lastRun,
    archives: await listArchives(),
    freeBytes: await freeBytes(),
  };
}

// ---- Schedule ----

// Next HH:MM in local time (TZ), recomputed after every run so a change to
// or from daylight saving time doesn't shift it.
function scheduleNext() {
  clearTimeout(timer);
  nextRunAt = null;
  if (!schedule || !isEnabled()) return;
  const now = new Date();
  const next = new Date(now);
  next.setHours(schedule.hour, schedule.minute, 0, 0);
  if (next <= now) next.setDate(next.getDate() + 1);
  nextRunAt = next;
  timer = setTimeout(async () => {
    if (!isEnabled()) return; // switched off meanwhile
    if (running) console.warn('[backup] skipped the nightly run: a backup is still running');
    else if (lastRun?.ok && lastRun.fingerprint && lastRun.fingerprint === await fingerprint()
      && (await listArchives().catch(() => [])).some((a) => a.name === lastRun.file)) {
      console.log(`[backup] nothing changed since ${lastRun.file} – skipped the nightly run`);
    } else await runBackup('schedule');
    scheduleNext();
  }, next - now);
  timer.unref();
}

async function init() {
  if (configError) {
    console.error(`[backup] off: ${configError}`);
    return;
  }
  if (!available) return;
  try {
    await fsp.mkdir(DIR, { recursive: true });
    for (const name of await fsp.readdir(DIR)) {
      if (LEFTOVER_RE.test(name)) await fsp.rm(path.join(DIR, name), { force: true });
    }
    lastRun = JSON.parse(await fsp.readFile(path.join(DIR, STATUS_FILE), 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn(`[backup] BACKUP_DIR ${DIR}: ${e.message}`);
  }
  scheduleNext();
  console.log(
    `[backup] ${isEnabled() ? 'on' : 'off (switch it on under Mehr → Backups)'}: to ${DIR}, ${schedule ? `every night at ${RAW_TIME} (${Intl.DateTimeFormat().resolvedOptions().timeZone})` : 'manual only'}, keeping ${KEEP_DAYS} days`,
  );
}

/** The switch under Mehr → Backups. A backup already running finishes either way. */
function setEnabled(on) {
  if (!available) return false;
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(SETTING, on ? '1' : '0');
  scheduleNext();
  console.log(`[backup] switched ${on ? 'on' : 'off'} under Mehr → Backups`);
  return true;
}

/** File name for an archive made now – the same pattern as the stored ones. */
const archiveName = (d = new Date()) => `outdoor-days-diary-${stamp(d)}.tar`;

/**
 * "Backup herunterladen": the archive built on the fly and piped into `out`
 * (the HTTP response). The snapshot goes to the system temp folder, not
 * DATA_DIR, and is removed afterwards; rejects if the client goes away.
 */
async function streamArchive(out) {
  const snapshot = path.join(os.tmpdir(), `odd-snapshot-${crypto.randomBytes(6).toString('hex')}.db`);
  try {
    await db.backup(snapshot);
    await pipeline(Readable.from(archive(snapshot)), out);
  } finally {
    await fsp.rm(snapshot, { force: true });
  }
}

module.exports = { available, isEnabled, setEnabled, init, start, status, archivePath, listArchives, archiveName, streamArchive };
