// Automatic import from Garmin Connect through Garmin's Personal API: each
// user creates a key for their own data in Garmin Connect (Settings ->
// Personal API Token, valid 30 days to a year) and enters it under Mehr.
// What this uses, as Garmin's own client (github.com/garmin/connect-personal-api-python)
// does it:
//   POST {base}/personalapitoken-service/personal-api/personal-api-key/token
//        Authorization: ApiKey <key>  -> the bearer token itself (a JWT, ~24 h)
//   GET  {base}/activitylist-service/activities/search/activities
//        ?start=&limit=&startDate=YYYY-MM-DD&endDate=YYYY-MM-DD  -> [activity summary]
//   GET  {base}/download-service/files/activity/{activityId}  -> ZIP with the original file
// Pull only (no webhooks), so a sync runs every GARMIN_SYNC_HOURS (default 6)
// and on "Jetzt synchronisieren". Rate limits are not published: one call
// at a time with a short pause, and a 429 ends the run until the next one.
//
// Each Garmin activity is looked at once: garmin_seen remembers the outcome
// (imported, already there, duplicate of a Strava/export track, indoor
// skipped, error), so the next run downloads only what is new.
const crypto = require('crypto');
const { db } = require('./db');
const { readZip } = require('./parsers/xlsx');
const { sportFromLabel } = require('./parsers/track');
const { TRACK_RE } = require('./parsers/export-scan');
const { createImporter, isIndoor } = require('./activity-import');

const BASE = () => (process.env.GARMIN_API_BASE || 'https://personal.connectapi.garmin.com').replace(/\/+$/, '');
const TOKEN_PATH = '/personalapitoken-service/personal-api/personal-api-key/token';
const LIST_PATH = '/activitylist-service/activities/search/activities';
const FILE_PATH = '/download-service/files/activity/';
const PAGE = 100;
const SYNC_HOURS = () => Math.max(1, Number(process.env.GARMIN_SYNC_HOURS) || 6);
const PAUSE_MS = () => (process.env.GARMIN_PAUSE_MS !== undefined ? Number(process.env.GARMIN_PAUSE_MS) : 500);
const OVERLAP_DAYS = 3; // look back a little: activities synced to Garmin late

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tokens = new Map(); // userId -> { token, exp (ms), keyHash }
const running = new Set();

class GarminError extends Error {
  constructor(code, message, status) { super(message); this.code = code; this.status = status; }
}

const hash = (k) => crypto.createHash('sha256').update(k).digest('hex');

async function call(url, opts = {}) {
  let res;
  try {
    res = await fetch(url, { ...opts, signal: AbortSignal.timeout(60000) });
  } catch (e) {
    throw new GarminError('unreachable', `Garmin not reachable: ${e.cause?.code || e.message}`);
  }
  if (res.status === 401 || res.status === 403) throw new GarminError('auth', `Garmin refused the key (${res.status})`, res.status);
  if (res.status === 429) throw new GarminError('rate_limited', 'Garmin rate limit reached', 429);
  return res;
}

/** The `exp` claim of a JWT in ms, or 23 h from now if there is none. */
function jwtExpiry(token) {
  try {
    const p = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    if (Number.isFinite(p.exp)) return p.exp * 1000;
  } catch { /* not a JWT */ }
  return Date.now() + 23 * 3600 * 1000;
}

/** A bearer token for the key (cached until an hour before it runs out). */
async function bearer(userId, apiKey, { force = false } = {}) {
  const c = tokens.get(userId);
  if (!force && c && c.keyHash === hash(apiKey) && c.exp - Date.now() > 3600 * 1000) return c.token;
  const res = await call(BASE() + TOKEN_PATH, { method: 'POST', headers: { Accept: '*/*', Authorization: `ApiKey ${apiKey}` } });
  if (!res.ok) throw new GarminError('http', `Garmin token request failed (${res.status})`, res.status);
  const token = (await res.text()).trim();
  if (!token) throw new GarminError('http', 'Garmin sent an empty token');
  tokens.set(userId, { token, exp: jwtExpiry(token), keyHash: hash(apiKey) });
  return token;
}

async function getJson(token, p, params) {
  const url = `${BASE()}${p}?${new URLSearchParams(params)}`;
  const res = await call(url, { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new GarminError('http', `Garmin ${p} failed (${res.status})`, res.status);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

/** The original file of an activity as { name, buf }, or null if it has none. */
async function downloadFile(token, activityId) {
  const res = await call(BASE() + FILE_PATH + encodeURIComponent(activityId), {
    headers: { Accept: 'application/zip, application/x-zip-compressed, application/octet-stream', Authorization: `Bearer ${token}` },
  });
  if (res.status === 404 || res.status === 204) return null; // e.g. a manual entry without a file
  if (!res.ok) throw new GarminError('http', `Garmin download failed (${res.status})`, res.status);
  const buf = Buffer.from(await res.arrayBuffer());
  if (!buf.length) return null;
  if (buf.readUInt32LE(0) !== 0x04034b50) return { name: `${activityId}.fit`, buf }; // not zipped
  const zip = readZip(buf);
  const name = zip.names().find((n) => TRACK_RE.test(n));
  return name ? { name: name.split('/').pop(), buf: zip.readBuffer(name) } : null;
}

/** "2026-01-10 08:00:00" (GMT) -> ISO, or null. */
const gmtIso = (s) => {
  const t = Date.parse(`${String(s || '').replace(' ', 'T')}Z`);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};
const ymd = (d) => d.toISOString().slice(0, 10);
const addDays = (date, n) => ymd(new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400000));

/** Every activity summary between two dates, oldest first. */
async function listActivities(token, from, to) {
  const all = [];
  for (let start = 0; start < 100000; start += PAGE) {
    const r = await getJson(token, LIST_PATH, { start, limit: PAGE, startDate: from, endDate: to });
    const page = Array.isArray(r) ? r : (r?.activityList || r?.activities || []);
    all.push(...page);
    if (page.length < PAGE) break;
    await sleep(PAUSE_MS());
  }
  return all.filter((a) => a && a.activityId != null)
    .sort((a, b) => String(a.startTimeGMT || a.startTimeLocal).localeCompare(String(b.startTimeGMT || b.startTimeLocal)));
}

function settingsRow(userId) {
  return db.prepare('SELECT * FROM garmin_sync WHERE user_id = ?').get(userId);
}

/**
 * One sync run for a user. Records its outcome in garmin_sync and returns
 * the report (or throws GarminError when it could not start).
 */
async function syncUser(userId) {
  if (running.has(userId)) return null;
  running.add(userId);
  const row = settingsRow(userId);
  const imp = createImporter(userId);
  const r = imp.report;
  r.checked = 0;
  const startedAt = new Date().toISOString();
  db.prepare('UPDATE garmin_sync SET last_run_at = ? WHERE user_id = ?').run(startedAt, userId);
  try {
    if (!row) throw new GarminError('not_configured', 'Garmin sync is not set up');
    const token = await bearer(userId, row.api_key);
    const today = ymd(new Date());
    const from = row.synced_until && row.synced_until > row.since ? addDays(row.synced_until, -OVERLAP_DAYS) : row.since;
    const to = addDays(today, 1); // the list filters by local date: tomorrow covers time zones ahead
    const list = await listActivities(token, from < row.since ? row.since : from, to);
    const seen = db.prepare('SELECT 1 FROM garmin_seen WHERE user_id = ? AND activity_id = ?');
    const remember = db.prepare('INSERT OR REPLACE INTO garmin_seen (user_id, activity_id, outcome) VALUES (?, ?, ?)');
    const has = db.prepare('SELECT 1 FROM activities WHERE user_id = ? AND external_id = ?');
    for (const a of list) {
      const id = String(a.activityId);
      if (seen.get(userId, id)) continue;
      r.checked++;
      if (has.get(userId, `garmin:${id}`)) { r.alreadyImported++; remember.run(userId, id, 'already'); continue; }
      const typeKey = a.activityType?.typeKey || a.activityType || '';
      const startIso = gmtIso(a.startTimeGMT);
      // decided without downloading: indoor (if not wanted) and tracks the user already has
      const guess = sportFromLabel(String(typeKey).replace(/_/g, ' '));
      if (!row.include_indoor && guess && isIndoor(guess)) { r.skipped++; remember.run(userId, id, 'skipped'); continue; }
      if (startIso && imp.startsNear(startIso)) { r.duplicates++; remember.run(userId, id, 'duplicate'); continue; }
      const file = await downloadFile(token, id);
      const outcome = imp.add({
        buf: file?.buf || null,
        filename: file?.name || `${id}.fit`,
        externalId: `garmin:${id}`,
        mapped: null,
        skipIndoor: !row.include_indoor,
        hint: `${String(typeKey).replace(/_/g, ' ')} ${a.activityName || ''}`.trim(),
        name: a.activityName || null,
        description: a.description || null,
        date: /^\d{4}-\d{2}-\d{2}/.test(a.startTimeLocal || '') ? a.startTimeLocal.slice(0, 10) : null,
        source: 'garmin',
        totals: {
          start: startIso,
          elapsed_s: a.elapsedDuration ?? a.duration,
          moving_s: a.movingDuration,
          distance_m: a.distance,
          ascent_m: a.elevationGain,
          label: String(typeKey).replace(/_/g, ' '),
        },
      });
      remember.run(userId, id, outcome);
      await sleep(PAUSE_MS());
    }
    db.prepare('UPDATE garmin_sync SET last_ok_at = ?, last_error = NULL, last_report = ?, synced_until = ? WHERE user_id = ?')
      .run(new Date().toISOString(), JSON.stringify(r), today, userId);
    return r;
  } catch (e) {
    const code = e instanceof GarminError ? e.code : 'internal';
    if (!(e instanceof GarminError)) console.error('[garmin]', e);
    else console.warn(`[garmin] user ${userId}: ${e.message}`);
    if (code === 'auth') tokens.delete(userId);
    db.prepare('UPDATE garmin_sync SET last_error = ?, last_report = ? WHERE user_id = ?').run(code, JSON.stringify(r), userId);
    r.error = code;
    return r;
  } finally {
    running.delete(userId);
  }
}

/** Starts a sync for every user whose last run is older than GARMIN_SYNC_HOURS. */
async function syncDue() {
  const due = new Date(Date.now() - SYNC_HOURS() * 3600 * 1000).toISOString();
  const rows = db.prepare('SELECT user_id FROM garmin_sync WHERE enabled = 1 AND (last_run_at IS NULL OR last_run_at < ?)').all(due);
  for (const { user_id: userId } of rows) {
    await syncUser(userId); // one user after the other: the rate limit is per app
  }
}

/** Checks a key by asking for a token (throws GarminError). */
async function checkKey(userId, apiKey) {
  await bearer(userId, apiKey, { force: true });
}

function status(userId) {
  const row = settingsRow(userId);
  if (!row) return { configured: false, running: running.has(userId) };
  let report = null;
  try { report = row.last_report ? JSON.parse(row.last_report) : null; } catch { /* ignore */ }
  return {
    configured: true,
    keyHint: `…${row.api_key.slice(-4)}`,
    since: row.since,
    includeIndoor: !!row.include_indoor,
    enabled: !!row.enabled,
    lastRunAt: row.last_run_at,
    lastOkAt: row.last_ok_at,
    lastError: row.last_error,
    lastReport: report,
    syncedUntil: row.synced_until,
    seen: db.prepare('SELECT COUNT(*) AS n FROM garmin_seen WHERE user_id = ?').get(userId).n,
    running: running.has(userId),
    intervalHours: SYNC_HOURS(),
  };
}

function forget(userId) {
  tokens.delete(userId);
}

module.exports = { syncUser, syncDue, checkKey, status, forget, GarminError, isRunning: (id) => running.has(id), _tokens: tokens };
