// Validation and shared queries for days and their activities, used by the
// days, import and track routes.
const fs = require('fs');
const path = require('path');
const { db, TRACK_DIR } = require('./db');
const { seasonOf } = require('./season');
const { lookupPlace } = require('./places');
const SPORTS = require('../public/app/sports');
const gearStore = require('./gear');

// one error class for bad input, shared with gear.js (routes answer it with 400)
const InputError = gearStore.GearInputError;

const DAY_TEXT = { location: 200, squad: 300, weather: 200, notes: 5000 };
// where, with whom, how it was: per activity (1.0.17); the day's columns of
// the same names are only a summary (syncDay)
const ACT_TEXT = DAY_TEXT;
/** A family copy (activities.shared_from, family.js) changes only with its original. */
const SHARED_MSG = 'Shared activities can only be changed by the person who logged them';
const assertNotShared = (a) => { if (a && a.shared_from) throw new InputError(SHARED_MSG); };

const CONTEXT = ['location', 'squad', 'weather', 'rating', 'notes', 'lat', 'lon', 'coord_source'];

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
 * Pin of a day or an activity: a pin the user set (lat/lon in the body) wins;
 * a track's position is set by pinDayToTrack and kept until the user moves it;
 * else the gazetteer's approximate position for the place name.
 */
function setPin(out, b, locationBefore) {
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

  setPin(out, b, locationBefore);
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

// list fields (sports.js kind 'list', 1.2.9: the ski tour's summits): one string joined by LIST_SEP
const LIST_SEP = ' · ';
const splitList = (v) => (Array.isArray(v) ? v : String(v ?? '').split(/\s*[·;]\s*/)).map((x) => String(x ?? '').trim().slice(0, 120)).filter(Boolean)
  .filter((x, i, arr) => arr.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i);
const PLACE_IS_SUMMIT = new Set(SPORTS.flatMap((s) => s.types.filter((t) => t.placeIsSummit).map((t) => `${s.key}:${t.key}`)));
const placeIsSummit = (a) => PLACE_IS_SUMMIT.has(`${a.sport}:${a.type}`);

function normalizeActivity(body, existing = null) {
  const b = body || {};
  const out = existing
    ? { ...existing, details: typeof existing.details === 'string' ? JSON.parse(existing.details) : { ...(existing.details || {}) } }
    : { sport: 'ski', type: 'resort', conditions: null, vertical_m: null, distance_m: null, duration_s: null, time_from: null, time_to: null,
      location: null, squad: null, weather: null, rating: null, notes: null, lat: null, lon: null, coord_source: null, details: {} };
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
  const locationBefore = out.location;
  for (const [k, max] of Object.entries(ACT_TEXT)) if (has(b, k)) out[k] = text(b[k], max);
  if (has(b, 'rating')) out.rating = intOrNull(b.rating, 1, 5);
  setPin(out, b, locationBefore);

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
    } else if (f.kind === 'point') val = pointOrNull(v, f.key);
    else if (f.kind === 'list') {
      const list = splitList(v);
      val = list.length ? list.join(LIST_SEP) : null;
      if (val && val.length > (f.max || 400)) throw new InputError(`${f.key} is too long`);
    } else val = text(v, f.max || 200);
    if (val !== null) details[f.key] = val;
  }
  out.details = details;
  // ski and splitboard tours have no place of their own (1.2.9): it is the
  // first summit. A place sent without summits (imports, bulk edit, older
  // clients, a hike turned into a tour) joins the summits; taking
  // every summit out clears the place.
  if (placeIsSummit(out)) {
    const list = splitList(details.summit);
    const loc = String(out.location || '').trim();
    if (!has(given, 'summit') && loc && !list.some((x) => x.toLowerCase() === loc.toLowerCase())) list.push(loc.slice(0, 120));
    if (list.length) {
      while (list.length > 1 && list.join(LIST_SEP).length > 400) list.pop();
      details.summit = list.join(LIST_SEP);
      out.location = list[0];
    } else if (has(given, 'summit')) out.location = null;
    setPin(out, {}, locationBefore); // a guessed pin follows the new place
  }
  // no pin (or only a guess from the place name): a river trip sits at its put-in
  if ((out.lat == null || out.coord_source === 'approx') && details.put_in) {
    const [lat, lon] = details.put_in.split(',').map(Number);
    Object.assign(out, { lat, lon, coord_source: 'manual' });
  }
  return out;
}

/** A map point ("lat,lon", [lat, lon] or { lat, lon }) as "lat,lon" with 6 decimals; empty → null. */
function pointOrNull(v, key) {
  if (v == null || v === '') return null;
  const [lat, lon] = (Array.isArray(v) ? v : typeof v === 'object' ? [v.lat, v.lon] : String(v).split(',')).map((x) => Number(String(x).trim()));
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new InputError(`${key} must be a position "lat,lon"`);
  if (lat === 0 && lon === 0) return null; // 0°/0° is no position (see hasFix)
  return `${lat.toFixed(6)},${lon.toFixed(6)}`;
}

const DAY_COLUMNS = ['date', 'date_precision', 'year', 'season', 'location', 'squad', 'weather', 'day_count', 'notes',
  'rating', 'lat', 'lon', 'coord_source', 'source', 'sort_key'];
const ACT_COLUMNS = ['sport', 'type', 'position', 'conditions', 'vertical_m', 'distance_m', 'duration_s', 'time_from', 'time_to', 'details', 'external_id', ...CONTEXT];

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
  syncDay(id);
}

/**
 * The day's place, crew, weather, rating, notes and pin as a summary of its
 * activities (which hold them since 1.0.17): places, crews, weather and notes
 * joined without repeats, the best rating, the strongest pin (manual >
 * track > approx). Kept up to date by every write; never edited directly.
 */
function syncDay(dayId) {
  const acts = db.prepare(`SELECT ${CONTEXT.join(', ')} FROM activities WHERE day_id = ? ORDER BY position, id`).all(dayId);
  if (!acts.length) return;
  const uniq = (vals) => {
    const seen = new Set();
    return vals.map((v) => String(v ?? '').trim()).filter((v) => v && !seen.has(v.toLowerCase()) && seen.add(v.toLowerCase()));
  };
  const rank = { manual: 0, track: 1, approx: 2 };
  const pin = acts.filter((a) => a.lat != null && a.lon != null).sort((x, y) => (rank[x.coord_source] ?? 3) - (rank[y.coord_source] ?? 3))[0];
  db.prepare('UPDATE days SET location = ?, squad = ?, weather = ?, rating = ?, notes = ?, lat = ?, lon = ?, coord_source = ? WHERE id = ?').run(
    uniq(acts.map((a) => a.location)).join(' · ').slice(0, 200),
    uniq(acts.flatMap((a) => String(a.squad || '').split(','))).join(', ').slice(0, 300) || null,
    uniq(acts.map((a) => a.weather)).join(', ').slice(0, 200) || null,
    Math.max(0, ...acts.map((a) => a.rating || 0)) || null,
    uniq(acts.map((a) => a.notes)).join('\n\n').slice(0, 5000) || null,
    pin?.lat ?? null, pin?.lon ?? null, pin?.coord_source ?? null, dayId,
  );
}

/**
 * Day-level place, crew, weather, rating, notes or pin (an older client, an
 * import that knows only the day) go to the activities that don't have their
 * own: all of them, the notes to the first one only. Works on bodies and rows.
 */
function inheritDayFields(day, acts) {
  if (!day || !acts.length) return acts;
  const own = (a, k) => a[k] !== undefined && a[k] !== null && a[k] !== '';
  return acts.map((a, i) => {
    const out = { ...a };
    for (const k of ['location', 'squad', 'weather', 'rating']) if (!own(out, k) && own(day, k)) out[k] = day[k];
    if (i === 0 && !own(out, 'notes') && own(day, 'notes')) out.notes = day.notes;
    if (!own(out, 'lat') && own(day, 'lat') && own(day, 'lon')) Object.assign(out, { lat: day.lat, lon: day.lon, coord_source: day.coord_source });
    return out;
  });
}

/**
 * New activity. `gear`: a list of gear ids to link, or left out for the
 * user's default gear of that sport/type (so imports and the Garmin sync get
 * it too).
 */
function insertActivity(userId, dayId, act, gear = undefined) {
  const id = db.prepare(
    `INSERT INTO activities (user_id, day_id, ${ACT_COLUMNS.join(', ')}) VALUES (?, ?, ${ACT_COLUMNS.map(() => '?').join(', ')})`,
  ).run(userId, dayId, ...actValues(act)).lastInsertRowid;
  if (Array.isArray(gear)) gearStore.setActivityGear(userId, id, gear);
  else gearStore.applyDefaultGear(id);
  syncDay(dayId);
  return id;
}

function updateActivity(id, act) {
  db.prepare(`UPDATE activities SET ${ACT_COLUMNS.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...actValues(act), id);
  const row = db.prepare('SELECT day_id FROM activities WHERE id = ?').get(id);
  if (row) syncDay(row.day_id);
}

function touchDay(id) {
  db.prepare("UPDATE days SET updated_at = datetime('now') WHERE id = ?").run(id);
}

/**
 * Inserts a day with its activities (rows already normalised) in one go; the
 * day's own place, crew … go to activities without them (inheritDayFields).
 */
const createDay = db.transaction((userId, day, activities) => {
  const id = insertDay(userId, day);
  inheritDayFields(day, activities).forEach((a, i) => insertActivity(userId, id, { ...a, position: i }));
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

function assemble(days, activities, tracks, gearBy = new Map()) {
  const tracksBy = new Map();
  for (const t of tracks) {
    if (!tracksBy.has(t.activity_id)) tracksBy.set(t.activity_id, []);
    tracksBy.get(t.activity_id).push(trackSummaryRow(t));
  }
  const actsBy = new Map();
  for (const a of activities) {
    if (!actsBy.has(a.day_id)) actsBy.set(a.day_id, []);
    actsBy.get(a.day_id).push({ ...activityRow(a, tracksBy.get(a.id) || []), gear: gearBy.get(a.id) || [] });
  }
  return days.map((d) => ({ ...d, activities: actsBy.get(d.id) || [] }));
}

const TRACK_COLS = 'id, activity_id, day_id, filename, format, summary, bbox, start_time';

/** Adds the tracks of the originals of family copies (family.js) to `tracks`, as the copies' own. */
function withSharedTracks(acts, tracks) {
  const q = db.prepare(`SELECT ${TRACK_COLS} FROM tracks WHERE activity_id = ? ORDER BY start_time`);
  const own = new Set(tracks.map((t) => t.activity_id));
  for (const c of acts) if (c.shared_from && !own.has(c.id)) for (const t of q.all(c.shared_from)) tracks.push({ ...t, activity_id: c.id, day_id: c.day_id });
  return tracks;
}

function dayWithActivities(day) {
  const acts = db.prepare('SELECT * FROM activities WHERE day_id = ? ORDER BY position, id').all(day.id);
  const tracks = db.prepare(`SELECT ${TRACK_COLS} FROM tracks WHERE day_id = ? AND activity_id IS NOT NULL ORDER BY start_time`).all(day.id);
  return assemble([day], acts, withSharedTracks(acts, tracks), new Map(acts.map((a) => [a.id, gearStore.gearOfActivity(a.id)])))[0];
}

function listDays(userId) {
  const days = db.prepare('SELECT * FROM days WHERE user_id = ?').all(userId);
  const acts = db.prepare('SELECT * FROM activities WHERE user_id = ? ORDER BY day_id, position, id').all(userId);
  const tracks = db.prepare(`SELECT ${TRACK_COLS} FROM tracks WHERE user_id = ? AND activity_id IS NOT NULL ORDER BY start_time`).all(userId);
  return assemble(days, acts, withSharedTracks(acts, tracks), gearStore.gearByActivity(userId));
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
 * Puts each activity's pin on its first track (summit for tours and hikes,
 * start otherwise) unless the user placed it; an activity that lost its
 * track falls back to its place name. Then the day's summary.
 */
function pinDayToTrack(dayId) {
  const first = db.prepare('SELECT summary FROM tracks WHERE activity_id = ? ORDER BY start_time LIMIT 1');
  for (const a of db.prepare('SELECT id, sport, type, location, coord_source FROM activities WHERE day_id = ?').all(dayId)) {
    if (a.coord_source === 'manual') continue;
    const t = first.get(a.id);
    if (t) {
      const s = JSON.parse(t.summary);
      const summit = SUMMIT_TYPES.has(`${a.sport}:${a.type}`) && s.summit_lat != null;
      const lat = summit ? s.summit_lat : s.start_lat;
      const lon = summit ? s.summit_lon : s.start_lon;
      if (lat != null && lon != null) db.prepare("UPDATE activities SET lat = ?, lon = ?, coord_source = 'track' WHERE id = ?").run(lat, lon, a.id);
    } else if (a.coord_source === 'track' || !a.coord_source) {
      const place = lookupPlace(a.location);
      db.prepare('UPDATE activities SET lat = ?, lon = ?, coord_source = ? WHERE id = ?')
        .run(place?.lat ?? null, place?.lon ?? null, place ? 'approx' : null, a.id);
    }
  }
  syncDay(dayId);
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
// types recorded in legs (sports.js `legs`: Hike & Fly, Skitour & Fly): walk/skin-up tracks and flight tracks
const LEG_TYPES = new Set(SPORTS.flatMap((s) => s.types.filter((t) => t.legs).map((t) => `${s.key}:${t.key}`)));
// a flight track: an IGC file or the device said paragliding (not a combined "hike & fly" recording)
const isFlightTrack = (s) => s.suggested_sport === 'paragliding' && !LEG_TYPES.has(`paragliding:${s.suggested_type}`);

/**
 * What an activity's tracks say about it: { cols: { vertical_m, distance_m,
 * duration_s }, details: { … } } – only values the tracks give (null = none).
 * Pure: the activity's own values are not looked at.
 */
function trackTotals(a, summaries) {
  const sum = (k, list = summaries) => list.reduce((acc, s) => acc + (s[k] || 0), 0);
  const round = (v) => (v ? Math.round(v) : null);
  // Hike & Fly / Skitour & Fly with the ascent and the flight as separate tracks:
  // vertical from the ascent only (thermals are no vertical), airtime and flights from the flights
  const flights = summaries.filter(isFlightTrack);
  const ground = summaries.filter((s) => !isFlightTrack(s));
  const legs = LEG_TYPES.has(`${a.sport}:${a.type}`) && flights.length > 0 && ground.length > 0;
  const cols = {
    vertical_m: legs ? round(sum('ascent_m', ground)) : ASSISTED_ASCENT.has(`${a.sport}:${a.type}`) ? null : round(sum('ascent_m')),
    distance_m: round(sum('distance_m')),
    duration_s: round(sum('duration_s')),
  };
  const details = {};
  if (a.sport === 'paragliding') {
    const air = a.type === 'flight' ? sum('duration_s') : legs ? sum('duration_s', flights) : 0;
    if (air) details.airtime_min = Math.min(1440, Math.round(air / 60));
    const maxEle = Math.max(0, ...summaries.map((s) => s.max_ele || 0));
    if (maxEle) details.max_alt_m = Math.min(9000, Math.round(maxEle));
    details.flights = Math.min(50, legs ? flights.length : summaries.length);
  }
  if (a.sport === 'ski' && ['tour', 'splitboard'].includes(a.type)) {
    // how far up a turned-back tour got (1.2.9)
    const d = (() => { try { return JSON.parse(a.details || '{}'); } catch { return {}; } })();
    const top = Math.max(0, ...summaries.map((s) => s.max_ele || 0));
    if (d.outcome === 'turned' && top) details.turn_alt_m = Math.min(9000, Math.round(top));
  }
  if (a.sport === 'diving') {
    // a dive computer's track: deepest point, and its coldest reading is the water
    const depth = Math.max(0, ...summaries.map((s) => s.max_depth_m || 0));
    if (depth && a.type !== 'snorkel') details.max_depth_m = Math.min(350, depth);
    const temps = summaries.map((s) => s.min_temp).filter((v) => v != null);
    if (depth && temps.length) details.water_temp_c = Math.max(-2, Math.min(40, Math.min(...temps)));
  }
  return { cols, details };
}

const trackSummaries = (activityId) => db.prepare('SELECT summary FROM tracks WHERE activity_id = ?').all(activityId).map((r) => JSON.parse(r.summary));

/** trackTotals of the tracks attached now (null without any) – taken before another track joins. */
function currentTrackTotals(activityId) {
  const a = db.prepare('SELECT * FROM activities WHERE id = ?').get(activityId);
  const summaries = a ? trackSummaries(activityId) : [];
  return summaries.length ? trackTotals(a, summaries) : null;
}

/**
 * Fills the activity's empty totals and detail fields from its tracks. `before`
 * (currentTrackTotals from before a track was added): a value that still equals
 * what the earlier tracks gave counts as empty too, so a second track (the
 * flight of a Hike & Fly, the rest of a ride) updates it; typed-in values stay.
 */
function fillActivityFromTracks(activityId, { before = null } = {}) {
  const a = db.prepare('SELECT * FROM activities WHERE id = ?').get(activityId);
  if (!a) return;
  const summaries = trackSummaries(activityId);
  if (!summaries.length) return;
  const now = trackTotals(a, summaries);
  const free = (v, old) => v == null || (old != null && v === old);
  const patch = {};
  for (const [k, v] of Object.entries(now.cols)) if (v != null && v !== a[k] && free(a[k], before?.cols[k])) patch[k] = v;
  const details = JSON.parse(a.details || '{}');
  let changed = false;
  for (const [k, v] of Object.entries(now.details)) {
    if (v != null && v !== details[k] && free(details[k], before?.details[k])) { details[k] = v; changed = true; }
  }
  if (changed) patch.details = JSON.stringify(details);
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
  if (db.prepare('SELECT 1 FROM activities WHERE day_id = ? AND shared_from IS NOT NULL').get(from.id)) throw new InputError(SHARED_MSG);
  let pos = db.prepare('SELECT COALESCE(MAX(position), -1) AS p FROM activities WHERE day_id = ?').get(keep.id).p;
  for (const a of db.prepare('SELECT id FROM activities WHERE day_id = ? ORDER BY position, id').all(from.id)) {
    db.prepare('UPDATE activities SET day_id = ?, position = ? WHERE id = ?').run(keep.id, ++pos, a.id);
  }
  db.prepare('UPDATE tracks SET day_id = ? WHERE day_id = ?').run(keep.id, from.id);
  // place, crew, notes … travel with their activities; the summary follows
  touchDay(keep.id);
  syncDay(keep.id);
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
  assertNotShared(keep); assertNotShared(drop);
  db.prepare('UPDATE tracks SET activity_id = ? WHERE activity_id = ?').run(keep.id, drop.id);
  // a dive's depth profile (dive-import.js) goes along unless the kept one has its own
  db.prepare('UPDATE OR IGNORE dive_profiles SET activity_id = ? WHERE activity_id = ?').run(keep.id, drop.id);
  const out = { ...keep, details: { ...JSON.parse(drop.details || '{}'), ...JSON.parse(keep.details || '{}') } };
  for (const c of ['conditions', 'vertical_m', 'distance_m', 'duration_s', 'time_from', 'time_to', 'location', 'squad', 'weather', 'rating']) if (empty(out[c]) && !empty(drop[c])) out[c] = drop[c];
  if (!empty(drop.notes) && drop.notes !== out.notes) out.notes = empty(out.notes) ? drop.notes : `${out.notes}\n\n${drop.notes}`.slice(0, 5000);
  if (empty(out.lat) && !empty(drop.lat)) Object.assign(out, { lat: drop.lat, lon: drop.lon, coord_source: drop.coord_source });
  const ext = empty(out.external_id) ? drop.external_id : out.external_id;
  gearStore.addActivityGear(keep.id, gearStore.gearOfActivity(drop.id));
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
    assertNotShared(a);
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
    const place = placeIsSummit(a) && 'summit' in set ? { location: splitList(details.summit)[0] || null } : {};
    updateActivity(a.id, { ...a, ...place, details });
    touched.add(a.day_id);
  }
  for (const d of touched) touchDay(d);
  return unique.length;
});

/**
 * One activity entered or edited on its own (the "+" and "Bearbeiten" of the
 * app since 1.0.18): `body` = { date | year/season, day_count?, activity }.
 * With an exact date the activity joins the user's day of that date (made
 * if there is none); an undated or month-only entry gets a day of its own,
 * unless it is edited and keeps its date. Moving an activity to another
 * date takes its tracks along; a day left empty goes. Answers
 * { dayId, activityId }.
 */
const saveActivity = db.transaction((userId, body, actId = null) => {
  const b = body || {};
  const existing = actId != null ? getActivity(userId, actId) : null;
  assertNotShared(existing);
  if (actId != null && !existing) throw new InputError(`Activity ${actId} not found`);
  const when = normalizeDay({ date: b.date ?? null, ...(has(b, 'year') ? { year: b.year } : {}), ...(has(b, 'season') ? { season: b.season } : {}) });
  let target = null;
  const cur = existing ? getDay(userId, existing.day_id) : null;
  if (when.date_precision === 'day') {
    target = cur && cur.date === when.date && cur.date_precision === 'day' ? cur
      : db.prepare("SELECT * FROM days WHERE user_id = ? AND date = ? AND date_precision = 'day' ORDER BY id LIMIT 1").get(userId, when.date) || null;
  } else if (cur && cur.date_precision === when.date_precision && (cur.date || null) === (when.date || null)
    && (when.date || ((cur.year ?? null) === (when.year ?? null) && (cur.season ?? null) === (when.season ?? null)))) target = cur;
  if (!target) {
    const id = insertDay(userId, { ...when, source: 'manual', day_count: has(b, 'day_count') ? intOrNull(b.day_count, 1, 60) || 1 : 1 });
    target = getDay(userId, id);
  } else if (has(b, 'day_count')) {
    db.prepare('UPDATE days SET day_count = ? WHERE id = ?').run(intOrNull(b.day_count, 1, 60) || 1, target.id);
  }
  const nextPos = () => db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM activities WHERE day_id = ?').get(target.id).p;
  const gear = b.activity && Array.isArray(b.activity.gear) ? gearStore.ownGearIds(userId, b.activity.gear) : undefined;
  let activityId;
  if (existing) {
    activityId = existing.id;
    const act = normalizeActivity(b.activity || {}, existing);
    if (target.id !== existing.day_id) {
      act.position = nextPos();
      db.prepare('UPDATE activities SET day_id = ? WHERE id = ?').run(target.id, existing.id);
      db.prepare('UPDATE tracks SET day_id = ? WHERE activity_id = ?').run(target.id, existing.id);
      const left = db.prepare('SELECT id FROM activities WHERE day_id = ? ORDER BY position, id').all(existing.day_id);
      if (!left.length) db.prepare('DELETE FROM days WHERE id = ?').run(existing.day_id);
      else {
        left.forEach((a, i) => db.prepare('UPDATE activities SET position = ? WHERE id = ?').run(i, a.id));
        touchDay(existing.day_id);
        pinDayToTrack(existing.day_id);
      }
    }
    updateActivity(existing.id, act);
    if (gear) gearStore.setActivityGear(userId, existing.id, gear);
  } else {
    activityId = insertActivity(userId, target.id, { ...normalizeActivity(b.activity || {}), position: nextPos() }, gear);
  }
  fillActivityFromTracks(activityId); // e.g. the turn-back point once a tour is marked "turned back"
  pinDayToTrack(target.id);
  touchDay(target.id);
  return { dayId: target.id, activityId };
});

/** A recording's title and description as notes text ('' when it has neither). */
function trackNote(name, description) {
  return [name, description].map((x) => (x == null ? '' : String(x).trim())).filter(Boolean)
    .filter((x, i, a) => a.indexOf(x) === i).join('\n').slice(0, 5000);
}

/** Adds a recording's title/description to an activity's notes, once. */
function appendNote(activityId, note) {
  if (!note) return;
  const a = db.prepare('SELECT notes FROM activities WHERE id = ?').get(activityId);
  if (!a || (a.notes || '').includes(note)) return;
  db.prepare('UPDATE activities SET notes = ? WHERE id = ?').run([a.notes, note].filter(Boolean).join('\n\n').slice(0, 5000), activityId);
}

const BULK_FIELDS = ['location', 'weather', 'squad', 'rating', 'notes', 'conditions'];

/**
 * Many activities at once (Tage → "Mehrere bearbeiten"). `set` holds only
 * the ticked fields (location, weather, squad, rating, notes, conditions;
 * '' clears); `addSquad` adds names to each crew (no doubles, any case);
 * `retype` { sport, type } switches them to another sport/type (details the
 * new type lacks are dropped, as in the day form); `addGear` / `removeGear`
 * link or unlink gear ids; `details` { field: value } sets detail fields of
 * sports.js (Liftkarte / Pass, price, lift rides …; '' / [] clears) on each
 * activity whose sport/type – after a retype – has that field, the others
 * are left alone; a field none of them has is refused. One transaction: one
 * bad id or value changes nothing. Answers the number of activities.
 */
const bulkEditActivities = db.transaction((userId, body) => {
  const { activities, set = {}, addSquad, retype, details } = body || {};
  const addGear = body?.addGear == null ? [] : gearStore.ownGearIds(userId, body.addGear);
  const removeGear = body?.removeGear == null ? [] : gearStore.ownGearIds(userId, body.removeGear);
  if (!Array.isArray(activities) || !activities.length || activities.length > 5000) throw new InputError('activities must be a list of 1 to 5000 ids');
  if (!set || typeof set !== 'object' || Array.isArray(set)) throw new InputError('set must be an object');
  const bad = Object.keys(set).find((k) => !BULK_FIELDS.includes(k));
  if (bad) throw new InputError(`${bad} cannot be set on many activities`);
  const add = text(addSquad, 300);
  if (add && has(set, 'squad')) throw new InputError('Either set or add the crew');
  if (retype && (typeof retype !== 'object' || !retype.sport || !retype.type)) throw new InputError('retype needs sport and type');
  if (details != null && (typeof details !== 'object' || Array.isArray(details))) throw new InputError('details must be an object');
  const dKeys = Object.keys(details || {});
  if (!Object.keys(set).length && !add && !retype && !addGear.length && !removeGear.length && !dKeys.length) throw new InputError('Nothing to change');
  const ids = [...new Set(activities.map(Number))];
  const fieldsOf = (sport, type) => sportOf(sport).fields.filter((f) => !f.types || f.types.includes(type)).map((f) => f.key);
  const used = new Set();
  for (const id of ids) {
    const a = getActivity(userId, id);
    if (!a) throw new InputError(`Activity ${id} not found`);
    assertNotShared(a);
    const patch = { ...set };
    if (add) {
      const names = (a.squad || '').split(',').map((x) => x.trim()).filter(Boolean);
      for (const n of add.split(',').map((x) => x.trim()).filter(Boolean)) {
        if (!names.some((x) => x.toLowerCase() === n.toLowerCase())) names.push(n);
      }
      patch.squad = names.join(', ');
    }
    if (retype) Object.assign(patch, { sport: String(retype.sport), type: String(retype.type) });
    let next = Object.keys(patch).length ? normalizeActivity(patch, a) : null;
    const own = dKeys.length ? fieldsOf(next ? next.sport : a.sport, next ? next.type : a.type) : [];
    const mine = dKeys.filter((k) => own.includes(k));
    if (mine.length) {
      const part = Object.fromEntries(mine.map((k) => [k, details[k]]));
      let checked;
      try {
        checked = normalizeActivity({ details: part }, { ...(next || a), details: {} }).details;
      } catch (e) {
        if (e instanceof InputError) throw new InputError(`${e.message} (activity ${a.id})`);
        throw e;
      }
      const cur = next ? { ...next.details } : JSON.parse(a.details || '{}');
      for (const k of mine) {
        if (checked[k] === undefined) delete cur[k];
        else cur[k] = checked[k];
        used.add(k);
      }
      next = { ...(next || a), details: cur };
      if (placeIsSummit(next) && mine.includes('summit')) next.location = splitList(cur.summit)[0] || null; // the place follows
    }
    if (next) updateActivity(a.id, next);
    gearStore.removeActivityGear(a.id, removeGear);
    gearStore.addActivityGear(a.id, addGear);
    touchDay(a.day_id);
  }
  const none = dKeys.find((k) => !used.has(k));
  if (none) throw new InputError(`None of these activities has the field ${none}`);
  return ids.length;
});

/**
 * Deletes many activities (with their tracks); a day left without any goes
 * too. Answers { deleted, daysDeleted, tracks } – the track files to remove.
 */
const bulkDeleteActivities = db.transaction((userId, activities) => {
  if (!Array.isArray(activities) || !activities.length || activities.length > 5000) throw new InputError('activities must be a list of 1 to 5000 ids');
  const ids = [...new Set(activities.map(Number))];
  const rows = ids.map((id) => getActivity(userId, id) || (() => { throw new InputError(`Activity ${id} not found`); })());
  const tracks = [];
  const days = new Set();
  for (const a of rows) {
    tracks.push(...db.prepare('SELECT id, format FROM tracks WHERE activity_id = ?').all(a.id));
    db.prepare('DELETE FROM tracks WHERE activity_id = ?').run(a.id);
    db.prepare('DELETE FROM activities WHERE id = ?').run(a.id);
    days.add(a.day_id);
  }
  let daysDeleted = 0;
  for (const d of days) {
    const left = db.prepare('SELECT id FROM activities WHERE day_id = ? ORDER BY position, id').all(d);
    if (!left.length) { db.prepare('DELETE FROM days WHERE id = ?').run(d); daysDeleted++; continue; }
    left.forEach((a, i) => db.prepare('UPDATE activities SET position = ? WHERE id = ?').run(i, a.id));
    touchDay(d);
    syncDay(d);
  }
  return { deleted: ids.length, daysDeleted, tracks };
});

module.exports = {
  mergeDays, mergeActivities, bulkSetDetails, saveActivity, bulkEditActivities, bulkDeleteActivities, syncDay, inheritDayFields, CONTEXT,
  InputError, assertNotShared, SPORTS, sportOf, isAssisted, normalizeDay, normalizeActivity, insertDay, updateDay, insertActivity, updateActivity, touchDay,
  createDay, getDay, getActivity, listDays, dayWithActivities, trackSummaryRow, trackFile, deleteTrackFiles, pinDayToTrack,
  fillActivityFromTracks, currentTrackTotals, trackNote, appendNote, splitList, LIST_SEP, placeIsSummit,
};
