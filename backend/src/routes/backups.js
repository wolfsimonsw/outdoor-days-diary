const crypto = require('crypto');
const fsp = require('fs/promises');
const express = require('express');
const backup = require('../backup');
const { requireAuth, requireAdmin, bearerToken } = require('../auth');
// Admin only.

const router = express.Router();

// ---- Download tickets ----
// An archive can be gigabytes, so the admin page can't fetch() it into
// memory with the Authorization header; the browser has to download it
// itself, from a plain link. A ticket is random, valid for one archive and a few minutes, kept in memory,
// and stands in for the admin session that asked — the download still goes
// through requireAuth + requireAdmin, so logging out ends it. The session
// token itself never goes into a URL.
const TICKET_TTL_MS = 5 * 60 * 1000;
const tickets = new Map(); // ticket -> { token, name, expires }

router.get('/:name/download', (req, res, next) => {
  const ticket = typeof req.query.ticket === 'string' ? tickets.get(req.query.ticket) : null;
  if (ticket && ticket.name === req.params.name && ticket.expires > Date.now()) {
    req.headers.authorization = 'Bearer ' + ticket.token;
  }
  next();
});

// Everything here is admin-only: an archive holds every account's ski log,
// password hash and open login sessions.
router.use(requireAuth, requireAdmin);

router.get('/', async (req, res, next) => {
  try {
    res.json(await backup.status());
  } catch (e) {
    next(e);
  }
});

// The on/off switch for the built-in backup ({ enabled: bool }).
router.put('/settings', async (req, res, next) => {
  if (typeof req.body?.enabled !== 'boolean') return res.status(400).json({ error: 'enabled must be true or false' });
  if (!backup.available) return res.status(409).json({ error: 'Backups are not set up on this server (BACKUP_DIR)' });
  try {
    backup.setEnabled(req.body.enabled);
    res.json(await backup.status());
  } catch (e) {
    next(e);
  }
});

// "Jetzt sichern". Runs in the background; the page polls GET / for the result.
router.post('/', (req, res) => {
  if (!backup.available) return res.status(409).json({ error: 'Backups are not set up on this server (BACKUP_DIR)' });
  if (!backup.isEnabled()) return res.status(409).json({ error: 'Backups are switched off — switch them on first' });
  if (!backup.start('manual')) return res.status(409).json({ error: 'A backup is already running' });
  res.status(202).json({ started: true });
});

// "Backup herunterladen": a fresh archive straight to the browser, also
// without BACKUP_DIR. Same ticket scheme, with the reserved name "now".
function newTicket(req, name) {
  const now = Date.now();
  for (const [t, v] of tickets) if (v.expires <= now) tickets.delete(t);
  const ticket = crypto.randomBytes(24).toString('hex');
  tickets.set(ticket, { token: bearerToken(req), name, expires: now + TICKET_TTL_MS });
  return ticket;
}

router.post('/now/download-ticket', (req, res) => {
  res.json({ url: `/api/backups/now/download?ticket=${newTicket(req, 'now')}` });
});

router.get('/now/download', async (req, res) => {
  const name = backup.archiveName();
  res.set({
    'Content-Type': 'application/x-tar',
    'Content-Disposition': `attachment; filename="${name}"`,
    'Cache-Control': 'no-store',
  });
  try {
    await backup.streamArchive(res);
    console.log(`[backup] ${req.user.username} downloaded ${name}`);
  } catch (e) {
    console.warn(`[backup] download ${name} broke off: ${e.message}`);
    if (!res.headersSent) res.status(500).json({ error: 'Could not build the backup' });
    else res.destroy();
  }
});

router.post('/:name/download-ticket', async (req, res) => {
  const file = backup.archivePath(req.params.name);
  if (!file || !(await exists(file))) return res.status(404).json({ error: 'Not found' });
  res.json({ url: `/api/backups/${encodeURIComponent(req.params.name)}/download?ticket=${newTicket(req, req.params.name)}` });
});

router.get('/:name/download', async (req, res) => {
  const file = backup.archivePath(req.params.name);
  if (!file || !(await exists(file))) return res.status(404).json({ error: 'Not found' });
  res.set('Cache-Control', 'no-store');
  res.download(file, req.params.name, { dotfiles: 'allow' }, (err) => {
    if (err && !res.headersSent) res.status(500).json({ error: 'Could not read the archive' });
  });
});

router.delete('/:name', async (req, res) => {
  const file = backup.archivePath(req.params.name);
  if (!file || !(await exists(file))) return res.status(404).json({ error: 'Not found' });
  try {
    await fsp.rm(file, { force: true });
  } catch (e) {
    return res.status(500).json({ error: `Could not delete it: ${e.message}` });
  }
  res.status(204).end();
});

async function exists(file) {
  try {
    return (await fsp.stat(file)).isFile();
  } catch {
    return false;
  }
}

module.exports = router;
