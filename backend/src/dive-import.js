// Dive log import (UDDF, Subsurface XML, FIT from dive computers; a ZIP of
// them too): POST /api/dives/import?mode=preview|import (routes/dives.js).
// Stateless like Skiline: the browser sends the file again to import.
//
// Each dive becomes an activity diving:<scuba|freedive|snorkel> on the day of
// its (local) date – the same day lookup as every other import; a date
// without a day gets a new one, source 'divelog'. external_id
// 'dive:<sha1(device | start)>' (a FIT file's own 'fit:<serial>:<created>')
// keeps a re-import from duplicating anything.
//
// The same dive logged twice: a dive starting within ±5 min of a diving
// activity of the user on that date (or with the same dive number) – e.g. the
// same dive from the Garmin sync – gets only that activity's EMPTY fields
// filled (and its profile, if it has none); nothing is overwritten. An
// activity used by one dive of a run is no candidate for another (a freedive
// session: many dives minutes apart).
//
// Depth profiles live in `dive_profiles` (activity_id → points JSON
// [[sec, depth m, temp °C | null]] ≤ 500, start_local, start_utc), never in
// `tracks` (tracks have positions; dives usually don't). The day view loads
// them on its own (GET /api/dives/profiles?ids=…), GET /api/days stays light.
const crypto = require('crypto');
const fs = require('fs');
const { db } = require('./db');
const store = require('./days-store');
const { openZipFile } = require('./parsers/xlsx');
const { parseDiveBuffer, scanDiveXml, detectDiveFormat, suitKind } = require('./parsers/dive-log');

const DUP_WINDOW_MS = 5 * 60 * 1000;
const MAX_ENTRY = 256 * 1024 * 1024; // one file inside a ZIP
const LOG_NAME = /\.(uddf|udcf|ssrf|xml|fit)(\.gz)?$/i;
const pause = () => new Promise((resolve) => setImmediate(resolve));
const empty = (v) => v === null || v === undefined || v === '';

/* ---------------- reading ---------------- */

const readHead = (file, n) => {
  const fd = fs.openSync(file, 'r');
  try { const b = Buffer.alloc(n); return b.subarray(0, fs.readSync(fd, b, 0, n, 0)); } finally { fs.closeSync(fd); }
};

/**
 * The dives of one log file on disk: XML is read piece by piece
 * (scanDiveXml), FIT and gzipped files (small) at once. Each dive's
 * profile is kept as its JSON text only (profile_json, profile_n) – a
 * logbook of thousands of dives stays small in memory.
 */
async function readLog(file, name, tz, add) {
  const head = readHead(file, 4096);
  const compact = (d) => { d.profile_n = d.profile.length; d.profile_json = JSON.stringify(d.profile); d.profile = null; add(d); };
  const format = head[0] === 0x1f && head[1] === 0x8b ? 'gz' : detectDiveFormat(name, head);
  if (format === 'uddf' || format === 'subsurface') return scanDiveXml(file, compact);
  if (fs.statSync(file).size > MAX_ENTRY) throw Object.assign(new Error('Datei zu groß'), { code: 'bad_file' });
  parseDiveBuffer(name, fs.readFileSync(file), { tz }).forEach(compact);
  return format;
}

/**
 * The dives of an uploaded file on disk: one log, or a ZIP of logs (entry by
 * entry, each written to a temporary file next to the upload and read piece
 * by piece; files that are no dive log are listed in `errors`). Sorted by
 * start. Throws code 'bad_file' when nothing in it is a dive log.
 */
async function readDiveFile(file, { tz = 0, name = '' } = {}) {
  const dives = [];
  const errors = [];
  const add = (d) => { if (d.start_local && /^\d{4}-\d{2}-\d{2}/.test(d.start_local) && dives.length < 20000) dives.push(d); };
  let files = 0;
  if (readHead(file, 4).readUInt32LE(0) === 0x04034b50) {
    const zip = openZipFile(file);
    const part = `${file}.part`;
    try {
      for (const n of zip.names()) {
        if (/(^|\/)(__MACOSX|\.)/.test(n) || !LOG_NAME.test(n)) continue;
        if ((zip.sizeOf(n) || 0) > MAX_ENTRY) { errors.push(`${n}: too large`); continue; }
        try {
          await zip.extractTo(n, part);
          await readLog(part, n, tz, add);
          files++;
        } catch (e) { if (errors.length < 30) errors.push(`${n}: ${e.message}`); }
      }
    } finally { zip.close(); fs.rmSync(part, { force: true }); }
    if (!files) throw Object.assign(new Error(errors[0] ? `Keine Tauchlogs in der ZIP (${errors[0]})` : 'Keine Tauchlogs in der ZIP (.uddf, .ssrf, .xml, .fit)'), { code: 'bad_file' });
  } else {
    await readLog(file, name, tz, add);
    files = 1;
  }
  dives.sort((a, b) => (a.start_local < b.start_local ? -1 : a.start_local > b.start_local ? 1 : 0));
  return { dives, files, errors };
}

/* ---------------- mapping ---------------- */

const DIVING = store.sportOf('diving');

/** The stable id of a dive: its FIT file id, else device + start. */
function diveKey(d) {
  if (d.fit_key) return d.fit_key;
  return `dive:${crypto.createHash('sha1').update(`${d.device || ''}|${d.start_local}`).digest('hex').slice(0, 20)}`;
}

/** Detail fields of sports.js for a dive of `type`; values outside a field's range or choices are left out. */
function diveDetails(d, type) {
  const raw = {
    site: d.site?.name || null,
    dive_no: d.dive_no,
    max_depth_m: d.max_depth_m,
    avg_depth_m: d.avg_depth_m,
    water_temp_c: d.min_temp_c,
    visibility_m: d.visibility_m,
    gas: d.gas,
    o2_pct: d.gas === 'nitrox' ? d.o2_pct : null,
    tank_l: d.tank_l,
    bar_start: d.bar_start,
    bar_end: d.bar_end,
    weight_kg: d.weight_kg,
    suit: suitKind(d.suit),
    breath_hold_s: type === 'freedive' ? d.duration_s : null,
  };
  const out = {};
  for (const f of DIVING.fields) {
    if (f.types && !f.types.includes(type)) continue;
    const v = raw[f.key];
    if (empty(v)) continue;
    if (f.kind === 'int' || f.kind === 'num') {
      const n = f.kind === 'int' ? Math.round(Number(v)) : Math.round(Number(v) * 10) / 10;
      if (Number.isFinite(n) && n >= f.min && n <= f.max) out[f.key] = n;
    } else if (f.kind === 'select') {
      if (f.options.includes(v)) out[f.key] = v;
    } else if (f.kind === 'text') out[f.key] = String(v).slice(0, f.max || 200);
  }
  return out;
}

/** 'HH:MM' start and end on the dive's own date (no end across midnight or equal to the start). */
function diveTimes(d) {
  if (!d.has_time || !d.start_local) return { time_from: null, time_to: null };
  const from = d.start_local.slice(11, 16);
  let to = null;
  if (d.duration_s > 0) {
    const end = new Date(Date.parse(`${d.start_local}Z`) + d.duration_s * 1000).toISOString();
    if (end.slice(0, 10) === d.start_local.slice(0, 10) && end.slice(11, 16) > from) to = end.slice(11, 16);
  }
  return { time_from: from, time_to: to };
}

/** The activity fields of a dive (everything the log knows). */
function diveFields(d) {
  const type = d.type || 'scuba';
  const site = d.site || {};
  return {
    sport: 'diving',
    type,
    ...diveTimes(d),
    duration_s: d.duration_s > 0 && d.duration_s <= 7 * 86400 ? d.duration_s : null,
    location: site.name || null,
    lat: site.lat ?? null,
    lon: site.lon ?? null,
    squad: d.buddies.length ? d.buddies.join(', ').slice(0, 300) : null,
    notes: d.notes || null,
    rating: d.rating >= 1 && d.rating <= 5 ? d.rating : null,
    details: diveDetails(d, type),
  };
}

/**
 * The EMPTY fields of an existing activity that a dive fills: { row
 * (changed copy), fields }. Times only for an activity without tracks
 * (typed-in times win over tracks).
 */
function mergeDive(act, d, { hasTracks = false } = {}) {
  const row = { ...act, details: typeof act.details === 'string' ? JSON.parse(act.details || '{}') : { ...(act.details || {}) } };
  const f = diveFields({ ...d, type: act.type });
  const fields = [];
  const set = (k, v) => { if (!empty(v) && empty(row[k])) { row[k] = v; fields.push(k); } };
  if (!hasTracks && f.time_from && empty(row.time_from) && empty(row.time_to)) {
    row.time_from = f.time_from; row.time_to = f.time_to; fields.push('time');
  }
  for (const k of ['duration_s', 'location', 'squad', 'notes', 'rating']) set(k, f[k]);
  if (f.lat != null && row.lat == null) { Object.assign(row, { lat: f.lat, lon: f.lon, coord_source: 'manual' }); fields.push('pin'); }
  for (const [k, v] of Object.entries(f.details)) if (empty(row.details[k])) { row.details[k] = v; fields.push(k); }
  return { row, fields };
}

/* ---------------- profiles ---------------- */

/** Points of a dive's profile (kept as JSON text by readDiveFile, as a list by diveFromFit). */
const profileSize = (d) => d.profile_n ?? d.profile?.length ?? 0;
const hasProfile = (activityId) => !!db.prepare('SELECT 1 FROM dive_profiles WHERE activity_id = ?').get(activityId);

/** Stores a dive's profile for an activity; `replace` = false keeps one already there. */
function saveProfile(activityId, d, { replace = false } = {}) {
  if (profileSize(d) < 2) return false;
  const info = db.prepare(`INSERT OR ${replace ? 'REPLACE' : 'IGNORE'} INTO dive_profiles (activity_id, start_local, start_utc, points) VALUES (?, ?, ?, ?)`)
    .run(activityId, d.start_local || null, d.start_utc || null, d.profile_json || JSON.stringify(d.profile));
  return info.changes > 0;
}

/**
 * Profiles of the user's activities (a family copy shows its original's):
 * { [activityId]: { points, start_local } }. At most 50 ids.
 */
function profilesFor(userId, ids) {
  const out = {};
  const act = db.prepare('SELECT id, shared_from FROM activities WHERE id = ? AND user_id = ?');
  const prof = db.prepare('SELECT start_local, points FROM dive_profiles WHERE activity_id = ?');
  for (const id of ids.slice(0, 50)) {
    const a = act.get(id, userId);
    if (!a) continue;
    const p = prof.get(a.id) || (a.shared_from ? prof.get(a.shared_from) : null);
    if (p) out[a.id] = { start_local: p.start_local, points: JSON.parse(p.points) };
  }
  return out;
}

/* ---------------- the same dive twice ---------------- */

/**
 * The user's diving activity that is this dive: same date and a start within
 * ±5 min (typed-in time, stored profile start, track start), or the same dive
 * number. `used` = activity ids taken by other dives of this run. tz = the
 * browser's getTimezoneOffset() for tracks without their own UTC offset.
 */
function findTwin(userId, d, { used = new Set(), tz = 0 } = {}) {
  const date = d.start_local.slice(0, 10);
  const acts = db.prepare(`SELECT a.* FROM activities a JOIN days dy ON dy.id = a.day_id
    WHERE a.user_id = ? AND a.sport = 'diving' AND a.shared_from IS NULL AND dy.date = ? AND dy.date_precision = 'day'`).all(userId, date);
  if (!acts.length) return null;
  const local = d.has_time ? Date.parse(`${d.start_local}Z`) : NaN;
  const utc = d.start_utc ? Date.parse(d.start_utc) : NaN;
  const prof = db.prepare('SELECT start_local, start_utc FROM dive_profiles WHERE activity_id = ?');
  const tracks = db.prepare('SELECT start_time, summary FROM tracks WHERE activity_id = ?');
  let best = null;
  for (const a of acts) {
    if (used.has(a.id)) continue;
    const details = JSON.parse(a.details || '{}');
    if (d.dive_no != null && details.dive_no === d.dive_no) return a;
    const gaps = [];
    const near = (ms, ref) => { if (Number.isFinite(ms) && Number.isFinite(ref)) gaps.push(Math.abs(ms - ref)); };
    if (a.time_from) near(Date.parse(`${date}T${a.time_from}:00Z`), local);
    const p = prof.get(a.id);
    if (p) {
      if (p.start_utc && Number.isFinite(utc)) near(Date.parse(p.start_utc), utc);
      else if (p.start_local) near(Date.parse(`${p.start_local}Z`), local);
    }
    for (const t of tracks.all(a.id)) {
      const s = JSON.parse(t.summary || '{}');
      for (const iso of [s.rec_start, t.start_time]) {
        const ms = Date.parse(iso || '');
        if (!Number.isFinite(ms)) continue;
        if (Number.isFinite(utc)) near(ms, utc);
        else near(ms + (s.utc_offset_min ?? -tz) * 60000, local);
      }
    }
    const gap = gaps.length ? Math.min(...gaps) : Infinity;
    if (gap <= DUP_WINDOW_MS && (!best || gap < best.gap)) best = { a, gap };
  }
  return best?.a || null;
}

/* ---------------- preview / import ---------------- */

/** What importing does to one dive: { status: 'new' | 'merge' | 'already', key, activityId, fills }. */
function planDive(userId, d, ctx) {
  const key = diveKey(d);
  const own = db.prepare('SELECT id FROM activities WHERE user_id = ? AND external_id = ?').get(userId, key);
  if (own) return { status: 'already', key, activityId: own.id, fills: [] };
  const twin = findTwin(userId, d, ctx);
  if (!twin) return { status: 'new', key, fills: [] };
  const hasTracks = !!db.prepare('SELECT 1 FROM tracks WHERE activity_id = ?').get(twin.id);
  const fills = mergeDive(twin, d, { hasTracks }).fields;
  if (profileSize(d) >= 2 && !hasProfile(twin.id)) fills.push('profile');
  return { status: fills.length ? 'merge' : 'already', key, activityId: twin.id, fills, existing: twin.location || null };
}

/** The preview: one row per dive (no profiles) and the counts. */
function preview(userId, source, { tz = 0 } = {}) {
  const used = new Set();
  const rows = source.dives.map((d) => {
    const p = planDive(userId, d, { used, tz });
    if (p.activityId) used.add(p.activityId);
    return {
      key: p.key, date: d.start_local.slice(0, 10), time: d.has_time ? d.start_local.slice(11, 16) : null, type: d.type,
      site: d.site?.name || null, max_depth_m: d.max_depth_m, duration_s: d.duration_s, dive_no: d.dive_no,
      min_temp_c: d.min_temp_c, profile: profileSize(d) >= 2, status: p.status, fills: p.fills, existing: p.existing || null,
    };
  });
  const count = (s) => rows.filter((r) => r.status === s).length;
  return { format: [...new Set(source.dives.map((d) => d.format))], files: source.files, errors: source.errors, dives: rows,
    counts: { dives: rows.length, new: count('new'), merge: count('merge'), already: count('already') } };
}

/**
 * Imports the dives (skip = keys left out). In chunks of 100 (one
 * transaction each, the event loop breathes in between). Returns the counts.
 */
async function importDives(userId, source, { tz = 0, skip = [] } = {}) {
  const skipped = new Set(skip);
  const done = { created: 0, daysCreated: 0, merged: 0, already: 0, skipped: 0, profiles: 0, errors: [] };
  const used = new Set();
  const findDay = db.prepare("SELECT id FROM days WHERE user_id = ? AND date = ? AND date_precision = 'day' ORDER BY id LIMIT 1");
  const one = (d) => {
    const p = planDive(userId, d, { used, tz });
    if (skipped.has(p.key)) { done.skipped++; return; }
    if (p.status === 'already') { done.already++; if (p.activityId) used.add(p.activityId); return; }
    if (p.status === 'merge') {
      const act = db.prepare('SELECT * FROM activities WHERE id = ?').get(p.activityId);
      const hasTracks = !!db.prepare('SELECT 1 FROM tracks WHERE activity_id = ?').get(act.id);
      const { row, fields } = mergeDive(act, d, { hasTracks });
      if (fields.length) {
        if (empty(row.external_id) && !db.prepare('SELECT 1 FROM activities WHERE user_id = ? AND external_id = ?').get(userId, p.key)) row.external_id = p.key;
        store.updateActivity(act.id, row);
        store.touchDay(act.day_id);
      }
      if (saveProfile(act.id, d)) done.profiles++;
      used.add(act.id);
      done.merged++;
      return;
    }
    const date = d.start_local.slice(0, 10);
    let dayId = findDay.get(userId, date)?.id;
    if (!dayId) {
      dayId = store.insertDay(userId, { ...store.normalizeDay({ date }), source: 'divelog' });
      done.daysCreated++;
    }
    const act = store.normalizeActivity(diveFields(d));
    const pos = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM activities WHERE day_id = ?').get(dayId).p;
    const id = store.insertActivity(userId, dayId, { ...act, position: pos, external_id: p.key });
    if (saveProfile(id, d)) done.profiles++;
    store.touchDay(dayId);
    used.add(id);
    done.created++;
  };
  for (let i = 0; i < source.dives.length; i += 100) {
    const chunk = source.dives.slice(i, i + 100);
    db.transaction(() => {
      for (const d of chunk) {
        try {
          db.transaction(() => one(d))(); // a savepoint: one bad dive doesn't stop the rest
        } catch (e) {
          if (done.errors.length < 30) done.errors.push(`${d.start_local}: ${e.message}`);
        }
      }
    })();
    if (i + 100 < source.dives.length) await pause();
  }
  return done;
}

/* ---------------- FIT files of the watch import (activity-import.js) ---------------- */

/**
 * A dive computer's FIT file imported as an activity (bulk import, Garmin
 * sync): the fields to set on the new activity – details from all records
 * (also those without a position: a Descent has GPS only at the surface),
 * and the times when there is no track.
 */
function fitDiveFields(d, type, { withTrack = false } = {}) {
  const f = diveFields({ ...d, type });
  return {
    details: f.details,
    ...(withTrack ? {} : { time_from: f.time_from, time_to: f.time_to }),
    ...(f.duration_s && !withTrack ? { duration_s: f.duration_s } : {}),
    ...(f.lat != null && !withTrack ? { lat: f.lat, lon: f.lon } : {}),
  };
}

module.exports = {
  readDiveFile, diveKey, diveDetails, diveFields, mergeDive, findTwin, planDive, preview, importDives,
  saveProfile, hasProfile, profilesFor, fitDiveFields, DUP_WINDOW_MS,
};
