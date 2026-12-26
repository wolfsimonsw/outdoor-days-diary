// Bulk import of activity files: Garmin's and Suunto's data exports, several
// ZIPs, loose .fit/.gpx/.tcx/.igc files or a whole folder (see
// parsers/export-scan.js). The browser uploads each file on its own into one
// session folder (DATA_DIR/tmp/files-<user>-<token>/, removed after two hours
// like the Strava uploads), then asks for a preview, then imports:
//   POST /api/import/files/upload?name=…[&token=…]   raw body -> { token }
//   POST /api/import/files/:token/scan                -> preview per sport label
//   POST /api/import/files/:token/import  { map, tz } -> report
// map: { "<device sport label>": "sport:type" | "auto" | "" } – "" leaves that
// label out, "auto" (and labels not in map) takes the device's own sport.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../auth');
const store = require('../days-store');
const { saveUpload, TMP_DIR } = require('./strava');
const { scanUploads, readSource } = require('../parsers/export-scan');
const { openZipFile } = require('../parsers/xlsx');
const { sportFromLabel } = require('../parsers/track');
const { createImporter, isIndoor } = require('../activity-import');

const router = express.Router();
router.use(requireAuth);

const MAX_FILE = 16 * 1024 ** 3; // one upload (a Garmin export can be several GB)
const pause = () => new Promise((resolve) => setImmediate(resolve));
const sessionDir = (userId, token) => path.join(TMP_DIR, `files-${userId}-${token}`);
const validToken = (t) => /^[0-9a-f]{24}$/.test(String(t || ''));
const MANUFACTURER_SOURCE = { 1: 'garmin', 23: 'suunto' };

// How far a session's scan or import has got, for GET /:token/progress (the
// browser polls it while the long request runs). In memory only: one process,
// and a restart ends the running request anyway. The last state stays a
// minute so the final poll still finds it.
const progress = new Map();
const progressKey = (userId, token) => `${userId}:${token}`;
const setProgress = (key, p) => progress.set(key, { ...p, at: Date.now() });
const endProgress = (key) => setTimeout(() => progress.delete(key), 60 * 1000).unref();

router.get('/:token/progress', (req, res) => {
  if (!validToken(req.params.token)) return res.status(404).json({ error: 'Not found' });
  const p = progress.get(progressKey(req.user.id, req.params.token));
  if (!p) return res.status(404).json({ error: 'Not found' });
  res.json(p);
});

/** The uploads of a session: [{ file, name }] in upload order. */
function uploadsOf(dir) {
  try { return JSON.parse(fs.readFileSync(path.join(dir, 'uploads.json'), 'utf8')); } catch { return []; }
}

// Uploads go one after another (the browser waits for each), so the list
// file is never written by two requests at once for one session.
router.post('/upload', async (req, res, next) => {
  fs.mkdirSync(TMP_DIR, { recursive: true });
  let token = req.query.token;
  if (token !== undefined && !validToken(token)) return res.status(404).json({ error: 'Not found' });
  if (token === undefined) token = crypto.randomBytes(12).toString('hex');
  const dir = sessionDir(req.user.id, token);
  if (req.query.token !== undefined && !fs.existsSync(dir)) return res.status(404).json({ error: 'Upload expired', code: 'expired' });
  fs.mkdirSync(dir, { recursive: true });
  const uploads = uploadsOf(dir);
  const name = path.basename(String(req.query.name || 'file')).replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'file';
  const file = `u${uploads.length + 1}-${name}`;
  try {
    const size = await saveUpload(req, path.join(dir, file), MAX_FILE);
    if (!size) { fs.rmSync(path.join(dir, file), { force: true }); return res.status(400).json({ error: 'Empty upload', code: 'empty' }); }
  } catch (e) {
    return next(e);
  }
  uploads.push({ file, name });
  fs.writeFileSync(path.join(dir, 'uploads.json'), JSON.stringify(uploads));
  res.json({ token, files: uploads.length });
});

/** Activities the user already has: by external_id and by the FIT id of their tracks. */
function knownIds(userId) {
  const ids = new Set(db.prepare('SELECT external_id FROM activities WHERE user_id = ? AND external_id IS NOT NULL').all(userId).map((r) => r.external_id));
  for (const r of db.prepare("SELECT json_extract(summary, '$.fit_key') AS k FROM tracks WHERE user_id = ? AND activity_id IS NOT NULL").all(userId)) {
    if (r.k) ids.add(r.k);
  }
  return ids;
}

const idsOf = (it) => [it.garmin ? `garmin:${it.garmin.id}` : null, it.probe.fitKey, it.fileKey].filter(Boolean);

router.post('/:token/scan', (req, res, next) => {
  if (!validToken(req.params.token)) return res.status(404).json({ error: 'Not found' });
  const dir = sessionDir(req.user.id, req.params.token);
  const uploads = uploadsOf(dir);
  if (!uploads.length) return res.status(404).json({ error: 'Upload expired', code: 'expired' });
  const key = progressKey(req.user.id, req.params.token);
  setProgress(key, { stage: 'unpack', done: 0, total: uploads.length, found: 0 });
  scanUploads(dir, uploads, { onProgress: (p) => setProgress(key, p) }).finally(() => endProgress(key)).then((scan) => {
    fs.writeFileSync(path.join(dir, 'scan.json'), JSON.stringify(scan));
    const known = knownIds(req.user.id);
    const groups = new Map();
    let imported = 0;
    for (const it of scan.items) {
      const label = it.probe.label || '';
      let g = groups.get(label);
      if (!g) {
        const mapped = label ? sportFromLabel(label) : null;
        g = { label, count: 0, imported: 0, withGps: 0, mapped, indoor: isIndoor(mapped) };
        groups.set(label, g);
      }
      g.count++;
      if (it.probe.gps) g.withGps++;
      if (idsOf(it).some((id) => known.has(id))) { g.imported++; imported++; }
    }
    const starts = scan.items.map((it) => it.probe.start).filter(Boolean).sort();
    res.json({
      token: req.params.token,
      total: scan.items.length,
      withGps: scan.items.filter((it) => it.probe.gps).length,
      imported,
      twins: scan.twins,
      unreadable: scan.unreadable,
      named: scan.items.filter((it) => it.garmin?.name).length,
      from: starts[0] || null,
      to: starts[starts.length - 1] || null,
      groups: [...groups.values()].sort((a, b) => b.count - a.count),
      errors: scan.errors,
    });
  }).catch(next);
});

/** The user's mapping; throws InputError for unknown pairs. */
function mapFrom(body) {
  const map = new Map();
  for (const [k, v] of Object.entries(body?.map && typeof body.map === 'object' ? body.map : {})) {
    if (v === '' || v === 'auto') { map.set(k, v); continue; }
    const [sport, type] = String(v).split(':');
    const def = store.SPORTS.find((x) => x.key === sport);
    if (!def || !def.types.some((x) => x.key === type)) throw new store.InputError(`Unknown sport/type in map: ${v}`);
    map.set(k, { sport, type });
  }
  return map;
}

router.post('/:token/import', express.json(), (req, res, next) => {
  runImport(req, res).catch(next);
});

async function runImport(req, res) {
  if (!validToken(req.params.token)) return res.status(404).json({ error: 'Not found' });
  const map = mapFrom(req.body); // before claiming: a bad request leaves the session usable
  const dir = sessionDir(req.user.id, req.params.token);
  // claim the session: an import runs once, also when two requests race
  const work = `${dir}.importing`;
  try { fs.renameSync(dir, work); } catch { return res.status(404).json({ error: 'Upload expired', code: 'expired' }); }
  let scan;
  try { scan = JSON.parse(fs.readFileSync(path.join(work, 'scan.json'), 'utf8')); } catch {
    fs.rmSync(work, { recursive: true, force: true });
    return res.status(404).json({ error: 'Upload expired', code: 'expired' });
  }
  const tz = Number.isFinite(Number(req.body?.tz)) ? Number(req.body.tz) : 0;
  const imp = createImporter(req.user.id, { tz });
  const key = progressKey(req.user.id, req.params.token);
  const report = (done) => setProgress(key, {
    stage: 'import', done, total: scan.items.length, imported: imp.report.imported, already: imp.report.alreadyImported,
    duplicates: imp.report.duplicates, skipped: imp.report.skipped, errors: imp.report.errors.length,
  });
  report(0);
  const zips = new Map();
  const open = (rel) => { if (!zips.has(rel)) zips.set(rel, openZipFile(path.join(work, rel))); return zips.get(rel); };
  try {
    let n = 0;
    for (const it of scan.items) {
      if (++n % 25 === 0) {
        await pause();
        const now = new Date();
        fs.utimesSync(work, now, now); // the hourly cleanup goes by age
      }
      report(n - 1);
      const choice = map.has(it.probe.label || '') ? map.get(it.probe.label || '') : 'auto';
      if (choice === '') { imp.report.skipped++; continue; }
      let buf;
      try { buf = readSource(work, it.src, open); } catch (e) {
        if (imp.report.errors.length < 30) imp.report.errors.push(`${it.name}: ${e.message}`);
        continue;
      }
      imp.add({
        buf,
        filename: it.name,
        probe: it.probe,
        externalId: it.garmin ? `garmin:${it.garmin.id}` : null,
        mapped: choice === 'auto' ? null : choice,
        hint: [it.garmin?.type, it.garmin?.name].filter(Boolean).join(' '),
        name: it.garmin?.name || null,
        description: it.garmin?.description || null,
        date: it.garmin?.date || null,
        source: it.garmin ? 'garmin' : (MANUFACTURER_SOURCE[it.probe.manufacturer] || 'track'),
      });
    }
    report(scan.items.length);
  } finally {
    for (const z of zips.values()) z.close();
    fs.rmSync(work, { recursive: true, force: true });
    endProgress(key);
  }
  res.json({ ...imp.report, twins: scan.twins, unreadable: scan.unreadable });
}

module.exports = router;
