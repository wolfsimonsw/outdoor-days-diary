// Finds the activity files in what the bulk import was given: Garmin's
// account export ("Export Your Data": a ZIP with more ZIPs inside,
// DI_CONNECT/DI-Connect-Uploaded-Files/UploadedFiles_*_Part*.zip, holding the
// files as they were uploaded – FIT, GPX or TCX), Suunto's in-app data export
// (a ZIP with FIT and GPX of every workout plus JSON), loose track files or a
// folder of them. Neither export layout is documented, so nothing here
// depends on folder names: every ZIP is opened (up to three levels deep) and
// every .fit/.gpx/.tcx/.igc (also .gz) is a candidate.
//
// Garmin's export also has summarizedActivities JSON (name, type, start in
// GMT and local time, activityId per activity): matched to the files by
// start time, it gives the activity its name, its local date and the id
// 'garmin:<activityId>' that the Garmin sync uses too.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { openZipFile } = require('./xlsx');
const { probeTrack } = require('./track');

const TRACK_RE = /\.(fit|gpx|tcx|igc)(\.gz)?$/i;
const SUMMARY_RE = /summarizedActivities[^/]*\.json$/i;
const MAX_DEPTH = 3;
const TWIN_MS = 2 * 60 * 1000;
const FORMAT_RANK = { fit: 0, tcx: 1, gpx: 2, igc: 3 };
const pause = () => new Promise((r) => setImmediate(r));

const isZip = (file) => {
  try {
    const fd = fs.openSync(file, 'r');
    const b = Buffer.alloc(4);
    fs.readSync(fd, b, 0, 4, 0);
    fs.closeSync(fd);
    return b.readUInt32LE(0) === 0x04034b50 || b.readUInt32LE(0) === 0x06054b50;
  } catch { return false; }
};

/**
 * Garmin's summarizedActivities JSON -> [{ id, name, type, gmt, local }]
 * (times in ms; local = local wall time written as if it were UTC). The
 * nesting has changed over the years, so any object with an activityId and
 * a start time counts.
 */
function readGarminSummaries(text) {
  let data;
  try { data = JSON.parse(text); } catch { return []; }
  const out = [];
  const walk = (v, depth) => {
    if (depth > 6 || !v || typeof v !== 'object') return;
    if (Array.isArray(v)) { for (const x of v) walk(x, depth + 1); return; }
    const gmt = Number(v.startTimeGmt ?? v.beginTimestamp);
    if (v.activityId != null && Number.isFinite(gmt)) {
      const local = Number(v.startTimeLocal);
      out.push({
        id: String(v.activityId).replace(/\.0+$/, ''),
        name: typeof v.name === 'string' ? v.name : (typeof v.activityName === 'string' ? v.activityName : null),
        description: typeof v.description === 'string' && v.description.trim() ? v.description : null,
        type: typeof v.activityType === 'string' ? v.activityType : (v.activityType?.typeKey || null),
        gmt,
        local: Number.isFinite(local) ? local : null,
      });
      return;
    }
    for (const x of Object.values(v)) walk(x, depth + 1);
  };
  walk(data, 0);
  return out;
}

/**
 * Scans the uploads in `dir` (files the bulk import saved there). Inner
 * ZIPs are extracted next to them. Returns
 *   { items: [{ src: { file } | { zip, entry }, name, probe, ... }], twins,
 *     unreadable, errors }
 * with paths relative to `dir`. onProgress gets { stage: 'unpack', done,
 * total, found } per upload (and every 50 files found) and { stage: 'probe',
 * done, total } per file read.
 */
async function scanUploads(dir, uploads, { onProgress = () => {} } = {}) {
  const candidates = [];
  const summaries = [];
  const errors = [];
  let inner = 0;
  const note = (msg) => { if (errors.length < 30) errors.push(msg); };

  async function scanZip(rel, depth) {
    let zip;
    try { zip = openZipFile(path.join(dir, rel)); } catch (e) { note(`${rel}: ${e.message}`); return; }
    try {
      for (const name of zip.names()) {
        if (/(^|\/)(__MACOSX|\.)/.test(name)) continue; // macOS resource forks, hidden files
        if (TRACK_RE.test(name)) {
          candidates.push({ src: { zip: rel, entry: name }, name: path.basename(name) });
          if (candidates.length % 50 === 0) onProgress({ stage: 'unpack', done: uploadsDone, total: uploads.length, found: candidates.length });
        }
        else if (SUMMARY_RE.test(name) && (zip.sizeOf(name) || 0) < 300 * 1024 * 1024) {
          try { summaries.push(...readGarminSummaries(zip.read(name))); } catch (e) { note(`${name}: ${e.message}`); }
        } else if (/\.zip$/i.test(name) && depth < MAX_DEPTH) {
          const out = `inner-${++inner}.zip`;
          try {
            await zip.extractTo(name, path.join(dir, out));
            await scanZip(out, depth + 1);
          } catch (e) { note(`${name}: ${e.message}`); }
        }
      }
    } finally { zip.close(); }
  }

  let uploadsDone = 0;
  for (const u of uploads) {
    onProgress({ stage: 'unpack', done: uploadsDone++, total: uploads.length, found: candidates.length });
    const full = path.join(dir, u.file);
    if (isZip(full)) await scanZip(u.file, 1);
    else if (TRACK_RE.test(u.name)) candidates.push({ src: { file: u.file }, name: u.name });
    else if (SUMMARY_RE.test(u.name)) {
      try { summaries.push(...readGarminSummaries(fs.readFileSync(full, 'utf8'))); } catch (e) { note(`${u.name}: ${e.message}`); }
    }
  }

  // Probe every candidate (format, sport label, start, FIT id).
  const zips = new Map();
  const open = (rel) => { if (!zips.has(rel)) zips.set(rel, openZipFile(path.join(dir, rel))); return zips.get(rel); };
  const items = [];
  let unreadable = 0;
  let notActivities = 0;
  try {
    let n = 0;
    for (const c of candidates) {
      onProgress({ stage: 'probe', done: n, total: candidates.length });
      if (++n % 25 === 0) await pause();
      try {
        const buf = readSource(dir, c.src, open);
        c.probe = probeTrack(c.name, buf);
        // a file without a FIT id is known by its content (as activity-import.js does it)
        if (!c.probe.fitKey) c.fileKey = `file:${crypto.createHash('sha1').update(buf).digest('hex').slice(0, 20)}`;
        items.push(c);
      } catch (e) {
        // device, settings and monitoring FIT files: not an activity, not an error
        if (e.code === 'not_activity') { notActivities++; continue; }
        unreadable++;
        note(`${c.name}: ${e.message}`);
      }
    }
  } finally { for (const z of zips.values()) z.close(); }

  // The same recording twice (Suunto: FIT + GPX; a file uploaded twice):
  // keep the richest format.
  items.sort((a, b) => (FORMAT_RANK[a.probe.format] - FORMAT_RANK[b.probe.format]) || String(a.probe.start).localeCompare(String(b.probe.start)));
  const kept = [];
  const starts = [];
  const seenKeys = new Set();
  let twins = 0;
  for (const it of items) {
    const t = Date.parse(it.probe.start || '');
    const key = it.probe.fitKey;
    if ((key && seenKeys.has(key)) || (Number.isFinite(t) && starts.some((s) => Math.abs(s - t) <= TWIN_MS))) { twins++; continue; }
    if (key) seenKeys.add(key);
    if (Number.isFinite(t)) starts.push(t);
    kept.push(it);
  }

  // Garmin names, types, local dates and ids by start time.
  if (summaries.length) {
    const sorted = summaries.slice().sort((a, b) => a.gmt - b.gmt);
    for (const it of kept) {
      const t = Date.parse(it.probe.start || '');
      if (!Number.isFinite(t)) continue;
      let best = null;
      for (const s of sorted) {
        if (s.gmt > t + TWIN_MS) break;
        if (Math.abs(s.gmt - t) <= TWIN_MS && (!best || Math.abs(s.gmt - t) < Math.abs(best.gmt - t))) best = s;
      }
      if (!best) continue;
      it.garmin = { id: best.id, name: best.name, description: best.description, type: best.type, date: best.local != null ? new Date(best.local).toISOString().slice(0, 10) : null };
    }
  }
  kept.sort((a, b) => String(a.probe.start).localeCompare(String(b.probe.start)));
  return { items: kept, twins, unreadable, notActivities, summaries: summaries.length, errors };
}

/** The bytes of a scanned file. `open(rel)` returns an open zip. */
function readSource(dir, src, open) {
  if (src.file) return fs.readFileSync(path.join(dir, src.file));
  const b = open(src.zip).readBuffer(src.entry);
  if (!b) throw new Error(`missing ${src.entry}`);
  return b;
}

module.exports = { scanUploads, readSource, readGarminSummaries, TRACK_RE };
