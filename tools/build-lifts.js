// Builds backend/src/data/lifts.json: the named ski lifts of Austria,
// Switzerland, Germany, Italy, France, Japan and Canada, each assigned to every ski area
// (OpenStreetMap landuse=winter_sports, as in places.json) whose bounding
// box holds it (+ 300 m), else to the nearest area centre within 5 km.
// Areas carry their box size, so the big area beats a fun park inside it. The Skiline
// import (src/skiline.js) recognises the ski area of a day from its lift
// names with it. Source: OpenStreetMap via the Overpass API –
// © OpenStreetMap contributors, ODbL 1.0 (see backend/public/app/data/README.md).
// Run after build-places.js, once a year or so:
//
//   node tools/build-lifts.js               fetch from overpass-api.de
//   node tools/build-lifts.js --from <dir>  use <dir>/<cc>-lifts.json there
//   node tools/build-lifts.js --save <dir>  fetch and keep the raw answers there
//
// Output: { source, built, resorts: [name …], size: [km² of each box …],
//           tz: [time zone of each area …], lifts: { "<lift name>": [resort index …] } }
// (Japanese lifts keep their Japanese names, as Skiline writes them; the
// areas carry the name places.json has – English where OSM has one.)
const fs = require('fs');
const path = require('path');

const COUNTRIES = { AT: 16239, CH: 51701, DE: 51477, IT: 365331, FR: 1403916, JP: 382313, CA: 1428125 };
// as in build-places.js
const nameOf = (tags, cc) => (cc === 'JP' ? tags['name:en'] || tags['name:ja-Latn'] || tags['name:ja_rm'] || tags.name : tags.name);
/** The time zone of a ski area, for the times of a Skiline day. Canada by longitude
    (BC west of the Kootenays Pacific, the Rockies Mountain, …; good enough for ski areas). */
function tzOf(cc, lon) {
  if (cc === 'JP') return 'Asia/Tokyo';
  if (cc !== 'CA') return 'Europe/Vienna';
  if (lon < -117.3) return 'America/Vancouver';
  if (lon < -110) return 'America/Edmonton';
  if (lon < -101.5) return 'America/Regina';
  if (lon < -89) return 'America/Winnipeg';
  if (lon < -64.5) return 'America/Toronto';
  return 'America/Halifax';
}
const KINDS = 'chair_lift|gondola|cable_car|mixed_lift|drag_lift|t-bar|j-bar|platter';
const areaQuery = (cc) => `[out:json][timeout:300];area(id:${3600000000 + COUNTRIES[cc]})->.a;nwr["landuse"="winter_sports"]["name"](area.a);out bb tags qt;`;
const query = (cc) => `[out:json][timeout:300];area(id:${3600000000 + COUNTRIES[cc]})->.a;way["aerialway"~"^(${KINDS})$"]["name"](area.a);out tags center qt;`;
const NEAR_KM = 5;

const ROOT = path.join(__dirname, '..');
const PLACES = path.join(ROOT, 'backend', 'public', 'app', 'data', 'places.json');
const OUT = path.join(ROOT, 'backend', 'src', 'data', 'lifts.json');

const arg = (name) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : null; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchCountry(cc, what = 'lifts') {
  const from = arg('--from');
  const file = `${cc}-${what}.json`;
  if (from && fs.existsSync(path.join(from, file))) return JSON.parse(fs.readFileSync(path.join(from, file), 'utf8'));
  for (let attempt = 1; ; attempt++) {
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'outdoor-days-diary build-lifts' },
      body: `data=${encodeURIComponent(what === 'lifts' ? query(cc) : areaQuery(cc))}`,
    });
    if (res.ok) {
      const json = await res.json();
      const save = arg('--save');
      if (save) { fs.mkdirSync(save, { recursive: true }); fs.writeFileSync(path.join(save, file), JSON.stringify(json)); }
      return json;
    }
    if (attempt >= 4) throw new Error(`${cc}: HTTP ${res.status}`);
    console.warn(`${cc}: HTTP ${res.status}, again in ${attempt * 30} s`);
    await sleep(attempt * 30000);
  }
}

function km(a, b) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

async function main() {
  const known = new Set(JSON.parse(fs.readFileSync(PLACES, 'utf8')).resorts.map(([name]) => name));
  const resorts = [];
  for (const cc of Object.keys(COUNTRIES)) {
    const json = await fetchCountry(cc, 'areas');
    for (const el of json.elements || []) {
      const name = String(nameOf(el.tags || {}, cc) || '').replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
      if (!known.has(name)) continue;
      const b = el.bounds || (el.lat != null ? { minlat: el.lat, maxlat: el.lat, minlon: el.lon, maxlon: el.lon } : null);
      if (!b) continue;
      const c = { lat: (b.minlat + b.maxlat) / 2, lon: (b.minlon + b.maxlon) / 2 };
      const size = km({ lat: b.minlat, lon: b.minlon }, { lat: b.maxlat, lon: b.minlon }) * km({ lat: b.minlat, lon: b.minlon }, { lat: b.minlat, lon: b.maxlon });
      resorts.push({ name, lat: c.lat, lon: c.lon, b, size, tz: tzOf(cc, c.lon) });
    }
    console.log(`${cc}: ${(json.elements || []).length} areas`);
    if (!arg('--from')) await sleep(5000);
  }
  // grid of 0.1° cells; a box is entered in every cell it touches
  const grid = new Map();
  const PAD = 0.003; // ≈ 300 m
  resorts.forEach((r, i) => {
    for (let a = Math.floor((r.b.minlat - PAD) * 10); a <= Math.floor((r.b.maxlat + PAD) * 10); a++) {
      for (let o = Math.floor((r.b.minlon - PAD) * 10); o <= Math.floor((r.b.maxlon + PAD) * 10); o++) {
        const k = `${a}:${o}`;
        grid.set(k, [...(grid.get(k) || []), i]);
      }
    }
  });
  const areasOf = (p) => {
    const here = grid.get(`${Math.floor(p.lat * 10)}:${Math.floor(p.lon * 10)}`) || [];
    const inside = here.filter((i) => {
      const b = resorts[i].b;
      return p.lat >= b.minlat - PAD && p.lat <= b.maxlat + PAD && p.lon >= b.minlon - PAD && p.lon <= b.maxlon + PAD;
    });
    if (inside.length) return [...new Set(inside)];
    let best = -1;
    let bestKm = NEAR_KM;
    for (const i of here) { const d = km(p, resorts[i]); if (d < bestKm) { bestKm = d; best = i; } }
    return best < 0 ? [] : [best];
  };
  const used = new Map(); // resort index -> output index
  const lifts = {};
  let total = 0;
  let placed = 0;
  for (const cc of Object.keys(COUNTRIES)) {
    const json = await fetchCountry(cc);
    for (const el of json.elements || []) {
      const name = String(el.tags?.name || '').replace(/[\u200B-\u200D\uFEFF]/g, '').trim();
      if (!name || !el.center) continue;
      total++;
      const rs = areasOf(el.center);
      if (!rs.length) continue;
      placed++;
      const list = lifts[name] || (lifts[name] = []);
      for (const r of rs) {
        if (!used.has(r)) used.set(r, used.size);
        if (!list.includes(used.get(r))) list.push(used.get(r));
      }
    }
    console.log(`${cc}: ${(json.elements || []).length} lifts`);
    if (!arg('--from')) await sleep(5000);
  }
  const order = [...used.keys()].sort((a, b) => used.get(a) - used.get(b));
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({
    source: '© OpenStreetMap contributors, ODbL 1.0', built: new Date().toISOString().slice(0, 10),
    resorts: order.map((i) => resorts[i].name), size: order.map((i) => Math.round(resorts[i].size * 10) / 10), tz: order.map((i) => resorts[i].tz), lifts,
  }));
  console.log(`${placed} of ${total} named lifts in ${order.length} ski areas, ${Object.keys(lifts).length} names -> ${path.relative(ROOT, OUT)} (${Math.round(fs.statSync(OUT).size / 1024)} KB)`);
}

main().catch((e) => { console.error(e); process.exit(1); });
