/* Dive logs (server: dive-import.js, parsers/dive-log.js, routes/dives.js).
   - Import page: diveImportCardHtml() (the card) + wireDiveImport(main) –
     a UDDF / Subsurface XML / FIT file or a ZIP of them, preview (one row per
     dive with a tick box and what happens to it), then import. Stateless like
     Skiline: the file is sent again to import.
   - Day view: mountDiveProfiles(el, day) puts a depth profile under each
     diving activity that has one (GET /api/dives/profiles?ids=…, only here –
     GET /api/days never carries profiles). diveProfileSvg() draws it: depth
     downwards, time along, hairline grid, crosshair + readout, data-tip,
     "Tabelle" toggle.
   Loaded before app.js; uses App, Api, t, tn, esc, icon, toast, loadDays,
   fmt1, fmtInt, fmtDuration, fmtDayDate, fmtBytes, niceStep, sportDef,
   L10N, typeDef, actColor. */
'use strict';

/* ---------------- Import page: the card ---------------- */

function diveImportCardHtml() {
  return `<section class="card" id="dive-card">
    <div class="card-head"><div><h2>${t('Tauchcomputer / Logbuch')}</h2><div class="card-sub">${t('Tauchgänge aus UDDF, Subsurface-XML oder der FIT-Datei des Tauchcomputers: Tiefe, Zeit, Tauchplatz, Buddys, Gas, Flasche, Temperatur und das Tiefenprofil')}</div></div></div>
    <label class="dropzone" id="dive-drop">${icon('mask')}<div>${t('<b>Logbuch-Datei auswählen</b> oder hierher ziehen')}</div><div class="small">${t('.uddf, .ssrf, .xml, .fit oder eine ZIP davon – du siehst zuerst eine Vorschau')}</div>
      <input type="file" id="dive-input" accept=".uddf,.udcf,.ssrf,.xml,.fit,.zip,.gz" hidden></label>
    <div id="dive-result"></div>
    <details class="howto"><summary>${t('So bekommst du die Datei')}</summary>
      <ul class="small">
        <li>${t('<b>Subsurface</b>: Datei → Exportieren → <b>UDDF</b> oder <b>Subsurface XML</b> (oder gleich die .ssrf-Logbuchdatei).')}</li>
        <li>${t('<b>Shearwater Cloud</b>: Tauchgänge auswählen → Exportieren → <b>UDDF</b>.')}</li>
        <li>${t('<b>Suunto DM5</b>: Tauchgänge markieren → Datei → Exportieren → <b>UDDF</b>.')}</li>
        <li>${t('<b>MacDive</b>: Tauchgänge auswählen → Datei → Exportieren → <b>UDDF</b>.')}</li>
        <li>${t('<b>Garmin Descent</b> und andere Tauchcomputer mit FIT: die .fit-Datei des Tauchgangs (auch ohne GPS) – oder der Garmin-Export / die Garmin-Synchronisierung, die nehmen Tauchgänge jetzt samt Profil mit.')}</li>
      </ul>
      <p class="small muted">${t('Jeder Tauchgang wird eine Aktivität „Tauchen“ an seinem Tag. Ist derselbe Tauchgang schon da (z. B. von der Uhr, Start ±5 Minuten oder gleiche Nummer), bekommt er nur, was ihm fehlt – nichts wird überschrieben. Nochmal importieren legt nichts doppelt an.')}</p>
    </details>
  </section>`;
}

/** Field keys the preview names under "ergänzt …". */
function diveFillLabel(k) {
  const own = {
    time: t('Uhrzeit'), duration_s: t('Dauer'), location: t('Ort'), squad: t('Crew'), notes: t('Notizen'),
    rating: t('Bewertung'), pin: t('Position'), profile: t('Tiefenprofil'), external_id: null,
  };
  if (k in own) return own[k];
  const f = sportDef('diving').fields.find((x) => x.key === k);
  return f ? L10N(f.label).replace(/\s*\(.*\)$/, '') : k;
}

function wireDiveImport(main) {
  const zone = main.querySelector('#dive-drop');
  const input = main.querySelector('#dive-input');
  if (!zone || !input) return;
  input.addEventListener('change', () => { if (input.files.length) handleDiveLog(main, input.files[0]); input.value = ''; });
  zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
  zone.addEventListener('dragleave', () => zone.classList.remove('over'));
  zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('over'); if (e.dataTransfer.files.length) handleDiveLog(main, e.dataTransfer.files[0]); });
}

const DIVE_ROWS = 300; // rows shown in the preview; the rest are imported as they come

async function handleDiveLog(main, file) {
  const out = main.querySelector('#dive-result');
  const send = (mode, opts = {}) => Api.upload(`/api/dives/import?mode=${mode}&tz=${new Date().getTimezoneOffset()}&name=${encodeURIComponent(file.name)}&opts=${encodeURIComponent(JSON.stringify(opts))}`, file,
    (n) => { const p = out.querySelector('.dive-progress'); if (p) p.textContent = t('Lade hoch … {pct} %', { pct: Math.round((n / file.size) * 100) }); });
  out.innerHTML = `<p class="muted dive-progress">${t('Lade {size} hoch und lese das Logbuch …', { size: fmtBytes(file.size) })}</p>`;
  let r;
  try { r = await send('preview'); } catch (e) { out.innerHTML = `<p class="error-text">${esc(e.message)}</p>`; return; }
  const c = r.counts;
  if (!c.dives) { out.innerHTML = `<p class="muted">${t('Keine Tauchgänge in dieser Datei.')}</p>`; return; }
  const status = { new: t('neu'), merge: t('ergänzt'), already: t('schon da') };
  const typeName = (k) => L10N(typeDef('diving', k).short || typeDef('diving', k).label);
  const row = (d) => {
    const when = fmtDayDate({ date: d.date, date_precision: 'day' }, { long: false, weekday: false });
    const vals = [
      d.site,
      d.max_depth_m != null ? `${fmt1(d.max_depth_m)} m` : '',
      d.duration_s ? fmtDuration(d.duration_s) : '',
      d.min_temp_c != null ? `${fmt1(d.min_temp_c)} °C` : '',
      d.dive_no ? t('Nr. {n}', { n: d.dive_no }) : '',
    ].filter(Boolean);
    const fills = d.status === 'merge' ? d.fills.map(diveFillLabel).filter(Boolean) : [];
    return `<div class="dive-row">
      <label class="check"><input type="checkbox" data-dive-key="${esc(d.key)}" ${d.status === 'already' ? 'disabled' : 'checked'}>
        <b>${esc(when)}${d.time ? ` · ${esc(d.time)}` : ''}</b>
        <span class="badge ${d.status === 'new' ? 'cat' : 'neutral'}" style="--c:var(--sport-diving)">${esc(status[d.status])}</span>
        <span class="muted small">${esc(typeName(d.type))}</span></label>
      <div class="muted small">${esc(vals.join(' · '))}${d.profile ? ` · ${esc(t('mit Profil'))}` : ''}</div>
      ${fills.length ? `<div class="small dive-fills">${esc(t('ergänzt: {fields}', { fields: fills.join(', ') }))}${d.existing ? ` <span class="muted">(${esc(d.existing)})</span>` : ''}</div>` : ''}
    </div>`;
  };
  const more = r.dives.length - DIVE_ROWS;
  out.innerHTML = `<p class="small" style="margin:14px 0 8px">${esc(t('Tauchgänge in der Datei: {n} – {new} neu, {merge} ergänzen eine Aktivität, die es schon gibt, {already} sind schon da.', { n: c.dives, new: c.new, merge: c.merge, already: c.already }))}</p>
    ${r.errors?.length ? `<details class="small"><summary>${esc(tn(r.errors.length, '{n} Datei ließ sich nicht lesen', '{n} Dateien ließen sich nicht lesen'))}</summary><ul class="warnlist">${r.errors.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></details>` : ''}
    <div class="dive-list">${r.dives.slice(0, DIVE_ROWS).map(row).join('')}</div>
    ${more > 0 ? `<p class="small muted">${esc(tn(more, '… und {n} weiterer Tauchgang (wird mit importiert).', '… und {n} weitere Tauchgänge (werden mit importiert).'))}</p>` : ''}
    <p class="small muted" style="margin:10px 0">${t('Nichts wird überschrieben: Aktivitäten, die es schon gibt, bekommen nur, was ihnen fehlt. Nimm das Häkchen weg, um einen Tauchgang auszulassen.')}</p>
    ${c.new + c.merge ? `<button class="btn primary" id="dive-go">${icon('upload')}${t('Jetzt importieren')}</button>` : `<p class="small">${t('Alles schon importiert – nichts zu tun.')}</p>`}`;
  out.querySelector('#dive-go')?.addEventListener('click', async (e) => {
    e.currentTarget.disabled = true;
    const btn = e.currentTarget;
    const skip = [...out.querySelectorAll('[data-dive-key]')].filter((x) => !x.checked && !x.disabled).map((x) => x.dataset.diveKey);
    try {
      const done = await send('import', { skip });
      await loadDays();
      out.innerHTML = `<p class="small" style="margin-top:12px">${esc(t('Fertig – neu: {created}, ergänzt: {merged}, schon da: {already}, ausgelassen: {skipped}.', done))}</p>
        ${done.errors?.length ? `<ul class="warnlist">${done.errors.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}`;
      toast(t('Tauchgänge importiert'));
    } catch (ex) { btn.disabled = false; out.insertAdjacentHTML('beforeend', `<p class="error-text">${esc(ex.message)}</p>`); }
  });
}

/* ---------------- Day view: depth profiles ---------------- */

/** Minutes as "12:05" (mm:ss). */
const diveClock = (sec) => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;

/**
 * The profile's SVG inner markup for a width W: { svg, x, y, H, m }.
 * Depth grows downwards from the surface line at the top; time along in
 * minutes. One series: no legend; the area is the activity's colour.
 */
function diveProfileSvg(points, W, color) {
  const H = 160;
  const m = { l: 40, r: 10, t: 10, b: 24 };
  const maxT = points[points.length - 1][0] || 1;
  const maxRaw = Math.max(1, ...points.map((p) => p[1]));
  const step = niceStep(maxRaw, 4);
  const maxD = Math.ceil(maxRaw / step) * step;
  const pw = W - m.l - m.r; const ph = H - m.t - m.b;
  const x = (s) => m.l + (s / maxT) * pw;
  const y = (d) => m.t + (d / maxD) * ph;
  let s = '';
  for (let v = 0; v <= maxD + 1e-9; v += step) {
    const yy = Math.round(y(v)) + 0.5;
    s += `<g class="tick"><line class="${v === 0 ? 'baseline' : 'grid-line'}" x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}"/><text x="${m.l - 6}" y="${yy + 4}" text-anchor="end">${fmtInt(v)} m</text></g>`;
  }
  const minStep = niceStep(maxT / 60, Math.max(2, Math.min(6, Math.floor(pw / 70))));
  for (let k = 0; k <= maxT / 60 + 1e-9; k += minStep) {
    s += `<text x="${x(k * 60).toFixed(1)}" y="${H - 6}" text-anchor="${k === 0 ? 'start' : 'middle'}">${fmtInt(k)} min</text>`;
  }
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join('');
  s += `<path d="${line}L${x(maxT).toFixed(1)},${y(0)}L${x(0)},${y(0)}Z" fill="${color}" opacity="0.14"/>`;
  s += `<path d="${line}" fill="none" stroke="${color}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
  s += `<line data-x x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}" stroke="var(--text-2)" stroke-width="1" opacity="0"/>`;
  s += `<circle data-dot r="5" fill="${color}" stroke="var(--surface)" stroke-width="2" opacity="0"/>`;
  s += `<rect class="hit" x="${m.l}" y="${m.t}" width="${pw}" height="${ph}" data-hit data-tip=""/>`;
  return { svg: s, x, y, H, W };
}

/** One profile in `box`: chart, readout (crosshair on hover / touch), table toggle. */
function mountDiveProfile(box, prof, color) {
  const pts = prof.points;
  const deepest = pts.reduce((b, p) => (p[1] > b[1] ? p : b), pts[0]);
  const coldest = pts.filter((p) => p[2] != null).reduce((b, p) => (!b || p[2] < b[2] ? p : b), null);
  const hint = matchMedia('(hover: none)').matches ? t('Tippe aufs Profil oder wisch darüber') : t('Fahr mit der Maus über das Profil');
  const every = Math.max(1, Math.ceil(pts.length / 40));
  const rows = pts.filter((p, i) => i % every === 0 || i === pts.length - 1 || p === deepest);
  box.innerHTML = `<div class="dive-profile-head"><b>${t('Tiefenprofil')}</b>
      <span class="muted small">${esc([t('max. {d} m nach {time} min', { d: fmt1(deepest[1]), time: diveClock(deepest[0]) }), coldest ? t('kälteste {c} °C', { c: fmt1(coldest[2]) }) : ''].filter(Boolean).join(' · '))}</span></div>
    <div class="profile-readout dive-readout" data-readout>${esc(hint)}</div>
    <div class="chart profile dive-chart"><svg role="img" aria-label="${esc(t('Tiefenprofil'))}"></svg></div>
    <details class="dive-table"><summary>${t('Tabelle')}</summary>
      <div class="table-scroll"><table class="data"><thead><tr><th>${t('Zeit')}</th><th>${t('Tiefe')}</th><th>${t('Temperatur')}</th></tr></thead>
      <tbody>${rows.map((p) => `<tr><td>${diveClock(p[0])} min</td><td>${fmt1(p[1])} m</td><td>${p[2] == null ? '–' : `${fmt1(p[2])} °C`}</td></tr>`).join('')}</tbody></table></div>
    </details>`;
  const svg = box.querySelector('svg');
  const readout = box.querySelector('[data-readout]');
  let g;
  const draw = () => {
    g = diveProfileSvg(pts, Math.max(260, box.clientWidth || 600), color);
    svg.setAttribute('viewBox', `0 0 ${g.W} ${g.H}`);
    svg.innerHTML = g.svg;
  };
  draw();
  const text = (p) => [`${fmt1(p[1])} m`, `${diveClock(p[0])} min`, p[2] != null ? `${fmt1(p[2])} °C` : ''].filter(Boolean).join(' · ');
  const indexAt = (clientX) => {
    const r = svg.getBoundingClientRect();
    const sec = ((((clientX - r.left) / r.width) * g.W - 40) / (g.W - 50)) * pts[pts.length - 1][0];
    let a = 0; let b = pts.length - 1;
    while (b - a > 1) { const mid = (a + b) >> 1; if (pts[mid][0] < sec) a = mid; else b = mid; }
    return Math.abs(pts[a][0] - sec) < Math.abs(pts[b][0] - sec) ? a : b;
  };
  const show = (e) => {
    const p = pts[indexAt(e.clientX)];
    const lx = svg.querySelector('[data-x]'); const dot = svg.querySelector('[data-dot]');
    lx.setAttribute('x1', g.x(p[0])); lx.setAttribute('x2', g.x(p[0])); lx.setAttribute('opacity', 1);
    dot.setAttribute('cx', g.x(p[0])); dot.setAttribute('cy', g.y(p[1])); dot.setAttribute('opacity', 1);
    readout.textContent = text(p);
    // the global tooltip (lib.js) reads data-tip on the same pointermove, after this
    // handler; on touch the readout line above says it (a finger covers the tooltip)
    const hit = svg.querySelector('[data-hit]');
    if (e.pointerType === 'mouse') hit?.setAttribute('data-tip', esc(text(p))); else hit?.removeAttribute('data-tip');
  };
  svg.addEventListener('pointermove', show);
  svg.addEventListener('pointerdown', show);
  svg.addEventListener('pointerleave', (e) => {
    if (e.pointerType !== 'mouse') return; // a tap keeps its reading
    svg.querySelector('[data-x]')?.setAttribute('opacity', 0);
    svg.querySelector('[data-dot]')?.setAttribute('opacity', 0);
    readout.textContent = hint;
  });
  // redraw at the new width (phone turned, drawer resized)
  let last = box.clientWidth;
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => { if (Math.abs(box.clientWidth - last) > 8) { last = box.clientWidth; draw(); } }) : null;
  ro?.observe(box);
  return { destroy() { ro?.disconnect(); } };
}

/**
 * Day view: the depth profile of each diving activity that has one, placed
 * above its photos. One request for the day. Returns the controllers (their
 * destroy() stops the resize observers).
 */
async function mountDiveProfiles(el, day) {
  const acts = day.activities.filter((a) => a.sport === 'diving');
  if (!acts.length) return [];
  let profs;
  try { profs = await Api.get(`/api/dives/profiles?ids=${acts.map((a) => a.id).join(',')}`); } catch { return []; }
  const ctls = [];
  for (const a of acts) {
    const prof = profs[a.id];
    if (!prof || !prof.points || prof.points.length < 2) continue;
    const sec = el.querySelector(`.act-section[data-act-id="${a.id}"]`);
    if (!sec || !document.body.contains(sec)) continue;
    const box = document.createElement('div');
    box.className = 'dive-profile card';
    const photos = sec.querySelector('.act-photos');
    if (photos) sec.insertBefore(box, photos); else sec.appendChild(box);
    ctls.push(mountDiveProfile(box, prof, actColor(a)));
  }
  return ctls;
}
