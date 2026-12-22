// Validation and shared queries for days, used by the days, import and
// track routes.
const fs = require('fs');
const path = require('path');
const { db, TRACK_DIR } = require('./db');
const { seasonOf } = require('./season');
const { lookupPlace } = require('./places');

class InputError extends Error {}

const TEXT_FIELDS = { location: 200, conditions: 300, squad: 300, weather: 200, avy: 20, pass: 200, ticket_price: 100, notes: 5000 };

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

/**
 * Builds a full day row from a request body, on top of `existing` for an
 * update. Throws InputError for invalid input.
 */
function normalizeDay(body, existing = null) {
  const b = body || {};
  const out = existing ? { ...existing } : {
    type: 'resort', date: null, date_precision: 'none', season: null, location: '', conditions: null, squad: null,
    weather: null, avy: null, vertical_m: null, day_count: 1, pass: null, ticket_price: null, notes: null,
    rating: null, lat: null, lon: null, coord_source: null, source: 'manual', sort_key: 0,
  };
  const has = (k) => Object.prototype.hasOwnProperty.call(b, k);

  if (has('type')) {
    if (b.type !== 'resort' && b.type !== 'tour') throw new InputError('type must be resort or tour');
    out.type = b.type;
  }
  if (has('date')) {
    const d = b.date ? String(b.date).trim() : '';
    if (!d) { out.date = null; out.date_precision = 'none'; }
    else if (/^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`))) { out.date = d; out.date_precision = 'day'; }
    else if (/^\d{4}-(0[1-9]|1[0-2])$/.test(d)) { out.date = d; out.date_precision = 'month'; }
    else throw new InputError('date must be YYYY-MM-DD or YYYY-MM');
  }
  if (out.date) out.season = seasonOf(out.date);
  else if (has('season')) {
    if (!/^\d{4}\/\d{2}$/.test(String(b.season || ''))) throw new InputError('season must look like 2025/26');
    out.season = b.season;
  }
  if (!out.season) throw new InputError('A date or a season is required');

  const locationBefore = out.location;
  for (const [k, max] of Object.entries(TEXT_FIELDS)) {
    if (has(k)) out[k] = text(b[k], max);
  }
  out.location = out.location || '';
  if (has('vertical_m')) out.vertical_m = intOrNull(b.vertical_m, 0, 20000);
  if (has('day_count')) out.day_count = intOrNull(b.day_count, 1, 60) || 1;
  if (has('rating')) out.rating = intOrNull(b.rating, 1, 5);

  // Coordinates: a pin the user set wins over the gazetteer; a track's
  // position is set by the track routes and kept unless the user moves it.
  if (has('lat') || has('lon')) {
    const lat = b.lat === null || b.lat === '' ? null : Number(b.lat);
    const lon = b.lon === null || b.lon === '' ? null : Number(b.lon);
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

const COLUMNS = ['season', 'date', 'date_precision', 'type', 'location', 'conditions', 'squad', 'weather', 'avy',
  'vertical_m', 'day_count', 'pass', 'ticket_price', 'notes', 'rating', 'lat', 'lon', 'coord_source', 'source', 'sort_key'];

function insertDay(userId, day) {
  const info = db.prepare(
    `INSERT INTO days (user_id, ${COLUMNS.join(', ')}) VALUES (?, ${COLUMNS.map(() => '?').join(', ')})`,
  ).run(userId, ...COLUMNS.map((c) => day[c] ?? null));
  return info.lastInsertRowid;
}

function updateDay(id, day) {
  db.prepare(
    `UPDATE days SET ${COLUMNS.map((c) => `${c} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`,
  ).run(...COLUMNS.map((c) => day[c] ?? null), id);
}

function getDay(userId, id) {
  return db.prepare('SELECT * FROM days WHERE id = ? AND user_id = ?').get(id, userId) || null;
}

function trackSummaryRow(t) {
  return { id: t.id, day_id: t.day_id, filename: t.filename, format: t.format, start_time: t.start_time, bbox: JSON.parse(t.bbox), ...JSON.parse(t.summary) };
}

function dayWithTracks(day) {
  const tracks = db.prepare('SELECT id, day_id, filename, format, summary, bbox, start_time FROM tracks WHERE day_id = ? ORDER BY start_time').all(day.id);
  return { ...day, tracks: tracks.map(trackSummaryRow) };
}

function listDays(userId) {
  const days = db.prepare('SELECT * FROM days WHERE user_id = ?').all(userId);
  const tracks = db.prepare('SELECT id, day_id, filename, format, summary, bbox, start_time FROM tracks WHERE user_id = ? AND day_id IS NOT NULL ORDER BY start_time').all(userId);
  const byDay = new Map();
  for (const t of tracks) {
    if (!byDay.has(t.day_id)) byDay.set(t.day_id, []);
    byDay.get(t.day_id).push(trackSummaryRow(t));
  }
  return days.map((d) => ({ ...d, tracks: byDay.get(d.id) || [] }));
}

function trackFile(track) {
  return path.join(TRACK_DIR, `${track.id}.${track.format}`);
}

function deleteTrackFiles(tracks) {
  for (const t of tracks) fs.rm(trackFile(t), { force: true }, () => {});
}

/** Puts the day's pin on its track (summit for a tour, start for a resort day) unless the user placed it. */
function pinDayToTrack(dayId) {
  const day = db.prepare('SELECT * FROM days WHERE id = ?').get(dayId);
  if (!day || day.coord_source === 'manual') return;
  const t = db.prepare('SELECT summary FROM tracks WHERE day_id = ? ORDER BY start_time LIMIT 1').get(dayId);
  if (t) {
    const s = JSON.parse(t.summary);
    const lat = day.type === 'tour' && s.summit_lat != null ? s.summit_lat : s.start_lat;
    const lon = day.type === 'tour' && s.summit_lon != null ? s.summit_lon : s.start_lon;
    db.prepare("UPDATE days SET lat = ?, lon = ?, coord_source = 'track' WHERE id = ?").run(lat, lon, dayId);
  } else if (day.coord_source === 'track') {
    const place = lookupPlace(day.location);
    db.prepare('UPDATE days SET lat = ?, lon = ?, coord_source = ? WHERE id = ?')
      .run(place?.lat ?? null, place?.lon ?? null, place ? 'approx' : null, dayId);
  }
}

module.exports = {
  InputError, normalizeDay, insertDay, updateDay, getDay, listDays, dayWithTracks, trackSummaryRow,
  trackFile, deleteTrackFiles, pinDayToTrack,
};
