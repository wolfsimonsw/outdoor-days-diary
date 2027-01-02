/* Immich (1.2.0): photos and videos from the user's own Immich server, shown
   on the activities they were taken at (server: immich.js, routes/immich.js).
   - Mehr: immichSettingsCardHtml() + wireImmichCard(main) – URL, API key,
     radius, on/off; per account, the key stays on the server. 1.2.18: an
     optional second address for the "In Immich öffnen" links (web_url), for
     when the first one only works for this server (Docker name, localhost).
   - Day view: mountDayPhotos(el, day) fills each activity's
     `.act-photos[data-photos="<id>"]` with a strip of thumbnails; a tap opens
     the lightbox (picture or video, prev/next, swipe, Escape).
   <img>/<video> can't send the bearer header: they use a ticket
   (POST /api/immich/ticket, an hour) in the URL instead.
   Loaded before app.js; uses App, Api, t, tn, esc, icon, toast, confirmDialog. */
'use strict';

const IMMICH_CAM = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/></svg>';
const IMMICH_NOGPS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-6-5.5-6-10a6 6 0 0 1 9.7-4.7M18 11c0 1.6-.8 3.4-1.9 5"/><path d="M3 3l18 18"/></svg>';

const IMMICH_OFF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 18a4 4 0 0 1-.5-8 5.5 5.5 0 0 1 10.6-1.5A4.5 4.5 0 0 1 18 18z"/><path d="M4 4l16 16"/></svg>';

/** GET /api/immich/settings → App.immich ({ configured: false } when it fails). */
async function loadImmichSettings() {
  try { App.immich = await Api.get('/api/immich/settings'); } catch { App.immich = { configured: false }; }
  return App.immich;
}

/** The browser's time zone: the server converts hand-entered and track times with it. */
function immichTz() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { return ''; }
}

/** Server errors about Immich in the chosen language (the API answers in English). */
function immichMessage(e) {
  const m = {
    immich_unreachable: () => t('Immich ist nicht erreichbar – stimmt die Adresse, läuft der Server?'),
    immich_unauthorized: () => t('Immich hat den API-Schlüssel nicht angenommen.'),
    immich_forbidden: () => t('Dem API-Schlüssel fehlen Berechtigungen (asset.read und asset.view).'),
    immich_not_immich: () => t('Unter dieser Adresse antwortet kein Immich-Server.'),
    immich_http: () => t('Immich hat mit einem Fehler geantwortet – versuch es später nochmal.'),
  }[e?.code];
  if (m) return m();
  if (/^Invalid Immich (URL|link address)/.test(e?.message || '')) return t('Bitte eine Adresse mit http:// oder https:// eintragen.');
  if (/^Radius must be/.test(e?.message || '')) return t('Der Umkreis muss zwischen 0,1 und 100 km liegen.');
  return e?.message || String(e);
}

/* ---------------- Mehr: the settings card ---------------- */

function immichSettingsCardHtml() {
  // a fold-out like the Garmin card: starts folded, its head shows the state
  return `<details class="card fold" id="immich-card">
    <summary class="card-head"><div><h2>Immich</h2><div class="card-sub" id="immich-sub">${t('Fotos und Videos aus deinem Immich bei den Aktivitäten zeigen')}</div></div><div class="spacer"></div><span class="fold-chev" aria-hidden="true"></span></summary>
    <div id="immich-box"><p class="muted small" style="margin:0">${t('Lädt …')}</p></div>
  </details>`;
}

function wireImmichCard(main) {
  const card = main.querySelector('#immich-card');
  if (!card) return;
  const box = card.querySelector('#immich-box');
  const sub = card.querySelector('#immich-sub');
  const host = (u) => { try { return new URL(u).host; } catch { return u; } };

  // the head: connected / offline (calm, it's normal for a NAS to sleep) / key refused
  const head = (st) => {
    if (!sub.isConnected) return;
    if (!st.configured) { sub.innerHTML = t('Fotos und Videos aus deinem Immich bei den Aktivitäten zeigen'); return; }
    const s = st.status || {};
    const when = immWhen;
    const off = s.online === false && (s.last_error_code === 'unreachable' || s.last_error_code === 'http');
    const refused = s.online === false && !off;
    const state = off ? `<span class="imm-offline">${IMMICH_OFF}${esc(s.last_ok ? t('offline – letzter Kontakt {when}', { when: when(s.last_ok) }) : t('offline – noch kein Kontakt'))}</span>`
      : refused ? `<span class="warn-text">${esc(immichMessage({ code: `immich_${s.last_error_code}` }))}</span>`
        : s.online ? `${t('Verbunden')}: ${esc(host(st.url))}` : esc(host(st.url));
    sub.innerHTML = [state, st.enabled ? t('Umkreis {km} km', { km: fmtImmichKm(st.radius_km) }) : `<b>${t('ausgeschaltet')}</b>`].join(' · ');
  };
  const checkStatus = () => Api.get('/api/immich/status').then((status) => {
    if (App.immich?.configured) { App.immich = { ...App.immich, status }; head(App.immich); }
  }).catch(() => {});

  const draw = (st) => {
    if (!box.isConnected) return;
    App.immich = st;
    head(st);
    box.innerHTML = `<form class="form imm-form" autocomplete="off">
        <label class="field full"><span>${t('Immich-Adresse')}</span><input name="url" type="text" inputmode="url" autocapitalize="off" spellcheck="false" placeholder="http://192.168.1.20:2283" value="${esc(st.url || '')}" required></label>
        <label class="field full"><span>${t('Adresse für Links im Browser (optional)')}</span><input name="web_url" type="text" inputmode="url" autocapitalize="off" spellcheck="false" placeholder="${esc(st.configured && st.link_base && st.link_source !== 'web_url' ? t('leer = {addr}', { addr: st.link_base }) : 'https://photos.example.org')}" value="${esc(st.web_url || '')}"></label>
        ${st.link_warn ? `<p class="full small imm-linkwarn">${esc(t('„In Immich öffnen“ führt gerade zu {addr}. Das ist oft eine Adresse nur für diesen Server (Docker-Name, localhost) – klappt der Link nicht, trag oben die Adresse ein, unter der du Immich im Browser öffnest (mit Port, z. B. http://192.168.1.20:2283).', { addr: st.link_base }))}</p>` : ''}
        <label class="field"><span>${t('API-Schlüssel')}</span><input name="key" type="password" autocomplete="new-password" spellcheck="false" placeholder="${st.configured ? esc(`…${st.key_last4} · ${t('leer = behalten')}`) : ''}" ${st.configured ? '' : 'required'}></label>
        <label class="field"><span>${t('Umkreis (km)')}</span><input name="radius" type="number" min="0.1" max="100" step="0.1" inputmode="decimal" value="${esc(String(st.radius_km ?? 5))}" required></label>
        ${st.configured ? `<label class="check full"><input type="checkbox" name="enabled" ${st.enabled ? 'checked' : ''}>${t('Fotos und Videos bei den Aktivitäten zeigen')}</label>` : ''}
        <div class="full imm-actions">
          <button class="btn primary" type="submit">${st.configured ? t('Speichern') : t('Verbinden')}</button>
          ${st.configured ? `<button class="btn" type="button" data-imm-test>${t('Verbindung testen')}</button><button class="btn ghost danger" type="button" data-imm-del>${t('Entfernen')}</button>` : ''}
          <span class="error-text" data-imm-error hidden></span>
          <button class="btn sm" type="button" data-imm-anyway hidden>${t('Trotzdem speichern')}</button>
        </div>
      </form>
      <p class="muted small imm-help">${t('Den Schlüssel legst du in Immich an: Kontoeinstellungen → API-Schlüssel → Neuer API-Schlüssel. Er braucht die Berechtigungen <b>asset.read</b> (suchen) und <b>asset.view</b> (Vorschaubilder, Videos) – oder „all“.')}</p>
      <p class="muted small imm-help">${t('Die Links „In Immich öffnen“ gehen an die Adresse für Links im Browser – leer: an Immichs „Externe Domain“ (Administration → Einstellungen → Server), sonst an die Immich-Adresse. Nötig, wenn die Immich-Adresse nur für diesen Server gilt (z. B. http://immich-server:2283 im Docker-Netz oder localhost).')}</p>
      <p class="muted small imm-help">${t('http:// ist im eigenen Netz oder im Tailnet in Ordnung (z. B. http://192.168.1.20:2283 oder http://immich:2283) – dieser Server holt die Bilder selbst von Immich.')}</p>
      <p class="muted small imm-help">${t('Gilt nur für dein Konto. Der Schlüssel liegt auf diesem Server (auch in den Backups) und wird nie wieder angezeigt; Bilder laufen über diesen Server, Immich muss für ihn erreichbar sein.')}</p>
      <p class="muted small imm-help">${t('Gezeigt wird, was während einer Aktivität (±15 Min.) im Umkreis aufgenommen wurde – ohne GPS (z. B. Actioncam) nur nach der Zeit. Aktivitäten ohne Uhrzeit und Track: der ganze Tag, nur mit GPS am Ort.')}</p>`;
    const f = box.querySelector('form');
    const errEl = box.querySelector('[data-imm-error]');
    const busy = (on) => f.querySelectorAll('button').forEach((b) => { b.disabled = on; });
    const anyway = box.querySelector('[data-imm-anyway]');
    let lastBody = null;
    const fail = (ex, body) => {
      errEl.textContent = immichMessage(ex);
      errEl.hidden = false;
      // Immich offline (not: key refused): save it anyway, it connects later
      const down = ex?.code === 'immich_unreachable' || ex?.code === 'immich_http';
      lastBody = down && body && (body.url !== undefined || body.api_key) ? body : null;
      anyway.hidden = !lastBody;
    };
    const put = async (body, okMsg) => {
      errEl.hidden = true;
      anyway.hidden = true;
      busy(true);
      try {
        const r = await Api.put('/api/immich/settings', body);
        draw(r);
        toast(r.unverified ? t('Gespeichert – Immich ist gerade nicht erreichbar und wird später verbunden.') : okMsg + (r.server_version ? ` (Immich ${r.server_version})` : ''));
        return true;
      } catch (ex) { fail(ex, body); busy(false); if (ex?.code === 'immich_unreachable' && body.test === true) checkStatus(); return false; }
    };
    anyway.addEventListener('click', () => { if (lastBody) put({ ...lastBody, test: false }, t('Gespeichert')); });
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      const radius = Number(String(f.radius.value).replace(',', '.'));
      const body = { url: f.url.value.trim(), web_url: f.web_url.value.trim(), radius_km: radius };
      if (f.key.value.trim()) body.api_key = f.key.value.trim();
      if (f.enabled) body.enabled = f.enabled.checked;
      put(body, st.configured ? t('Gespeichert') : t('Mit Immich verbunden'));
    });
    f.enabled?.addEventListener('change', () => put({ enabled: f.enabled.checked }, f.enabled.checked ? t('Immich eingeschaltet') : t('Immich ausgeschaltet')));
    box.querySelector('[data-imm-test]')?.addEventListener('click', () => put({ test: true }, t('Verbindung zu Immich klappt')));
    box.querySelector('[data-imm-del]')?.addEventListener('click', async () => {
      if (!(await confirmDialog(t('Immich entfernen?'), t('Adresse und Schlüssel werden gelöscht. In Immich ändert sich nichts.'), t('Entfernen')))) return;
      try { draw(await Api.del('/api/immich/settings')); toast(t('Immich entfernt')); } catch (ex) { fail(ex); }
    });
  };
  Api.get('/api/immich/settings').then((st) => { draw(st); if (st.configured) checkStatus(); }).catch((e) => {
    if (box.isConnected) box.innerHTML = `<p class="error-text small" style="margin:0">${esc(e.message)}</p>`;
  });
}

const fmtImmichKm = (v) => Number(v || 0).toLocaleString(LOCALE, { maximumFractionDigits: 1 });

/* ---------------- day view: the strips ---------------- */

const ImmTicket = { value: null, until: 0, token: null };

/** A media ticket for <img>/<video> URLs (kept until shortly before it runs out). */
async function immichTicket() {
  if (ImmTicket.value && ImmTicket.token === Api.token && ImmTicket.until > Date.now() + 5 * 60 * 1000) return ImmTicket.value;
  const r = await Api.post('/api/immich/ticket');
  Object.assign(ImmTicket, { value: r.ticket, until: Date.now() + (r.expires_in || 3600) * 1000, token: Api.token });
  return r.ticket;
}

const immThumbUrl = (a, tk, size = 'thumbnail') => `/api/immich/assets/${encodeURIComponent(a.id)}/thumbnail?size=${size}&t=${encodeURIComponent(tk)}`;
const immVideoUrl = (a, tk) => `/api/immich/assets/${encodeURIComponent(a.id)}/video?t=${encodeURIComponent(tk)}`;

/** 75 → "1:15", 3725 → "1:02:05". */
function immDur(s) {
  if (!s) return '';
  const n = Math.round(s);
  const h = Math.floor(n / 3600);
  const m = Math.floor((n % 3600) / 60);
  const sec = String(n % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** 'YYYY-MM-DDTHH:MM:SS' (local wall time where it was taken) → "10:30". */
const immTime = (taken) => (typeof taken === 'string' ? taken.slice(11, 16) : '');

function immCountText(assets) {
  const photos = assets.filter((a) => a.type !== 'VIDEO').length;
  const videos = assets.length - photos;
  const parts = [photos ? tn(photos, '{n} Foto', '{n} Fotos') : '', videos ? tn(videos, '{n} Video', '{n} Videos') : ''].filter(Boolean);
  return t('{what} aus Immich', { what: parts.join(' · ') });
}

/**
 * Fills the day view's photo strips (one `.act-photos[data-photos=<activity id>]`
 * per activity section) from GET /api/immich/day/:id. Does nothing when Immich
 * isn't set up or is switched off. Immich offline is normal: the last loaded
 * pictures with a small "offline" hint, or one quiet line – never an error.
 */
async function mountDayPhotos(el, day) {
  if (!App.immich) await loadImmichSettings();
  if (!App.immich?.configured || App.immich.enabled === false) return;
  const boxes = [...el.querySelectorAll('.act-photos[data-photos]')];
  if (!boxes.length) return;
  const loading = setTimeout(() => boxes.forEach((b) => {
    if (!b.childElementCount) b.innerHTML = `<div class="imm-loading">${IMMICH_CAM}<span>${t('Suche Fotos in Immich …')}</span></div>`;
  }), 300);
  let data;
  let ticket;
  try {
    [data, ticket] = await Promise.all([
      Api.get(`/api/immich/day/${encodeURIComponent(day.id)}?tz=${encodeURIComponent(immichTz())}`),
      immichTicket(),
    ]);
  } catch {
    // this server out of reach (offline app) – the day view stays as it is
    clearTimeout(loading);
    if (el.isConnected) boxes.forEach((b) => { b.innerHTML = ''; });
    return;
  }
  clearTimeout(loading);
  if (!el.isConnected) return;
  if (data?.unavailable) {
    // at most one quiet line per day
    boxes.forEach((b) => { b.innerHTML = ''; });
    const why = data.reason === 'immich_unauthorized' || data.reason === 'immich_forbidden' ? immichMessage({ code: data.reason }) : t('Immich gerade nicht erreichbar');
    boxes[0].innerHTML = `<div class="imm-note">${IMMICH_OFF}<span>${esc(why)}</span></div>`;
    return;
  }
  const staleNote = data?.stale
    ? ` <span class="imm-stale" title="${esc(t('Immich ist gerade nicht erreichbar – das sind die zuletzt geladenen Fotos.'))}">${IMMICH_OFF}${esc(data.fetched_at ? t('offline – zuletzt geladen {when}', { when: immWhen(data.fetched_at) }) : t('offline – zuletzt geladen'))}</span>`
    : '';
  for (const box of boxes) {
    const res = data?.activities?.[box.dataset.photos];
    const assets = res?.assets || [];
    if (!assets.length) { box.innerHTML = ''; continue; }
    const dayNote = res.mode === 'day' ? ` <span class="imm-mode" title="${esc(t('Ohne Uhrzeit: alles, was an diesem Tag in der Nähe aufgenommen wurde'))}">· ${t('ganzer Tag in der Nähe')}</span>` : '';
    box.innerHTML = `<div class="imm-head">${IMMICH_CAM}<span class="imm-count">${esc(immCountText(assets))}</span>${dayNote}${staleNote}</div>
      <div class="imm-strip" role="list">${assets.map((a, i) => `<button type="button" class="imm-thumb${a.type === 'VIDEO' ? ' video' : ''}" role="listitem" data-i="${i}"
          title="${esc([immTime(a.taken), a.type === 'VIDEO' ? t('Video') : t('Foto'), a.no_gps ? t('ohne GPS') : ''].filter(Boolean).join(' · '))}"
          aria-label="${esc(`${a.type === 'VIDEO' ? t('Video') : t('Foto')} ${immTime(a.taken)}`)}">
          <span class="imm-ph" aria-hidden="true">${IMMICH_CAM}</span>
          <img loading="lazy" decoding="async" alt="" src="${immThumbUrl(a, ticket)}">
          ${a.type === 'VIDEO' ? `<span class="imm-play">${icon('play')}${a.duration ? `<span>${immDur(a.duration)}</span>` : ''}</span>` : ''}
          ${a.no_gps ? `<span class="imm-nogps" aria-hidden="true">${IMMICH_NOGPS}</span>` : ''}
        </button>`).join('')}</div>`;
    box.querySelectorAll('.imm-thumb').forEach((b) => b.addEventListener('click', () => openImmichLightbox(assets, Number(b.dataset.i))));
    // a thumbnail that doesn't come (Immich gone since the search, or the picture deleted): a neutral tile
    box.querySelectorAll('.imm-thumb img').forEach((img) => img.addEventListener('error', () => img.closest('.imm-thumb')?.classList.add('failed'), { once: true }));
  }
}

/** "heute 10:30" / "14.02., 10:30" for the stale hint. */
function immWhen(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const time = d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === new Date().toDateString()) return t('heute {time}', { time });
  return `${d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' })}, ${time}`;
}

/* ---------------- lightbox ---------------- */

async function openImmichLightbox(assets, start = 0) {
  let ticket;
  try { ticket = await immichTicket(); } catch (e) { toast(e.message, true); return; }
  let i = Math.max(0, Math.min(start, assets.length - 1));
  const ov = document.createElement('div');
  // .overlay.center: the drawer's Escape handler leaves the day view open
  ov.className = 'overlay center imm-overlay';
  ov.setAttribute('role', 'dialog');
  ov.setAttribute('aria-modal', 'true');
  ov.setAttribute('aria-label', t('Fotos aus Immich'));
  ov.innerHTML = `<div class="imm-lb">
      <div class="imm-lb-bar">
        <span class="imm-lb-pos"></span>
        <span class="imm-lb-when"></span>
        <span class="spacer"></span>
        <a class="btn sm imm-lb-open" target="_blank" rel="noopener">${t('In Immich öffnen')} ↗</a>
        <button type="button" class="btn ghost icon-btn imm-lb-x" data-x title="${t('Schließen')}" aria-label="${t('Schließen')}">${icon('x')}</button>
      </div>
      <div class="imm-lb-stage">
        <div class="imm-lb-media"></div>
        <div class="imm-lb-fail" hidden>${IMMICH_OFF}<span>${t('Konnte nicht geladen werden – ist Immich gerade erreichbar?')}</span></div>
        <button type="button" class="imm-nav prev" data-prev aria-label="${t('Vorheriges')}">‹</button>
        <button type="button" class="imm-nav next" data-next aria-label="${t('Nächstes')}">›</button>
      </div>
      <div class="imm-lb-note" hidden>${IMMICH_NOGPS}<span>${t('Ohne GPS – nur nach der Zeit zugeordnet')}</span></div>
    </div>`;
  document.body.appendChild(ov);
  const media = ov.querySelector('.imm-lb-media');
  const show = () => {
    const a = assets[i];
    media.querySelector('video')?.pause();
    media.innerHTML = a.type === 'VIDEO'
      ? `<video controls playsinline preload="metadata" poster="${immThumbUrl(a, ticket, 'preview')}" src="${immVideoUrl(a, ticket)}"></video>`
      : `<img alt="" src="${immThumbUrl(a, ticket, 'preview')}">`;
    const fail = ov.querySelector('.imm-lb-fail');
    fail.hidden = true;
    const el = media.firstElementChild;
    el.addEventListener('error', () => { if (el.isConnected) { fail.hidden = false; el.classList.add('failed'); } }, { once: true });
    ov.querySelector('.imm-lb-pos').textContent = `${i + 1} / ${assets.length}`;
    const d = new Date(a.taken);
    ov.querySelector('.imm-lb-when').textContent = Number.isNaN(d.getTime()) ? '' : `${d.toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short' })} · ${immTime(a.taken)}${a.duration ? ` · ${immDur(a.duration)}` : ''}`;
    const open = ov.querySelector('.imm-lb-open');
    if (a.web_url) { open.href = a.web_url; open.hidden = false; } else open.hidden = true;
    ov.querySelector('.imm-lb-note').hidden = !a.no_gps;
    ov.querySelector('[data-prev]').hidden = i === 0;
    ov.querySelector('[data-next]').hidden = i === assets.length - 1;
    // the neighbours' pictures load ahead
    for (const j of [i - 1, i + 1]) if (assets[j] && assets[j].type !== 'VIDEO') new Image().src = immThumbUrl(assets[j], ticket, 'preview');
  };
  const go = (d) => { const n = i + d; if (n >= 0 && n < assets.length) { i = n; show(); } };
  const close = () => {
    media.querySelector('video')?.pause();
    ov.remove();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); } else if (e.key === 'ArrowLeft') go(-1); else if (e.key === 'ArrowRight') go(1);
  };
  document.addEventListener('keydown', onKey);
  ov.querySelector('[data-x]').addEventListener('click', close);
  ov.querySelector('[data-prev]').addEventListener('click', () => go(-1));
  ov.querySelector('[data-next]').addEventListener('click', () => go(1));
  ov.addEventListener('click', (e) => { if (e.target === ov || e.target.classList.contains('imm-lb-stage') || e.target === media) close(); });
  // swipe left/right (phones); a video's own controls keep their taps
  let sx = null;
  let sy = null;
  const stage = ov.querySelector('.imm-lb-stage');
  stage.addEventListener('touchstart', (e) => { if (e.touches.length === 1) { sx = e.touches[0].clientX; sy = e.touches[0].clientY; } }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    if (sx == null) return;
    const dx = e.changedTouches[0].clientX - sx;
    const dy = e.changedTouches[0].clientY - sy;
    sx = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
  });
  show();
  ov.querySelector('[data-x]').focus();
}
