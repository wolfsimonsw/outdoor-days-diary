// Builds backend/public/app/data/places-at.json: the ski areas and named
// peaks of Austria for the autocomplete of "Ort" and "Gipfel / Ziel".
// Source: OpenStreetMap via the Overpass API – © OpenStreetMap contributors,
// ODbL 1.0 (see backend/public/app/data/README.md). Run once a year or so:
//
//   node tools/build-places.js                 fetch from overpass-api.de
//   node tools/build-places.js --from <dir>    use peaks.json + resorts.json there
//
// Output: { source, built, resorts: [[name, lat, lon]], peaks: [[name, ele, lat, lon]] }
// (coordinates rounded to 4 decimals ≈ 10 m). Peaks without a usable
// elevation are left out; names are cleaned of zero-width characters.
const fs = require('fs');
const path = require('path');

const AUSTRIA = 'area(id:3600016239)->.a;'; // the boundary relation of Austria
const QUERIES = {
  peaks: `[out:json][timeout:180];${AUSTRIA}node["natural"="peak"]["name"](area.a);out body qt;`,
  resorts: `[out:json][timeout:180];${AUSTRIA}nwr["landuse"="winter_sports"]["name"](area.a);out tags center qt;`,
};
// Well-known areas OpenStreetMap has no named winter_sports area for (names only)
const EXTRA_RESORTS = ['Hochzillertal-Kaltenbach', 'Warth-Schröcken', 'Damüls-Mellau-Faschina', 'Dachstein West (Gosau)', 'St. Anton am Arlberg', 'Lech Zürs', 'Kitzbühel'];

async function load(name, from) {
  if (from) return JSON.parse(fs.readFileSync(path.join(from, `${name}.json`), 'utf8'));
  const res = await fetch('https://overpass-api.de/api/interpreter', {
    method: 'POST', headers: { 'User-Agent': 'outdoor-days-diary-build' }, body: new URLSearchParams({ data: QUERIES[name] }),
  });
  const text = await res.text();
  if (!res.ok || !text.startsWith('{')) throw new Error(`Overpass ${name}: ${res.status} ${text.replace(/<[^>]+>/g, ' ').slice(0, 200)}`);
  return JSON.parse(text);
}

const clean = (s) => String(s).replace(/[\u200b-\u200d\ufeff]/g, '').replace(/\s+/g, ' ').trim();
const r4 = (x) => Math.round(x * 1e4) / 1e4;
function ele(tags) {
  const m = /^\s*(-?\d+(?:[.,]\d+)?)\s*(m|ft)?\s*$/i.exec(tags.ele || '');
  if (!m) return null;
  const v = parseFloat(m[1].replace(',', '.')) * (m[2] && m[2].toLowerCase() === 'ft' ? 0.3048 : 1);
  return v > 0 && v < 4000 ? Math.round(v) : null; // Austria tops out at 3798 m
}

(async () => {
  const i = process.argv.indexOf('--from');
  const from = i > 0 ? process.argv[i + 1] : null;
  const [peaksRaw, resortsRaw] = [await load('peaks', from), await load('resorts', from)];
  const peaks = peaksRaw.elements
    .map((e) => [clean(e.tags.name), ele(e.tags), r4(e.lat), r4(e.lon)])
    .filter(([n, h]) => n && h !== null)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'de'));
  const seen = new Set();
  const resorts = [];
  for (const e of resortsRaw.elements) {
    const n = clean(e.tags.name);
    const c = e.center || e;
    if (!n || seen.has(n.toLowerCase())) continue;
    seen.add(n.toLowerCase());
    resorts.push([n, c.lat != null ? r4(c.lat) : null, c.lon != null ? r4(c.lon) : null]);
  }
  for (const n of EXTRA_RESORTS) if (!seen.has(n.toLowerCase())) resorts.push([n, null, null]);
  resorts.sort((a, b) => a[0].localeCompare(b[0], 'de'));
  const out = { source: '© OpenStreetMap contributors, ODbL 1.0', built: new Date().toISOString().slice(0, 10), resorts, peaks };
  const file = path.join(__dirname, '..', 'backend', 'public', 'app', 'data', 'places-at.json');
  fs.writeFileSync(file, JSON.stringify(out));
  console.log(`${resorts.length} ski areas, ${peaks.length} peaks -> ${path.relative(process.cwd(), file)} (${Math.round(fs.statSync(file).size / 1024)} KB)`);
})().catch((e) => { console.error(e.message); process.exit(1); });
