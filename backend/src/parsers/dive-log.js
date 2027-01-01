// Dive logs from dive computers and logbook programs, read by hand (no XML
// library, like gpx.js): one linear pass per file, one dive block at a time.
//
//   UDDF (.uddf)            the open standard: Shearwater Cloud, Suunto DM5,
//                           MacDive, divelogs.de, Subsurface export it. SI units
//                           throughout: depth m, temperature KELVIN, pressure
//                           PASCAL, volume CUBIC METRES (a value that is clearly
//                           already °C / bar / litres is taken as it is – some
//                           exporters get this wrong).
//   Subsurface XML          <divelog program='subsurface'> (.ssrf / .xml): values
//   (.ssrf, .xml)           carry their unit ('24.1 m', '18.0 C', '200.0 bar',
//                           '12.0 l', '6.0 kg', '45:30 min'); ft, F, psi, cuft,
//                           lbs are converted.
//   FIT (.fit)              a dive computer's activity file (Garmin Descent,
//                           Suunto …): record field 92 = depth; usually no GPS.
//
// Every dive comes out in one shape (see `blank()`), with a depth profile
// [[sec, depth m, temp °C | null], …] of at most PROFILE_MAX points.
const fs = require('fs');
const zlib = require('zlib');
const { StringDecoder } = require('string_decoder');
const { parseFit } = require('./fit');

const PROFILE_MAX = 500;
const MAX_DIVES = 20000;

/* ---------------- small helpers ---------------- */

function unescapeXml(s) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');
}

const reCache = new Map();
const re = (key, make) => { let r = reCache.get(key); if (!r) { r = make(); reCache.set(key, r); } return r; };

/** Text of the first <name>…</name> in `body` (any namespace prefix), or null. */
function tag(body, name) {
  if (!body) return null;
  const m = re(`t:${name}`, () => new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*?(?:/>|>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>)`)).exec(body);
  if (!m || m[1] === undefined) return null;
  const s = unescapeXml(m[1].replace(/<[^>]+>/g, ' ')).replace(/[ \t]+/g, ' ').trim();
  return s || null;
}

/** Inner XML of the first <name>…</name>, or null. */
function block(body, name) {
  if (!body) return null;
  const m = re(`b:${name}`, () => new RegExp(`<(?:[\\w-]+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>`)).exec(body);
  return m ? m[1] : null;
}

/** Every <name attrs>inner</name> (or self-closed) in `body`: [{ attrs, inner }]. */
function* each(body, name) {
  if (!body) return;
  const r = new RegExp(`<(?:[\\w-]+:)?${name}(?=[\\s/>])([^>]*?)(?:/>|>([\\s\\S]*?)</(?:[\\w-]+:)?${name}>)`, 'g');
  let m;
  while ((m = r.exec(body))) yield { attrs: m[1] || '', inner: m[2] || '' };
}

/** An attribute of a tag's attribute string ('…' or "…"), unescaped, or null. */
function attr(attrs, name) {
  const m = re(`a:${name}`, () => new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`)).exec(attrs || '');
  if (!m) return null;
  const v = unescapeXml(m[1] ?? m[2] ?? '').trim();
  return v || null;
}

/** "24,1 m" → { n: 24.1, unit: 'm' }; null when there is no number. */
function numUnit(v) {
  if (v === null || v === undefined) return null;
  const m = /^\s*([-+]?\d+(?:[.,]\d+)?(?:e[-+]?\d+)?)\s*([a-z%°/³]*)/i.exec(String(v));
  if (!m) return null;
  const n = Number(m[1].replace(',', '.'));
  return Number.isFinite(n) ? { n, unit: m[2].toLowerCase().replace('°', '') } : null;
}
const numOf = (v) => numUnit(v)?.n ?? null;
const round1 = (v) => (v === null || v === undefined || !Number.isFinite(v) ? null : Math.round(v * 10) / 10);

// with units (Subsurface, or anything that writes a suffix); no unit = metric
function metres(v) {
  const u = numUnit(v);
  if (!u) return null;
  return u.unit.startsWith('ft') || u.unit === "'" ? u.n * 0.3048 : u.n;
}
function celsius(v) {
  const u = numUnit(v);
  if (!u) return null;
  if (u.unit.startsWith('f')) return ((u.n - 32) * 5) / 9;
  if (u.unit.startsWith('k')) return u.n - 273.15;
  return u.n;
}
function bar(v) {
  const u = numUnit(v);
  if (!u) return null;
  if (u.unit.startsWith('psi')) return u.n * 0.0689476;
  if (u.unit === 'mbar') return u.n / 1000;
  if (u.unit === 'pa') return u.n / 1e5;
  if (u.unit === 'kpa') return u.n / 100;
  return u.n;
}
function kilos(v) {
  const u = numUnit(v);
  if (!u) return null;
  return u.unit.startsWith('lb') ? u.n * 0.45359237 : u.n;
}
/** A cylinder's water volume in litres; cuft (gas at working pressure, US style) needs the working pressure. */
function litres(v, workBar) {
  const u = numUnit(v);
  if (!u) return null;
  if (u.unit.startsWith('cuft') || u.unit === 'ft3' || u.unit === 'ft³') {
    return workBar ? (u.n * 28.316846592 * 1.01325) / workBar : null;
  }
  if (u.unit === 'ml') return u.n / 1000;
  return u.n;
}
/** "45:30 min", "1:05:00", "2700 s", "45 min" → seconds. */
function seconds(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  const c = /^(\d+):(\d{1,2})(?::(\d{1,2}))?/.exec(s);
  if (c) return c[3] !== undefined ? Number(c[1]) * 3600 + Number(c[2]) * 60 + Number(c[3]) : Number(c[1]) * 60 + Number(c[2]);
  const u = numUnit(s);
  if (!u) return null;
  if (u.unit.startsWith('min')) return Math.round(u.n * 60);
  if (u.unit.startsWith('h')) return Math.round(u.n * 3600);
  return Math.round(u.n);
}

// UDDF: SI units; a value that clearly is not (°C written as Kelvin …) stays as it is
const kelvinToC = (k) => (k === null ? null : k > 150 ? k - 273.15 : k);
const pascalToBar = (p) => (p === null ? null : p > 5000 ? p / 1e5 : p);
const cubicToLitres = (m3) => (m3 === null ? null : m3 < 1 ? m3 * 1000 : m3);

function validLatLon(lat, lon) {
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
    && !(Math.abs(lat) < 1e-5 && Math.abs(lon) < 1e-5);
}

/** "2025-08-10T09:05:00+02:00" → { local: '2025-08-10T09:05:00', utc: ISO | null }. */
function isoParts(s) {
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?/.exec(String(s || '').trim());
  if (!m) return null;
  const local = `${m[1]}T${String(m[2] || '00').padStart(2, '0')}:${m[3] || '00'}:${m[4] || '00'}`;
  let utc = null;
  if (m[5]) {
    const z = m[5] === 'Z' ? 'Z' : `${m[5].slice(0, 3)}:${m[5].slice(-2)}`;
    const t = Date.parse(`${local}${z}`);
    if (Number.isFinite(t)) utc = new Date(t).toISOString();
  }
  return { local, utc, hasTime: m[2] !== undefined };
}

/* ---------------- the common shape ---------------- */

function blank(format) {
  return {
    format,
    start_local: null, // 'YYYY-MM-DDTHH:MM:SS', the dive's own (local) time
    start_utc: null, // ISO, when the file says which zone
    has_time: true,
    duration_s: null,
    max_depth_m: null,
    avg_depth_m: null,
    min_temp_c: null,
    dive_no: null,
    site: null, // { name, lat, lon }
    gas: null, // 'air' | 'nitrox' | 'trimix' | 'ccr'
    o2_pct: null,
    tank_l: null,
    bar_start: null,
    bar_end: null,
    buddies: [],
    notes: null,
    rating: null, // 1–5
    visibility_m: null,
    suit: null, // the suit as written (suitKind() maps it)
    weight_kg: null,
    type: 'scuba', // | 'freedive' | 'snorkel'
    device: null, // serial / device id, for the external id
    profile: [], // [[sec, depth, temp|null]] ≤ PROFILE_MAX
  };
}

/**
 * Samples [[sec, depth, temp|null]] → at most `max` points, sorted; the
 * deepest sample of each time bucket is kept (so the max depth survives),
 * plus the first and last. Temperatures are carried forward (logs write
 * them only when they change).
 */
function downsample(samples, max = PROFILE_MAX) {
  const pts = samples.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[1] >= -5 && p[1] < 400);
  pts.sort((a, b) => a[0] - b[0]);
  let temp = null;
  for (const p of pts) { if (p[2] !== null && p[2] !== undefined && Number.isFinite(p[2])) temp = p[2]; else p[2] = temp; }
  let out = pts;
  if (pts.length > max) {
    out = [pts[0]];
    const inner = max - 2;
    const t0 = pts[0][0];
    const span = pts[pts.length - 1][0] - t0 || 1;
    let bucket = -1;
    for (let i = 1; i < pts.length - 1; i++) {
      const b = Math.min(inner - 1, Math.floor(((pts[i][0] - t0) / span) * inner));
      if (b !== bucket) { out.push(pts[i]); bucket = b; } else if (pts[i][1] > out[out.length - 1][1]) out[out.length - 1] = pts[i];
    }
    out.push(pts[pts.length - 1]);
  }
  return out.map((p) => [Math.round(p[0]), Math.max(0, round1(p[1])), p[2] === null ? null : round1(p[2])]);
}

/** Fills what the summary lacks from the samples; profile downsampled. */
function finish(d, samples, pressures = []) {
  const ok = samples.filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1]));
  if (ok.length) {
    let maxD = 0; let minT = null; let area = 0; let lastT = null;
    ok.sort((a, b) => a[0] - b[0]);
    for (let i = 0; i < ok.length; i++) {
      const [s, dep, tmp] = ok[i];
      if (dep > maxD) maxD = dep;
      if (tmp !== null && tmp !== undefined && Number.isFinite(tmp) && (minT === null || tmp < minT)) minT = tmp;
      if (i) area += ((dep + ok[i - 1][1]) / 2) * (s - ok[i - 1][0]);
      lastT = s;
    }
    if (d.max_depth_m === null && maxD > 0) d.max_depth_m = maxD;
    if (d.min_temp_c === null && minT !== null) d.min_temp_c = minT;
    const span = lastT - ok[0][0];
    if (d.avg_depth_m === null && span > 0 && d.type !== 'freedive') d.avg_depth_m = area / span;
    if (d.duration_s === null && lastT > 0) d.duration_s = lastT;
  }
  const pr = pressures.filter((p) => Number.isFinite(p) && p > 1);
  if (pr.length) {
    if (d.bar_start === null) d.bar_start = pr[0];
    if (d.bar_end === null && pr.length > 1) d.bar_end = pr[pr.length - 1];
  }
  d.profile = downsample(ok);
  for (const k of ['max_depth_m', 'avg_depth_m', 'min_temp_c', 'tank_l', 'weight_kg']) d[k] = round1(d[k]);
  for (const k of ['bar_start', 'bar_end', 'o2_pct', 'visibility_m']) d[k] = d[k] === null ? null : Math.round(d[k]);
  if (d.duration_s !== null) d.duration_s = Math.round(d.duration_s);
  if (d.notes) d.notes = d.notes.slice(0, 5000);
  d.buddies = [...new Set(d.buddies.map((b) => b.trim()).filter(Boolean))];
  return d;
}

/** 'air' | 'nitrox' | 'trimix' from O₂ and He fractions in %. */
function gasOf(o2, he) {
  if (he !== null && he > 0.5) return 'trimix';
  if (o2 === null) return null;
  return o2 > 22 ? 'nitrox' : 'air';
}

/* ---------------- UDDF ---------------- */

const DIVE_START = /<(?:[\w-]+:)?dive(?=[\s>])/g;
const DIVE_END = /<\/(?:[\w-]+:)?dive>/g;
/** The part of a log before its first dive (sites, gases, buddies …). */
function headOf(xml) {
  DIVE_START.lastIndex = 0;
  const m = DIVE_START.exec(xml);
  return m ? xml.slice(0, m.index) : xml;
}

/** Sites, gas mixes, buddies and the diver's equipment of a UDDF file (the part before the dives). */
function uddfContext(head) {
  const sites = new Map();
  for (const s of each(block(head, 'divesite'), 'site')) {
    const id = attr(s.attrs, 'id');
    const geo = block(s.inner, 'geography') || '';
    const lat = numOf(tag(geo, 'latitude'));
    const lon = numOf(tag(geo, 'longitude'));
    const name = tag(s.inner.replace(/<(?:[\w-]+:)?geography\b[\s\S]*?<\/(?:[\w-]+:)?geography>/g, ''), 'name')
      || tag(geo, 'location');
    if (id) sites.set(id, { name: name ? name.slice(0, 200) : null, lat: validLatLon(lat, lon) ? lat : null, lon: validLatLon(lat, lon) ? lon : null });
  }
  const mixes = new Map();
  for (const m of each(block(head, 'gasdefinitions'), 'mix')) {
    const id = attr(m.attrs, 'id');
    const o2 = numOf(tag(m.inner, 'o2'));
    const he = numOf(tag(m.inner, 'he'));
    if (id) mixes.set(id, { o2: o2 === null ? null : o2 <= 1 ? o2 * 100 : o2, he: he === null ? null : he <= 1 ? he * 100 : he });
  }
  const people = new Map();
  const diver = block(head, 'diver') || '';
  for (const b of each(diver, 'buddy')) {
    const id = attr(b.attrs, 'id');
    const p = block(b.inner, 'personal') || b.inner;
    const name = [tag(p, 'firstname'), tag(p, 'lastname')].filter(Boolean).join(' ') || tag(p, 'nickname');
    if (id && name) people.set(id, name);
  }
  const computers = new Map();
  const suits = new Map();
  const owner = block(diver, 'owner') || '';
  for (const c of each(owner, 'divecomputer')) {
    const id = attr(c.attrs, 'id');
    const serial = tag(c.inner, 'serialnumber') || [tag(c.inner, 'model'), tag(c.inner, 'name')].filter(Boolean).join(' ') || null;
    if (id) computers.set(id, serial);
  }
  for (const s of each(owner, 'suit')) {
    const id = attr(s.attrs, 'id');
    if (id) suits.set(id, [tag(s.inner, 'suittype'), tag(s.inner, 'name')].filter(Boolean).join(' ') || null);
  }
  const onlyComputer = computers.size === 1 ? [...computers.values()][0] : null;
  return { sites, mixes, people, computers, suits, onlyComputer };
}

/** One UDDF <dive> (its inner XML) → a dive, or null without a date. */
function uddfDive(attrs, body, { sites, mixes, people, computers, suits, onlyComputer }) {
  {
    const d = blank('uddf');
    const before = block(body, 'informationbeforedive') || '';
    const after = block(body, 'informationafterdive') || '';
    const when = isoParts(tag(before, 'datetime') || tag(body, 'datetime'));
    if (!when) return null;
    d.start_local = when.local; d.start_utc = when.utc; d.has_time = when.hasTime;
    d.dive_no = numOf(tag(before, 'divenumber'));
    const refs = [...each(before, 'link')].map((l) => attr(l.attrs, 'ref')).filter(Boolean);
    for (const r of refs) {
      if (sites.has(r) && !d.site) d.site = sites.get(r);
      if (people.has(r)) d.buddies.push(people.get(r));
      if (computers.has(r) && !d.device) d.device = computers.get(r);
    }
    d.device ||= onlyComputer;
    // apnea: UDDF 3.2 <divemode type="apnoe"/>, an <apparatus> or other hint
    const mode = `${attr((/<(?:[\w-]+:)?divemode\b([^>]*)/.exec(before) || [])[1], 'type') || ''} ${tag(before, 'divemode') || ''} ${tag(before, 'apparatus') || ''}`.toLowerCase();
    if (/apno|apnea|free/.test(mode) || /<(?:[\w-]+:)?apnoe\b/.test(before)) d.type = 'freedive';
    else if (/rebreather|closed|ccr|scr/.test(mode)) d.gas = 'ccr';

    d.max_depth_m = numOf(tag(after, 'greatestdepth'));
    d.avg_depth_m = numOf(tag(after, 'averagedepth'));
    d.duration_s = numOf(tag(after, 'diveduration'));
    d.min_temp_c = kelvinToC(numOf(tag(after, 'lowesttemperature')));
    d.visibility_m = numOf(tag(after, 'visibility'));
    const rating = numOf(tag(block(after, 'rating') || '', 'ratingvalue'));
    if (rating !== null && rating > 0) d.rating = Math.max(1, Math.min(5, Math.round(rating / 2))); // UDDF: 1–10
    const notes = block(after, 'notes');
    if (notes) {
      const paras = [...each(notes, 'para')].map((p) => unescapeXml(p.inner.replace(/<[^>]+>/g, ' ')).trim()).filter(Boolean);
      d.notes = (paras.length ? paras.join('\n') : tag(after, 'notes')) || null;
    }
    const used = block(after, 'equipmentused') || '';
    d.weight_kg = numOf(tag(used, 'leadquantity'));
    for (const l of each(used, 'link')) { const r = attr(l.attrs, 'ref'); if (r && suits.has(r) && !d.suit) d.suit = suits.get(r); }
    if (/<(?:[\w-]+:)?buddy\b/.test(after)) { /* names only via links above */ }

    // the first cylinder: volume (m³), pressures (Pa), its mix
    const tank = [...each(body, 'tankdata')][0];
    let mixRef = null;
    if (tank) {
      d.tank_l = cubicToLitres(numOf(tag(tank.inner, 'tankvolume')));
      d.bar_start = pascalToBar(numOf(tag(tank.inner, 'tankpressurebegin')));
      d.bar_end = pascalToBar(numOf(tag(tank.inner, 'tankpressureend')));
      mixRef = [...each(tank.inner, 'link')].map((l) => attr(l.attrs, 'ref')).find((r) => mixes.has(r)) || null;
    }
    const samples = [];
    const pressures = [];
    const samplesXml = block(body, 'samples') || '';
    for (const w of each(samplesXml, 'waypoint')) {
      const s = numOf(tag(w.inner, 'divetime'));
      const dep = numOf(tag(w.inner, 'depth'));
      if (s === null || dep === null) continue;
      const tmp = tag(w.inner, 'temperature');
      samples.push([s, dep, tmp === null ? null : kelvinToC(numOf(tmp))]);
      const pr = tag(w.inner, 'tankpressure');
      if (pr !== null) pressures.push(pascalToBar(numOf(pr)));
      if (!mixRef) { const sw = /<(?:[\w-]+:)?switchmix\b([^>]*)/.exec(w.inner); const r = sw && attr(sw[1], 'ref'); if (r && mixes.has(r)) mixRef = r; }
    }
    if (mixRef && d.gas !== 'ccr' && d.type !== 'freedive') {
      const mx = mixes.get(mixRef);
      d.o2_pct = mx.o2;
      d.gas = gasOf(mx.o2, mx.he);
    }
    return finish(d, samples, pressures);
  }
}

/** All dives of a UDDF text. */
function parseUddf(xml) {
  if (!/<uddf\b/i.test(xml.slice(0, 4096))) throw Object.assign(new Error('Keine UDDF-Datei (<uddf> fehlt)'), { code: 'bad_file' });
  const ctx = uddfContext(headOf(xml));
  const dives = [];
  for (const dv of each(xml, 'dive')) {
    if (dives.length >= MAX_DIVES) break;
    const d = uddfDive(dv.attrs, dv.inner, ctx);
    if (d) dives.push(d);
  }
  return dives;
}

/* ---------------- Subsurface XML ---------------- */

/** The dive sites of a Subsurface file (the part before the dives). */
function ssrfContext(head) {
  const sites = new Map();
  for (const s of each(block(head, 'divesites'), 'site')) {
    const id = attr(s.attrs, 'uuid');
    const gps = (attr(s.attrs, 'gps') || '').trim().split(/[\s,]+/).map(Number);
    const ok = gps.length >= 2 && validLatLon(gps[0], gps[1]);
    if (id) sites.set(id.replace(/^0x/i, '').toLowerCase(), { name: (attr(s.attrs, 'name') || '').slice(0, 200) || null, lat: ok ? gps[0] : null, lon: ok ? gps[1] : null });
  }
  return { sites };
}

/** One Subsurface <dive> (attributes, inner XML) → a dive, or null without a date. */
function ssrfDive(a, body, { sites }) {
  {
    const d = blank('subsurface');
    const date = attr(a, 'date');
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    const time = attr(a, 'time');
    const when = isoParts(`${date}${time ? `T${time}` : ''}`);
    d.start_local = when.local; d.has_time = when.hasTime;
    d.dive_no = numOf(attr(a, 'number'));
    d.duration_s = seconds(attr(a, 'duration'));
    const rating = numOf(attr(a, 'rating'));
    if (rating) d.rating = Math.max(1, Math.min(5, Math.round(rating))); // Subsurface: 0–5 stars
    // visibility is 0–5 stars there, not metres: left out
    const siteId = attr(a, 'divesiteid');
    if (siteId) d.site = sites.get(siteId.replace(/^0x/i, '').toLowerCase()) || null;
    const loc = /<location\b([^>]*)>([\s\S]*?)<\/location>/.exec(body); // older files
    if (!d.site && loc) {
      const gps = (attr(loc[1], 'gps') || '').trim().split(/[\s,]+/).map(Number);
      const ok = gps.length >= 2 && validLatLon(gps[0], gps[1]);
      d.site = { name: unescapeXml(loc[2]).trim().slice(0, 200) || null, lat: ok ? gps[0] : null, lon: ok ? gps[1] : null };
    }
    const buddy = tag(body, 'buddy');
    if (buddy) d.buddies.push(...buddy.split(/[,;]/));
    d.notes = tag(body, 'notes');
    d.suit = tag(body, 'suit');
    let weight = 0; let weighed = false;
    for (const w of each(body, 'weightsystem')) { const k = kilos(attr(w.attrs, 'weight')); if (k !== null) { weight += k; weighed = true; } }
    if (weighed) d.weight_kg = weight;
    const cyl = [...each(body, 'cylinder')][0];
    if (cyl) {
      const wp = bar(attr(cyl.attrs, 'workpressure'));
      d.tank_l = litres(attr(cyl.attrs, 'size'), wp);
      d.bar_start = bar(attr(cyl.attrs, 'start'));
      d.bar_end = bar(attr(cyl.attrs, 'end'));
      const o2 = numOf(attr(cyl.attrs, 'o2'));
      const he = numOf(attr(cyl.attrs, 'he'));
      d.o2_pct = o2;
      d.gas = gasOf(o2 ?? 21, he);
    }
    // the first dive computer: depth, temperature, mode, samples
    const dc = [...each(body, 'divecomputer')][0];
    const dcAttrs = dc?.attrs || '';
    const dcBody = dc ? dc.inner : body;
    const mode = `${attr(dcAttrs, 'dctype') || ''} ${attr(dcAttrs, 'divemode') || ''} ${attr(a, 'divemode') || ''} ${attr(a, 'dctype') || ''}`.toLowerCase();
    if (/free|apn/.test(mode)) { d.type = 'freedive'; d.gas = null; d.o2_pct = null; }
    else if (/ccr|scr|rebreather/.test(mode)) d.gas = 'ccr';
    if (d.gas !== 'nitrox') d.o2_pct = null;
    d.device = attr(dcAttrs, 'deviceid') || attr(dcAttrs, 'model') || null;
    const depthTag = /<depth\b([^>]*)\/?>/.exec(dcBody);
    if (depthTag) { d.max_depth_m = metres(attr(depthTag[1], 'max')); d.avg_depth_m = metres(attr(depthTag[1], 'mean')); }
    const tempTag = /<temperature\b([^>]*)\/?>/.exec(dcBody);
    if (tempTag) d.min_temp_c = celsius(attr(tempTag[1], 'water'));
    const samples = [];
    const pressures = [];
    const sre = /<sample\b([^>]*?)\/?>/g;
    let m;
    while ((m = sre.exec(dcBody))) {
      const s = seconds(attr(m[1], 'time'));
      const dep = metres(attr(m[1], 'depth'));
      if (s === null || dep === null) continue;
      const tmp = attr(m[1], 'temp');
      samples.push([s, dep, tmp === null ? null : celsius(tmp)]);
      const pr = attr(m[1], 'pressure') || attr(m[1], 'pressure0');
      if (pr !== null) pressures.push(bar(pr));
    }
    return finish(d, samples, pressures);
  }
}

/** All dives of a Subsurface XML text. */
function parseSubsurface(xml) {
  if (!/<divelog\b/i.test(xml.slice(0, 4096))) throw Object.assign(new Error('Keine Subsurface-Datei (<divelog> fehlt)'), { code: 'bad_file' });
  const ctx = ssrfContext(headOf(xml));
  const dives = [];
  for (const dv of each(xml, 'dive')) {
    if (dives.length >= MAX_DIVES) break;
    const d = ssrfDive(dv.attrs, dv.inner, ctx);
    if (d) dives.push(d);
  }
  return dives;
}

/* ---------------- FIT (dive computers) ---------------- */

const DIVE_LABEL = /diving|snorkel|apnea/;
/** The FIT sport label (summary sport / sub sport) is a dive? Sky diving is not. */
const isDiveLabel = (label) => !!label && DIVE_LABEL.test(String(label).toLowerCase()) && !/sky/.test(String(label).toLowerCase());

/**
 * A dive from a FIT file (gzipped too): all records with a depth – also
 * those without a position. `tz` = the browser's getTimezoneOffset() for
 * files without their own UTC offset. Returns null when no record has a depth.
 */
function diveFromFit(original, { tz = 0 } = {}) {
  let buf = original;
  if (buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf, { maxOutputLength: 200 * 1024 * 1024 });
  const parsed = parseFit(buf);
  const recs = parsed.points.filter((p) => p.depth !== null && p.t !== null);
  if (recs.length < 2) return null;
  const s = parsed.summary || {};
  const label = [s.sport, s.subSport].filter(Boolean).join(' / ');
  const d = blank('fit');
  const startMs = s.start || recs[0].t;
  const offMin = parsed.utcOffsetMin ?? -tz;
  d.start_utc = new Date(startMs).toISOString();
  d.start_local = new Date(startMs + offMin * 60000).toISOString().slice(0, 19);
  d.tz_known = parsed.utcOffsetMin !== null && parsed.utcOffsetMin !== undefined;
  d.label = label || null;
  d.type = /apnea/.test(label) ? 'freedive' : /snorkel/.test(label) ? 'snorkel' : 'scuba';
  if (/ccr/.test(label)) d.gas = 'ccr';
  d.duration_s = s.elapsed ? Math.round(s.elapsed) : null;
  d.device = parsed.fileId?.serial != null ? String(parsed.fileId.serial) : null;
  d.fit_key = parsed.fileId && parsed.fileId.serial != null && parsed.fileId.created != null ? `fit:${parsed.fileId.serial}:${parsed.fileId.created}` : null;
  d.manufacturer = parsed.fileId?.manufacturer ?? null;
  const fix = parsed.points.find((p) => validLatLon(p.lat, p.lon));
  if (fix) d.site = { name: null, lat: fix.lat, lon: fix.lon };
  finish(d, recs.map((p) => [(p.t - startMs) / 1000, p.depth, p.temp]));
  return d;
}

/* ---------------- files ---------------- */

/** Which dive log a buffer is: 'uddf' | 'subsurface' | 'fit' | null. */
function detectDiveFormat(name, buf) {
  if (buf.length >= 12 && buf.toString('ascii', 8, 12) === '.FIT') return 'fit';
  const head = buf.subarray(0, 4096).toString('utf8');
  if (/<uddf\b/i.test(head)) return 'uddf';
  if (/<divelog\b/i.test(head)) return 'subsurface';
  return null;
}

/** The dives of one file's bytes (UDDF, Subsurface XML, FIT). Throws code 'bad_file' for others. */
function parseDiveBuffer(name, buf, opts = {}) {
  if (buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) { buf = zlib.gunzipSync(buf, { maxOutputLength: 512 * 1024 * 1024 }); name = String(name || '').replace(/\.gz$/i, ''); }
  const format = detectDiveFormat(name, buf);
  if (format === 'fit') { const d = diveFromFit(buf, opts); return d ? [d] : []; }
  if (!format) throw Object.assign(new Error('Unbekanntes Format – erwartet UDDF, Subsurface-XML oder FIT'), { code: 'bad_file' });
  const xml = buf.toString('utf8').replace(/^\uFEFF/, '');
  return format === 'uddf' ? parseUddf(xml) : parseSubsurface(xml);
}

/**
 * Reads a UDDF or Subsurface XML file on disk piece by piece (1 MB at a
 * time): the part before the first dive is kept, then each complete <dive>
 * is parsed and dropped – memory stays at one dive, whatever the file's size.
 * onDive(dive) for each; resolves to the format. Yields to the event loop
 * every 50 dives. Throws code 'bad_file' for other files.
 */
async function scanDiveXml(file, onDive) {
  const fd = fs.openSync(file, 'r');
  const dec = new StringDecoder('utf8');
  const chunk = Buffer.allocUnsafe(1024 * 1024);
  let buf = '';
  let format = null;
  let ctx = null;
  let count = 0;
  let closeFrom = 0; // where to look for the end of the dive that starts buf
  try {
    for (;;) {
      const n = fs.readSync(fd, chunk, 0, chunk.length, null);
      buf += n ? dec.write(chunk.subarray(0, n)) : dec.end();
      if (!format) {
        const head = buf.slice(0, 4096);
        if (/<uddf\b/i.test(head)) format = 'uddf';
        else if (/<divelog\b/i.test(head)) format = 'subsurface';
        else if (buf.length >= 4096 || !n) throw Object.assign(new Error('Unbekanntes Format – erwartet UDDF, Subsurface-XML oder FIT'), { code: 'bad_file' });
        else continue;
      }
      if (!ctx) {
        DIVE_START.lastIndex = 0;
        const m = DIVE_START.exec(buf);
        if (!m && n) {
          if (buf.length > 64 * 1024 * 1024) throw Object.assign(new Error('Kein Tauchgang in den ersten 64 MB'), { code: 'bad_file' });
          continue;
        }
        const head = m ? buf.slice(0, m.index) : buf;
        ctx = format === 'uddf' ? uddfContext(head) : ssrfContext(head);
        buf = m ? buf.slice(m.index) : '';
        closeFrom = 0;
      }
      // every complete dive in buf
      let from = 0;
      for (;;) {
        DIVE_START.lastIndex = from;
        const m = DIVE_START.exec(buf);
        if (!m) { from = Math.max(from, buf.length - 32); break; } // a tag may be cut at the end
        DIVE_END.lastIndex = Math.max(m.index, closeFrom);
        const e = DIVE_END.exec(buf);
        if (!e) { from = m.index; closeFrom = Math.max(m.index, buf.length - 16) - m.index; break; }
        const open = buf.indexOf('>', m.index);
        const attrs = buf.slice(m.index + m[0].length, open);
        const d = attrs.endsWith('/') ? null : (format === 'uddf' ? uddfDive : ssrfDive)(attrs, buf.slice(open + 1, e.index), ctx);
        from = e.index + e[0].length;
        closeFrom = 0;
        if (d) {
          onDive(d);
          if (++count >= MAX_DIVES) return format;
          if (count % 50 === 0) await new Promise((r) => setImmediate(r));
        }
      }
      if (from > 0) buf = buf.slice(from);
      if (!n) break;
    }
  } finally {
    fs.closeSync(fd);
  }
  return format;
}

/** suits as written → the suit choices of sports.js. */
function suitKind(s) {
  const v = String(s || '').toLowerCase();
  if (!v) return null;
  if (/semi|halbtrocken/.test(v)) return 'semidry';
  if (/dry|trocken|\bdrysuit/.test(v)) return 'dry';
  if (/shorty|skin|lycra/.test(v)) return 'shorty';
  if (/wet|nass|neopren|\d\s*mm|hot-water/.test(v)) return 'wet';
  if (/^(none|keiner|no suit|swim)/.test(v)) return 'none';
  return null;
}

module.exports = {
  parseUddf, parseSubsurface, scanDiveXml, diveFromFit, parseDiveBuffer, detectDiveFormat, isDiveLabel, downsample, suitKind,
  PROFILE_MAX, _units: { metres, celsius, bar, kilos, litres, seconds, kelvinToC, pascalToBar, cubicToLitres },
};
