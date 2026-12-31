// Gear tracker (1.1): the user's gear, its links to activities and its usage.
// Usage is counted on every request from the linked activities, never
// stored. Kinds: public/app/gear-kinds.js (shared with the browser).
const { db } = require('./db');
const GEAR_KINDS = require('../public/app/gear-kinds.js');
const SPORTS = require('../public/app/sports.js');

const KIND_KEYS = new Set(GEAR_KINDS.map((k) => k.key));
const UNITS = ['km', 'hm', 'days', 'h', 'activities'];
const DEFAULT_KEYS = new Set(SPORTS.flatMap((s) => [s.key, ...s.types.map((t) => `${s.key}:${t.key}`)]));

class GearInputError extends Error {}

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const text = (v, max) => {
  if (v === undefined || v === null) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
};
const num = (v, max, name) => {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > max) throw new GearInputError(`${name} must be a number from 0 to ${max}`);
  return n;
};
const date = (v, name) => {
  if (v === undefined || v === null || v === '') return null;
  const s = String(v).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))) throw new GearInputError(`${name} must be a date YYYY-MM-DD`);
  return s;
};
const unit = (v, name) => {
  if (v === undefined || v === null || v === '') return null;
  if (!UNITS.includes(v)) throw new GearInputError(`${name} must be one of ${UNITS.join(', ')}`);
  return v;
};

const COLS = ['name', 'kind', 'brand', 'notes', 'bought', 'retired', 'start_km', 'start_days', 'start_hours',
  'life_value', 'life_unit', 'service_value', 'service_unit', 'serviced_at', 'defaults', 'price'];

/** Request body → row; fields left out keep the existing row's values. */
function normalizeGear(body, existing = null) {
  const b = body || {};
  const pick = (k, fn) => (has(b, k) ? fn(b[k]) : existing ? existing[k] : fn(undefined));
  const row = {
    name: pick('name', (v) => text(v, 80)),
    kind: pick('kind', (v) => (v === undefined || v === null || v === '' ? 'other' : v)),
    brand: pick('brand', (v) => text(v, 80)),
    notes: pick('notes', (v) => (v == null || String(v).trim() === '' ? null : String(v).trim().slice(0, 2000))),
    bought: pick('bought', (v) => date(v, 'bought')),
    retired: pick('retired', (v) => date(v, 'retired')),
    start_km: pick('start_km', (v) => num(v, 1e6, 'start_km')),
    start_days: pick('start_days', (v) => { const n = num(v, 1e5, 'start_days'); return n == null ? null : Math.round(n); }),
    start_hours: pick('start_hours', (v) => num(v, 1e5, 'start_hours')),
    life_value: pick('life_value', (v) => num(v, 1e7, 'life_value')),
    life_unit: pick('life_unit', (v) => unit(v, 'life_unit')),
    service_value: pick('service_value', (v) => num(v, 1e7, 'service_value')),
    service_unit: pick('service_unit', (v) => unit(v, 'service_unit')),
    serviced_at: pick('serviced_at', (v) => date(v, 'serviced_at')),
    price: pick('price', (v) => { const n = num(typeof v === 'string' ? v.replace(/[€\s]/g, '').replace(',', '.') : v, 1e6, 'price'); return n == null ? null : Math.round(n * 100) / 100; }),
    defaults: has(b, 'defaults') ? (() => {
      if (!Array.isArray(b.defaults)) throw new GearInputError('defaults must be a list');
      const bad = b.defaults.find((k) => !DEFAULT_KEYS.has(k));
      if (bad) throw new GearInputError(`Unknown sport or type ${bad}`);
      return JSON.stringify([...new Set(b.defaults)]);
    })() : existing ? existing.defaults : '[]',
  };
  if (!row.name) throw new GearInputError('Name is required');
  if (!KIND_KEYS.has(row.kind)) throw new GearInputError(`Unknown kind ${row.kind}`);
  if (row.life_value && !row.life_unit) throw new GearInputError('life_unit is required with life_value');
  if (row.service_value && !row.service_unit) throw new GearInputError('service_unit is required with service_value');
  if (row.bought && row.retired && row.retired < row.bought) throw new GearInputError('retired must not be before bought');
  return row;
}

const getGear = (userId, id) => db.prepare('SELECT * FROM gear WHERE id = ? AND user_id = ?').get(Number(id), userId) || null;

function createGear(userId, body) {
  const row = normalizeGear(body);
  return db.prepare(`INSERT INTO gear (user_id, ${COLS.join(', ')}) VALUES (?, ${COLS.map(() => '?').join(', ')})`)
    .run(userId, ...COLS.map((c) => row[c])).lastInsertRowid;
}

function updateGear(userId, id, body) {
  const old = getGear(userId, id);
  if (!old) return false;
  const row = normalizeGear(body, old);
  db.prepare(`UPDATE gear SET ${COLS.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`).run(...COLS.map((c) => row[c]), old.id);
  return true;
}

const deleteGear = (userId, id) => db.prepare('DELETE FROM gear WHERE id = ? AND user_id = ?').run(Number(id), userId).changes > 0;

/** The user's gear with usage: all of it, and since the last service. */
function listGear(userId) {
  const gear = db.prepare('SELECT * FROM gear WHERE user_id = ? ORDER BY retired IS NOT NULL, name COLLATE NOCASE').all(userId);
  const uses = db.prepare(`
    SELECT ag.gear_id, a.day_id, a.distance_m, a.vertical_m, a.duration_s, d.date, d.date_precision, d.day_count
    FROM activity_gear ag JOIN activities a ON a.id = ag.activity_id JOIN days d ON d.id = a.day_id
    WHERE a.user_id = ?`).all(userId);
  const by = new Map();
  for (const u of uses) {
    if (!by.has(u.gear_id)) by.set(u.gear_id, []);
    by.get(u.gear_id).push(u);
  }
  const tally = (list) => {
    const days = new Map();
    let km = 0; let hm = 0; let h = 0; let first = null; let last = null;
    for (const u of list) {
      days.set(u.day_id, u.day_count || 1);
      km += (u.distance_m || 0) / 1000;
      hm += u.vertical_m || 0;
      h += (u.duration_s || 0) / 3600;
      if (u.date && u.date_precision === 'day') {
        if (!first || u.date < first) first = u.date;
        if (!last || u.date > last) last = u.date;
      }
    }
    return { activities: list.length, days: [...days.values()].reduce((s, n) => s + n, 0), km, hm, h, first, last };
  };
  return gear.map((g) => {
    const list = by.get(g.id) || [];
    const usage = tally(list);
    usage.km += g.start_km || 0;
    usage.days += g.start_days || 0;
    usage.h += g.start_hours || 0;
    // since the last service: only exactly dated activities on or after it
    const sinceService = g.serviced_at ? tally(list.filter((u) => u.date_precision === 'day' && u.date >= g.serviced_at)) : usage;
    return { ...g, defaults: JSON.parse(g.defaults || '[]'), usage, since_service: sinceService };
  });
}

/** { activityId: [gearId …] } for the given activities (all of the user's when ids is null). */
function gearByActivity(userId) {
  const out = new Map();
  for (const r of db.prepare('SELECT ag.activity_id, ag.gear_id FROM activity_gear ag JOIN gear g ON g.id = ag.gear_id WHERE g.user_id = ? ORDER BY g.name COLLATE NOCASE').all(userId)) {
    if (!out.has(r.activity_id)) out.set(r.activity_id, []);
    out.get(r.activity_id).push(r.gear_id);
  }
  return out;
}

function gearOfActivity(activityId) {
  return db.prepare('SELECT ag.gear_id FROM activity_gear ag JOIN gear g ON g.id = ag.gear_id WHERE ag.activity_id = ? ORDER BY g.name COLLATE NOCASE').all(activityId).map((r) => r.gear_id);
}

/** Checks that every id is a gear item of the user; answers the unique numbers. */
function ownGearIds(userId, ids) {
  if (!Array.isArray(ids)) throw new GearInputError('gear must be a list of ids');
  const list = [...new Set(ids.map(Number))];
  for (const id of list) if (!getGear(userId, id)) throw new GearInputError(`Gear ${id} not found`);
  return list;
}

/** Replaces an activity's gear (ids already checked or checked here). */
function setActivityGear(userId, activityId, ids) {
  const list = ownGearIds(userId, ids);
  db.prepare('DELETE FROM activity_gear WHERE activity_id = ?').run(activityId);
  const ins = db.prepare('INSERT OR IGNORE INTO activity_gear (activity_id, gear_id) VALUES (?, ?)');
  for (const g of list) ins.run(activityId, g);
}

function addActivityGear(activityId, ids) {
  const ins = db.prepare('INSERT OR IGNORE INTO activity_gear (activity_id, gear_id) VALUES (?, ?)');
  for (const g of ids) ins.run(activityId, g);
}

function removeActivityGear(activityId, ids) {
  const del = db.prepare('DELETE FROM activity_gear WHERE activity_id = ? AND gear_id = ?');
  for (const g of ids) del.run(activityId, g);
}

/**
 * Gear that new activities of this sport/type get on their own: listed for
 * "sport" or "sport:type", not retired by the date, not bought after it.
 */
function defaultGearFor(userId, sport, type, day = null) {
  const dated = day && day.date_precision === 'day' ? day.date : null;
  return db.prepare(`
    SELECT id FROM gear g WHERE user_id = ?
      AND EXISTS (SELECT 1 FROM json_each(g.defaults) WHERE value IN (?, ?))
      AND (retired IS NULL OR (? IS NOT NULL AND retired >= ?))
      AND (bought IS NULL OR ? IS NULL OR bought <= ?)`)
    .all(userId, sport, `${sport}:${type}`, dated, dated, dated, dated).map((r) => r.id);
}

/** Links the default gear to a new activity (row with user_id, day_id, sport, type). */
function applyDefaultGear(activityId) {
  const a = db.prepare('SELECT user_id, day_id, sport, type FROM activities WHERE id = ?').get(activityId);
  if (!a) return;
  const day = db.prepare('SELECT date, date_precision FROM days WHERE id = ?').get(a.day_id);
  addActivityGear(activityId, defaultGearFor(a.user_id, a.sport, a.type, day));
}

/**
 * Gear by name (Strava's "Activity Gear"): an item of that name, else a new
 * one whose kind fits the sport. Answers its id.
 */
function gearByName(userId, name, sport) {
  const n = text(name, 80);
  if (!n) return null;
  const found = db.prepare('SELECT id FROM gear WHERE user_id = ? AND name = ? COLLATE NOCASE').get(userId, n);
  if (found) return found.id;
  const kind = (GEAR_KINDS.find((k) => k.sports.includes(sport)) || { key: 'other' }).key;
  return createGear(userId, { name: n, kind });
}

module.exports = {
  GEAR_KINDS, UNITS, GearInputError, normalizeGear, getGear, createGear, updateGear, deleteGear, listGear,
  gearByActivity, gearOfActivity, ownGearIds, setActivityGear, addActivityGear, removeActivityGear,
  defaultGearFor, applyDefaultGear, gearByName,
};
