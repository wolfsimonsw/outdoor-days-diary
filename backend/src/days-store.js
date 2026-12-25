// Validation and shared queries for days and their activities, used by the
// days, import and track routes.
const fs = require('fs');
const path = require('path');
const { db, TRACK_DIR } = require('./db');
const { seasonOf } = require('./season');
const { lookupPlace } = require('./places');
const SPORTS = require('../public/app/sports');

class InputError extends Error {}

const DAY_TEXT = { location: 200, squad: 300, weather: 200, notes: 5000 };

function text(v, max) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  if (!s) return null;
  return s.slice(0, max);
}

function intOrNull(v, min, max) {
  if (v === null || v === undefined || v === '') return null;
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < min || n > max) throw new InputError(`Value out of range: ${v}`);
  return n;
}

function numOrNull(v, min, max) {
  if (v === null || v === undefined || v === '') return null;
  const n = Math.round(Number(String(v).replace(',', '.')) * 10) / 10;
  if (!Number.isFinite(n) || n < min || n > max) throw new InputError(`Value out of range: ${v}`);
  return n;
}

const has = (b, k) => Object.prototype.hasOwnProperty.call(b, k);

function sportOf(key) {
  return SPORTS.find((s) => s.key === key) || null;
}

/** Lifts or thermals do the climbing (sports.js: assisted): its ascent is no vertical. */
function isAssisted({ sport, type }) {
  return !!sportOf(sport)?.types.find((t) => t.key === type)?.assisted;
}

/**
 * Builds a full day row (without activities) from a request body, on top of
 * `existing` for an update. Throws InputError for invalid input.
 */
function normalizeDay(body, existing = null) {
  const b = body || {};
  const out = existing ? { ...existing } : {
    date: null, date_precision: 'none', year: null, season: null, location: '', squad: null, weather: null,
    day_count: 1, notes: null, rating: null, lat: null, lon: null, coord_source: null, source: 'manual', sort_key: 0,
  };
  delete out.activities; delete out.tracks;

  if (has(b, 'date')) {
    const d = b.date ? String(b.date).trim() : '';
    if (!d) { out.date = null; out.date_precision = 'none'; }
    else if (/^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`))) { out.date = d; out.date_precision = 'day'; }
    else if (/^\d{4}-(0[1-9]|1[0-2])$/.test(d)) { out.date = d; out.date_precision = 'month'; }
    else throw new InputError('date must be YYYY-MM-DD or YYYY-MM');
  }
  if (out.date) {
    out.year = Number(out.date.slice(0, 4));
    out.season = seasonOf(out.date);
  } else {
    if (has(b, 'season')) {
      if (b.season && !/^\d{4}\/\d{2}$/.test(String(b.season))) throw new InputError('season must look like 2025/26');
      out.season = b.season || null;
    }
    if (has(b, 'year')) out.year = intOrNull(b.year, 1900, 2200);
    // an undated day keeps only what it was given
    if (has(b, 'season') && !has(b, 'year')) out.year = null;
    if (has(b, 'year') && !has(b, 'season')) out.season = null;
  }
  if (!out.season && !out.year) throw new InputError('A date, a year or a season is required');

  const locationBefore = out.location;
  for (const [k, max] of Object.entries(DAY_TEXT)) {
    if (has(b, k)) out[k] = text(b[k], max);
  }
  out.location = out.location || '';
  if (has(b, 'day_count')) out.day_count = intOrNull(b.day_count, 1, 60) || 1;
  if (has(b, 'rating')) out.rating = intOrNull(b.rating, 1, 5);

  // Coordinates: a pin the user set wins over the gazetteer; a track's
  // position is set by the track routes and kept unless the user moves it.
  if (has(b, 'lat') || has(b, 'lon')) {
    const lat = b.lat === null || b.lat === '' || b.lat === undefined ? null : Number(b.lat);
    const lon = b.lon === null || b.lon === '' || b.lon === undefined ? null : Number(b.lon);
    if (lat === null || lon === null) {
      out.lat = null; out.lon = null; out.coord_source = null;
    } else {
      if (!(Math.abs(lat) <= 90 && Math.abs(lon) <= 180)) throw new InputError('Invalid coordinates');
      out.lat = Math.round(lat * 1e6) / 1e6; out.lon = Math.round(lon * 1e6) / 1e6; out.coord_source = 'manual';
    }
  }
  if (!out.coord_source || (out.coord_source === 'approx' && out.location !== locationBefore)) {
    const place = lookupPlace(out.location);
    if (place) { out.lat = place.lat; out.lon = place.lon; out.coord_source = 'approx'; }
    else if (out.coord_source === 'approx') { out.lat = null; out.lon = null; out.coord_source = null; }
  }
  return out;
}

/**
 * Builds an activity row from a request body ({ sport, type, conditions,
 * vertical_m, distance_m, duration_s, time_from, time_to, details }), on top of `existing`.
 * Details are checked against the sport's fields in sports.js; fields that
 * don't apply to the sport or type are dropped.
 */
/** 'H:MM' / 'HH:MM' (also 'HH.MM') -> 'HH:MM', empty -> null. */
function hhmmOrNull(v, key) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  const m = /^(\d{1,2})[:.](\d{2})$/.exec(s);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) throw new InputError(`${key} must be a time like 14:30`);
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

function normalizeActivity(body, existing = null) {
  const b = body || {};
  const out = existing
    ? { ...existing, details: typeof existing.details === 'string' ? JSON.parse(existing.details) : { ...(existing.details || {}) } }
    : { sport: 'ski', type: 'resort', conditions: null, vertical_m: null, distance_m: null, duration_s: null, time_from: null, time_to: null, details: {} };
  delete out.tracks;
  if (has(b, 'sport')) out.sport = String(b.sport || '');
  const sport = sportOf(out.sport);
  if (!sport) throw new InputError(`Unknown sport: ${out.sport}`);
  if (has(b, 'type')) out.type = String(b.type || '');
  if (!sport.types.some((t) => t.key === out.type)) {
    if (has(b, 'type') && b.type) throw new InputError(`Unknown type for ${sport.key}: ${out.type}`);
    out.type = sport.types[0].key;
  }
  if (has(b, 'conditions')) out.conditions = text(b.conditions, 300);
  if (has(b, 'vertical_m')) out.vertical_m = intOrNull(b.vertical_m, 0, 20000);
  if (has(b, 'distance_m')) out.distance_m = intOrNull(b.distance_m, 0, 2000000);
  if (has(b, 'duration_s')) out.duration_s = intOrNull(b.duration_s, 0, 7 * 86400);
  if (has(b, 'time_from')) out.time_from = hhmmOrNull(b.time_from, 'time_from');
  if (has(b, 'time_to')) out.time_to = hhmmOrNull(b.time_to, 'time_to');
  if (out.time_from && out.time_to && out.time_to <= out.time_from) throw new InputError('End time must be after start time');

  const given = b.details && typeof b.details === 'object' ? b.details : {};
  const details = {};
  for (const f of sport.fields) {
    if (f.types && !f.types.includes(out.type)) continue;
    const v = has(given, f.key) ? given[f.key] : out.details[f.key];
    let val;
    if (f.kind === 'int') val = intOrNull(v, f.min, f.max);
    else if (f.kind === 'num') val = numOrNull(v, f.min, f.max);
    else if (f.kind === 'select') {
      val = text(v, 20);
      // older logs hold e.g. "2/3" for the avalanche level: kept when it came that way
      if (val !== null && !f.options.includes(val) && !/^[1-5]\/[1-5]$/.test(val)) throw new InputError(`${f.key} must be one of ${f.options.join(', ')}`);
    } else if (f.kind === 'multi') {
      const list = Array.isArray(v) ? v : String(v ?? '').split(',');
      const picked = list.map((x) => String(x).trim()).filter(Boolean);
      const bad = picked.find((x) => !f.options.includes(x));
      if (bad) throw new InputError(`${f.key} must be from ${f.options.join(', ')}`);
      val = picked.length ? f.options.filter((o) => picked.includes(o)).join(',') : null;
    } else val = text(v, f.max || 200);
    if (val !== null) details[f.key] = val;
  }
  out.details = details;
  return out;
}

const DAY_COLUMNS = ['date', 'date_precision', 'year', 'season', 'location', 'squad', 'weather', 'day_count', 'notes',
  'rating', 'lat', 'lon', 'coord_source', 'source', 'sort_key'];
const ACT_COLUMNS = ['sport', 'type', 'position', 'conditions', 'vertical_m', 'distance_m', 'duration_s', 'time_from', 'time_to', 'details', 'external_id'];

const actValues = (a) => ACT_COLUMNS.map((c) => (c === 'details' ? JSON.stringify(a.details || {}) : a[c] ?? null));

function insertDay(userId, day) {
  const info = db.prepare(
    `INSERT INTO days (user_id, ${DAY_COLUMNS.join(', ')}) VALUES (?, ${DAY_COLUMNS.map(() => '?').join(', ')})`,
  ).run(userId, ...DAY_COLUMNS.map((c) => day[c] ?? null));
  return info.lastInsertRowid;
}

function updateDay(id, day) {
  db.prepare(
    `UPDATE days SET ${DAY_COLUMNS.map((c) => `${c} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`,
  ).run(...DAY_COLUMNS.map((c) => day[c] ?? null), id);
}

function insertActivity(userId, dayId, act) {
  return db.prepare(
    `INSERT INTO activities (user_id, day_id, ${ACT_COLUMNS.join(', ')}) VALUES (?, ?, ${ACT_COLUMNS.map(() => '?').join(', ')})`,
  ).run(userId, dayId, ...actValues(act)).lastInsertRowid;
}

function updateActivity(id, act) {
  db.prepare(`UPDATE activities SET ${ACT_COLUMNS.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...actValues(act), id);
}

function touchDay(id) {
  db.prepare("UPDATE days SET updated_at = datetime('now') WHERE id = ?").run(id);
}

/** Inserts a day with its activities (rows already normalised) in one go. */
const createDay = db.transaction((userId, day, activities) => {
  const id = insertDay(userId, day);
  activities.forEach((a, i) => insertActivity(userId, id, { ...a, position: i }));
  return id;
});

function getDay(userId, id) {
  return db.prepare('SELECT * FROM days WHERE id = ? AND user_id = ?').get(id, userId) || null;
}

function getActivity(userId, id) {
  return db.prepare('SELECT * FROM activities WHERE id = ? AND user_id = ?').get(id, userId) || null;
}

function trackSummaryRow(t) {
  return {
    id: t.id, activity_id: t.activity_id, day_id: t.day_id, filename: t.filename, format: t.format, start_time: t.start_time,
    bbox: JSON.parse(t.bbox), ...JSON.parse(t.summary),
  };
}

const activityRow = (a, tracks) => ({ ...a, details: JSON.parse(a.details || '{}'), tracks });

function assemble(days, activities, tracks) {
  const tracksBy = new Map();
  for (const t of tracks) {
    if (!tracksBy.has(t.activity_id)) tracksBy.set(t.activity_id, []);
    tracksBy.get(t.activity_id).push(trackSummaryRow(t));
  }
  const actsBy = new Map();
  for (const a of activities) {
    if (!actsBy.has(a.day_id)) actsBy.set(a.day_id, []);
    actsBy.get(a.day_id).push(activityRow(a, tracksBy.get(a.id) || []));
  }
  return days.map((d) => ({ ...d, activities: actsBy.get(d.id) || [] }));
}

const TRACK_COLS = 'id, activity_id, day_id, filename, format, summary, bbox, start_time';

function dayWithActivities(day) {
  const acts = db.prepare('SELECT * FROM activities WHERE day_id = ? ORDER BY position, id').all(day.id);
  const tracks = db.prepare(`SELECT ${TRACK_COLS} FROM tracks WHERE day_id = ? AND activity_id IS NOT NULL ORDER BY start_time`).all(day.id);
  return assemble([day], acts, tracks)[0];
}

function listDays(userId) {
  const days = db.prepare('SELECT * FROM days WHERE user_id = ?').all(userId);
  const acts = db.prepare('SELECT * FROM activities WHERE user_id = ? ORDER BY day_id, position, id').all(userId);
  const tracks = db.prepare(`SELECT ${TRACK_COLS} FROM tracks WHERE user_id = ? AND activity_id IS NOT NULL ORDER BY start_time`).all(userId);
  return assemble(days, acts, tracks);
}

function trackFile(track) {
  return path.join(TRACK_DIR, `${track.id}.${track.format}`);
}

function deleteTrackFiles(tracks) {
  for (const t of tracks) fs.rm(trackFile(t), { force: true }, () => {});
}

/** Types whose pin goes on the track's highest point instead of its start (sports.js: summit). */
const SUMMIT_TYPES = new Set(SPORTS.flatMap((s) => s.types.filter((t) => t.summit).map((t) => `${s.key}:${t.key}`)));

/**
 * Puts the day's pin on its first track (summit for tours and hikes, start
 * otherwise) unless the user placed it.
 */
function pinDayToTrack(dayId) {
  const day = db.prepare('SELECT * FROM days WHERE id = ?').get(dayId);
  if (!day || day.coord_source === 'manual') return;
  const t = db.prepare(
    `SELECT t.summary, a.sport, a.type FROM tracks t JOIN activities a ON a.id = t.activity_id
     WHERE t.day_id = ? ORDER BY a.position, t.start_time LIMIT 1`,
  ).get(dayId);
  if (t) {
    const s = JSON.parse(t.summary);
    const summit = SUMMIT_TYPES.has(`${t.sport}:${t.type}`) && s.summit_lat != null;
    const lat = summit ? s.summit_lat : s.start_lat;
    const lon = summit ? s.summit_lon : s.start_lon;
    db.prepare("UPDATE days SET lat = ?, lon = ?, coord_source = 'track' WHERE id = ?").run(lat, lon, dayId);
  } else if (day.coord_source === 'track') {
    const place = lookupPlace(day.location);
    db.prepare('UPDATE days SET lat = ?, lon = ?, coord_source = ? WHERE id = ?')
      .run(place?.lat ?? null, place?.lon ?? null, place ? 'approx' : null, dayId);
  }
}

/**
 * Activities whose GPS ascent is not climbed on your own: lifts on a resort
 * day, thermals in a flight. Their vertical is not filled from tracks.
 */
// a track's ascent is not climbed on your own for lift/motor-assisted types,
// nor for any flight (thermals): vertical is then not filled from tracks
const ASSISTED_ASCENT = new Set(SPORTS.flatMap((s) => s.types.filter((t) => t.assisted || s.key === 'paragliding').map((t) => `${s.key}:${t.key}`)));

/**
 * Fills an activity's empty vertical, distance and duration (and a flight's
 * airtime and max altitude) from its tracks. Values typed in are kept.
 */
function fillActivityFromTracks(activityId) {
  const a = db.prepare('SELECT * FROM activities WHERE id = ?').get(activityId);
  if (!a) return;
  const summaries = db.prepare('SELECT summary FROM tracks WHERE activity_id = ?').all(activityId).map((r) => JSON.parse(r.summary));
  if (!summaries.length) return;
  const sum = (k) => summaries.reduce((acc, s) => acc + (s[k] || 0), 0);
  const patch = {};
  if (a.vertical_m == null && sum('ascent_m') && !ASSISTED_ASCENT.has(`${a.sport}:${a.type}`)) patch.vertical_m = Math.round(sum('ascent_m'));
  if (a.distance_m == null && sum('distance_m')) patch.distance_m = Math.round(sum('distance_m'));
  if (a.duration_s == null && sum('duration_s')) patch.duration_s = Math.round(sum('duration_s'));
  if (a.sport === 'paragliding') {
    const details = JSON.parse(a.details || '{}');
    const before = JSON.stringify(details);
    if (details.airtime_min == null && a.type === 'flight' && sum('duration_s')) details.airtime_min = Math.min(1440, Math.round(sum('duration_s') / 60));
    const maxEle = Math.max(0, ...summaries.map((s) => s.max_ele || 0));
    if (details.max_alt_m == null && maxEle) details.max_alt_m = Math.min(9000, Math.round(maxEle));
    if (details.flights == null) details.flights = Math.min(50, summaries.length);
    if (JSON.stringify(details) !== before) patch.details = JSON.stringify(details);
  }
  if (!Object.keys(patch).length) return;
  db.prepare(`UPDATE activities SET ${Object.keys(patch).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(patch), activityId);
}

// ---- Duplicates (Mehr → Duplikate): merging what was logged twice ----

const empty = (v) => v === null || v === undefined || v === '';

/**
 * Moves every activity (with its tracks) of day `fromId` to day `keepId`,
 * fills the kept day's empty fields from the other and joins different
 * notes; then deletes the emptied day. Both must belong to the user.
 */
const mergeDays = db.transaction((userId, keepId, fromId) => {
  const keep = getDay(userId, keepId);
  const from = getDay(userId, fromId);
  if (!keep || !from || keep.id === from.id) throw new InputError('Two different days of yours are needed');
  let pos = db.prepare('SELECT COALESCE(MAX(position), -1) AS p FROM activities WHERE day_id = ?').get(keep.id).p;
  for (const a of db.prepare('SELECT id FROM activities WHERE day_id = ? ORDER BY position, id').all(from.id)) {
    db.prepare('UPDATE activities SET day_id = ?, position = ? WHERE id = ?').run(keep.id, ++pos, a.id);
  }
  db.prepare('UPDATE tracks SET day_id = ? WHERE day_id = ?').run(keep.id, from.id);
  const out = { ...keep };
  for (const c of ['location', 'squad', 'weather', 'rating']) if (empty(out[c]) && !empty(from[c])) out[c] = from[c];
  if (empty(out.lat) && !empty(from.lat)) Object.assign(out, { lat: from.lat, lon: from.lon, coord_source: from.coord_source });
  if (!empty(from.notes) && from.notes !== out.notes) out.notes = empty(out.notes) ? from.notes : `${out.notes}\n\n${from.notes}`;
  updateDay(keep.id, out);
  db.prepare('DELETE FROM days WHERE id = ?').run(from.id);
  return keep.id;
});

/**
 * Merges activity `dropId` into `keepId` (the same day): the kept one
 * gets the other's tracks, its missing numbers and details, and its Strava
 * id if it has none (so a later Strava import doesn't add it again).
 */
const mergeActivities = db.transaction((userId, keepId, dropId) => {
  const keep = getActivity(userId, keepId);
  const drop = getActivity(userId, dropId);
  if (!keep || !drop || keep.id === drop.id || keep.day_id !== drop.day_id) throw new InputError('Two different activities of the same day are needed');
  db.prepare('UPDATE tracks SET activity_id = ? WHERE activity_id = ?').run(keep.id, drop.id);
  const out = { ...keep, details: { ...JSON.parse(drop.details || '{}'), ...JSON.parse(keep.details || '{}') } };
  for (const c of ['conditions', 'vertical_m', 'distance_m', 'duration_s', 'time_from', 'time_to']) if (empty(out[c]) && !empty(drop[c])) out[c] = drop[c];
  const ext = empty(out.external_id) ? drop.external_id : out.external_id;
  db.prepare('DELETE FROM activities WHERE id = ?').run(drop.id); // frees its external_id
  updateActivity(keep.id, { ...out, external_id: ext });
  touchDay(keep.day_id);
  return keep.day_id;
});

/**
 * Bulk edit (Tourenbuch): sets the given detail fields on every listed
 * activity of the user, all or nothing. `set` = { field: value }; an empty
 * value ('' / null / []) clears the field. Every field must be one of the
 * activity's sport and type, else nothing changes. Only the given fields
 * are checked: a stored value of another field that no longer fits its
 * choices (older imports) stays as it is and doesn't block the edit.
 * Returns the count.
 */
const bulkSetDetails = db.transaction((userId, ids, set) => {
  if (!Array.isArray(ids) || !ids.length || ids.length > 5000) throw new InputError('activities must be a list of 1 to 5000 ids');
  if (!set || typeof set !== 'object' || Array.isArray(set) || !Object.keys(set).length) throw new InputError('details must name at least one field');
  const unique = [...new Set(ids.map(Number))];
  const touched = new Set();
  for (const id of unique) {
    const a = getActivity(userId, id);
    if (!a) throw new InputError(`Activity ${id} not found`);
    const fields = sportOf(a.sport).fields.filter((f) => !f.types || f.types.includes(a.type)).map((f) => f.key);
    const bad = Object.keys(set).find((k) => !fields.includes(k));
    if (bad) throw new InputError(`${bad} is no field of ${a.sport}/${a.type}`);
    // check just the given fields (base without details), then merge them in
    let checked;
    try {
      checked = normalizeActivity({ details: set }, { ...a, details: {} }).details;
    } catch (e) {
      if (e instanceof InputError) throw new InputError(`${e.message} (activity ${a.id})`);
      throw e;
    }
    const details = JSON.parse(a.details || '{}');
    for (const k of Object.keys(set)) {
      if (checked[k] === undefined) delete details[k];
      else details[k] = checked[k];
    }
    updateActivity(a.id, { ...a, details });
    touched.add(a.day_id);
  }
  for (const d of touched) touchDay(d);
  return unique.length;
});

const BULK_DAY_FIELDS = ['location', 'weather', 'squad', 'rating', 'notes'];

/**
 * Many days at once (Tage → "Mehrere bearbeiten"). `set` holds only the
 * ticked day fields (location, weather, squad, rating, notes; '' clears);
 * `addSquad` adds names to each day's crew (no doubles, any case);
 * `conditions` (when given, '' clears) goes to `activities`, which must
 * belong to those days; `retype` { sport, type, activities } switches those
 * activities to another sport/type (details that don't fit it are dropped,
 * as in the day form). One transaction: one bad id changes nothing.
 */
const bulkEditDays = db.transaction((userId, body) => {
  const { days, set = {}, addSquad, activities = [], conditions, retype } = body || {};
  if (!Array.isArray(days) || !days.length || days.length > 5000) throw new InputError('days must be a list of 1 to 5000 ids');
  if (!set || typeof set !== 'object' || Array.isArray(set)) throw new InputError('set must be an object');
  const bad = Object.keys(set).find((k) => !BULK_DAY_FIELDS.includes(k));
  if (bad) throw new InputError(`${bad} cannot be set on many days`);
  const add = text(addSquad, 300);
  if (add && has(set, 'squad')) throw new InputError('Either set or add the crew');
  if (!Object.keys(set).length && !add && conditions === undefined && !retype) throw new InputError('Nothing to change');
  if (retype && (typeof retype !== 'object' || !Array.isArray(retype.activities) || !retype.activities.length || !retype.sport || !retype.type)) throw new InputError('retype needs sport, type and activities');
  if (conditions !== undefined && (!Array.isArray(activities) || !activities.length)) throw new InputError('conditions need the activities');
  const ids = [...new Set(days.map(Number))];
  for (const id of ids) {
    const day = getDay(userId, id);
    if (!day) throw new InputError(`Day ${id} not found`);
    const patch = { ...set };
    if (add) {
      const names = (day.squad || '').split(',').map((x) => x.trim()).filter(Boolean);
      for (const n of add.split(',').map((x) => x.trim()).filter(Boolean)) {
        if (!names.some((x) => x.toLowerCase() === n.toLowerCase())) names.push(n);
      }
      patch.squad = names.join(', ');
    }
    if (Object.keys(patch).length) updateDay(day.id, normalizeDay(patch, day));
  }
  const inDays = new Set(ids);
  const own = (aid) => {
    const a = getActivity(userId, aid);
    if (!a || !inDays.has(a.day_id)) throw new InputError(`Activity ${aid} is not one of these days`);
    return a;
  };
  if (conditions !== undefined) {
    const value = text(conditions, 300);
    for (const aid of new Set(activities.map(Number))) {
      const a = own(aid);
      updateActivity(a.id, { ...a, details: JSON.parse(a.details || '{}'), conditions: value });
      touchDay(a.day_id);
    }
  }
  if (retype) {
    for (const aid of new Set(retype.activities.map(Number))) {
      const a = own(aid);
      updateActivity(a.id, normalizeActivity({ sport: String(retype.sport), type: String(retype.type) }, a));
      touchDay(a.day_id);
    }
  }
  return ids.length;
});

/** Deletes many days (with their activities and tracks); answers the track files to remove. */
const bulkDeleteDays = db.transaction((userId, days) => {
  if (!Array.isArray(days) || !days.length || days.length > 5000) throw new InputError('days must be a list of 1 to 5000 ids');
  const ids = [...new Set(days.map(Number))];
  const tracks = [];
  for (const id of ids) {
    const day = getDay(userId, id);
    if (!day) throw new InputError(`Day ${id} not found`);
    tracks.push(...db.prepare('SELECT id, format FROM tracks WHERE day_id = ?').all(day.id));
    db.prepare('DELETE FROM days WHERE id = ?').run(day.id);
  }
  return { deleted: ids.length, tracks };
});

module.exports = {
  mergeDays, mergeActivities, bulkSetDetails, bulkEditDays, bulkDeleteDays,
  InputError, SPORTS, sportOf, isAssisted, normalizeDay, normalizeActivity, insertDay, updateDay, insertActivity, updateActivity, touchDay,
  createDay, getDay, getActivity, listDays, dayWithActivities, trackSummaryRow, trackFile, deleteTrackFiles, pinDayToTrack,
  fillActivityFromTracks,
};
