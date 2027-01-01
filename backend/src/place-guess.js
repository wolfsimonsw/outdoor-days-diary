// Place names and summits from GPS tracks, for days that came in without
// them (Strava, Garmin and Suunto imports, the Garmin sync, track uploads).
// Nothing typed in is ever replaced: only an empty place field and empty
// summit fields are filled.
//
// Summit: the highest peak of public/app/data/places.json (OpenStreetMap,
// peaks of the Alps) that a track passes within SUMMIT_M metres of, at
// least at the peak's height minus SUMMIT_ELE_M where the track has
// heights. Only for activities whose sport/type has a `summit` field.
//
// Place, in this order:
//   1. the user's own place of another day whose pin is within OWN_M of
//      this day's pin (their own names win: "Stubai", "Hausberg"),
//   2. for types with places 'peak' (sports.js): the summit found,
//   3. for types with places 'resort': the nearest ski area within
//      RESORT_M of the track (its FTT short name if it is an FTT resort),
//   4. for types with both (flying): a ski area or a peak near the start.
// Types without `places` (a swim, a road ride) only get step 1.
const fs = require('fs');
const path = require('path');
const { db } = require('./db');
const store = require('./days-store');
const { SPORTS } = store;
const FTT_RESORTS = require('../public/app/ftt-resorts');

const PLACES_FILE = path.join(__dirname, '..', 'public', 'app', 'data', 'places.json');
const SUMMIT_M = 80;
const SUMMIT_ELE_M = 60;
const OWN_M = 2000;
const RESORT_M = 3500;
const LAUNCH_PEAK_M = 1500;

const typeOf = (sport, type) => SPORTS.find((s) => s.key === sport)?.types.find((t) => t.key === type) || null;
const hasSummitField = (sport, type) => !!SPORTS.find((s) => s.key === sport)?.fields.some((f) => f.key === 'summit' && (!f.types || f.types.includes(type)));

const R = 6371008.8;
function dist(lat1, lon1, lat2, lon2) {
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, ' ').trim();

/** A grid of points (cell = `size` degrees) for nearby lookups. */
function grid(items, size) {
  const cells = new Map();
  const key = (a, b) => `${a},${b}`;
  for (const it of items) {
    const k = key(Math.floor(it.lat / size), Math.floor(it.lon / size));
    if (!cells.has(k)) cells.set(k, []);
    cells.get(k).push(it);
  }
  return {
    /** Items in the cell of (lat, lon) and its eight neighbours. */
    near(lat, lon) {
      const a = Math.floor(lat / size);
      const b = Math.floor(lon / size);
      const out = [];
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const c = cells.get(key(a + i, b + j)); if (c) out.push(...c); }
      return out;
    },
  };
}

let places = null;
/** The OSM place list, indexed (loaded once; null if the file is missing). */
function loadPlaces() {
  if (places !== null) return places || null;
  try {
    const d = JSON.parse(fs.readFileSync(PLACES_FILE, 'utf8'));
    const peaks = d.peaks.map(([name, ele, lat, lon]) => ({ name, ele, lat, lon })).filter((p) => p.lat != null);
    const resorts = d.resorts.map(([name, lat, lon]) => ({ name, lat, lon })).filter((p) => p.lat != null);
    places = { peaks: grid(peaks, 0.01), resorts: grid(resorts, 0.05) };
  } catch (e) {
    console.warn(`[places] ${PLACES_FILE}: ${e.message}`);
    places = false;
  }
  return places || null;
}

/** The FTT short name for an OSM ski area name, else the OSM name. */
function resortName(osm) {
  const n = norm(osm);
  for (const [saved, official] of FTT_RESORTS) {
    const o = norm(official);
    if (n === o || n === norm(saved) || (o.length >= 6 && (n.includes(o) || o.includes(n)))) return saved;
  }
  return osm;
}

/** Track points [[lat, lon, ele], …] of an activity. */
function pointsOf(activityId) {
  return db.prepare('SELECT points FROM tracks WHERE activity_id = ?').all(activityId)
    .flatMap((r) => { try { return JSON.parse(r.points); } catch { return []; } })
    .filter((p) => p && p[0] != null && p[1] != null);
}

/** The highest peak a track reaches, or null. */
function summitOf(points) {
  const P = loadPlaces();
  if (!P || !points.length) return null;
  let best = null;
  for (const [lat, lon, ele] of points) {
    for (const pk of P.peaks.near(lat, lon)) {
      if (best && pk.ele <= best.ele) continue;
      const d = dist(lat, lon, pk.lat, pk.lon);
      if (d > SUMMIT_M) continue;
      if (ele != null && pk.ele != null && ele < pk.ele - SUMMIT_ELE_M) continue;
      best = pk;
    }
  }
  return best;
}

/** The nearest item of `index` within maxM of any of the points, or null. */
function nearest(index, points, maxM, step = 1) {
  let best = null;
  let bestD = Infinity;
  for (let i = 0; i < points.length; i += step) {
    const [lat, lon] = points[i];
    for (const it of index.near(lat, lon)) {
      const d = dist(lat, lon, it.lat, it.lon);
      if (d < bestD && d <= maxM) { best = it; bestD = d; }
    }
  }
  return best;
}

/** The user's own place nearest to (lat, lon) within OWN_M, from other days. */
function ownPlace(userId, dayId, lat, lon) {
  if (lat == null || lon == null) return null;
  const box = OWN_M / 111000;
  // the places of the user's activities on other days (since 1.0.17 the place is per activity)
  const rows = db.prepare(`SELECT location, lat, lon FROM activities WHERE user_id = ? AND day_id != ? AND trim(COALESCE(location, '')) != ''
    AND lat BETWEEN ? AND ? AND lon BETWEEN ? AND ? AND coord_source IN ('manual', 'track')`)
    .all(userId, dayId, lat - box, lat + box, lon - box * 1.6, lon + box * 1.6);
  let best = null;
  let bestD = Infinity;
  for (const r of rows) {
    const d = dist(lat, lon, r.lat, r.lon);
    if (d <= OWN_M && d < bestD) { best = r; bestD = d; }
  }
  return best && { name: best.location, lat: best.lat, lon: best.lon, dist_m: Math.round(bestD) };
}

/** Distance in metres from the nearest track point to a position. */
function minDist(points, lat, lon) {
  let m = Infinity;
  for (const p of points) m = Math.min(m, dist(p[0], p[1], lat, lon));
  return Number.isFinite(m) ? Math.round(m) : null;
}

/**
 * What could be filled in on a day: { location, locations: { activityId:
 * name }, summits: { activityId: name }, at: { 'loc:<id>' | 'summit:<id>':
 * { lat, lon, ele?, from: own | resort | peak, dist_m } } } with only the
 * fields that are empty now and have a guess (null if nothing). The place is
 * per activity (1.0.17); `location` is the first guess, for lists; `at` says
 * where a guess lies and how far from the track (the import's detail popup).
 */
function guessDay(userId, dayId) {
  const day = db.prepare('SELECT * FROM days WHERE id = ? AND user_id = ?').get(dayId, userId);
  if (!day) return null;
  const acts = db.prepare('SELECT * FROM activities WHERE day_id = ? ORDER BY position, id').all(dayId);
  const out = { location: null, locations: {}, summits: {}, at: {} };
  const P = loadPlaces();
  for (const a of acts) {
    const t = typeOf(a.sport, a.type);
    const details = (() => { try { return JSON.parse(a.details || '{}'); } catch { return {}; } })();
    const needSummit = hasSummitField(a.sport, a.type) && !String(details.summit || '').trim();
    // a ski tour's place is its first summit (1.2.9): only the summit is guessed
    const needLocation = !store.placeIsSummit(a) && !String(a.location || '').trim();
    if (!needSummit && !needLocation) continue;
    const points = pointsOf(a.id);
    const summit = points.length && (needSummit || t?.places?.includes('peak')) ? summitOf(points) : null;
    if (summit && needSummit) {
      out.summits[a.id] = summit.name;
      out.at[`summit:${a.id}`] = { lat: summit.lat, lon: summit.lon, ele: summit.ele ?? null, from: 'peak', dist_m: minDist(points, summit.lat, summit.lon) };
    }
    if (!needLocation) continue;
    const own = ownPlace(userId, dayId, a.lat, a.lon);
    let loc = own?.name || null;
    let where = own ? { lat: own.lat, lon: own.lon, from: 'own', dist_m: points.length ? minDist(points, own.lat, own.lon) : own.dist_m } : null;
    const places = t?.places || [];
    const at = (it, from) => ({ lat: it.lat, lon: it.lon, ele: it.ele ?? null, from, dist_m: minDist(points, it.lat, it.lon) });
    if (!loc && P && points.length) {
      const wantsPeak = places.includes('peak');
      const wantsResort = places.includes('resort');
      if (wantsPeak && !wantsResort && summit) { loc = summit.name; where = at(summit, 'peak'); }
      else if (wantsResort && !wantsPeak) {
        const r = nearest(P.resorts, points, RESORT_M, Math.max(1, Math.floor(points.length / 300)));
        if (r) { loc = resortName(r.name); where = at(r, 'resort'); }
      } else if (wantsPeak && wantsResort) {
        // a flight: the summit of a hike & fly, else what is near the launch
        const start = [points[0]];
        const r = summit ? null : nearest(P.resorts, start, RESORT_M);
        const p = summit || nearest(P.peaks, start, LAUNCH_PEAK_M);
        if (summit) { loc = summit.name; where = at(summit, 'peak'); }
        else if (r) { loc = resortName(r.name); where = at(r, 'resort'); }
        else if (p) { loc = p.name; where = at(p, 'peak'); }
      }
    }
    if (loc) {
      out.locations[a.id] = loc;
      out.location = out.location || loc;
      if (where) out.at[`loc:${a.id}`] = where;
    }
  }
  return out.location || Object.keys(out.summits).length ? out : null;
}

/**
 * Writes a guess (or the parts of it the user kept) into the day's
 * activities, again only into fields that are still empty: `locations` per
 * activity, or one `location` for every activity without a place. Returns
 * what was filled.
 */
function applyGuess(userId, dayId, g) {
  const res = { location: false, summits: 0 };
  let placeMoved = false; // a ski tour's place followed its new summit
  db.transaction(() => {
    const day = db.prepare('SELECT * FROM days WHERE id = ? AND user_id = ?').get(dayId, userId);
    if (!day) return;
    const acts = db.prepare('SELECT * FROM activities WHERE day_id = ? ORDER BY position, id').all(dayId);
    const one = String(g.location || '').trim().slice(0, 120);
    const per = g.locations && typeof g.locations === 'object' ? g.locations : null;
    for (const a of acts) {
      if (String(a.location || '').trim() || store.placeIsSummit(a)) continue;
      const loc = per ? String(per[a.id] || '').trim().slice(0, 120) : one;
      if (!loc) continue;
      db.prepare('UPDATE activities SET location = ? WHERE id = ?').run(loc, a.id);
      res.location = true;
    }
    for (const [actId, name] of Object.entries(g.summits || {})) {
      const a = acts.find((x) => String(x.id) === String(actId));
      const s2 = String(name || '').trim().slice(0, 200);
      if (!a || !s2 || !hasSummitField(a.sport, a.type)) continue;
      const details = (() => { try { return JSON.parse(a.details || '{}'); } catch { return {}; } })();
      if (String(details.summit || '').trim()) continue;
      details.summit = s2;
      db.prepare('UPDATE activities SET details = ? WHERE id = ?').run(JSON.stringify(details), a.id);
      // a ski tour's place is its first summit
      if (store.placeIsSummit(a)) { db.prepare('UPDATE activities SET location = ? WHERE id = ?').run(store.splitList(s2)[0] || null, a.id); placeMoved = true; }
      res.summits++;
    }
    if (res.location || placeMoved) store.pinDayToTrack(dayId); // approximate pins for the new names; and the summary
  })();
  return res;
}

/** Guess and fill a day at once (after an import). Never throws. */
function fillDay(userId, dayId) {
  try {
    const g = guessDay(userId, dayId);
    return g ? applyGuess(userId, dayId, g) : { location: false, summits: 0 };
  } catch (e) {
    console.error('[places]', e);
    return { location: false, summits: 0 };
  }
}

/** Proposals for every day of the user with a track and an empty place or summit. */
function proposals(userId) {
  const rows = db.prepare(`SELECT DISTINCT d.id, d.date FROM days d JOIN tracks t ON t.day_id = d.id
    WHERE d.user_id = ? AND t.activity_id IS NOT NULL ORDER BY d.date DESC`).all(userId);
  const out = [];
  for (const r of rows) {
    const g = guessDay(userId, r.id);
    if (g) out.push({ dayId: r.id, date: r.date, ...g });
  }
  return out;
}

module.exports = { guessDay, applyGuess, fillDay, proposals, summitOf, resortName, _reset: () => { places = null; } };
