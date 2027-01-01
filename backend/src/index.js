require('dotenv').config();
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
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
// The place list for the suggestions (data/places.json, ~3 MB of JSON) goes
// out gzipped (~1.2 MB), compressed once on the first request. Clients that
// don't take gzip get the plain file from express.static below.
const PLACES_FILE = path.join(__dirname, '..', 'public', 'app', 'data', 'places.json');
let placesGz = null;
app.get('/app/data/places.json', (req, res, next) => {
  if (!req.acceptsEncodings('gzip')) return next();
  try {
    if (!placesGz) {
      const raw = fs.readFileSync(PLACES_FILE);
      placesGz = { body: zlib.gzipSync(raw, { level: 9 }), etag: `"places-${crypto.createHash('sha1').update(raw).digest('hex').slice(0, 16)}"` };
    }
  } catch {
    return next();
  }
  res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding', ETag: placesGz.etag, 'Cache-Control': 'no-cache' });
  if (req.fresh) return res.status(304).end();
  res.send(placesGz.body);
});
app.use('/app', express.static(path.join(__dirname, '..', 'public', 'app')));
app.use('/vendor', express.static(path.join(__dirname, '..', 'public', 'vendor'), { maxAge: '30d' }));
app.use('/brand', express.static(path.join(__dirname, '..', 'public', 'brand'), { maxAge: '7d' }));
app.get('/favicon.ico', (req, res) => res.redirect(301, '/brand/favicon.svg'));

// Bigger JSON answers go out gzipped (the day list: 2.6 MB -> ~120 KB): level 3,
// compressed in libuv's thread pool, so the event loop stays free on a Pi.
app.use('/api', (req, res, next) => {
  if (!req.acceptsEncodings('gzip')) return next();
  const json = res.json.bind(res);
  res.json = (body) => {
    const text = JSON.stringify(body);
    if (text === undefined || text.length < 16384) return json(body);
    zlib.gzip(text, { level: 3 }, (err, gz) => {
      if (res.headersSent) return;
      if (err) { res.type('json').send(text); return; }
      res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
      res.send(gz);
    });
    return res;
  };
  next();
});

app.use('/api/auth', require('./routes/auth'));
app.use('/api/users', require('./routes/users'));
app.use('/api/days', require('./routes/days'));
const strava = require('./routes/strava');

app.use('/api/import/strava', strava);
app.use('/api/import/files', require('./routes/files'));
app.use('/api/dives', require('./routes/dives')); // dive logs: import + depth profiles (dive-import.js)
app.use('/api/garmin', require('./routes/garmin'));
app.use('/api/import', require('./routes/import'));
app.use('/api/crew', require('./routes/crew').router);
app.use('/api/milestones', require('./routes/milestones').router);
app.use('/api/immich', require('./routes/immich'));
app.use('/api/gear', require('./routes/gear'));
app.use('/api/passes', require('./routes/passes'));
app.use('/api/backups', require('./routes/backups'));
app.use('/api/tracks', tracks);
app.use('/api/training', require('./routes/training'));
// API keys (api-keys.js): managed with a session; /api/v1 is the read API that takes only keys
app.use('/api/api-keys', require('./routes/api-keys'));
app.use('/api/v1', require('./routes/api-v1'));
app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));

app.use((err, req, res, next) => {
  if (err instanceof InputError) return res.status(400).json({ error: err.message, code: 'invalid' });
  if (err.httpStatus) return res.status(err.httpStatus).json({ error: err.message, code: err.code });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'File too large', code: 'too_large' });
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Invalid JSON' });
  console.error(err);
  res.status(500).json({ error: 'Internal server error' });
});

tracks.cleanupUnattached();
// data of imports before 1.0.11: 0°/0° tracks, Sports Tracker GPX twins
try { const repair = require('./repair'); repair.repairNullIsland(); repair.repairGpxTwins(); repair.repairLiftDistance(); repair.repairTourPlaces(); } catch (e) { console.error('[repair]', e); }
require('./backup').init();
setInterval(() => { tracks.cleanupUnattached(); strava.cleanupUploads(); }, 3600 * 1000).unref();
// Garmin sync: every 15 minutes look for accounts whose last run is older
// than GARMIN_SYNC_HOURS (first look a minute after the start).
const garmin = require('./garmin');
const garminTick = () => garmin.syncDue().catch((e) => console.error('[garmin]', e));
setTimeout(garminTick, 60 * 1000).unref();
setInterval(garminTick, 15 * 60 * 1000).unref();

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
app.listen(PORT, HOST, () => console.log(`Outdoor Days Diary ${VERSION} listening on http://${HOST}:${PORT}`));
