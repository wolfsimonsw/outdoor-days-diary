// Turns parsed FIT/GPX/IGC/TCX points into what the app stores and shows:
// totals, climbs/descents, a downsampled point list for the map and
// elevation profile, a tiny preview line for the overview map, and a guess
// which sport and type the activity was (suggestSport).
const zlib = require('zlib');
const { parseFit } = require('./fit');
const { parseGpx } = require('./gpx');
const { parseIgc } = require('./igc');
const { parseTcx } = require('./tcx');
const { mapLabel } = require('../sport-map');

const R = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;
function haversine(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

const FORMATS = ['fit', 'gpx', 'igc', 'tcx'];

function detectFormat(filename, buf) {
  if (buf.length >= 12 && buf.toString('ascii', 8, 12) === '.FIT') return 'fit';
  const head = buf.subarray(0, 2048).toString('utf8');
  if (/<gpx\b/i.test(head)) return 'gpx';
  if (/<TrainingCenterDatabase\b/i.test(head)) return 'tcx';
  if (/^\s*A[A-Z0-9]{3}/.test(head) && /\nH[FOP]/.test(head)) return 'igc';
  const ext = (filename || '').toLowerCase().replace(/\.gz$/, '').split('.').pop();
  if (FORMATS.includes(ext)) return ext;
  return null;
}

/** A gzipped track (Strava's export: 123.fit.gz) is unpacked first. */
function unpack(filename, buf) {
  if (buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
    try {
      return { filename: String(filename || '').replace(/\.gz$/i, ''), buf: zlib.gunzipSync(buf, { maxOutputLength: 200 * 1024 * 1024 }) };
    } catch {
      throw new Error('Die gz-Datei lässt sich nicht entpacken');
    }
  }
  return { filename, buf };
}

const PARSERS = { fit: parseFit, gpx: parseGpx, igc: parseIgc, tcx: parseTcx };

/**
 * A point with a real position. Some indoor recordings write 0°/0° instead
 * of leaving the position out; that spot in the Gulf of Guinea ("Null
 * Island") is never a real track point.
 */
const hasFix = (p) => p.lat !== null && p.lon !== null && !(Math.abs(p.lat) < 1e-5 && Math.abs(p.lon) < 1e-5);

/** Parses a file; a FIT file that is no activity (settings, workout, monitoring …) throws code 'not_activity'. */
function parseFile(format, buf) {
  const parsed = PARSERS[format](buf);
  if (format === 'fit' && parsed.fileType !== null && parsed.fileType !== undefined && parsed.fileType !== 4) {
    const e = new Error(`Keine Aktivität (FIT-Dateityp ${parsed.fileType})`);
    e.code = 'not_activity';
    throw e;
  }
  return parsed;
}

/** "fit:<serial>:<created>" for a FIT file that names its device, else null. */
function fitKey(fileId) {
  return fileId && fileId.serial != null && fileId.created != null ? `fit:${fileId.serial}:${fileId.created}` : null;
}

/**
 * A quick look at a track file without the work processTrack does: format,
 * the device's sport label, start, totals and the FIT file id. Used by the
 * bulk import's preview, which reads thousands of files. Throws for files
 * that are not tracks.
 */
function probeTrack(originalName, original) {
  const { filename, buf } = unpack(originalName, original);
  const format = detectFormat(filename, buf);
  if (!format) throw new Error('Unbekanntes Dateiformat – erwartet .fit, .gpx, .igc oder .tcx');
  const parsed = parseFile(format, buf);
  const s = parsed.summary || {};
  let first = null;
  let last = null;
  let gps = 0;
  for (const p of parsed.points) {
    if (p.t != null) { if (first === null || p.t < first) first = p.t; if (last === null || p.t > last) last = p.t; }
    if (hasFix(p)) gps++;
  }
  const start = s.start || first;
  return {
    format,
    label: [s.sport, s.subSport].filter(Boolean).join(' / ') || null,
    name: parsed.name || null,
    desc: parsed.desc || null,
    start: start ? new Date(start).toISOString() : null,
    elapsed_s: s.elapsed ? Math.round(s.elapsed) : (first !== null && last !== null ? Math.round((last - first) / 1000) : null),
    moving_s: s.timer ? Math.round(s.timer) : null,
    distance_m: s.distance ? Math.round(s.distance) : null,
    ascent_m: s.ascent ? Math.round(s.ascent) : null,
    gps: gps >= 2,
    fitKey: fitKey(parsed.fileId),
    manufacturer: parsed.fileId?.manufacturer ?? null,
    utcOffsetMin: parsed.utcOffsetMin ?? null,
  };
}

// Min/max by loop: Math.min(...arr) overflows the call stack for long
// recordings (about 120k points, e.g. 1 s for more than a day and a half).
const minOf = (arr) => arr.reduce((m, v) => (v < m ? v : m), Infinity);
const maxOf = (arr) => arr.reduce((m, v) => (v > m ? v : m), -Infinity);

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

/**
 * Share of the distance ridden up a lift (1.1.9): the distance of every
 * climbing leg of at least `min` metres (same hysteresis as legs()) over the
 * whole distance. eles[i] may be null; cum[i] = metres from the start.
 * For resort days the rest is the piste (runs, cat tracks, queues).
 * Returns null without elevation.
 */
function liftShare(eles, cum, turn = 25, min = 80) {
  const idx = [];
  eles.forEach((e, i) => { if (e !== null && e !== undefined) idx.push(i); });
  const total = cum[cum.length - 1] - cum[0];
  if (idx.length < 2 || !(total > 0)) return null;
  let up = 0;
  let dir = 0;
  let ext = idx[0];
  let start = idx[0];
  const closeUp = (a, b) => { if (eles[b] - eles[a] >= min) up += cum[b] - cum[a]; };
  for (const i of idx) {
    const e = eles[i];
    if (dir >= 0) {
      if (e > eles[ext]) ext = i;
      if (eles[ext] - e >= turn) {
        if (dir === 1) closeUp(start, ext);
        dir = -1; start = ext; ext = i;
      } else if (dir === 0 && e - eles[start] >= turn) dir = 1;
    } else {
      if (e < eles[ext]) ext = i;
      if (e - eles[ext] >= turn) { dir = 1; start = ext; ext = i; }
    }
  }
  if (dir === 1) closeUp(start, ext);
  return Math.min(1, up / total);
}

/**
 * Parses a track file (optionally gzipped). `hint` is an outside label for
 * the sport guess, e.g. Strava's activity type.
 */
function processTrack(originalName, original, hint = '') {
  const { filename, buf } = unpack(originalName, original);
  const format = detectFormat(filename, buf);
  if (!format) throw new Error('Unbekanntes Dateiformat – erwartet .fit, .gpx, .igc oder .tcx');
  const parsed = parseFile(format, buf);
  const raw = parsed.points.filter(hasFix);
  if (raw.length < 2) {
    // e.g. a treadmill or strength session: the activity is fine, it just has no track
    const e = new Error('Die Datei enthält keine GPS-Punkte');
    e.code = 'no_gps';
    throw e;
  }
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
  const depths = raw.map((p) => p.depth).filter((v) => v != null && v >= 0 && v < 400);
  const s = parsed.summary || {};

  const summary = {
    format,
    name: parsed.name || null, // GPX <name>: the activity's title (goes to its notes)
    desc: parsed.desc || null, // GPX <desc> / TCX <Notes>
    site: parsed.site || null, // IGC launch site: a place
    sport: [s.sport, s.subSport].filter(Boolean).join(' / ') || null,
    start_time: t0 ? new Date(t0).toISOString() : (s.start ? new Date(s.start).toISOString() : null),
    // the recording's own start (FIT session); the first point may come minutes
    // later, at the GPS fix – duplicate checks compare both
    rec_start: s.start ? new Date(s.start).toISOString() : null,
    end_time: t1 ? new Date(t1).toISOString() : null,
    duration_s: s.elapsed ? Math.round(s.elapsed) : (timed ? Math.round((t1 - t0) / 1000) : null),
    moving_s: timed ? Math.round(moving) : (s.timer ? Math.round(s.timer) : null),
    distance_m: Math.round(s.distance || deviceDist || dist),
    ascent_m: s.ascent ? Math.round(s.ascent) : (hasEle ? Math.round(c.up) : null),
    descent_m: s.descent ? Math.round(s.descent) : (hasEle ? Math.round(c.down) : null),
    min_ele: validEle.length ? Math.round(minOf(validEle)) : null,
    max_ele: validEle.length ? Math.round(maxOf(validEle)) : null,
    max_speed: s.maxSpeed && s.maxSpeed < 45 ? Math.round(s.maxSpeed * 10) / 10 : (maxSpeed ? Math.round(maxSpeed * 10) / 10 : null),
    avg_hr: s.avgHr || (hrs.length ? Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length) : null),
    max_hr: s.maxHr || (hrs.length ? maxOf(hrs) : null),
    calories: s.calories ? Math.round(s.calories) : null,
    climbs: lg.ups,
    runs: lg.downs,
    lift_m: null, // set below: distance on lifts, and the rest (piste_m)
    piste_m: null,
    min_temp: temps.length ? minOf(temps) : null,
    max_temp: temps.length ? maxOf(temps) : null,
    max_depth_m: depths.length ? Math.round(maxOf(depths) * 10) / 10 : null, // dive computers
    start_lat: raw[0].lat,
    start_lon: raw[0].lon,
  };

  const share = hasEle ? liftShare(eles, cum) : null;
  if (share != null) {
    summary.lift_m = Math.round(share * summary.distance_m);
    summary.piste_m = summary.distance_m - summary.lift_m;
  }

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

  const guess = suggestSport([`${s.sport || ''} ${s.subSport || ''}`, hint || ''], format, summary);
  summary.suggested_sport = guess.sport;
  summary.suggested_type = guess.type;
  if (s.glider) summary.glider = s.glider;
  if (fitKey(parsed.fileId)) summary.fit_key = fitKey(parsed.fileId);
  if (parsed.utcOffsetMin != null) summary.utc_offset_min = parsed.utcOffsetMin;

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
  const bbox = [minOf(lats), minOf(lons), maxOf(lats), maxOf(lons)];

  return { summary, points, preview, bbox, file: buf, filename };
}

/** Sport and type from a label such as "Backcountry Ski" or "cycling / mountain"; null if unknown. */
/** sport/type for a label (FIT sport names, Strava type, free text), or null. */
function sportFromLabel(label) {
  return mapLabel(label);
}

/**
 * Which sport and type a track probably was. Labels in order of trust: the
 * device's own sport (FIT sport/sub_sport, GPX <type>, TCX Sport), then a
 * hint such as Strava's type and name. The first label that maps decides
 * the sport; a later one of the same sport may refine the type. An
 * IGC file is a flight. Without a usable label: in winter (Nov–May) skiing
 * (a ski tour climbs a large share of what it descends, a resort day climbs
 * fast: lifts > ~1500 m/h, skinning ~400-900 m/h), otherwise a hike.
 */
function suggestSport(labels, format, summary) {
  if (format === 'igc') return { sport: 'paragliding', type: 'flight' };
  const found = [].concat(labels).map(sportFromLabel).filter(Boolean);
  // a later label of the same sport is more specific ("Biking" + "Mountain
  // Bike Ride"); one of another sport loses to the device
  if (found.length) return found.find((f) => f.sport === found[0].sport && f.type !== found[0].type) || found[0];
  const month = summary.start_time ? new Date(summary.start_time).getUTCMonth() + 1 : null;
  if (month !== null && month >= 6 && month <= 10) return { sport: 'hiking', type: 'hike' };
  if (summary.ascent_m !== null && summary.descent_m) {
    const type = summary.climb_rate !== null && summary.climb_rate > 1500 ? 'resort'
      : summary.ascent_m >= 250 && summary.ascent_m >= 0.6 * summary.descent_m ? 'tour' : 'resort';
    return { sport: 'ski', type };
  }
  return { sport: 'ski', type: 'tour' };
}

module.exports = { hasFix, processTrack, probeTrack, fitKey, suggestSport, sportFromLabel, haversine, climbs, legs, liftShare, unpack, detectFormat };
