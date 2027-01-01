#!/usr/bin/env node
// Made-up demo data for the wiki screenshots and for trying the app out.
// The repo is public: everything here is invented – people, days, tracks,
// heart rates, prices. Only the mountains, ski areas and lifts are real
// places (OpenStreetMap), so the place and summit suggestions find them.
//
//   node tools/demo-data.js seed <url> [--out <dir>] [--today YYYY-MM-DD] [--immich-port <port>]
//       Fills a FRESH instance (no account yet) through its API: accounts
//       anna (admin, password demo-anna-1), lena (user, demo-lena-1) and
//       leo (kid, demo-leo-1); crew, about three years of activities with
//       GPS tracks, gear, season passes, milestones, training profile and
//       goals. Dates count back from --today (default: today), so the
//       current season is always the one in progress. Writes to --out
//       (default ./demo-out): tokens.json, info.json (ids the screenshot
//       script needs), skiline-demo.json (a Skiline export to try the
//       import with) and immich-assets.json.
//   node tools/demo-data.js immich <dir> [--port 2283]
//       A stand-in Immich server with the made-up photos of immich-assets.json
//       (drawn thumbnails, no real pictures). The seed points anna's Immich
//       settings at it.
//
// No dependencies: Node 22+ (fetch, zlib).
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const zlib = require('zlib');

const args = process.argv.slice(2);
const opt = (name, def) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : def; };

// ---------------------------------------------------------------- helpers
let seed = 20261220;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const between = (a, b) => a + rnd() * (b - a);
const int = (a, b) => Math.round(between(a, b));
const DAY = 86400000;
const ymd = (ms) => new Date(ms).toISOString().slice(0, 10);
const at = (date, hh, mm = 0) => Date.parse(`${date}T${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}:00Z`) - 3600000; // CET → UTC
const hm = (ms) => new Date(ms + 3600000).toISOString().slice(11, 16); // UTC → CET "HH:MM"

// Real places (OpenStreetMap): [name, height, lat, lon]
const PEAK = {
  Glungezer: [2677, 47.2076, 11.5284], Pirchkogel: [2828, 47.232, 10.999], 'Roßkogel': [2647, 47.223, 11.1526],
  Hoadl: [2340, 47.183, 11.2815], Zischgeles: [3004, 47.1315, 11.095], Sulzkogel: [3016, 47.1824, 11.0114],
  Kesselspitze: [2727, 47.1007, 11.3647], Lampsenspitze: [2875, 47.1561, 11.0957], 'Lizumer Reckner': [2886, 47.144, 11.6306],
  Serles: [2717, 47.124, 11.3813], Hafelekarspitze: [2334, 47.3128, 11.3863], Patscherkofel: [2246, 47.2088, 11.4606],
  Elferspitze: [2505, 47.0825, 11.3128], 'Birgitzköpfl': [1980, 47.1989, 11.3147], 'Schlicker Seespitze': [2808, 47.1453, 11.273],
  Sonnenspitze: [2639, 47.2102, 11.5238], 'Hoher Burgstall': [2611, 47.1334, 11.281], Seblasspitze: [2502, 47.0998, 11.2382],
};
// ski areas: FTT short names as the app saves them, plus one outside the FTT
const RESORT = {
  Lizum: [47.193, 11.298], 'Kühtai': [47.213, 11.019], Schlick: [47.153, 11.302], Stubai: [46.997, 11.115],
  Glungezer: [47.242, 11.53], 'Sölden': [46.965, 11.007],
};
const INNSBRUCK = [47.2654, 11.3928];
const TOURS = [ // summits, start (valley) offset in degrees, aspect up/down
  [['Glungezer', 'Sonnenspitze'], [0.03, -0.01], 'N', 'NW'], [['Pirchkogel'], [0.03, 0.02], 'NE', 'N'],
  [['Roßkogel'], [0.025, 0.03], 'E', 'NE'], [['Hoadl'], [0.02, 0.02], 'N', 'N'], [['Zischgeles'], [0.03, 0.03], 'NW', 'N'],
  [['Sulzkogel'], [0.03, 0.01], 'S', 'SE'], [['Lampsenspitze'], [-0.03, 0.02], 'NE', 'E'], [['Lizumer Reckner'], [0.04, -0.03], 'N', 'NW'],
  [['Kesselspitze'], [-0.025, -0.02], 'NE', 'N'], [['Seblasspitze'], [0.02, 0.03], 'W', 'NW'],
];
const HIKES = [['Serles', [0.03, 0.02]], ['Hafelekarspitze', [-0.04, 0]], ['Patscherkofel', [0.03, -0.03]], ['Elferspitze', [0.02, 0.03]],
  ['Birgitzköpfl', [0.03, 0.02]], ['Schlicker Seespitze', [0.03, 0.02]], ['Hoher Burgstall', [0.025, 0.03]]];
const WEATHER = ['Bluebird', 'Sunny', 'Sunny', 'Cloudy', 'Snowing', 'Foehn wind'];
const SNOW = ['Powder', 'Firn', 'Groomed', 'Groomed', 'Crust', 'Slush', 'Wind-packed'];

/** GPX of a made-up recording along waypoints [lat, lon, ele], one point every `step` s. */
function gpx({ name, type, start, waypoints, durations, hr = [120, 150], step = 10, zig = 0 }) {
  const pts = [];
  let t = start;
  for (let s = 0; s < waypoints.length - 1; s++) {
    const [a, b] = [waypoints[s], waypoints[s + 1]];
    const n = Math.max(2, Math.round(durations[s] / step));
    const climbing = b[2] > a[2] + 20;
    // zigzag across the segment (a switchback climb), not along it
    const dLat = b[0] - a[0]; const dLon = (b[1] - a[1]) * 0.68; const dl = Math.hypot(dLat, dLon) || 1;
    const across = [-dLon / dl, dLat / dl];
    for (let i = 0; i < n; i++) {
      const f = i / n;
      const wig = zig ? Math.sin(f * Math.PI * 2 * zig) * 0.0018 * Math.sin(f * Math.PI) : 0;
      const lat = a[0] + (b[0] - a[0]) * f + wig * across[0] + (rnd() - 0.5) * 0.00008;
      const lon = a[1] + (b[1] - a[1]) * f + (wig * across[1]) / 0.68 + (rnd() - 0.5) * 0.00008;
      const ele = a[2] + (b[2] - a[2]) * f + (rnd() - 0.5) * 2;
      const beat = hr && Math.round((climbing ? hr[1] : hr[0]) + (rnd() - 0.5) * 8 + Math.sin(i / 17) * 4);
      pts.push(`<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}"><ele>${ele.toFixed(1)}</ele><time>${new Date(t).toISOString()}</time>`
        + (hr ? `<extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${beat}</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions>` : '') + '</trkpt>');
      t += step * 1000;
    }
  }
  return {
    end: t,
    xml: `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Outdoor Days Diary demo data" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">`
      + `<trk><name>${name}</name>${type ? `<type>${type}</type>` : ''}<trkseg>${pts.join('')}</trkseg></trk></gpx>\n`,
  };
}
const off = (p, d, ele) => [p[0] + d[0], p[1] + d[1], ele];

/** A PNG (RGB) of w×h from f(x, y) → [r, g, b]. */
function png(w, h, f) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) { const c = f(x, y); raw.set(c, y * (w * 3 + 1) + 1 + x * 3); }
  }
  const crcT = [];
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = (b) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
/** A drawn mountain picture, different per number. */
function mountainPng(n, w = 320, h = 240) {
  const hue = [[70, 130, 200], [230, 140, 80], [120, 90, 170], [60, 160, 150], [200, 90, 110], [90, 140, 90]][n % 6];
  const peakX = 0.3 + ((n * 37) % 40) / 100;
  const sun = [0.15 + ((n * 53) % 70) / 100, 0.22];
  return png(w, h, (x, y) => {
    const fx = x / w; const fy = y / h;
    const ridge = 0.35 + Math.abs(fx - peakX) * 0.9 + Math.sin(fx * 17 + n) * 0.03;
    const ridge2 = 0.62 + Math.abs(fx - (1 - peakX)) * 0.5 + Math.sin(fx * 9 + n) * 0.02;
    if (Math.hypot(fx - sun[0], (fy - sun[1]) * 0.75) < 0.06) return [255, 214, 90];
    if (fy > ridge2) return [Math.round(hue[0] * 0.35), Math.round(hue[1] * 0.4), Math.round(hue[2] * 0.45)];
    if (fy > ridge) return fy < ridge + 0.05 ? [245, 248, 252] : [Math.round(hue[0] * 0.6), Math.round(hue[1] * 0.65), Math.round(hue[2] * 0.7)];
    const g = Math.min(1, fy / 0.6);
    return [Math.round(hue[0] + (235 - hue[0]) * g), Math.round(hue[1] + (240 - hue[1]) * g), Math.round(hue[2] + (248 - hue[2]) * g)];
  });
}

// ---------------------------------------------------------------- seed
async function seedAll(base, outDir, todayStr, immichPort) {
  const today = Date.parse(`${todayStr}T00:00:00Z`);
  const Y = new Date(today).getUTCFullYear();
  const M = new Date(today).getUTCMonth() + 1;
  const s0 = M >= 8 ? Y : Y - 1; // start year of the season in progress
  const seasonOf = (y) => `${y}/${String((y + 1) % 100).padStart(2, '0')}`;
  const past = (date) => Date.parse(`${date}T00:00:00Z`) < today;

  let token = null;
  const call = async (method, p, body, tok = token, raw = null) => {
    const headers = { Authorization: tok ? `Bearer ${tok}` : undefined };
    if (!raw) headers['Content-Type'] = 'application/json';
    Object.keys(headers).forEach((k) => headers[k] === undefined && delete headers[k]);
    const r = await fetch(base + p, { method, headers, body: raw || (body ? JSON.stringify(body) : undefined) });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error(`${method} ${p}: ${r.status} ${JSON.stringify(j)}`);
    return j;
  };
  const status = await call('GET', '/api/auth/status', null, null);
  if (!status.needsBootstrap) throw new Error('This instance already has accounts – the demo data goes into a fresh one only.');
  token = (await call('POST', '/api/auth/bootstrap', { username: 'anna', password: 'demo-anna-1' }, null)).token;
  await call('POST', '/api/users', { username: 'lena', password: 'demo-lena-1', role: 'user' });
  await call('POST', '/api/users', { username: 'leo', password: 'demo-leo-1', role: 'kid' });
  const login = async (u, pw) => (await call('POST', '/api/auth/login', { username: u, password: pw }, null)).token;
  const lenaTok = await login('lena', 'demo-lena-1');
  const leoTok = await login('leo', 'demo-leo-1');
  const info = { today: todayStr, season: seasonOf(s0), prevSeason: seasonOf(s0 - 1) };

  // crew: Lena and Leo get their own accounts, Max stays a name
  for (const n of ['Lena', 'Leo', 'Max']) await call('POST', '/api/crew', { name: n });
  const crew = await call('GET', '/api/crew');
  const crewId = (n) => crew.find((c) => c.name === n).id;
  await call('PUT', `/api/crew/${crewId('Lena')}/link`, { username: 'lena' });
  await call('PUT', `/api/crew/${crewId('Leo')}/link`, { username: 'leo' });
  for (const tok of [lenaTok, leoTok]) {
    const fam = await call('GET', '/api/crew/family', null, tok);
    for (const l of fam.incoming || []) await call('POST', `/api/crew/links/${l.id}`, { accept: true }, tok);
  }
  info.crew = { Lena: crewId('Lena'), Leo: crewId('Leo'), Max: crewId('Max') };

  // gear first: new activities get their default gear
  const first = `${s0 - 2}-09-01`;
  const gear = [
    { name: 'Touring skis 96', kind: 'ski', bought: first, defaults: ['ski:tour'], price: 780 },
    { name: 'Skins 96', kind: 'skins', bought: first, defaults: ['ski:tour'], life_value: 120, life_unit: 'days', price: 190 },
    { name: 'Resort skis 80', kind: 'ski', bought: first, defaults: ['ski:resort'], service_value: 10, service_unit: 'days', serviced_at: `${s0 - 1}-11-20`, price: 650 },
    { name: 'Ski boots', kind: 'skiboots', bought: first, defaults: ['ski:tour', 'ski:resort'], life_value: 300, life_unit: 'days', price: 520 },
    { name: 'Skating skis', kind: 'ski', bought: first, defaults: ['ski:skate'], price: 340 },
    { name: 'Road shoes (old pair)', kind: 'shoes', bought: `${Y - 3}-03-01`, retired: ymd(today - 300 * DAY), start_km: 420, defaults: ['running:road'], life_value: 700, life_unit: 'km' },
    { name: 'Road shoes', kind: 'shoes', bought: ymd(today - 299 * DAY), defaults: ['running:road'], life_value: 700, life_unit: 'km', price: 150 },
    { name: 'Trail shoes', kind: 'shoes', bought: `${Y - 2}-04-01`, defaults: ['running:trail'], life_value: 800, life_unit: 'km', price: 160 },
    { name: 'Mountain bike', kind: 'bike', bought: `${Y - 3}-05-01`, start_km: 2300, defaults: ['bike:mtb', 'bike:downhill'], service_value: 1500, service_unit: 'km', serviced_at: `${Y - 1}-05-01`, price: 3900 },
    { name: 'Road bike', kind: 'bike', bought: `${Y - 2}-03-15`, defaults: ['bike:road'], service_value: 3000, service_unit: 'km', price: 2600 },
    { name: 'Paraglider (EN-B)', kind: 'wing', bought: `${Y - 3}-04-01`, start_hours: 60, defaults: ['paragliding'], life_value: 300, life_unit: 'h', service_value: 100, service_unit: 'h', serviced_at: `${Y - 2}-04-01`, price: 4100 },
    { name: 'Harness', kind: 'harness', bought: `${Y - 3}-04-01`, defaults: ['paragliding'], price: 1100 },
    { name: 'Reserve', kind: 'reserve', bought: `${Y - 3}-04-01`, defaults: ['paragliding'], service_value: 30, service_unit: 'days', serviced_at: `${Y - 2}-04-15` },
    { name: 'Hiking boots', kind: 'boots', bought: `${Y - 3}-05-01`, defaults: ['hiking'], life_value: 250, life_unit: 'days', price: 240 },
    { name: 'Climbing shoes', kind: 'climbingshoes', bought: `${Y - 2}-10-01`, defaults: ['climbing'], life_value: 120, life_unit: 'days', price: 130 },
  ];
  info.gear = {};
  for (const g of gear) {
    const list = await call('POST', '/api/gear', g);
    info.gear[g.name] = list.find((x) => x.name === g.name).id;
  }

  // season passes: FTT each winter, the last full one as a family pass
  for (const y of [s0 - 2, s0 - 1, s0]) {
    const fam = y === s0 - 1;
    await call('PUT', '/api/passes', {
      season: seasonOf(y), name: 'FTT', price: fam ? 1290 : 735, family: fam,
      members: fam ? [{ name: 'Lena' }, { name: 'Leo' }] : [], day_price: 72,
      valid_from: `${y}-10-01`, valid_to: `${y + 1}-09-30`,
    });
  }

  // ------------------------------------------------ activities
  // the days the screenshots show (filled at the end) – no random activity lands there
  const dd = ymd(today - 11 * DAY);
  const dupDate = ymd(Date.parse(`${s0}-04-02T00:00:00Z`) - 365 * DAY);
  const reserved = new Set([dd, dupDate]);
  const add = (date, activity, tok = token) => call('POST', '/api/days/activities', { date, activity }, tok);
  /** "HH:MM" between two hours, on the quarter hour. */
  const clock = (h1, h2) => { const m = int(h1 * 4, h2 * 4) * 15; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
  const actOf = (day) => day.activities[day.activities.length - 1];
  const attach = async (act, name, g, tok = token) => {
    const t = await call('POST', `/api/tracks?filename=${encodeURIComponent(name)}&tz=-60`, null, tok, Buffer.from(g.xml));
    await call('POST', `/api/tracks/${t.track.id}/attach`, { activityId: act.id }, tok);
  };
  const squadOf = (p) => ['Lena', 'Leo', 'Max'].filter((n) => rnd() < p[n]).join(', ') || null;
  let n = 0;

  const tour = async (date, i, opts = {}) => {
    const [summits, d, up, down] = TOURS[i % TOURS.length];
    const top = PEAK[summits[0]];
    const vert = int(950, 1350);
    const startPt = off([top[1], top[2]], d, top[0] - vert);
    const turned = opts.turned ?? rnd() < 0.15;
    const topPt = turned ? [top[1] - d[0] * 0.25, top[2] - d[1] * 0.25, top[0] - int(150, 300)] : [top[1], top[2], top[0]];
    const wps = [startPt, topPt];
    const durs = [vert * int(3, 4)];
    if (summits[1]) { const p2 = PEAK[summits[1]]; wps.push([p2[1], p2[2], p2[0]]); durs.push(1500); }
    wps.push(off(startPt, [0.002, 0.002], startPt[2]));
    durs.push(int(1800, 3000));
    const start = at(date, opts.hour ?? int(7, 9), int(0, 50));
    const g = gpx({ name: `Ski tour ${summits[0]}`, type: 'backcountry_skiing', start, waypoints: wps, durations: durs, hr: [118, 148], zig: 9 });
    const act = actOf(await add(date, {
      sport: 'ski', type: 'tour', squad: opts.squad !== undefined ? opts.squad : squadOf({ Lena: 0.5, Leo: 0.15, Max: 0.3 }),
      weather: opts.weather || pick(WEATHER), conditions: opts.conditions || pick(SNOW), rating: int(3, 5),
      details: { summit: summits.join(' · '), outcome: turned ? 'turned' : 'summit', ...(turned ? { turn_reason: pick(['Wind', 'Avalanche danger', 'Too late']) } : {}), aspect_up: up, aspect_down: down, avy: String(int(1, 3)), alarm: rnd() < 0.15 ? 'cracks' : 'none' },
    }));
    await attach(act, `tour-${date}.gpx`, g);
    n++;
    return { act, start, end: g.end };
  };
  const resort = async (date, place, squad, opts = {}) => {
    const [lat, lon] = RESORT[place];
    const ftt = place !== 'Sölden';
    n++;
    return actOf(await add(date, {
      sport: 'ski', type: 'resort', location: place, lat, lon, squad, weather: pick(WEATHER), conditions: pick(SNOW),
      vertical_m: int(4000, 8500), rating: int(3, 5), time_from: '09:00', time_to: pick(['15:30', '16:00', '12:30']),
      details: { pass: ftt ? 'FTT' : null, ticket_price: ftt ? null : '72 €', lift_rides: int(12, 26), piste_km: int(25, 48), lift_km: int(18, 30) },
      ...opts,
    }));
  };

  // winters: resort days (often family), tours, skating
  const resorts = Object.keys(RESORT);
  for (const y of [s0 - 2, s0 - 1, s0]) {
    const from = Date.parse(`${y}-12-05T00:00:00Z`);
    const to = Math.min(Date.parse(`${y + 1}-04-20T00:00:00Z`), today - DAY);
    if (to <= from) continue;
    const span = (to - from) / DAY;
    const full = y < s0;
    const used = new Set();
    const day = () => { let d; do { d = ymd(from + Math.floor(rnd() * span) * DAY); } while (used.has(d) || reserved.has(d)); used.add(d); return d; };
    for (let i = 0; i < (full ? 14 : Math.max(2, Math.round(span / 6))); i++) {
      await resort(day(), pick(resorts), squadOf({ Lena: 0.7, Leo: y === s0 - 2 ? 0.4 : 0.6, Max: 0.25 }));
    }
    for (let i = 0; i < (full ? 9 : Math.max(1, Math.round(span / 10))); i++) await tour(day(), int(0, 99));
    for (let i = 0; i < (full ? 5 : 1); i++) {
      n++;
      await add(day(), { sport: 'ski', type: 'skate', time_from: clock(9, 14), location: 'Seefeld', lat: 47.33, lon: 11.19, weather: pick(WEATHER), distance_m: int(15, 32) * 1000, duration_s: int(60, 120) * 60, squad: rnd() < 0.4 ? 'Lena' : null });
    }
    // indoor climbing through the winter
    for (let i = 0; i < (full ? 8 : 2); i++) { n++; await add(day(), { sport: 'climbing', type: 'indoor', time_from: clock(17, 19), location: 'Kletterzentrum Innsbruck', duration_s: int(80, 140) * 60, squad: rnd() < 0.5 ? 'Max' : null }); }
  }

  // summers: hikes, flights, rides, climbs, water
  for (const y of [Y - 2, Y - 1, Y]) {
    const from = Date.parse(`${y}-05-15T00:00:00Z`);
    const to = Math.min(Date.parse(`${y}-10-15T00:00:00Z`), today - DAY);
    if (to <= from) continue;
    const span = (to - from) / DAY;
    const used = new Set();
    const day = () => { let d; do { d = ymd(from + Math.floor(rnd() * span) * DAY); } while (used.has(d) || reserved.has(d)); used.add(d); return d; };
    for (let i = 0; i < 6; i++) {
      const [peak, d] = HIKES[i % HIKES.length];
      const p = PEAK[peak];
      const startPt = off([p[1], p[2]], d, p[0] - int(900, 1300));
      const date = day();
      const g = gpx({ name: `Hike ${peak}`, type: 'hiking', start: at(date, 8, int(0, 50)), waypoints: [startPt, [p[1], p[2], p[0]], off(startPt, [0.001, 0], startPt[2])], durations: [int(9000, 11000), int(6000, 8000)], hr: [108, 135], zig: 5 });
      const act = actOf(await add(date, { sport: 'hiking', type: 'hike', squad: squadOf({ Lena: 0.7, Leo: 0.5, Max: 0.2 }), weather: pick(['Sunny', 'Sunny', 'Cloudy']), rating: int(3, 5), details: { grade: pick(['T2', 'T3']), pass: rnd() < 0.3 ? 'FTT' : null } }));
      await attach(act, `hike-${date}.gpx`, g); n++;
    }
    for (let i = 0; i < 5; i++) {
      const date = day();
      const launch = [47.0791, 11.3386, 1790]; // Elfer launch
      const g = gpx({ name: 'Flight Elfer', type: 'paragliding', start: at(date, 12, int(0, 50)), waypoints: [launch, [47.07, 11.36, 2350], [47.09, 11.32, 2100], [47.1, 11.33, 990]], durations: [int(900, 1800), int(900, 2400), 600], hr: null, zig: 3 });
      const act = actOf(await add(date, { sport: 'paragliding', type: 'flight', location: 'Elfer', weather: 'Sunny', rating: int(3, 5), details: { launch: 'Elfer', landing: 'Neustift', glider: 'Paraglider (EN-B)', flights: 1 } }));
      await attach(act, `flight-${date}.gpx`, g); n++;
    }
    for (let i = 0; i < 7; i++) {
      const date = day();
      const road = i % 3 === 2;
      const c = road ? [47.27, 11.3] : [47.235, 11.35];
      const r = road ? 0.15 : 0.04;
      const wps = [0, 1, 2, 3, 4].map((k) => [c[0] + Math.sin(k * 1.4) * r * 0.5, c[1] + Math.cos(k * 1.4) * r, 600 + (road ? 0 : Math.abs(Math.sin(k)) * 700)]);
      const g = gpx({ name: road ? 'Road ride' : 'MTB ride', type: 'cycling', start: at(date, 16, int(0, 50)), waypoints: wps, durations: [1, 2, 3, 4].map(() => int(900, 1500)), hr: [125, 155], step: 8, zig: road ? 0 : 4 });
      const act = actOf(await add(date, { sport: 'bike', type: road ? 'road' : 'mtb', location: road ? 'Inntal' : pick(['Mutters', 'Götzens', 'Rinn']), squad: rnd() < 0.3 ? 'Max' : null, weather: 'Sunny', rating: int(3, 5) }));
      await attach(act, `ride-${date}.gpx`, g); n++;
    }
    for (let i = 0; i < 2; i++) { n++; await add(day(), { sport: 'bike', type: 'downhill', time_from: '10:00', time_to: '15:00', location: 'Bikepark Innsbruck', lat: 47.274, lon: 11.383, vertical_m: int(2500, 4000), squad: 'Leo', details: { bike_ticket: '38 €' } }); }
    for (let i = 0; i < 3; i++) { n++; await add(day(), { sport: 'climbing', type: 'sport', time_from: clock(9, 11), location: pick(['Martinswand', 'Emmentaler', 'Geierwally']), lat: 47.262, lon: 11.27, duration_s: int(150, 240) * 60, squad: 'Max', rating: int(3, 5), details: {} }); }
    for (let i = 0; i < 2; i++) { n++; await add(day(), { sport: 'water', type: 'sup', time_from: clock(13, 16), location: 'Achensee', lat: 47.43, lon: 11.71, distance_m: int(5, 9) * 1000, duration_s: int(60, 100) * 60, squad: 'Lena, Leo' }); }
  }

  // running all year, with heart rate – the training page needs a steady log
  for (let d = today - 540 * DAY; d < today - DAY; d += int(3, 6) * DAY) {
    const date = ymd(d);
    if (reserved.has(date)) continue;
    const trail = rnd() < 0.25 && [5, 6, 7, 8, 9, 10].includes(new Date(d).getUTCMonth() + 1);
    const r = trail ? 0.02 : 0.018 + rnd() * 0.012;
    const c = trail ? [47.29, 11.39] : INNSBRUCK;
    const wps = [0, 1, 2, 3, 4].map((k) => [c[0] + Math.sin(k * 1.57) * r * 0.6, c[1] + Math.cos(k * 1.57) * r, trail ? 600 + Math.abs(Math.sin(k * 1.57)) * 500 : 575]);
    const g = gpx({ name: trail ? 'Trail run' : 'Evening run', type: 'running', start: at(date, 18, int(0, 30)), waypoints: wps, durations: [1, 2, 3, 4].map(() => int(trail ? 1100 : 620, trail ? 1500 : 760)), hr: trail ? [152, 170] : [150, 164], step: 6 });
    const act = actOf(await add(date, { sport: 'running', type: trail ? 'trail' : 'road', location: trail ? 'Arzler Alm' : 'Innsbruck', weather: pick(['Sunny', 'Cloudy']) }));
    await attach(act, `run-${date}.gpx`, g); n++;
  }
  // strength and yoga now and then
  for (let d = today - 400 * DAY; d < today - DAY; d += int(12, 20) * DAY) { if (reserved.has(ymd(d))) continue; n++; await add(ymd(d), { sport: 'fitness', type: pick(['strength', 'yoga']), time_from: clock(6, 8), duration_s: int(45, 75) * 60 }); }
  // an autumn surf trip (two years back: the map of last year stays on Tyrol)
  for (let k = 0; k < 4; k++) { n++; await add(`${Y - 2}-10-${String(20 + k).padStart(2, '0')}`, { sport: 'surfing', type: 'surf', time_from: clock(7, 10), location: 'Ericeira', lat: 38.99, lon: -9.42, duration_s: int(90, 150) * 60, squad: 'Lena', weather: 'Sunny', rating: int(3, 5) }); }

  // ------------------------------------------------ the days the screenshots show
  // a recent day with two activities: a morning ski tour, an afternoon flight
  const t1 = await tour(dd, 8, { squad: 'Lena, Max', weather: 'Bluebird', conditions: 'Powder', turned: false, hour: 7 });
  {
    const launch = [47.0791, 11.3386, 1790]; // Elfer, across the valley from the Kesselspitze
    const g = gpx({ name: 'Flight Elfer', type: 'paragliding', start: at(dd, 13, 10), waypoints: [launch, [47.085, 11.35, 2150], [47.095, 11.33, 1900], [47.1, 11.325, 990]], durations: [900, 900, 700], hr: null, zig: 2 });
    const act = actOf(await add(dd, { sport: 'paragliding', type: 'flight', location: 'Elfer', weather: 'Bluebird', rating: 5, squad: 'Max', details: { launch: 'Elfer', landing: 'Neustift', glider: 'Paraglider (EN-B)' } }));
    await attach(act, `flight-${dd}.gpx`, g); n++;
  }
  info.twoActivityDay = t1.act.day_id;
  info.photoActivity = t1.act.id;

  // the same tour logged twice: once by hand, once from the watch (Duplicates)
  await add(dupDate, { sport: 'ski', type: 'tour', vertical_m: 1150, time_from: '07:30', time_to: '11:00', weather: 'Sunny', conditions: 'Firn', details: { summit: 'Hoher Burgstall', outcome: 'summit' } });
  {
    const p = PEAK['Hoher Burgstall'];
    const s = [47.118, 11.306, 1460];
    const g = gpx({ name: 'Ski tour', type: 'backcountry_skiing', start: at(dupDate, 7, 35), waypoints: [s, [p[1], p[2], p[0]], off(s, [0.001, 0.001], 1460)], durations: [int(9000, 10000), 2400], hr: [120, 146], zig: 8 });
    const act = actOf(await add(dupDate, { sport: 'ski', type: 'tour', details: { summit: 'Hoher Burgstall' } }));
    await attach(act, `watch-${dupDate}.gpx`, g); n++;
    info.duplicateDay = act.day_id;
  }

  // lena logs her own days too – the days both logged show "Also there"
  const anna = await call('GET', '/api/days');
  const withLena = anna.flatMap((d) => d.activities.filter((a) => a.sport === 'ski' && a.type === 'resort' && /Lena/.test(a.squad || '')).map((a) => ({ d, a })));
  for (const { d, a } of withLena.slice(-4)) {
    await add(d.date, { sport: 'ski', type: 'resort', location: a.location, lat: a.lat, lon: a.lon, squad: 'anna', weather: a.weather, rating: 5, notes: 'New boots – finally warm feet.' }, lenaTok);
  }
  info.alsoThereDay = withLena.length ? withLena[withLena.length - 1].d.id : null;
  // Lena's own hikes and runs fill her side of the family dashboard
  for (let i = 0; i < 12; i++) {
    const [sport, type] = pick([['hiking', 'hike'], ['running', 'trail'], ['running', 'road']]);
    await add(ymd(today - int(20, 400) * DAY), { sport, type, time_from: clock(8, 17), vertical_m: type === 'road' ? null : int(400, 1200), distance_m: int(8, 16) * 1000 }, lenaTok);
  }

  // milestones of Leo (records; first ski day, 10 ski days … are detected)
  const leoDays = anna.flatMap((d) => d.activities.filter((a) => a.sport === 'ski' && /Leo/.test(a.squad || '')).map((a) => ({ date: d.date, id: a.id, loc: a.location })))
    .sort((a, b) => a.date.localeCompare(b.date));
  const ms = [['first_turns', 0, 'All the way down without stopping'], ['chairlift_self', 1, null], ['first_red', 3, 'Followed Lena down the whole run'], ['gondola', 2, null], ['valley_run', 5, null], ['first_black', 9, 'A bit scary, but made it']];
  for (const [key, i, note] of ms) {
    const d = leoDays[Math.min(i, leoDays.length - 1)];
    if (d) await call('POST', '/api/milestones', { crew_id: crewId('Leo'), key, date: d.date, activity_id: d.id, note });
  }

  // training
  await call('PUT', '/api/training/profile', { birth_year: Y - 38, sex: 'f', hr_max: 188, hr_rest: 48 });
  await call('POST', '/api/training/goals', { title: 'Ski vertical this season', metric: 'vertical', period: 'season', target: 30000, sport: 'ski' });
  await call('POST', '/api/training/goals', { title: 'Running km this year', metric: 'km', period: 'year', target: 800, sport: 'running' });

  // Immich: the stand-in of `demo-data.js immich` (saved untested: it may not run yet)
  await call('PUT', '/api/immich/settings', { url: `http://127.0.0.1:${immichPort}`, api_key: 'demo-immich-key', test: false });
  const assets = [];
  for (let k = 0; k < 14; k++) {
    const ms2 = t1.start + ((t1.end - t1.start) * (k + 0.5)) / 14;
    const local = new Date(ms2 + 3600000).toISOString().slice(0, 19);
    assets.push({
      id: `00000000-0000-4000-8000-${String(k + 1).padStart(12, '0')}`, type: k === 5 || k === 11 ? 'VIDEO' : 'IMAGE',
      localDateTime: `${local}.000Z`, fileCreatedAt: new Date(ms2).toISOString(), duration: k === 5 ? '00:00:42.000000' : k === 11 ? '00:00:18.000000' : null,
      isTrashed: false, visibility: 'timeline', exifInfo: { timeZone: 'Europe/Vienna', latitude: PEAK.Kesselspitze[1] + 0.01, longitude: PEAK.Kesselspitze[2] - 0.01 },
    });
  }

  // a Skiline export to try the import with (a winter before the log starts)
  const sy = s0 - 3;
  const sk = (date, from, to, d, card = 'DEMO-1') => ({
    'item_user_item.deleted': false, 'item_item.type': 'S', 'item_item.date': date, 'item_item.disqualified': false,
    'item_item.start_time': `${date}T${from}:00`, 'item_item.end_time': `${date}T${to}:00`, 'item_item.created_at': `${date}T${from}:00`,
    'item_item.details': { liftTime: 1000, ...d, lifts: d.lifts.map((name) => ({ time: '00:10', name })) },
    'item_item.external_ids': [{ type: 'SKIDATA', number: card }],
  });
  const soelden = ['Giggijochbahn', 'Gaislachkoglbahn I', 'Gaislachkoglbahn II', 'Heidebahn', 'Silberbrünnl', 'Langeggbahn', 'Roßkirplbahn'];
  const items = [
    sk(`${sy + 1}-01-11`, '08:10', '15:20', { liftRides: 17, liftDistance: 24000, slopeDistance: 31000, altimeters: 7200, lifts: soelden.slice(0, 6) }),
    sk(`${sy + 1}-01-12`, '08:30', '15:00', { liftRides: 14, liftDistance: 20000, slopeDistance: 27000, altimeters: 6100, lifts: soelden.slice(1) }),
    sk(`${sy + 1}-02-20`, '09:00', '15:30', { liftRides: 15, liftDistance: 15000, slopeDistance: 21000, altimeters: 4200, lifts: ['Sunrise Quad', 'Summit Gondola', 'Powder Triple'] }, 'DEMO-2'),
    sk(`${sy + 1}-03-14`, '09:30', '11:00', { liftRides: 5, liftDistance: 6000, slopeDistance: 8000, altimeters: 2100, lifts: ['Saslong', 'Tramans', 'Frara', 'Forcelles'] }, 'DEMO-3'),
    sk(`${sy + 1}-03-14`, '09:30', '16:20', { liftRides: 22, liftDistance: 26000, slopeDistance: 34000, altimeters: 8900, lifts: ['Saslong', 'Tramans', 'Frara', 'Forcelles'] }, 'DEMO-3'),
  ];

  for (const tok of [lenaTok, leoTok]) await call('GET', '/api/days', null, tok);

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'tokens.json'), JSON.stringify({ anna: token, lena: lenaTok, leo: leoTok }, null, 2));
  fs.writeFileSync(path.join(outDir, 'info.json'), JSON.stringify(info, null, 2));
  fs.writeFileSync(path.join(outDir, 'immich-assets.json'), JSON.stringify(assets, null, 2));
  fs.writeFileSync(path.join(outDir, 'skiline-demo.json'), JSON.stringify({ 'user-items': items }, null, 2));
  console.log(`Seeded ${n} activities for anna (+ lena's own) – out: ${outDir}`);
}

// ---------------------------------------------------------------- Immich stand-in
function immichServer(dir, port) {
  const assets = JSON.parse(fs.readFileSync(path.join(dir, 'immich-assets.json'), 'utf8'));
  const thumbs = new Map();
  const server = http.createServer((req, res) => {
    const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type }); res.end(type === 'application/json' ? JSON.stringify(body) : body); };
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/api/server/ping') return send(200, { res: 'pong' });
    if (url.pathname === '/api/server/version') return send(200, { major: 1, minor: 0, patch: 0 });
    if (req.headers['x-api-key'] !== 'demo-immich-key') return send(401, { message: 'Invalid API key' });
    if (req.method === 'POST' && url.pathname === '/api/search/metadata') {
      let b = '';
      req.on('data', (c) => { b += c; });
      req.on('end', () => {
        const q = JSON.parse(b || '{}');
        const from = Date.parse(q.takenAfter || '1970-01-01T00:00:00Z');
        const to = Date.parse(q.takenBefore || '2100-01-01T00:00:00Z');
        const items = assets.filter((a) => Date.parse(a.fileCreatedAt) >= from && Date.parse(a.fileCreatedAt) <= to);
        send(200, { assets: { total: items.length, count: items.length, items, facets: [], nextPage: null } });
      });
      return undefined;
    }
    const m = /^\/api\/assets\/([\w-]+)\/(thumbnail|video\/playback)$/.exec(url.pathname);
    const i = m ? assets.findIndex((a) => a.id === m[1]) : -1;
    if (i < 0) return send(404, { message: 'Not found' });
    if (m[2] === 'thumbnail') {
      if (!thumbs.has(i)) thumbs.set(i, mountainPng(i));
      return send(200, thumbs.get(i), 'image/png');
    }
    return send(200, Buffer.alloc(2000, 7), 'video/mp4');
  });
  server.listen(port, '127.0.0.1', () => console.log(`Immich stand-in on http://127.0.0.1:${port} (key: demo-immich-key, ${assets.length} made-up items)`));
  return server;
}

// ---------------------------------------------------------------- main
const [cmd, target] = args;
if (cmd === 'seed' && target) {
  seedAll(target.replace(/\/$/, ''), path.resolve(opt('out', 'demo-out')), opt('today', new Date().toISOString().slice(0, 10)), Number(opt('immich-port', 2283)))
    .catch((e) => { console.error(e.stack || e.message); process.exit(1); });
} else if (cmd === 'immich' && target) {
  immichServer(path.resolve(target), Number(opt('port', 2283)));
} else if (require.main === module) {
  console.error('usage: node tools/demo-data.js seed <url> [--out dir] [--today YYYY-MM-DD] [--immich-port 2283]\n       node tools/demo-data.js immich <dir> [--port 2283]');
  process.exit(2);
}

module.exports = { seedAll, immichServer, mountainPng };
