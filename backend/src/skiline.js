// Skiline (skiline.cc) export (1.1.10): "Meine Daten herunterladen" gives a
// ZIP with <user-id>/items.json ("user-items"), tickets.json, userdata.json
// and the ski movies. Only items.json is read: items of type "S" are ski
// days scanned at the lifts (date, first/last lift in UTC, details liftRides,
// liftDistance, slopeDistance, altimeters, lifts [{ time, name }]); "M" are
// movies (skipped). Neither the place nor a track is in it.
//
// Safe to run again (next season, with the next export):
//   - one ski day per date: Skiline can hold a date several times (the same
//     ticket registered again) – the item with the most lift rides wins;
//   - a date that already has a ski resort / snowboard activity is merged:
//     only its EMPTY fields are filled (times, vertical, distance, duration,
//     lift rides, piste/lift km, place, external id) – nothing is overwritten,
//     so a second run finds nothing to do;
//   - a date with a day but no resort activity gets one added; a date
//     without a day becomes a new day (source 'skiline').
// Times: UTC → local time of the area (Japanese lift names → Asia/Tokyo,
// else Europe/Vienna, which is the time of all Alpine countries); when the
// local date differs from Skiline's date (night in UTC), no times are set.
const { db } = require('./db');
const store = require('./days-store');
const { openZipFile } = require('./parsers/xlsx');
const fs = require('fs');

const ITEMS_RE = /(^|\/)items\.json$/i;

/** The items of an upload: the export ZIP or its items.json. */
function readSkilineFile(file) {
  const head = Buffer.alloc(4);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, head, 0, 4, 0); } finally { fs.closeSync(fd); }
  let text;
  if (head.readUInt32LE(0) === 0x04034b50) {
    const zip = openZipFile(file);
    try {
      const name = zip.names().find((n) => ITEMS_RE.test(n) && !/(^|\/)(__MACOSX|\.)/.test(n));
      if (!name) throw Object.assign(new Error('No items.json in this ZIP – is it the Skiline export?'), { code: 'not_skiline' });
      text = zip.read(name).toString('utf8');
    } finally { zip.close?.(); }
  } else text = fs.readFileSync(file, 'utf8');
  let json;
  try { json = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw Object.assign(new Error('Not a Skiline export (no JSON)'), { code: 'not_skiline' }); }
  const items = Array.isArray(json) ? json : json?.['user-items'];
  if (!Array.isArray(items)) throw Object.assign(new Error('Not a Skiline export (no user-items)'), { code: 'not_skiline' });
  return items;
}

const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
/** HH:MM and the date of an UTC time in a time zone. */
function localOf(isoUtc, timeZone) {
  const t = Date.parse(`${String(isoUtc).replace(/Z$/, '')}Z`);
  if (!Number.isFinite(t)) return null;
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date(t)).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hm: `${parts.hour}:${parts.minute}`, ms: t };
}

/**
 * Ski days of the items, one per date, oldest first: { date, from, to,
 * duration_s, rides, lift_m, piste_m, vertical_m, lifts (names, by use),
 * card, tz, dropped (other items of that date) }.
 */
function skilineDays(items) {
  const byDate = new Map();
  for (const it of items) {
    if (it['item_item.type'] !== 'S' || it['item_user_item.deleted'] || it['item_item.disqualified'] || it['item_user_item.disqualified']) continue;
    const date = it['item_item.date'];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) continue;
    byDate.set(date, [...(byDate.get(date) || []), it]);
  }
  const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);
  const out = [];
  for (const [date, list] of byDate) {
    const score = (it) => {
      const d = it['item_item.details'] || {};
      return [num(d.liftRides), num(d.slopeDistance) + num(d.liftDistance), String(it['item_item.created_at'] || '')];
    };
    list.sort((a, b) => {
      const x = score(a); const y = score(b);
      return y[0] - x[0] || y[1] - x[1] || (y[2] > x[2] ? 1 : y[2] < x[2] ? -1 : 0);
    });
    const it = list[0];
    const d = it['item_item.details'] || {};
    const names = (d.lifts || []).map((l) => String(l?.name || '').trim()).filter((n) => n && n !== '-');
    const counts = new Map();
    for (const n of names) counts.set(n, (counts.get(n) || 0) + 1);
    const tz = names.some((n) => CJK.test(n)) ? 'Asia/Tokyo' : 'Europe/Vienna';
    const s = localOf(it['item_item.start_time'], tz);
    const e = localOf(it['item_item.end_time'], tz);
    const sameDay = s && e && s.date === date && e.date === date && e.ms > s.ms;
    out.push({
      date,
      from: sameDay ? s.hm : null,
      to: sameDay ? e.hm : null,
      duration_s: s && e && e.ms > s.ms ? Math.round((e.ms - s.ms) / 1000) : null,
      rides: num(d.liftRides) || null,
      lift_m: num(d.liftDistance) || null,
      piste_m: num(d.slopeDistance) || null,
      vertical_m: num(d.altimeters) || null,
      lifts: [...counts].sort((a, b) => b[1] - a[1]).map(([n]) => n),
      card: (it['item_item.external_ids'] || [])[0]?.number || null,
      tz,
      dropped: list.length - 1,
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Trips: consecutive dates (≤ 3 days apart) on the same card – one place for each. */
function tripsOf(days) {
  const trips = [];
  for (const d of days) {
    const last = trips[trips.length - 1];
    const prev = last?.days[last.days.length - 1];
    if (last && prev.card === d.card && (Date.parse(d.date) - Date.parse(prev.date)) / 86400000 <= 3) last.days.push(d);
    else trips.push({ id: trips.length, days: [d] });
  }
  return trips;
}

const RESORT = new Set(['resort', 'snowboard']);
const km = (m) => (m ? Math.round(m / 100) / 10 : null);

/**
 * What importing would do for each day of the user: { status: 'new' |
 * 'add' | 'merge' | 'nothing', dayId, activityId, place (the day's), fills
 * (field names) }.
 */
function planDay(userId, d) {
  const day = db.prepare("SELECT id, location FROM days WHERE user_id = ? AND date = ? AND date_precision = 'day' ORDER BY id LIMIT 1").get(userId, d.date);
  if (!day) return { status: 'new', fills: [] };
  const acts = db.prepare('SELECT * FROM activities WHERE day_id = ? ORDER BY position, id').all(day.id);
  const act = acts.find((a) => a.sport === 'ski' && RESORT.has(a.type));
  if (!act) return { status: 'add', dayId: day.id, place: day.location || null, fills: [] };
  const fills = mergeFields(act, d, null).fields;
  return { status: fills.length ? 'merge' : 'nothing', dayId: day.id, activityId: act.id, place: act.location || day.location || null, fills };
}

/** The empty fields of an activity row that the Skiline day fills: { row (changed copy), fields }. */
function mergeFields(act, d, place) {
  const row = { ...act, details: typeof act.details === 'string' ? JSON.parse(act.details || '{}') : { ...(act.details || {}) } };
  const fields = [];
  const empty = (v) => v === null || v === undefined || v === '';
  const set = (k, v) => { if (!empty(v) && empty(row[k])) { row[k] = v; fields.push(k); } };
  const setD = (k, v) => { if (!empty(v) && empty(row.details[k])) { row.details[k] = v; fields.push(k); } };
  if (d.from && d.to && empty(row.time_from) && empty(row.time_to)) { row.time_from = d.from; row.time_to = d.to; fields.push('time'); }
  set('vertical_m', d.vertical_m);
  set('distance_m', (d.piste_m || 0) + (d.lift_m || 0) || null);
  set('duration_s', d.duration_s);
  setD('lift_rides', d.rides);
  setD('piste_km', km(d.piste_m));
  setD('lift_km', km(d.lift_m));
  set('location', place);
  if (fields.length) set('external_id', `skiline:${d.date}`);
  return { row, fields };
}

/** A new resort activity from a Skiline day. */
function newActivity(d, place) {
  return store.normalizeActivity({
    sport: 'ski', type: 'resort',
    vertical_m: d.vertical_m, distance_m: (d.piste_m || 0) + (d.lift_m || 0) || null, duration_s: d.duration_s,
    time_from: d.from, time_to: d.to,
    details: { lift_rides: d.rides, piste_km: km(d.piste_m), lift_km: km(d.lift_m) },
    location: place || null,
  });
}

/** The preview: trips with their days and what would happen to each. */
function preview(userId, items) {
  const days = skilineDays(items);
  const trips = tripsOf(days).map((tr) => ({
    id: tr.id,
    lifts: [...new Set(tr.days.flatMap((d) => d.lifts))].slice(0, 6),
    tz: tr.days[0].tz,
    days: tr.days.map((d) => ({ ...d, lifts: d.lifts.slice(0, 4), ...planDay(userId, d) })),
  }));
  for (const tr of trips) tr.place = tr.days.map((d) => d.place).find(Boolean) || null;
  const all = trips.flatMap((t) => t.days);
  const count = (s) => all.filter((d) => d.status === s).length;
  return {
    trips,
    counts: { days: all.length, new: count('new'), add: count('add'), merge: count('merge'), nothing: count('nothing'), dropped: all.reduce((s, d) => s + d.dropped, 0), movies: items.filter((it) => it['item_item.type'] === 'M').length },
  };
}

/**
 * Imports: places = { tripId: 'Warth' } (for new days and empty places).
 * Returns the counts of what was done.
 */
function importSkiline(userId, items, places = {}) {
  const { trips } = preview(userId, items);
  const done = { created: 0, added: 0, merged: 0, unchanged: 0 };
  const run = db.transaction(() => {
    for (const tr of trips) {
      const place = String(places[tr.id] ?? '').trim().slice(0, 200) || null;
      for (const d of tr.days) {
        const plan = planDay(userId, d); // again, inside the transaction
        if (plan.status === 'new') {
          const day = store.normalizeDay({ date: d.date, date_precision: 'day', day_count: 1 });
          store.createDay(userId, { ...day, source: 'skiline' }, [{ ...newActivity(d, place), external_id: `skiline:${d.date}` }]);
          done.created++;
        } else if (plan.status === 'add') {
          const pos = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM activities WHERE day_id = ?').get(plan.dayId).p;
          store.insertActivity(userId, plan.dayId, { ...newActivity(d, place), external_id: `skiline:${d.date}`, position: pos });
          store.touchDay(plan.dayId);
          done.added++;
        } else {
          const act = db.prepare('SELECT * FROM activities WHERE id = ?').get(plan.activityId);
          const { row, fields } = mergeFields(act, d, place);
          if (!fields.length) { done.unchanged++; continue; }
          store.updateActivity(act.id, row);
          store.touchDay(plan.dayId);
          done.merged++;
        }
      }
    }
  });
  run();
  return done;
}

module.exports = { readSkilineFile, skilineDays, tripsOf, preview, importSkiline, localOf };
