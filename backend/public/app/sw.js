/* Service worker: makes the app installable and usable offline.
   - App files (/app, /vendor, /brand): network first, the last copy when
     offline – there is no build step, so a cached copy must never win
     over a new version.
   - GET /api/days, /api/training, /api/crew, /api/gear, /api/passes, /api/milestones, /health: network first, the
     last answer when offline (read-only). Cleared on logout (message
     'logout' from the page). Everything else goes straight to the network.
   - Map tiles are not cached (they belong to the providers).
   - Immich pictures and videos (/api/immich/assets/…) never pass the worker:
     a video is many Range requests, and each one waiting for the worker adds
     a delay. Browsers with static routing (Chrome/Edge 123+) skip the worker
     for them entirely; the others get no answer from the fetch handler below,
     so they go to the network unchanged. */
const SHELL = 'odd-shell-v1';
const DATA = 'odd-data-v1';
const PRECACHE = ['/app/', '/app/app.css', '/app/sports.js', '/app/i18n.js', '/app/lib.js', '/app/charts.js', '/app/maps.js',
  '/app/training.js', '/app/gear.js', '/app/passes.js', '/app/costs.js', '/app/family.js', '/app/milestones-data.js', '/app/milestones.js', '/app/immich.js', '/app/api-keys.js', '/app/divelog.js', '/app/app.js', '/app/ftt-resorts.js', '/app/gear-kinds.js', '/app/manifest.webmanifest', '/brand/icon.svg', '/brand/favicon.svg',
  '/brand/icon-192.png', '/vendor/leaflet/leaflet.js', '/vendor/leaflet/leaflet.css'];
const DATA_PATHS = [/^\/api\/auth\/me$/, /^\/api\/days$/, /^\/api\/training$/, /^\/api\/crew$/, /^\/api\/gear$/, /^\/api\/passes$/, /^\/api\/milestones$/, /^\/health$/];

self.addEventListener('install', (e) => {
  if (e.addRoutes) {
    try {
      e.addRoutes({ condition: { urlPattern: '/api/immich/assets/*' }, source: 'network' }).catch(() => {});
    } catch { /* an older form of the API: the fetch handler leaves them alone anyway */ }
  }
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(PRECACHE)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== DATA).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('message', (e) => {
  if (e.data === 'logout') e.waitUntil(caches.delete(DATA));
});

async function networkFirst(req, cacheName, key = req) {
  const cache = await caches.open(cacheName);
  try {
    const res = await fetch(req);
    if (res.ok) cache.put(key, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(key);
    if (hit) return hit;
    throw err;
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/immich/')) return; // media and Range requests: straight to the network
  if (DATA_PATHS.some((r) => r.test(url.pathname))) {
    // one entry per path (the query only carries the time zone)
    e.respondWith(networkFirst(req, DATA, new Request(url.origin + url.pathname)));
    return;
  }
  if (/^\/(app|vendor|brand)\//.test(url.pathname) || url.pathname === '/app') {
    e.respondWith(networkFirst(req, SHELL, url.pathname === '/app/index.html' ? '/app/' : req));
  }
});
