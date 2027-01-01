// Dive logs (dive-import.js).
//   POST /api/dives/import?mode=preview|import&tz=…&name=…&opts={skip:[keys]}
//        raw body = a UDDF / Subsurface XML / FIT file or a ZIP of them, streamed
//        to disk (saveUpload: size limit, free space); stateless – the browser
//        sends the file again to import
//   GET  /api/dives/profiles?ids=1,2   depth profiles of those activities (≤ 50)
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { requireAuth } = require('../auth');
const { saveUpload, TMP_DIR } = require('./strava');
const dives = require('../dive-import');

const router = express.Router();
router.use(requireAuth);

const MAX_UPLOAD = 512 * 1024 * 1024;

router.post('/import', async (req, res, next) => {
  let opts = {};
  try { opts = JSON.parse(String(req.query.opts || '{}')) || {}; } catch { return res.status(400).json({ error: 'opts must be JSON' }); }
  const tz = Number.isFinite(Number(req.query.tz)) ? Number(req.query.tz) : 0;
  fs.mkdirSync(TMP_DIR, { recursive: true });
  const file = path.join(TMP_DIR, `dives-${req.user.id}-${crypto.randomBytes(8).toString('hex')}.upload`);
  try {
    const size = await saveUpload(req, file, MAX_UPLOAD);
    if (!size) return res.status(400).json({ error: 'Empty upload', code: 'empty' });
    let source;
    try { source = await dives.readDiveFile(file, { tz, name: String(req.query.name || '').slice(0, 200) }); } catch (e) {
      return res.status(400).json({ error: e.message, code: 'bad_file' });
    }
    if (req.query.mode !== 'import') return res.json(dives.preview(req.user.id, source, { tz }));
    const done = await dives.importDives(req.user.id, source, { tz, skip: Array.isArray(opts.skip) ? opts.skip.map(String) : [] });
    res.json(done);
  } catch (e) {
    next(e);
  } finally {
    fs.rm(file, { force: true }, () => {});
  }
});

router.get('/profiles', (req, res) => {
  const ids = String(req.query.ids || '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
  res.json(dives.profilesFor(req.user.id, [...new Set(ids)]));
});

module.exports = router;
