// The read API for other tools (1.2.x): versioned, documented in
// docs/wiki/API.md, only with an API key (api-keys.js), never a session.
// Every answer is the key's user's own data (plus the family's shared copies
// when the key includes them, and what the app shows of paired accounts:
// companions, family dashboard, milestones). GET only; Cache-Control: no-store;
// no CORS headers (tools call it server to server).
//   GET /api/v1/me                          the user (id, name) and this key
//   GET /api/v1/profile                     profile:read   name, role, preferences
//   GET /api/v1/activities                  activities:read  paginated, filters below
//   GET /api/v1/activities/:id              activities:read
//   GET /api/v1/activities/:id/track        tracks:read    GeoJSON; ?format=gpx | original (&track=<id>)
//   GET /api/v1/days                        activities:read  paginated, days with activities
//   GET /api/v1/gear                        gear:read
//   GET /api/v1/passes                      passes:read
//   GET /api/v1/training                    training:read  (?tz, ?today as in the app)
//   GET /api/v1/crew                        family:read
//   GET /api/v1/family                      family:read    pairings + dashboard data
//   GET /api/v1/milestones                  family:read
//   GET /api/v1/export                      export:read    the app's JSON export (full backup), streamed
// Lists: ?limit (100, max 1000) &offset, filters from / to (date text, 'YYYY-MM-DD'
// or 'YYYY-MM'), sport, type, updated_since (the day's updated_at; ISO time or date),
// order=asc|desc (by date). Answer { items, total, limit, offset, next_offset }.
const fs = require('fs');
const express = require('express');
const { db } = require('../db');
const store = require('../days-store');
const family = require('../family');
const gear = require('../gear');
const milestones = require('../milestones');
const crew = require('./crew');
const { writeExport } = require('./import');
const { apiKeyAuth, requireScope, SCOPE_KEYS } = require('../api-keys');

const router = express.Router();

// the cost of a request in rate-limit tokens: the big answers count more (a Pi)
const COST = { '/export': 10, '/training': 5, '/days': 2 };
router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(405).set('Allow', 'GET').json({ error: 'This API is read-only', code: 'read_only' });
  req.apiCost = COST[req.path] || 1;
  next();
});
router.use(apiKeyAuth);

class QueryError extends Error { constructor(m) { super(m); this.httpStatus = 400; this.code = 'invalid'; } }

/** The GET handler of an internal router's path (the app's own code, so both answer alike). */
function appHandler(r, path) {
  const layer = r.stack.find((l) => l.route && l.route.path === path && l.route.methods.get);
  if (!layer) throw new Error(`No GET ${path} handler`);
  const chain = layer.route.stack.map((l) => l.handle);
  return (req, res, next) => {
    let i = 0;
    const step = (err) => (err ? next(err) : i < chain.length ? chain[i++](req, res, step) : next());
    step();
  };
}

// ---- query parameters ----
const YMD_OR_YM = /^\d{4}-\d{2}(-\d{2})?$/;
function listQuery(q) {
  const int = (v, def, lo, hi, name) => {
    if (v === undefined || v === '') return def;
    const n = Number(v);
    if (!Number.isInteger(n) || n < lo || n > hi) throw new QueryError(`${name} must be a whole number from ${lo} to ${hi}`);
    return n;
  };
  const one = (v) => (Array.isArray(v) ? v[0] : v);
  const out = { limit: int(one(q.limit), 100, 1, 1000, 'limit'), offset: int(one(q.offset), 0, 0, 1e9, 'offset'), order: one(q.order) === 'desc' ? 'DESC' : 'ASC' };
  for (const k of ['from', 'to']) {
    const v = one(q[k]);
    if (v === undefined || v === '') continue;
    if (!YMD_OR_YM.test(String(v))) throw new QueryError(`${k} must look like 2026-02-14 or 2026-02`);
    out[k] = String(v);
  }
  for (const k of ['sport', 'type']) if (one(q[k])) out[k] = String(one(q[k])).slice(0, 40);
  const since = one(q.updated_since);
  if (since) {
    const t = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(since) ? `${since}T00:00:00Z` : String(since));
    if (!Number.isFinite(t)) throw new QueryError('updated_since must be an ISO time like 2026-02-14T08:00:00Z');
    // days.updated_at is SQLite's datetime('now'): 'YYYY-MM-DD HH:MM:SS' UTC
    out.updatedSince = new Date(t).toISOString().slice(0, 19).replace('T', ' ');
  }
  return out;
}
const page = (items, total, q) => ({ items, total, limit: q.limit, offset: q.offset, next_offset: q.offset + items.length < total ? q.offset + items.length : null });

// ---- shaping ----
// family copies: brought up to date like GET /api/days does, at most once a minute per user
const synced = new Map();
function syncFamily(req) {
  if (!req.apiKey.includeShared) return;
  const last = synced.get(req.user.id) || 0;
  if (Date.now() - last < 60 * 1000) return;
  synced.delete(req.user.id);
  if (synced.size >= 1000) synced.delete(synced.keys().next().value);
  synced.set(req.user.id, Date.now());
  family.syncShared(req.user.id);
}

// without tracks:read a track summary loses its positions (start, summit, box)
const GEO = /(^|_)(lat|lon)$|^bbox$/;
function trackOut(t, geo) {
  if (geo) return t;
  return Object.fromEntries(Object.entries(t).filter(([k]) => !GEO.test(k)));
}

const DAY_KEYS = ['date', 'date_precision', 'year', 'season', 'day_count'];
/** Days as the app gets them (dayWithActivities + companions), copies left out when the key says so. */
function shapeDays(req, rows) {
  const geo = req.apiKey.scopes.includes('tracks:read');
  const days = family.attachCompanions(req.user.id, rows.map((d) => store.dayWithActivities(d)));
  for (const d of days) {
    if (!req.apiKey.includeShared) d.activities = d.activities.filter((a) => !a.shared_from);
    for (const a of d.activities) a.tracks = a.tracks.map((t) => trackOut(t, geo));
  }
  return days;
}
/** An activity with its day's date fields (day_id is in the row). */
const activityOut = (d, a) => ({ ...a, ...Object.fromEntries(DAY_KEYS.map((k) => [k, d[k]])) });

function filters(req, q, { activity = true } = {}) {
  const where = [];
  const args = [];
  if (q.from) { where.push('d.date >= ?'); args.push(q.from); }
  if (q.to) { where.push('d.date <= ?'); args.push(q.to.length === 7 ? `${q.to}-99` : q.to); }
  if (q.updatedSince) { where.push('d.updated_at >= ?'); args.push(q.updatedSince); }
  const act = [];
  if (!req.apiKey.includeShared) act.push('a.shared_from IS NULL');
  if (q.sport) { act.push('a.sport = ?'); args.push(q.sport); }
  if (q.type) { act.push('a.type = ?'); args.push(q.type); }
  if (activity) where.push(...act);
  else if (act.length) where.push(`EXISTS (SELECT 1 FROM activities a WHERE a.day_id = d.id AND ${act.join(' AND ')})`);
  return { sql: where.length ? ` AND ${where.join(' AND ')}` : '', args };
}
// dated days first, by date; undated ones last
const ORDER = (dir) => `(d.date IS NULL), d.date ${dir}, d.id ${dir}`;

// ---- routes ----
const wrap = (fn) => (req, res, next) => { try { fn(req, res, next); } catch (e) { next(e); } };

router.get('/', (req, res) => res.json({ api: 'outdoor-days-diary', version: 1, docs: 'docs/wiki/API.md' }));

router.get('/me', (req, res) => res.json({
  user: { id: req.user.id, username: req.user.username },
  key: { id: req.apiKey.id, name: req.apiKey.name, prefix: req.apiKey.prefix, scopes: req.apiKey.scopes, include_shared: req.apiKey.includeShared, created_at: req.apiKey.createdAt, expires_at: req.apiKey.expiresAt },
  scopes_known: SCOPE_KEYS,
}));

router.get('/profile', requireScope('profile:read'), (req, res) => {
  const u = req.user;
  res.json({ id: u.id, username: u.username, role: u.role, created_at: req.userCreatedAt, prefs: { ski_tab: u.skiTab, south: u.south, family: u.family, show_shared: u.showShared, family_manage: u.familyManage } });
});

router.get('/activities', requireScope('activities:read'), wrap((req, res) => {
  const q = listQuery(req.query);
  syncFamily(req);
  const f = filters(req, q);
  const from = 'FROM activities a JOIN days d ON d.id = a.day_id WHERE a.user_id = ?';
  const total = db.prepare(`SELECT COUNT(*) AS n ${from}${f.sql}`).get(req.user.id, ...f.args).n;
  const ids = db.prepare(`SELECT a.id, a.day_id ${from}${f.sql} ORDER BY ${ORDER(q.order)}, a.position ${q.order}, a.id ${q.order} LIMIT ? OFFSET ?`)
    .all(req.user.id, ...f.args, q.limit, q.offset);
  // the page's days as the app gets them, then the page's activities in order
  const dayIds = [...new Set(ids.map((r) => r.day_id))];
  const days = shapeDays(req, dayIds.map((id) => store.getDay(req.user.id, id)).filter(Boolean));
  const byId = new Map();
  for (const d of days) for (const a of d.activities) byId.set(a.id, activityOut(d, a));
  res.json(page(ids.map((r) => byId.get(r.id)).filter(Boolean), total, q));
}));

/** One activity of the key's user (a copy only when the key includes them), with its day. */
function oneActivity(req) {
  const a = store.getActivity(req.user.id, Number(req.params.id));
  if (!a || (a.shared_from && !req.apiKey.includeShared)) return null;
  const [d] = shapeDays(req, [store.getDay(req.user.id, a.day_id)]);
  const act = d.activities.find((x) => x.id === a.id);
  return act ? { day: d, activity: activityOut(d, act), row: a } : null;
}

router.get('/activities/:id(\\d+)', requireScope('activities:read'), wrap((req, res) => {
  const one = oneActivity(req);
  if (!one) return res.status(404).json({ error: 'Not found', code: 'not_found' });
  res.json(one.activity);
}));

/** The tracks behind an activity: its own, else (a family copy) its original's – as the app shows them. */
function tracksOf(req, a) {
  let rows = db.prepare('SELECT * FROM tracks WHERE activity_id = ? AND user_id = ? ORDER BY start_time, id').all(a.id, req.user.id);
  if (!rows.length && a.shared_from) rows = db.prepare('SELECT * FROM tracks WHERE activity_id = ? ORDER BY start_time, id').all(a.shared_from);
  return rows.filter((t) => family.canReadTrack(req.user.id, t));
}

const xml = (s) => String(s ?? '').replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]));
/** GPX 1.1 from the stored (thinned) points of the tracks, written piece by piece. */
function writeGpx(res, name, tracks) {
  res.write(`<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Outdoor Days Diary" xmlns="http://www.topografix.com/GPX/1/1">\n<metadata><name>${xml(name)}</name></metadata>\n`);
  for (const t of tracks) {
    const t0 = t.start_time ? Date.parse(t.start_time) : NaN;
    res.write(`<trk><name>${xml(t.filename)}</name><trkseg>\n`);
    const pts = JSON.parse(t.points);
    let buf = '';
    for (const [lat, lon, ele, sec] of pts) {
      buf += `<trkpt lat="${lat}" lon="${lon}">${ele != null ? `<ele>${ele}</ele>` : ''}${sec != null && Number.isFinite(t0) ? `<time>${new Date(t0 + sec * 1000).toISOString()}</time>` : ''}</trkpt>\n`;
      if (buf.length > 64 * 1024) { res.write(buf); buf = ''; }
    }
    res.write(`${buf}</trkseg></trk>\n`);
  }
  res.end('</gpx>\n');
}

router.get('/activities/:id(\\d+)/track', requireScope('tracks:read'), wrap((req, res) => {
  const a = store.getActivity(req.user.id, Number(req.params.id));
  if (!a || (a.shared_from && !req.apiKey.includeShared)) return res.status(404).json({ error: 'Not found', code: 'not_found' });
  const tracks = tracksOf(req, a);
  if (!tracks.length) return res.status(404).json({ error: 'This activity has no track', code: 'no_track' });
  const format = String(req.query.format || 'geojson');
  const safe = (s) => String(s).replace(/[^\w.\-() ]/g, '_');
  if (format === 'original' || (format === 'gpx' && tracks.length === 1 && tracks[0].format === 'gpx' && !req.query.track)) {
    const t = req.query.track ? tracks.find((x) => x.id === Number(req.query.track)) : tracks[0];
    if (!t) return res.status(404).json({ error: 'Not found', code: 'not_found' });
    const file = store.trackFile(t);
    if (!fs.existsSync(file)) return res.status(404).json({ error: 'File missing', code: 'file_missing' });
    res.set('Content-Type', t.format === 'gpx' ? 'application/gpx+xml' : 'application/octet-stream');
    res.set('Content-Disposition', `attachment; filename="${safe(t.filename)}"`);
    return fs.createReadStream(file).on('error', (e) => res.destroy(e)).pipe(res);
  }
  if (format === 'gpx') {
    const list = req.query.track ? tracks.filter((x) => x.id === Number(req.query.track)) : tracks;
    if (!list.length) return res.status(404).json({ error: 'Not found', code: 'not_found' });
    res.set('Content-Type', 'application/gpx+xml; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="activity-${a.id}.gpx"`);
    return writeGpx(res, `${a.sport} ${a.type}`, list);
  }
  if (format !== 'geojson') return res.status(400).json({ error: 'format must be geojson, gpx or original', code: 'invalid' });
  // GeoJSON: one LineString per track, [lon, lat, ele]; times and heart rate alongside
  const features = tracks.map((t) => {
    const pts = JSON.parse(t.points);
    const t0 = t.start_time ? Date.parse(t.start_time) : NaN;
    const timed = Number.isFinite(t0) && pts.some((p) => p[3] != null);
    return {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: pts.map((p) => (p[2] != null ? [p[1], p[0], p[2]] : [p[1], p[0]])) },
      properties: {
        ...store.trackSummaryRow(t), activity_id: a.id,
        coordTimes: timed ? pts.map((p) => (p[3] != null ? new Date(t0 + p[3] * 1000).toISOString() : null)) : null,
        heartRates: pts.some((p) => p[4] != null) ? pts.map((p) => p[4] ?? null) : null,
      },
    };
  });
  res.json({ type: 'FeatureCollection', features });
}));

router.get('/days', requireScope('activities:read'), wrap((req, res) => {
  const q = listQuery(req.query);
  syncFamily(req);
  const f = filters(req, q, { activity: false });
  const base = 'FROM days d WHERE d.user_id = ?';
  // a day needs at least one activity the key may see
  const visible = req.apiKey.includeShared ? '' : ' AND EXISTS (SELECT 1 FROM activities a WHERE a.day_id = d.id AND a.shared_from IS NULL)';
  const total = db.prepare(`SELECT COUNT(*) AS n ${base}${visible}${f.sql}`).get(req.user.id, ...f.args).n;
  const rows = db.prepare(`SELECT d.* ${base}${visible}${f.sql} ORDER BY ${ORDER(q.order)} LIMIT ? OFFSET ?`).all(req.user.id, ...f.args, q.limit, q.offset);
  res.json(page(shapeDays(req, rows), total, q));
}));

router.get('/gear', requireScope('gear:read'), (req, res) => res.json(gear.listGear(req.user.id)));
router.get('/passes', requireScope('passes:read'), appHandler(require('./passes'), '/'));
router.get('/training', requireScope('training:read'), appHandler(require('./training'), '/'));
router.get('/crew', requireScope('family:read'), (req, res) => res.json(crew.list(req.user.id)));
router.get('/family', requireScope('family:read'), (req, res) => res.json({ ...family.links(req.user.id), members: family.familyStats(req.user.id) }));
router.get('/milestones', requireScope('family:read'), (req, res) => res.json(milestones.listFor(req.user.id)));

// ---- the complete export: the app's own (routes/import.js writeExport), streamed track by
// track. It is the full backup of the account: the family's shared copies are always in it
// (include_shared applies to /activities and /days). At most two at a time on the server (a Pi).
let exporting = 0;
router.get('/export', requireScope('export:read'), (req, res, next) => {
  if (exporting >= 2) { res.set('Retry-After', '10'); return res.status(429).json({ error: 'An export is running, try again shortly', code: 'busy', retry_after: 10 }); }
  exporting++;
  res.set('Content-Disposition', `attachment; filename="outdoor-days-diary-${new Date().toISOString().slice(0, 10)}.json"`);
  writeExport(req.user.id, req.user.username, res)
    .catch((e) => (res.headersSent ? res.destroy(e) : next(e)))
    .finally(() => { exporting--; });
});

router.use((req, res) => res.status(404).json({ error: 'Not found', code: 'not_found' }));

module.exports = router;
