// Which ski area a Skiline day was in (1.1.12):
//   - byLifts(names): from the lift names of the export, with
//     src/data/lifts.json (OpenStreetMap lifts with the ski areas whose
//     bounding box holds them, built by tools/build-lifts.js). Every lift
//     found votes for its areas; umbrella groups are left out; the area with
//     the most votes wins (tie: the smaller one) with ≥ 2 lifts and ≥ 60 % of
//     those found – else no match, the import asks and offers the
//     candidates. Lifts of AT/CH/DE/IT/FR/JP/CA; any script (Japanese names
//     as Skiline writes them); each area has its time zone (match.tz).
// Names go through resortName (FTT short names, so statistics don't split
// a resort).
const fs = require('fs');
const path = require('path');
const { resortName } = require('./place-guess');

const LIFTS_FILE = path.join(__dirname, 'data', 'lifts.json');

// Any script: full-width digits/letters folded (NFKC), accents and the
// Japanese voicing marks dropped (both sides alike), punctuation = space.
const norm = (s) => String(s || '').normalize('NFKC').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/g, 'ss').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
// Length for the thresholds: a CJK character says as much as two letters.
const CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/;
const len = (k) => [...k].reduce((n, c) => n + (CJK.test(c) ? 2 : 1), 0);

// Words that only say what kind of lift it is ("Giggijoch-Sesselbahn" =
// "Giggijoch"); left out on both sides, also as the end of a word
// ("Gaislachkoglbahn" = "Gaislachkogl").
const KIND_WORDS = new Set(['bahn', 'bahnen', 'lift', 'lifte', 'sessellift', 'sesselbahn', 'schlepplift', 'skilift', 'gondel',
  'gondelbahn', 'kabinenbahn', 'seilbahn', 'umlaufbahn', 'standseilbahn', 'pendelbahn', 'express', 'kombibahn', 'chair', 'chairlift',
  'gondola', 'telesiege', 'telecabine', 'teleski', 'telepherique', 'seggiovia', 'cabinovia', 'funivia', 'sciovia', 'skilift', 'tellerlift',
  'bugellift', 'ankerlift', 'i', 'ii', 'iii', 'iv', '1', '2', '3', '4']);
// Japanese: リフト = lift, フード付(き) = hooded, A線 / B線 = line A / B
const SUFFIXES = ['sesselbahn', 'sessellift', 'gondelbahn', 'kabinenbahn', 'seilbahn', 'schlepplift', 'tellerlift', 'express', 'bahn', 'lift',
  ...['リフト', 'フード付き', 'フード付', 'a線', 'b線', 'c線'].map((x) => norm(x).replace(/ /g, ''))];
/** The core of a lift name: "8er Gaislachkogl" → "gaislachkogl", "Giggijochbahn" → "giggijoch", "第１ペアリフト" → "第1ヘア". */
function liftKey(name) {
  let k = norm(String(name || '').replace(/\([^)]*\)/g, ' ')).split(' ').filter((w) => w && !KIND_WORDS.has(w) && !/^\d+(er|p|s|ck|cld|kb)?$/.test(w)).join('');
  for (let again = true; again;) {
    again = false;
    for (const suf of SUFFIXES) if (len(k) > len(suf) + 3 && k.endsWith(suf)) { k = k.slice(0, -suf.length); again = true; }
  }
  return k;
}

let lifts = null;
let areaSize = null;
let areaTz = null;
function liftIndex() {
  if (lifts) return lifts;
  lifts = new Map();
  areaSize = new Map();
  areaTz = new Map();
  try {
    const d = JSON.parse(fs.readFileSync(LIFTS_FILE, 'utf8'));
    for (const [name, areas] of Object.entries(d.lifts)) {
      const k = liftKey(name);
      if (len(k) < 4) continue;
      const names = areas.map((i) => d.resorts[i]);
      areas.forEach((i) => { if (d.tz?.[i]) areaTz.set(d.resorts[i], d.tz[i]); });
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
  if (len(k) < 6) return null;
  const out = new Set();
  for (const [key, areas] of idx) {
    if (len(key) < 6) continue;
    const [short, long] = key.length < k.length ? [key, k] : [k, key];
    if (long.startsWith(short) && len(short) >= 0.75 * len(long)) areas.forEach((a) => out.add(a));
  }
  return out.size ? [...out] : null;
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
  const keys = [...new Set((names || []).map(liftKey).filter((k) => len(k) >= 4))];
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
  const match = best && best.v >= 0.6 * found ? { name: resortName(best.a), how: 'lifts', lifts: best.v, of: keys.length, tz: areaTz.get(best.a) || null } : null;
  return { match, candidates };
}

module.exports = { byLifts, liftKey, _reset: () => { lifts = null; } };
