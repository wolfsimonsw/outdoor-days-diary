// Training analysis in the spirit of Garmin's training status and Strava's
// fitness & freshness. Pure functions over the user's days (with
// activities and track summaries) and, for activities recorded with heart
// rate, the track's points. Everything here is an estimate; the UI says so.
//
// Model
// - Load per activity, on a TSS-like scale (100 ≈ one hour at threshold):
//   with heart rate: Banister TRIMP, normalised by one hour at threshold
//   heart rate; else: hours × IF² × 100 with an intensity factor per
//   sport/type (TYPE_DEFAULTS) plus a bonus for self-powered vertical.
// - Fitness (CTL) and fatigue (ATL): exponentially weighted daily load over
//   42 and 7 days; form (TSB) = yesterday's fitness − yesterday's fatigue.
// - Status from the 7-day fitness ramp and the acute:chronic ratio.
// - VO2max from runs (or hikes) with heart rate: ACSM oxygen cost of the
//   speed and grade, divided by the share of heart-rate reserve used.
// - Race times from VO2max with Jack Daniels' formulas.

const SPORTS = require('../public/app/sports');

const DAY = 86400000;
const CTL_DAYS = 42;
const ATL_DAYS = 7;

// [intensity factor, typical hours when nothing says how long it was]
const TYPE_DEFAULTS = {
  'ski:resort': [0.55, 4.5], 'ski:tour': [0.75, 4.5], 'ski:snowboard': [0.55, 4.5], 'ski:splitboard': [0.75, 4.5],
  'ski:nordic': [0.75, 1.5], 'ski:skate': [0.82, 1.5], 'ski:rollerski': [0.8, 1.5],
  'paragliding:flight': [0.35, 3], 'paragliding:hikefly': [0.7, 4], 'paragliding:skifly': [0.75, 5], 'paragliding:speedfly': [0.5, 2],
  'paragliding:hanggliding': [0.35, 3], 'paragliding:paramotor': [0.25, 1.5], 'paragliding:skydive': [0.4, 2],
  'hiking:hike': [0.62, 4.5], 'hiking:walk': [0.45, 1], 'hiking:mountaineering': [0.7, 8],
  'hiking:via_ferrata': [0.65, 5], 'hiking:snowshoe': [0.68, 3.5],
  'running:trail': [0.82, 1.5], 'running:road': [0.8, 1], 'running:track': [0.88, 1],
  'bike:mtb': [0.75, 2.5], 'bike:bikepacking': [0.65, 5], 'bike:road': [0.72, 2.5], 'bike:gravel': [0.72, 2.5], 'bike:ebike': [0.5, 2],
  'bike:emtb': [0.6, 2.5], 'bike:downhill': [0.55, 3], 'bike:cyclocross': [0.85, 1], 'bike:commute': [0.55, 0.5],
  'bike:handcycle': [0.7, 1.5],
  'climbing:sport': [0.6, 3], 'climbing:alpine': [0.7, 7], 'climbing:boulder': [0.62, 2], 'climbing:ice': [0.7, 4],
  'climbing:trad': [0.65, 4], 'climbing:indoor': [0.6, 2],
  'water:swim': [0.72, 0.75], 'water:pool': [0.72, 1], 'water:sup': [0.55, 1.5], 'water:kayak': [0.62, 2],
  'water:canoe': [0.55, 2.5], 'water:whitewater': [0.65, 2], 'water:packraft': [0.62, 4], 'water:rowing': [0.78, 1], 'water:sail': [0.4, 3],
  'water:windsurf': [0.65, 2], 'water:kitesurf': [0.65, 2], 'water:wingfoil': [0.65, 1.5], 'surfing:surf': [0.6, 1.5], 'surfing:bodyboard': [0.55, 1.5], 'surfing:foil': [0.6, 1.5], 'surfing:river': [0.6, 1], 'surfing:wavepool': [0.6, 1],
  'water:wakeboard': [0.6, 1], 'diving:scuba': [0.4, 1], 'diving:freedive': [0.45, 1.5], 'diving:snorkel': [0.35, 1],
  'fitness:workout': [0.65, 1], 'fitness:strength': [0.62, 1], 'fitness:hiit': [0.9, 0.75], 'fitness:cardio': [0.72, 0.75],
  'fitness:indoor_bike': [0.75, 1], 'fitness:treadmill': [0.8, 0.75], 'fitness:indoor_row': [0.78, 0.5],
  'fitness:yoga': [0.4, 1], 'fitness:dance': [0.6, 1],
  'other:other': [0.55, 2], 'other:skate': [0.6, 1.5], 'other:ice_skate': [0.55, 1.5], 'other:sled': [0.5, 2],
  'other:horse': [0.5, 1.5], 'other:golf': [0.45, 4], 'other:racket': [0.78, 1.5], 'other:team': [0.8, 1.5],
  'other:motor': [0.2, 2], 'other:hunt_fish': [0.35, 4], 'other:wheelchair': [0.65, 1], 'other:multisport': [0.8, 2.5],
};
const ASSISTED = new Set(SPORTS.flatMap((s) => s.types.filter((t) => t.assisted).map((t) => `${s.key}:${t.key}`)));

// Garmin's default zones: % of max heart rate
const ZONES = [0.5, 0.6, 0.7, 0.8, 0.9];
const zoneOf = (pct) => { let z = 0; for (const b of ZONES) if (pct >= b) z++; return z; }; // 0 = below zone 1
// load focus as Garmin shows it: low aerobic / high aerobic / anaerobic
const focusOfPct = (pct) => (pct < 0.7 ? 'low' : pct < 0.88 ? 'high' : 'anaerobic');
const focusOfIf = (f) => (f < 0.72 ? 'low' : f < 0.88 ? 'high' : 'anaerobic');

const round1 = (v) => Math.round(v * 10) / 10;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const dayNo = (ymd) => Math.floor(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10)) / DAY);
const ymdOf = (n) => new Date(n * DAY).toISOString().slice(0, 10);
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** The date a day counts on, or null: exact days, and months at their 15th. */
function dayDate(d) {
  if (!d.date) return null;
  if (d.date_precision === 'day') return d.date;
  if (d.date_precision === 'month') return `${d.date}-15`;
  return null;
}

/**
 * Max/rest heart rate and threshold, from the profile, else from the data,
 * else from age; each with where it came from.
 */
function resolveProfile(profile, observedMaxHr, today) {
  const p = profile || {};
  const age = p.birth_year ? new Date(today).getUTCFullYear() - p.birth_year : null;
  let hrMax = p.hr_max; let maxSrc = 'profile';
  if (!hrMax && observedMaxHr) { hrMax = observedMaxHr; maxSrc = 'tracks'; }
  if (!hrMax && age) { hrMax = Math.round(208 - 0.7 * age); maxSrc = 'age'; } // Tanaka
  if (!hrMax) { hrMax = 190; maxSrc = 'default'; }
  const hrRest = p.hr_rest || 60;
  const lthr = p.lthr || Math.round(hrRest + 0.85 * (hrMax - hrRest));
  const sex = p.sex === 'm' || p.sex === 'f' ? p.sex : null;
  // Banister weighting: men 0.64·e^1.92x, women 0.86·e^1.67x
  const [ka, kb] = sex === 'f' ? [0.86, 1.67] : sex === 'm' ? [0.64, 1.92] : [0.75, 1.8];
  return { hrMax, hrRest, lthr, sex, age, ka, kb, sources: { hrMax: maxSrc, hrRest: p.hr_rest ? 'profile' : 'default', lthr: p.lthr ? 'profile' : 'derived' } };
}

/** TRIMP, time in zones and load focus from a track's points. */
function hrStream(points, P) {
  let trimp = 0; let hrSec = 0;
  const zoneSec = [0, 0, 0, 0, 0, 0];
  const focus = { low: 0, high: 0, anaerobic: 0 };
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]; const b = points[i];
    const dt = b[3] - a[3];
    if (!(dt > 0) || dt > 120 || !a[4] || !b[4]) continue;
    const hr = (a[4] + b[4]) / 2;
    const x = clamp((hr - P.hrRest) / (P.hrMax - P.hrRest), 0, 1);
    const inc = (dt / 60) * x * P.ka * Math.exp(P.kb * x);
    trimp += inc;
    hrSec += dt;
    const pct = hr / P.hrMax;
    zoneSec[zoneOf(pct)] += dt;
    focus[focusOfPct(pct)] += inc;
  }
  return { trimp, hrSec, zoneSec, focus };
}

/** Training load of one activity, with its source ('hr' | 'duration' | 'typical'). */
function activityLoad(a, streams, P) {
  const key = `${a.sport}:${a.type}`;
  const [baseIf, typical] = TYPE_DEFAULTS[key] || [0.55, 2];
  const tracks = a.tracks || [];
  const trackDur = tracks.reduce((s, t) => s + (t.duration_s || 0), 0);
  // heart rate: when the tracks carry it for at least half of their time
  const hr = tracks.map((t) => streams.get(t.id)).filter(Boolean);
  if (hr.length) {
    const sum = { trimp: 0, hrSec: 0, zoneSec: [0, 0, 0, 0, 0, 0], focus: { low: 0, high: 0, anaerobic: 0 } };
    for (const h of hr) {
      sum.trimp += h.trimp; sum.hrSec += h.hrSec;
      h.zoneSec.forEach((v, i) => { sum.zoneSec[i] += v; });
      for (const k of Object.keys(sum.focus)) sum.focus[k] += h.focus[k];
    }
    if (sum.hrSec >= 0.5 * (trackDur || sum.hrSec) && sum.hrSec >= 300) {
      const x = (P.lthr - P.hrRest) / (P.hrMax - P.hrRest);
      const oneHour = 60 * x * P.ka * Math.exp(P.kb * x);
      const load = (sum.trimp / oneHour) * 100;
      const f = sum.trimp || 1;
      return {
        load, source: 'hr', hours: (a.duration_s || trackDur || sum.hrSec) / 3600, zoneSec: sum.zoneSec,
        focus: { low: (load * sum.focus.low) / f, high: (load * sum.focus.high) / f, anaerobic: (load * sum.focus.anaerobic) / f },
        intensity: Math.sqrt(load / 100 / Math.max(0.1, sum.hrSec / 3600)),
      };
    }
  }
  const assisted = ASSISTED.has(key) || a.sport === 'paragliding';
  const vertical = assisted ? 0 : (a.vertical_m || 0);
  let hours = (a.duration_s || trackDur) / 3600;
  let source = 'duration';
  if (!hours && vertical) { hours = vertical / 450 + (a.distance_m || 0) / 5000; source = 'typical'; }
  if (!hours) { hours = typical; source = 'typical'; }
  const climbRate = vertical && hours ? vertical / hours : 0;
  const intensity = clamp(baseIf + Math.min(0.12, (climbRate / 1000) * 0.12), 0.1, 1.1);
  const load = hours * intensity * intensity * 100;
  const focus = { low: 0, high: 0, anaerobic: 0 };
  focus[focusOfIf(intensity)] = load;
  return { load, source, hours, zoneSec: null, focus, intensity };
}

/**
 * VO2max estimate from one track: 2-minute windows on the move with heart
 * rate between 50 and 95 % of the reserve; median of the windows.
 */
function vo2FromPoints(points, P, { walking = false } = {}) {
  const ests = [];
  let i = 0;
  while (i < points.length - 1) {
    const a = points[i];
    if (a[3] < 300 || !a[4]) { i++; continue; } // heart rate lags in the first minutes
    let j = i; let hrSum = 0; let hrDt = 0; let broken = false;
    while (j < points.length - 1 && points[j + 1][3] - a[3] < 120) {
      const dt = points[j + 1][3] - points[j][3];
      if (dt > 30 || !points[j + 1][4]) { broken = true; break; }
      hrSum += ((points[j][4] + points[j + 1][4]) / 2) * dt; hrDt += dt;
      j++;
    }
    if (broken || j === i) { i = j + 1; continue; }
    const b = points[j];
    const dt = b[3] - a[3]; const dist = b[5] - a[5];
    i = j;
    if (dt < 90 || !(dist > 0)) continue;
    const v = (dist / dt) * 60; // m/min
    const grade = (b[2] - a[2]) / dist;
    if (!Number.isFinite(grade) || grade < -0.02 || grade > 0.25) continue;
    const running = v >= 134;
    if (!running && !walking) continue;
    if (v < 40) continue;
    const vo2 = running ? 0.2 * v + 0.9 * v * Math.max(0, grade) + 3.5 : 0.1 * v + 1.8 * v * Math.max(0, grade) + 3.5;
    const hrr = (hrSum / hrDt - P.hrRest) / (P.hrMax - P.hrRest);
    if (hrr < 0.5 || hrr > 0.95) continue;
    ests.push(3.5 + (vo2 - 3.5) / hrr);
  }
  if (ests.length < 4) return null;
  const m = median(ests);
  return m >= 15 && m <= 90 ? m : null;
}

/** Daniels: race time (s) at a distance (m) for a VO2max (VDOT). */
function raceTime(vdot, metres) {
  const vo2 = (v) => -4.6 + 0.182258 * v + 0.000104 * v * v;
  const pct = (t) => 0.8 + 0.1894393 * Math.exp(-0.012778 * t) + 0.2989558 * Math.exp(-0.1932605 * t);
  let lo = metres / 600; let hi = metres / 40; // minutes
  for (let k = 0; k < 60; k++) {
    const mid = (lo + hi) / 2;
    if (vo2(metres / mid) / pct(mid) > vdot) lo = mid; else hi = mid;
  }
  return Math.round(((lo + hi) / 2) * 60);
}

/** Rough average VO2max at an age (population means fall ~0.4/yr). */
const normVo2 = (age, sex) => (sex === 'f' ? 45 - 0.35 * (age - 25) : sex === 'm' ? 54 - 0.4 * (age - 25) : 49.5 - 0.375 * (age - 25));
function fitnessAge(vo2, sex) {
  const [a, b] = sex === 'f' ? [45, 0.35] : sex === 'm' ? [54, 0.4] : [49.5, 0.375];
  return Math.round(clamp(25 + (a - vo2) / b, 20, 90));
}

/** Monday of the ISO week a day number lies in. */
const weekStart = (n) => n - ((new Date(n * DAY).getUTCDay() + 6) % 7);

function periodRange(goal, todayN, south = false) {
  const d = new Date(todayN * DAY);
  const y = d.getUTCFullYear(); const m = d.getUTCMonth();
  switch (goal.period) {
    case 'week': { const s = weekStart(todayN); return [s, s + 6]; }
    case 'month': return [Math.floor(Date.UTC(y, m, 1) / DAY), Math.floor(Date.UTC(y, m + 1, 0) / DAY)];
    case 'year': return [Math.floor(Date.UTC(y, 0, 1) / DAY), Math.floor(Date.UTC(y, 11, 31) / DAY)];
    case 'season': { if (south) return [Math.floor(Date.UTC(y, 0, 1) / DAY), Math.floor(Date.UTC(y, 11, 31) / DAY)]; const sy = m >= 7 ? y : y - 1; return [Math.floor(Date.UTC(sy, 7, 1) / DAY), Math.floor(Date.UTC(sy + 1, 6, 31) / DAY)]; }
    default: return [dayNo(goal.start_date), dayNo(goal.end_date)];
  }
}
function previousRange(goal, [s]) {
  if (goal.period === 'week') return [s - 7, s - 1];
  if (goal.period === 'month') { const d = new Date((s - 1) * DAY); return [Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1) / DAY), s - 1]; }
  return null;
}

/**
 * Everything the training page shows.
 * days: listDays() rows; streams: Map trackId -> points (tracks with HR);
 * profile: training_profile row or null; goals: rows; today: 'YYYY-MM-DD'.
 */
function analyse({ days, streams = new Map(), profile = null, goals = [], today, south = false }) {
  // streams: a Map trackId -> points, or { ids, load(id) } – then one track's
  // points at a time are read and dropped again (a Pi has little memory)
  const todayN = dayNo(today);
  const allTracks = days.flatMap((d) => d.activities.flatMap((a) => a.tracks || []));
  const observed = allTracks.map((t) => t.max_hr).filter((v) => v >= 120 && v <= 230);
  const P = resolveProfile(profile, observed.length ? Math.max(...observed) : null, today);
  const hrStreams = new Map();
  const vo2ByTrack = new Map(); // VO2max estimate per track of a run or hike
  const vo2Kind = new Map();
  for (const d of days) for (const a of d.activities) {
    const kind = a.sport === 'running' ? 'run' : a.sport === 'hiking' && ['hike', 'walk', 'mountaineering'].includes(a.type) ? 'hike' : null;
    if (kind) for (const t of a.tracks || []) vo2Kind.set(t.id, kind);
  }
  const lazy = !(streams instanceof Map);
  for (const id of lazy ? streams.ids : streams.keys()) {
    const pts = lazy ? streams.load(id) : streams.get(id);
    if (!pts) continue;
    hrStreams.set(id, hrStream(pts, P));
    const kind = vo2Kind.get(id);
    if (kind) { const v = vo2FromPoints(pts, P, { walking: kind === 'hike' }); if (v) vo2ByTrack.set(id, v); }
  }

  // per activity
  const acts = [];
  let undated = 0;
  for (const d of days) {
    const date = dayDate(d);
    for (const a of d.activities) {
      const L = activityLoad(a, hrStreams, P);
      const dist = a.distance_m || (a.tracks || []).reduce((s, t) => s + (t.distance_m || 0), 0);
      const assisted = ASSISTED.has(`${a.sport}:${a.type}`) || a.sport === 'paragliding';
      const vert = assisted ? 0 : (a.vertical_m || 0);
      const known = (a.duration_s || (a.tracks || []).reduce((s, t) => s + (t.duration_s || 0), 0)) / 3600;
      const rec = { id: a.id, dayId: d.id, date, exact: d.date_precision === 'day', sport: a.sport, type: a.type, count: d.day_count || 1, ...L, knownHours: known, km: dist / 1000, vertical: vert, airtime: (Number(a.details?.airtime_min) || 0) / 60 };
      acts.push(rec);
      if (!date || !rec.exact) undated++;
    }
  }

  // daily load (exact dates only; multi-day entries spread over their days)
  const daily = new Map();
  const addLoad = (n, v) => daily.set(n, (daily.get(n) || 0) + v);
  for (const r of acts) {
    if (!r.exact) continue;
    const n0 = dayNo(r.date);
    if (n0 > todayN) continue;
    const per = r.source === 'typical' ? r.load : r.load / r.count;
    for (let k = 0; k < r.count; k++) addLoad(n0 + k, per);
  }
  const first = daily.size ? Math.min(...daily.keys()) : null;
  const series = [];
  let ctl = 0; let atl = 0;
  if (first !== null) {
    const kc = 1 - Math.exp(-1 / CTL_DAYS); const ka = 1 - Math.exp(-1 / ATL_DAYS);
    for (let n = first; n <= todayN; n++) {
      const load = daily.get(n) || 0;
      const tsb = ctl - atl;
      ctl += (load - ctl) * kc;
      atl += (load - atl) * ka;
      series.push({ date: ymdOf(n), load: Math.round(load), ctl: round1(ctl), atl: round1(atl), tsb: round1(tsb) });
    }
  }
  const at = (back) => series[series.length - 1 - back];
  const cur = at(0) || { ctl: 0, atl: 0, tsb: 0 };
  const sumLoad = (from, to) => { let s = 0; for (let n = from; n <= to; n++) s += daily.get(n) || 0; return s; };
  const load7 = sumLoad(todayN - 6, todayN);
  const load28 = sumLoad(todayN - 27, todayN);
  const lastN = [...daily.keys()].filter((n) => n <= todayN && daily.get(n) > 0).sort((x, y) => y - x)[0];
  const daysSince = lastN === undefined ? null : todayN - lastN;
  const ramp = at(7) ? round1(cur.ctl - at(7).ctl) : 0;
  const acwr = cur.ctl >= 5 ? Math.round((cur.atl / cur.ctl) * 100) / 100 : null;

  let status;
  if (!series.length || (cur.ctl < 3 && load28 === 0)) status = 'none';
  else if (daysSince !== null && daysSince >= 10 && ramp < 0) status = 'detraining';
  else if (acwr !== null && acwr > 1.5) status = 'overreaching';
  else if (ramp < -2.5) status = 'detraining';
  else if (ramp < -0.5 && cur.tsb > 5) status = cur.ctl >= 30 && cur.tsb <= 25 ? 'peaking' : 'recovery';
  else if (ramp > 1) status = 'productive';
  else status = 'maintaining';
  const form = cur.tsb > 25 ? 'transition' : cur.tsb > 5 ? 'fresh' : cur.tsb > -10 ? 'neutral' : cur.tsb > -30 ? 'optimal' : 'overload';

  // recovery: hours until form is back above -10 without training
  let recoveryH = 0;
  if (series.length) {
    for (let h = 0; h <= 96; h++) {
      const c = cur.ctl * Math.exp(-h / (CTL_DAYS * 24)); const a = cur.atl * Math.exp(-h / (ATL_DAYS * 24));
      recoveryH = h;
      if (c - a >= -10) break;
    }
    if (daysSince === 0) recoveryH = Math.max(recoveryH, Math.min(72, Math.round((daily.get(todayN) || 0) * 0.25)));
  }

  // monotony & strain (Foster) over the last 7 days
  const last7 = Array.from({ length: 7 }, (_, k) => daily.get(todayN - k) || 0);
  const mean7 = load7 / 7;
  const sd7 = Math.sqrt(last7.reduce((s, v) => s + (v - mean7) ** 2, 0) / 7);
  const monotony = sd7 > 0 ? Math.round((mean7 / sd7) * 100) / 100 : null;

  // weeks (last 52), by sport
  const weeks = [];
  const ws0 = weekStart(todayN);
  for (let k = 51; k >= 0; k--) weeks.push({ start: ymdOf(ws0 - 7 * k), n: ws0 - 7 * k, load: 0, hours: 0, km: 0, vertical: 0, activities: 0, days: new Set(), bySport: {} });
  const weekOf = (n) => weeks[51 - Math.floor((ws0 - weekStart(n)) / 7)];
  for (const r of acts) {
    if (!r.exact) continue;
    const n = dayNo(r.date);
    if (n > todayN || n < ws0 - 7 * 51) continue;
    const w = weekOf(n);
    w.load += r.load; w.hours += r.hours; w.km += r.km; w.vertical += r.vertical; w.activities++;
    w.days.add(n);
    w.bySport[r.sport] = (w.bySport[r.sport] || 0) + r.load;
  }
  const weekRows = weeks.map((w) => ({ start: w.start, load: Math.round(w.load), hours: round1(w.hours), km: round1(w.km), vertical: Math.round(w.vertical), activities: w.activities, days: w.days.size, bySport: Object.fromEntries(Object.entries(w.bySport).map(([k, v]) => [k, Math.round(v)])) }));
  let activeWeeks = 0;
  for (let k = weekRows.length - 1; k >= 0; k--) { if (weekRows[k].activities) activeWeeks++; else if (k < weekRows.length - 1) break; }

  // last 28 days vs the 28 before
  const block = (from, to) => {
    const rs = acts.filter((r) => r.exact && dayNo(r.date) >= from && dayNo(r.date) <= to);
    return {
      load: Math.round(rs.reduce((s, r) => s + r.load, 0)), hours: round1(rs.reduce((s, r) => s + r.hours, 0)),
      km: round1(rs.reduce((s, r) => s + r.km, 0)), vertical: Math.round(rs.reduce((s, r) => s + r.vertical, 0)),
      activities: rs.length, days: new Set(rs.map((r) => r.date)).size,
    };
  };
  const recent = acts.filter((r) => r.exact && dayNo(r.date) > todayN - 28 && dayNo(r.date) <= todayN);
  const focus = { low: 0, high: 0, anaerobic: 0 };
  const zones = [0, 0, 0, 0, 0, 0];
  for (const r of recent) {
    for (const k of Object.keys(focus)) focus[k] += r.focus[k];
    if (r.zoneSec) r.zoneSec.forEach((v, i) => { zones[i] += v; });
  }
  const sportMix = {};
  for (const r of recent) sportMix[r.sport] = (sportMix[r.sport] || 0) + r.load;

  // VO2max: runs first, hikes as a fallback
  const vo2Acts = [];
  for (const d of days) {
    if (d.date_precision !== 'day') continue;
    for (const a of d.activities) {
      const run = a.sport === 'running';
      const hike = a.sport === 'hiking' && ['hike', 'walk', 'mountaineering'].includes(a.type);
      if (!run && !hike) continue;
      const ests = (a.tracks || []).map((t) => vo2ByTrack.get(t.id)).filter(Boolean);
      if (ests.length) vo2Acts.push({ date: d.date, value: median(ests), source: run ? 'run' : 'hike', activityId: a.id });
    }
  }
  const pick = (src, back) => vo2Acts.filter((v) => v.source === src && dayNo(v.date) > todayN - back && dayNo(v.date) <= todayN).map((v) => v.value);
  let vo2 = null; let vo2Source = null;
  for (const [src, back] of [['run', 42], ['run', 120], ['hike', 42], ['hike', 120]]) {
    const vs = pick(src, back);
    if (vs.length) { vo2 = round1(median(vs)); vo2Source = src; break; }
  }
  const vo2Trend = [];
  const byMonth = new Map();
  for (const v of vo2Acts) {
    if (vo2Source && v.source !== vo2Source) continue;
    const k = v.date.slice(0, 7);
    if (!byMonth.has(k)) byMonth.set(k, []);
    byMonth.get(k).push(v.value);
  }
  for (const [month, vs] of [...byMonth].sort()) vo2Trend.push({ month, value: round1(median(vs)), n: vs.length });
  const races = vo2 && vo2Source === 'run'
    ? [['5 km', 5000], ['10 km', 10000], ['Halbmarathon', 21097.5], ['Marathon', 42195]].map(([label, m]) => ({ label, metres: m, seconds: raceTime(vo2, m) }))
    : [];
  const fitAge = vo2 && P.age ? fitnessAge(vo2, P.sex) : null;

  // goals
  const goalRows = goals.map((g) => {
    const [s, e] = periodRange(g, todayN, south);
    const value = (from, to) => {
      const rs = acts.filter((r) => r.date && dayNo(r.date) >= from && dayNo(r.date) <= to
        && (!g.sport || r.sport === g.sport) && (!g.type || r.type === g.type));
      switch (g.metric) {
        case 'days': { const seen = new Map(); for (const r of rs) seen.set(r.dayId, r.count); return [...seen.values()].reduce((x, y) => x + y, 0); }
        case 'activities': return rs.length;
        case 'hours': return round1(rs.reduce((x, r) => x + r.knownHours, 0));
        case 'km': return round1(rs.reduce((x, r) => x + r.km, 0));
        case 'vertical': return Math.round(rs.reduce((x, r) => x + r.vertical, 0));
        case 'load': return Math.round(rs.reduce((x, r) => x + r.load, 0));
        case 'airtime': return round1(rs.reduce((x, r) => x + r.airtime, 0));
        default: return 0;
      }
    };
    const v = value(s, Math.min(e, todayN));
    const len = e - s + 1;
    const elapsed = clamp((todayN - s + 1) / len, 0, 1);
    const remainingDays = Math.max(0, e - todayN);
    const history = [];
    let r = [s, e];
    for (let k = 0; k < 8; k++) {
      r = previousRange(g, r);
      if (!r) break;
      const hv = value(r[0], r[1]);
      history.unshift({ start: ymdOf(r[0]), value: hv, hit: hv >= g.target });
    }
    let streak = 0;
    for (let k = history.length - 1; k >= 0 && history[k].hit; k--) streak++;
    return {
      ...g, start: ymdOf(s), end: ymdOf(e), value: v, elapsed: Math.round(elapsed * 1000) / 1000,
      expected: round1(g.target * elapsed), projected: elapsed >= 0.05 && todayN >= s ? round1(v / elapsed) : null,
      perWeekNeeded: v < g.target && remainingDays > 0 ? round1((g.target - v) / Math.max(1, remainingDays / 7)) : 0,
      done: v >= g.target, onTrack: v >= g.target * elapsed, upcoming: todayN < s, over: todayN > e, history, streak,
    };
  });

  // a suggestion for the next days: raise fitness by 2-5 per week
  const weekLow = Math.round(7 * (cur.ctl + 6 * 2));
  const weekHigh = Math.round(7 * (cur.ctl + 6 * 5));

  return {
    today,
    profile: { hrMax: P.hrMax, hrRest: P.hrRest, lthr: P.lthr, sex: P.sex, age: P.age, sources: P.sources, zones: ZONES.map((z) => Math.round(z * P.hrMax)) },
    current: {
      fitness: cur.ctl, fatigue: cur.atl, form: cur.tsb, ramp, acwr, status, formZone: form, recoveryH,
      load7: Math.round(load7), load28: Math.round(load28), daysSince, monotony, strain: monotony ? Math.round(load7 * monotony) : null,
      suggestion: { weekLow, weekHigh },
    },
    series,
    weeks: weekRows,
    activeWeeks,
    last28: block(todayN - 27, todayN),
    prev28: block(todayN - 55, todayN - 28),
    focus: Object.fromEntries(Object.entries(focus).map(([k, v]) => [k, Math.round(v)])),
    zones: zones.map((s) => Math.round(s)),
    sportMix: Object.fromEntries(Object.entries(sportMix).map(([k, v]) => [k, Math.round(v)])),
    vo2max: { value: vo2, source: vo2Source, trend: vo2Trend.slice(-24), races, fitnessAge: fitAge, norm: P.age ? round1(normVo2(P.age, P.sex)) : null },
    activities: Object.fromEntries(acts.map((r) => [r.id, { load: Math.round(r.load), source: r.source, intensity: Math.round(r.intensity * 100) / 100, focus: Object.entries(r.focus).sort((x, y) => y[1] - x[1])[0][0], zoneSec: r.zoneSec }])),
    goals: goalRows,
    coverage: { activities: acts.length, withHr: acts.filter((r) => r.source === 'hr').length, typical: acts.filter((r) => r.source === 'typical').length, undated },
  };
}

module.exports = { analyse, activityLoad, resolveProfile, hrStream, vo2FromPoints, raceTime, fitnessAge, TYPE_DEFAULTS, periodRange, dayNo };
