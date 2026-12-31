// Builds backend/public/app/data/places.json: the ski areas of Austria,
// Switzerland, Germany, Italy, France, Japan and Canada, and the named peaks
// of the Alps (AT/CH/DE/IT/FR only), for the autocomplete of "Ort" and
// "Gipfel / Ziel". Japanese areas carry their English name where OSM has
// one (name:en), else the Japanese.
// Source: OpenStreetMap via the Overpass API – © OpenStreetMap contributors,
// ODbL 1.0 (see backend/public/app/data/README.md). Run once a year or so:
//
//   node tools/build-places.js               fetch from overpass-api.de
//   node tools/build-places.js --from <dir>  use <dir>/<cc>-peaks.json and
//                                            <dir>/<cc>-resorts.json there
//   node tools/build-places.js --save <dir>  fetch and keep the raw answers there
//   node tools/build-places.js --add JP,CA   fetch only these countries and keep
//                                            the rest of the current places.json
//
// Output: { source, built, resorts: [[name, lat, lon, cc]], peaks: [[name, ele, lat, lon, cc]] }
// (coordinates rounded to 4 decimals ≈ 10 m; cc = AT|CH|DE|IT|FR|JP|CA, e.g. CH/IT
// for a peak on a border). Peaks
// without a usable elevation are left out; names are cleaned of zero-width
// characters.
const fs = require('fs');
const path = require('path');

// OpenStreetMap boundary relations (Overpass area id = 3600000000 + relation id)
const COUNTRIES = {
  AT: 16239, //   Austria
  CH: 51701, //   Switzerland
  DE: 51477, //   Germany
  IT: 365331, //  Italy
  FR: 1403916, // metropolitan France (with Corsica, without overseas)
  JP: 382313, //  Japan (ski areas only)
  CA: 1428125, // Canada (ski areas only)
};
// countries whose peaks are taken (inside the Alps)
const PEAK_COUNTRIES = new Set(['AT', 'CH', 'DE', 'IT', 'FR']);
// the name to show: English where the local one is in another script
const nameOf = (tags, cc) => (cc === 'JP' ? tags['name:en'] || tags['name:ja-Latn'] || tags['name:ja_rm'] || tags.name : tags.name);
// Peaks only inside the Alps: OpenStreetMap's region relation "Alps" (2698607).
// Ski areas are taken from the whole country (Feldberg, Pyrenees, Apennines …).
const ALPS = 2698607;
const query = (cc, what) => {
  const area = `area(id:${3600000000 + COUNTRIES[cc]})->.a;`;
  return what === 'peaks'
    ? `[out:json][timeout:300];${area}area(id:${3600000000 + ALPS})->.alps;node["natural"="peak"]["name"](area.a)(area.alps);out body qt;`
    : `[out:json][timeout:300];${area}nwr["landuse"="winter_sports"]["name"](area.a);out tags center qt;`;
};
// Well-known areas OpenStreetMap has no named winter_sports area for (names only)
const EXTRA_RESORTS = [
  ['Hochzillertal-Kaltenbach', 'AT'], ['Warth-Schröcken', 'AT'], ['Damüls-Mellau-Faschina', 'AT'],
  ['Dachstein West (Gosau)', 'AT'], ['St. Anton am Arlberg', 'AT'], ['Lech Zürs', 'AT'], ['Kitzbühel', 'AT'],
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function load(cc, what, { from, save }) {
  const file = (dir) => path.join(dir, `${cc.toLowerCase()}-${what}.json`);
  if (from) return JSON.parse(fs.readFileSync(file(from), 'utf8'));
  for (let attempt = 1; ; attempt++) {
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST', headers: { 'User-Agent': 'outdoor-days-diary-build' }, body: new URLSearchParams({ data: query(cc, what) }),
    });
    const text = await res.text();
    if (res.ok && text.startsWith('{')) {
      if (save) fs.writeFileSync(file(save), text);
      return JSON.parse(text);
    }
    // 429/504: Overpass is busy – wait and try again a few times
    if (attempt < 4 && (res.status === 429 || res.status >= 500)) { await sleep(30000 * attempt); continue; }
    throw new Error(`Overpass ${cc} ${what}: ${res.status} ${text.replace(/<[^>]+>/g, ' ').slice(0, 200)}`);
  }
}

const clean = (s) => String(s).replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\s+/g, ' ').trim();
const r4 = (x) => Math.round(x * 1e4) / 1e4;
function ele(tags) {
  const m = /^\s*(-?\d+(?:[.,]\d+)?)\s*(m|ft)?\s*$/i.exec(tags.ele || '');
  if (!m) return null;
  const v = parseFloat(m[1].replace(',', '.')) * (m[2] && m[2].toLowerCase() === 'ft' ? 0.3048 : 1);
  return v > 0 && v < 4850 ? Math.round(v) : null; // Mont Blanc, the highest, is 4806 m
}

(async () => {
  const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
  const opts = { from: arg('--from'), save: arg('--save') };
  const add = arg('--add') ? arg('--add').split(',').map((c) => c.trim().toUpperCase()) : null;
  if (add && add.some((c) => !COUNTRIES[c])) throw new Error(`--add: unknown country in ${add}`);
  if (opts.save) fs.mkdirSync(opts.save, { recursive: true });
  const peaks = [];
  const resorts = [];
  const seenResort = new Set(); // name|cc
  const resortByOsm = new Map(); // node/way/relation id -> its row
  const seenPeak = new Map(); // name|lat|lon -> its row
  const file = path.join(__dirname, '..', 'backend', 'public', 'app', 'data', 'places.json');
  if (add) {
    // keep everything of the other countries as it is
    const old = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const row of old.resorts) if (!row[3].split('/').some((c) => add.includes(c))) { resorts.push(row); seenResort.add(`${row[0].toLowerCase()}|${row[3]}`); }
    for (const row of old.peaks) if (!row[4].split('/').some((c) => add.includes(c))) { peaks.push(row); seenPeak.set(`${row[0]}|${row[2]}|${row[3]}`, row); }
  }
  for (const cc of add || Object.keys(COUNTRIES)) {
    const peaksRaw = PEAK_COUNTRIES.has(cc) ? await load(cc, 'peaks', opts) : { elements: [] };
    if (!opts.from && PEAK_COUNTRIES.has(cc)) await sleep(5000);
    const resortsRaw = await load(cc, 'resorts', opts);
    if (!opts.from) await sleep(5000);
    let p = 0;
    let r = 0;
    for (const e of peaksRaw.elements) {
      const n = clean(e.tags.name);
      const h = ele(e.tags);
      if (!n || h === null) continue;
      // a peak on a border is in both countries' areas: keep it once, as CH/IT
      const key = `${n}|${r4(e.lat)}|${r4(e.lon)}`;
      const row = seenPeak.get(key);
      if (row) { if (!row[4].split('/').includes(cc)) row[4] = [...row[4].split('/'), cc].sort().join('/'); continue; }
      const fresh = [n, h, r4(e.lat), r4(e.lon), cc];
      seenPeak.set(key, fresh);
      peaks.push(fresh);
      p++;
    }
    for (const e of resortsRaw.elements) {
      const n = clean(nameOf(e.tags, cc) || '');
      if (!n) continue;
      // an area across a border comes back for both countries: keep it once, as AT/DE
      const row = resortByOsm.get(`${e.type}/${e.id}`);
      if (row) { if (!row[3].split('/').includes(cc)) row[3] = [...row[3].split('/'), cc].sort().join('/'); continue; }
      const key = `${n.toLowerCase()}|${cc}`;
      if (seenResort.has(key)) continue;
      seenResort.add(key);
      const c = e.center || e;
      const fresh = [n, c.lat != null ? r4(c.lat) : null, c.lon != null ? r4(c.lon) : null, cc];
      resortByOsm.set(`${e.type}/${e.id}`, fresh);
      resorts.push(fresh);
      r++;
    }
    console.log(`${cc}: ${r} ski areas, ${p} peaks`);
  }
  for (const [n, cc] of EXTRA_RESORTS) if (!seenResort.has(`${n.toLowerCase()}|${cc}`)) resorts.push([n, null, null, cc]);
  peaks.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'de'));
  resorts.sort((a, b) => a[0].localeCompare(b[0], 'de') || a[3].localeCompare(b[3]));
  const out = { source: '© OpenStreetMap contributors, ODbL 1.0', built: new Date().toISOString().slice(0, 10), resorts, peaks };
  fs.writeFileSync(file, JSON.stringify(out));
  console.log(`${resorts.length} ski areas, ${peaks.length} peaks -> ${path.relative(process.cwd(), file)} (${Math.round(fs.statSync(file).size / 1024)} KB)`);
})().catch((e) => { console.error(e.message); process.exit(1); });
