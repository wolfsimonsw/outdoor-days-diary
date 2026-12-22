// Turns parsed FIT/GPX points into what the app stores and shows: totals,
// climbs/descents, a downsampled point list for the map and elevation
// profile, a tiny preview line for the overview map, and a guess whether the
// activity was a ski tour or a resort day.
const { parseFit } = require('./fit');
const { parseGpx } = require('./gpx');

const R = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;
function haversine(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

function detectFormat(filename, buf) {
  if (buf.length >= 12 && buf.toString('ascii', 8, 12) === '.FIT') return 'fit';
  const head = buf.subarray(0, 2048).toString('utf8');
  if (/<gpx\b/i.test(head)) return 'gpx';
  const ext = (filename || '').toLowerCase().split('.').pop();
  if (ext === 'fit' || ext === 'gpx') return ext;
  return null;
}

/** Elevation changes with hysteresis, so GPS/barometer noise doesn't add up. */
function climbs(eles, threshold) {
  let up = 0;
  let down = 0;
  let ref = null;
  for (const e of eles) {
    if (e === null) continue;
    if (ref === null) { ref = e; continue; }
    const d = e - ref;
    if (d >= threshold) { up += d; ref = e; } else if (d <= -threshold) { down -= d; ref = e; }
  }
  return { up, down };
}

/** Legs between turning points (≥ `turn` m reversal); counts climbs/descents ≥ `min` m. */
function legs(eles, turn = 25, min = 80) {
  const pts = eles.filter((e) => e !== null);
  if (pts.length < 2) return { ups: 0, downs: 0 };
  let ups = 0;
  let downs = 0;
  let dir = 0; // 1 climbing, -1 descending
  let extreme = pts[0];
  let legStart = pts[0];
  for (const e of pts) {
    if (dir >= 0) {
      if (e > extreme) extreme = e;
      if (extreme - e >= turn) {
        if (dir === 1 && extreme - legStart >= min) ups++;
        dir = -1; legStart = extreme; extreme = e;
      } else if (dir === 0 && e - legStart >= turn) { dir = 1; }
    } else {
      if (e < extreme) extreme = e;
      if (e - extreme >= turn) {
        if (legStart - extreme >= min) downs++;
        dir = 1; legStart = extreme; extreme = e;
      }
    }
  }
  if (dir === 1 && extreme - legStart >= min) ups++;
  if (dir === -1 && legStart - extreme >= min) downs++;
  return { ups, downs };
}

function processTrack(filename, buf) {
  const format = detectFormat(filename, buf);
  if (!format) throw new Error('Unbekanntes Dateiformat – erwartet .fit oder .gpx');
  const parsed = format === 'fit' ? parseFit(buf) : parseGpx(buf);
  const raw = parsed.points.filter((p) => p.lat !== null && p.lon !== null);
  if (raw.length < 2) throw new Error('Die Datei enthält keine GPS-Punkte');
  raw.sort((a, b) => (a.t ?? 0) - (b.t ?? 0));

  // Cumulative distance (the device's own if it has one) and smoothed speed.
  let dist = 0;
  const cum = [0];
  for (let i = 1; i < raw.length; i++) {
    dist += haversine(raw[i - 1], raw[i]);
    cum.push(dist);
  }
  const deviceDist = raw[raw.length - 1].dist;
  const timed = raw.every((p) => p.t !== null);
  const t0 = timed ? raw[0].t : null;
  const t1 = timed ? raw[raw.length - 1].t : null;

  let moving = 0;
  let maxSpeed = 0;
  if (timed) {
    let j = 0;
    for (let i = 1; i < raw.length; i++) {
      const dt = (raw[i].t - raw[i - 1].t) / 1000;
      const dd = cum[i] - cum[i - 1];
      if (dt > 0 && dt < 120 && dd / dt > 0.5) moving += dt;
      // speed over a ≥ 8 s window: single-point GPS jumps can't make a record
      while (j < i && (raw[i].t - raw[j].t) / 1000 > 8) j++;
      const w = (raw[i].t - raw[Math.max(0, j - 1)].t) / 1000;
      if (w >= 8 && w <= 30) {
        const v = (cum[i] - cum[Math.max(0, j - 1)]) / w;
        if (v > maxSpeed && v < 45) maxSpeed = v;
      }
    }
  }

  const eles = raw.map((p) => p.ele);
  const hasEle = eles.some((e) => e !== null);
  const c = climbs(eles, 4);
  const lg = legs(eles);
  const validEle = eles.filter((e) => e !== null);
  const hrs = raw.map((p) => p.hr).filter((v) => v !== null);
  const temps = raw.map((p) => p.temp).filter((v) => v !== null);
  const s = parsed.summary || {};

  const summary = {
    format,
    name: parsed.name || null,
    sport: [s.sport, s.subSport].filter(Boolean).join(' / ') || null,
    start_time: t0 ? new Date(t0).toISOString() : (s.start ? new Date(s.start).toISOString() : null),
    end_time: t1 ? new Date(t1).toISOString() : null,
    duration_s: s.elapsed ? Math.round(s.elapsed) : (timed ? Math.round((t1 - t0) / 1000) : null),
    moving_s: timed ? Math.round(moving) : (s.timer ? Math.round(s.timer) : null),
    distance_m: Math.round(s.distance || deviceDist || dist),
    ascent_m: s.ascent ? Math.round(s.ascent) : (hasEle ? Math.round(c.up) : null),
    descent_m: s.descent ? Math.round(s.descent) : (hasEle ? Math.round(c.down) : null),
    min_ele: validEle.length ? Math.round(Math.min(...validEle)) : null,
    max_ele: validEle.length ? Math.round(Math.max(...validEle)) : null,
    max_speed: s.maxSpeed && s.maxSpeed < 45 ? Math.round(s.maxSpeed * 10) / 10 : (maxSpeed ? Math.round(maxSpeed * 10) / 10 : null),
    avg_hr: s.avgHr || (hrs.length ? Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length) : null),
    max_hr: s.maxHr || (hrs.length ? Math.max(...hrs) : null),
    calories: s.calories ? Math.round(s.calories) : null,
    climbs: lg.ups,
    runs: lg.downs,
    min_temp: temps.length ? Math.min(...temps) : null,
    max_temp: temps.length ? Math.max(...temps) : null,
    start_lat: raw[0].lat,
    start_lon: raw[0].lon,
  };

  // Highest point: the summit for a tour.
  if (hasEle) {
    let hi = 0;
    raw.forEach((p, i) => { if (p.ele !== null && (raw[hi].ele === null || p.ele > raw[hi].ele)) hi = i; });
    summary.summit_lat = raw[hi].lat;
    summary.summit_lon = raw[hi].lon;
  }

  // Ski tour or resort day? The device's own label wins; otherwise a tour
  // climbs a large share of what it descends (lifts don't record as climbs
  // for most devices, but they do as GPS elevation — hence the ratio).
  // Climbing speed over 60 s windows: lifts climb > ~1500 m/h, skinning ~400-900 m/h.
  let climbM = 0;
  let climbS = 0;
  if (timed && hasEle) {
    let a = 0;
    for (let i = 1; i < raw.length; i++) {
      if (raw[a].ele === null) { a = i; continue; }
      const dt = (raw[i].t - raw[a].t) / 1000;
      if (dt < 60 || raw[i].ele === null) continue;
      const de = raw[i].ele - raw[a].ele;
      if (dt < 600 && de > 5) { climbM += de; climbS += dt; }
      a = i;
    }
  }
  summary.climb_rate = climbS > 300 ? Math.round((climbM / climbS) * 3600) : null; // m/h

  const label = `${s.sport || ''} ${s.subSport || ''}`.toLowerCase();
  let suggestedType;
  if (/backcountry|cross_country|hiking|mountaineering|snowshoe|touring/.test(label)) suggestedType = 'tour';
  else if (/alpine|snowboard/.test(label) && lg.downs >= 3) suggestedType = 'resort';
  else if (summary.ascent_m !== null && summary.descent_m) {
    suggestedType = summary.climb_rate !== null && summary.climb_rate > 1500 ? 'resort'
      : summary.ascent_m >= 250 && summary.ascent_m >= 0.6 * summary.descent_m ? 'tour' : 'resort';
  } else suggestedType = 'tour';
  summary.suggested_type = suggestedType;

  // Downsample for storage: drop points closer than 4 m to the last kept one,
  // then thin evenly to at most 3000 points. Format per point:
  // [lat, lon, ele|null, seconds since start|null, hr|null, metres from start]
  let kept = [0];
  for (let i = 1; i < raw.length - 1; i++) {
    if (cum[i] - cum[kept[kept.length - 1]] >= 4) kept.push(i);
  }
  kept.push(raw.length - 1);
  const MAX = 3000;
  if (kept.length > MAX) {
    const step = kept.length / MAX;
    const thin = [];
    for (let k = 0; k < MAX - 1; k++) thin.push(kept[Math.floor(k * step)]);
    thin.push(kept[kept.length - 1]);
    kept = thin;
  }
  const r6 = (v) => Math.round(v * 1e6) / 1e6;
  const points = kept.map((i) => {
    const p = raw[i];
    return [
      r6(p.lat), r6(p.lon),
      p.ele === null ? null : Math.round(p.ele * 10) / 10,
      timed ? Math.round((p.t - t0) / 1000) : null,
      p.hr,
      Math.round(cum[i]),
    ];
  });
  const pstep = Math.max(1, Math.ceil(points.length / 160));
  const preview = points.filter((_, i) => i % pstep === 0 || i === points.length - 1).map((p) => [p[0], p[1]]);
  const lats = points.map((p) => p[0]);
  const lons = points.map((p) => p[1]);
  const bbox = [Math.min(...lats), Math.min(...lons), Math.max(...lats), Math.max(...lons)];

  return { summary, points, preview, bbox };
}

module.exports = { processTrack, haversine, climbs, legs };
