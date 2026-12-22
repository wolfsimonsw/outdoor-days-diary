require('dotenv').config();
const path = require('path');
const express = require('express');

const { InputError } = require('./days-store');
const tracks = require('./routes/tracks');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

const VERSION = require('../package.json').version;
app.get('/health', (req, res) =>
  res.json({ ok: true, version: VERSION, revision: process.env.APP_REVISION || 'unknown' }),
);

// One static page (no build step) talking to the /api routes below with a
// bearer token; Leaflet is vendored under /vendor.
app.get('/', (req, res) => res.redirect('/app/'));
app.use('/app', express.static(path.join(__dirname, '..', 'public', 'app')));
app.use('/vendor', express.static(path.join(__dirname, '..', 'public', 'vendor'), { maxAge: '30d' }));
app.use('/brand', express.static(path.join(__dirname, '..', 'public', 'brand'), { maxAge: '7d' }));
app.get('/favicon.ico', (req, res) => res.redirect(301, '/brand/favicon.svg'));

app.use('/api/auth', require('./routes/auth'));
app.use('/api/users', require('./routes/users'));
app.use('/api/days', require('./routes/days'));
const strava = require('./routes/strava');

app.use('/api/import/strava', strava);
app.use('/api/import', require('./routes/import'));
app.use('/api/crew', require('./routes/crew').router);
app.use('/api/backups', require('./routes/backups'));
app.use('/api/tracks', tracks);
app.use('/api/training', require('./routes/training'));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

app.use((err, req, res, next) => {
  if (err instanceof InputError) return res.status(400).json({ error: err.message, code: 'invalid' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'File too large', code: 'too_large' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

tracks.cleanupUnattached();
require('./backup').init();
setInterval(() => { tracks.cleanupUnattached(); strava.cleanupUploads(); }, 3600 * 1000).unref();

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
app.listen(PORT, HOST, () => console.log(`Outdoor Days Diary ${VERSION} listening on http://${HOST}:${PORT}`));
