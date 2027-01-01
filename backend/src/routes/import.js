// Excel import. POST the .xlsx file as the raw request body.
//   ?mode=preview  parse only, report what would happen
//   ?mode=import   replace earlier Excel imports with this file
// The workbook is the Excel ski log: every row becomes a day with
// one ski activity. Re-importing is safe: earlier Excel rows are replaced,
// except days that were edited in the app or got a GPS track — those are
// kept, and the matching row from the file is skipped (same season, type,
// date, place).
const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../auth');
const store = require('../days-store');
const { parseExcel } = require('../parsers/excel-import');
const { buildTemplate } = require('../xlsx-template');
const crew = require('./crew');
const FTT_RESORTS = require('../../public/app/ftt-resorts');

const router = express.Router();
router.use(requireAuth);

const keyOf = (d) => [d.season, d.type, d.date || '', (d.location || '').trim().toLowerCase()].join('|');

/** A row of the ski workbook -> [day body, activity body]. */
function splitSkiRow(d) {
  const day = {
    season: d.season, date: d.date, location: d.location, squad: d.squad, weather: d.weather, notes: d.notes,
    rating: d.rating ?? null,
  };
  const activity = {
    sport: 'ski', type: d.type, conditions: d.conditions, vertical_m: d.vertical_m,
    details: { avy: d.avy, pass: d.pass, ticket_price: d.ticket_price },
  };
  return [day, activity];
}

// Skiline (skiline.js): POST the export ZIP or its items.json as the raw body.
//   ?mode=preview&opts={...}   trips, days, every date's entries, what happens to each
//   ?mode=import&opts={...}    imports; safe to repeat
//   opts: { places: { tripId: place }, choices: { date: index | 'sum' }, skip: [dates] }
router.post('/skiline', async (req, res, next) => {
  const fs = require('fs');
  const path = require('path');
  const crypto = require('crypto');
  const { saveUpload, TMP_DIR } = require('./strava');
  const skiline = require('../skiline');
  let opts = {};
  try { opts = JSON.parse(String(req.query.opts || '{}')) || {}; } catch { return res.status(400).json({ error: 'opts must be JSON' }); }
  fs.mkdirSync(TMP_DIR, { recursive: true });
  const file = path.join(TMP_DIR, `skiline-${req.user.id}-${crypto.randomBytes(8).toString('hex')}.upload`);
  try {
    const size = await saveUpload(req, file, 512 * 1024 * 1024);
    if (!size) return res.status(400).json({ error: 'Empty upload', code: 'empty' });
    let source;
    try { source = skiline.readSkilineFile(file); } catch (e) { return res.status(400).json({ error: e.message, code: e.code || 'bad_file' }); }
    const o = { places: opts.places || {}, choices: opts.choices || {}, skip: Array.isArray(opts.skip) ? opts.skip : [] };
    if (req.query.mode === 'import') return res.json(skiline.importSkiline(req.user.id, source, o));
    res.json(skiline.preview(req.user.id, source, o.choices));
  } catch (e) {
    next(e);
  } finally {
    fs.rm(file, { force: true }, () => {});
  }
});

router.post('/xlsx', express.raw({ type: () => true, limit: '25mb' }), (req, res) => {
  if (!req.body?.length) return res.status(400).json({ error: 'Empty upload', code: 'empty' });
  let seasons;
  try {
    seasons = parseExcel(req.body);
  } catch (e) {
    return res.status(400).json({ error: e.message, code: 'bad_file' });
  }

  const existing = db.prepare(
    `SELECT d.*, (SELECT type FROM activities a WHERE a.day_id = d.id ORDER BY position LIMIT 1) AS type,
            (SELECT COUNT(*) FROM tracks t WHERE t.day_id = d.id) AS track_count
     FROM days d WHERE d.user_id = ? AND d.source = 'xlsx'`,
  ).all(req.user.id);
  const kept = existing.filter((d) => d.track_count > 0 || d.updated_at !== d.created_at);
  const keptKeys = new Set(kept.map(keyOf));
  const toInsert = [];
  let skipped = 0;
  for (const s of seasons) {
    for (const d of s.days) {
      if (keptKeys.has(keyOf(d))) { skipped++; continue; }
      toInsert.push(d);
    }
  }

  const report = {
    seasons: seasons.map((s) => ({
      season: s.season,
      entries: s.days.length,
      days: s.counted.days,
      resort: s.counted.resort,
      tours: s.counted.tours,
      vertical: s.counted.vertical,
      excelTotals: s.totals,
      warnings: s.warnings,
    })),
    previous: existing.length,
    keep: kept.length,
    insert: toInsert.length,
    skipped,
  };
  if (req.query.mode !== 'import') return res.json({ preview: true, ...report });

  db.transaction(() => {
    const keptIds = new Set(kept.map((d) => d.id));
    const del = db.prepare('DELETE FROM days WHERE id = ?');
    for (const d of existing) if (!keptIds.has(d.id)) del.run(d.id);
    for (const d of toInsert) {
      const [dayBody, actBody] = splitSkiRow(d);
      const day = store.normalizeDay(dayBody);
      day.source = 'xlsx';
      day.day_count = d.day_count;
      day.sort_key = d.sort_key;
      store.createDay(req.user.id, day, [store.normalizeActivity(actBody)]);
    }
  })();
  res.json({ preview: false, ...report });
});

// Empty workbook in the import format, with the FTT resorts and the user's
// saved crew as dropdowns. ?season=2026 -> sheet "2026-2027 Ski Season";
// default: the current season. ?lang=en for English texts (default German).
router.get('/template', (req, res) => {
  const now = new Date();
  const current = now.getMonth() >= 7 ? now.getFullYear() : now.getFullYear() - 1;
  const asked = Number(req.query.season);
  const start = Number.isInteger(asked) && asked >= 1990 && asked <= 2100 ? asked : current;
  const buf = buildTemplate(start, {
    resorts: FTT_RESORTS.map(([name]) => name),
    crew: crew.list(req.user.id).map((c) => c.name),
    lang: req.query.lang === 'en' ? 'en' : 'de',
  });
  res.set('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  const prefix = req.query.lang === 'en' ? 'Ski-Log-Template' : 'Ski-Log-Vorlage';
  res.set('Content-Disposition', `attachment; filename="${prefix}-${start}-${start + 1}.xlsx"`);
  res.send(buf);
});

/**
 * Everything of the user's, for a backup or a move: days with activities and
 * tracks. Written piece by piece: each track's points are copied as the JSON
 * text they are stored as, one track at a time – building it all in memory
 * took ~1 GB for 1000 tracks, more than a Raspberry Pi has.
 */
async function writeExport(userId, username, res) {
  const days = store.listDays(userId);
  const passes = db.prepare('SELECT season, name, price, family, members, day_price, valid_from, valid_to FROM season_passes WHERE user_id = ? ORDER BY season')
    .all(userId).map((p) => ({ ...p, family: p.family === 1, members: JSON.parse(p.members) }));
  const ids = db.prepare('SELECT id FROM tracks WHERE user_id = ? AND activity_id IS NOT NULL ORDER BY id').pluck().all(userId);
  const one = db.prepare('SELECT id, activity_id, day_id, filename, format, summary, points, start_time FROM tracks WHERE id = ? AND user_id = ?');
  const write = (s) => (res.write(s) ? null : new Promise((ok) => res.once('drain', ok)));
  res.set('Content-Type', 'application/json; charset=utf-8');
  let wait = write(`{"exportedAt":${JSON.stringify(new Date().toISOString())},"user":${JSON.stringify(username)},"days":${JSON.stringify(days)},"tracks":[`);
  let first = true;
  for (const id of ids) {
    if (wait) await wait;
    if (res.destroyed) return;
    const t = one.get(id, userId);
    if (!t) continue; // deleted meanwhile
    const head = JSON.stringify({ id: t.id, activity_id: t.activity_id, day_id: t.day_id, filename: t.filename, format: t.format }).slice(0, -1);
    wait = write(`${first ? '' : ','}${head},"summary":${t.summary},"points":${t.points},"start_time":${JSON.stringify(t.start_time)}}`);
    first = false;
  }
  if (wait) await wait;
  res.end(`],"passes":${JSON.stringify(passes)}}`);
}

router.get('/export', (req, res, next) => {
  res.set('Content-Disposition', `attachment; filename="outdoor-days-diary-${new Date().toISOString().slice(0, 10)}.json"`);
  writeExport(req.user.id, req.user.username, res).catch((e) => (res.headersSent ? res.destroy(e) : next(e)));
});

module.exports = router;
module.exports.splitSkiRow = splitSkiRow;
module.exports.writeExport = writeExport;
