// The user's Garmin sync (see garmin.js):
//   GET    /api/garmin          status (the key itself is never sent back)
//   PUT    /api/garmin          { apiKey?, since, includeIndoor, enabled } – a new key
//                               is checked with Garmin before it is saved
//   POST   /api/garmin/sync     starts a run in the background -> status
//   POST   /api/garmin/reset    forget which activities were looked at (look again from since)
//   DELETE /api/garmin          remove key and settings
const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../auth');
const garmin = require('../garmin');

const router = express.Router();
router.use(requireAuth);

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

router.get('/', (req, res) => res.json(garmin.status(req.user.id)));

router.put('/', express.json(), async (req, res, next) => {
  try {
    const b = req.body || {};
    const userId = req.user.id;
    const row = db.prepare('SELECT * FROM garmin_sync WHERE user_id = ?').get(userId);
    const apiKey = typeof b.apiKey === 'string' ? b.apiKey.trim() : '';
    if (!row && !apiKey) return res.status(400).json({ error: 'API key missing', code: 'invalid' });
    if (apiKey && (apiKey.length > 4096 || /\s/.test(apiKey))) return res.status(400).json({ error: 'Invalid API key', code: 'invalid' });
    const since = b.since === undefined && row ? row.since : String(b.since || '');
    if (!DATE_RE.test(since) || Number.isNaN(Date.parse(since)) || since > new Date().toISOString().slice(0, 10)) {
      return res.status(400).json({ error: 'Invalid start date', code: 'invalid' });
    }
    if (apiKey) {
      try {
        await garmin.checkKey(userId, apiKey);
      } catch (e) {
        if (e instanceof garmin.GarminError) {
          return res.status(e.code === 'auth' ? 400 : 502).json({ error: e.message, code: `garmin_${e.code}` });
        }
        throw e;
      }
    }
    const includeIndoor = b.includeIndoor === undefined && row ? row.include_indoor : (b.includeIndoor ? 1 : 0);
    const enabled = b.enabled === undefined && row ? row.enabled : (b.enabled === false ? 0 : 1);
    if (!row) {
      db.prepare('INSERT INTO garmin_sync (user_id, api_key, since, include_indoor, enabled) VALUES (?, ?, ?, ?, ?)')
        .run(userId, apiKey, since, includeIndoor, enabled);
    } else {
      // an earlier start date: look at the older activities too
      const syncedUntil = since < row.since ? null : row.synced_until;
      db.prepare('UPDATE garmin_sync SET api_key = ?, since = ?, include_indoor = ?, enabled = ?, synced_until = ?, last_error = CASE WHEN ? THEN NULL ELSE last_error END WHERE user_id = ?')
        .run(apiKey || row.api_key, since, includeIndoor, enabled, syncedUntil, apiKey ? 1 : 0, userId);
      if (apiKey) garmin.forget(userId);
    }
    res.json(garmin.status(userId));
  } catch (e) { next(e); }
});

router.post('/sync', (req, res) => {
  const st = garmin.status(req.user.id);
  if (!st.configured) return res.status(400).json({ error: 'Garmin sync is not set up', code: 'not_configured' });
  if (!st.running) garmin.syncUser(req.user.id).catch((e) => console.error('[garmin]', e));
  res.status(202).json(garmin.status(req.user.id));
});

router.post('/reset', (req, res) => {
  if (garmin.isRunning(req.user.id)) return res.status(409).json({ error: 'Sync running', code: 'running' });
  db.prepare('DELETE FROM garmin_seen WHERE user_id = ?').run(req.user.id);
  db.prepare('UPDATE garmin_sync SET synced_until = NULL WHERE user_id = ?').run(req.user.id);
  res.json(garmin.status(req.user.id));
});

router.delete('/', (req, res) => {
  if (garmin.isRunning(req.user.id)) return res.status(409).json({ error: 'Sync running', code: 'running' });
  db.prepare('DELETE FROM garmin_seen WHERE user_id = ?').run(req.user.id);
  db.prepare('DELETE FROM garmin_sync WHERE user_id = ?').run(req.user.id);
  garmin.forget(req.user.id);
  res.json(garmin.status(req.user.id));
});

module.exports = router;
