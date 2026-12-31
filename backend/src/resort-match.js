// Which ski area a Skiline day was in (1.1.12):
//   - byLifts(names): from the lift names of the export, with
//     src/data/lifts.json (OpenStreetMap lifts with the ski areas whose
//     bounding box holds them, built by tools/build-lifts.js). Every lift
//     found votes for its areas; umbrella groups are left out; the area with
//     the most votes wins (tie: the smaller one) with ≥ 2 lifts and ≥ 60 % of
//     those found – else no match, the import asks and offers the
//     candidates. Lifts outside AT/CH/DE/IT/FR (Japan …) are not in the list.
//   - byName(name): a ski area name as Skiline writes it ("Ötztal -
//     Sölden") → the FTT short name or the OpenStreetMap area it names.
//   - liftAreas(name): areas with a lift of that name, as candidates.
// Names go through resortName (FTT short names, so statistics don't split
// a resort).
const fs = require('fs');
const path = require('path');
const { resortName } = require('./place-guess');
const FTT_RESORTS = require('../public/app/ftt-resorts');

const LIFTS_FILE = path.join(__dirname, 'data', 'lifts.json');
const PLACES_FILE = path.join(__dirname, '..', 'public', 'app', 'data', 'places.json');

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, ' ').trim();

// Words that only say what kind of lift it is ("Giggijoch-Sesselbahn" =
// "Giggijoch"); left out on both sides, also as the end of a word
// ("Gaislachkoglbahn" = "Gaislachkogl").
const KIND_WORDS = new Set(['bahn', 'bahnen', 'lift', 'lifte', 'sessellift', 'sesselbahn', 'schlepplift', 'skilift', 'gondel',
  'gondelbahn', 'kabinenbahn', 'seilbahn', 'umlaufbahn', 'standseilbahn', 'pendelbahn', 'express', 'kombibahn', 'chair', 'chairlift',
  'gondola', 'telesiege', 'telecabine', 'teleski', 'telepherique', 'seggiovia', 'cabinovia', 'funivia', 'sciovia', 'skilift', 'tellerlift',
  'bugellift', 'ankerlift', 'i', 'ii', 'iii', 'iv', '1', '2', '3', '4']);
const SUFFIXES = ['sesselbahn', 'sessellift', 'gondelbahn', 'kabinenbahn', 'seilbahn', 'schlepplift', 'tellerlift', 'express', 'bahn', 'lift'];
/** The core of a lift name: "8er Gaislachkogl" → "gaislachkogl", "Giggijochbahn" → "giggijoch". */
function liftKey(name) {
  let k = norm(name).split(' ').filter((w) => w && !KIND_WORDS.has(w) && !/^\d+(er|p|s|ck|cld|kb)?$/.test(w)).join('');
  for (let again = true; again;) {
    again = false;
    for (const suf of SUFFIXES) if (k.length > suf.length + 3 && k.endsWith(suf)) { k = k.slice(0, -suf.length); again = true; }
  }
  return k;
}

let lifts = null;
let areaSize = null;
function liftIndex() {
  if (lifts) return lifts;
  lifts = new Map();
  areaSize = new Map();
  try {
    const d = JSON.parse(fs.readFileSync(LIFTS_FILE, 'utf8'));
    for (const [name, areas] of Object.entries(d.lifts)) {
      const k = liftKey(name);
      if (k.length < 4) continue;
      const names = areas.map((i) => d.resorts[i]);
      areas.forEach((i) => areaSize.set(d.resorts[i], Math.max(areaSize.get(d.resorts[i]) || 0, d.size?.[i] || 0)));
      lifts.set(k, [...new Set([...(lifts.get(k) || []), ...names])]);
    }
  } catch (e) {
    console.warn(`[lifts] ${LIFTS_FILE}: ${e.message}`);
  }
  return lifts;
}

/** The areas of every indexed lift that is this one: same core, or one core the start of the other ("marchenwiese(n)"). */
function areasOfLift(k) {
  const idx = liftIndex();
  if (idx.has(k)) return idx.get(k);
  if (k.length < 6) return null;
  const out = new Set();
  for (const [key, areas] of idx) {
    if (key.length < 6) continue;
    const [short, long] = key.length < k.length ? [key, k] : [k, key];
    if (long.startsWith(short) && short.length >= 0.75 * long.length) areas.forEach((a) => out.add(a));
  }
  return out.size ? [...out] : null;
}

let areas = null;
function areaNames() {
  if (areas) return areas;
  areas = [];
  try {
    const d = JSON.parse(fs.readFileSync(PLACES_FILE, 'utf8'));
    areas = d.resorts.map(([name]) => ({ name, n: norm(name) })).filter((a) => a.n.length >= 4);
  } catch (e) {
    console.warn(`[places] ${PLACES_FILE}: ${e.message}`);
  }
  return areas;
}

// Umbrella groups (Ski amadé, Dolomiti Superski …) are too coarse for a place.
const UMBRELLA_KM2 = 1000;

/**
 * The ski area of a day from its lift names: { match, candidates }. Every
 * lift found votes for each area whose box holds it; umbrella groups are
 * left out; most votes wins, a tie goes to the smaller area. match = that
 * area if it has ≥ 2 lifts and ≥ 60 % of those found (else null – the
 * import asks); candidates = up to 4 areas with ≥ 2 lifts, best first,
 * offered to pick from.
 */
function byLifts(names) {
  const keys = [...new Set((names || []).map(liftKey).filter((k) => k.length >= 4))];
  const votes = new Map();
  let found = 0;
  for (const k of keys) {
    const areas = areasOfLift(k);
    if (!areas) continue;
    found++;
    for (const a of areas) votes.set(a, (votes.get(a) || 0) + 1);
  }
  const ranked = [...votes]
    .map(([a, v]) => ({ a, v, size: areaSize.get(a) || 0 }))
    .filter((x) => x.size <= UMBRELLA_KM2 && x.v >= 2)
    .sort((x, y) => y.v - x.v || x.size - y.size);
  const candidates = [...new Set(ranked.map((x) => resortName(x.a)))].slice(0, 4);
  const best = ranked[0];
  const match = best && best.v >= 0.6 * found ? { name: resortName(best.a), how: 'lifts', lifts: best.v, of: keys.length } : null;
  return { match, candidates };
}

/** A ski area name as Skiline writes it → the FTT / OpenStreetMap name, or null. */
function byName(name) {
  const n = norm(name);
  if (n.length < 4) return null;
  for (const [saved, official] of FTT_RESORTS) {
    const s = norm(saved);
    const o = norm(official);
    if (n === s || n === o || (o.length >= 6 && (n.includes(o) || o.includes(n)))) return { name: saved, how: 'name' };
  }
  const all = areaNames();
  const exact = all.find((a) => a.n === n);
  if (exact) return { name: resortName(exact.name), how: 'name' };
  // "Ötztal - Sölden" ⊃ "Sölden": the longest area name inside it
  const parts = all.filter((a) => a.n.length >= 6 && ` ${n} `.includes(` ${a.n} `)).sort((a, b) => b.n.length - a.n.length);
  if (parts[0]) return { name: resortName(parts[0].name), how: 'name' };
  return null;
}

/** Areas that have a lift of this name ("Giggijoch" → Sölden), for a name byName does not know. */
function liftAreas(name) {
  const k = liftKey(name);
  const areas = k.length >= 4 ? areasOfLift(k) : null;
  if (!areas) return [];
  return [...new Set(areas.filter((a) => (areaSize.get(a) || 0) <= UMBRELLA_KM2).sort((a, b) => (areaSize.get(a) || 0) - (areaSize.get(b) || 0)).map(resortName))].slice(0, 3);
}

module.exports = { liftAreas, byLifts, byName, liftKey, _reset: () => { lifts = null; areas = null; } };
