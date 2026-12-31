// Skiline (skiline.cc) imports (1.1.10, CSV 1.1.11). Two sources, one way in:
//   - the season CSV from the website (download icon under a season; the
//     recommended way for a season – it names the ski area): columns
//     date (D.M.YYYY), ticket, resort, lifts (rides), vm (vertical), km
//     (piste km), min (minutes on the slopes); no clock times, no lift km;
//   - the data export from the app ("Request user data", the download
//     "skiline-cc-data"): <user-id>/items.json "user-items" – type "S" = a
//     ski day (date, first/last lift in UTC, details liftRides,
//     liftDistance, slopeDistance, altimeters, lifts [{ time, name }]),
//     "M" = a ski movie (skipped). No ski area name.
// Both become entries { date, rides, piste_m, lift_m, vertical_m,
// duration_s, from, to, resort, lifts, card }.
//
// Safe to run again (every season, both sources, in any order):
//   - a date can be there several times (Skiline splits a day by area, or
//     keeps the same ticket twice): the preview lists every entry of that
//     date and the user picks one or "add them up"; default = most rides;
//   - a date that already has a ski resort / snowboard activity is merged:
//     only its EMPTY fields are filled (times, vertical, distance, duration,
//     lift rides, piste/lift km, place, external id) – nothing is
//     overwritten, so a second run finds nothing to do; the user can also
//     untick any day;
//   - a date with a day but no resort activity gets one added; a date
//     without a day becomes a new day (source 'skiline').
// Times (export only): UTC → local time of the area (Japanese lift names →
// Asia/Tokyo, else Europe/Vienna = all Alpine countries); none when the
// local date differs from Skiline's date.
const fs = require('fs');
const { db } = require('./db');
const store = require('./days-store');
const { openZipFile } = require('./parsers/xlsx');
const match = require('./resort-match');

const ITEMS_RE = /(^|\/)items\.json$/i;
const notSkiline = (msg) => Object.assign(new Error(msg), { code: 'not_skiline' });
const num = (v) => {
  const n = Number(String(v ?? '').trim().replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
};

/* ---------------- reading ---------------- */

/** Splits CSV text (',' or ';', quotes) into rows of cells. */
function csvRows(text) {
  const firstLine = text.split(/\r?\n/, 1)[0];
  const sep = (firstLine.match(/;/g) || []).length > (firstLine.match(/,/g) || []).length ? ';' : ',';
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false; else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

// header names (English as downloaded; German / Italian guesses as fallback)
const COLS = {
  date: ['date', 'datum', 'data'],
  ticket: ['ticket', 'skipass', 'karte'],
  resort: ['resort', 'skigebiet', 'gebiet', 'area', 'comprensorio'],
  lifts: ['lifts', 'lift rides', 'liftfahrten', 'lifte', 'impianti'],
  vm: ['vm', 'hm', 'vertical', 'höhenmeter', 'altimeters'],
  km: ['km', 'pistenkilometer', 'distance'],
  min: ['min', 'minutes', 'minuten', 'minuti'],
};

/** "31.1.2026", "2026-01-31", "1/31/2026" (US) or "31/1/2026" → YYYY-MM-DD. */
function csvDate(s) {
  const v = String(s || '').trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(v);
  if (m) return ymd(+m[1], +m[2], +m[3]);
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(v);
  if (m) return ymd(+m[3], +m[2], +m[1]);
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v);
  if (m) return +m[1] > 12 ? ymd(+m[3], +m[2], +m[1]) : ymd(+m[3], +m[1], +m[2]);
  return null;
}
function ymd(y, mo, d) {
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Entries of the season CSV. */
function csvEntries(text) {
  const rows = csvRows(text.replace(/^\uFEFF/, ''));
  if (!rows.length) throw notSkiline('Empty CSV');
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = Object.fromEntries(Object.entries(COLS).map(([k, names]) => [k, head.findIndex((h) => names.includes(h))]));
  if (col.date < 0 || (col.lifts < 0 && col.vm < 0 && col.km < 0)) throw notSkiline('Not a Skiline season CSV (columns date, lifts, vm, km expected)');
  const out = [];
  const cell = (r, k) => (col[k] >= 0 ? String(r[col[k]] ?? '').trim() : '');
  for (const r of rows.slice(1)) {
    const date = csvDate(cell(r, 'date'));
    if (!date) continue;
    out.push({
      date,
      rides: num(cell(r, 'lifts')) || null,
      piste_m: num(cell(r, 'km')) ? Math.round(num(cell(r, 'km')) * 1000) : null,
      lift_m: null,
      vertical_m: num(cell(r, 'vm')) || null,
      duration_s: num(cell(r, 'min')) ? Math.round(num(cell(r, 'min')) * 60) : null,
      from: null,
      to: null,
      resort: cell(r, 'resort') || null,
      lifts: [],
      card: cell(r, 'ticket') || null,
      tz: 'Europe/Vienna',
    });
  }
  return out;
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

/** Entries of the export's items.json. */
function itemEntries(items) {
  const out = [];
  for (const it of items) {
    if (it['item_item.type'] !== 'S' || it['item_user_item.deleted'] || it['item_item.disqualified'] || it['item_user_item.disqualified']) continue;
    const date = it['item_item.date'];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date || '')) continue;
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
      rides: num(d.liftRides) || null,
      piste_m: num(d.slopeDistance) || null,
      lift_m: num(d.liftDistance) || null,
      vertical_m: num(d.altimeters) || null,
      duration_s: s && e && e.ms > s.ms ? Math.round((e.ms - s.ms) / 1000) : null,
      from: sameDay ? s.hm : null,
      to: sameDay ? e.hm : null,
      resort: null,
      lifts: [...counts].sort((a, b) => b[1] - a[1]).map(([n]) => n),
      card: (it['item_item.external_ids'] || [])[0]?.number || null,
      tz,
    });
  }
  return out;
}

/** An upload → { kind: 'export' | 'csv', entries, movies }. The export ZIP, its items.json, or the season CSV. */
function readSkilineFile(file) {
  const buf = fs.readFileSync(file);
  if (buf.length >= 4 && buf.readUInt32LE(0) === 0x04034b50) {
    const zip = openZipFile(file);
    let text;
    try {
      const name = zip.names().find((n) => ITEMS_RE.test(n) && !/(^|\/)(__MACOSX|\.)/.test(n));
      if (!name) throw notSkiline('No items.json in this ZIP – is it the Skiline export (the download "skiline-cc-data", not "app data")?');
      text = zip.read(name).toString('utf8');
    } finally { zip.close?.(); }
    return fromJson(text);
  }
  const text = buf.toString('utf8').replace(/^\uFEFF/, '');
  if (/^\s*[[{]/.test(text)) return fromJson(text);
  return { kind: 'csv', entries: csvEntries(text), movies: 0 };
}
function fromJson(text) {
  let json;
  try { json = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw notSkiline('Not a Skiline export (no JSON)'); }
  const items = Array.isArray(json) ? json : json?.['user-items'];
  if (!Array.isArray(items)) throw notSkiline('Not a Skiline export (no user-items) – use the download "skiline-cc-data", not "app data"');
  return { kind: 'export', entries: itemEntries(items), movies: items.filter((it) => it['item_item.type'] === 'M').length };
}

/* ---------------- days ---------------- */

/** Entries summed up into one (several parts of a day). */
function sumEntries(list) {
  const add = (k) => (list.some((e) => e[k] != null) ? list.reduce((s, e) => s + (e[k] || 0), 0) : null);
  const froms = list.map((e) => e.from).filter(Boolean).sort();
  const tos = list.map((e) => e.to).filter(Boolean).sort();
  return {
    ...list[0],
    rides: add('rides'), piste_m: add('piste_m'), lift_m: add('lift_m'), vertical_m: add('vertical_m'), duration_s: add('duration_s'),
    from: froms[0] || null, to: tos[tos.length - 1] || null,
    lifts: [...new Set(list.flatMap((e) => e.lifts))],
  };
}

/** Every resort named on a date, without repeats ("Nordtal · Westhang"). */
const resortsOf = (list) => [...new Set(list.map((e) => e.resort).filter(Boolean))].join(' · ') || null;

/**
 * One day per date, oldest first: the chosen entry ({ ...entry, place,
 * options: the date's entries, choice }). choice = index into options
 * (default: most rides, then vertical) or 'sum'.
 */
function skilineDays(entries, choices = {}) {
  const byDate = new Map();
  for (const e of entries) byDate.set(e.date, [...(byDate.get(e.date) || []), e]);
  const out = [];
  for (const [date, list] of byDate) {
    const options = list.map((e) => ({ ...e }));
    let best = 0;
    options.forEach((e, i) => {
      const b = options[best];
      if ((e.rides || 0) > (b.rides || 0) || ((e.rides || 0) === (b.rides || 0) && (e.vertical_m || 0) > (b.vertical_m || 0))) best = i;
    });
    const want = choices[date];
    const choice = want === 'sum' && options.length > 1 ? 'sum' : Number.isInteger(Number(want)) && options[Number(want)] ? Number(want) : best;
    const picked = choice === 'sum' ? sumEntries(options) : options[choice];
    out.push({ ...picked, date, place: (choice !== 'sum' && picked.resort) || resortsOf(options), options, choice, best });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** Trips: consecutive dates (≤ 3 days apart) on the same ticket – one place field for each. */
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

/** What importing does to a day: { status: 'new' | 'add' | 'merge' | 'nothing', dayId, activityId, existing (place), fills }. */
function planDay(userId, d) {
  const day = db.prepare("SELECT id, location FROM days WHERE user_id = ? AND date = ? AND date_precision = 'day' ORDER BY id LIMIT 1").get(userId, d.date);
  if (!day) return { status: 'new', fills: [] };
  const acts = db.prepare('SELECT * FROM activities WHERE day_id = ? ORDER BY position, id').all(day.id);
  const act = acts.find((a) => a.sport === 'ski' && RESORT.has(a.type));
  if (!act) return { status: 'add', dayId: day.id, existing: day.location || null, fills: [] };
  const fills = mergeFields(act, d, d.place).fields;
  return { status: fills.length ? 'merge' : 'nothing', dayId: day.id, activityId: act.id, existing: act.location || day.location || null, fills };
}

/** The empty fields of an activity row that a Skiline day fills: { row (changed copy), fields }. */
function mergeFields(act, d, place) {
  const row = { ...act, details: typeof act.details === 'string' ? JSON.parse(act.details || '{}') : { ...(act.details || {}) } };
  const fields = [];
  const empty = (v) => v === null || v === undefined || v === '';
  const set = (k, v) => { if (!empty(v) && empty(row[k])) { row[k] = v; fields.push(k); } };
  const setD = (k, v) => { if (!empty(v) && empty(row.details[k])) { row.details[k] = v; fields.push(k); } };
  if (d.from && d.to && empty(row.time_from) && empty(row.time_to)) { row.time_from = d.from; row.time_to = d.to; fields.push('time'); }
  set('vertical_m', d.vertical_m);
  // total distance only when both parts are known (the CSV has no lift km)
  set('distance_m', d.piste_m != null && d.lift_m != null ? d.piste_m + d.lift_m : null);
  set('duration_s', d.duration_s);
  setD('lift_rides', d.rides);
  setD('piste_km', km(d.piste_m));
  setD('lift_km', km(d.lift_m));
  set('location', place);
  if (fields.length) set('external_id', `skiline:${d.date}`);
  return { row, fields };
}

function newActivity(d, place) {
  return store.normalizeActivity({
    sport: 'ski', type: 'resort',
    vertical_m: d.vertical_m, distance_m: d.piste_m != null && d.lift_m != null ? d.piste_m + d.lift_m : null, duration_s: d.duration_s,
    time_from: d.from, time_to: d.to,
    details: { lift_rides: d.rides, piste_km: km(d.piste_m), lift_km: km(d.lift_m) },
    location: place || null,
  });
}

/**
 * The ski area to suggest for each day of a trip: { suggest: { name, sure,
 * how: 'name' | 'lifts' | 'skiline', from }, candidates: [names] }.
 * CSV: Skiline's area name → the FTT / OpenStreetMap name (sure), else
 * Skiline's own name (not sure; candidates from the lifts of that name).
 * Export: the lift names of the whole trip (one name for a trip on one
 * ticket), a day's own lifts when they clearly say otherwise; no match →
 * no suggestion, the areas the lifts were found in as candidates.
 */
function suggestPlaces(days) {
  const trip = match.byLifts(days.flatMap((d) => d.lifts));
  return days.map((d) => {
    const parts = [...new Set((d.choice !== 'sum' && d.resort ? [d.resort] : d.options.map((o) => o.resort)).filter(Boolean))];
    if (parts.length) {
      const mapped = parts.map((p) => match.byName(p)?.name || null);
      const name = [...new Set(parts.map((p, i) => mapped[i] || p))].join(' · ');
      const sure = mapped.every(Boolean);
      const candidates = sure ? [] : [...new Set(parts.flatMap((p, i) => (mapped[i] ? [mapped[i]] : match.liftAreas(p))))].slice(0, 4);
      return { suggest: { name, sure, how: sure ? 'name' : 'skiline', from: parts.join(' · ') }, candidates };
    }
    const own = match.byLifts(d.lifts);
    const tripFits = trip.match && (!own.match || own.match.name === trip.match.name || trip.candidates.includes(own.match.name));
    const m = tripFits ? trip.match : own.match;
    if (m) return { suggest: { name: m.name, sure: true, how: 'lifts', lifts: m.lifts, of: m.of }, candidates: [] };
    return { suggest: null, candidates: own.candidates.length ? own.candidates : trip.candidates };
  });
}

/** The days with their plan and place suggestion, grouped in trips; choices as for skilineDays. */
function plan(userId, source, choices = {}) {
  const trips = tripsOf(skilineDays(source.entries, choices));
  return trips.map((tr) => {
    const sug = suggestPlaces(tr.days);
    const days = tr.days.map((d, i) => {
      const withPlace = { ...d, ...sug[i], place: sug[i].suggest?.name || null, options: d.options.map((x) => ({ ...x, area: x.resort ? match.byName(x.resort)?.name || null : null })) };
      return { ...withPlace, ...planDay(userId, withPlace) };
    });
    return { id: tr.id, lifts: [...new Set(days.flatMap((d) => d.lifts))].slice(0, 6), days };
  });
}

/** The preview: trips with their days, every date's options, and what happens to each. */
function preview(userId, source, choices = {}) {
  const trips = plan(userId, source, choices);
  const all = trips.flatMap((t) => t.days);
  const count = (s) => all.filter((d) => d.status === s).length;
  return {
    kind: source.kind,
    trips: trips.map((tr) => ({ ...tr, days: tr.days.map((d) => ({ ...d, lifts: d.lifts.slice(0, 4) })) })),
    counts: { days: all.length, new: count('new'), add: count('add'), merge: count('merge'), nothing: count('nothing'), several: all.filter((d) => d.options.length > 1).length, ask: all.filter((d) => !d.existing && d.status !== 'nothing' && !d.suggest?.sure).length, movies: source.movies },
  };
}

/**
 * Imports. opts: places { date: place } (what the user chose in the
 * preview; '' = none; a date left out takes the suggestion), choices
 * { date: index | 'sum' }, skip [dates]. Returns the counts.
 */
function importSkiline(userId, source, { places = {}, choices = {}, skip = [] } = {}) {
  const skipped = new Set(skip);
  // skiline:<date> is unique per user: only where no other activity has it yet
  const taken = db.prepare('SELECT 1 FROM activities WHERE user_id = ? AND external_id = ?');
  const extId = (date) => (taken.get(userId, `skiline:${date}`) ? null : `skiline:${date}`);
  const done = { created: 0, added: 0, merged: 0, unchanged: 0, skipped: 0 };
  db.transaction(() => {
    for (const tr of plan(userId, source, choices)) {
      for (const d of tr.days) {
        if (skipped.has(d.date)) { done.skipped++; continue; }
        const place = d.date in places ? String(places[d.date] ?? '').trim().slice(0, 200) || null : d.place;
        const p = planDay(userId, { ...d, place }); // again, inside the transaction
        if (p.status === 'new') {
          const day = store.normalizeDay({ date: d.date });
          store.createDay(userId, { ...day, source: 'skiline' }, [{ ...newActivity(d, place), external_id: extId(d.date) }]);
          done.created++;
        } else if (p.status === 'add') {
          const pos = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM activities WHERE day_id = ?').get(p.dayId).p;
          store.insertActivity(userId, p.dayId, { ...newActivity(d, place), external_id: extId(d.date), position: pos });
          store.touchDay(p.dayId);
          done.added++;
        } else {
          const act = db.prepare('SELECT * FROM activities WHERE id = ?').get(p.activityId);
          const { row, fields } = mergeFields(act, d, place);
          if (!fields.length) { done.unchanged++; continue; }
          if (fields.includes('external_id') && !extId(d.date)) row.external_id = act.external_id;
          store.updateActivity(act.id, row);
          store.touchDay(p.dayId);
          done.merged++;
        }
      }
    }
  })();
  return done;
}

module.exports = { readSkilineFile, csvEntries, itemEntries, skilineDays, tripsOf, preview, importSkiline, localOf, csvDate };
