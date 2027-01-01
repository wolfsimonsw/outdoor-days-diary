/* Maps (Leaflet, vendored): the overview map of all days and tracks, the
   track map + elevation profile in a day's detail, and the pin picker in the
   form. Tiles come straight from the providers to the browser. */
'use strict';

const LAYER_KEY = 'odd_layer';
const SNOW_KEY = 'odd_pistes';

/* Base layers keyed by a fixed id (the German name, also what localStorage
   keeps); the layer switcher shows t(id). */
function baseLayers() {
  const osmAttr = t('&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>-Mitwirkende');
  return {
    Topo: L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', {
      maxZoom: 17, subdomains: 'abc', attribution: `${osmAttr}, SRTM | ${t('Darstellung')}: &copy; <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)`,
    }),
    'basemap.at': L.tileLayer('https://mapsneu.wien.gv.at/basemap/geolandbasemap/normal/google3857/{z}/{y}/{x}.png', {
      maxZoom: 19, attribution: t('Grundkarte: <a href="https://basemap.at">basemap.at</a> (nur Österreich)'),
    }),
    'Orthofoto AT': L.tileLayer('https://mapsneu.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/{z}/{y}/{x}.jpeg', {
      maxZoom: 19, attribution: t('Orthofoto: <a href="https://basemap.at">basemap.at</a> (nur Österreich)'),
    }),
    Satellit: L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
      maxZoom: 19, attribution: t('Bilder &copy; Esri, Maxar, Earthstar Geographics'),
    }),
    Standard: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: osmAttr }),
  };
}
function pisteLayer() {
  return L.tileLayer('https://tiles.opensnowmap.org/pistes/{z}/{x}/{y}.png', {
    maxZoom: 18, attribution: t('Pisten: <a href="https://www.opensnowmap.org">OpenSnowMap</a>'), opacity: 0.9,
  });
}

/** Creates a map with the remembered base layer, layer switcher and piste overlay. */
function makeMap(el, opts = {}) {
  const map = L.map(el, { zoomControl: false, attributionControl: true, ...opts });
  L.control.zoom({ position: opts.zoomPosition || 'topleft' }).addTo(map);
  const bases = baseLayers();
  const layerKey = opts.layerKey || LAYER_KEY;
  const saved = localStorage.getItem(layerKey);
  const chosen = bases[saved] ? saved : (opts.defaultLayer || 'Topo');
  bases[chosen].addTo(map);
  const pistes = pisteLayer();
  if (localStorage.getItem(SNOW_KEY) === '1') pistes.addTo(map);
  const shown = Object.fromEntries(Object.entries(bases).map(([id, layer]) => [t(id), layer]));
  L.control.layers(shown, { [t('Pisten (OpenSnowMap)')]: pistes }, { position: 'topright' }).addTo(map);
  map.on('baselayerchange', (e) => localStorage.setItem(layerKey, Object.keys(bases).find((id) => bases[id] === e.layer) || e.name));
  map.on('overlayadd', () => localStorage.setItem(SNOW_KEY, '1'));
  map.on('overlayremove', () => localStorage.setItem(SNOW_KEY, '0'));
  L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);
  return map;
}

/** Fits a map to its box once the box is laid out – unless the map was
    removed meanwhile (a view drawn twice in a row), where Leaflet would throw. */
function sizeSoon(map) {
  let gone = false;
  map.once('unload', () => { gone = true; });
  setTimeout(() => { if (!gone) map.invalidateSize(); }, 60);
}

const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
/** Leaflet draws on canvas/SVG attributes: turn "var(--x)" into its value. */
const resolveColor = (c) => (String(c).startsWith('var(') ? cssVar(c.slice(4, -1)) : c);

function casedLine(points, color, weight = 3.5) {
  return L.featureGroup([
    L.polyline(points, { color: '#ffffff', weight: weight + 3, opacity: 0.85, lineJoin: 'round', interactive: false }),
    L.polyline(points, { color, weight, opacity: 1, lineJoin: 'round' }),
  ]);
}

/** Round pin with the number of days; parts [{ value, color }] split it as a pie. */
function countPin(count, parts) {
  const size = Math.round(Math.min(44, 18 + Math.sqrt(count) * 5));
  const shown = parts.filter((p) => p.value > 0);
  const total = shown.reduce((a, p) => a + p.value, 0) || 1;
  let acc = 0;
  const bg = shown.length <= 1 ? (shown[0]?.color || 'var(--accent)')
    : `conic-gradient(${shown.map((p) => { const a = acc; acc += (p.value / total) * 100; return `${p.color} ${a.toFixed(1)}% ${acc.toFixed(1)}%`; }).join(', ')})`;
  return L.divIcon({
    className: '',
    iconSize: [size, size],
    html: `<div style="width:${size}px;height:${size}px;border-radius:50%;background:${bg};border:2.5px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;color:#fff;font-weight:750;font-size:${size > 26 ? 12.5 : 11}px;text-shadow:0 1px 2px rgba(0,0,0,.4);font-family:var(--font)">${count > 1 ? count : ''}</div>`,
  });
}

function dayLinkHtml(d, color) {
  return `<a href="#/day/${d.id}"><i class="swatch" style="background:${color}"></i><span>${esc(fmtDayDate(d, { long: false, weekday: false }))} · ${esc(d.acts.map(actLabel).join(' + '))}</span>${d.vertical ? `<span class="muted">${fmtInt(d.vertical)} ${t('hm')}</span>` : ''}</a>`;
}

/* ---------------- overview map ---------------- */
const BigMap = {
  map: null,
  async mount(el, days, { previews, cats, sport, days: allDays }) {
    const catColor = new Map(cats.map((c) => [c.key, c.color]));
    const colorOf = (d) => catColor.get(d.cat) || 'var(--accent)';
    this.destroy();
    const map = makeMap(el, { zoomPosition: 'topright', layerKey: 'odd_layer_overview', defaultLayer: 'Standard' });
    this.map = map;
    map.setView([47.26, 11.39], 9); // a view must exist before polylines are added
    const bounds = [];

    // pins: one per place (rounded coordinates), sized by number of days
    const groups = new Map();
    for (const d of days) {
      if (d.lat == null) continue;
      const k = `${d.lat.toFixed(3)},${d.lon.toFixed(3)}`;
      if (!groups.has(k)) groups.set(k, { lat: d.lat, lon: d.lon, days: [] });
      groups.get(k).days.push(d);
    }
    const pinLayer = L.layerGroup().addTo(map);
    for (const g of groups.values()) {
      const n = g.days.reduce((a, d) => a + (d.day_count || 1), 0);
      const parts = cats.map((c) => ({ value: g.days.filter((d) => d.cat === c.key).reduce((a, d) => a + (d.day_count || 1), 0), color: c.color, label: c.label }));
      const names = [...new Set(g.days.map((d) => d.location).filter(Boolean))];
      const approx = g.days.every((d) => d.coord_source === 'approx');
      const sorted = [...g.days].sort(byDateDesc);
      const m = L.marker([g.lat, g.lon], { icon: countPin(n, parts), riseOnHover: true }).addTo(pinLayer);
      m.bindTooltip(`${esc(names.slice(0, 2).join(' · '))}${names.length > 2 ? ' …' : ''} · ${n}`, { direction: 'top', offset: [0, -14], className: 'pin-label' });
      m.bindPopup(`<b>${esc(names.join(' · ') || t('Ohne Ortsname'))}</b><div class="muted">${tn(n, '{n} Tag', '{n} Tage')}${parts.filter((p) => p.value).length > 1 ? ` · ${parts.filter((p) => p.value).map((p) => `${esc(p.label)} ${p.value}`).join(' · ')}` : ''}${approx ? ` · ${t('ungefähre Position')}` : ''}</div><div class="popup-days">${sorted.map((d) => dayLinkHtml(d, colorOf(d))).join('')}</div>`, { maxWidth: 300 });
      bounds.push([g.lat, g.lon]);
    }

    // tracks
    const byId = new Map((allDays || days).map((d) => [d.id, d]));
    const trackLayer = L.layerGroup().addTo(map);
    for (const p of previews) {
      const d = byId.get(p.day_id);
      if (!d) continue;
      const line = casedLine(p.preview, resolveColor(catColor.get(sport === 'all' ? p.sport : p.type) || 'var(--accent)'), 3).addTo(trackLayer);
      line.bindPopup(`<b>${esc(d.location || actLabel(p))}</b><div class="muted">${esc(fmtDayDate(d))}</div><div class="popup-days">${dayLinkHtml(d, colorOf(d))}</div>`);
      line.on('mouseover', () => line.getLayers()[1].setStyle({ weight: 5 }));
      line.on('mouseout', () => line.getLayers()[1].setStyle({ weight: 3 }));
      p.preview.forEach((pt) => bounds.push(pt));
    }
    // No animation: the view is rebuilt when previews arrive or a filter
    // changes, and removing a map mid-zoom makes Leaflet throw
    // (_onZoomTransitionEnd on a removed pane).
    if (bounds.length) map.fitBounds(bounds, { padding: [40, 40], maxZoom: 12, animate: false });
    else map.setView([47.26, 11.39], 9, { animate: false });
    this.pinLayer = pinLayer;
    this.trackLayer = trackLayer;
    setTimeout(() => map.invalidateSize(), 50);
    return map;
  },
  flyTo(lat, lon) { this.map?.flyTo([lat, lon], 13, { duration: 0.8 }); },
  destroy() { if (this.map) { this.map.stop(); this.map.remove(); this.map = null; } },
};

/* ---------------- day map + elevation profile ---------------- */
/** tracks: full tracks (with points), each with .act = its activity. */
function mountDayMap(el, day, tracks) {
  const map = makeMap(el, { scrollWheelZoom: false });
  const firstAct = tracks[0]?.act || day.activities[0];
  const color = resolveColor(actColor(firstAct));
  const bounds = [];
  // Leaflet needs a view before polylines are added.
  for (const tr of tracks) for (const p of tr.points) bounds.push([p[0], p[1]]);
  if (bounds.length) map.fitBounds(bounds, { padding: [24, 24] });
  else if (day.lat != null) map.setView([day.lat, day.lon], day.coord_source === "approx" ? 12 : 13);
  else map.setView([47.26, 11.39], 9);
  let cursor = null;
  const allPts = [];
  for (const tr of tracks) {
    const pts = tr.points.map((p) => [p[0], p[1]]);
    const trColor = resolveColor(actColor(tr.act || firstAct));
    casedLine(pts, trColor, 4).addTo(map);
    allPts.push(...tr.points);
    const s = tr.points[0];
    L.circleMarker([s[0], s[1]], { radius: 7, color: '#fff', weight: 2.5, fillColor: cssVar('--good'), fillOpacity: 1 }).addTo(map).bindTooltip(t('Start'));
    const e = tr.points[tr.points.length - 1];
    L.circleMarker([e[0], e[1]], { radius: 6, color: '#fff', weight: 2.5, fillColor: cssVar('--danger'), fillOpacity: 1 }).addTo(map).bindTooltip(t('Ende'));
    if (tr.summit_lat != null && typeDef((tr.act || firstAct).sport, (tr.act || firstAct).type).summit) {
      L.marker([tr.summit_lat, tr.summit_lon], {
        icon: L.divIcon({ className: 'summit-icon', iconSize: [30, 30], html: `<div style="width:30px;height:30px;border-radius:50%;background:${trColor};border:2.5px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.35);display:flex;align-items:center;justify-content:center;color:#fff">${icon('peak').replace('<svg', '<svg width="16" height="16"')}</div>` }),
      }).addTo(map).bindTooltip(`${t('Höchster Punkt')} · ${fmtInt(tr.max_ele)} m`, { direction: 'top', offset: [0, -14] });
    }
  }
  if (!tracks.length && day.lat != null) {
    // a pin per activity position (place is per activity); the day's own as a fallback
    const spots = new Map();
    for (const a of day.activities) if (a.lat != null && a.lon != null) spots.set(`${a.lat.toFixed(4)},${a.lon.toFixed(4)}`, a);
    const pins = spots.size ? [...spots.values()] : [{ ...firstAct, lat: day.lat, lon: day.lon, coord_source: day.coord_source }];
    for (const p of pins) {
      if (p.coord_source === 'approx') L.circle([p.lat, p.lon], { radius: 1500, color: resolveColor(actColor(p)), weight: 1.5, dashArray: '5 5', fillOpacity: 0.08 }).addTo(map);
      const m = L.marker([p.lat, p.lon], { icon: countPin(1, [{ value: 1, color: actColor(p) }]) }).addTo(map);
      if (p.location) m.bindTooltip(p.location, { direction: 'top', offset: [0, -14] });
    }
    if (pins.length > 1) map.fitBounds(pins.map((p) => [p.lat, p.lon]), { padding: [36, 36], maxZoom: 13, animate: false }); // no zoom animation: the view may close before it ends
  }
  // map points of the activities (put-in / take-out …): a labelled dot each
  const spots = [];
  for (const a of day.activities) {
    for (const f of sportDef(a.sport).fields) {
      if (f.kind !== 'point' || (f.types && !f.types.includes(a.type))) continue;
      const p = parsePoint(a.details?.[f.key]);
      if (p) spots.push({ p, a, label: L10N(f.label) });
    }
  }
  for (const s of spots) {
    L.marker(s.p, { icon: L.divIcon({ className: 'map-flag-icon', iconSize: null, html: `<span class="map-flag" style="--c:${resolveColor(actColor(s.a))}">${esc(s.label)}</span>` }), zIndexOffset: 500 })
      .addTo(map).bindTooltip(`${esc(s.label)} · ${esc(actLabel(s.a))}`, { direction: 'top', offset: [0, -12] });
  }
  if (spots.length) map.fitBounds([...bounds, ...spots.map((s) => s.p), ...(bounds.length || day.lat == null ? [] : [[day.lat, day.lon]])], { padding: [36, 36], maxZoom: 14, animate: false });
  sizeSoon(map);
  return {
    map,
    setCursor(p) {
      if (!p) { if (cursor) { cursor.remove(); cursor = null; } return; }
      if (!cursor) cursor = L.circleMarker([p[0], p[1]], { radius: 7, color: '#fff', weight: 3, fillColor: color, fillOpacity: 1 }).addTo(map);
      else cursor.setLatLng([p[0], p[1]]);
    },
    panTo(p) { if (!map.getBounds().contains([p[0], p[1]])) map.panTo([p[0], p[1]], { animate: true }); },
    destroy() { map.remove(); },
  };
}

/** Elevation over distance; hovering moves a marker on the map; play replays the track. */
function mountProfile(el, track, mapCtl, color = 'var(--accent)') {
  const pts = track.points.filter((p) => p[2] !== null);
  if (pts.length < 2) { el.innerHTML = `<p class="muted small">${t('Dieser Track hat keine Höhendaten.')}</p>`; return { destroy() {} }; }
  el.innerHTML = `<div class="profile-tools">
      <button class="btn sm" type="button" data-play>${icon('play')}<span>${t('Abspielen')}</span></button>
      <span class="profile-readout" data-readout>${matchMedia('(hover: none)').matches ? t('Tippe aufs Profil oder wisch darüber') : t('Fahr mit der Maus über das Profil')}</span>
    </div><div class="chart profile"><svg></svg></div>`;
  const svg = el.querySelector('.profile svg');
  const readout = el.querySelector('[data-readout]');
  const playBtn = el.querySelector('[data-play]');
  let W = 600; const H = 170;
  const m = { l: 44, r: 8, t: 10, b: 28 };
  const maxD = pts[pts.length - 1][5] || 1;
  const eles = pts.map((p) => p[2]);
  const lo = Math.floor(Math.min(...eles) / 100) * 100;
  const hiRaw = Math.max(...eles);
  const step = niceStep(hiRaw - lo, 3);
  const hi = Math.ceil(hiRaw / step) * step;
  let x; let y;
  const draw = () => {
    W = Math.max(280, el.clientWidth);
    const pw = W - m.l - m.r; const ph = H - m.t - m.b;
    x = (d) => m.l + (d / maxD) * pw;
    y = (e) => m.t + ph - ((e - lo) / (hi - lo || 1)) * ph;
    let s = '';
    for (let v = lo; v <= hi + 1e-9; v += step) {
      const yy = Math.round(y(v)) + 0.5;
      s += `<g class="tick"><line class="${v === lo ? 'baseline' : 'grid-line'}" x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}"/><text x="${m.l - 6}" y="${yy + 4}" text-anchor="end">${fmtInt(v)}</text></g>`;
    }
    const kmStep = niceStep(maxD / 1000, 5);
    for (let k = 0; k <= maxD / 1000 + 1e-9; k += kmStep) s += `<text x="${x(k * 1000)}" y="${H - 4}" text-anchor="${k === 0 ? "start" : "middle"}">${fmt1(k).replace(/[.,]0$/, '')} km</text>`;
    const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p[5]).toFixed(1)},${y(p[2]).toFixed(1)}`).join('');
    s += `<path d="${line}L${x(maxD)},${y(lo)}L${x(0)},${y(lo)}Z" fill="${color}" opacity="0.12"/>`;
    s += `<path d="${line}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round"/>`;
    s += `<line data-x x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}" stroke="var(--text-2)" stroke-width="1" opacity="0"/>`;
    s += `<circle data-dot r="5" fill="${color}" stroke="var(--surface)" stroke-width="2" opacity="0"/>`;
    s += `<rect x="${m.l}" y="${m.t}" width="${pw}" height="${ph}" fill="transparent" data-hit/>`;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = s;
  };
  draw();
  const fmtTime = (sec) => (sec == null ? '' : ` · ${fmtDuration(sec)}`);
  const show = (i) => {
    const p = pts[i];
    const lx = svg.querySelector('[data-x]'); const dot = svg.querySelector('[data-dot]');
    lx.setAttribute('x1', x(p[5])); lx.setAttribute('x2', x(p[5])); lx.setAttribute('opacity', 1);
    dot.setAttribute('cx', x(p[5])); dot.setAttribute('cy', y(p[2])); dot.setAttribute('opacity', 1);
    readout.textContent = `${fmtInt(p[2])} m · ${fmt1(p[5] / 1000)} km${fmtTime(p[3])}${p[4] ? ` · ♥ ${p[4]}` : ''}`;
    mapCtl?.setCursor(p);
  };
  const indexAt = (clientX) => {
    const r = svg.getBoundingClientRect();
    const d = ((((clientX - r.left) / r.width) * W - m.l) / (W - m.l - m.r)) * maxD;
    let a = 0; let b = pts.length - 1;
    while (b - a > 1) { const mid = (a + b) >> 1; if (pts[mid][5] < d) a = mid; else b = mid; }
    return Math.abs(pts[a][5] - d) < Math.abs(pts[b][5] - d) ? a : b;
  };
  svg.addEventListener('pointermove', (e) => { if (!playing) show(indexAt(e.clientX)); });
  svg.addEventListener('pointerdown', (e) => { if (!playing) show(indexAt(e.clientX)); });
  svg.addEventListener('pointerleave', () => {
    if (playing) return;
    svg.querySelector('[data-x]')?.setAttribute('opacity', 0);
    svg.querySelector('[data-dot]')?.setAttribute('opacity', 0);
    mapCtl?.setCursor(null);
  });
  // replay: ~20 s for the whole track, regardless of its length
  let playing = false; let raf = 0;
  const stop = () => { playing = false; cancelAnimationFrame(raf); playBtn.innerHTML = `${icon('play')}<span>${t('Abspielen')}</span>`; };
  playBtn.addEventListener('click', () => {
    if (playing) { stop(); return; }
    playing = true;
    playBtn.innerHTML = `${icon('pause')}<span>${t('Stopp')}</span>`;
    const t0 = performance.now(); const dur = 20000;
    const tick = (now) => {
      const f = Math.min(1, (now - t0) / dur);
      const i = Math.round(f * (pts.length - 1));
      show(i);
      mapCtl?.panTo(pts[i]);
      if (f < 1 && playing) raf = requestAnimationFrame(tick); else stop();
    };
    raf = requestAnimationFrame(tick);
  });
  const onResize = debounce(draw, 150);
  window.addEventListener('resize', onResize);
  return { destroy() { stop(); window.removeEventListener('resize', onResize); } };
}

/* ---------------- pin picker (form) ---------------- */
function mountPinPicker(el, { lat, lon, approx, color, onChange }) {
  const map = makeMap(el, { scrollWheelZoom: false });
  let marker = null;
  const set = (ll, notify = true) => {
    if (!ll) { if (marker) { marker.remove(); marker = null; } if (notify) onChange(null); return; }
    if (!marker) {
      marker = L.marker(ll, { draggable: true, icon: countPin(1, [{ value: 1, color: color() }]) }).addTo(map);
      marker.on('dragend', () => onChange(marker.getLatLng()));
    } else marker.setLatLng(ll);
    if (notify) onChange(L.latLng(ll));
  };
  if (lat != null) { map.setView([lat, lon], approx ? 11 : 13); if (!approx) set([lat, lon], false); else set([lat, lon], false); }
  else map.setView([47.2, 11.35], 9);
  map.on('click', (e) => set(e.latlng));
  sizeSoon(map);
  return {
    clear() { set(null); },
    /** Puts the pin there (a picked place or summit) and shows it. */
    setPin(ll) { set(L.latLng(ll)); map.setView(ll, Math.max(map.getZoom(), 13), { animate: false }); },
    refreshIcon() { if (marker) marker.setIcon(countPin(1, [{ value: 1, color: color() }])); },
    destroy() { map.stop(); map.remove(); }, // stop: no pan still running on a removed map
    /** "Große Karte": the same picker almost full screen; "Übernehmen" copies its pin back. */
    expand() {
      openBigPinMap({
        pin: marker ? marker.getLatLng() : null, center: map.getCenter(), zoom: map.getZoom(), color,
        onApply: (ll, zoom) => {
          if (ll) { set(ll); map.setView(ll, Math.max(map.getZoom(), Math.min(zoom, 15))); } else set(null);
        },
      });
    },
  };
}

function openBigPinMap({ pin, center, zoom, color, onApply }) {
  const ov = document.createElement('div');
  ov.className = 'overlay center';
  ov.innerHTML = `<div class="dialog bigmap-dialog" role="dialog" aria-modal="true" aria-label="${t('Position wählen')}">
    <div class="bigmap-head"><h2>${t('Position wählen')}</h2><span class="hint">${t('Tippe auf die Karte oder zieh den Pin – Mausrad oder zwei Finger zoomen')}</span></div>
    <div class="bigmap"></div>
    <div class="actions"><button class="btn ghost" data-clear>${icon('x')}${t('Pin entfernen')}</button><div class="spacer"></div>
      <div class="bigmap-ok"><button class="btn" data-no>${t('Abbrechen')}</button><button class="btn primary" data-yes>${t('Übernehmen')}</button></div></div></div>`;
  document.body.appendChild(ov);
  const map = makeMap(ov.querySelector('.bigmap'), { scrollWheelZoom: true });
  let marker = null;
  const set = (ll) => {
    if (!ll) { if (marker) { marker.remove(); marker = null; } return; }
    if (!marker) marker = L.marker(ll, { draggable: true, icon: countPin(1, [{ value: 1, color: color() }]) }).addTo(map);
    else marker.setLatLng(ll);
  };
  map.setView(pin || center, pin ? Math.max(zoom, 14) : zoom);
  set(pin);
  map.on('click', (e) => set(e.latlng));
  sizeSoon(map);
  const close = () => { map.remove(); ov.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  ov.querySelector('[data-clear]').addEventListener('click', () => set(null));
  ov.querySelector('[data-no]').addEventListener('click', close);
  ov.querySelector('[data-yes]').addEventListener('click', () => { const ll = marker ? marker.getLatLng() : null; const z = map.getZoom(); close(); onApply(ll, z); });
}

/** A small, still map of track previews (duplicate cards): no controls, no
    dragging or zooming, so a click goes to the card. lines: [[[lat, lon], …], …]. */
function mountMiniTrackMap(el, lines, color) {
  const map = L.map(el, {
    zoomControl: false, attributionControl: true, dragging: false, scrollWheelZoom: false, doubleClickZoom: false,
    boxZoom: false, keyboard: false, touchZoom: false, tap: false,
  });
  const bases = baseLayers();
  (bases[localStorage.getItem(LAYER_KEY)] || bases.Topo).addTo(map);
  map.fitBounds(lines.flat(), { padding: [14, 14], maxZoom: 15 }); // a view before the lines
  for (const pts of lines) casedLine(pts, color, 3).addTo(map);
  sizeSoon(map);
  return { destroy() { map.remove(); } };
}
