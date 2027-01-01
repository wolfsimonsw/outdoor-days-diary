/* Outdoor Days Diary — the app. One page, hash routes:
   #/overview  #/days  #/day/<id>  #/training  #/map  #/import  #/settings
   UI German ("du") or English via t() (i18n.js), API English.
   Data: GET /api/days once, kept in App.days: days, each with activities[]
   (sport, type, details, tracks[]). Every view looks at one sport or all
   (App.sport) and one period: calendar years, or ski seasons for skiing. */
'use strict';

const SPORT_KEY = 'odd_sport';
const PERIOD_KEY = 'odd_period_'; // + 'year' | 'season'
const App = {
  user: null,
  days: [],
  sport: localStorage.getItem(SPORT_KEY) || 'all',
  periods: { year: localStorage.getItem(`${PERIOD_KEY}year`), season: localStorage.getItem(`${PERIOD_KEY}season`) },
  view: null,
  filters: { q: '', cat: 'all' },
  skiFilters: { q: '', cat: 'all' }, // the Skisaison tab's own list (#/skidays)
  cleanup: [],
  drawer: null,
  version: null,
};
const root = document.getElementById('root');
const APP_NAME = 'Outdoor Days Diary';

/* ---------------- boot & auth ---------------- */
window.addEventListener('odd:logout', () => { App.user = null; App.immich = null; showLogin(); });

/* Installable web app: the service worker needs HTTPS (or localhost). */
const Install = { prompt: null };
if ('serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/app/sw.js', { scope: '/app/' }).catch((e) => console.warn('service worker', e)));
}
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); Install.prompt = e; document.querySelectorAll('[data-install]').forEach((b) => { b.hidden = false; }); });
window.addEventListener('appinstalled', () => { Install.prompt = null; toast(t('App installiert')); });
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function installCard() {
  let body;
  if (isStandalone()) body = `<p class="small muted" style="margin:0">${t('Läuft bereits als App vom Homescreen.')}</p>`;
  else if (isIOS()) body = `<ol class="small install-steps"><li>${t('In Safari unten auf <b>Teilen</b> tippen')} <span class="kbd">⬆︎</span></li><li>${t('<b>Zum Home-Bildschirm</b> wählen')}</li><li>${t('<b>Hinzufügen</b> – die App startet dann im Vollbild ohne Browserleiste')}</li></ol>`;
  else {
    body = `<button class="btn primary" data-install ${Install.prompt ? '' : 'hidden'}>${icon('download')}${t('App installieren')}</button>
      <ol class="small install-steps"><li>${t('Android (Chrome): Menü <b>⋮</b> → <b>App installieren</b> bzw. <b>Zum Startbildschirm hinzufügen</b>')}</li><li>${t('iPhone/iPad: in Safari <b>Teilen</b> → <b>Zum Home-Bildschirm</b>')}</li></ol>`;
  }
  const warn = window.isSecureContext ? '' : `<p class="small install-warn">${icon('alert')}${t('Diese Adresse ist kein HTTPS: Android legt dann nur eine Verknüpfung an, ohne Offline-Modus. Abhilfe: <b>tailscale serve</b> (siehe docs/DEPLOYMENT.md).')}</p>`;
  return `<section class="card">
    <div class="card-head"><div><h2>${t('Als App installieren')}</h2><div class="card-sub">${t('Auf den Homescreen von Android oder iPhone – mit eigenem Icon, im Vollbild und offline lesbar')}</div></div></div>
    ${body}${warn}
  </section>`;
}
function wireInstall(el) {
  el.querySelectorAll('[data-install]').forEach((b) => b.addEventListener('click', async () => {
    if (!Install.prompt) return;
    Install.prompt.prompt();
    await Install.prompt.userChoice.catch(() => {});
    Install.prompt = null;
    b.hidden = true;
  }));
}

async function boot() {
  Api.get('/health').then((h) => { App.version = h; }).catch(() => {});
  if (Api.token) {
    try {
      const { user } = await Api.get('/api/auth/me');
      App.user = user;
      await loadDays();
      loadImmichSettings();
      startApp();
      return;
    } catch (e) {
      console.error(e);
      if (e.status !== 401) { root.innerHTML = `<div class="login"><div class="login-card"><p>${esc(e.message)}</p><button class="btn primary" onclick="location.reload()">${t('Nochmal versuchen')}</button></div></div>`; return; }
    }
  }
  showLogin();
}

async function showLogin() {
  let needsBootstrap = false;
  try { needsBootstrap = (await Api.get('/api/auth/status')).needsBootstrap; } catch { /* show login anyway */ }
  root.innerHTML = `<div class="login"><div class="login-card">
    <div class="lang-toggle" role="group" aria-label="Sprache / Language">${['de', 'en'].map((l) => `<button type="button" data-lang="${l}" class="${l === LANG ? 'active' : ''}" aria-pressed="${l === LANG}" title="${l === 'de' ? 'Deutsch' : 'English'}">${l.toUpperCase()}</button>`).join('<span aria-hidden="true">|</span>')}</div>
    <div class="brand">${LOGO}<div>${APP_NAME}</div></div>
    <p>${needsBootstrap ? t('Willkommen! Leg dein Konto an – es wird das Admin-Konto.') : t('Melde dich an, um deine Outdoor-Tage zu sehen.')}</p>
    <form id="login-form">
      <label class="field"><span>${t('Benutzername')}</span><input name="username" autocomplete="username" required autofocus></label>
      <label class="field"><span>${t('Passwort')}</span><input name="password" type="password" autocomplete="${needsBootstrap ? 'new-password' : 'current-password'}" required minlength="${needsBootstrap ? 8 : 1}"></label>
      <div class="error-text" id="login-error" hidden></div>
      <button class="btn primary" type="submit">${needsBootstrap ? t('Konto anlegen') : t('Anmelden')}</button>
    </form>
    ${needsBootstrap ? `<div class="restore-start">
      <div class="or"><span>${t('oder')}</span></div>
      <p class="small">${t('Du hast schon Daten? Spiel ein Backup ein (.tar aus Mehr → Backups) – statt leer anzufangen.')}</p>
      <label class="btn" id="restore-pick">${icon('upload')}${t('Backup einspielen')}<input type="file" accept=".tar,application/x-tar" hidden></label>
      <div class="restore-status small" id="restore-status" hidden></div>
    </div>` : ''}</div></div>`;
  if (needsBootstrap) wireRestore();
  root.querySelectorAll('[data-lang]').forEach((b) => b.addEventListener('click', () => { if (b.dataset.lang !== LANG) setLang(b.dataset.lang); }));
  document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const err = document.getElementById('login-error');
    err.hidden = true;
    try {
      const r = await Api.post(needsBootstrap ? '/api/auth/bootstrap' : '/api/auth/login', { username: f.get('username'), password: f.get('password'), client: 'web' });
      Api.setToken(r.token);
      App.user = r.user;
      await loadDays();
      loadImmichSettings();
      startApp();
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  });
}

/** Fresh start: upload a backup archive instead of creating the first account. */
function wireRestore() {
  const pick = document.getElementById('restore-pick');
  const input = pick.querySelector('input');
  const status = document.getElementById('restore-status');
  const show = (html, error = false) => { status.hidden = false; status.className = `restore-status small${error ? ' error-text' : ''}`; status.innerHTML = html; };
  input.addEventListener('change', () => {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    pick.classList.add('disabled');
    // XMLHttpRequest for the upload progress (a backup can be gigabytes)
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/auth/restore');
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    xhr.upload.onprogress = (e) => {
      if (!e.lengthComputable) return;
      const pct = Math.round((e.loaded / e.total) * 100);
      show(pct < 100 ? t('Lade hoch … {pct} %', { pct }) : t('Stelle wieder her …'));
    };
    xhr.onerror = () => { pick.classList.remove('disabled'); show(esc(t('Keine Verbindung zum Server.')), true); };
    xhr.onload = () => {
      pick.classList.remove('disabled');
      let data = null;
      try { data = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status !== 200) { show(esc(apiMessage('/api/auth/restore', xhr.status, data)), true); return; }
      toast(t('Backup eingespielt'));
      showLogin().then(() => {
        const p = root.querySelector('.login-card p');
        if (p) p.textContent = t('Backup eingespielt: {users}, {days}, {tracks}. Melde dich mit einem Konto aus dem Backup an.', {
          users: tn(data.users, '{n} Konto', '{n} Konten'), days: tn(data.days, '{n} Tag', '{n} Tage'), tracks: tn(data.tracks, '{n} Track', '{n} Tracks'),
        });
      });
    };
    show(t('Lade hoch …'));
    xhr.send(file);
  });
}

/** A 'kid' account only looks (1.1.20): the server refuses writes, the app hides what would fail (body.readonly in app.css). */
const readOnly = () => App.user?.role === 'kid';

async function loadDays() {
  document.body.classList.toggle('readonly', readOnly());
  [App.days, App.crew, App.gear, App.passes, App.family] = await Promise.all([Api.get('/api/days'), Api.get('/api/crew').catch(() => []), Api.get('/api/gear').catch(() => []), Api.get('/api/passes').catch(() => []), Api.get('/api/crew/family').catch(() => ({ crew: [], incoming: [] }))]);
  const asks = (App.family.incoming || []).filter((l) => l.status === 'pending');
  await loadFamilyStats();
  if (App.user.family) await loadMilestones(); else App.milestones = { people: [] };
  if (App.user.family && asks.length && !App.askToastShown) { App.askToastShown = true; setTimeout(() => toast(t('{owner} möchte Aktivitäten mit dir teilen – Mehr → Familie', { owner: asks[0].owner })), 800); }
}

/* ---------------- sport & period ---------------- */
/** Sports that occur in the log, in sports.js order. */
function sportsInUse() {
  const used = new Set(App.days.flatMap((d) => d.activities.map((a) => a.sport)));
  return SPORTS.filter((s) => used.has(s.key)).map((s) => s.key);
}
function activeSport() {
  return App.sport !== 'all' && SPORT_BY_KEY.has(App.sport) ? App.sport : 'all';
}
function setSport(s) {
  App.sport = s;
  App.filters.cat = 'all';
  localStorage.setItem(SPORT_KEY, s);
  route();
}
const activeKind = () => periodKind(activeSport());
/** The days of the active sport, projected (see project() in lib.js). */
const sportDays = (sport = activeSport()) => App.days.map((d) => project(d, sport)).filter(Boolean);

function periods(kind = activeKind(), days = sportDays()) {
  const set = new Set(days.map((d) => periodOf(d, kind)).filter(Boolean));
  set.add(currentPeriod(kind));
  return [...set].sort().reverse();
}
function activePeriod(kind = activeKind(), sport = activeSport()) {
  const days = sportDays(sport);
  const all = periods(kind, days);
  const chosen = App.periods[kind];
  if (chosen === 'all') return 'all';
  if (chosen && all.includes(chosen)) return chosen;
  // default: the running period if it has days, else the latest with data
  const cur = currentPeriod(kind);
  if (days.some((d) => periodOf(d, kind) === cur)) return cur;
  const withData = [...new Set(days.map((d) => periodOf(d, kind)).filter(Boolean))].sort();
  return withData.length ? withData.pop() : cur;
}
function setPeriod(p, kind = activeKind()) {
  App.periods[kind] = p;
  localStorage.setItem(`${PERIOD_KEY}${kind}`, p);
  route();
}
const inPeriod = (days, p, kind = activeKind()) => (p === 'all' ? days : days.filter((d) => periodOf(d, kind) === p));

/* ---------------- shell & routing ---------------- */
function startApp() {
  root.innerHTML = `<div class="app">
    <header class="topbar"><div class="topbar-inner">
      <a class="brand" href="#/overview" aria-label="${APP_NAME}">${LOGO}<div>${APP_NAME}<small>${t('Tagebuch für draußen')}</small></div></a>
      <nav class="nav" id="nav">${navLinks()}</nav>
      <div class="spacer"></div>
      <button class="btn primary" id="add-day" aria-label="${t('Aktivität eintragen')}">${icon('plus')}<span class="add-label">${t('Aktivität')}</span></button>
    </div></header>
    <main id="main"></main>
  </div>`;
  document.getElementById('add-day').addEventListener('click', () => openForm(null));
  window.onhashchange = route;
  route();
}

/** The tabs. "Skisaison" only while the account has it switched on (Mehr);
    Import lives under Mehr. */
function navLinks() {
  return `<a href="#/overview" data-nav="overview">${icon('chart')}<span>${t('Übersicht')}</span></a>
    ${App.user.skiTab ? `<a href="#/ski" data-nav="ski">${icon('snow')}<span>${t('Skisaison')}</span></a>` : ''}
    <a href="#/days" data-nav="days">${icon('list')}<span>${t('Tage')}</span></a>
    <a href="#/training" data-nav="training">${icon('pulse')}<span>${t('Training')}</span></a>
    <a href="#/map" data-nav="map">${icon('map')}<span>${t('Karte')}</span></a>
    <a href="#/settings" data-nav="settings">${icon('settings')}<span>${t('Mehr')}</span></a>`;
}

function runCleanup() {
  for (const fn of App.cleanup.splice(0)) { try { fn(); } catch { /* ignore */ } }
}

function route() {
  if (!App.user) return;
  const hash = location.hash || '#/overview';
  const [, view, arg] = hash.split('/');
  const dayMatch = view === 'day' && arg;
  const base = dayMatch ? (App.view && App.view !== 'day' ? App.view : 'days') : (view || 'overview');
  if (!dayMatch) closeDrawer(true);
  if (base !== App.view || !dayMatch) renderView(base);
  if (dayMatch) openDay(Number(arg));
}

function renderView(view) {
  runCleanup();
  if (view === 'ski' && !App.user.skiTab) view = 'overview';
  if (view === 'skidays' && !App.user.skiTab) view = 'days';
  App.view = view;
  // pages of Mehr; the Tourenbuch belongs to the Skisaison tab while it is shown
  const tab = view === 'import' || view === 'duplicates' || view === 'admin' || view === 'gear' || view === 'costs' || view === 'family' || view === 'milestones' ? 'settings' : view === 'tourbook' ? (App.user.skiTab ? 'ski' : 'settings') : view === 'skidays' ? 'ski' : view;
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === tab));
  const main = document.getElementById('main');
  main.className = view === 'map' ? 'full' : '';
  main.innerHTML = '';
  window.scrollTo(0, 0);
  ({ overview: viewOverview, ski: (m) => viewOverview(m, { ski: true }), skidays: (m) => viewDays(m, { ski: true }), days: viewDays, training: viewTraining, map: viewMap, import: (m) => (readOnly() ? viewSettings(m) : viewImport(m)), duplicates: (m) => (readOnly() ? viewSettings(m) : viewDuplicates(m)), tourbook: viewTourbook, gear: viewGear, costs: viewCosts, family: (m) => (App.user.family ? viewFamily(m) : viewSettings(m)), milestones: (m) => (App.user.family ? viewMilestones(m) : viewSettings(m)), settings: viewSettings, admin: viewAdmin }[view] || viewOverview)(main);
}

/** Chips: all sports, then each sport in the log (the picked one always shows). */
function sportBar() {
  const cur = activeSport();
  const list = sportsInUse();
  if (cur !== 'all' && !list.includes(cur)) list.push(cur);
  if (list.length < 2 && cur === 'all') return '';
  return `<div class="seasonbar sportbar" role="tablist" aria-label="${t('Sportart')}">
    <button class="chip ${cur === 'all' ? 'active' : ''}" data-sport="all">${t('Alle Sportarten')}</button>
    ${list.map((s) => `<button class="chip ${cur === s ? 'active' : ''}" data-sport="${s}" style="--c:${sportColor(s)}">${icon(sportDef(s).icon)}${esc(sportLabel(s, true))}</button>`).join('')}
  </div>`;
}

function periodBar({ includeAll = true, sport = activeSport(), current } = {}) {
  const kind = periodKind(sport);
  if (current === undefined) current = activePeriod(kind, sport);
  const cur = currentPeriod(kind);
  return `<div class="seasonbar" role="tablist" aria-label="${kind === 'season' ? t('Saison') : t('Jahr')}">
    ${includeAll ? `<button class="chip ${current === 'all' ? 'active' : ''}" data-period="all" data-kind="${kind}">${t('Alle')}</button>` : ''}
    ${periods(kind, sportDays(sport)).map((p) => `<button class="chip ${current === p ? 'active' : ''}" data-period="${p}" data-kind="${kind}" title="${esc(periodLabel(p, kind))}">${p}${p === cur ? `<span class="dot" title="${kind === 'season' ? t('laufende Saison') : t('laufendes Jahr')}"></span>` : ''}</button>`).join('')}
  </div>`;
}
function wireBars(el) {
  el.querySelectorAll('[data-period]').forEach((b) => b.addEventListener('click', () => setPeriod(b.dataset.period, b.dataset.kind || activeKind())));
  el.querySelectorAll('[data-sport]').forEach((b) => b.addEventListener('click', () => setSport(b.dataset.sport)));
}
/** Page head: title, then sport chips and period chips (only seasons on the ski tab). */
function pageHead(title, { ski = false, extra = '' } = {}) {
  return `<div class="page-head"><h1>${title}</h1>${extra}${ski ? `<a class="btn sm" href="#/tourbook">${icon('peak')}${t('Tourenbuch')}</a>` : ''}<div class="spacer"></div><div class="bars">${ski ? periodBar({ sport: 'ski' }) : `${sportBar()}${periodBar()}`}</div></div>`;
}

/* ---------------- overview ---------------- */
function ridgeSvg() {
  return `<svg class="ridge" viewBox="0 0 760 220" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">
    <defs>
      <linearGradient id="rg1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--resort)" stop-opacity=".22"/><stop offset="1" stop-color="var(--resort)" stop-opacity="0"/></linearGradient>
      <linearGradient id="rg2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--text)" stop-opacity=".10"/><stop offset="1" stop-color="var(--text)" stop-opacity="0"/></linearGradient>
    </defs>
    <path d="M0 220 L90 150 L140 175 L230 80 L280 120 L330 95 L420 30 L470 85 L520 60 L600 120 L660 90 L760 140 L760 220Z" fill="url(#rg1)"/>
    <path d="M420 30 L398 55 L412 52 L420 62 L430 50 L445 58Z M230 80 L214 98 L226 96 L232 104 L242 94Z" fill="var(--snow)" opacity=".55"/>
    <path d="M0 220 L120 190 L200 160 L300 185 L380 140 L470 170 L560 130 L650 170 L760 150 L760 220Z" fill="url(#rg2)"/>
    <path d="M330 220 C 380 190, 420 205, 450 170 S 520 150, 560 130" fill="none" stroke="var(--tour)" stroke-width="2" stroke-dasharray="3 6" stroke-linecap="round" opacity=".7"/>
  </svg>`;
}

/**
 * The general dashboard's hero picture (the ski tab keeps ridgeSvg): a low
 * sun over rolling hills and a lake, a glider up high, a trail and a bike
 * line winding through – in the sport colours, so it reads "all outdoors".
 */
function outdoorSvg() {
  // phones show only the right third (x > ~520): sun, glider and trail ends live there
  return `<svg class="ridge outdoor" viewBox="0 0 760 220" preserveAspectRatio="xMaxYMax slice" aria-hidden="true">
    <defs>
      <linearGradient id="og-hill1" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--sport-hiking)" stop-opacity=".34"/><stop offset="1" stop-color="var(--sport-hiking)" stop-opacity="0"/></linearGradient>
      <linearGradient id="og-hill2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--sport-bike)" stop-opacity=".24"/><stop offset="1" stop-color="var(--sport-bike)" stop-opacity="0"/></linearGradient>
      <linearGradient id="og-lake" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--sport-water)" stop-opacity=".34"/><stop offset="1" stop-color="var(--sport-water)" stop-opacity=".04"/></linearGradient>
      <radialGradient id="og-sun" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="var(--warn)" stop-opacity=".45"/><stop offset=".55" stop-color="var(--warn)" stop-opacity=".12"/><stop offset="1" stop-color="var(--warn)" stop-opacity="0"/></radialGradient>
    </defs>
    <circle cx="728" cy="40" r="42" fill="url(#og-sun)"/>
    <circle cx="728" cy="40" r="12" fill="var(--warn)" opacity=".4"/>
    <path d="M0 220 L0 150 C 90 120, 160 118, 250 138 S 400 100, 480 112 S 620 92, 760 112 L760 220Z" fill="url(#og-hill2)"/>
    <path d="M0 220 L0 178 C 110 150, 200 160, 300 170 S 470 140, 560 150 S 690 132, 760 146 L760 220Z" fill="url(#og-hill1)"/>
    <path d="M300 200 C 420 188, 600 186, 750 196 C 640 208, 420 210, 300 200Z" fill="url(#og-lake)"/>
    <path d="M360 200 h60 M540 196 h80 M660 200 h50" stroke="var(--snow)" stroke-width="1.2" stroke-linecap="round" opacity=".4"/>
    <g fill="var(--sport-hiking)" opacity=".5">
      <path d="M150 168 l9 -26 l9 26z"/><path d="M168 170 l7 -20 l7 20z"/><path d="M596 150 l8 -24 l8 24z"/><path d="M612 152 l6 -17 l6 17z"/><path d="M728 146 l7 -22 l7 22z"/>
    </g>
    <path d="M60 214 C 180 200, 260 176, 360 166 S 500 150, 560 136 S 650 104, 700 96" fill="none" stroke="var(--sport-hiking)" stroke-width="2" stroke-dasharray="2 6" stroke-linecap="round" opacity=".85"/>
    <path d="M160 220 C 280 208, 420 200, 520 184 S 640 168, 760 170" fill="none" stroke="var(--sport-bike)" stroke-width="2" stroke-dasharray="7 5" stroke-linecap="round" opacity=".75"/>
    <g transform="translate(694 98) rotate(-8) scale(.85)" opacity=".9">
      <path d="M-22 0 C -12 -11, 12 -11, 22 0 C 12 -5, -12 -5, -22 0Z" fill="var(--sport-paragliding)"/>
      <path d="M-20 0 L0 22 M20 0 L0 22 M-8 -4 L0 22 M8 -4 L0 22" stroke="var(--text)" stroke-width=".7" opacity=".45"/>
      <circle cx="0" cy="24" r="2.4" fill="var(--text)" opacity=".6"/>
    </g>
    <path d="M612 66 c 5 -4 9 -4 12 0 c 3 -4 7 -4 12 0 M640 84 c 4 -3 7 -3 10 0 c 3 -3 6 -3 10 0" fill="none" stroke="var(--text)" stroke-width="1.2" stroke-linecap="round" opacity=".3"/>
  </svg>`;
}

/** "Outdoor-Tage" in the all view, else "Skitage", "Flugtage" … */
function daysWord(sport, n) {
  const words = {
    all: ['{n} Outdoor-Tag', '{n} Outdoor-Tage'],
    ski: ['{n} Skitag', '{n} Skitage'],
    paragliding: ['{n} Flugtag', '{n} Flugtage'],
    hiking: ['{n} Bergtag', '{n} Bergtage'],
    bike: ['{n} Radtag', '{n} Radtage'],
    climbing: ['{n} Klettertag', '{n} Klettertage'],
    other: ['{n} Tag', '{n} Tage'],
  }[sport] || ['{n} Tag', '{n} Tage'];
  return tn(n, words[0], words[1], { n: fmtInt(n) });
}
const daysTitle = (sport) => { const s = daysWord(sport, 2).replace(/^\S+\s/, ''); return s.charAt(0).toUpperCase() + s.slice(1); };

/** The overview; with { ski: true } the "Skisaison" tab: the same page fixed
    to skiing and seasons, with six fixed ski tiles. */
function viewOverview(main, { ski = false } = {}) {
  const sport = ski ? 'ski' : activeSport();
  const kind = periodKind(sport);
  const period = activePeriod(kind, sport);
  const cats = catsFor(sport);
  const catBy = new Map(cats.map((c) => [c.key, c]));
  // the ski tab counts days; everything else counts activities (one row per activity, actRows)
  const allDays = ski ? sportDays(sport) : sportDays(sport).flatMap(actRows);
  const unitTitle = ski ? daysTitle(sport) : t('Aktivitäten');
  const days = inPeriod(allDays, period, kind);
  const st = computeStats(days, cats);
  const allPeriods = periods(kind, allDays).slice().reverse();
  const isAll = period === 'all';
  const title = ski ? (isAll ? t('Alle Saisons') : t('Skisaison {season}', { season: esc(period) }))
    : `${sport === 'all' ? t('Alle Sportarten') : esc(sportLabel(sport))} · ${isAll ? (kind === 'season' ? t('alle Saisons') : t('alle Jahre')) : esc(periodLabel(period, kind))}`;

  // delta vs the previous period (same point in time for a running one)
  let deltaHtml = '';
  if (!isAll) {
    const prev = prevPeriod(period, kind);
    const prevDays = inPeriod(allDays, prev, kind);
    if (prevDays.length) {
      let prevCount;
      let label;
      if (period === currentPeriod(kind)) {
        const offset = (new Date() - periodWindow(period, kind).start) / 86400000;
        const prevStart = periodWindow(prev, kind).start;
        prevCount = prevDays.filter((d) => d.date && (parseYMD(d.date_precision === 'month' ? `${d.date}-15` : d.date) - prevStart) / 86400000 <= offset).reduce((a, d) => a + (d.day_count || 1), 0);
        label = t('ggü. {prev} bis heute', { prev });
      } else {
        prevCount = prevDays.reduce((a, d) => a + (d.day_count || 1), 0);
        label = t('ggü. {prev}', { prev });
      }
      const diff = st.total - prevCount;
      deltaHtml = `<span class="delta ${diff > 0 ? 'up' : diff < 0 ? 'down' : ''}">${diff > 0 ? '▲' : diff < 0 ? '▼' : '='} ${diff > 0 ? '+' : ''}${diff} ${label}</span>`;
    }
  }
  const periodsWithData = new Set(allDays.map((d) => periodOf(d, kind)).filter(Boolean)).size;
  const shownCats = cats.filter((c) => st.withCat[c.key]);
  const mixed = sport === 'all' && days.some((d) => d.cats.length > 1);

  // tiles: shared ones, then what the sport has to say
  const tiles = [];
  if (ski) {
    // always these six
    tiles.push(tile('peak', t('Tourenhöhenmeter'), fmtInt(st.vert), st.vertDays ? t('Ø {vert} hm pro Tour', { vert: fmtInt(st.vert / st.vertDays) }) : t('noch keine Touren')));
    tiles.push(tile('snow', t('Powder-Tage'), fmtInt(st.powder), st.total ? t('{pct} % aller Tage', { pct: Math.round((st.powder / st.total) * 100) }) : ''));
    tiles.push(tile('sun', t('Bluebird-Tage'), fmtInt(st.bluebird), st.total ? `${t('{pct} %', { pct: Math.round((st.bluebird / st.total) * 100) })} · ${tn(st.night, '{n} Nacht-Session', '{n} Nacht-Sessions')}` : ''));
  } else if (st.vert) tiles.push(tile('peak', t('Höhenmeter'), fmtInt(st.vert), t('Ø {vert} hm pro Aktivität mit Aufstieg', { vert: fmtInt(st.vert / Math.max(1, st.vertDays)) })));
  // piste km of lift-served days (tracks only), next to the total
  const pisteActs = days.flatMap((d) => d.acts.map(pisteOf)).filter(Boolean);
  // shown under the hero's bar (the ski tiles stay six)
  let pisteNote = '';
  if ((ski || sport === 'ski') && pisteActs.length) {
    const pm = pisteActs.reduce((a, x) => a + x.piste, 0);
    const lm = pisteActs.reduce((a, x) => a + x.lift, 0);
    pisteNote = t('{piste} km Piste · {lift} km Lift · {total} km gesamt ({n} mit Track)', { piste: fmtKm(pm), lift: fmtKm(lm), total: fmtKm(pm + lm), n: fmtInt(pisteActs.length) });
  }
  if (!ski && st.distance) tiles.push(tile('route', t('Distanz'), `${fmtInt(st.distance / 1000)} km`, st.duration ? t('{time} unterwegs', { time: fmtDuration(st.duration) }) : ''));
  if (!ski && (sport === 'ski' || (sport === 'all' && st.withCat.ski))) {
    const skiDays = sport === 'ski' ? st.total : st.withCat.ski;
    tiles.push(tile('snow', t('Powder'), fmtInt(st.powder), skiDays ? t('{pct} % der Ski-Aktivitäten', { pct: Math.round((st.powder / skiDays) * 100) }) : ''));
  }
  if (!ski && (st.airtime || sport === 'paragliding')) tiles.push(tile('glider', t('Flugzeit'), fmtDuration(st.airtime * 60), tn(st.flights, '{n} Flug', '{n} Flüge') + (st.xc ? ` · ${fmt1(st.xc)} km XC` : '')));
  if (!ski && sport === 'ski') tiles.push(tile('sun', t('Bluebird'), fmtInt(st.bluebird), st.total ? `${t('{pct} %', { pct: Math.round((st.bluebird / st.total) * 100) })} · ${tn(st.night, '{n} Nacht-Session', '{n} Nacht-Sessions')}` : ''));
  if (!ski) {
    // how many days these activities were on
    const dayW = new Map(days.map((d) => [d.id, d.day_count || 1]));
    const dayTotal = [...dayW.values()].reduce((a, n) => a + n, 0);
    if (dayTotal < st.total) tiles.push(tile('calendar', t('Tage draußen'), fmtInt(dayTotal), t('mit {n} Aktivitäten', { n: fmtInt(st.total) })));
  }
  tiles.push(tile('pin', t('Orte'), fmtInt(st.places.length), st.places[0] ? t('meist: {place}', { place: st.places[0].name }) : ''));
  tiles.push(tile('users', t('Top-Crew'), st.crew[0]?.name || '–', st.crew[0] ? (ski ? tn(st.crew[0].count, '{n} Tag zusammen', '{n} Tage zusammen') : tn(st.crew[0].count, '{n} Aktivität zusammen', '{n} Aktivitäten zusammen')) : '', true));
  tiles.push(tile('calendar', t('Längste Serie'), st.streak ? tn(st.streak, '{n} Tag', '{n} Tage') : '–', st.streakEnd ? t('bis {date}', { date: parseYMD(st.streakEnd).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: '2-digit' }) }) : '', true));

  const per = allPeriods.map((p) => ({ key: p, days: inPeriod(allDays, p, kind) }));
  const perWord = kind === 'season' ? t('pro Saison') : t('pro Jahr');
  main.innerHTML = `
    ${pageHead(title, { ski })}
    ${!App.days.length ? emptyState() : !allDays.length ? `<div class="card empty-state"><h2>${t('Noch nichts bei {sport}', { sport: esc(sportLabel(sport)) })}</h2><p>${ski ? t('Trag einen Skitag ein oder importier Tracks unter Mehr → Import.') : t('Trag eine Aktivität ein oder wähl oben eine andere Sportart.')}</p></div>` : `
    <section class="hero${ski ? ' hero-ski' : ' hero-outdoor'}">
      ${ski ? ridgeSvg() : outdoorSvg()}
      <div class="hero-content">
        <div>
          <div class="hero-label">${isAll ? (kind === 'season' ? tn(periodsWithData, '{days} in {n} Saison', '{days} in {n} Saisons', { days: unitTitle }) : tn(periodsWithData, '{days} in {n} Jahr', '{days} in {n} Jahren', { days: unitTitle })) : period === currentPeriod(kind) ? t('{days} bisher', { days: unitTitle }) : unitTitle}</div>
          <div class="hero-number">${fmtInt(st.total)}${isAll ? `<small>${kind === 'season' ? t('Ø {avg} pro Saison', { avg: fmt1(st.total / Math.max(1, periodsWithData)) }) : t('Ø {avg} pro Jahr', { avg: fmt1(st.total / Math.max(1, periodsWithData)) })}</small>` : ''}</div>
          <div class="hero-split">
            ${shownCats.map((c) => `<span><i class="swatch" style="background:${c.color}"></i>${fmtInt(st.withCat[c.key])} ${esc(c.label)}</span>`).join('')}
            ${deltaHtml}
          </div>
          <div class="hero-bar" aria-hidden="true">${st.total ? shownCats.map((c) => `<i style="flex:${st.byCat[c.key] || 0};background:${c.color}"></i>`).join('') : ''}</div>
          ${pisteNote ? `<div class="hero-note hero-piste">${icon('skier')}${esc(pisteNote)}</div>` : ''}
          ${mixed ? `<div class="hero-note">${t('Ein Tag mit mehreren Sportarten zählt bei jeder mit.')}</div>` : ''}
        </div>
      </div>
    </section>
    <section class="tiles">${tiles.slice(0, 6).join('')}</section>
    ${PASS_SPORTS.includes(sport) ? `<div class="pass-cards">${passCardHtml(period, kind, sport)}</div>` : ''}
    ${ski && period !== 'all' && App.user.family ? familySkiCardHtml(period) : ''}
    <div class="grid cols-2" style="margin-bottom:16px">
      <section class="card"><div class="card-head"><div><h2>${esc(unitTitle)} ${perWord}</h2><div class="card-sub">${kind === 'season' ? t('Klick auf eine Saison, um sie anzusehen') : t('Klick auf ein Jahr, um es anzusehen')}${sport === 'all' ? ` · ${t('Farbe: Sportart')}` : ''}</div></div></div><div id="c-periods"></div></section>
      <section class="card"><div class="card-head"><div><h2>${t('Höhenmeter')} ${perWord}</h2><div class="card-sub">${t('Aus eigener Kraft – Lift und Thermik zählen nicht')}</div></div></div><div id="c-vert"></div></section>
    </div>
    <section class="card" style="margin-bottom:16px"><div class="card-head"><div><h2>${kind === 'season' ? t('Saisonverlauf') : t('Jahresverlauf')}</h2><div class="card-sub">${kind === 'season' && isSouth() ? (ski ? t('Tage kumuliert ab 1. Mai') : t('Aktivitäten kumuliert ab 1. Mai')) : kind === 'season' ? (ski ? t('Tage kumuliert ab 1. Oktober') : t('Aktivitäten kumuliert ab 1. Oktober')) : (ski ? t('Tage kumuliert ab 1. Jänner') : t('Aktivitäten kumuliert ab 1. Jänner'))}${allDays.some((d) => d.date_precision === 'month') ? ` · ${t('Einträge mit nur Monat zählen zur Monatsmitte')}` : ''}</div></div></div><div id="c-progress"></div></section>
    <div class="grid cols-2" style="margin-bottom:16px">
      <section class="card"><div class="card-head"><div><h2>${(ski ? t('Tage pro Monat') : t('Aktivitäten pro Monat'))}</h2><div class="card-sub">${isAll ? (kind === 'season' ? t('alle Saisons zusammen') : t('alle Jahre zusammen')) : esc(periodLabel(period, kind))}</div></div></div><div id="c-months"></div></section>
      ${isAll
        ? `<section class="card"><div class="card-head"><div><h2>${t('Wochentage')}</h2><div class="card-sub">${t('Wann du am liebsten draußen bist')}</div></div></div><div id="c-weekdays"></div></section>`
        : `<section class="card"><div class="card-head"><div><h2>${t('Kalender')}</h2><div class="card-sub">${t('Jeder Tag im Zeitraum')}</div></div></div><div id="c-cal"></div></section>`}
    </div>
    <div class="grid cols-3" style="margin-bottom:16px">
      <section class="card"><div class="card-head"><div><h2>${t('Top-Spots')}</h2><div class="card-sub">${(ski ? t('Tage pro Ort') : t('Aktivitäten pro Ort'))}</div></div></div><div id="c-places"></div></section>
      <section class="card"><div class="card-head"><div><h2>${t('Crew')}</h2><div class="card-sub">${t('Mit wem du unterwegs warst')}${st.solo ? ` · ${(ski ? tn(st.solo, '{n} Tag ohne Angabe', '{n} Tage ohne Angabe') : tn(st.solo, '{n} Aktivität ohne Angabe', '{n} Aktivitäten ohne Angabe'))}` : ''}</div></div></div><div id="c-crew"></div></section>
      ${sport === 'ski'
        ? `<section class="card"><div class="card-head"><div><h2>${t('Schnee &amp; Wetter')}</h2><div class="card-sub">${t('aus deinen Notizen zu Bedingungen und Wetter')}</div></div></div>
        <div class="small muted" style="font-weight:600">${t('Bedingungen')}</div><div id="c-cond"></div>
        <div class="small muted" style="font-weight:600;margin-top:16px">${t('Wetter')}</div><div id="c-weather"></div></section>`
        : `<section class="card"><div class="card-head"><div><h2>${sport === 'all' ? t('Sportarten') : t('Arten')}</h2><div class="card-sub">${t('Aktivitäten je Kategorie und Wetter')}</div></div></div>
        <div id="c-mix"></div>
        <div class="small muted" style="font-weight:600;margin-top:16px">${t('Wetter')}</div><div id="c-weather"></div></section>`}
    </div>
    <div class="grid cols-2">
      <section class="card"><div class="card-head"><div><h2>${t('Bestwerte')}</h2><div class="card-sub">${st.trackCount ? tn(st.trackCount, '{n} GPS-Track · {km} km aufgezeichnet', '{n} GPS-Tracks · {km} km aufgezeichnet', { km: fmtInt(st.trackKm) }) : t('Importier Tracks von Uhr oder Vario für mehr Bestwerte')}</div></div></div><div id="c-records"></div></section>
      <section class="card"><div class="card-head"><div><h2>${t('Zuletzt')}</h2></div><div class="spacer"></div><a class="btn sm ghost" href="${ski ? '#/skidays' : '#/days'}">${ski ? t('Alle Tage') : t('Alle Aktivitäten')}</a></div><div id="c-recent" class="daylist"></div></section>
    </div>`}
    <footer class="app-foot">${versionText()}</footer>`;
  wireBars(main);
  if (!App.days.length) { wireEmptyState(main); return; }
  if (!allDays.length) return;

  const catSeries = (rows, valueOf) => cats.filter((c) => rows.some((r) => valueOf(r, c.key))).map((c) => ({ key: c.key, label: c.label, color: c.color, values: rows.map((r) => valueOf(r, c.key)) }));
  const charts = [];
  const perRows = per.map((p) => ({ key: p.key, days: p.days }));
  const tip = (c) => periodLabel(c.key, kind);
  const periodCats = per.map((p) => ({ key: p.key, label: shortPeriod(p.key, kind), strong: p.key === period, onClick: () => setPeriod(p.key, kind) }));
  charts.push(columnChart(main.querySelector('#c-periods'), {
    categories: periodCats,
    series: catSeries(perRows, (r, k) => r.days.filter((d) => d.cat === k).reduce((a, d) => a + (d.day_count || 1), 0)),
    tipTitle: tip,
  }));
  charts.push(columnChart(main.querySelector('#c-vert'), {
    categories: periodCats,
    series: catSeries(perRows, (r, k) => r.days.filter((d) => d.cat === k).reduce((a, d) => a + d.vertical, 0)),
    unit: ` ${t('hm')}`, tipTitle: tip,
  }));
  charts.push(progressChart(main.querySelector('#c-progress'), {
    periods: per, kind,
    highlight: isAll ? (per.some((p) => p.key === currentPeriod(kind) && p.days.length) ? currentPeriod(kind) : per[per.length - 1].key) : period,
  }));
  const mb = monthBuckets(days, kind, cats);
  charts.push(columnChart(main.querySelector('#c-months'), {
    categories: mb.map((r) => ({ key: r.month, label: r.label })),
    series: catSeries(mb, (r, k) => r.byCat[k] || 0),
    tipTitle: (c) => MONTHS[c.key - 1],
  }));
  if (isAll) {
    const order = [1, 2, 3, 4, 5, 6, 0];
    charts.push(columnChart(main.querySelector('#c-weekdays'), {
      categories: order.map((i) => ({ key: i, label: WEEKDAYS[i] })),
      series: [{ key: 'n', label: ski ? t('Tage') : t('Aktivitäten'), color: 'var(--accent)', values: order.map((i) => st.weekdays[i]) }],
      tipTitle: (c) => WEEKDAYS_LONG[c.key],
    }));
  } else {
    periodCalendar(main.querySelector('#c-cal'), {
      period, kind, days, cats,
      onDay: (list) => { location.hash = `#/day/${list[0].id}`; },
    });
  }
  const parts = (byCat) => cats.filter((c) => byCat[c.key]).map((c) => ({ value: byCat[c.key], color: c.color, label: c.label }));
  hbarList(main.querySelector('#c-places'), st.places.slice(0, 8).map((p) => ({
    name: p.name, total: p.total, parts: parts(p.byCat),
    onClick: () => { App.filters.q = p.name; location.hash = '#/days'; },
  })));
  if (st.crew.length) {
    hbarList(main.querySelector('#c-crew'), st.crew.slice(0, 8).map((c) => ({
      name: c.name, total: c.count, parts: parts(c.byCat),
      onClick: () => { App.filters.q = c.name; location.hash = '#/days'; },
    })));
  } else main.querySelector('#c-crew').innerHTML = `<p class="muted small">${t('Noch niemand eingetragen.')}</p>`;
  if (sport === 'ski') segBar(main.querySelector('#c-cond'), COND_CATS.map((c) => ({ label: c.label, color: c.color, dark: c.dark, value: st.cond.get(c.key) || 0 })));
  else segBar(main.querySelector('#c-mix'), shownCats.map((c) => ({ label: c.label, color: c.color, dark: /yellow/.test(c.color), value: st.withCat[c.key] })));
  segBar(main.querySelector('#c-weather'), WEATHER_CATS.map((c) => ({ label: c.label, color: c.color, dark: c.dark, value: st.weather.get(c.key) || 0 })));
  renderRecords(main.querySelector('#c-records'), st, catBy);
  wirePassCards(main);
  const recent = [...days].sort(byDateDesc).flatMap((d) => (d.actId ? [d] : actRows(d))).slice(0, 5);
  main.querySelector('#c-recent').innerHTML = dayGroupsHtml(recent);
  wireDayRows(main.querySelector('#c-recent'));

  const onResize = debounce(() => charts.forEach((c) => c.redraw()), 150);
  window.addEventListener('resize', onResize);
  App.cleanup.push(() => window.removeEventListener('resize', onResize));
}

function tile(ic, label, value, foot, isText = false) {
  return `<div class="tile"><div class="label">${icon(ic)}${esc(label)}</div><div class="value${isText ? ' text' : ''}" title="${esc(value)}">${esc(value)}</div><div class="foot" title="${esc(foot)}">${esc(foot)}</div></div>`;
}

function renderRecords(el, st) {
  const r = st.records;
  const items = [];
  const add = (label, value, d) => items.push({ label, value, d });
  const where = (x) => x.day || x;
  if (r.recVert) add(t('Meiste Höhenmeter an einem Tag'), `${fmtInt(r.recVert.vertical)} ${t('hm')}`, r.recVert);
  if (r.recClimb && (!r.recVert || r.recClimb.ascent_m !== r.recVert.vertical)) add(t('Größter Aufstieg (GPS)'), `${fmtInt(r.recClimb.ascent_m)} ${t('hm')}`, r.recClimb.day);
  if (r.recHigh) add(t('Höchster Punkt'), `${fmtInt(r.recHigh.max_ele)} m`, r.recHigh.day);
  if (r.recDist) add(t('Längster Track'), `${fmtKm(r.recDist.distance_m)} km`, r.recDist.day);
  if (r.recLong && r.recLong.duration >= 3600) add(t('Längster Tag'), fmtDuration(r.recLong.duration), r.recLong);
  if (r.recAirtime) add(t('Längster Flug'), fmtDuration(r.recAirtime.details.airtime_min * 60), where(r.recAirtime));
  if (r.recXc) add(t('Weitester Streckenflug'), `${fmt1(r.recXc.details.xc_km)} km`, where(r.recXc));
  if (r.recSpeed) add(t('Top-Speed'), `${fmtInt(r.recSpeed.max_speed * 3.6)} km/h`, r.recSpeed.day);
  if (r.recRuns && r.recRuns.runs) add(t('Meiste Abfahrten'), tn(r.recRuns.runs, '{n} Abfahrt', '{n} Abfahrten'), r.recRuns.day);
  const mostVisited = st.places[0];
  if (mostVisited) items.push({ label: t('Stammgebiet'), value: mostVisited.name, extra: tn(mostVisited.total, '{n} Tag', '{n} Tage'), place: mostVisited.name });
  if (st.spent > 0) items.push({ label: t('Liftkarten bezahlt'), value: `${fmtInt(st.spent)} €`, extra: tn(st.pass, '{n} Tag mit Freizeitticket', '{n} Tage mit Freizeitticket') });
  else if (st.pass) items.push({ label: t('Freizeitticket-Tage'), value: `${st.pass}`, extra: t('mit Saisonkarte') });
  if (!items.length) { el.innerHTML = `<p class="muted small">${t('Noch keine Bestwerte.')}</p>`; return; }
  el.innerHTML = `<div class="records">${items.slice(0, 9).map((it, i) => `<div class="record" data-i="${i}">
    <div class="label">${esc(it.label)}</div><div class="value">${esc(it.value)}</div>
    <div class="where">${it.d ? `${esc(dayName(it.d))} · ${esc(fmtDayDate(it.d, { long: false, weekday: false }))}` : esc(it.extra)}</div></div>`).join('')}</div>`;
  el.querySelectorAll('.record').forEach((c) => c.addEventListener('click', () => {
    const it = items[Number(c.dataset.i)];
    if (it.d) location.hash = `#/day/${it.d.id}`;
    else if (it.place) { App.filters.q = it.place; location.hash = '#/days'; }
  }));
}

/** A day's name: its place, else what was done. */
const dayName = (d) => d.location || (d.acts || d.activities).map(actLabel).join(' + ') || t('Ohne Ort');

function emptyState() {
  return `<div class="card empty-state">
    <svg class="big" viewBox="0 0 140 90" aria-hidden="true"><path d="M5 85 50 25l20 28 15-18 50 50z" fill="var(--surface-3)"/><path d="M50 25l-9 12 6-2 3 4 5-6z" fill="var(--snow)"/><path d="M10 88c25-8 45-4 65-14s35-8 55-8" stroke="var(--tour)" stroke-width="3" fill="none" stroke-dasharray="4 6" stroke-linecap="round"/></svg>
    <h2>${t('Noch keine Tage')}</h2>
    <p>${t('Importier deinen Strava-Export, Tracks von Uhr oder Vario, dein Ski-Excel – oder trag deinen ersten Tag ein.')}</p>
    <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:14px">
      <a class="btn primary" href="#/import">${icon('upload')}${t('Importieren')}</a>
      <button class="btn" data-empty-add>${icon('plus')}${t('Aktivität eintragen')}</button>
    </div></div>`;
}
function wireEmptyState(main) {
  main.querySelector('[data-empty-add]')?.addEventListener('click', () => openForm(null));
}
function versionText() {
  return App.version ? `${APP_NAME} ${esc(App.version.version)}${App.version.revision && App.version.revision !== 'unknown' ? ` · ${esc(App.version.revision.slice(0, 7))}` : ''}` : APP_NAME;
}

/* ---------------- day list ---------------- */
/** d = a projected day (see project()); its row shows the activities of the view. */
/** The date square of a row; { year: true } shows the year instead of the weekday. */
/** Types that show a pace (min/km). */
const PACE_TYPES = new Set(['running:road', 'running:track']);
/** Pace in seconds per km over the road/track runs among `acts`: moving time (else duration) over distance; null if none. */
function paceOf(acts) {
  let dist = 0;
  let time = 0;
  for (const a of acts) {
    if (!PACE_TYPES.has(`${a.sport}:${a.type}`)) continue;
    const trs = a.tracks || [];
    const tsum = (k) => trs.reduce((x, tr) => x + (tr[k] || 0), 0);
    const dm = a.distance_m || tsum('distance_m');
    const ts = tsum('moving_s') || a.duration_s || tsum('duration_s');
    if (dm >= 100 && ts) { dist += dm; time += ts; }
  }
  return dist ? time / (dist / 1000) : null;
}
const fmtPace = (secPerKm) => { const x = Math.round(secPerKm); return `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`; };
/** The numbers on the right of a list row: vertical and distance where there are any, then flight time, runs, pace. */
function rowNumbers({ vertical = 0, distance = 0, air = 0, runs = 0, pace = null, piste = null }) {
  const n = [];
  if (vertical) n.push(`${fmtInt(vertical)} <small>${t('hm')}</small>`);
  if (distance) n.push(`${fmtKm(distance)} <small>km</small>`);
  if (piste && piste.m > 0) n.push(`${fmtKm(piste.m)} <small>${esc(piste.word.row)}</small>`);
  if (air) n.push(`${fmtDuration(air * 60)} <small>${t('Flug')}</small>`);
  if (runs) n.push(`${runs} <small>${runs === 1 ? t('Abfahrt') : t('Abfahrten')}</small>`);
  if (pace) n.push(`${fmtPace(pace)} <small>/km</small>`);
  return n.length ? `<div class="vert">${n.map((x) => `<span>${x}</span>`).join('')}</div>` : '';
}

function dateBoxHtml(d, { year = false } = {}) {
  const dt = d.date ? parseYMD(d.date) : null;
  if (!d.date) return `<div class="datebox vague"><div class="d">?</div><div class="w">${t('ohne')}</div></div>`;
  if (d.date_precision !== 'day') return `<div class="datebox vague"><div class="d">${MONTHS_SHORT[dt.getMonth()]}</div><div class="w">${d.day_count > 1 ? tn(d.day_count, '{n} Tag', '{n} Tage') : dt.getFullYear()}</div></div>`;
  return `<div class="datebox"><div class="d">${dt.getDate()}</div><div class="w">${year ? `${MONTHS_SHORT[dt.getMonth()]} ${String(dt.getFullYear()).slice(2)}` : `${WEEKDAYS_MIN[dt.getDay()]} · ${MONTHS_SHORT[dt.getMonth()]}`}</div></div>`;
}

/**
 * A projected day split into one row per activity (lists are per activity
 * since 1.0.17; place, crew, notes … belong to each). Each row looks like a
 * day of that one activity (actId set) – the day itself is still `d`.
 */
function actRows(d) {
  return d.acts.map((a) => {
    const one = project({ ...d, activities: [a] }, 'all');
    return { ...one, catOf: d.catOf, cat: d.catOf(a), cats: [d.catOf(a)], actId: a.id, day: d, activities: d.activities };
  });
}

/**
 * A projected day split by position (the map): one part per spot its
 * activities are pinned at, so a tour in Kühtai and a flight from the
 * Patscherkofel are two pins of one day; activities without a pin form
 * one part without a position.
 */
function placeRows(d) {
  const groups = new Map();
  for (const a of d.acts) {
    const k = a.lat != null && a.lon != null ? `${a.lat.toFixed(3)},${a.lon.toFixed(3)}` : '-';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(a);
  }
  if (groups.size === 1) return [d];
  return [...groups.values()].map((acts) => {
    const one = project({ ...d, activities: acts }, 'all');
    return { ...one, catOf: d.catOf, cat: d.catOf(acts[0]), cats: [...new Set(acts.map(d.catOf))], day: d, activities: d.activities };
  });
}

/**
 * The type of a day with several activities, for its group head: "2× Rennrad"
 * when all are the same, else the kinds joined ("Skitour + Hike & Fly").
 */
function dayGroupType(acts) {
  const labels = [...new Set(acts.map(actLabel))];
  if (labels.length === 1) return `${acts.length}× ${labels[0]}`;
  return labels.length > 3 ? `${labels.slice(0, 3).join(' + ')} + …` : labels.join(' + ');
}

/**
 * Activity rows (actRows, sorted by day) as a list: a day with one activity
 * is one row; several activities of a day sit together under a head with the
 * day's date, its type (dayGroupType), places and totals. `selOf(row)` =
 * selection mode (true/false per row) or null.
 */
function dayGroupsHtml(rows, selOf = () => null) {
  const groups = [];
  for (const r of rows) {
    const g = groups[groups.length - 1];
    if (g && g[0].id === r.id) g.push(r); else groups.push([r]);
  }
  return groups.map((g) => {
    if (g.length === 1) return dayRowHtml(g[0], selOf(g[0]));
    const d = g[0];
    const sels = g.map(selOf);
    const selecting = sels[0] !== null;
    const all = selecting && sels.every(Boolean);
    const some = selecting && sels.some(Boolean);
    const places = uniqText(g.map((r) => r.location));
    const num = (k) => g.reduce((a, r) => a + (r[k] || 0), 0);
    const air = g.reduce((a, r) => a + r.acts.reduce((x, y) => x + (Number(y.details?.airtime_min) || 0), 0), 0);
    return `<div class="daygroup" style="--c:${actColor(d.acts[0])}">
      <div class="dayrow daygroup-head${selecting ? ' selecting' : ''}${all ? ' selected' : ''}" data-day="${d.id}" data-group-acts="${g.map((r) => r.actId).join(',')}" tabindex="0" role="${selecting ? 'checkbox' : 'button'}"${selecting ? ` aria-checked="${all ? 'true' : some ? 'mixed' : 'false'}"` : ''}>
        ${selecting ? `<span class="tour-check" aria-hidden="true">${all ? '✓' : some ? '–' : ''}</span>` : ''}
        ${dateBoxHtml(d)}
        <div style="min-width:0">
          <div class="title"><span class="loc">${esc(dayGroupType(g.flatMap((r) => r.acts)))}</span><span class="badge neutral">${tn(g.length, '{n} Aktivität', '{n} Aktivitäten')}</span></div>
          ${places.length ? `<div class="meta"><span>${icon('pin')}${esc(places.join(' · '))}</span></div>` : ''}
        </div>
        <div class="right">${rowNumbers({ vertical: num('vertical'), distance: num('distance'), air })}</div>
      </div>
      <div class="daygroup-acts">${g.map((r, i) => dayRowHtml(r, sels[i], { nested: true })).join('')}</div>
    </div>`;
  }).join('');
}

/** One row of the days list (one activity, see actRows, or a whole day); `sel` true/false = selection mode (ticked or not); `nested` = inside a day group (time instead of the date). */
function dayRowHtml(d, sel = null, { nested = false } = {}) {
  const span = nested ? actSpan(d.acts[0]) : null;
  const dateBox = nested
    ? `<div class="datebox timebox"><div class="d">${span ? hhmm(span.start) : '·'}</div>${span && span.toKnown ? `<div class="w">${hhmm(span.end)}</div>` : ''}</div>`
    : dateBoxHtml(d);
  const meta = [];
  if (d.conditions) meta.push(`<span>${icon('snow')}${esc(d.conditions)}</span>`);
  if (d.weather) meta.push(`<span>${icon(weatherCategory(d.weather)?.key === 'sun' ? 'sun' : 'cloud')}${esc(d.weather)}</span>`);
  if (d.squad) meta.push(`<span>${icon('users')}${esc(d.squad)}</span>`);
  const hasTrack = d.tracks.length > 0;
  const runs = d.tracks.filter((tr) => tr.act.sport === 'ski' && tr.act.type === 'resort').reduce((a, tr) => a + (tr.runs || 0), 0);
  const air = d.acts.reduce((a, x) => a + (Number(x.details?.airtime_min) || 0), 0);
  const ps = d.acts.map(pisteOf);
  const piste = ps.some(Boolean) ? { m: ps.reduce((a, x) => a + (x?.piste || 0), 0), word: pisteWord(d.acts[ps.findIndex(Boolean)]) } : null;
  const big = rowNumbers({ vertical: d.vertical, distance: d.distance, air, runs, pace: paceOf(d.acts), piste });
  const others = d.actId ? 0 : d.activities.length - d.acts.length;
  const avy = d.acts.map((a) => a.details?.avy).find(Boolean);
  return `<div class="dayrow${nested ? ' nested' : ''}${sel === null ? '' : ' selecting'}${sel ? ' selected' : ''}" style="--c:${actColor(d.acts[0])}" data-day="${d.id}"${d.actId ? ` data-act="${d.actId}"` : ''} tabindex="0" role="${sel === null ? 'button' : 'checkbox'}"${sel === null ? '' : ` aria-checked="${sel}"`}>
    ${sel === null ? '' : `<span class="tour-check" aria-hidden="true">${sel ? '✓' : ''}</span>`}
    ${dateBox}
    <div style="min-width:0">
      <div class="title"><span class="loc">${esc(dayName(d))}</span>${d.acts.map((a) => `<span class="badge cat" style="--c:${actColor(a)}">${icon(typeDef(a.sport, a.type).icon || sportDef(a.sport).icon)}${esc(actLabel(a))}</span>`).join('')}${others ? `<span class="badge neutral" title="${t('weitere Aktivitäten an diesem Tag')}">+${others}</span>` : ''}${d.rating ? `<span class="stars">${'★'.repeat(d.rating)}</span>` : ''}</div>
      ${meta.length ? `<div class="meta">${meta.join('')}</div>` : ''}
    </div>
    <div class="right">${big}<div class="icons">${hasTrack ? `<span title="${t('GPS-Track')}" class="has">${icon('route')}</span>` : ''}${avy ? `<span title="${esc(t('Lawinenwarnstufe {level}', { level: avy }))}" class="badge neutral">⚠ ${esc(avy)}</span>` : ''}${d.notes ? `<span title="${t('Notizen')}">${icon('file')}</span>` : ''}</div></div>
  </div>`;
}
function wireDayRows(el) {
  el.querySelectorAll('[data-day]').forEach((r) => {
    const open = () => { location.hash = `#/day/${r.dataset.day}`; };
    r.addEventListener('click', open);
    r.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
  });
}

/** Tage → "Mehrere bearbeiten": kept while the app is open, like the Tourenbuch's TB. */
const DS = { select: false, sel: new Set() };

/**
 * Tage: one row per activity, filtered by the sport and period chips.
 * `ski` = the Skisaison tab's own list (#/skidays, "Alle Tage" there): only
 * skiing, ski seasons as its filter (the Skisaison tab's period), counted
 * in days like that tab; search and type filter of its own (App.skiFilters).
 */
function viewDays(main, { ski = false } = {}) {
  const sport = ski ? 'ski' : activeSport();
  const kind = ski ? 'season' : activeKind();
  const period = ski ? activePeriod('season', 'ski') : activePeriod();
  const F = ski ? App.skiFilters : App.filters;
  const sDays = () => sportDays(sport);
  // selection = activity ids (rows are per activity)
  const pool = new Map(inPeriod(sDays(), period, kind).flatMap((d) => d.acts.map((a) => [a.id, a])));
  for (const id of DS.sel) if (!pool.has(id)) DS.sel.delete(id);
  const cats = catsFor(sport);
  const shownCats = cats.filter((c) => sDays().some((d) => d.cats.includes(c.key)));
  if (F.cat !== 'all' && F.cat !== 'track' && !shownCats.some((c) => c.key === F.cat)) F.cat = 'all';
  const selectBtn = App.days.length ? `<button class="btn sm${DS.select ? ' primary' : ''}" id="ds-select">${icon('edit')}${DS.select ? t('Fertig') : t('Mehrere bearbeiten')}</button>` : '';
  main.innerHTML = `
    ${ski ? pageHead(t('Skitage'), { ski: true, extra: `<a class="btn sm ghost" href="#/ski">${icon('back')}${t('Skisaison')}</a>${selectBtn}` })
    : pageHead(sport === 'all' ? t('Tage') : esc(sportLabel(sport)), { extra: selectBtn })}
    <div class="filters">
      <label class="search">${icon('search')}<input id="q" type="search" placeholder="${t('Suche nach Ort, Crew, Bedingungen …')}" value="${esc(F.q)}"></label>
      <div class="seg" id="catseg">
        <button data-cat="all">${t('Alle')}</button>
        ${shownCats.length > 1 ? shownCats.map((c) => `<button data-cat="${c.key}"><i class="swatch" style="background:${c.color}"></i>${esc(c.label)}</button>`).join('') : ''}
        <button data-cat="track">${icon('route')}${t('Mit Track')}</button>
      </div>
    </div>
    <label class="check tb-selall" id="ds-selall-top" hidden><input type="checkbox" data-selall><span></span></label>
    <div id="list"></div>
    <div class="bulkbar" id="ds-bulk" hidden></div>
    <footer class="app-foot">${versionText()}</footer>`;
  wireBars(main);
  const list = main.querySelector('#list');
  const seg = main.querySelector('#catseg');
  const bulk = main.querySelector('#ds-bulk');
  const selTop = main.querySelector('#ds-selall-top');
  let shown = [];
  const draw = () => { drawList(); drawBulk(); };
  const drawList = () => {
    seg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.cat === F.cat));
    const q = F.q.trim().toLowerCase();
    const rows = inPeriod(sDays(), period, kind).sort(byDateDesc).flatMap(actRows).filter((d) => {
      if (F.cat === 'track') { if (!d.tracks.length) return false; } else if (F.cat !== 'all' && !d.cats.includes(F.cat)) return false;
      if (!q) return true;
      return [d.location, d.conditions, d.squad, d.weather, d.notes, d.date, ...d.acts.flatMap((a) => [actLabel(a), sportLabel(a.sport), ...Object.values(a.details || {})])]
        .some((v) => String(v ?? '').toLowerCase().includes(q));
    });
    shown = rows;
    // the list counts activities; the ski list counts days, like the Skisaison tab
    const dayCount = (rs) => (ski ? [...new Map(rs.map((r) => [r.id, r.day_count || 1])).values()] : rs.map((r) => r.day_count || 1)).reduce((a, n) => a + n, 0);
    const countText = (n) => (ski ? tn(n, '{n} Skitag', '{n} Skitage', { n: fmtInt(n) }) : tn(n, '{n} Aktivität', '{n} Aktivitäten', { n: fmtInt(n) }));
    if (!App.days.length) { list.innerHTML = emptyState(); wireEmptyState(list); return; }
    if (!rows.length) { list.innerHTML = `<div class="card empty-state"><h2>${t('Nichts gefunden')}</h2><p>${t('Keine Tage passen zu deiner Auswahl.')}</p></div>`; return; }
    const groups = [];
    for (const d of rows) {
      const key = d.date ? d.date.slice(0, 7) : `x-${periodOf(d, kind) || d.season || d.year}`;
      let g = groups[groups.length - 1];
      if (!g || g.key !== key) { g = { key, days: [], label: d.season && !d.year ? t('Saison {season} · ohne Datum', { season: d.season }) : t('{year} · ohne Datum', { year: d.year ?? '?' }) }; groups.push(g); }
      g.days.push(d);
    }
    const total = dayCount(rows);
    const vert = rows.reduce((a, d) => a + d.vertical, 0);
    const dist = rows.reduce((a, d) => a + (d.distance || 0), 0);
    list.innerHTML = `<div class="muted small" style="margin:-4px 4px 14px">${countText(total)}${vert ? ` · ${t('{vert} Höhenmeter', { vert: fmtInt(vert) })}` : ''}${dist ? ` · ${fmtKm(dist)} km` : ''}</div>` + groups.map((g) => {
      const n = dayCount(g.days);
      const title = g.key.startsWith('x-') ? g.label : `${MONTHS[Number(g.key.slice(5, 7)) - 1]} ${g.key.slice(0, 4)}`;
      return `<div class="month-head">${esc(title)}<span class="count">${countText(n)}</span></div><div class="daylist">${dayGroupsHtml(g.days, (r) => (DS.select ? DS.sel.has(r.actId) : null))}</div>`;
    }).join('');
    if (!DS.select) { wireDayRows(list); return; }
    // a group head ticks (or unticks) all activities of its day
    list.querySelectorAll('[data-group-acts]').forEach((h) => {
      const ids = h.dataset.groupActs.split(',').map(Number);
      const toggle = () => { const all = ids.every((id) => DS.sel.has(id)); ids.forEach((id) => (all ? DS.sel.delete(id) : DS.sel.add(id))); draw(); };
      h.addEventListener('click', toggle);
      h.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    });
    list.querySelectorAll('[data-act]').forEach((r) => {
      const toggle = () => { const id = Number(r.dataset.act); if (DS.sel.has(id)) DS.sel.delete(id); else DS.sel.add(id); draw(); };
      r.addEventListener('click', toggle);
      r.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    });
  };
  // the bar at the bottom while selecting, and the "all shown" tick (above the list and in the bar)
  const drawBulk = () => {
    bulk.hidden = !DS.select;
    selTop.hidden = !DS.select || !shown.length;
    if (!DS.select) return;
    const n = DS.sel.size;
    bulk.innerHTML = `<label class="check tb-selall"><input type="checkbox" data-selall><span></span></label>
      <b>${tn(n, '{n} Aktivität ausgewählt', '{n} Aktivitäten ausgewählt')}</b>
      <button class="btn sm ghost" data-none ${n ? '' : 'disabled'}>${t('Auswahl leeren')}</button>
      <div class="spacer"></div>
      <button class="btn sm danger" data-del ${n ? '' : 'disabled'}>${icon('trash')}${t('Löschen …')}</button>
      <button class="btn sm primary" data-edit ${n ? '' : 'disabled'}>${icon('edit')}${t('Werte setzen …')}</button>`;
    const k = shown.filter((d) => DS.sel.has(d.actId)).length;
    main.querySelectorAll('[data-selall]').forEach((box) => {
      box.checked = k > 0 && k === shown.length;
      box.indeterminate = k > 0 && k < shown.length;
      box.nextElementSibling.textContent = t('Alle angezeigten auswählen ({n})', { n: shown.length });
    });
    bulk.querySelector('[data-selall]').addEventListener('change', toggleAll);
    bulk.querySelector('[data-none]').addEventListener('click', () => { DS.sel.clear(); draw(); });
    bulk.querySelector('[data-edit]').addEventListener('click', () => {
      const picked = [...DS.sel].map((id) => pool.get(id)).filter(Boolean);
      const own = picked.filter((a) => !a.shared_from);
      if (!own.length) { toast(t('Geteilte Aktivitäten kann nur ändern, wer sie eingetragen hat.'), true); return; }
      if (own.length < picked.length) toast(tn(picked.length - own.length, '{n} geteilte Aktivität bleibt, wie sie ist', '{n} geteilte Aktivitäten bleiben, wie sie sind'));
      dayBulkDialog(own, () => { DS.sel.clear(); route(); });
    });
    bulk.querySelector('[data-del]').addEventListener('click', async () => {
      const ids = [...DS.sel];
      const ok = await confirmDialog(tn(ids.length, '{n} Aktivität löschen?', '{n} Aktivitäten löschen?'),
        t('Die ausgewählten Aktivitäten werden mit ihren Tracks gelöscht. Ein Tag ohne Aktivität verschwindet mit.'), t('Löschen'));
      if (!ok) return;
      try {
        const { deleted } = await Api.post('/api/days/bulk-delete', { activities: ids });
        DS.sel.clear();
        await loadDays();
        toast(tn(deleted, '{n} Aktivität gelöscht', '{n} Aktivitäten gelöscht'));
        route();
      } catch (e) { toast(e.message, true); }
    });
  };
  const toggleAll = () => {
    const all = shown.length && shown.every((d) => DS.sel.has(d.actId));
    shown.forEach((d) => { if (all) DS.sel.delete(d.actId); else DS.sel.add(d.actId); });
    draw();
  };
  selTop.querySelector('input').addEventListener('change', toggleAll);
  main.querySelector('#ds-select')?.addEventListener('click', () => { DS.select = !DS.select; if (!DS.select) DS.sel.clear(); route(); });
  main.querySelector('#q').addEventListener('input', debounce((e) => { F.q = e.target.value; draw(); }, 120));
  seg.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { F.cat = b.dataset.cat; draw(); } });
  draw();
}

/* ---------------- drawer (detail & form) ---------------- */
function openDrawer(html, { onClose } = {}) {
  closeDrawer(true);
  const ov = document.createElement('div');
  ov.className = 'overlay';
  ov.innerHTML = `<div class="drawer" role="dialog" aria-modal="true">${html}</div>`;
  document.body.appendChild(ov);
  document.body.style.overflow = 'hidden';
  const cleanups = [];
  App.drawer = { el: ov, cleanups, onClose };
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) requestClose(); });
  ov.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', requestClose));
  return { el: ov.querySelector('.drawer'), cleanups };
}
function requestClose() {
  const d = App.drawer;
  if (!d) return;
  if (d.onClose) d.onClose(); else closeDrawer();
}
function closeDrawer(silent = false) {
  const d = App.drawer;
  if (!d) return;
  App.drawer = null;
  for (const fn of d.cleanups) { try { fn(); } catch { /* ignore */ } }
  d.el.remove();
  document.body.style.overflow = '';
  if (!silent && location.hash.startsWith('#/day/')) history.replaceState(null, '', `#/${App.view || 'days'}`);
}
// an open multi-choice dropdown closes on a click elsewhere
document.addEventListener('click', (e) => { document.querySelectorAll('.multipick[open]').forEach((m) => { if (!m.contains(e.target)) m.open = false; }); });
/**
 * Keeps an open multi-choice list on screen (phones): opening it closes the
 * on-screen keyboard (a text field may still have focus), and the list opens
 * upwards when there is no room below, else the page scrolls it into view.
 * The visible height is the visual viewport (without the keyboard).
 */
function placeMultipick(m) {
  const menu = m.querySelector('.multipick-menu');
  if (!menu) return;
  m.classList.remove('up');
  const vv = window.visualViewport;
  const top = vv ? vv.offsetTop : 0;
  const bottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  const s = m.querySelector('summary').getBoundingClientRect();
  const h = menu.offsetHeight;
  if (s.bottom + h + 8 > bottom && s.top - h - 8 >= top) m.classList.add('up');
  else menu.scrollIntoView({ block: 'nearest' });
}
document.addEventListener('toggle', (e) => {
  const m = e.target;
  if (!(m instanceof HTMLDetailsElement) || !m.classList.contains('multipick') || !m.open) return;
  const a = document.activeElement;
  if (a && a.matches('input:not([type=checkbox]), textarea')) a.blur();
  placeMultipick(m);
}, true); // toggle doesn't bubble
// the keyboard going away (or coming back) changes the room: place again
window.visualViewport?.addEventListener('resize', () => document.querySelectorAll('.multipick[open]').forEach(placeMultipick));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && App.drawer && !document.querySelector('.overlay.center')) requestClose(); });

/* ---------------- day detail ---------------- */
/** A detail value of an activity as text ("Freizeitticket Tirol" for FTT). */
function detailText(a, f) {
  const v = a.details?.[f.key];
  if (v == null || v === '') return '';
  if (f.key === 'pass' && v === 'FTT') return 'Freizeitticket Tirol';
  if (f.kind === 'point') { const p = parsePoint(v); return p ? `${fmtCoord(p[0])}, ${fmtCoord(p[1])}` : ''; }
  if (f.kind === 'num') return fmt1(v).replace(/[.,]0$/, '');
  if (f.kind === 'multi') return String(v).split(',').map((o) => optionLabel(f, o)).join(', ');
  if (f.kind === 'select') return optionLabel(f, String(v));
  return String(v);
}
/** A point field's value "lat,lon" as [lat, lon], or null. */
function parsePoint(v) {
  const m = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/.exec(String(v ?? ''));
  return m ? [Number(m[1]), Number(m[2])] : null;
}
const fmtCoord = (x) => x.toLocaleString(LOCALE, { minimumFractionDigits: 5, maximumFractionDigits: 5 });
/** A point field in the form: hidden value, what is set, "Karte", "Vom Track", remove. */
function pointPickHtml(f, v, hasTrack) {
  return `<div class="point-pick" data-point="${f.key}" data-label="${esc(L10N(f.label))}"><input type="hidden" data-d="${f.key}" value="${esc(v)}">
    <span class="point-val"></span>
    <span class="point-btns"><button type="button" class="btn sm" data-point-map>${icon('map')}${t('Auf Karte setzen')}</button>
    ${hasTrack ? `<button type="button" class="btn sm" data-point-track>${icon('route')}${f.key === 'take_out' ? t('Trackende') : t('Trackstart')}</button>` : ''}
    <button type="button" class="btn sm ghost" data-point-clear aria-label="${t('Entfernen')}" title="${t('Entfernen')}">${icon('x')}</button></span></div>`;
}
/** Shows a point field's value (after render or a change). */
function updatePointBox(box) {
  const p = parsePoint(box.querySelector('input[data-d]').value);
  box.querySelector('.point-val').innerHTML = p ? `${icon('pin')} ${fmtCoord(p[0])}, ${fmtCoord(p[1])}` : `<span class="muted">${t('nicht gesetzt')}</span>`;
  box.querySelector('[data-point-clear]').hidden = !p;
}
/** The shown text of a select/multi option (sports.js optionLabels). */
const optionLabel = (f, o) => (f.optionLabels?.[o] ? L10N(f.optionLabels[o]) : o);
/** A multi-choice field as a dropdown of checkboxes (form). */
function multiPick(f, value) {
  const on = new Set(String(value || '').split(',').filter(Boolean));
  const summary = () => (on.size ? f.options.filter((o) => on.has(o)).map((o) => esc(optionLabel(f, o))).join(', ') : '–');
  return `<details class="multipick" data-multi="${f.key}"><summary><span>${summary()}</span></summary>
    <div class="multipick-menu">${f.options.map((o) => `<label class="check"><input type="checkbox" value="${esc(o)}" ${on.has(o) ? 'checked' : ''}>${esc(optionLabel(f, o))}</label>`).join('')}</div></details>`;
}

function activityStats(a) {
  const items = [];
  const stat = (ic, label, value, unit = '') => items.push(`<div class="stat"><div class="label">${icon(ic)}${label}</div><div class="value">${value}${unit ? `<small>${unit}</small>` : ''}</div></div>`);
  const trs = a.tracks;
  if (trs.length) {
    const sum = (k) => trs.reduce((s, x) => s + (x[k] || 0), 0);
    const max = (k) => Math.max(...trs.map((x) => x[k] || 0));
    const t0 = trs[0];
    stat('up', t('Aufstieg'), fmtInt(sum('ascent_m')), t('hm'));
    stat('down', t('Abstieg'), fmtInt(sum('descent_m')), t('hm'));
    stat('route', t('Distanz'), fmtKm(sum('distance_m')), 'km');
    const pl = pisteOf(a);
    if (pl) {
      stat('skier', pisteWord(a).stat, fmtKm(pl.piste), 'km');
      stat('lift', t('Distanz Lift'), fmtKm(pl.lift), 'km');
    }
    stat('clock', t('Dauer'), fmtDuration(sum('duration_s')));
    if (paceOf([a])) stat('speed', t('Pace'), fmtPace(paceOf([a])), '/km');
    stat('peak', t('Höchster Punkt'), fmtInt(max('max_ele')), 'm');
    if (max('max_speed')) stat('speed', t('Top-Speed'), fmtInt(max('max_speed') * 3.6), 'km/h');
    if (a.sport === 'ski' && a.type === 'resort' && sum('runs')) stat('skier', t('Abfahrten'), fmtInt(sum('runs')));
    if (!isAssisted(a) && t0.climb_rate) stat('flame', t('Aufstiegstempo'), fmtInt(t0.climb_rate), t('hm/h'));
    if (t0.avg_hr) stat('heart', t('Puls Ø / max'), `${t0.avg_hr}${t0.max_hr ? ` / ${t0.max_hr}` : ''}`);
    if (sum('calories')) stat('flame', t('Kalorien'), fmtInt(sum('calories')), 'kcal');
    if (t0.min_temp != null) stat('thermo', t('Temperatur'), `${t0.min_temp}…${t0.max_temp}`, '°C');
  } else {
    if (a.vertical_m) stat('up', isAssisted(a) ? t('Höhenmeter') : t('Aufstieg'), fmtInt(a.vertical_m), t('hm'));
    if (a.distance_m) stat('route', t('Distanz'), fmtKm(a.distance_m), 'km');
    const pl = pisteOf(a);
    if (pl) {
      stat('skier', pisteWord(a).stat, fmtKm(pl.piste), 'km');
      if (pl.lift) stat('lift', t('Distanz Lift'), fmtKm(pl.lift), 'km');
    }
    if (a.details?.lift_rides) stat('lift', t('Liftfahrten'), fmtInt(a.details.lift_rides));
    if (a.duration_s) stat('clock', t('Dauer'), fmtDuration(a.duration_s));
    if (paceOf([a])) stat('speed', t('Pace'), fmtPace(paceOf([a])), '/km');
  }
  return items;
}

async function openDay(id) {
  const day = App.days.find((d) => d.id === id);
  if (!day) { toast(t('Diesen Tag gibt es nicht (mehr).'), true); history.replaceState(null, '', `#/${App.view || 'days'}`); return; }
  const all = project(day, 'all');
  const tracks = all.tracks;
  const field = (label, value) => (value ? `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>` : '');
  // place, crew, weather, rating and notes belong to each activity (1.0.17)
  const dayFields = day.day_count > 1 ? field(t('Anzahl Tage'), String(day.day_count)) : '';
  const actHtml = day.activities.map((a) => {
    const sp = sportDef(a.sport);
    const stats = activityStats(a);
    const ctx = [
      a.location && !placeIsSummit(a) ? `<span>${icon('pin')}${esc(a.location)}</span>` : '',
      a.weather ? `<span>${icon(weatherCategory(a.weather)?.key === 'sun' ? 'sun' : 'cloud')}${esc(a.weather)}</span>` : '',
      a.squad ? `<span>${icon('users')}${esc(a.squad)}</span>` : '',
      a.rating ? `<span class="stars" title="${esc(tn(a.rating, '{n} Stern', '{n} Sterne'))}">${'★'.repeat(a.rating)}${'☆'.repeat(5 - a.rating)}</span>` : '',
      gearLinksHtml(a),
    ].filter(Boolean);
    const fields = [
      field(t('Bedingungen'), a.conditions),
      field(t('Notizen'), a.notes),
      ...sp.fields.filter((f) => !f.types || f.types.includes(a.type)).map((f) => field(L10N(f.label), detailText(a, f))),
      a.vertical_m && a.tracks.length && a.vertical_m !== a.tracks.reduce((s, x) => s + (x.ascent_m || 0), 0) ? field(t('Höhenmeter (eingetragen)'), `${fmtInt(a.vertical_m)} ${t('hm')}`) : '',
      a.tracks.some((x) => x.glider) && !a.details?.glider ? field(t('Schirm (aus IGC)'), a.tracks.find((x) => x.glider).glider) : '',
    ].join('');
    return `<section class="act-section" data-act-id="${a.id}" style="--c:${actColor(a)}">
      <div class="act-title">${icon(typeDef(a.sport, a.type).icon || sp.icon)}<h3>${esc(actLabel(a))}</h3>${sp.types.length > 1 ? `<span class="muted small">${esc(sportLabel(a.sport))}</span>` : ''}${(() => { const sp2 = actSpan(a); return sp2 ? `<span class="act-time" title="${esc(t('Start – Ende'))}">${icon('clock')}${spanText(sp2)}</span>` : ''; })()}${a.external_id?.startsWith('strava:') ? `<a class="badge neutral" href="https://www.strava.com/activities/${esc(a.external_id.slice(7))}" target="_blank" rel="noopener">Strava ↗</a>` : ''}${a.external_id?.startsWith('garmin:') ? `<a class="badge neutral" href="https://connect.garmin.com/modern/activity/${esc(a.external_id.slice(7))}" target="_blank" rel="noopener">Garmin ↗</a>` : ''}${a.shared ? `<span class="badge neutral" title="${esc(a.shared.frozen ? t('Wird nicht mehr abgeglichen (Original gelöscht, nicht mehr eingetragen oder Verknüpfung gelöst) – bleibt so in deinem Logbuch.') : t('Nur {from} kann sie ändern', { from: a.shared.from }))}">${icon('users')}${esc(t('von {from} geteilt', { from: a.shared.from }))}${a.shared.frozen ? ` · ${esc(t('fest'))}` : ''}</span>` : ''}${day.activities.length > 1 && !a.shared ? `<button class="btn sm ghost act-edit" data-edit-act="${a.id}" title="${t('Diese Aktivität bearbeiten')}">${icon('edit')}<span>${t('Bearbeiten')}</span></button>` : ''}</div>
      ${ctx.length ? `<div class="act-meta">${ctx.join('')}</div>` : ''}
      ${typeof milestoneBadgesHtml === 'function' ? milestoneBadgesHtml(a) : ''}
      ${App.user.family && (a.companions || []).length ? `<div class="act-companions">${icon('users')}<span>${t('Auch dabei:')} ${a.companions.map((c) => `<b>${esc(c.name)}</b> <span class="muted">${esc([actLabel(c), c.location, c.vertical_m ? `${fmtInt(c.vertical_m)}\u00a0${t('hm')}` : '', c.distance_m ? `${fmtKm(c.distance_m)}\u00a0km` : ''].filter(Boolean).join(' · '))}</span>`).join('; ')}</span></div>` : ''}
      ${stats.length ? `<div class="statgrid">${stats.join('')}</div>` : ''}
      ${fields ? `<dl class="fields">${fields}</dl>` : ''}
      <div class="act-photos" data-photos="${a.id}"></div>
      <div class="act-tracks">
        ${a.tracks.map((tr) => `<div class="trackitem">${icon('route')}<span class="grow" title="${esc(tr.filename)}">${esc(tr.filename)} <span class="muted">· ${tr.format.toUpperCase()}${tr.sport ? ` · ${esc(tr.sport)}` : ''}</span></span>
          <button class="btn sm ghost" data-dl="${tr.id}" title="${t('Original herunterladen')}">${icon('download')}</button>
          ${a.shared ? '' : `<button class="btn sm ghost danger" data-rmtrack="${tr.id}" title="${t('Track entfernen')}">${icon('trash')}</button>`}</div>`).join('')}
        ${a.shared ? (App.user.familyManage ? `<button class="btn sm ghost" data-unshare="${a.id}">${icon('x')}<span>${t('Aus meinem Logbuch entfernen')}</span></button>` : '')
        : `<label class="btn sm ghost">${icon('upload')}<span>${a.tracks.length ? t('Weiteren Track') : typeDef(a.sport, a.type).legs ? t('Tracks hinzufügen (Aufstieg, Flug)') : t('Track hinzufügen')}</span><input type="file" accept=".fit,.gpx,.igc,.tcx,.gz" multiple hidden data-addtrack="${a.id}"></label>`}
      </div>
    </section>`;
  }).join('');
  const periodBadge = seasonOfDay(day) && (day.activities.some((a) => sportDef(a.sport).seasons) || !day.year) ? t('Saison {season}', { season: seasonOfDay(day) }) : day.year;
  const { el, cleanups } = openDrawer(`
    <div class="drawer-head">
      <button class="btn ghost icon-btn" data-close title="${t('Schließen')}" aria-label="${t('Schließen')}">${icon('back')}</button>
      <h2>${esc(dayName(all))}</h2>
      ${day.activities.length === 1 && !day.activities[0].shared ? `<button class="btn sm" data-edit>${icon('edit')}<span>${t('Bearbeiten')}</span></button>` : '<span></span>'}
    </div>
    <div class="drawer-body">
      <div class="day-hero">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${day.activities.map((a) => `<span class="badge cat" style="--c:${actColor(a)}">${esc(actLabel(a))}</span>`).join('')}${periodBadge ? `<span class="badge neutral">${esc(periodBadge)}</span>` : ''}${all.rating ? `<span class="stars" style="font-size:15px">${'★'.repeat(all.rating)}${'☆'.repeat(5 - all.rating)}</span>` : ''}${day.source === 'xlsx' ? `<span class="badge neutral">${t('aus Excel')}</span>` : day.source === 'strava' ? `<span class="badge neutral">${t('aus Strava')}</span>` : day.source === 'garmin' ? `<span class="badge neutral">${t('aus Garmin')}</span>` : day.source === 'suunto' ? `<span class="badge neutral">${t('aus Suunto')}</span>` : day.source === 'skiline' ? `<span class="badge neutral">${t('aus Skiline')}</span>` : day.source === 'divelog' ? `<span class="badge neutral">${t('aus Tauchlog')}</span>` : day.source === 'shared' && day.activities.every((a) => a.shared) ? `<span class="badge neutral">${t('geteilt')}</span>` : ''}</div>
        <h1>${esc(dayName(all))}</h1>
        <div class="when">${esc(fmtDayDate(day))}${tracks[0]?.start_time ? ` · ${t('{time} Uhr', { time: new Date(tracks[0].start_time).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' }) })}` : ''}</div>
      </div>
      ${day.lat != null || tracks.length ? `<div class="daymap${tracks.length ? '' : ' small'}" id="daymap"></div>` : ''}
      ${day.coord_source === 'approx' && !tracks.length && !day.activities.every((a) => a.shared) ? `<div class="approx-note">${icon('pin')}${t('Ungefähre Position des Gebiets – setz den genauen Punkt unter „Bearbeiten“.')}</div>` : ''}
      ${tracks.length ? `<div class="card" style="padding:14px">${tracks.length > 1 ? `<select class="profile-pick" data-profile>${tracks.map((tr, i) => `<option value="${i}">${esc(actLabel(tr.act))} · ${esc(tr.filename)}</option>`).join('')}</select>` : ''}<div id="profile"></div></div>` : ''}
      ${actHtml}
      ${dayFields ? `<dl class="fields card" style="margin:0">${dayFields}</dl>` : ''}
      <div class="day-actions">
        ${day.activities.some((a) => a.shared) && !App.user.familyManage ? '<span></span>' : `<button class="btn danger" data-delete>${icon('trash')}${t('Tag löschen')}</button>`}
        <div class="spacer"></div>
        <button class="btn" data-add-act>${icon('plus')}${t('Aktivität hinzufügen')}</button>
        <button class="btn" data-close>${t('Schließen')}</button>
      </div>
    </div>`);
  el.querySelector('[data-edit]')?.addEventListener('click', () => openForm(day, { act: day.activities[0] }));
  el.querySelectorAll('[data-edit-act]').forEach((b) => b.addEventListener('click', () => openForm(day, { act: day.activities.find((a) => a.id === Number(b.dataset.editAct)) })));
  el.querySelector('[data-add-act]').addEventListener('click', () => openForm(day));
  // photos and videos from the user's Immich (immich.js), when set up
  if (typeof mountDayPhotos === 'function' && App.immich?.configured !== false) mountDayPhotos(el, day).catch(() => {});
  // depth profiles of dives (divelog.js), loaded only here – GET /api/days never carries them
  if (typeof mountDiveProfiles === 'function') mountDiveProfiles(el, day).then((ctls) => ctls.forEach((c) => cleanups.push(() => c.destroy()))).catch(() => {});
  // a shared activity leaves this log (and is not shared again); the original stays
  el.querySelectorAll('[data-unshare]').forEach((b) => b.addEventListener('click', async () => {
    const a = day.activities.find((x) => x.id === Number(b.dataset.unshare));
    if (!(await confirmDialog(t('Aus deinem Logbuch entfernen?'), t('Die Aktivität bleibt bei {from}; du siehst sie nur nicht mehr.', { from: a.shared.from }), t('Entfernen')))) return;
    try {
      await Api.post('/api/days/bulk-delete', { activities: [a.id] });
      await loadDays();
      closeDrawer(true);
      route();
    } catch (e) { toast(e.message, true); }
  }));
  el.querySelector('[data-delete]')?.addEventListener('click', async () => {
    if (!(await confirmDialog(t('Tag löschen?'), t(tracks.length ? '„{name}“ ({date}) mit allen Aktivitäten und Tracks wird gelöscht.' : '„{name}“ ({date}) mit allen Aktivitäten wird gelöscht.', { name: dayName(all), date: fmtDayDate(day, { long: false }) }), t('Löschen')))) return;
    try {
      await Api.del(`/api/days/${day.id}`);
      App.days = App.days.filter((d) => d.id !== day.id);
      closeDrawer();
      renderView(App.view);
      toast(t('Tag gelöscht'));
    } catch (e) { toast(e.message, true); }
  });
  el.querySelectorAll('[data-dl]').forEach((b) => b.addEventListener('click', async () => {
    try {
      const res = await Api.req('GET', `/api/tracks/${b.dataset.dl}/file`, undefined, { raw: true });
      const tr = tracks.find((x) => String(x.id) === b.dataset.dl);
      saveBlob(await res.blob(), tr.filename);
    } catch (e) { toast(e.message, true); }
  }));
  el.querySelectorAll('[data-rmtrack]').forEach((b) => b.addEventListener('click', async () => {
    if (!(await confirmDialog(t('Track entfernen?'), t('Tag und Aktivität bleiben, nur der GPS-Track wird gelöscht.'), t('Entfernen')))) return;
    try {
      await Api.del(`/api/tracks/${b.dataset.rmtrack}`);
      await refreshDay(day.id);
      openDay(day.id);
    } catch (e) { toast(e.message, true); }
  }));
  el.querySelectorAll('[data-addtrack]').forEach((input) => input.addEventListener('change', async (e) => {
    // several files at once (Hike & Fly: the walk up and the flight), one after the other
    const files = [...e.target.files];
    if (!files.length) return;
    let added = 0;
    for (const file of files) {
      try {
        const up = await uploadTrack(file);
        await Api.post(`/api/tracks/${up.track.id}/attach`, { activityId: Number(input.dataset.addtrack) });
        added++;
      } catch (ex) { toast(files.length > 1 ? `${file.name}: ${ex.message}` : ex.message, true); }
    }
    if (!added) return;
    await refreshDay(day.id);
    toast(added > 1 ? t('{n} Tracks hinzugefügt', { n: added }) : t('Track hinzugefügt'));
    openDay(day.id);
  }));

  // map + profile (needs the full points)
  const mapEl = el.querySelector('#daymap');
  if (mapEl) {
    let full = [];
    try { full = await Promise.all(tracks.map((tr) => Api.get(`/api/tracks/${tr.id}`).then((f) => ({ ...f, act: tr.act })))); } catch (e) { toast(e.message, true); }
    if (!App.drawer || !document.body.contains(mapEl)) return;
    const ctl = mountDayMap(mapEl, day, full);
    cleanups.push(() => ctl.destroy());
    if (full.length) {
      let prof = null;
      const showProfile = (i) => {
        prof?.destroy();
        prof = mountProfile(el.querySelector('#profile'), full[i], ctl, actColor(full[i].act));
      };
      showProfile(0);
      el.querySelector('[data-profile]')?.addEventListener('change', (e) => showProfile(Number(e.target.value)));
      cleanups.push(() => prof?.destroy());
    }
  }
}

async function refreshDay(id) {
  try {
    const d = await Api.get(`/api/days/${id}`);
    const i = App.days.findIndex((x) => x.id === id);
    if (i >= 0) App.days[i] = d; else App.days.push(d);
  } catch { await loadDays(); }
  if (App.view !== 'map') renderView(App.view);
}

function confirmDialog(title, text, okLabel = t('OK'), noLabel = t('Abbrechen')) {
  return new Promise((resolve) => {
    const ov = document.createElement('div');
    ov.className = 'overlay center';
    ov.innerHTML = `<div class="dialog" role="alertdialog"><h2>${esc(title)}</h2><p class="muted" style="margin:0">${esc(text)}</p>
      <div class="actions"><button class="btn" data-no>${esc(noLabel)}</button><button class="btn primary" data-yes>${esc(okLabel)}</button></div></div>`;
    document.body.appendChild(ov);
    const done = (v) => { ov.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') done(false); };
    document.addEventListener('keydown', onKey);
    ov.querySelector('[data-no]').addEventListener('click', () => done(false));
    ov.querySelector('[data-yes]').addEventListener('click', () => done(true));
    ov.addEventListener('mousedown', (e) => { if (e.target === ov) done(false); });
    ov.querySelector('[data-yes]').focus();
  });
}

/* ---------------- list fields (several summits, 1.2.9) ---------------- */
/**
 * A list field (sports.js kind 'list') as chips + an input with suggestions:
 * a pick, Enter or leaving the input adds the typed name, × takes one out.
 * The value lives in a hidden input (`data-<attr>`, joined by LIST_SEP), so
 * the day form and the bulk dialogs read it like any other field.
 */
function listPickHtml(f, v, attr = 'd') {
  const items = splitList(v);
  return `<div class="list-pick" data-list="${f.key}"><input type="hidden" data-${attr}="${f.key}" value="${esc(items.join(LIST_SEP))}">
    <span class="list-chips">${listChipsHtml(items)}</span>
    <input data-list-in ${f.key === 'summit' ? 'data-ac="summit"' : ''} autocomplete="off" maxlength="120" enterkeyhint="done" aria-label="${esc(L10N(f.label))}" placeholder="${esc(listPlaceholder(items))}"></div>`;
}
const listPlaceholder = (items) => (items.length ? t('+ weiterer Gipfel') : t('Gipfel suchen oder eintippen'));
const listChipsHtml = (items) => items.map((x, i) => `<span class="list-chip">${esc(x)}<button type="button" data-list-del="${i}" aria-label="${esc(t('„{name}“ entfernen', { name: x }))}">×</button></span>`).join('');
function listSet(box, items) {
  const hidden = box.querySelector('input[type="hidden"]');
  hidden.value = items.join(LIST_SEP);
  box.querySelector('.list-chips').innerHTML = listChipsHtml(items);
  box.querySelector('[data-list-in]').placeholder = listPlaceholder(items);
  hidden.dispatchEvent(new Event('input', { bubbles: true })); // ticks the field in the bulk dialogs
}
function listAdd(input) {
  const box = input.closest('.list-pick');
  const name = input.value.trim();
  if (!box || !name) return;
  const items = splitList(box.querySelector('input[type="hidden"]').value);
  if (!items.some((x) => x.toLowerCase() === name.toLowerCase())) items.push(name.slice(0, 120));
  input.value = '';
  listSet(box, items);
}
document.addEventListener('change', (e) => { if (e.target.matches?.('[data-list-in]')) listAdd(e.target); });
document.addEventListener('keydown', (e) => {
  if (!e.target.matches?.('[data-list-in]')) return;
  if (e.key === 'Enter' && !e.defaultPrevented) { e.preventDefault(); listAdd(e.target); } // (a suggestion picked with Enter was added already)
  else if (e.key === 'Backspace' && !e.target.value) {
    const box = e.target.closest('.list-pick');
    const items = splitList(box.querySelector('input[type="hidden"]').value);
    if (items.length) { items.pop(); listSet(box, items); }
  }
});
// × on mousedown: the input keeps the focus (a blur would add its text and redraw
// the chips before the click); click only for the keyboard (Enter / Space)
const listDel = (e) => {
  const del = e.target.closest?.('[data-list-del]');
  if (!del || (e.type === 'click' && e.detail !== 0)) return;
  e.preventDefault();
  const box = del.closest('.list-pick');
  const items = splitList(box.querySelector('input[type="hidden"]').value);
  items.splice(Number(del.dataset.listDel), 1);
  listSet(box, items);
  if (e.type === 'click') box.querySelector('[data-list-in]').focus(); // the button is gone: keep the keyboard in the field
};
document.addEventListener('mousedown', listDel);
document.addEventListener('click', listDel);

/* ---------------- add / edit form ---------------- */
/** Most frequent values of a day field, or of an activity field when `actKey`. */
function topValues(key, n = 40, { actKey = false, sport = null } = {}) {
  const counts = new Map();
  const add = (v) => { v = String(v || '').trim(); if (v) counts.set(v, (counts.get(v) || 0) + 1); };
  for (const d of App.days) {
    // place and weather are per activity since 1.0.17 (the day's are joined summaries)
    if (!actKey && !['location', 'weather'].includes(key)) { add(d[key]); continue; }
    for (const a of d.activities) {
      if (sport && a.sport !== sport) continue;
      const v = key in a ? a[key] : a.details?.[key];
      if (key === 'summit') splitList(v).forEach(add); else add(v); // several summits per tour (1.2.9)
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map((e) => e[0]);
}

/* ---------------- place & summit suggestions ---------------- */
/*
 * Inputs with data-ac="location" | "summit" get a short list of suggestions
 * while typing (no long dropdown): your own entries first, then (location)
 * FTT resorts, then the ski areas (AT, CH, DE, IT, FR, JP, CA) and the peaks of the
 * Alps from data/places.json (OpenStreetMap, ODbL – tools/build-places.js), loaded
 * on first use. Matching ignores case, accents and punctuation ("kuhtai",
 * "st anton"); every typed word must occur, word starts rank first.
 */
const acNorm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss')
  .replace(/\bsankt\b/g, 'st').replace(/[^a-z0-9]+/g, ' ').trim();
const Places = { data: null, loading: null };
function loadPlaces() {
  if (!Places.loading) {
    Places.loading = fetch('/app/data/places.json').then((r) => (r.ok ? r.json() : Promise.reject(new Error(r.status)))).then((d) => {
      Places.data = {
        resorts: d.resorts.map(([name, lat, lon, cc]) => ({ name, kind: 'resort', key: acNorm(name), lat, lon, cc })),
        peaks: d.peaks.map(([name, ele, lat, lon, cc]) => ({ name, kind: 'peak', ele, key: acNorm(name), lat, lon, cc })),
      };
      // height of the highest peak of a name, for own entries of that name
      Places.data.eleOf = new Map();
      for (const p of Places.data.peaks) if (!Places.data.eleOf.has(p.key)) Places.data.eleOf.set(p.key, p.ele);
      // the position of a name, if only one ski area or peak has it (else null)
      Places.data.posOf = new Map();
      for (const p of [...Places.data.resorts, ...Places.data.peaks]) {
        if (p.lat == null) continue;
        Places.data.posOf.set(p.key, Places.data.posOf.has(p.key) ? null : [p.lat, p.lon]);
      }
    }).catch(() => { Places.loading = null; }); // try again next time
  }
  return Places.loading;
}
/** The candidates of a field: own values, FTT names, ski areas, peaks.
    `only` ('resort' | 'peak' | 'both' | 'none', from the day form's
    activities, see placeFocus) says which of FTT/ski areas and peaks the
    place field offers; the summit field always offers peaks. */
function acCandidates(kind, only = 'both') {
  const own = (kind === 'location' ? topValues('location', 500) : topValues('summit', 500, { actKey: true }))
    .map((name) => {
      const key = acNorm(name);
      const pos = Places.data?.posOf.get(key);
      return { name, kind: 'own', key, ele: Places.data?.eleOf.get(key), lat: pos?.[0], lon: pos?.[1] };
    });
  const out = [own];
  const resorts = kind === 'location' && (only === 'resort' || only === 'both');
  const peaks = kind !== 'location' || only === 'peak' || only === 'both';
  if (resorts) out.push(FTT_RESORTS.map(([name, official]) => ({ name, kind: 'ftt', official, key: acNorm(`${name} ${official}`) })));
  if (Places.data) {
    if (resorts) out.push(Places.data.resorts);
    if (peaks) out.push(Places.data.peaks);
  }
  return out;
}
function acMatches(kind, q, only = 'both') {
  const words = acNorm(q).split(' ').filter(Boolean);
  if (!words.length) return [];
  const qs = words.join(' ');
  const hits = [];
  const seen = new Set();
  acCandidates(kind, only).forEach((group, gi) => {
    for (const c of group) {
      const k = c.key;
      if (!words.every((w) => k.includes(w))) continue;
      const score = k.startsWith(qs) ? 0 : words.every((w) => k.startsWith(w) || k.includes(` ${w}`)) ? 1 : 2;
      const dedupe = c.name.toLowerCase();
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      hits.push({ ...c, score, gi });
    }
  });
  // word matches before substrings; own entries first (most used first), then FTT, ski areas, peaks (highest first)
  hits.sort((a, b) => a.score - b.score || a.gi - b.gi || (a.kind === 'peak' && b.kind === 'peak' ? b.ele - a.ele : 0) || (a.kind === 'own' ? 0 : a.name.localeCompare(b.name)));
  return hits.slice(0, 6);
}
const acBox = { el: null, input: null, items: [], active: -1 };
function acClose() {
  if (acBox.el) acBox.el.hidden = true;
  acBox.input = null; acBox.items = []; acBox.active = -1;
}
function acPlace() {
  const { el, input } = acBox;
  if (!el || !input || el.hidden) return;
  const r = input.getBoundingClientRect();
  const vv = window.visualViewport;
  const top = vv ? vv.offsetTop : 0;
  const bottom = vv ? vv.offsetTop + vv.height : window.innerHeight;
  el.style.left = `${r.left}px`;
  el.style.width = `${r.width}px`;
  const h = el.offsetHeight;
  // below the field, or above it when the keyboard leaves no room below
  const up = r.bottom + h + 6 > bottom && r.top - h - 6 >= top;
  el.style.top = `${up ? r.top - h - 4 : r.bottom + 4}px`;
}
function acRender() {
  const { input } = acBox;
  const items = acMatches(input.dataset.ac, input.value, input.dataset.acOnly || 'both');
  // nothing to add: no match, or exactly what is typed
  if (!items.length || (items.length === 1 && items[0].name === input.value.trim())) { acBox.el.hidden = true; acBox.items = []; return; }
  acBox.items = items;
  acBox.active = -1;
  const words = acNorm(input.value).split(' ').filter(Boolean);
  const mark = (name) => {
    // highlight the typed words where they match letter for letter (accents aside)
    const n = acNorm(name);
    if (n.length !== name.length) return esc(name);
    const on = new Array(name.length).fill(false);
    for (const w of words) { let i = n.indexOf(w); while (i >= 0) { for (let j = i; j < i + w.length; j++) on[j] = true; i = n.indexOf(w, i + w.length); } }
    let html = '';
    for (let i = 0; i < name.length; i++) html += (on[i] && !on[i - 1] ? '<b>' : '') + esc(name[i]) + (on[i] && !on[i + 1] ? '</b>' : '');
    return html;
  };
  const meta = (c) => (c.kind === 'own' ? `${t('schon eingetragen')}${c.ele ? ` · ${fmtInt(c.ele)} m` : ''}` : c.kind === 'ftt' ? `Freizeitticket Tirol${c.official !== c.name ? ` · ${esc(c.official)}` : ''}`
    : c.kind === 'resort' ? `${t('Skigebiet')}${c.cc ? ` · ${c.cc}` : ''}` : `${t('Gipfel')} · ${fmtInt(c.ele)} m${c.cc ? ` · ${c.cc}` : ''}`);
  const osm = items.some((c) => c.kind === 'resort' || c.kind === 'peak');
  acBox.el.innerHTML = items.map((c, i) => `<button type="button" class="ac-item" data-i="${i}" role="option"><span class="ac-name">${mark(c.name)}</span><span class="ac-meta">${meta(c)}</span></button>`).join('')
    + (osm ? `<div class="ac-src">${t('Gipfel & Skigebiete: © OpenStreetMap-Mitwirkende')}</div>` : '');
  acBox.el.hidden = false;
  acPlace();
}
function acPick(i) {
  const c = acBox.items[i];
  const input = acBox.input;
  if (!c || !input) return;
  input.value = c.name;
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  // the day form puts the pin there (see openForm)
  if (c.lat != null) input.dispatchEvent(new CustomEvent('ac-pick', { bubbles: true, detail: { field: input.dataset.ac, name: c.name, lat: c.lat, lon: c.lon } }));
  acClose();
}
function acSetActive(i) {
  acBox.active = i;
  acBox.el.querySelectorAll('.ac-item').forEach((b, k) => b.classList.toggle('active', k === i));
}
document.addEventListener('focusin', (e) => {
  const input = e.target;
  if (!(input instanceof HTMLInputElement) || !input.dataset.ac) return;
  if (!acBox.el) {
    acBox.el = document.createElement('div');
    acBox.el.className = 'ac-box';
    acBox.el.setAttribute('role', 'listbox');
    acBox.el.hidden = true;
    document.body.appendChild(acBox.el);
    // mousedown: pick before the input loses focus
    acBox.el.addEventListener('mousedown', (ev) => { ev.preventDefault(); const b = ev.target.closest('.ac-item'); if (b) acPick(Number(b.dataset.i)); });
  }
  acBox.input = input;
  loadPlaces().then(() => { if (acBox.input === input && document.activeElement === input && input.value.trim()) acRender(); });
  if (input.dataset.acWired) return;
  input.dataset.acWired = '1';
  input.addEventListener('input', () => { if (acBox.input === input) acRender(); });
  input.addEventListener('keydown', (ev) => {
    if (acBox.input !== input || acBox.el.hidden || !acBox.items.length) return;
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      const n = acBox.items.length;
      acSetActive(((acBox.active + (ev.key === 'ArrowDown' ? 1 : -1)) % n + n) % n);
    } else if (ev.key === 'Enter' && acBox.active >= 0) { ev.preventDefault(); acPick(acBox.active); }
    else if (ev.key === 'Escape') { ev.stopPropagation(); acClose(); }
  });
  input.addEventListener('blur', () => setTimeout(() => { if (acBox.input === input && document.activeElement !== input) acClose(); }, 120));
});
window.addEventListener('resize', acPlace);
window.visualViewport?.addEventListener('resize', acPlace);
document.addEventListener('scroll', acPlace, true);

/** The sport a new day starts with: the picked one, else the most recent. */
function defaultSport() {
  if (activeSport() !== 'all') return activeSport();
  const last = [...App.days].sort(byDateDesc)[0];
  return last?.activities[0]?.sport || 'ski';
}

const fmtHm = (s) => (s ? `${Math.floor(s / 3600)}:${String(Math.round((s % 3600) / 60)).padStart(2, '0')}` : '');
/** "2:30", "2h30", "150" (minutes), "1.5" (hours) -> seconds, '' -> null, nonsense -> NaN. */
function parseHm(v) {
  const s = String(v || '').trim().replace(',', '.');
  if (!s) return null;
  let m = /^(\d+)\s*[:h]\s*(\d{1,2})?\s*(min)?$/i.exec(s);
  if (m) return Number(m[1]) * 3600 + Number(m[2] || 0) * 60;
  m = /^(\d+)\s*(min|m)?$/i.exec(s);
  if (m) return Number(m[1]) * 60;
  m = /^(\d+\.\d+)\s*h?$/i.exec(s);
  if (m) return Math.round(Number(m[1]) * 3600);
  return NaN;
}

/**
 * The pin of an activity in the form: `pin` = a position the user or a
 * track set (an approximate one is only shown), `origin` where it came from:
 * 'track' / 'saved' (stored), 'user' (clicked or dragged here), 'summit' /
 * 'location' (from a picked suggestion); `touched` = changed in this form.
 */
function pinState(x) {
  const pin = x.coord_source && x.coord_source !== 'approx' && x.lat != null ? { lat: x.lat, lon: x.lon } : null;
  return {
    pin, touched: false, from: '', src0: x.coord_source || null, lat0: x.lat ?? null, lon0: x.lon ?? null,
    origin: x.coord_source === 'track' ? 'track' : pin ? 'saved' : null,
  };
}

/**
 * The activity form (1.0.18: entry is per activity). `day` given: the date
 * comes from it – `act` edits one of its activities, else a new one is added
 * to it. Neither: a new activity on a date of the user's choice; it joins the
 * day of that date if there is one (POST/PUT /api/days/activities).
 */
function openForm(day = null, { act = null, preset = {} } = {}) {
  if (readOnly()) return; // a kid account only looks (1.1.20)
  const existing = act;
  const d = day ? { ...day } : { date: ymd(new Date()), date_precision: 'day', season: null, year: null, day_count: 1, ...preset };
  // a new activity on a day starts with the place, weather and crew of the day's last one
  const last = day && !act ? day.activities[day.activities.length - 1] : null;
  const one = act || {
    sport: preset.sport || (last?.sport === 'ski' ? 'paragliding' : defaultSport()), type: preset.type || null, details: {}, tracks: [],
    location: last?.location ?? '', weather: last?.weather ?? '', squad: last?.squad ?? '', notes: '', rating: null, lat: null, lon: null, coord_source: null,
  };
  // the form's working copy of the activity (a list of one: the card code is shared)
  const acts = [one].map((a) => ({
    id: a.id, sport: a.sport, type: a.type || sportDef(a.sport).types[0].key, conditions: a.conditions || '',
    vertical_m: a.vertical_m ?? '', distance_km: a.distance_m ? Math.round(a.distance_m / 100) / 10 : '', duration: fmtHm(a.duration_s),
    // the track's start and end: shown in the time fields when none were typed in;
    // saved only if changed (else they keep coming from the track)
    ...(() => {
      const sp = (a.tracks || []).length ? trackSpan(a) : null;
      const hm = (ms) => { const x = new Date(ms); return `${String(x.getHours()).padStart(2, '0')}:${String(x.getMinutes()).padStart(2, '0')}`; };
      const tf = sp ? hm(sp.start) : ''; const tt = sp ? hm(sp.end) : '';
      const sameDay = sp && new Date(sp.start).toDateString() === new Date(sp.end).toDateString();
      return { trackFrom: tf, trackTo: sameDay ? tt : '', time_from: a.time_from || tf, time_to: a.time_to || (sameDay ? tt : '') };
    })(),
    details: { ...(a.details || {}) }, trackCount: (a.tracks || []).length, trackIds: (a.tracks || []).map((x) => x.id),
    // where, with whom, how it was (per activity since 1.0.17)
    location: a.location ?? d.location ?? '', weather: a.weather ?? d.weather ?? '', squad: a.squad ?? d.squad ?? '',
    notes: a.notes ?? '', rating: a.rating ?? null,
    // gear: an existing activity keeps its own; a new one starts with the default gear and follows type and date until tapped
    gear: a.id ? [...(a.gear || [])] : null, gearTouched: !!a.id, gearAll: false,
    ...pinState(a.lat !== undefined || a.id ? a : d),
  }));
  const dateMode = d.date_precision === 'day' ? 'day' : d.date_precision === 'month' ? 'month' : 'none';
  const saved = (App.crew || []).map((c) => c.name);
  const savedLc = new Set(saved.map((n) => n.toLowerCase()));
  const pastCrew = computeStats(sportDays('all'), catsFor('all')).crew.map((c) => c.name).filter((n) => !savedLc.has(n.toLowerCase())).slice(0, 10);
  const fttNames = new Set(FTT_RESORTS.map(([n]) => n.toLowerCase()));
  // undated entries: a northern season '2025/26' (southern seasons are calendar years: the year field)
  const allSeasons = isSouth() ? [] : [...new Set([...periods('season', sportDays('all')), seasonLabel(seasonStart(currentSeason()) + 1)])].sort().reverse();
  const { el, cleanups } = openDrawer(`
    <div class="drawer-head">
      <button class="btn ghost icon-btn" data-close title="${t('Abbrechen')}" aria-label="${t('Abbrechen')}">${icon('x')}</button>
      <h2>${existing ? t('Aktivität bearbeiten') : t('Neue Aktivität')}</h2>
      <button class="btn primary" form="dayform" type="submit">${t('Speichern')}</button>
    </div>
    <div class="drawer-body">
      <form id="dayform" class="form" autocomplete="off">
        <label class="field"><span>${t('Datum')}</span>
          <select name="dateMode"><option value="day">${t('Genaues Datum')}</option><option value="month">${t('Nur Monat bekannt')}</option><option value="none">${t('Datum unbekannt')}</option></select></label>
        <label class="field" data-show="day"><span>${t('Tag')}</span><input type="date" name="date_day" value="${d.date_precision === 'day' ? esc(d.date) : ''}"></label>
        <label class="field" data-show="month"><span>${t('Monat')}</span><input type="month" name="date_month" value="${d.date ? esc(d.date.slice(0, 7)) : ''}"></label>
        <label class="field" data-show="none"><span>${t('Jahr')}</span><input name="year" type="number" min="1900" max="2200" inputmode="numeric" value="${d.year ?? ''}" placeholder="${new Date().getFullYear()}"></label>
        <label class="field" data-show="none"${isSouth() ? ' hidden data-south' : ''}><span>${t('Skisaison (optional)')}</span><select name="season"><option value="">–</option>${allSeasons.map((s) => `<option ${s === d.season ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
        <label class="field" data-daycount><span>${t('Anzahl Tage')}</span><input name="day_count" type="number" min="1" max="60" value="${d.day_count || 1}"><span class="hint">${t('für Sammel-Einträge wie „3 Days“')}</span></label>

        <div class="full hint" id="join-hint" hidden></div>
        <div class="full" id="acts"></div>

        <div class="error-text full" id="form-error" hidden></div>
        ${existing ? `<div class="full"><button type="button" class="btn danger" id="del-act">${icon('trash')}${t('Aktivität löschen')}</button></div>` : ''}
      </form>
      <datalist id="dl-cond">${topValues('conditions', 40, { actKey: true }).map((v) => `<option value="${esc(v)}">`).join('')}</datalist>
      <datalist id="dl-weather">${topValues('weather').map((v) => `<option value="${esc(v)}">`).join('')}</datalist>
      <datalist id="dl-pass">${['FTT', ...topValues('pass', 40, { actKey: true })].filter((v, i, a) => a.indexOf(v) === i).map((v) => `<option value="${esc(v)}">`).join('')}</datalist>
      ${['launch', 'landing', 'glider'].map((k) => `<datalist id="dl-${k}">${topValues(k, 60, { actKey: true }).map((v) => `<option value="${esc(v)}">`).join('')}</datalist>`).join('')}
    </div>`, {
    onClose: () => { if (day) openDay(day.id); else closeDrawer(); },
  });
  const form = el.querySelector('#dayform');
  const actsEl = el.querySelector('#acts');
  let autoPin = false;
  let pickers = []; // one pin picker per activity card

  const detailInput = (a, f) => {
    const v = a.details[f.key] ?? '';
    const ph = f.placeholder ? ` placeholder="${esc(L10N(f.placeholder))}"` : '';
    if (f.kind === 'select') {
      const opts = ['', ...f.options];
      if (v && !opts.includes(String(v))) opts.push(String(v)); // e.g. "2/3" from an old log
      return `<select data-d="${f.key}">${opts.map((o) => `<option value="${esc(o)}" ${o === String(v) ? 'selected' : ''}>${o ? esc(optionLabel(f, o)) : '–'}</option>`).join('')}</select>`;
    }
    if (f.kind === 'multi') return multiPick(f, v);
    if (f.kind === 'int' || f.kind === 'num') return `<input data-d="${f.key}" type="number" inputmode="decimal" min="${f.min}" max="${f.max}" step="${f.kind === 'num' ? '0.1' : '1'}" value="${esc(v)}"${ph}>`;
    if (f.kind === 'list') return listPickHtml(f, v, 'd');
    if (f.key === 'summit') return `<input data-d="summit" data-ac="summit" autocomplete="off" maxlength="${f.max || 200}" value="${esc(v)}"${ph}>`;
    if (f.kind === 'point') return pointPickHtml(f, v, (a.trackIds || []).length > 0);
    if (f.key === 'pass') {
      // big tap targets instead of the datalist's tiny arrow (phones): FTT, your passes, the most used
      const picks = ['FTT', ...(App.passes || []).map((p) => p.name), ...topValues('pass', 12, { actKey: true })]
        .filter((x, i, arr) => x && arr.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i).slice(0, 6);
      return `<input data-d="pass" maxlength="${f.max || 200}" value="${esc(v)}" list="dl-pass"${ph}>
        <span class="pick-chips">${picks.map((x) => `<button type="button" class="chip sm${String(v).trim().toLowerCase() === x.toLowerCase() ? ' active' : ''}" data-pick="${esc(x)}">${esc(x)}</button>`).join('')}</span>`;
    }
    const list = ['launch', 'landing', 'glider'].includes(f.key) ? ` list="dl-${f.key}"` : '';
    return `<input data-d="${f.key}" maxlength="${f.max || 200}" value="${esc(v)}"${list}${ph}>`;
  };
  const actCard = (a, i) => {
    const sp = sportDef(a.sport);
    const fields = sp.fields.filter((f) => !f.types || f.types.includes(a.type));
    const ph = sp.placeholders || {};
    return `<div class="act-card" data-i="${i}" style="--c:${actColor(a)}">
      <div class="act-card-head">
        
        <select data-k="sport" aria-label="${t('Sportart')}">${SPORTS.map((s) => `<option value="${s.key}" ${s.key === a.sport ? 'selected' : ''}>${esc(sportLabel(s.key))}</option>`).join('')}</select>
        <div class="spacer"></div>
        ${acts.length > 1 ? `<button type="button" class="btn sm ghost danger" data-remove title="${t('Aktivität entfernen')}" aria-label="${t('Aktivität entfernen')}">${icon('trash')}</button>` : ''}
      </div>
      ${sp.types.length > 1 ? `<div class="typepick">${sp.types.map((x) => `<button type="button" data-type="${x.key}" class="${x.key === a.type ? 'active' : ''}" style="--c:var(${x.color})">${icon(x.icon || sp.icon)}<span>${esc(L10N(x.label))}${x.hint ? `<small>${esc(L10N(x.hint))}</small>` : ''}</span></button>`).join('')}</div>` : ''}
      <div class="form act-fields">
        <label class="field"><span>${t('Bedingungen')}</span><input data-k="conditions" list="dl-cond" value="${esc(a.conditions)}" placeholder="${esc(ph.conditions || '')}"></label>
        <label class="field"><span>${isAssisted(a) ? t('Höhenmeter (optional)') : t('Höhenmeter (Aufstieg)')}</span><input data-k="vertical_m" type="number" min="0" max="20000" step="1" inputmode="numeric" value="${esc(a.vertical_m)}"></label>
        <label class="field"><span>${t('Distanz (km)')}</span><input data-k="distance_km" type="number" min="0" max="2000" step="0.1" inputmode="decimal" value="${esc(a.distance_km)}"></label>
        <label class="field"><span>${t('Dauer (h:mm)')}</span><input data-k="duration" value="${esc(a.duration)}" placeholder="2:30"></label>
        <div class="field act-times"><span>${t('Uhrzeit (optional)')}</span><div class="time-pair"><input data-k="time_from" type="time" step="60" value="${esc(a.time_from)}" aria-label="${t('Start')}" title="${t('Start')}"><span aria-hidden="true">–</span><input data-k="time_to" type="time" step="60" value="${esc(a.time_to)}" aria-label="${t('Ende')}" title="${t('Ende')}"></div>${a.trackFrom ? `<small class="muted">${t('Aus dem Track – du kannst sie ändern')}</small>` : a.trackCount ? `<small class="muted">${t('Leer lassen: kommt aus dem Track')}</small>` : ''}</div>
        ${fields.map((f) => {
          // a dropdown of checkboxes must not sit in a <label> (a click on the name would tick the first box)
          const tag = f.kind === 'multi' || f.kind === 'point' || f.kind === 'list' ? 'div' : 'label'; // point and list fields hold buttons
          const [ifKey, ifVal] = Object.entries(f.showIf || {})[0] || [];
          const cond = ifKey ? ` data-showif="${ifKey}" data-showval="${esc(ifVal)}"${String(a.details[ifKey] ?? '') === ifVal ? '' : ' hidden'}` : '';
          return `<${tag} class="field"${cond}><span>${esc(L10N(f.label))}</span>${detailInput(a, f)}${f.key === 'pass' ? `<span class="hint">${t('„FTT“ = Freizeitticket Tirol')}</span>` : ''}${f.key === 'summit' && placeIsSummit(a) ? `<span class="hint">${t('Der erste ist der Ort der Tour.')}</span>` : ''}</${tag}>`;
        }).join('')}
      </div>
      <div class="form act-context">
        <label class="field full"${placeIsSummit(a) ? ' hidden' : ''}><span>${t('Ort')}</span><div class="loc-row"><input data-k="location" data-ac="location" data-ac-only="${placeFocus(a)}" autocomplete="off" maxlength="200" value="${esc(a.location)}" placeholder="${t('z. B. Kühtai, Rangger Köpfl, Gardasee …')}">
          ${(a.sport === 'ski' && a.type === 'resort') || (a.sport === 'bike' && a.type === 'downhill') ? `<select data-ftt aria-label="${t('FTT-Skigebiet wählen')}"><option value="">${t('FTT-Skigebiet …')}</option>${FTT_RESORTS.map(([n, official]) => `<option value="${esc(n)}">${esc(n)}${official !== n ? ` – ${esc(official)}` : ''}</option>`).join('')}</select>` : ''}</div></label>
        <label class="field"><span>${t('Wetter')}</span><input data-k="weather" list="dl-weather" maxlength="200" value="${esc(a.weather)}" placeholder="Bluebird, Föhn, Gewitter …"></label>
        <div class="field"><span>${t('Bewertung')}</span><div class="starpick">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-star="${n}" aria-label="${tn(n, '{n} Stern', '{n} Sterne')}">★</button>`).join('')}</div></div>
        <label class="field full"><span>${t('Crew')}</span><input data-k="squad" maxlength="300" value="${esc(a.squad)}" placeholder="${t('Namen, mit Komma getrennt')}">${saved.length || i ? '' : `<span class="hint">${t('Tipp: Familie & Freunde unter „Mehr → Meine Crew“ speichern, dann sind sie hier mit einem Klick drin.')}</span>`}
          <div class="suggest" data-crew-suggest></div></label>
        <div class="field full"><span>${t('Ausrüstung')}</span><div class="gearpick" data-gearpick></div></div>
        <label class="field full"><span>${t('Notizen')}</span><textarea data-k="notes" maxlength="5000" placeholder="${t('Was war besonders?')}">${esc(a.notes)}</textarea></label>
        <div class="field full"><span>${t('Position auf der Karte')}</span>
          <div class="pinmap" data-pinmap></div>
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:4px">
            <span class="hint" data-pin-hint></span><div style="flex:1"></div>
            <button type="button" class="btn sm" data-pin-big>${icon('map')}${t('Große Karte')}</button>
            <button type="button" class="btn sm" data-pin-clear>${icon('x')}${t('Pin entfernen')}</button>
          </div>
          <label class="check" data-apply-wrap><input type="checkbox" data-apply>${t('Position für alle Aktivitäten an diesem Ort übernehmen')}</label>
        </div>
      </div>
      ${a.trackCount ? `<div class="hint">${icon('route')} ${tn(a.trackCount, '{n} GPS-Track – Höhenmeter, Distanz und Dauer kommen aus dem Track, wenn du sie leer lässt', '{n} GPS-Tracks – Höhenmeter, Distanz und Dauer kommen aus den Tracks, wenn du sie leer lässt')}</div>` : ''}
    </div>`;
  };
  /**
   * The pin part of an activity for the API: a pin moved or removed here is
   * sent; without a pin, a position the user set (or a track gave) for the
   * same place on another activity is reused.
   */
  const pinBody = (a) => {
    if (a.touched) return { lat: a.pin ? a.pin.lat : null, lon: a.pin ? a.pin.lon : null };
    const loc = a.location.trim().toLowerCase();
    if (a.pin || !loc) return {};
    const fromForm = acts.find((x) => x !== a && x.pin && x.origin !== 'track' && x.location.trim().toLowerCase() === loc);
    if (fromForm) return { lat: fromForm.pin.lat, lon: fromForm.pin.lon };
    const same = App.days.flatMap((x) => x.activities).find((x) => x.id !== a.id && x.lat != null && (x.coord_source === 'manual' || x.coord_source === 'track') && (x.location || '').trim().toLowerCase() === loc);
    return same ? { lat: same.lat, lon: same.lon } : {};
  };
  /** Reads the inputs of every card back into `acts`. */
  const collect = () => {
    actsEl.querySelectorAll('.act-card').forEach((card) => {
      const a = acts[Number(card.dataset.i)];
      card.querySelectorAll('[data-list-in]').forEach(listAdd); // a summit typed but not added yet
      card.querySelectorAll('[data-k]').forEach((inp) => { if (inp.dataset.k !== 'sport') a[inp.dataset.k] = inp.value; });
      card.querySelectorAll('[data-d]').forEach((inp) => { a.details[inp.dataset.d] = inp.value; });
      card.querySelectorAll('[data-multi]').forEach((m) => { a.details[m.dataset.multi] = [...m.querySelectorAll('input:checked')].map((x) => x.value).join(','); });
      if (placeIsSummit(a)) a.location = splitList(a.details.summit)[0] || '';
    });
  };
  // what the place field suggests besides the user's own places: what the
  // day's activities benefit from (`places` in sports.js) – ski areas on a
  // resort day, peaks on a hike or tour, both for a flight or a mix, nothing
  // from OpenStreetMap for a swim or a road ride
  function placeFocus(a) {
    const f = new Set(typeDef(a.sport, a.type)?.places || []);
    return f.size === 2 ? 'both' : f.size === 1 ? [...f][0] : 'none';
  }
  const drawActs = () => {
    pickers.forEach((p) => p.destroy());
    actsEl.innerHTML = acts.map(actCard).join('');
    actsEl.querySelectorAll('[data-point]').forEach(updatePointBox);
    pickers = [...actsEl.querySelectorAll('.act-card')].map((card) => {
      const a = acts[Number(card.dataset.i)];
      const shown = a.pin || (a.src0 === 'approx' && !a.touched && a.lat0 != null ? { lat: a.lat0, lon: a.lon0 } : null);
      const p = mountPinPicker(card.querySelector('[data-pinmap]'), {
        lat: shown?.lat ?? null, lon: shown?.lon ?? null, approx: !a.pin && !!shown, color: () => actColor(a),
        onChange: (ll) => {
          a.pin = ll ? { lat: ll.lat, lon: ll.lng } : null;
          a.touched = true;
          if (!autoPin) { a.origin = ll ? 'user' : null; a.from = ''; }
          syncCard(card);
        },
      });
      return p;
    });
    sync();
  };

  const sync = () => {
    const mode = form.dateMode.value;
    el.querySelectorAll('[data-show]').forEach((x) => { x.hidden = x.dataset.show !== mode || x.hasAttribute('data-south'); });
    el.querySelector('[data-daycount]').hidden = !(mode !== 'day' || (d.day_count || 1) > 1);
    actsEl.querySelectorAll('.act-card').forEach(syncCard);
  };
  /** Stars, crew suggestions and the pin line of one activity card. */
  const syncCard = (card) => {
    const i = Number(card.dataset.i);
    const a = acts[i];
    card.querySelectorAll('[data-star]').forEach((b) => b.classList.toggle('on', !!a.rating && Number(b.dataset.star) <= a.rating));
    const names = new Set(squadNames(card.querySelector('[data-k="squad"]').value).map((n) => n.toLowerCase()));
    card.querySelector('[data-crew-suggest]').innerHTML = [
      ...saved.filter((c) => !names.has(c.toLowerCase())).map((c) => `<button type="button" class="fav" data-crew="${esc(c)}">+ ${esc(c)}</button>`),
      ...pastCrew.filter((c) => !names.has(c.toLowerCase())).map((c) => `<button type="button" data-crew="${esc(c)}">+ ${esc(c)}</button>`),
    ].join('');
    const loc = card.querySelector('[data-k="location"]').value.trim();
    card.querySelector('[data-pin-hint]').textContent = a.pin
      ? `${a.pin.lat.toFixed(5)}, ${a.pin.lon.toFixed(5)}${a.src0 === 'track' && !a.touched ? ` · ${t('vom GPS-Track')}` : a.from ? ` · ${t('von „{name}“ (OpenStreetMap)', { name: a.from })}` : ''}`
      : a.src0 === 'approx' && !a.touched ? t('Ungefähre Position aus dem Ortsnamen – klick auf die Karte für den genauen Punkt') : t('Klick auf die Karte, um den Ort zu markieren');
    card.querySelector('[data-apply-wrap]').hidden = !(a.pin && a.touched && loc);
    const date = form.dateMode.value === 'day' ? form.date_day.value : '';
    if (!a.gearTouched) a.gear = gearDefaultsFor(a.sport, a.type, date);
    card.querySelector('[data-gearpick]').innerHTML = gearPickHtml(a, date);
    pickers[i]?.refreshIcon();
  };
  form.dateMode.value = dateMode;
  form.dateMode.addEventListener('change', sync);
  // which day the activity will belong to (an exact date joins the day there)
  const joinHint = () => {
    const box = el.querySelector('#join-hint');
    const date = form.dateMode.value === 'day' ? form.date_day.value : '';
    const other = date && App.days.find((x) => x.date === date && x.date_precision === 'day' && x.id !== existing?.day_id);
    box.hidden = !other;
    if (other) box.textContent = t('Kommt zum Tag {date} dazu – mit {acts}.', { date: fmtDayDate(other, { long: false }), acts: other.activities.map(actLabel).join(', ') });
  };
  form.date_day.addEventListener('change', joinHint);
  form.date_day.addEventListener('change', sync); // the default gear depends on the date
  form.date_day.addEventListener('input', joinHint);
  form.dateMode.addEventListener('change', joinHint);
  joinHint();
  el.querySelector('#del-act')?.addEventListener('click', async () => {
    const alone = day && day.activities.length === 1;
    if (!(await confirmDialog(t('Aktivität löschen?'), alone ? t('Es ist die einzige Aktivität des Tages – der Tag wird mitgelöscht.') : t('Die Aktivität wird mit ihren Tracks gelöscht.'), t('Löschen')))) return;
    try {
      await Api.post('/api/days/bulk-delete', { activities: [existing.id] });
      await loadDays();
      closeDrawer(true);
      toast(t('Aktivität gelöscht'));
      renderView(App.view === 'day' ? 'days' : App.view);
      if (!alone && day) { location.hash = `#/day/${day.id}`; if (location.hash === `#/day/${day.id}`) openDay(day.id); }
    } catch (e) { toast(e.message, true); }
  });
  actsEl.addEventListener('input', (e) => {
    const card = e.target.closest('.act-card');
    if (card && (e.target.dataset.k === 'squad' || e.target.dataset.k === 'location')) syncCard(card);
  });

  // map points (put-in / take-out): big map, from the track (start / end), remove
  actsEl.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-point-map], [data-point-track], [data-point-clear]');
    if (!b) return;
    e.preventDefault();
    const box = b.closest('[data-point]');
    const card = b.closest('.act-card');
    const a = acts[Number(card.dataset.i)];
    const inp = box.querySelector('input[data-d]');
    const setPoint = (ll) => { inp.value = ll ? `${ll.lat.toFixed(6)},${ll.lng.toFixed(6)}` : ''; updatePointBox(box); };
    if (b.hasAttribute('data-point-clear')) { setPoint(null); return; }
    if (b.hasAttribute('data-point-track')) {
      try {
        const ids = a.trackIds || [];
        const tr = await Api.get(`/api/tracks/${box.dataset.point === 'take_out' ? ids[ids.length - 1] : ids[0]}`);
        const pts = (tr.points || []).filter((p) => p[0] || p[1]);
        const p = box.dataset.point === 'take_out' ? pts[pts.length - 1] : pts[0];
        if (p) setPoint(L.latLng(p[0], p[1])); else toast(t('Der Track hat keine Position.'), true);
      } catch (err) { toast(err.message, true); }
      return;
    }
    // the big map: starts at this point, else the activity's other point, its pin or the last view
    collect();
    const other = Object.values(a.details).map(parsePoint).find(Boolean);
    const own = parsePoint(inp.value);
    const center = own || other || (a.pin ? [a.pin.lat, a.pin.lng ?? a.pin.lon] : [47.2, 11.35]);
    openBigPinMap({ pin: own ? L.latLng(own) : null, center, zoom: own || other || a.pin ? 13 : 9, color: () => actColor(a), onApply: (ll) => setPoint(ll) });
  });

  // the pass field's chips: tap to fill in, tap the chosen one again to clear
  actsEl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-pick]');
    if (!b) return;
    e.preventDefault();
    const box = b.closest('.field');
    const inp = box.querySelector('input[data-d]');
    const on = !b.classList.contains('active');
    inp.value = on ? b.dataset.pick : '';
    box.querySelectorAll('[data-pick]').forEach((x) => x.classList.toggle('active', on && x === b));
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  });
  actsEl.addEventListener('input', (e) => {
    if (e.target.dataset?.d !== 'pass') return;
    const v = e.target.value.trim().toLowerCase();
    e.target.closest('.field').querySelectorAll('[data-pick]').forEach((x) => x.classList.toggle('active', x.dataset.pick.toLowerCase() === v));
  });
  actsEl.addEventListener('change', (e) => {
    const card = e.target.closest('.act-card');
    if (!card) return;
    const multi = e.target.closest('[data-multi]');
    if (multi) {
      const boxes = [...multi.querySelectorAll('input')];
      // "Keine bemerkt" and a sign exclude each other
      if (e.target.checked && e.target.value === 'none') boxes.forEach((b) => { if (b !== e.target) b.checked = false; });
      else if (e.target.checked) boxes.forEach((b) => { if (b.value === 'none') b.checked = false; });
      const picked = boxes.filter((b) => b.checked).map((b) => b.parentElement.textContent.trim());
      multi.querySelector('summary span').textContent = picked.length ? picked.join(', ') : '–';
      return;
    }
    if (e.target.dataset.d) {
      card.querySelectorAll(`[data-showif="${e.target.dataset.d}"]`).forEach((x) => { x.hidden = e.target.value !== x.dataset.showval; });
      return;
    }
    if (e.target.matches('[data-ftt]')) {
      const v = e.target.value;
      if (!v) return;
      collect();
      const a = acts[Number(card.dataset.i)];
      a.location = v;
      if (!String(a.details.pass || '').trim()) a.details.pass = 'FTT';
      drawActs();
      return;
    }
    // typing an FTT resort's name also fills in the pass, if it's still empty
    if (e.target.dataset.k === 'location') {
      const a = acts[Number(card.dataset.i)];
      const isFtt = fttNames.has(e.target.value.trim().toLowerCase());
      if (((a.sport === 'ski' && a.type === 'resort') || (a.sport === 'bike' && a.type === 'downhill')) && isFtt && !String(a.details.pass || '').trim()) { collect(); a.details.pass = 'FTT'; drawActs(); }
      return;
    }
    if (e.target.dataset.k !== 'sport') return;
    collect();
    const a = acts[Number(card.dataset.i)];
    a.sport = e.target.value;
    a.type = sportDef(a.sport).types[0].key;
    drawActs();
  });
  actsEl.addEventListener('click', async (e) => {
    const card = e.target.closest('.act-card');
    if (!card) return;
    const i = Number(card.dataset.i);
    const typeBtn = e.target.closest('[data-type]');
    if (typeBtn) {
      collect();
      const a = acts[i];
      a.type = typeBtn.dataset.type;
      // a tour has no place of its own: the place joins its summits (as on the server)
      if (placeIsSummit(a) && a.location.trim()) {
        const list = splitList(a.details.summit);
        if (!list.some((x) => x.toLowerCase() === a.location.trim().toLowerCase())) list.push(a.location.trim());
        a.details.summit = list.join(LIST_SEP);
        a.location = list[0];
      }
      drawActs();
      return;
    }
    const gearBtn = e.target.closest('[data-gear]');
    if (gearBtn) {
      const a = acts[i];
      const id = Number(gearBtn.dataset.gear);
      a.gearTouched = true;
      a.gear = a.gear.includes(id) ? a.gear.filter((x) => x !== id) : [...a.gear, id];
      syncCard(card);
      return;
    }
    if (e.target.closest('[data-gear-all]')) { acts[i].gearAll = true; syncCard(card); return; }
    const star = e.target.closest('[data-star]');
    if (star) { const n = Number(star.dataset.star); acts[i].rating = acts[i].rating === n ? null : n; syncCard(card); return; }
    const crew = e.target.closest('[data-crew]');
    if (crew) {
      const inp = card.querySelector('[data-k="squad"]');
      const cur = inp.value.trim();
      inp.value = cur ? `${cur.replace(/[,\s]+$/, '')}, ${crew.dataset.crew}` : crew.dataset.crew;
      syncCard(card);
      return;
    }
    if (e.target.closest('[data-pin-clear]')) { pickers[i]?.clear(); return; }
    if (e.target.closest('[data-pin-big]')) { pickers[i]?.expand(); return; }
    if (e.target.closest('[data-remove]')) {
      collect();
      if (acts[i].trackCount && !(await confirmDialog(t('Aktivität entfernen?'), tn(acts[i].trackCount, 'Ihr GPS-Track wird beim Speichern gelöscht.', 'Ihre {n} GPS-Tracks werden beim Speichern gelöscht.'), t('Entfernen')))) return;
      acts.splice(i, 1);
      drawActs();
    }
  });
  el.querySelector('#add-act')?.addEventListener('click', () => {
    collect();
    const last = acts[acts.length - 1];
    const next = last?.sport === 'ski' ? 'paragliding' : defaultSport();
    // a new activity of the same day: same place, weather and crew to start with
    acts.push({
      sport: next, type: sportDef(next).types[0].key, conditions: '', vertical_m: '', distance_km: '', duration: '', time_from: '', time_to: '', details: {}, trackCount: 0,
      location: last?.location || '', weather: last?.weather || '', squad: last?.squad || '', notes: '', rating: null,
      ...pinState(last?.pin ? { ...last.pin, coord_source: 'manual' } : {}),
    });
    drawActs();
    actsEl.lastElementChild?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });
  // a picked peak or ski area places the pin – never over one set by hand
  // here or one from a GPS track; a summit wins over a place
  el.addEventListener('ac-pick', (e) => {
    const card = e.target.closest?.('.act-card');
    if (!card) return;
    const i = Number(card.dataset.i);
    const a = acts[i];
    const { field, name, lat, lon } = e.detail;
    if (a.origin === 'user' || a.origin === 'track' || (field === 'location' && a.origin === 'summit')) return;
    const first = splitList(card.querySelector('[data-d="summit"]')?.value)[0];
    if (field === 'summit' && a.origin === 'summit' && first && first.toLowerCase() !== String(name).toLowerCase()) return;
    autoPin = true;
    pickers[i].setPin([lat, lon]);
    autoPin = false;
    a.origin = field === 'summit' ? 'summit' : 'location';
    a.from = name;
    syncCard(card);
  });
  cleanups.push(() => pickers.forEach((p) => p.destroy()));
  drawActs();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    collect();
    const err = el.querySelector('#form-error');
    const fail = (msg) => { err.textContent = msg; err.hidden = false; };
    err.hidden = true;
    const mode = form.dateMode.value;
    const activities = [];
    for (const a of acts) {
      const duration = parseHm(a.duration);
      if (Number.isNaN(duration)) { fail(t('Die Dauer bitte als h:mm eingeben, z. B. 2:30.')); return; }
      if (a.time_from && a.time_to && a.time_to <= a.time_from) { fail(t('Die Endzeit muss nach der Startzeit liegen.')); return; }
      // both times, no duration and no track: the duration is the time between them
      const mins = (hm) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
      const fromTimes = duration == null && a.time_from && a.time_to && !a.trackCount ? (mins(a.time_to) - mins(a.time_from)) * 60 : null;
      const details = Object.fromEntries(Object.entries(a.details).filter(([, v]) => v !== '' && v != null));
      activities.push({
        ...(a.id ? { id: a.id } : {}),
        sport: a.sport, type: a.type, conditions: a.conditions, details,
        vertical_m: a.vertical_m === '' ? null : Number(a.vertical_m),
        distance_m: a.distance_km === '' ? null : Math.round(Number(a.distance_km) * 1000),
        duration_s: duration ?? fromTimes,
        // the track's own times stay "from the track" (not stored)
        time_from: a.time_from && a.time_from !== a.trackFrom ? a.time_from : null,
        time_to: a.time_to && a.time_to !== a.trackTo ? a.time_to : null,
        location: a.location, weather: a.weather, squad: a.squad, notes: a.notes, rating: a.rating,
        gear: a.gear || [],
        ...pinBody(a),
      });
    }
    const { id: _id, ...activity } = activities[0];
    const body = {
      date: mode === 'day' ? form.date_day.value : mode === 'month' ? form.date_month.value : null,
      day_count: mode === 'day' && (d.day_count || 1) <= 1 ? 1 : Number(form.day_count.value || 1),
      activity,
      applyPinToSameLocation: [...actsEl.querySelectorAll('[data-apply]')].some((x) => x.checked && !x.closest('[hidden]')),
    };
    if (mode === 'none') {
      body.season = (!isSouth() && form.season.value) || null;
      body.year = form.year.value ? Number(form.year.value) : null;
      if (!body.season && !body.year) { fail(isSouth() ? t('Ohne Datum brauch ich ein Jahr.') : t('Ohne Datum brauch ich ein Jahr oder eine Skisaison.')); return; }
    }
    if (mode === 'day' && !body.date) { fail(t('Bitte wähl ein Datum.')); return; }
    if (mode === 'month' && !body.date) { fail(t('Bitte wähl einen Monat.')); return; }
    try {
      const savedDay = existing ? await Api.put(`/api/days/activities/${existing.id}`, body) : await Api.post('/api/days/activities', body);
      await loadDays(); // a moved activity may have changed (or emptied) another day
      closeDrawer(true);
      toast(existing ? t('Gespeichert') : t('Aktivität eingetragen'));
      // show the new day: switch sport/period if it would be hidden
      if (!existing) {
        const sp = activeSport();
        if (sp !== 'all' && !savedDay.activities.some((a) => a.sport === sp)) { App.sport = 'all'; localStorage.setItem(SPORT_KEY, 'all'); }
        const kind = activeKind();
        const p = periodOf(savedDay, kind);
        if (p && activePeriod(kind) !== 'all' && activePeriod(kind) !== p) { App.periods[kind] = p; localStorage.setItem(`${PERIOD_KEY}${kind}`, p); }
      }
      renderView(App.view === 'day' ? 'days' : App.view);
      location.hash = `#/day/${savedDay.id}`;
      if (location.hash === `#/day/${savedDay.id}`) openDay(savedDay.id);
    } catch (ex) { fail(ex.message); }
  });
}

/* ---------------- overview map ---------------- */
function viewMap(main) {
  const sport = activeSport();
  const period = activePeriod();
  const cats = catsFor(sport);
  const days0 = inPeriod(sportDays(), period);
  const shownCats = cats.filter((c) => days0.some((d) => d.cats.includes(c.key)));
  const state = { cats: new Set(cats.map((c) => c.key)), tracks: true, pins: true };
  main.innerHTML = `<div class="mapwrap"><div id="bigmap"></div>
    <aside class="map-panel" id="mappanel">
      <div style="display:flex;align-items:center;gap:8px"><h2 style="flex:1">${t('Karte')}</h2><button class="btn sm ghost map-toggle" id="mp-toggle" title="${t('Ein-/ausklappen')}" aria-label="${t('Ein-/ausklappen')}">${icon('layers')}</button></div>
      <div class="collapsible">
        <div class="muted small" id="mp-sum"></div>
        ${sportBar()}
        ${periodBar()}
        ${shownCats.length > 1 ? shownCats.map((c) => `<div class="row"><label class="check"><input type="checkbox" data-c="${c.key}" checked><i class="swatch" style="background:${c.color}"></i>${esc(c.label)}</label></div>`).join('') : ''}
        <div class="row"><label class="check"><input type="checkbox" data-l="tracks" checked>${icon('route').replace('<svg', '<svg width="15" height="15"')}${t('GPS-Tracks')}</label><label class="check"><input type="checkbox" data-l="pins" checked>${icon('pin').replace('<svg', '<svg width="15" height="15"')}${t('Orte')}</label></div>
        <div class="list" id="mp-list"></div>
      </div>
    </aside></div>`;
  wireBars(main);
  main.querySelector('#mp-toggle').addEventListener('click', () => main.querySelector('#mappanel').classList.toggle('collapsed'));
  if (window.innerWidth <= 860) main.querySelector('#mappanel').classList.add('collapsed');
  const catColor = new Map(cats.map((c) => [c.key, c.color]));
  let previews = [];
  const draw = () => {
    const days = days0.filter((d) => d.cats.some((c) => state.cats.has(c)));
    const withPos = days.filter((d) => d.lat != null);
    const ids = new Set(days.map((d) => d.id));
    const pv = previews.filter((p) => ids.has(p.day_id) && (sport === 'all' || p.sport === sport) && state.cats.has(sport === 'all' ? p.sport : p.type));
    // pins per activity position (placeRows): a day at two places has two pins
    BigMap.mount(main.querySelector('#bigmap'), state.pins ? days.flatMap(placeRows) : [], { previews: state.tracks ? pv : [], cats, sport, days });
    // counted in activities, like everything outside the ski tab
    const actsShown = days.flatMap((d) => d.acts);
    const missing = actsShown.filter((a) => a.lat == null).length;
    main.querySelector('#mp-sum').textContent = `${t('{shown} von {total} Aktivitäten auf der Karte', { shown: actsShown.length - missing, total: actsShown.length })} · ${tn(pv.length, '{n} Track', '{n} Tracks')}${missing ? ` · ${t('{n} ohne Position', { n: missing })}` : ''}`;
    const places = computeStats(withPos.flatMap(actRows).filter((r) => r.lat != null), cats).places.slice(0, 12);
    main.querySelector('#mp-list').innerHTML = places.map((p, i) => {
      const top = Object.entries(p.byCat).sort((a, b) => b[1] - a[1])[0]?.[0];
      return `<a href="#" data-i="${i}"><i class="swatch" style="background:${catColor.get(top) || 'var(--accent)'}"></i><span class="grow">${esc(p.name)}</span><span class="muted num">${p.total}</span></a>`;
    }).join('');
    main.querySelectorAll('#mp-list a').forEach((a) => a.addEventListener('click', (e) => {
      e.preventDefault();
      const p = places[Number(a.dataset.i)];
      const a = p.days.flatMap((x) => x.acts).find((x) => x.lat != null && (x.location || '').trim().toLowerCase() === p.name.toLowerCase()) || p.days.find((x) => x.lat != null);
      if (a) BigMap.flyTo(a.lat, a.lon);
      if (window.innerWidth <= 860) main.querySelector('#mappanel').classList.add('collapsed');
    }));
  };
  main.querySelectorAll('[data-c]').forEach((c) => c.addEventListener('change', () => { if (c.checked) state.cats.add(c.dataset.c); else state.cats.delete(c.dataset.c); draw(); }));
  main.querySelectorAll('[data-l]').forEach((c) => c.addEventListener('change', () => { state[c.dataset.l] = c.checked; draw(); }));
  App.cleanup.push(() => BigMap.destroy());
  draw();
  Api.get('/api/tracks/previews').then((p) => { previews = p; if (App.view === 'map') draw(); }).catch((e) => toast(e.message, true));
}

/* ---------------- import ---------------- */
const STRAVA_MAP_KEY = 'odd_strava_map';
// types that moved to another sport (db.js MOVED_TYPES): remembered import choices still name the old key
const MOVED_KEYS = { 'hiking:trail_run': 'running:trail', 'water:surf': 'surfing:surf', 'water:dive': 'diving:scuba' };
const movedKey = (k) => MOVED_KEYS[k] || k;
const FILES_MAP_KEY = 'odd_files_map';

/** A progress bar with a line of text and a rough time left; call update() as often as you like. */
function progressBox(el) {
  el.innerHTML = `<div class="import-progress"><div class="ip-label"></div><div class="ip-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100"><i></i></div><div class="ip-extra small muted"></div></div>`;
  const label = el.querySelector('.ip-label');
  const track = el.querySelector('.ip-bar');
  const bar = track.querySelector('i');
  const extra = el.querySelector('.ip-extra');
  el.firstElementChild.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); // below the drop zone: keep it in sight
  let stage = null;
  let t0 = 0;
  let d0 = 0;
  return {
    update({ stage: st = '', text, done = 0, total = 0, more = '' }) {
      const now = Date.now();
      if (st !== stage) { stage = st; t0 = now; d0 = done; } // the time left is per stage
      const pct = total ? Math.min(100, (done / total) * 100) : null;
      track.classList.toggle('indeterminate', pct == null);
      bar.style.width = pct == null ? '' : `${pct}%`;
      if (pct == null) track.removeAttribute('aria-valuenow'); else track.setAttribute('aria-valuenow', String(Math.round(pct)));
      track.setAttribute('aria-label', text);
      label.textContent = text;
      let eta = '';
      const rate = (done - d0) / (now - t0);
      if (total && done < total && now - t0 > 4000 && rate > 0) {
        const left = (total - done) / rate / 1000;
        eta = left < 60 ? t('noch weniger als eine Minute') : t('noch etwa {n} min', { n: Math.round(left / 60) });
      }
      extra.textContent = [more, eta].filter(Boolean).join(' · ');
    },
  };
}

/** Polls the bulk import's progress while its scan or import request runs; returns stop(). */
function pollFilesProgress(token, onData) {
  let stopped = false;
  let timer = 0;
  const tick = async () => {
    try {
      const p = await Api.get(`/api/import/files/${token}/progress`);
      if (!stopped) onData(p);
    } catch { /* not started yet, or already gone */ }
    if (!stopped) timer = setTimeout(tick, 700);
  };
  timer = setTimeout(tick, 300);
  return () => { stopped = true; clearTimeout(timer); };
}

/** One line for the scan/import progress the server reports. */
function filesProgressView(p) {
  if (p.stage === 'unpack') {
    return { stage: 'unpack', text: t('Entpacke und suche Aktivitäten …'), done: p.done, total: p.total, more: p.found ? tn(p.found, '{n} Datei gefunden', '{n} Dateien gefunden') : '' };
  }
  if (p.stage === 'probe') return { stage: 'probe', text: t('Lese Datei {i} von {n}', { i: Math.min(p.done + 1, p.total), n: p.total }), done: p.done, total: p.total };
  const more = [
    p.imported ? tn(p.imported, '{n} neu', '{n} neu') : '',
    p.already ? t('{n} schon da', { n: p.already }) : '',
    p.duplicates ? tn(p.duplicates, '{n} doppelt', '{n} doppelt') : '',
    p.skipped ? tn(p.skipped, '{n} übersprungen', '{n} übersprungen') : '',
    p.errors ? tn(p.errors, '{n} Fehler', '{n} Fehler') : '',
  ].filter(Boolean).join(' · ');
  return { stage: 'import', text: t('Importiere {i} von {n}', { i: Math.min(p.done + 1, p.total), n: p.total }), done: p.done, total: p.total, more };
}

/** What an import (bulk files or Garmin sync) did, as HTML. */
function importReport(res) {
  const extra = [
    res.alreadyImported ? t('{n} schon importiert', { n: res.alreadyImported }) : '',
    res.duplicates ? t('{n} schon da (z. B. über Strava)', { n: res.duplicates }) : '',
    res.skipped ? t('{n} abgewählt', { n: res.skipped }) : '',
    res.noGps ? tn(res.noGps, '{n} ohne GPS (z. B. Indoor) – ohne Track importiert', '{n} ohne GPS (z. B. Indoor) – ohne Track importiert') : '',
    res.placesNamed ? tn(res.placesNamed, '{n} Ort aus dem Track benannt', '{n} Orte aus dem Track benannt') : '',
    res.summitsFound ? tn(res.summitsFound, '{n} Gipfel erkannt', '{n} Gipfel erkannt') : '',
  ].filter(Boolean);
  return `<p class="ok" style="margin-top:14px">✓ ${tn(res.imported, '{n} Aktivität importiert', '{n} Aktivitäten importiert')} · ${tn(res.tracks, '{n} Track', '{n} Tracks')} · ${tn(res.daysCreated, '{n} neuer Tag', '{n} neue Tage')}${res.daysAdded ? ` · ${tn(res.daysAdded, '{n} bestehender Tag ergänzt', '{n} bestehende Tage ergänzt')}` : ''}</p>
    ${extra.length ? `<p class="small muted">${extra.join(' · ')}</p>` : ''}
    ${res.errors?.length ? `<div style="margin-top:8px"><b class="small">${tn(res.errors.length, '{n} Aktivität ließ sich nicht importieren:', '{n} Aktivitäten ließen sich nicht importieren:')}</b><ul class="warnlist">${res.errors.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}`;
}
async function uploadTrack(file) {
  const buf = await file.arrayBuffer();
  return Api.post(`/api/tracks?filename=${encodeURIComponent(file.name)}&tz=${new Date().getTimezoneOffset()}`, buf, { headers: { 'Content-Type': 'application/octet-stream' } });
}

/** Nearest known place (from activities with a position) within maxKm. */
function nearestPlace(lat, lon, maxKm = 4) {
  let best = null;
  for (const d of App.days.flatMap((x) => x.activities)) {
    if (d.lat == null || !d.location) continue;
    const dy = (d.lat - lat) * 111.2;
    const dx = (d.lon - lon) * 111.2 * Math.cos((lat * Math.PI) / 180);
    const km = Math.hypot(dx, dy);
    if (km <= maxKm && (!best || km < best.km || (km === best.km && d.coord_source !== 'approx'))) best = { km, name: d.location };
  }
  return best?.name || null;
}

/** <select> of every sport:type, grouped by sport. */
function sportTypeSelect(sel, attrs = '', first = '') {
  return `<select ${attrs}>${first}${SPORTS.map((s) => `<optgroup label="${esc(sportLabel(s.key))}">${s.types.map((x) => {
    const v = `${s.key}:${x.key}`;
    return `<option value="${v}" ${v === sel ? 'selected' : ''}>${esc(s.types.length > 1 ? L10N(x.label) : sportLabel(s.key))}</option>`;
  }).join('')}</optgroup>`).join('')}</select>`;
}

function viewImport(main) {
  main.innerHTML = `
    <div class="page-head"><a class="btn sm ghost back" href="#/settings">${icon('back')}${t('Mehr')}</a><h1>${t('Import')}</h1></div>
    <div class="grid cols-2">
      <section class="card">
        <div class="card-head"><div><h2>${t('GPS-Tracks')}</h2><div class="card-sub">${t('.fit (Garmin, Coros, Suunto, Wahoo …), .gpx, .tcx oder .igc vom Vario – auch gezippt (.gz) und mehrere auf einmal')}</div></div></div>
        <label class="dropzone" id="track-drop">${icon('route')}<div>${t('<b>Dateien hierher ziehen</b> oder klicken')}</div><div class="small">${t('Jeder Track wird einer Aktivität zugeordnet – an einem bestehenden Tag oder als neuer Tag')}</div>
          <input type="file" id="track-input" accept=".fit,.gpx,.igc,.tcx,.gz" multiple hidden></label>
        <div id="track-items"></div>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>${t('Strava-Export')}</h2><div class="card-sub">${t('Alle Aktivitäten mit ihren Tracks auf einmal')}</div></div></div>
        <label class="dropzone" id="strava-drop">${icon('upload')}<div>${t('<b>Strava-ZIP auswählen</b> oder hierher ziehen')}</div><div class="small">${t('Du siehst zuerst eine Vorschau – erst dann wird importiert')}</div>
          <input type="file" id="strava-input" accept=".zip" hidden></label>
        <div id="strava-result"></div>
        <details class="howto"><summary>${t('So bekommst du den Export')}</summary>
          <ol class="small">
            <li>${t('Auf strava.com (Browser, nicht App): Profilbild → <b>Einstellungen</b> → <b>Mein Konto</b>.')}</li>
            <li>${t('Unter „Konto herunterladen oder löschen“ auf <b>Loslegen</b>, dann bei „Archiv anfordern“ auf <b>Archiv anfordern</b>.')}</li>
            <li>${t('Strava schickt dir einen Download-Link per E-Mail (kann ein paar Stunden dauern).')}</li>
            <li>${t('Die ZIP-Datei hier ablegen. Ist sie riesig (viele Fotos), entpack sie und pack nur <code>activities.csv</code> und den Ordner <code>activities</code> neu.')}</li>
          </ol>
          <p class="small muted">${t('Jede Strava-Aktivität wird eine Aktivität an ihrem Tag – gibt es den Tag schon, kommt sie dazu. Was schon importiert ist, wird übersprungen; du kannst den Export also später nochmal importieren. Strava kennt kein Paragleiten: Flüge erkennt die App am Namen („Gleitschirm“, „Paragliding“, „Hike & Fly“ …).')}</p>
        </details>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>${t('Garmin- und Suunto-Export')}</h2><div class="card-sub">${t('Alle Aktivitäten mit ihren Original-Dateien auf einmal – auch ein Ordner voller .fit/.gpx-Dateien')}</div></div></div>
        <label class="dropzone" id="files-drop">${icon('upload')}<div>${t('<b>Export-ZIP oder Dateien auswählen</b> oder hierher ziehen')}</div><div class="small">${t('Du siehst zuerst eine Vorschau – erst dann wird importiert')}</div>
          <input type="file" id="files-input" accept=".zip,.fit,.gpx,.tcx,.igc,.gz,.json" multiple hidden></label>
        <div style="margin-top:8px"><label class="btn sm">${icon('file')}${t('Entpackten Ordner wählen')}<input type="file" id="files-folder" webkitdirectory multiple hidden></label></div>
        <div id="files-result"></div>
        <details class="howto"><summary>${t('So bekommst du den Export')}</summary>
          <p class="small"><b>Garmin</b></p>
          <ol class="small">
            <li>${t('Im Browser mit deinem Garmin-Konto anmelden: {link} → <b>Export Your Data</b> → Export anfordern.', { link: '<a href="https://www.garmin.com/en-US/account/datamanagement/" target="_blank" rel="noopener">garmin.com/account/datamanagement ↗</a>' })}</li>
            <li>${t('Garmin schickt dir einen Download-Link per E-Mail – bei vielen Daten kann das Tage dauern.')}</li>
            <li>${t('Die ZIP-Datei hier ablegen – oder entpacken und den Ordner wählen. Die App sucht die Aktivitäten in allen ZIPs darin und übernimmt die Namen aus Garmin.')}</li>
          </ol>
          <p class="small"><b>Suunto</b></p>
          <ol class="small">
            <li>${t('In der Suunto-App: Profil → <b>Einstellungen</b> → <b>Kontoeinstellungen</b> → <b>Daten exportieren</b>.')}</li>
            <li>${t('Suunto schickt dir einen Link per E-Mail (7 Tage gültig; ein neuer Export geht erst nach 30 Tagen).')}</li>
            <li>${t('Die ZIP-Datei hier ablegen. Liegt ein Training als FIT und als GPX bei, nimmt die App nur die FIT-Datei.')}</li>
          </ol>
          <p class="small muted">${t('Jede Datei wird eine Aktivität an ihrem Tag. Schon Importiertes wird übersprungen – auch Aktivitäten, die schon über Strava kamen (gleiche Startzeit). Neue Garmin-Aktivitäten holt die App auch automatisch: Mehr → Garmin Connect.')}</p>
        </details>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>${t('Skiline')}</h2><div class="card-sub">${t('Skitage aus deinem Skiline-Datenexport: Liftfahrten, Höhenmeter, Pisten- und Lift-km, Uhrzeiten – das Skigebiet wird an den Liften erkannt')}</div></div></div>
        <label class="dropzone" id="skiline-drop">${icon('lift')}<div>${t('<b>Skiline-ZIP auswählen</b> oder hierher ziehen')}</div><div class="small">${t('Du siehst zuerst eine Vorschau – erst dann wird importiert')}</div>
          <input type="file" id="skiline-input" accept=".zip,.json" hidden></label>
        <div id="skiline-result"></div>
        <details class="howto"><summary>${t('So bekommst du die Daten')}</summary>
          <ol class="small">
            <li>${t('In der Skiline-App: <b>Einstellungen</b> → oben auf deinen Namen tippen → <b>Request user data</b> ({link}).', { link: `<a href="https://help.skiline.cc/en/support/solutions/articles/29000051689-how-do-i-request-my-data-stored-with-skiline-" target="_blank" rel="noopener">${t('Skiline-Hilfe')}</a>` })}</li>
            <li>${t('Die E-Mail hat zwei Links: nimm <b>skiline-cc-data</b> (die große ZIP mit deinen Skitagen), nicht „app data“.')}</li>
            <li>${t('Die ZIP hier ablegen. Das Skigebiet wird an den Liftnamen erkannt – wo das nicht sicher ist, fragt die Vorschau.')}</li>
          </ol>
          <p class="small muted">${t('Du kannst den Export jede Saison wieder importieren: Ein Tag, den es schon gibt, bekommt nur, was ihm noch fehlt – nichts wird überschrieben oder doppelt angelegt. Hat Skiline einen Tag mehrfach, fragt die Vorschau, welcher Eintrag zählt.')}</p>
        </details>
      </section>
      ${diveImportCardHtml()}
      <section class="card">
        <div class="card-head"><div><h2>${t('Orte und Gipfel ergänzen')}</h2><div class="card-sub">${t('Für Tage mit Track, aber ohne Ort oder Gipfel – z. B. ältere Importe')}</div></div></div>
        <p class="muted small" style="margin:0 0 10px">${t('Die App schlägt vor, was die Tracks hergeben: deinen eigenen Ortsnamen aus der Nähe, sonst den erreichten Gipfel oder das Skigebiet (aus OpenStreetMap). Du wählst, was übernommen wird; Eingetragenes bleibt immer. Neue Importe bekommen das automatisch.')}</p>
        <button class="btn" id="pp-find">${icon('peak')}${t('Vorschläge suchen')}</button>
        <div id="pp-result"></div>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>${t('Ski-Excel-Tabelle')}</h2><div class="card-sub">${t('Ski-Log – ein Blatt pro Saison (z. B. „2025-2026 …“)')}</div></div><div class="spacer"></div><button class="btn sm" id="xlsx-template" data-tip="${esc(t('Leere Tabelle für die aktuelle Saison – mit Datumsprüfung und Auswahllisten für FTT-Skigebiete, deine Crew und die Lawinenwarnstufe'))}">${icon('download')}${t('Leere Vorlage')}</button></div>
        <label class="dropzone" id="xlsx-drop">${icon('file')}<div>${t('<b>.xlsx auswählen</b> oder hierher ziehen')}</div><div class="small">${t('Du siehst zuerst eine Vorschau – erst dann wird importiert')}</div>
          <input type="file" id="xlsx-input" accept=".xlsx" hidden></label>
        <div id="xlsx-result"></div>
        <p class="muted small" style="margin:14px 0 0">${t('Erneut importieren ist sicher: frühere Excel-Einträge werden ersetzt – außer solche, die du in der App bearbeitet oder mit einem Track verknüpft hast.')}</p>
      </section>
    </div>
    <footer class="app-foot">${versionText()}</footer>`;

  main.querySelector('#xlsx-template').addEventListener('click', async () => {
    try {
      const start = seasonStart(currentSeason());
      const res = await Api.req('GET', `/api/import/template?season=${start}&lang=${LANG}`, undefined, { raw: true });
      saveBlob(await res.blob(), `${t('Ski-Log-Vorlage')}-${start}-${start + 1}.xlsx`);
    } catch (e) { toast(e.message, true); }
  });
  // drag & drop for all zones
  for (const [zoneId, inputId, handler] of [['track-drop', 'track-input', handleTracks], ['xlsx-drop', 'xlsx-input', (fs) => handleXlsx(fs[0])], ['strava-drop', 'strava-input', (fs) => handleStrava(fs[0])], ['files-drop', 'files-input', (fs) => handleFiles(fs)], ['skiline-drop', 'skiline-input', (fs) => handleSkiline(fs[0])]]) {
    const zone = main.querySelector(`#${zoneId}`);
    const input = main.querySelector(`#${inputId}`);
    input.addEventListener('change', () => { if (input.files.length) handler([...input.files]); input.value = ''; });
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('over'));
    zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('over'); if (e.dataTransfer.files.length) handler([...e.dataTransfer.files]); });
  }
  wireDiveImport(main);

  main.querySelector('#pp-find').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const out = main.querySelector('#pp-result');
    btn.disabled = true;
    out.innerHTML = `<p class="muted">${t('Sehe mir die Tracks an …')}</p>`;
    try { showPlaceProposals(out, await Api.get('/api/days/place-proposals')); } catch (ex) { out.innerHTML = `<p class="error-text">${esc(ex.message)}</p>`; }
    btn.disabled = false;
  });

  /**
   * One row per day: per activity the proposed place and summit, each with a
   * tick box (ticked); "Details" opens openProposalDetails (map + values).
   */
  function showPlaceProposals(out, list) {
    if (!list.length) { out.innerHTML = `<p class="ok" style="margin-top:12px">✓ ${t('Nichts zu ergänzen – alle Tage mit Track haben Ort und Gipfel, oder die Tracks geben keinen her.')}</p>`; return; }
    const byId = new Map(App.days.map((d) => [d.id, d]));
    const box = (i, kind, actId, label, name) => `<label class="check"><input type="checkbox" data-pp="${i}" data-kind="${kind}" data-act="${esc(actId)}" checked>${label}: <b>${esc(name)}</b></label>`;
    const rows = list.map((p, i) => {
      const day = byId.get(p.dayId);
      const acts = (day?.activities || []).filter((a) => p.locations?.[a.id] || p.summits[a.id]);
      const bits = acts.map((a) => `<div class="pp-act"><span class="pp-act-name" style="--c:${actColor(a)}">${esc(actLabel(a))}</span>${[
        p.locations?.[a.id] ? box(i, 'loc', a.id, t('Ort'), p.locations[a.id]) : '',
        p.summits[a.id] ? box(i, 'summit', a.id, t('Gipfel'), p.summits[a.id]) : '',
      ].join('')}</div>`).join('');
      return `<tr><td style="white-space:nowrap"><a href="#/day/${p.dayId}">${day ? esc(fmtDayDate(day, { long: false, weekday: false })) : esc(p.date || '–')}</a>
        ${day ? `<button type="button" class="btn sm ghost pp-details" data-ppd="${i}">${icon('map')}${t('Details')}</button>` : ''}</td><td>${bits}</td></tr>`;
    }).join('');
    const n = list.reduce((a, p) => a + Object.keys(p.locations || {}).length + Object.keys(p.summits).length, 0);
    out.innerHTML = `<p class="small" style="margin:14px 0 8px">${tn(list.length, '{n} Tag mit Vorschlägen', '{n} Tage mit Vorschlägen')} · ${tn(n, '{n} Wert', '{n} Werte')}</p>
      <label class="check" style="margin-bottom:6px"><input type="checkbox" id="pp-all" checked>${t('Alle auswählen')}</label>
      <div class="pp-wrap"><table class="data pp-table"><tbody>${rows}</tbody></table></div>
      <button class="btn primary" id="pp-go" style="margin-top:12px">${icon('edit')}${t('Ausgewählte übernehmen')}</button>`;
    out.querySelector('#pp-all').addEventListener('change', (e) => out.querySelectorAll('[data-pp]').forEach((c) => { c.checked = e.target.checked; }));
    out.querySelectorAll('[data-ppd]').forEach((b) => b.addEventListener('click', () => {
      const i = Number(b.dataset.ppd);
      openProposalDetails(list[i], byId.get(list[i].dayId), [...out.querySelectorAll(`[data-pp="${i}"]`)]);
    }));
    out.querySelector('#pp-go').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const items = list.map((p) => ({ dayId: p.dayId, locations: {}, summits: {} }));
      out.querySelectorAll('[data-pp]:checked').forEach((c) => {
        const p = list[Number(c.dataset.pp)];
        const it = items[Number(c.dataset.pp)];
        if (c.dataset.kind === 'loc') it.locations[c.dataset.act] = p.locations[c.dataset.act];
        else it.summits[c.dataset.act] = p.summits[c.dataset.act];
      });
      const chosen = items.filter((it) => Object.keys(it.locations).length || Object.keys(it.summits).length);
      if (!chosen.length) { toast(t('Nichts ausgewählt'), true); return; }
      btn.disabled = true;
      try {
        const r = await Api.post('/api/days/place-proposals', { items: chosen });
        await loadDays();
        out.innerHTML = `<p class="ok" style="margin-top:12px">✓ ${tn(r.places, '{n} Ort ergänzt', '{n} Orte ergänzt')} · ${tn(r.summits, '{n} Gipfel ergänzt', '{n} Gipfel ergänzt')}</p>`;
        toast(t('Übernommen'));
      } catch (ex) { toast(ex.message, true); btn.disabled = false; }
    });
  }

  const folder = main.querySelector('#files-folder');
  folder.addEventListener('change', () => { if (folder.files.length) handleFiles([...folder.files], true); folder.value = ''; });

  /** Garmin/Suunto exports, ZIPs and loose track files: upload one by one, then preview. */
  async function handleFiles(files, fromFolder = false) {
    const out = main.querySelector('#files-result');
    // from a folder only what the import reads (an unpacked Garmin export is mostly other JSON)
    const matching = files.filter((f) => /\.(zip|fit|gpx|tcx|igc|gz)$/i.test(f.name) || /summarizedActivities[^/]*\.json$/i.test(f.name));
    if (!matching.length) { out.innerHTML = `<p class="error-text">${t('Keine Aktivitätsdateien gefunden (.zip, .fit, .gpx, .tcx, .igc).')}</p>`; return; }
    // exports (Suunto especially) contain 0-byte files for activities without data: skip them
    const wanted = matching.filter((f) => f.size > 0);
    let empty = matching.length - wanted.length;
    const allEmpty = () => { out.innerHTML = `<p class="error-text">${tn(empty, '{n} Datei, aber sie ist leer.', '{n} Dateien, aber alle sind leer.')}</p>`; };
    if (!wanted.length) { allEmpty(); return; }
    const total = wanted.reduce((a, f) => a + f.size, 0);
    let token = null;
    let sent = 0;
    const box = progressBox(out);
    let stop = () => {};
    try {
      for (const [i, f] of wanted.entries()) {
        const show = (loaded) => box.update({
          stage: 'upload',
          text: t('Lade hoch: Datei {i} von {n}', { i: i + 1, n: wanted.length }),
          done: sent + loaded,
          total,
          more: t('{done} von {size}', { done: fmtBytes(sent + loaded), size: fmtBytes(total) }),
        });
        show(0);
        const name = fromFolder && f.webkitRelativePath ? f.webkitRelativePath.split('/').pop() : f.name;
        try {
          const r = await Api.upload(`/api/import/files/upload?name=${encodeURIComponent(name)}${token ? `&token=${token}` : ''}`, f, show);
          token = r.token;
        } catch (e) {
          if (e.code !== 'empty') throw e;
          empty++; // the browser reported a size but sent nothing: skip this one too
        }
        sent += f.size;
      }
      if (!token) { allEmpty(); return; }
      box.update({ stage: 'unpack', text: t('Entpacke und suche Aktivitäten …') });
      stop = pollFilesProgress(token, (p) => box.update(filesProgressView(p)));
      const r = await Api.post(`/api/import/files/${token}/scan`, {});
      stop();
      showFilesPreview(out, { ...r, empty });
    } catch (e) { stop(); out.innerHTML = `<p class="error-text">${esc(e.message)}</p>`; }
  }

  function showFilesPreview(out, r) {
    if (!r.total) {
      out.innerHTML = `<p class="error-text" style="margin-top:14px">${t('Keine Aktivitäten gefunden.')}</p>${r.errors.length ? `<ul class="warnlist">${r.errors.map((w) => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}`;
      return;
    }
    const fmtD = (iso) => (iso ? new Date(iso).toLocaleDateString(LOCALE, { month: 'short', year: 'numeric' }) : '–');
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(FILES_MAP_KEY) || '{}'); } catch { /* ignore */ }
    const choiceOf = (g) => (g.label in saved ? movedKey(saved[g.label]) : g.indoor ? '' : g.mapped ? `${g.mapped.sport}:${g.mapped.type}` : 'auto');
    const labelText = (g) => (g.label ? g.label.replace(/_/g, ' ') : t('ohne Sportart (GPX/TCX)'));
    const select = (g, i) => sportTypeSelect(choiceOf(g), `data-fmap-i="${i}" aria-label="${esc(labelText(g))}"`,
      `<option value="">${t('– nicht importieren –')}</option><option value="auto" ${choiceOf(g) === 'auto' ? 'selected' : ''}>${t('automatisch erkennen')}</option>`);
    const extra = [
      r.imported ? t('{n} davon sind schon importiert.', { n: r.imported }) : '',
      r.twins ? tn(r.twins, '{n} doppelte Datei (z. B. GPX neben FIT) wird übersprungen.', '{n} doppelte Dateien (z. B. GPX neben FIT) werden übersprungen.') : '',
      r.named ? tn(r.named, '{n} mit Namen aus Garmin.', '{n} mit Namen aus Garmin.') : '',
      r.empty ? tn(r.empty, '{n} leere Datei wurde übersprungen.', '{n} leere Dateien wurden übersprungen.') : '',
    ].filter(Boolean).join(' ');
    out.innerHTML = `<p class="small" style="margin:14px 0 8px">${t('{n} Aktivitäten von {from} bis {to}, {files} mit GPS.', { n: r.total, from: fmtD(r.from), to: fmtD(r.to), files: r.withGps })} ${extra}</p>
      <div style="overflow-x:auto"><table class="data">
        <thead><tr><th>${t('Sportart der Uhr')}</th><th>${t('Anzahl')}</th><th>${t('wird zu')}</th></tr></thead>
        <tbody>${r.groups.map((g, i) => `<tr><td>${esc(labelText(g))}</td><td class="num">${g.count}${g.imported ? ` <span class="muted small">(${t('{n} schon da', { n: g.imported })})</span>` : ''}</td><td class="map-cell"><i class="swatch" data-fsw="${i}"></i>${select(g, i)}</td></tr>`).join('')}</tbody></table></div>
      ${r.unreadable ? `<details class="howto"><summary>${tn(r.unreadable, '{n} Datei ließ sich nicht lesen', '{n} Dateien ließen sich nicht lesen')}</summary><ul class="warnlist">${r.errors.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></details>` : ''}
      <p class="small muted" style="margin:10px 0">${t('„Automatisch erkennen“ nimmt die Sportart, die die Uhr gespeichert hat. Indoor-Sportarten (Krafttraining, Laufband …) werden anfangs nicht importiert. Deine Auswahl wird fürs nächste Mal gemerkt.')}</p>
      <button class="btn primary" id="files-go">${icon('upload')}${t('Jetzt importieren')}</button><div id="files-progress"></div>`;
    const paint = () => out.querySelectorAll('[data-fmap-i]').forEach((sel) => {
      const [sport, type] = sel.value.split(':');
      out.querySelector(`[data-fsw="${sel.dataset.fmapI}"]`).style.background = type ? typeColor(sport, type) : 'transparent';
    });
    out.addEventListener('change', (e) => { if (e.target.matches('[data-fmap-i]')) paint(); });
    paint();
    out.querySelector('#files-go').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.hidden = true;
      out.querySelectorAll('[data-fmap-i]').forEach((sel) => { sel.disabled = true; });
      const box = progressBox(out.querySelector('#files-progress'));
      box.update({ stage: 'import', text: t('Importiere {i} von {n}', { i: 1, n: r.total }), done: 0, total: r.total });
      const stop = pollFilesProgress(r.token, (p) => { if (p.stage === 'import') box.update(filesProgressView(p)); });
      const map = {};
      r.groups.forEach((g, i) => {
        const v = out.querySelector(`[data-fmap-i="${i}"]`).value;
        saved[g.label] = v;
        map[g.label] = v;
      });
      localStorage.setItem(FILES_MAP_KEY, JSON.stringify(saved));
      try {
        const res = await Api.post(`/api/import/files/${r.token}/import`, { map, tz: new Date().getTimezoneOffset() });
        stop();
        box.update({ stage: 'done', text: t('Lade deine Tage neu …'), done: 1, total: 1 });
        await loadDays();
        out.innerHTML = `${importReport(res)}<a class="btn" href="#/overview">${icon('chart')}${t('Zur Übersicht')}</a>`;
        toast(t('Import fertig'));
      } catch (ex) {
        stop();
        toast(ex.code === 'expired' ? t('Der Upload ist abgelaufen – bitte die Dateien nochmal ablegen.') : ex.message, true);
        out.querySelector('#files-progress').innerHTML = '';
        out.querySelectorAll('[data-fmap-i]').forEach((sel) => { sel.disabled = false; });
        btn.hidden = false;
      }
    });
  }

  /**
   * Skiline (the data export): preview by trip, each day with a tick
   * box (untick = leave out) and, when Skiline has its date several times,
   * a choice of entry or "add up"; then import. Places typed in are
   * remembered per lift name for the next export.
   */
  async function handleSkiline(file) {
    const out = main.querySelector('#skiline-result');
    const KEY = 'odd_skiline_places';
    let remembered = {};
    try { remembered = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { /* ignore */ }
    const send = (mode, opts = {}) => Api.upload(`/api/import/skiline?mode=${mode}&opts=${encodeURIComponent(JSON.stringify(opts))}`, file,
      (n) => { const p = out.querySelector('.skl-progress'); if (p) p.textContent = t('Lade hoch … {pct} %', { pct: Math.round((n / file.size) * 100) }); });
    out.innerHTML = `<p class="muted skl-progress">${t('Lade {size} hoch und lese den Export …', { size: fmtBytes(file.size) })}</p>`;
    let r;
    try { r = await send('preview'); } catch (e) { out.innerHTML = `<p class="error-text">${esc(e.message)}</p>`; return; }
    const c = r.counts;
    if (!c.days) { out.innerHTML = `<p class="muted">${t('Keine Skitage in dieser Datei.')}</p>`; return; }
    const status = { new: t('neu'), add: t('kommt zum Tag dazu'), merge: t('ergänzt den Tag'), nothing: t('schon da') };
    const fmtDate = (date) => fmtDayDate({ date, date_precision: 'day' }, { long: false, weekday: false });
    const optLabel = (o, span = true) => [span && o.from && o.to ? `${o.from}–${o.to}` : '', o.rides ? tn(o.rides, '{n} Liftfahrt', '{n} Liftfahrten') : '', o.vertical_m ? `${fmtInt(o.vertical_m)} ${t('hm')}` : '', o.piste_m ? `${fmtKm(o.piste_m)} ${t('km Piste')}` : ''].filter(Boolean).join(' · ');
    // the user's own earlier choices, per lift name
    const memo = (d) => d.lifts.map((l) => remembered[l]).find(Boolean) || '';
    const asks = (d) => !d.existing && d.status !== 'nothing';
    const placeNote = (d) => {
      const s = d.suggest;
      if (memo(d) && memo(d) !== s?.name) return { text: t('wie beim letzten Import'), ok: true };
      if (s?.how === 'lifts') return { text: t('erkannt an {n} von {of} Liften', { n: s.lifts, of: s.of }), ok: true };
      return { text: d.candidates.length ? t('Nicht sicher erkannt – bitte wählen oder eintippen') : t('Nicht erkannt – bitte eintippen'), ok: false };
    };
    const placeField = (d) => {
      const note = placeNote(d);
      return `<label class="field skl-place"><span>${t('Ort / Skigebiet')} <i class="${note.ok ? 'muted' : 'skl-ask'}">· ${esc(note.text)}</i></span>
        <input data-skl-place="${d.date}" data-ac="location" data-ac-only="resort" autocomplete="off" maxlength="200" value="${esc(memo(d) || d.suggest?.name || '')}" placeholder="${t('z. B. Warth-Schröcken')}"></label>
        ${d.candidates.length ? `<div class="pick-chips">${d.candidates.map((c) => `<button type="button" class="chip" data-skl-set="${d.date}" data-v="${esc(c)}">${esc(c)}</button>`).join('')}</div>` : ''}`;
    };
    const dayRow = (d) => `<div class="skl-day">
        <label class="check"><input type="checkbox" data-skl-day="${d.date}" ${d.status === 'nothing' ? '' : 'checked'}><b>${esc(fmtDate(d.date))}</b>
          <span class="badge ${d.status === 'nothing' ? 'neutral' : 'cat'}" style="--c:var(--resort)">${esc(status[d.status])}</span></label>
        <div class="muted small">${esc([d.existing ? t('dein Ort: {place}', { place: d.existing }) : '', d.options.length > 1 ? '' : optLabel(d, false)].filter(Boolean).join(' · '))}</div>
        ${d.options.length > 1 ? `<label class="field skl-pick"><span>${t('Skiline hat diesen Tag {n}× – welcher Eintrag zählt?', { n: d.options.length })}</span>
          <select data-skl-choice="${d.date}">${d.options.map((o, i) => `<option value="${i}" ${i === d.choice ? 'selected' : ''}>${esc(optLabel(o))}${i === d.best ? ` (${t('die meisten Liftfahrten')})` : ''}</option>`).join('')}
            <option value="sum" ${d.choice === 'sum' ? 'selected' : ''}>${t('Alle zusammenzählen (Teile eines Tages, z. B. Sella Ronda)')}</option></select></label>` : ''}
        ${asks(d) ? placeField(d) : ''}
      </div>`;
    const tripAreas = (tr) => [...new Set(tr.days.map((d) => d.existing || (d.suggest?.sure && d.suggest.name)).filter(Boolean))];
    const ask = c.ask ? ` <b>${tn(c.ask, 'Bei {n} Tag ist das Skigebiet nicht sicher – bitte prüfen.', 'Bei {n} Tagen ist das Skigebiet nicht sicher – bitte prüfen.')}</b>` : '';
    out.innerHTML = `<p class="small" style="margin:14px 0 8px">${t('Skiline-Datenexport')}: ${t('{n} Skitage: {new} neu, {merge} ergänzen einen Tag, den es schon gibt, {nothing} sind schon da.', { n: c.days, new: c.new + c.add, merge: c.merge, nothing: c.nothing })}
      ${c.several ? ` <b>${tn(c.several, 'Bei {n} Tag gibt es mehrere Einträge – bitte wählen.', 'Bei {n} Tagen gibt es mehrere Einträge – bitte wählen.')}</b>` : ''}${ask}</p>
      <div class="skl-trips">${r.trips.map((tr) => `<div class="skl-trip" data-skl-trip="${tr.id}">
        <div class="skl-trip-head"><b>${esc(fmtDate(tr.days[0].date))}${tr.days.length > 1 ? ` – ${esc(fmtDate(tr.days[tr.days.length - 1].date))}` : ''}</b>
          <span class="muted small">${tn(tr.days.length, '{n} Tag', '{n} Tage')}${tripAreas(tr).length ? ` · ${esc(tripAreas(tr).slice(0, 3).join(', '))}` : tr.lifts.length ? ` · ${esc(tr.lifts.slice(0, 3).join(', '))}` : ''}</span></div>
        <div class="skl-days">${tr.days.map(dayRow).join('')}</div>
      </div>`).join('')}</div>
      <p class="small muted" style="margin:10px 0">${t('Nichts wird überschrieben: Tage, die es schon gibt, bekommen nur, was ihnen fehlt. Nimm das Häkchen weg, um einen Tag auszulassen.')}</p>
      ${c.new + c.add + c.merge ? `<button class="btn primary" id="skl-go">${icon('upload')}${t('Jetzt importieren')}</button>` : `<p class="small">${t('Alles schon importiert – nichts zu tun.')}</p>`}`;
    const days = Object.fromEntries(r.trips.flatMap((tr) => tr.days.map((d) => [d.date, { ...d, trip: tr.id }])));
    const field = (date) => out.querySelector(`[data-skl-place="${date}"]`);
    // a place typed or picked for one day goes to the other days of the trip that were left as they came
    const setPlace = (date, v, spread) => {
      const inp = field(date);
      if (!inp) return;
      const before = inp.value;
      inp.value = v;
      inp.dataset.touched = '1';
      if (!spread) return;
      for (const d of Object.values(days)) {
        const o = field(d.date);
        if (d.trip !== days[date].trip || !o || o === inp || o.dataset.touched) continue;
        if (!o.value || o.value === before || !d.suggest?.sure) o.value = v;
      }
    };
    out.addEventListener('focusin', (e) => { if (e.target.matches('[data-skl-place]')) e.target.dataset.was = e.target.value; });
    out.addEventListener('input', (e) => {
      const inp = e.target.closest('[data-skl-place]');
      if (!inp) return;
      const v = inp.value;
      inp.value = inp.dataset.was ?? '';
      setPlace(inp.dataset.sklPlace, v, true);
      inp.dataset.was = v;
    });
    out.addEventListener('click', (e) => {
      const b = e.target.closest('[data-skl-set]');
      if (b) setPlace(b.dataset.sklSet, b.dataset.v, true);
    });
    out.querySelector('#skl-go')?.addEventListener('click', async (e) => {
      e.target.disabled = true;
      const places = {};
      out.querySelectorAll('[data-skl-place]').forEach((inp) => {
        const v = inp.value.trim();
        const d = days[inp.dataset.sklPlace];
        places[d.date] = v;
        if (!v || v === d.suggest?.name) return;
        for (const l of d.lifts) remembered[l] = v;
      });
      localStorage.setItem(KEY, JSON.stringify(remembered));
      const choices = Object.fromEntries([...out.querySelectorAll('[data-skl-choice]')].map((sel) => [sel.dataset.sklChoice, sel.value === 'sum' ? 'sum' : Number(sel.value)]));
      const skip = [...out.querySelectorAll('[data-skl-day]')].filter((x) => !x.checked).map((x) => x.dataset.sklDay);
      try {
        const done = await send('import', { places, choices, skip });
        await loadDays();
        out.innerHTML = `<p class="small" style="margin-top:12px">${t('Fertig: {created} neue Skitage, {merged} ergänzt, {unchanged} unverändert, {skipped} ausgelassen.', { created: done.created + done.added, merged: done.merged, unchanged: done.unchanged, skipped: done.skipped })}</p>`;
        toast(t('Skiline importiert'));
      } catch (ex) { e.target.disabled = false; out.insertAdjacentHTML('beforeend', `<p class="error-text">${esc(ex.message)}</p>`); }
    });
  }

  async function handleStrava(file) {
    const out = main.querySelector('#strava-result');
    out.innerHTML = `<p class="muted">${t('Lade {size} hoch und lese den Export …', { size: fmtBytes(file.size) })}</p>`;
    let r;
    try {
      // the File itself is the body: the browser streams it, nothing is read into memory
      r = await Api.post(`/api/import/strava?tz=${new Date().getTimezoneOffset()}`, file, { headers: { 'Content-Type': 'application/octet-stream' } });
    } catch (e) { out.innerHTML = `<p class="error-text">${esc(e.message)}</p>`; return; }
    const fmtD = (iso) => (iso ? new Date(iso).toLocaleDateString(LOCALE, { month: 'short', year: 'numeric' }) : '–');
    // the last choices per Strava type win over the built-in suggestion
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(STRAVA_MAP_KEY) || '{}'); } catch { /* ignore */ }
    const choiceOf = (x) => (x.type in saved ? movedKey(saved[x.type]) : x.mapped && !x.indoor ? `${x.mapped.sport}:${x.mapped.type}` : '');
    const typeSelect = (x, i) => sportTypeSelect(choiceOf(x), `data-map-i="${i}" aria-label="${esc(x.type || '–')}"`, `<option value="">${t('– nicht importieren –')}</option>`);
    out.innerHTML = `<p class="small" style="margin:14px 0 8px">${t('{n} Aktivitäten von {from} bis {to}, {files} mit Track.', { n: r.total, from: fmtD(r.from), to: fmtD(r.to), files: r.withFile })}${r.imported ? ` ${t('{n} davon sind schon importiert.', { n: r.imported })}` : ''}</p>
      <div style="overflow-x:auto"><table class="data">
        <thead><tr><th>${t('Strava-Typ')}</th><th>${t('Anzahl')}</th><th>${t('wird zu')}</th></tr></thead>
        <tbody>${r.types.map((x, i) => `<tr><td>${esc(x.type || '–')}</td><td class="num">${x.count}${x.imported ? ` <span class="muted small">(${t('{n} schon da', { n: x.imported })})</span>` : ''}</td><td class="map-cell"><i class="swatch" data-sw="${i}"></i>${typeSelect(x, i)}</td></tr>`).join('')}</tbody></table></div>
      ${r.flightsByName ? `<label class="check" style="margin-top:10px"><input type="checkbox" id="strava-flights" checked>${tn(r.flightsByName, '{n} Gleitschirmflug am Namen erkannt – als Flug importieren, egal welcher Strava-Typ', '{n} Gleitschirmflüge am Namen erkannt – als Flug importieren, egal welcher Strava-Typ')}</label>` : ''}
      ${r.imported ? `<label class="check" style="margin-top:6px"><input type="checkbox" id="strava-remap">${tn(r.imported, 'Auch die {n} schon importierte Aktivität auf diese Zuordnung umstellen', 'Auch die {n} schon importierten Aktivitäten auf diese Zuordnung umstellen')}</label>` : ''}
      <p class="small muted" style="margin:10px 0">${t('Wähl für jeden Strava-Typ, was daraus wird – z. B. „Workout“ als Klettern oder „Hike“ als Hochtour. Typen ohne Outdoor-Sportart (Workout, Yoga, Virtual Ride …) werden anfangs nicht importiert. Deine Auswahl wird fürs nächste Mal gemerkt.')}</p>
      <button class="btn primary" id="strava-go">${icon('upload')}${t('Jetzt importieren')}</button>`;
    const paintSwatches = () => out.querySelectorAll('[data-map-i]').forEach((sel) => {
      const [sport, type] = sel.value.split(':');
      out.querySelector(`[data-sw="${sel.dataset.mapI}"]`).style.background = sel.value ? typeColor(sport, type) : 'transparent';
    });
    out.addEventListener('change', (e) => { if (e.target.matches('[data-map-i]')) paintSwatches(); });
    paintSwatches();
    out.querySelector('#strava-go').addEventListener('click', async (e) => {
      e.target.disabled = true;
      e.target.textContent = t('Importiere … das kann bei vielen Aktivitäten ein paar Minuten dauern');
      const skip = [];
      const map = {};
      r.types.forEach((x, i) => {
        const v = out.querySelector(`[data-map-i="${i}"]`).value;
        saved[x.type] = v;
        if (v) map[x.type] = v; else skip.push(x.type);
      });
      localStorage.setItem(STRAVA_MAP_KEY, JSON.stringify(saved));
      if (out.querySelector('#strava-flights') && !out.querySelector('#strava-flights').checked) skip.push('__flights__');
      const remap = !!out.querySelector('#strava-remap')?.checked;
      try {
        const res = await Api.post(`/api/import/strava/${r.token}`, { skip, map, remap, tz: new Date().getTimezoneOffset() });
        await loadDays();
        out.innerHTML = `<p class="ok" style="margin-top:14px">✓ ${tn(res.imported, '{n} Aktivität importiert', '{n} Aktivitäten importiert')} · ${tn(res.tracks, '{n} Track', '{n} Tracks')} · ${tn(res.daysCreated, '{n} neuer Tag', '{n} neue Tage')}${res.daysAdded ? ` · ${tn(res.daysAdded, '{n} bestehender Tag ergänzt', '{n} bestehende Tage ergänzt')}` : ''}${res.remapped ? ` · ${tn(res.remapped, '{n} Aktivität umgestellt', '{n} Aktivitäten umgestellt')}` : ''}</p>
          ${res.alreadyImported || res.duplicates || res.skipped || res.noGps || res.gearLinked ? `<p class="small muted">${[res.gearLinked ? tn(res.gearLinked, 'Ausrüstung bei {n} Aktivität eingetragen', 'Ausrüstung bei {n} Aktivitäten eingetragen') : '', res.alreadyImported ? t('{n} schon importiert', { n: res.alreadyImported }) : '', res.duplicates ? t('{n} Tracks gab es schon', { n: res.duplicates }) : '', res.skipped ? t('{n} abgewählt', { n: res.skipped }) : '', res.noGps ? tn(res.noGps, '{n} ohne GPS (z. B. Indoor) – ohne Track importiert', '{n} ohne GPS (z. B. Indoor) – ohne Track importiert') : ''].filter(Boolean).join(' · ')}</p>` : ''}
          ${res.errors.length ? `<div style="margin-top:8px"><b class="small">${tn(res.errors.length, '{n} Datei ließ sich nicht lesen (Aktivität ohne Track importiert):', '{n} Dateien ließen sich nicht lesen (Aktivitäten ohne Track importiert):')}</b><ul class="warnlist">${res.errors.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
          <a class="btn" href="#/overview">${icon('chart')}${t('Zur Übersicht')}</a>`;
        toast(t('Strava importiert'));
      } catch (ex) {
        toast(ex.code === 'expired' ? t('Der Upload ist abgelaufen – bitte die ZIP nochmal ablegen.') : ex.message, true);
        e.target.disabled = false;
      }
    });
  }

  async function handleXlsx(file) {
    const out = main.querySelector('#xlsx-result');
    out.innerHTML = `<p class="muted">${t('Lese Datei …')}</p>`;
    const buf = await file.arrayBuffer();
    let r;
    try {
      r = await Api.post('/api/import/xlsx?mode=preview', buf, { headers: { 'Content-Type': 'application/octet-stream' } });
    } catch (e) { out.innerHTML = `<p class="error-text">${esc(e.message)}</p>`; return; }
    const check = (counted, excel) => (excel == null ? '<span class="muted">–</span>' : counted === excel ? '<span class="ok">✓</span>' : `<span class="error-text">${t('Excel: {n}', { n: excel })}</span>`);
    const warnings = r.seasons.flatMap((s) => s.warnings);
    out.innerHTML = `<div style="margin-top:14px;overflow-x:auto"><table class="data">
      <thead><tr><th>${t('Saison')}</th><th>${t('Tage')}</th><th>${t('Piste')}</th><th>${t('Touren')}</th><th>${t('Tourenhm')}</th><th>${t('Summen wie in Excel')}</th></tr></thead>
      <tbody>${r.seasons.map((s) => `<tr><td>${s.season}</td><td>${s.days}</td><td>${s.resort}</td><td>${s.tours}</td><td>${fmtInt(s.vertical)}</td>
        <td>${[check(s.days, s.excelTotals.days), check(s.vertical, s.excelTotals.vertical)].join(' ')}</td></tr>`).join('')}</tbody></table></div>
      ${warnings.length ? `<div style="margin-top:12px"><b class="small">${tn(warnings.length, '{n} Datum mit falschem Jahr – korrigiert:', '{n} Datume mit falschem Jahr – korrigiert:')}</b><ul class="warnlist">${warnings.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></div>` : ''}
      <p class="small" style="margin:12px 0">${tn(r.insert, '{n} Eintrag wird importiert', '{n} Einträge werden importiert')}${r.previous ? `, ${t('{n} frühere Excel-Einträge ersetzt', { n: r.previous - r.keep })}` : ''}${r.keep ? `, ${t('{keep} bearbeitete behalten ({skipped} doppelte übersprungen)', { keep: r.keep, skipped: r.skipped })}` : ''}.</p>
      <button class="btn primary" id="xlsx-go">${icon('upload')}${t('Jetzt importieren')}</button>`;
    out.querySelector('#xlsx-go').addEventListener('click', async (e) => {
      e.target.disabled = true;
      try {
        const res = await Api.post('/api/import/xlsx?mode=import', buf, { headers: { 'Content-Type': 'application/octet-stream' } });
        await loadDays();
        out.innerHTML = `<p class="ok" style="margin-top:14px">✓ ${tn(res.insert, '{n} Eintrag importiert.', '{n} Einträge importiert.')}</p><a class="btn" href="#/overview">${icon('chart')}${t('Zur Übersicht')}</a>`;
        toast(t('Excel importiert'));
      } catch (ex) { toast(ex.message, true); e.target.disabled = false; }
    });
  }

  async function handleTracks(files) {
    const wrap = main.querySelector('#track-items');
    for (const file of files) {
      const item = document.createElement('div');
      item.className = 'import-item';
      item.innerHTML = `<div class="pv" style="display:grid;place-items:center" class="muted">…</div><div><h3>${esc(file.name)}</h3><p class="muted small">${t('Wird gelesen …')}</p></div>`;
      wrap.prepend(item);
      let up;
      try {
        up = await uploadTrack(file);
      } catch (e) {
        item.innerHTML = `<div class="pv" style="display:grid;place-items:center;color:var(--danger)">${icon('alert').replace('<svg', '<svg width="40" height="40"')}</div><div><h3>${esc(file.name)}</h3><p class="error-text">${esc(e.message)}</p></div>`;
        continue;
      }
      renderTrackItem(item, up);
    }
  }

  function renderTrackItem(item, { track: tr, matches, duplicateOfDay }) {
    const date = tr.local_date ? parseYMD(tr.local_date).toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' }) : t('ohne Datum');
    const guess = nearestPlace(tr.summit_lat ?? tr.start_lat, tr.summit_lon ?? tr.start_lon) || nearestPlace(tr.start_lat, tr.start_lon) || tr.site || ''; // an IGC launch site, never a GPX title
    const suggested = { sport: tr.suggested_sport || 'ski', type: tr.suggested_type };
    // the best guess: an activity of the same sport and type without a track, else of the same sport
    const actsOf = matches.flatMap((m) => m.activities.map((a) => ({ ...a, day: m })));
    // Hike & Fly / Skitour & Fly (sports.js `legs`) take every track of their day: the walk up and the flight
    const legs = (a) => !!typeDef(a.sport, a.type).legs;
    const best = actsOf.find((a) => a.sport === suggested.sport && a.type === suggested.type && (!a.tracks.length || legs(a)))
      || actsOf.find((a) => legs(a) && ['paragliding', 'hiking', 'ski'].includes(suggested.sport))
      || actsOf.find((a) => a.sport === suggested.sport && !a.tracks.length) || null;
    const opt = (value, html, checked) => `<label class="opt"><input type="radio" name="t${tr.id}" value="${value}" ${checked ? 'checked' : ''}><span>${html}</span></label>`;
    item.innerHTML = `${trackPreviewSvg(tr.preview, actColor(suggested))}
      <div style="min-width:0">
        <h3>${esc(tr.name || tr.filename)}</h3>
        <div class="kv"><span>${esc(date)}${tr.start_time ? `, ${new Date(tr.start_time).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })}` : ''}</span>
          <span>↑ <b>${fmtInt(tr.ascent_m)}</b> ${t('hm')}</span><span>↓ <b>${fmtInt(tr.descent_m)}</b> ${t('hm')}</span><span><b>${fmtKm(tr.distance_m)}</b> km</span><span><b>${fmtDuration(tr.duration_s)}</b></span>${tr.max_ele ? `<span>max <b>${fmtInt(tr.max_ele)}</b> m</span>` : ''}</div>
        <div class="kv" style="margin-top:4px"><span>${t('Sieht aus wie:')} <b>${esc(actLabel(suggested))}</b>${tr.climb_rate && suggested.sport === 'ski' ? ` (${t('Aufstieg')} ${fmtInt(tr.climb_rate)} ${t('hm/h')})` : ''}</span>${tr.sport ? `<span>${t('Gerät: {sport}', { sport: esc(tr.sport) })}</span>` : ''}${tr.glider ? `<span>${t('Schirm: {glider}', { glider: esc(tr.glider) })}</span>` : ''}</div>
        ${duplicateOfDay ? `<p class="small" style="color:var(--warn);margin:6px 0 0">${t('Diese Datei wurde schon einmal importiert – <a href="#/day/{id}">zum Tag</a>.', { id: duplicateOfDay })}</p>` : ''}
        <div class="chosen">
          ${actsOf.map((a) => opt(`a${a.id}`, `${t('An <b>{name}</b> anhängen', { name: esc(actLabel(a)) })} <span class="muted small">${esc(dayName({ ...a.day, acts: a.day.activities }))}</span>${a.tracks.length ? ` <span class="muted small">${t('(hat schon einen Track)')}</span>` : ''}`, best && best.id === a.id)).join('')}
          ${matches.map((m) => opt(`d${m.id}`, t('Als weitere Aktivität zu <b>{name}</b>', { name: esc(dayName({ ...m, acts: m.activities })) }), !best && m === matches[0])).join('')}
          ${opt('new', t('Neuer Tag am {date}', { date: esc(tr.local_date ? parseYMD(tr.local_date).toLocaleDateString(LOCALE) : '–') }), !best && !matches.length)}
          <div class="newday" data-sportpick>${sportTypeSelect(`${suggested.sport}:${suggested.type}`, 'data-st')}
            <input data-loc list="dl-imp-loc" placeholder="${t('Ort')}" value="${esc(guess)}" style="background:var(--surface);border:1px solid var(--border);border-radius:9px;padding:7px 10px"></div>
          <div style="display:flex;gap:8px;margin-top:4px"><button class="btn primary sm" data-save>${t('Speichern')}</button></div>
        </div>
      </div>`;
    if (!document.getElementById('dl-imp-loc')) {
      const dl = document.createElement('datalist');
      dl.id = 'dl-imp-loc';
      dl.innerHTML = topValues('location', 200).map((v) => `<option value="${esc(v)}">`).join('');
      main.appendChild(dl);
    }
    const choice = () => item.querySelector(`input[name="t${tr.id}"]:checked`)?.value || 'new';
    const syncNew = () => {
      const c = choice();
      item.querySelector('[data-sportpick]').hidden = c.startsWith('a');
      item.querySelector('[data-loc]').hidden = c !== 'new';
    };
    item.querySelectorAll(`input[name="t${tr.id}"]`).forEach((r) => r.addEventListener('change', syncNew));
    syncNew();
    item.querySelector('[data-save]').addEventListener('click', async (e) => {
      const c = choice();
      const [sport, type] = item.querySelector('[data-st]').value.split(':');
      e.target.disabled = true;
      try {
        const body = c.startsWith('a') ? { activityId: Number(c.slice(1)) }
          : c.startsWith('d') ? { dayId: Number(c.slice(1)), activity: { sport, type } }
            : { day: { location: item.querySelector('[data-loc]').value }, activity: { sport, type } };
        const day = await Api.post(`/api/tracks/${tr.id}/attach`, body);
        const i = App.days.findIndex((x) => x.id === day.id);
        if (i >= 0) App.days[i] = day; else App.days.push(day);
        item.querySelector('.chosen').innerHTML = `<p class="ok" style="margin:8px 0 4px">✓ ${t('Gespeichert bei „{name}“', { name: esc(dayName({ ...day, acts: day.activities })) })}</p><div><a class="btn sm" href="#/day/${day.id}">${icon('map')}${t('Tag öffnen')}</a></div>`;
      } catch (ex) { toast(ex.message, true); e.target.disabled = false; }
    });
  }
}

/* ---------------- Garmin sync ---------------- */
const GARMIN_ERRORS = {
  auth: () => t('Garmin hat den Schlüssel abgelehnt – ist er abgelaufen? Erstell in Garmin Connect einen neuen und trag ihn hier ein.'),
  rate_limited: () => t('Garmin bremst gerade (zu viele Anfragen) – der nächste Lauf macht weiter.'),
  unreachable: () => t('Garmin war nicht erreichbar – der nächste Lauf versucht es wieder.'),
  http: () => t('Garmin hat mit einem Fehler geantwortet – der nächste Lauf versucht es wieder.'),
  internal: () => t('Interner Fehler – mehr steht im Server-Log.'),
};

/** The "Garmin Connect" card under Mehr: set up, status, sync now. */
/** The Garmin card's body; `onStatus(html)` gets a one-line state for the folded card's head. */
function mountGarmin(box, onStatus = () => {}) {
  if (readOnly()) return; // a kid account only looks (1.1.20)
  let poll = null;
  let wasRunning = false;
  const monthAgo = () => ymd(new Date(Date.now() - 30 * 86400000));
  const keyHelp = `<p class="muted small" style="margin:8px 0 0">${t('Den Schlüssel erstellst du in Garmin Connect (Browser): {link} → Schlüssel erstellen, Laufzeit wählen (30 Tage bis 1 Jahr). Er gibt nur Lesezugriff auf deine eigenen Daten und liegt dann auf diesem Server (auch in den Backups).', {
    link: '<a href="https://connect.garmin.com/app/settings/personalApiToken" target="_blank" rel="noopener">Personal API Token ↗</a>',
  })}</p>`;

  const draw = (st) => {
    clearTimeout(poll);
    if (!box.isConnected) return;
    if (wasRunning && !st.running) loadDays().catch(() => {});
    wasRunning = st.running;
    onStatus(!st.configured ? t('Nicht verbunden – neue Aktivitäten automatisch aus Garmin Connect holen')
      : st.running ? `<b>${t('Synchronisiert gerade …')}</b>`
        : st.lastError ? `<span class="error-text">${esc((GARMIN_ERRORS[st.lastError] || GARMIN_ERRORS.internal)())}</span>`
          : [t('Verbunden'), st.lastOkAt ? t('zuletzt {when}', { when: fmtWhen(st.lastOkAt) }) : '', st.enabled ? t('alle {n} Stunden', { n: st.intervalHours }) : t('automatisch aus')].filter(Boolean).join(' · '));
    if (!st.configured) {
      box.innerHTML = `<form class="form" id="gm-form">
          <label class="field full"><span>${t('Personal-API-Schlüssel')}</span><input name="apiKey" type="password" autocomplete="off" spellcheck="false" required></label>
          <label class="field"><span>${t('Aktivitäten ab')}</span><input name="since" type="date" value="${monthAgo()}" max="${ymd(new Date())}" required></label>
          <label class="check" style="align-self:end"><input type="checkbox" name="indoor">${t('Auch Indoor (Krafttraining, Laufband …)')}</label>
          <div class="full" style="display:flex;gap:10px;align-items:center"><button class="btn primary" type="submit">${icon('upload')}${t('Verbinden')}</button><span class="error-text" id="gm-error" hidden></span></div>
        </form>${keyHelp}
        <p class="muted small" style="margin:6px 0 0">${t('Ältere Aktivitäten holst du am besten einmal mit dem Garmin-Export (Import) – doppelt wird nichts.')}</p>`;
      box.querySelector('#gm-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const f = e.target;
        const btn = f.querySelector('button');
        const errEl = box.querySelector('#gm-error');
        btn.disabled = true;
        errEl.hidden = true;
        try {
          await Api.put('/api/garmin', { apiKey: f.apiKey.value, since: f.since.value, includeIndoor: f.indoor.checked });
          draw(await Api.post('/api/garmin/sync'));
          toast(t('Mit Garmin verbunden'));
        } catch (ex) {
          errEl.textContent = ex.message;
          errEl.hidden = false;
          btn.disabled = false;
        }
      });
      return;
    }
    const r = st.lastReport;
    const counts = r ? [
      tn(r.imported || 0, '{n} Aktivität importiert', '{n} Aktivitäten importiert'),
      r.alreadyImported ? t('{n} schon importiert', { n: r.alreadyImported }) : '',
      r.duplicates ? t('{n} schon da (z. B. über Strava)', { n: r.duplicates }) : '',
      r.skipped ? t('{n} Indoor übersprungen', { n: r.skipped }) : '',
      r.errors?.length ? tn(r.errors.length, '{n} Fehler', '{n} Fehler') : '',
    ].filter(Boolean).join(' · ') : '';
    const state = st.running
      ? `<p class="small" style="margin:0"><b>${t('Synchronisiert gerade …')}</b></p>`
      : st.lastError
        ? `<p class="error-text small" style="margin:0">${esc((GARMIN_ERRORS[st.lastError] || GARMIN_ERRORS.internal)())}</p>${st.lastOkAt ? `<p class="muted small" style="margin:4px 0 0">${t('Zuletzt erfolgreich: {when}', { when: fmtWhen(st.lastOkAt) })}</p>` : ''}`
        : st.lastOkAt
          ? `<p class="small" style="margin:0">${t('Zuletzt synchronisiert: <b>{when}</b>', { when: fmtWhen(st.lastOkAt) })}${counts ? ` · ${counts}` : ''}</p>`
          : `<p class="muted small" style="margin:0">${t('Noch nicht synchronisiert.')}</p>`;
    box.innerHTML = `${state}
      ${r?.errors?.length && !st.running ? `<details class="howto"><summary>${tn(r.errors.length, '{n} Aktivität ließ sich nicht importieren', '{n} Aktivitäten ließen sich nicht importieren')}</summary><ul class="warnlist">${r.errors.map((w) => `<li>${esc(w)}</li>`).join('')}</ul></details>` : ''}
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin:12px 0">
        <button class="btn sm primary" id="gm-sync" ${st.running ? 'disabled' : ''}>${icon('upload')}${t('Jetzt synchronisieren')}</button>
        <button class="btn sm" id="gm-key">${t('Neuer Schlüssel')}</button>
        <button class="btn sm ghost" id="gm-reset" ${st.running ? 'disabled' : ''} title="${esc(t('Alle Garmin-Aktivitäten ab dem Startdatum nochmal ansehen – Importiertes bleibt, doppelt wird nichts'))}">${t('Alles nochmal prüfen')}</button>
        <button class="btn sm ghost" id="gm-del" ${st.running ? 'disabled' : ''}>${t('Trennen')}</button>
      </div>
      <div class="form">
        <label class="field"><span>${t('Aktivitäten ab')}</span><input id="gm-since" type="date" value="${esc(st.since)}" max="${ymd(new Date())}"></label>
        <div style="display:flex;flex-direction:column;gap:8px;justify-content:end">
          <label class="check"><input type="checkbox" id="gm-on" ${st.enabled ? 'checked' : ''}>${t('Automatisch alle {n} Stunden', { n: st.intervalHours })}</label>
          <label class="check"><input type="checkbox" id="gm-indoor" ${st.includeIndoor ? 'checked' : ''}>${t('Auch Indoor (Krafttraining, Laufband …)')}</label>
        </div>
      </div>
      <form id="gm-key-form" class="form" style="margin-top:12px" hidden>
        <label class="field full"><span>${t('Neuer Personal-API-Schlüssel')}</span><input name="apiKey" type="password" autocomplete="off" spellcheck="false" required></label>
        <div class="full" style="display:flex;gap:10px;align-items:center"><button class="btn sm" type="submit">${t('Speichern')}</button><span class="error-text" id="gm-key-error" hidden></span></div>
      </form>
      <p class="muted small" style="margin:10px 0 0">${t('Schlüssel {key} · {n} Garmin-Aktivitäten angesehen', { key: esc(st.keyHint), n: fmtInt(st.seen) })}</p>`;
    const put = async (body) => {
      try { draw(await Api.put('/api/garmin', body)); } catch (ex) { toast(ex.message, true); refresh(); }
    };
    box.querySelector('#gm-sync').addEventListener('click', async () => {
      try { draw(await Api.post('/api/garmin/sync')); } catch (ex) { toast(ex.message, true); }
    });
    box.querySelector('#gm-since').addEventListener('change', (e) => { if (e.target.value) put({ since: e.target.value }); });
    box.querySelector('#gm-on').addEventListener('change', (e) => put({ enabled: e.target.checked }));
    box.querySelector('#gm-indoor').addEventListener('change', (e) => put({ includeIndoor: e.target.checked }));
    box.querySelector('#gm-key').addEventListener('click', () => { const f = box.querySelector('#gm-key-form'); f.hidden = !f.hidden; if (!f.hidden) f.apiKey.focus(); });
    box.querySelector('#gm-key-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const errEl = box.querySelector('#gm-key-error');
      try {
        draw(await Api.put('/api/garmin', { apiKey: e.target.apiKey.value }));
        toast(t('Schlüssel gespeichert'));
      } catch (ex) { errEl.textContent = ex.message; errEl.hidden = false; }
    });
    box.querySelector('#gm-reset').addEventListener('click', async () => {
      try { draw(await Api.post('/api/garmin/reset')); toast(t('Beim nächsten Lauf wird alles ab dem Startdatum geprüft')); } catch (ex) { toast(ex.message, true); }
    });
    box.querySelector('#gm-del').addEventListener('click', async () => {
      if (!confirm(t('Garmin trennen? Der Schlüssel wird gelöscht; importierte Aktivitäten bleiben.'))) return;
      try { draw(await Api.del('/api/garmin')); } catch (ex) { toast(ex.message, true); }
    });
    if (st.running) poll = setTimeout(refresh, 2000);
  };
  const refresh = () => Api.get('/api/garmin').then(draw).catch((e) => {
    if (box.isConnected) box.innerHTML = `<p class="error-text small" style="margin:0">${esc(e.message)}</p>`;
  });
  App.cleanup.push(() => clearTimeout(poll));
  refresh();
}

/* ---------------- backups (admin) ---------------- */
function fmtBytes(n) {
  if (n == null) return '–';
  const u = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toLocaleString(LOCALE, { maximumFractionDigits: i ? 1 : 0 })} ${u[i]}`;
}
const fmtWhen = (iso) => (iso ? new Date(iso).toLocaleString(LOCALE, { dateStyle: 'medium', timeStyle: 'short' }) : '–');

function mountBackups(box) {
  let poll = null;
  const draw = (st) => {
    clearTimeout(poll);
    if (!box.isConnected) return;
    if (!st.available) {
      box.innerHTML = st.error
        ? `<p class="error-text" style="margin:0">${t('Backups sind aus: {error}', { error: esc(st.error) })}</p>`
        : `<p class="muted small" style="margin:0">${t('Auf diesem Server ist kein Backup-Ordner eingerichtet (<code>BACKUP_DIR</code>). Die Compose-Dateien setzen ihn – siehe docs/DEPLOYMENT.md.')}</p>`;
      return;
    }
    const sw = `<label class="check"><input type="checkbox" id="bk-on" ${st.enabled ? 'checked' : ''}>${st.enabled ? t('Automatische Backups an') : t('Automatische Backups aus')}</label>`;
    if (!st.enabled) {
      box.innerHTML = `${sw}<p class="muted small" style="margin:8px 0 0">${t('Ziel: <code>{dir}</code>. Eingeschaltet sichert die App jede Nacht und du kannst jederzeit „Jetzt sichern“.', { dir: esc(st.dir) })}</p>`;
    } else {
      const last = st.lastRun;
      const lastLine = !last ? t('Noch kein Backup gemacht.')
        : last.ok ? `${t('Letztes Backup: <b>{when}</b>', { when: fmtWhen(last.finishedAt) })} · ${fmtBytes(last.size)}${last.trigger === 'schedule' ? ` · ${t('automatisch')}` : ''}`
          : `<span class="error-text">${t('Letztes Backup fehlgeschlagen ({when}): {error}', { when: fmtWhen(last.finishedAt), error: esc(last.error || '') })}</span>`;
      box.innerHTML = `
        <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">${sw}<div class="spacer" style="flex:1"></div>
          <button class="btn sm" id="bk-now" ${st.running ? 'disabled' : ''}>${icon('download')}${st.running ? t('Sichert … {size}', { size: fmtBytes(st.running.bytes) }) : t('Jetzt sichern')}</button></div>
        <p class="small" style="margin:10px 0 4px">${lastLine}</p>
        <p class="muted small" style="margin:0">${st.time ? t('Jede Nacht um {time} ({zone}), nächstes: {next}', { time: esc(st.time), zone: esc(st.timeZone), next: fmtWhen(st.nextRunAt) }) : t('Nur manuell (BACKUP_TIME=off)')} · ${tn(st.keepDays, 'behält {n} Tag', 'behält {n} Tage')} · ${t('frei: {size}', { size: fmtBytes(st.freeBytes) })} · ${t('Ziel')} <code>${esc(st.dir)}</code></p>
        <div class="bk-list">${st.archives.length ? st.archives.map((a) => `<div class="userrow"><span class="grow"><b>${fmtWhen(a.createdAt)}</b> <span class="muted small">${fmtBytes(a.size)} · ${esc(a.name)}</span></span>
          <button class="btn sm" data-bk-dl="${esc(a.name)}" title="${t('Herunterladen')}">${icon('download')}</button>
          <button class="btn sm danger" data-bk-del="${esc(a.name)}" title="${t('Löschen')}">${icon('trash')}</button></div>`).join('') : `<p class="muted small" style="margin:10px 0 0">${t('Noch keine Archive.')}</p>`}</div>`;
    }
    if (st.running) poll = setTimeout(load, 1500);
  };
  const load = async () => {
    try { draw(await Api.get('/api/backups')); } catch (e) { box.innerHTML = `<p class="error-text" style="margin:0">${esc(e.message)}</p>`; }
  };
  box.addEventListener('change', async (e) => {
    if (e.target.id !== 'bk-on') return;
    try { draw(await Api.put('/api/backups/settings', { enabled: e.target.checked })); } catch (ex) { toast(ex.message, true); load(); }
  });
  box.addEventListener('click', async (e) => {
    const now = e.target.closest('#bk-now');
    const dl = e.target.closest('[data-bk-dl]');
    const del = e.target.closest('[data-bk-del]');
    try {
      if (now) { now.disabled = true; await Api.post('/api/backups'); toast(t('Backup gestartet')); load(); }
      if (dl) {
        const { url } = await Api.post(`/api/backups/${encodeURIComponent(dl.dataset.bkDl)}/download-ticket`);
        const a = document.createElement('a');
        a.href = url; a.download = dl.dataset.bkDl;
        document.body.appendChild(a); a.click(); a.remove();
      }
      if (del) {
        if (!(await confirmDialog(t('Backup löschen?'), t('{name} wird endgültig gelöscht.', { name: del.dataset.bkDel }), t('Löschen')))) return;
        await Api.del(`/api/backups/${encodeURIComponent(del.dataset.bkDel)}`);
        load();
      }
    } catch (ex) { toast(ex.message, true); load(); }
  });
  load();
}

/* ---------------- Tourenbuch: every ski tour and splitboard tour ---------------- */
const TOUR_TYPES = ['tour', 'splitboard'];
const TOUR_FIELDS = ['summit', 'outcome', 'turn_reason', 'turn_alt_m', 'aspect_up', 'aspect_down', 'avy', 'avy_problems', 'alarm'];
/** Fields a complete entry has (turn_reason only when turned back). */
const TOUR_CORE = ['summit', 'outcome', 'aspect_up', 'aspect_down', 'avy', 'avy_problems', 'alarm'];
const skiField = (key) => sportDef('ski').fields.find((f) => f.key === key);
/** Filters and selection of the page; kept while the app is open. */
const TB = { q: '', outcome: 'all', avy: 'all', aspect: 'all', incomplete: false, sort: 'date', select: false, sel: new Set() };
const tourVert = (a) => a.vertical_m || a.tracks.reduce((s, x) => s + (x.ascent_m || 0), 0) || 0;
const tourGoal = ({ a }) => a.details?.summit || a.location || t('Ohne Ziel');
/** A tour's summits (several since 1.2.9); none → "Ohne Ziel". */
const tourGoals = ({ a }) => { const l = splitList(a.details?.summit || a.location); return l.length ? l : [t('Ohne Ziel')]; };
const tourMissing = (a) => TOUR_CORE.filter((k) => !a.details?.[k]);

function viewTourbook(main) {
  const kind = 'season';
  const period = activePeriod(kind, 'ski');
  const tours = inPeriod(sportDays('ski'), period, kind)
    .flatMap((d) => d.activities.filter((a) => a.sport === 'ski' && TOUR_TYPES.includes(a.type)).map((a) => ({ d, a })));
  // a selection only holds tours that still exist in this view
  const ids = new Set(tours.map((x) => x.a.id));
  for (const id of TB.sel) if (!ids.has(id)) TB.sel.delete(id);

  const reached = tours.filter((x) => x.a.details?.outcome === 'summit').length;
  const turned = tours.filter((x) => x.a.details?.outcome === 'turned').length;
  const summits = new Map();
  for (const x of tours) {
    for (const k of tourGoals(x)) {
      const e = summits.get(k.toLowerCase()) || { name: k, n: 0 };
      e.n += 1;
      summits.set(k.toLowerCase(), e);
    }
  }
  const top = [...summits.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
  const totalVert = tours.reduce((s, x) => s + tourVert(x.a), 0);
  const alarms = tours.filter((x) => (x.a.details?.alarm || '').split(',').some((v) => v && v !== 'none')).length;
  const incomplete = tours.filter((x) => tourMissing(x.a).length).length;

  const row = ({ d, a }) => {
    const det = a.details || {};
    const txt = (key) => detailText(a, skiField(key));
    const aspects = [det.aspect_up && `↗ ${txt('aspect_up')}`, det.aspect_down && `↘ ${txt('aspect_down')}`].filter(Boolean).join(' · ');
    const meta = [
      aspects ? `<span title="${t('Exposition Aufstieg / Abfahrt')}">${icon('crosshair')}${esc(aspects)}</span>` : '',
      a.duration_s ? `<span>${icon('clock')}${fmtDuration(a.duration_s)}</span>` : '',
      a.conditions ? `<span>${icon('snow')}${esc(a.conditions)}</span>` : '',
      a.squad ? `<span>${icon('users')}${esc(a.squad)}</span>` : '',
    ].filter(Boolean);
    const safety = [
      det.avy ? `<span class="badge neutral" title="${t('Lawinenwarnstufe')}">⚠ ${esc(det.avy)}</span>` : '',
      det.avy_problems ? `<span class="small muted">${esc(txt('avy_problems'))}</span>` : '',
      det.alarm ? (det.alarm === 'none' ? `<span class="small muted">${t('Alarmzeichen')}: ${esc(txt('alarm'))}</span>` : `<span class="badge warn">${t('Alarmzeichen')}: ${esc(txt('alarm'))}</span>`) : '',
    ].filter(Boolean);
    const outcome = det.outcome === 'summit' ? `<span class="badge ok">${t('Ziel erreicht')}</span>`
      : det.outcome === 'turned' ? `<span class="badge turned" title="${esc(det.turn_reason || '')}">${det.turn_alt_m ? t('Umgekehrt auf {alt} m', { alt: fmtInt(det.turn_alt_m) }) : t('Umgekehrt')}${det.turn_reason ? ` – ${esc(det.turn_reason)}` : ''}</span>` : '';
    const missing = tourMissing(a);
    const v = tourVert(a);
    const on = TB.sel.has(a.id);
    return `<div class="dayrow tourrow${TB.select ? ' selecting' : ''}${on ? ' selected' : ''}" style="--c:${actColor(a)}" data-act="${a.id}" data-dayid="${d.id}" tabindex="0" role="${TB.select ? 'checkbox' : 'button'}"${TB.select ? ` aria-checked="${on}"` : ''}>
      ${TB.select ? `<span class="tour-check" aria-hidden="true">${on ? '✓' : ''}</span>` : ''}
      ${dateBoxHtml(d, { year: period === 'all' })}
      <div style="min-width:0">
        <div class="title"><span class="loc">${esc(tourGoal({ d, a }))}</span>${a.type === 'splitboard' ? `<span class="badge cat" style="--c:${actColor(a)}">${esc(actLabel(a))}</span>` : ''}${outcome}${a.rating ? `<span class="stars">${'★'.repeat(a.rating)}</span>` : ''}</div>
        ${meta.length ? `<div class="meta">${meta.join('')}</div>` : ''}
        ${safety.length ? `<div class="meta tour-safety">${safety.join('')}</div>` : ''}
        ${TB.incomplete && missing.length ? `<div class="meta"><span class="small muted">${t('Fehlt')}: ${missing.map((k) => esc(L10N(skiField(k).label))).join(', ')}</span></div>` : ''}
      </div>
      <div class="right">${rowNumbers({ vertical: v, distance: a.distance_m || a.tracks.reduce((x, tr) => x + (tr.distance_m || 0), 0) })}${a.tracks.length ? `<div class="icons"><span title="${t('GPS-Track')}" class="has">${icon('route')}</span></div>` : ''}</div>
    </div>`;
  };
  const hay = ({ d, a }) => [tourGoal({ d, a }), a.squad, a.conditions, a.notes, a.details?.turn_reason].filter(Boolean).join(' ').toLowerCase();
  const filtered = () => {
    const q = TB.q.trim().toLowerCase();
    const list = tours.filter((x) => {
      const det = x.a.details || {};
      if (q && !hay(x).includes(q)) return false;
      if (TB.outcome === 'none' ? det.outcome : TB.outcome !== 'all' && det.outcome !== TB.outcome) return false;
      if (TB.avy !== 'all' && String(det.avy || '').charAt(0) !== TB.avy) return false;
      if (TB.aspect !== 'all' && det.aspect_up !== TB.aspect && det.aspect_down !== TB.aspect) return false;
      if (TB.incomplete && !tourMissing(x.a).length) return false;
      return true;
    });
    const byDate = (x, y) => ((y.d.date || '') > (x.d.date || '') ? 1 : (y.d.date || '') < (x.d.date || '') ? -1 : y.a.position - x.a.position);
    return list.sort(TB.sort === 'vert' ? (x, y) => tourVert(y.a) - tourVert(x.a) || byDate(x, y) : byDate);
  };

  const aspectOpts = skiField('aspect_up');
  main.innerHTML = `
    <div class="page-head"><h1>${t('Tourenbuch')}</h1>
      ${tours.length ? `<button class="btn sm${TB.select ? ' primary' : ''}" id="tb-select">${icon('edit')}${TB.select ? t('Fertig') : t('Mehrere bearbeiten')}</button>
      <button class="btn sm ghost" id="tb-csv" title="${t('Die angezeigten Touren als CSV')}">${icon('download')}CSV</button>` : ''}
      <div class="spacer"></div><div class="bars">${periodBar({ sport: 'ski' })}</div></div>
    ${tours.length ? `
    <section class="tiles tiles-4">
      ${tile('mountain', t('Touren'), fmtInt(tours.length), period === 'all' ? t('alle Saisons') : t('Saison {season}', { season: period }))}
      ${tile('up', t('Höhenmeter'), fmtInt(totalVert), t('Ø {vert} hm pro Tour', { vert: fmtInt(totalVert / tours.length) }))}
      ${tile('peak', t('Ziel erreicht / umgekehrt'), `${fmtInt(reached)} / ${fmtInt(turned)}`, reached + turned < tours.length ? tn(tours.length - reached - turned, '{n} Tour ohne Angabe', '{n} Touren ohne Angabe') : t('alle Touren eingetragen'))}
      ${tile('pin', t('Verschiedene Ziele'), fmtInt(summits.size), alarms ? tn(alarms, '{n} Tour mit Alarmzeichen', '{n} Touren mit Alarmzeichen') : t('keine Alarmzeichen eingetragen'))}
    </section>
    <div class="grid cols-2 tb-summary">
      <section class="card"><div class="card-head"><div><h2>${t('Touren je Exposition')}</h2><div class="card-sub">${t('Aufstieg oder Abfahrt – antippen zum Filtern')}</div></div></div><div id="tb-aspects"></div></section>
      <section class="card"><div class="card-head"><div><h2>${t('Touren je Warnstufe')}</h2><div class="card-sub">${t('Wie oft du bei welcher Stufe umgekehrt bist – antippen zum Filtern')}</div></div></div><div id="tb-avy"></div></section>
    </div>
    <section class="card">
      <div class="card-head"><div><h2>${t('Gipfel & Ziele')}</h2><div class="card-sub">${t('Wie oft du wo warst – antippen zum Filtern')}</div></div></div>
      <div class="summit-chips">${top.map((s) => `<button class="chip${TB.q === s.name ? ' active' : ''}" data-q="${esc(s.name)}">${esc(s.name)}${s.n > 1 ? ` <b>${s.n}×</b>` : ''}</button>`).join('')}</div>
    </section>
    <div class="filters tour-filters">
      <label class="search">${icon('search')}<input id="tq" type="search" placeholder="${t('Suche nach Gipfel, Crew, Bedingungen …')}" value="${esc(TB.q)}"></label>
      <div class="seg" id="tb-outcome">${[['all', t('Alle')], ['summit', t('Erreicht')], ['turned', t('Umgekehrt')]].map(([k, l]) => `<button data-v="${k}" class="${TB.outcome === k ? 'active' : ''}">${l}</button>`).join('')}</div>
      <select id="tb-avy" class="tb-select" aria-label="${t('Lawinenwarnstufe')}"><option value="all">${t('Alle Warnstufen')}</option>${['1', '2', '3', '4', '5'].map((s) => `<option value="${s}" ${TB.avy === s ? 'selected' : ''}>${t('Stufe {n}', { n: s })}</option>`).join('')}</select>
      <select id="tb-aspect" class="tb-select" aria-label="${t('Exposition')}"><option value="all">${t('Alle Expositionen')}</option>${aspectOpts.options.map((o) => `<option value="${o}" ${TB.aspect === o ? 'selected' : ''}>${esc(optionLabel(aspectOpts, o))}</option>`).join('')}</select>
      <button class="chip${TB.incomplete ? ' active' : ''}" id="tb-incomplete" title="${t('Touren, bei denen Gipfel, Ergebnis, Exposition, Lawinenlage oder Alarmzeichen fehlen')}">${t('Unvollständig')} <b>${fmtInt(incomplete)}</b></button>
      <div class="seg" id="tb-sort">${[['date', t('Neueste')], ['vert', t('Höhenmeter')]].map(([k, l]) => `<button data-v="${k}" class="${TB.sort === k ? 'active' : ''}">${l}</button>`).join('')}</div>
    </div>
    <div class="muted small" id="tb-count" style="margin:-6px 0 10px"></div>
    <label class="check tb-selall" id="tb-selall-top" hidden><input type="checkbox" data-selall><span></span></label>
    <div class="daylist" id="tours"></div>
    <div class="bulkbar" id="tb-bulk" hidden></div>`
    : `<div class="card empty-state"><h2>${t('Noch keine Skitouren')}</h2><p>${t('Trag einen Tag mit einer Skitour oder Splitboardtour ein – Gipfel, Exposition, Lawinenlage und Alarmzeichen landen dann hier.')}</p></div>`}`;
  wireBars(main);
  if (!tours.length) return;

  const list = main.querySelector('#tours');
  const bulk = main.querySelector('#tb-bulk');
  let shown = [];
  const drawBulk = () => {
    bulk.hidden = !TB.select;
    if (!TB.select) return;
    bulk.innerHTML = `<label class="check tb-selall"><input type="checkbox" data-selall><span></span></label>
      <b>${tn(TB.sel.size, '{n} Tour ausgewählt', '{n} Touren ausgewählt')}</b>
      <button class="btn sm ghost" data-none ${TB.sel.size ? '' : 'disabled'}>${t('Auswahl leeren')}</button>
      <div class="spacer"></div>
      <button class="btn sm primary" data-edit ${TB.sel.size ? '' : 'disabled'}>${icon('edit')}${t('Werte setzen …')}</button>`;
    bulk.querySelector('[data-selall]').addEventListener('change', toggleAll);
    bulk.querySelector('[data-none]').addEventListener('click', () => { TB.sel.clear(); draw(); });
    bulk.querySelector('[data-edit]').addEventListener('click', () => {
      const shared = new Set(App.days.flatMap((d) => d.activities).filter((a) => a.shared_from).map((a) => a.id));
      const ids = [...TB.sel].filter((id) => !shared.has(id));
      if (!ids.length) { toast(t('Geteilte Aktivitäten kann nur ändern, wer sie eingetragen hat.'), true); return; }
      bulkDialog(ids, () => { TB.sel.clear(); route(); });
    });
    syncSelAll();
  };
  // "all shown" tick, above the list and in the bar: ticked, empty, or half (some of them)
  const selTop = main.querySelector('#tb-selall-top');
  const syncSelAll = () => {
    selTop.hidden = !TB.select || !shown.length;
    const n = shown.filter((x) => TB.sel.has(x.a.id)).length;
    main.querySelectorAll('[data-selall]').forEach((box) => {
      box.checked = n > 0 && n === shown.length;
      box.indeterminate = n > 0 && n < shown.length;
      box.nextElementSibling.textContent = t('Alle angezeigten auswählen ({n})', { n: shown.length });
    });
  };
  const toggleAll = () => {
    const all = shown.length && shown.every((x) => TB.sel.has(x.a.id));
    shown.forEach((x) => { if (all) TB.sel.delete(x.a.id); else TB.sel.add(x.a.id); });
    draw();
  };
  selTop.querySelector('input').addEventListener('change', toggleAll);
  const draw = () => {
    shown = filtered();
    main.querySelector('#tb-count').textContent = shown.length === tours.length ? tn(tours.length, '{n} Tour', '{n} Touren') : t('{n} von {total} Touren', { n: fmtInt(shown.length), total: fmtInt(tours.length) });
    list.innerHTML = shown.length ? shown.map(row).join('') : `<p class="muted">${t('Keine Tour passt zu den Filtern.')}</p>`;
    list.querySelectorAll('[data-act]').forEach((r) => {
      const act = () => {
        if (!TB.select) { location.hash = `#/day/${r.dataset.dayid}`; return; }
        const id = Number(r.dataset.act);
        if (TB.sel.has(id)) TB.sel.delete(id); else TB.sel.add(id);
        draw();
      };
      r.addEventListener('click', act);
      r.addEventListener('keydown', (e) => { if (e.key === 'Enter' || (TB.select && e.key === ' ')) { e.preventDefault(); act(); } });
    });
    drawBulk();
  };

  // summaries: reached / turned back / not filled in, per aspect and per level
  const parts = (xs) => [
    { label: t('Ziel erreicht'), color: 'var(--tour)', value: xs.filter((x) => x.a.details?.outcome === 'summit').length },
    { label: t('Umgekehrt'), color: 'var(--cat-violet)', value: xs.filter((x) => x.a.details?.outcome === 'turned').length },
    { label: t('ohne Angabe'), color: 'var(--text-3)', value: xs.filter((x) => !x.a.details?.outcome).length },
  ];
  const legend = parts([]).map(({ label, color }) => ({ label, color }));
  const summary = (el, groups, onPick) => chartBlock(el, {
    legend,
    render: (body) => hbarList(body, groups.map((g) => ({ name: g.name, total: g.xs.length, parts: parts(g.xs), onClick: () => onPick(g.key) }))),
    table: () => ({ head: [t('Gruppe'), t('Touren'), ...legend.map((l) => l.label)], rows: groups.map((g) => [g.name, g.xs.length, ...parts(g.xs).map((p) => p.value)]) }),
  });
  const byAspect = aspectOpts.options.map((o) => ({ key: o, name: optionLabel(aspectOpts, o), xs: tours.filter((x) => x.a.details?.aspect_up === o || x.a.details?.aspect_down === o) }));
  summary(main.querySelector('#tb-aspects'), byAspect, (k) => { TB.aspect = TB.aspect === k ? 'all' : k; route(); });
  const byAvy = ['1', '2', '3', '4', '5'].map((s) => ({ key: s, name: t('Stufe {n}', { n: s }), xs: tours.filter((x) => String(x.a.details?.avy || '').charAt(0) === s) }));
  summary(main.querySelector('#tb-avy'), byAvy, (k) => { TB.avy = TB.avy === k ? 'all' : k; route(); });

  const input = main.querySelector('#tq');
  input.addEventListener('input', () => { TB.q = input.value; main.querySelectorAll('[data-q]').forEach((c) => c.classList.toggle('active', c.dataset.q === TB.q)); draw(); });
  main.querySelectorAll('[data-q]').forEach((b) => b.addEventListener('click', () => {
    TB.q = TB.q === b.dataset.q ? '' : b.dataset.q;
    input.value = TB.q;
    main.querySelectorAll('[data-q]').forEach((c) => c.classList.toggle('active', c.dataset.q === TB.q));
    draw();
  }));
  const seg = (id, key) => main.querySelectorAll(`#${id} button`).forEach((b) => b.addEventListener('click', () => {
    TB[key] = b.dataset.v;
    main.querySelectorAll(`#${id} button`).forEach((x) => x.classList.toggle('active', x === b));
    draw();
  }));
  seg('tb-outcome', 'outcome');
  seg('tb-sort', 'sort');
  main.querySelector('#tb-avy').addEventListener('change', (e) => { TB.avy = e.target.value; draw(); });
  main.querySelector('#tb-aspect').addEventListener('change', (e) => { TB.aspect = e.target.value; draw(); });
  main.querySelector('#tb-incomplete').addEventListener('click', (e) => { TB.incomplete = !TB.incomplete; e.currentTarget.classList.toggle('active', TB.incomplete); draw(); });
  main.querySelector('#tb-select').addEventListener('click', () => { TB.select = !TB.select; if (!TB.select) TB.sel.clear(); route(); });
  main.querySelector('#tb-csv').addEventListener('click', () => tourbookCsv(shown));
  draw();
}

/** "Werte setzen": the tour fields for the chosen tours; only ticked fields change. */
function bulkDialog(ids, done) {
  if (readOnly()) return; // a kid account only looks (1.1.20)
  const fields = TOUR_FIELDS.map(skiField);
  const editor = (f) => {
    if (f.kind === 'multi') return multiPick(f, '');
    if (f.kind === 'list') return listPickHtml(f, '', 'b');
    if (f.kind === 'int' || f.kind === 'num') return `<input data-b="${f.key}" type="number" inputmode="decimal" min="${f.min}" max="${f.max}" step="1" placeholder="${t('(leeren)')}">`;
    if (f.kind === 'select') return `<select data-b="${f.key}"><option value="">${t('(leeren)')}</option>${f.options.map((o) => `<option value="${esc(o)}">${esc(optionLabel(f, o))}</option>`).join('')}</select>`;
    return `<input data-b="${f.key}" maxlength="${f.max || 200}" ${f.key === 'summit' ? 'data-ac="summit" autocomplete="off"' : ''} placeholder="${esc(f.placeholder ? L10N(f.placeholder) : t('(leeren)'))}">`;
  };
  const ov = document.createElement('div');
  ov.className = 'overlay center';
  ov.innerHTML = `<div class="dialog bulk-dialog" role="dialog" aria-modal="true">
    <h2>${tn(ids.length, 'Werte für {n} Tour setzen', 'Werte für {n} Touren setzen')}</h2>
    <p class="muted small" style="margin:0 0 12px">${t('Nur angehakte Felder werden geändert – mit leerem Wert werden sie gelöscht. Alles andere bleibt, wie es ist.')}</p>
    <div class="bulk-fields">${fields.map((f) => `<div class="bulk-row" data-key="${f.key}">
      <label class="check"><input type="checkbox" data-on="${f.key}">${esc(L10N(f.label))}</label>
      <div class="field bulk-editor">${editor(f)}</div></div>`).join('')}</div>
    <div class="error-text" hidden></div>
    <div class="actions"><button class="btn" data-no>${t('Abbrechen')}</button><button class="btn primary" data-yes disabled>${t('Übernehmen')}</button></div></div>`;
  document.body.appendChild(ov);
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape' && !ov.querySelector('.multipick[open]')) close(); };
  document.addEventListener('keydown', onKey);
  const yes = ov.querySelector('[data-yes]');
  const sync = () => {
    ov.querySelectorAll('.bulk-row').forEach((r) => r.classList.toggle('on', r.querySelector('[data-on]').checked));
    yes.disabled = !ov.querySelector('[data-on]:checked');
  };
  // editing a value ticks its field
  ov.querySelectorAll('.bulk-row').forEach((r) => {
    const on = r.querySelector('[data-on]');
    r.querySelector('.bulk-editor').addEventListener('input', () => { on.checked = true; sync(); });
    r.querySelector('.bulk-editor').addEventListener('change', (e) => {
      on.checked = true;
      const m = e.target.closest('[data-multi]');
      if (m) {
        const boxes = [...m.querySelectorAll('input')];
        if (e.target.checked && e.target.value === 'none') boxes.forEach((b) => { if (b !== e.target) b.checked = false; });
        else if (e.target.checked) boxes.forEach((b) => { if (b.value === 'none') b.checked = false; });
        const picked = boxes.filter((b) => b.checked).map((b) => b.parentElement.textContent.trim());
        m.querySelector('summary span').textContent = picked.length ? picked.join(', ') : '–';
      }
      sync();
    });
    on.addEventListener('change', sync);
  });
  ov.querySelector('[data-no]').addEventListener('click', close);
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  yes.addEventListener('click', async () => {
    ov.querySelectorAll('[data-list-in]').forEach(listAdd); // a name typed but not added yet
    const set = {};
    for (const r of ov.querySelectorAll('.bulk-row.on')) {
      const key = r.dataset.key;
      const m = r.querySelector('[data-multi]');
      set[key] = m ? [...m.querySelectorAll('input:checked')].map((x) => x.value) : r.querySelector('[data-b]').value.trim();
    }
    yes.disabled = true;
    try {
      const { updated } = await Api.post('/api/days/bulk-details', { activities: ids, details: set });
      await loadDays();
      close();
      toast(tn(updated, '{n} Tour geändert', '{n} Touren geändert'));
      done();
    } catch (e) {
      const err = ov.querySelector('.error-text');
      err.textContent = e.message; err.hidden = false;
      yes.disabled = false;
    }
  });
  sync();
}

/** Tage / Skitage → "Werte setzen …" for the selected activities: only ticked
    fields change, empty clears. Besides place, crew … it offers every detail
    field (sports.js) of the selected activities' types – Liftkarte / Pass,
    price, lift rides …; one that only some have shows "(n/m)" and is set on
    those only (the server skips the others). */
function dayBulkDialog(acts, done) {
  if (readOnly()) return; // a kid account only looks (1.1.20)
  const ids = acts.map((a) => a.id);
  // types among the selected activities, most frequent first ("von")
  const present = new Map();
  for (const a of acts) present.set(`${a.sport}:${a.type}`, (present.get(`${a.sport}:${a.type}`) || 0) + 1);
  const typeName = (k) => { const [sp, ty] = k.split(':'); return `${sportLabel(sp)} – ${typeLabel(sp, ty)}`; };
  const dl = (id, values) => `<datalist id="${id}">${values.map((v) => `<option value="${esc(v)}">`).join('')}</datalist>`;
  const clear = esc(t('(leeren)'));
  const rows = [
    ['location', t('Ort'), `<input data-b="location" maxlength="200" data-ac="location" autocomplete="off" placeholder="${clear}">`],
    ['weather', t('Wetter'), `<input data-b="weather" maxlength="200" list="ds-dl-weather" placeholder="${clear}">${dl('ds-dl-weather', topValues('weather'))}`],
    ['squad', t('Crew'), `<div class="seg crew-mode" role="group"><button type="button" data-m="add" class="active">${t('Hinzufügen')}</button><button type="button" data-m="set">${t('Ersetzen')}</button></div>
      <input data-b="squad" maxlength="300" list="ds-dl-crew" placeholder="${esc(t('z. B. Anna, Ben'))}">${dl('ds-dl-crew', (App.crew || []).map((c) => c.name))}`],
    ['rating', t('Bewertung'), `<select data-b="rating"><option value="">${clear}</option>${[1, 2, 3, 4, 5].map((n) => `<option value="${n}">${'★'.repeat(n)}</option>`).join('')}</select>`],
    ['conditions', t('Bedingungen'), `<input data-b="conditions" maxlength="300" list="ds-dl-cond" placeholder="${clear}">${dl('ds-dl-cond', topValues('conditions', 40, { actKey: true }))}`],
    ...(acts.length ? [['type', t('Sportart / Art'), `<div class="retype">
      <label><span class="small muted">${t('Von')}</span><select data-from><option value="*">${t('Alle Aktivitäten ({n})', { n: acts.length })}</option>${[...present].sort((x, y) => y[1] - x[1]).map(([k, n]) => `<option value="${k}">${esc(typeName(k))} (${n})</option>`).join('')}</select></label>
      <label><span class="small muted">${t('Nach')}</span><select data-b="type"><option value="">${t('– wählen –')}</option>${SPORTS.map((sp) => `<optgroup label="${esc(sportLabel(sp.key))}">${sp.types.map((x) => `<option value="${sp.key}:${x.key}">${esc(typeLabel(sp.key, x.key))}</option>`).join('')}</optgroup>`).join('')}</select></label></div>
      <small class="muted">${t('Felder, die es bei der neuen Art nicht gibt (z. B. Gipfel oder Lawinenlage), werden entfernt.')}</small>`]] : []),
    ...((App.gear || []).length ? [['gear', t('Ausrüstung'), `<div class="seg gear-mode" role="group"><button type="button" data-g="add" class="active">${t('Hinzufügen')}</button><button type="button" data-g="remove">${t('Entfernen')}</button></div>
      <select data-b="gear"><option value="">${t('– wählen –')}</option>${(App.gear || []).map((g) => `<option value="${g.id}">${esc(g.name)}${g.retired ? ` (${t('ausgemustert')})` : ''}</option>`).join('')}</select>`]] : []),
    ['notes', t('Notizen'), `<textarea data-b="notes" rows="3" maxlength="5000" placeholder="${clear}"></textarea>`],
  ];
  // the detail fields of the selected types, in sports.js order; n = activities that have it
  const dFields = new Map();
  for (const a of acts) {
    for (const f of sportDef(a.sport).fields.filter((x) => (!x.types || x.types.includes(a.type)) && x.kind !== 'point')) {
      if (!dFields.has(f.key)) dFields.set(f.key, { f, n: 0 });
      dFields.get(f.key).n++;
    }
  }
  const dEditor = (f) => {
    if (f.kind === 'multi') return multiPick(f, '');
    if (f.kind === 'select') return `<select data-b="${f.key}"><option value="">${clear}</option>${f.options.map((o) => `<option value="${esc(o)}">${esc(optionLabel(f, o))}</option>`).join('')}</select>`;
    if (f.kind === 'int' || f.kind === 'num') return `<input data-b="${f.key}" type="number" inputmode="decimal" min="${f.min}" max="${f.max}" step="${f.kind === 'num' ? '0.1' : '1'}" placeholder="${clear}">`;
    if (f.kind === 'list') return listPickHtml(f, '', 'b');
    const top = topValues(f.key, 12, { actKey: true });
    const picks = f.key === 'pass' ? ['FTT', ...(App.passes || []).map((p) => p.name), ...top]
      .filter((x, i, arr) => x && arr.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i).slice(0, 6) : [];
    return `<input data-b="${f.key}" maxlength="${f.max || 200}" list="ds-dl-d-${f.key}" placeholder="${esc(f.placeholder ? L10N(f.placeholder) : t('(leeren)'))}">${dl(`ds-dl-d-${f.key}`, top)}${picks.length ? `<span class="pick-chips">${picks.map((x) => `<button type="button" class="chip sm" data-bpick="${esc(x)}">${esc(x)}</button>`).join('')}</span>` : ''}`;
  };
  const dRows = [...dFields.values()].map(({ f, n }) => [`d:${f.key}`, `${L10N(f.label)}${n < acts.length ? ` (${n}/${acts.length})` : ''}`, dEditor(f)]);
  const rowHtml = ([key, label, editor]) => `<div class="bulk-row" data-key="${key}">
      <label class="check"><input type="checkbox" data-on="${key}">${esc(label)}</label>
      <div class="field bulk-editor">${editor}</div></div>`;
  const ov = document.createElement('div');
  ov.className = 'overlay center';
  ov.innerHTML = `<div class="dialog bulk-dialog" role="dialog" aria-modal="true">
    <h2>${tn(ids.length, 'Werte für {n} Aktivität setzen', 'Werte für {n} Aktivitäten setzen')}</h2>
    <p class="muted small" style="margin:0 0 12px">${t('Nur angehakte Felder werden geändert – mit leerem Wert werden sie gelöscht. Alles andere bleibt, wie es ist.')}</p>
    <div class="bulk-fields">${rows.map(rowHtml).join('')}</div>
    ${dRows.length ? `<h3 class="bulk-sep">${t('Felder der Aktivität')}</h3><div class="bulk-fields">${dRows.map(rowHtml).join('')}</div>` : ''}
    <div class="error-text" hidden></div>
    <div class="actions"><button class="btn" data-no>${t('Abbrechen')}</button><button class="btn primary" data-yes disabled>${t('Übernehmen')}</button></div></div>`;
  document.body.appendChild(ov);
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape' && !ov.querySelector('.multipick[open]')) close(); };
  document.addEventListener('keydown', onKey);
  const yes = ov.querySelector('[data-yes]');
  const err = ov.querySelector('.error-text');
  const sync = () => {
    ov.querySelectorAll('.bulk-row').forEach((r) => r.classList.toggle('on', r.querySelector('[data-on]').checked));
    yes.disabled = !ov.querySelector('[data-on]:checked');
  };
  // editing a value ticks its field
  ov.querySelectorAll('.bulk-row').forEach((r) => {
    const on = r.querySelector('[data-on]');
    const tick = () => { on.checked = true; sync(); };
    r.querySelector('.bulk-editor').addEventListener('input', tick);
    r.querySelector('.bulk-editor').addEventListener('change', (e) => {
      const m = e.target.closest('[data-multi]');
      if (m) {
        const boxes = [...m.querySelectorAll('input')];
        if (e.target.checked && e.target.value === 'none') boxes.forEach((b) => { if (b !== e.target) b.checked = false; });
        else if (e.target.checked) boxes.forEach((b) => { if (b.value === 'none') b.checked = false; });
        const picked = boxes.filter((b) => b.checked).map((b) => b.parentElement.textContent.trim());
        m.querySelector('summary span').textContent = picked.length ? picked.join(', ') : '–';
      }
      tick();
    });
    // pass chips fill the field
    r.querySelectorAll('[data-bpick]').forEach((b) => b.addEventListener('click', () => {
      r.querySelector('[data-b]').value = b.dataset.bpick;
      r.querySelectorAll('[data-bpick]').forEach((x) => x.classList.toggle('active', x === b));
      tick();
    }));
    on.addEventListener('change', sync);
  });
  let gearMode = 'add';
  ov.querySelectorAll('.gear-mode [data-g]').forEach((b) => b.addEventListener('click', () => {
    gearMode = b.dataset.g;
    ov.querySelectorAll('.gear-mode [data-g]').forEach((x) => x.classList.toggle('active', x === b));
    ov.querySelector('[data-on="gear"]').checked = true;
    sync();
  }));
  let crewMode = 'add';
  ov.querySelectorAll('.crew-mode [data-m]').forEach((b) => b.addEventListener('click', () => {
    crewMode = b.dataset.m;
    ov.querySelectorAll('.crew-mode [data-m]').forEach((x) => x.classList.toggle('active', x === b));
    ov.querySelector('[data-on="squad"]').checked = true;
    sync();
  }));
  ov.querySelector('[data-no]').addEventListener('click', close);
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  yes.addEventListener('click', async () => {
    ov.querySelectorAll('[data-list-in]').forEach(listAdd); // a name typed but not added yet
    const body = { activities: ids, set: {} };
    let pendingRetype = null; // a type change for part of the selection goes in a second request
    for (const r of ov.querySelectorAll('.bulk-row.on')) {
      const key = r.dataset.key;
      if (key.startsWith('d:')) {
        const m = r.querySelector('[data-multi]');
        body.details = body.details || {};
        body.details[key.slice(2)] = m ? [...m.querySelectorAll('input:checked')].map((x) => x.value) : r.querySelector('[data-b]').value.trim();
        continue;
      }
      const value = r.querySelector('[data-b]').value.trim();
      if (key === 'squad' && crewMode === 'add') {
        if (!value) { err.textContent = t('Wen soll ich zur Crew hinzufügen? Trag einen Namen ein.'); err.hidden = false; return; }
        body.addSquad = value;
      } else if (key === 'gear') {
        if (!value) { err.textContent = t('Wähle die Ausrüstung.'); err.hidden = false; return; }
        body[gearMode === 'add' ? 'addGear' : 'removeGear'] = [Number(value)];
      } else if (key === 'type') {
        if (!value) { err.textContent = t('Wähle die neue Sportart / Art.'); err.hidden = false; return; }
        const from = r.querySelector('[data-from]').value;
        const [sp, ty] = value.split(':');
        // "von" narrows the selection for the type change only
        const targets = acts.filter((a) => from === '*' || `${a.sport}:${a.type}` === from).map((a) => a.id);
        if (from !== '*' && ov.querySelectorAll('.bulk-row.on').length > 1) { pendingRetype = { sport: sp, type: ty, activities: targets }; continue; }
        body.retype = { sport: sp, type: ty };
        if (from !== '*') body.activities = targets;
      }
      else body.set[key] = value;
    }
    yes.disabled = true;
    try {
      const { updated } = await Api.post('/api/days/bulk-edit', body);
      if (pendingRetype) await Api.post('/api/days/bulk-edit', { activities: pendingRetype.activities, retype: { sport: pendingRetype.sport, type: pendingRetype.type } });
      await loadDays();
      close();
      toast(tn(updated, '{n} Aktivität geändert', '{n} Aktivitäten geändert'));
      done();
    } catch (e) {
      err.textContent = e.message; err.hidden = false;
      yes.disabled = false;
    }
  });
  sync();
}

/** The given tours as CSV (Tourenbuch "CSV"). */
function tourbookCsv(rows) {
  const sep = LANG === 'de' ? ';' : ',';
  const cols = [
    [t('Datum'), ({ d }) => d.date], [t('Saison'), ({ d }) => seasonOfDay(d)], [t('Art'), ({ a }) => typeLabel(a.sport, a.type)],
    [t('Ort'), ({ a }) => a.location],
    ...TOUR_FIELDS.map((k) => [L10N(skiField(k).label), ({ a }) => detailText(a, skiField(k))]),
    [t('Höhenmeter'), ({ a }) => tourVert(a) || ''], [t('Dauer'), ({ a }) => fmtHm(a.duration_s)],
    [t('Bedingungen'), ({ a }) => a.conditions], [t('Wetter'), ({ a }) => a.weather], [t('Crew'), ({ a }) => a.squad],
    [t('Bewertung'), ({ a }) => a.rating], [t('Notizen'), ({ a }) => a.notes],
  ];
  const quote = new RegExp(`[${sep}"\n]`);
  const cell = (v) => { const s = v === null || v === undefined ? '' : String(v); return quote.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csv = `\ufeff${[cols.map((c) => cell(c[0])).join(sep), ...rows.map((x) => cols.map((c) => cell(c[1](x))).join(sep))].join('\r\n')}\r\n`;
  saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `tourenbuch-${ymd(new Date())}.csv`);
}

/* ---------------- duplicates (a page of Mehr) ---------------- */
const DUP_IGNORE_KEY = 'odd_dup_ignore';
const dupIgnored = () => new Set(JSON.parse(localStorage.getItem(DUP_IGNORE_KEY) || '[]'));

/**
 * What may have been logged twice: several days on one date, the same
 * sport twice on one day (typically by hand and from Strava) – when both
 * have recorded times only if those overlap, and the same
 * sport at the same place on consecutive dates with one of them from
 * Strava (its dates are UTC, so a day can be off by one). Pairs marked
 * "Kein Duplikat" are remembered in this browser.
 */
const hhmm = (ms) => new Date(ms).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });

/** When an activity happened: { start, end } in ms (plus fromKnown/toKnown), or null.
    Hand-entered times (time_from/time_to, 'HH:MM' on the day's date) win; the
    tracks fill in what is missing. A missing end is start + duration if there
    is one, else unknown (shown as "ab 09:00"). */
function actSpan(a) {
  const tr = trackSpan(a);
  const date = a.date || App.days.find((d) => d.id === a.day_id)?.date;
  const at = (hm) => (hm && /^\d{4}-\d{2}-\d{2}$/.test(date || '') ? new Date(`${date}T${hm}:00`).getTime() : NaN);
  const f = at(a.time_from);
  const to = at(a.time_to);
  if (Number.isNaN(f) && Number.isNaN(to)) return tr;
  const dur = (a.duration_s || 0) * 1000;
  const fromKnown = !Number.isNaN(f) || !!tr || !!dur;
  const toKnown = !Number.isNaN(to) || !!tr || !!dur;
  const start = !Number.isNaN(f) ? f : tr ? tr.start : to - (dur || 60000);
  let end = !Number.isNaN(to) ? to : tr ? tr.end : start + (dur || 60000);
  if (end <= start) end = start + 60000;
  return { start, end, fromKnown, toKnown };
}

/** "09:00–11:30", "ab 09:00" or "bis 17:00" for an actSpan(). */
function spanText(s) {
  if (s.fromKnown === false) return t('bis {time}', { time: hhmm(s.end) });
  if (s.toKnown === false) return t('ab {time}', { time: hhmm(s.start) });
  return `${hhmm(s.start)}–${hhmm(s.end)}`;
}

/** From the tracks alone: { start, end } in ms, or null without a timed track.
    Start is the recording's start (rec_start: a FIT session often starts minutes before the first fix). */
function trackSpan(a) {
  let start = Infinity;
  let end = -Infinity;
  for (const tr of a.tracks || []) {
    const fix = tr.start_time ? Date.parse(tr.start_time) : NaN;
    const rec = tr.rec_start ? Date.parse(tr.rec_start) : NaN;
    const s = Math.min(Number.isNaN(fix) ? Infinity : fix, Number.isNaN(rec) ? Infinity : rec);
    if (s === Infinity) continue;
    const dur = tr.duration_s || tr.elapsed_s || (a.tracks.length === 1 ? a.duration_s : 0) || 0;
    const e = tr.end_time ? Date.parse(tr.end_time) : NaN;
    start = Math.min(start, s);
    end = Math.max(end, s + dur * 1000, Number.isNaN(e) ? -Infinity : e);
  }
  if (start === Infinity) return null;
  return { start, end: Math.max(end, start + 60000) }; // at least a minute, so a track without duration still overlaps itself
}

function findDuplicates() {
  const ign = dupIgnored();
  const out = [];
  const dated = App.days.filter((d) => d.date_precision === 'day');
  const byDate = new Map();
  for (const d of dated) byDate.set(d.date, [...(byDate.get(d.date) || []), d]);
  for (const [date, list] of byDate) {
    if (list.length < 2) continue;
    const key = `d:${list.map((d) => d.id).sort((a, b) => a - b).join(',')}`;
    if (!ign.has(key)) out.push({ kind: 'days', key, date, days: [...list].sort((a, b) => a.id - b.id) });
  }
  for (const d of App.days) {
    const bySport = new Map();
    for (const a of d.activities) bySport.set(a.sport, [...(bySport.get(a.sport) || []), a]);
    for (const acts of bySport.values()) {
      for (let i = 0; i < acts.length; i++) {
        for (let j = i + 1; j < acts.length; j++) {
          // two rides on one day are normal: with both times known only overlapping ones count
          // (apart only when certain: the earlier one's end and the later one's start are known)
          const x = actSpan(acts[i]);
          const y = actSpan(acts[j]);
          if (x && y) {
            const [p, q] = x.start <= y.start ? [x, y] : [y, x];
            if (p.toKnown !== false && q.fromKnown !== false && p.end <= q.start) continue;
          }
          const key = `a:${acts[i].id},${acts[j].id}`;
          if (!ign.has(key)) out.push({ kind: 'acts', key, date: d.date, day: d, acts: [acts[i], acts[j]] });
        }
      }
    }
  }
  const strava = (d) => d.activities.some((a) => (a.external_id || '').startsWith('strava:'));
  const place = (d) => (d.location || '').trim().toLowerCase();
  for (const d of dated) {
    const next = byDate.get(ymd(new Date(parseYMD(d.date).getTime() + 86400000))) || [];
    for (const e of next) {
      if (!(strava(d) || strava(e)) || !place(d) || place(d) !== place(e)) continue;
      if (!d.activities.some((a) => e.activities.some((b) => b.sport === a.sport))) continue;
      const key = `n:${d.id},${e.id}`;
      if (!ign.has(key)) out.push({ kind: 'near', key, date: d.date, days: [d, e] });
    }
  }
  return out.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
}

/** Where an activity came from, by its external_id. */
function actSource(a) {
  const id = a.external_id || '';
  if (id.startsWith('strava:')) return 'Strava';
  if (id.startsWith('garmin:')) return 'Garmin Connect';
  if (id.startsWith('fit:') || id.startsWith('file:')) return t('Datei-Import');
  return t('selbst eingetragen');
}
const daySource = (d) => ({ manual: t('selbst eingetragen'), xlsx: t('Excel-Import'), track: t('Track'), strava: 'Strava', garmin: 'Garmin', suunto: 'Suunto' }[d.source] || d.source || '');
const DUP_COLORS = ['var(--cat-blue)', 'var(--cat-yellow)', 'var(--cat-magenta)', 'var(--cat-aqua)'];

/**
 * A duplicate group side by side: one map with every side's tracks (the
 * first solid, the others dashed on top, so one recording twice looks like
 * one line) and a table of all values, rows that differ highlighted.
 * actions: [{ label, run }] – the card's own buttons.
 */
/**
 * Import → "Orte und Gipfel ergänzen" → Details: the day's tracks on a map
 * with each proposed place and summit as a marker, and a table per activity
 * (values, the proposal, where it comes from and how far it lies from the
 * track). The tick boxes are the list's own (`boxes`), mirrored.
 */
function openProposalDetails(p, day, boxes) {
  const acts = day.activities.filter((a) => p.locations?.[a.id] || p.summits[a.id]);
  const dist = (m) => (m == null ? '' : m < 1000 ? t('{m} m vom Track', { m: fmtInt(m) }) : t('{km} km vom Track', { km: fmt1(m / 1000) }));
  const fromText = { own: t('dein Ort an einem anderen Tag in der Nähe'), resort: t('Skigebiet aus OpenStreetMap'), peak: t('Gipfel aus OpenStreetMap') };
  const why = (g) => (g ? [fromText[g.from], g.ele ? `${fmtInt(g.ele)} m` : '', dist(g.dist_m)].filter(Boolean).join(' · ') : '');
  const maxEle = (a) => { const v = a.tracks.map((tr) => tr.max_ele).filter((x) => x != null); return v.length ? Math.max(...v) : null; };
  const boxOf = (kind, id) => boxes.find((b) => b.dataset.kind === kind && b.dataset.act === String(id));
  const tick = (kind, a, label, name, g) => (name ? `<tr class="pp-prop"><th scope="row"><label class="check"><input type="checkbox" data-mirror="${kind}:${a.id}" ${boxOf(kind, a.id)?.checked ? 'checked' : ''}>${esc(label)}</label></th>
      <td><b>${esc(name)}</b>${g ? `<div class="muted small">${esc(why(g))}</div>` : ''}</td></tr>` : '');
  const val = (label, v) => (v ? `<tr><th scope="row">${esc(label)}</th><td>${esc(v)}</td></tr>` : '');
  const sections = acts.map((a) => {
    const span = actSpan(a);
    const det = sportDef(a.sport).fields.filter((f) => !f.types || f.types.includes(a.type)).map((f) => val(L10N(f.label), detailText(a, f))).join('');
    return `<section class="pp-sec" style="--c:${actColor(a)}"><h3>${icon(typeDef(a.sport, a.type).icon || sportDef(a.sport).icon)}${esc(actLabel(a))}</h3>
      <div class="dup-table-wrap"><table class="data dup-table pp-detail"><tbody>
        ${tick('loc', a, t('Ort'), p.locations?.[a.id], p.at?.[`loc:${a.id}`])}
        ${tick('summit', a, t('Gipfel'), p.summits[a.id], p.at?.[`summit:${a.id}`])}
        ${val(t('Ort (jetzt)'), a.location)}
        ${val(t('Zeit'), span ? spanText(span) : '')}
        ${val(t('Dauer'), a.duration_s ? fmtDuration(a.duration_s) : '')}
        ${val(t('Distanz'), a.distance_m ? `${fmtKm(a.distance_m)} km` : '')}
        ${val(t('Höhenmeter'), a.vertical_m ? `${fmtInt(a.vertical_m)} ${t('hm')}` : '')}
        ${val(t('Höchster Punkt'), maxEle(a) != null ? `${fmtInt(maxEle(a))} m` : '')}
        ${det}
        ${val(t('Quelle'), actSource(a))}
        ${val(t('Tracks'), a.tracks.map((tr) => tr.filename || tr.format).join(', '))}
      </tbody></table></div></section>`;
  }).join('');
  const title = dayName(project(day, 'all'));
  const ov = document.createElement('div');
  ov.className = 'overlay center';
  ov.innerHTML = `<div class="dialog dup-compare" role="dialog" aria-modal="true" aria-label="${esc(t('Vorschläge prüfen'))}">
    <div class="dup-compare-head"><div><h2>${esc(t('Vorschläge prüfen'))}</h2><div class="muted small">${esc(`${title} · ${fmtDayDate(day, { long: false })}`)}</div></div>
      <button class="btn sm ghost" data-close aria-label="${t('Schließen')}">${icon('x')}</button></div>
    <div class="dup-map"></div>
    <p class="muted small" style="margin:6px 0 0">${t('Linie = Track, großer Punkt = Vorschlag, kleiner Punkt = höchster Punkt des Tracks. Tipp auf einen Punkt für den Namen.')}</p>
    ${sections}
    <div class="actions"><a class="btn ghost" href="#/day/${day.id}">${t('Tag öffnen')}</a><div class="spacer"></div><button class="btn primary" data-close>${t('Fertig')}</button></div>
  </div>`;
  document.body.appendChild(ov);
  let map = null;
  const close = () => { if (map) map.remove(); ov.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  ov.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  ov.querySelector('a[href^="#/day/"]').addEventListener('click', close);
  // ticking here ticks the list
  ov.querySelectorAll('[data-mirror]').forEach((c) => c.addEventListener('change', () => {
    const [kind, id] = c.dataset.mirror.split(':');
    const b = boxOf(kind, id);
    if (b) b.checked = c.checked;
  }));
  // one marker per spot: a place that is the suggested summit too ("Ort & Gipfel") is one marker, not two on top of each other
  const spots = new Map();
  for (const [key, g] of Object.entries(p.at || {})) {
    const [kind, id] = key.split(':');
    const a = day.activities.find((x) => String(x.id) === id);
    if (g.lat == null || !a) continue;
    const k = `${g.lat.toFixed(5)},${g.lon.toFixed(5)}`;
    const m = spots.get(k) || { lat: g.lat, lon: g.lon, ele: g.ele, a, kinds: new Set(), names: new Set(), peak: false };
    m.kinds.add(kind);
    m.names.add(kind === 'loc' ? p.locations?.[id] : p.summits[id]);
    m.peak = m.peak || kind === 'summit' || g.from === 'peak';
    m.ele = m.ele ?? g.ele;
    spots.set(k, m);
  }
  const marks = [...spots.values()];
  const markLabel = (m) => (m.kinds.size > 1 ? t('Ort & Gipfel') : m.kinds.has('loc') ? t('Ort') : t('Gipfel'));
  Promise.all(acts.flatMap((a) => a.tracks.map((tr) => Api.get(`/api/tracks/${tr.id}`).then((f) => ({ ...f, act: a })))))
    .then((trs) => {
      if (!document.body.contains(ov)) return;
      const bounds = [...trs.flatMap((tr) => tr.points.map((q) => [q[0], q[1]])), ...marks.map((m) => [m.lat, m.lon])];
      if (!bounds.length) { ov.querySelector('.dup-map').remove(); return; }
      map = makeMap(ov.querySelector('.dup-map'), { scrollWheelZoom: true });
      map.fitBounds(bounds, { padding: [24, 24], maxZoom: 15 }); // a view before any polyline
      for (const tr of trs) casedLine(tr.points.map((q) => [q[0], q[1]]), resolveColor(actColor(tr.act)), 4).addTo(map);
      // where each track topped out (as in the day view): does the suggested summit fit it?
      for (const tr of trs) {
        if (tr.summit_lat == null || tr.summit_lon == null) continue;
        L.marker([tr.summit_lat, tr.summit_lon], { icon: L.divIcon({ className: 'pp-mark-icon', iconSize: [18, 18], html: `<div class="pp-top" style="--c:${resolveColor(actColor(tr.act))}"></div>` }), zIndexOffset: -100 }).addTo(map)
          .bindTooltip(`${t('Höchster Punkt des Tracks')}${tr.max_ele != null ? ` · ${fmtInt(tr.max_ele)} m` : ''}`, { direction: 'top', offset: [0, -10] });
      }
      for (const m of marks) {
        const html = `<div class="pp-mark" style="--c:${resolveColor(actColor(m.a))}">${icon(m.peak ? 'peak' : 'pin').replace('<svg', '<svg width="15" height="15"')}</div>`;
        L.marker([m.lat, m.lon], { icon: L.divIcon({ className: 'pp-mark-icon', iconSize: [28, 28], html }) }).addTo(map)
          .bindTooltip(`${esc(markLabel(m))}: ${esc([...m.names].filter(Boolean).join(' / '))}${m.ele ? ` · ${fmtInt(m.ele)} m` : ''}`, { direction: 'top', offset: [0, -14] });
      }
      sizeSoon(map);
    })
    .catch((e) => toast(e.message, true));
}

function openDupCompare(g, actions) {
  const items = g.kind === 'acts' ? g.acts : g.days;
  const tracksOf = (it) => (g.kind === 'acts' ? it.tracks : it.activities.flatMap((a) => a.tracks.map((tr) => ({ ...tr, act: a }))));
  const sum = (trs, k) => { const v = trs.map((tr) => tr[k]).filter((x) => x != null); return v.length ? v.reduce((s, x) => s + x, 0) : null; };
  const max = (trs, k) => { const v = trs.map((tr) => tr[k]).filter((x) => x != null); return v.length ? Math.max(...v) : null; };
  const created = (it) => (it.created_at ? new Date(`${it.created_at.replace(' ', 'T')}Z`).toLocaleString(LOCALE, { dateStyle: 'medium', timeStyle: 'short' }) : '');
  const unit = (v, u) => (v == null || v === '' ? '' : `${v} ${u}`);
  let rows;
  if (g.kind === 'acts') {
    const sp = sportDef(g.acts[0].sport);
    const fields = (sp.fields || []).filter((f) => items.some((a) => (!f.types || f.types.includes(a.type)) && detailText(a, f)));
    rows = [
      [t('Art'), (a) => actLabel(a)],
      [t('Zeit'), (a) => { const s = actSpan(a); return s ? spanText(s) : ''; }],
      [t('Dauer'), (a) => (a.duration_s ? fmtDuration(a.duration_s) : '')],
      [t('Bewegungszeit'), (a) => { const v = sum(a.tracks, 'moving_s'); return v ? fmtDuration(v) : ''; }],
      [t('Distanz'), (a) => (a.distance_m ? `${fmtKm(a.distance_m)} km` : '')],
      [t('Höhenmeter'), (a) => (a.vertical_m ? unit(fmtInt(a.vertical_m), t('hm')) : '')],
      [t('Höchster Punkt'), (a) => { const v = max(a.tracks, 'max_ele'); return v == null ? '' : `${fmtInt(v)} m`; }],
      [t('Ø Puls'), (a) => { const v = a.tracks.find((tr) => tr.avg_hr)?.avg_hr; return v ? `${fmtInt(v)} bpm` : ''; }],
      [t('Max. Puls'), (a) => { const v = max(a.tracks, 'max_hr'); return v ? `${fmtInt(v)} bpm` : ''; }],
      [t('Kalorien'), (a) => { const v = sum(a.tracks, 'calories'); return v ? `${fmtInt(v)} kcal` : ''; }],
      [t('Ort'), (a) => a.location || ''],
      [t('Wetter'), (a) => a.weather || ''],
      [t('Crew'), (a) => a.squad || ''],
      [t('Bewertung'), (a) => (a.rating ? '★'.repeat(a.rating) : '')],
      [t('Bedingungen'), (a) => a.conditions || ''],
      ...fields.map((f) => [L10N(f.label), (a) => detailText(a, f)]),
      [t('Notizen'), (a) => a.notes || ''],
      [t('Quelle'), (a) => actSource(a)],
      [t('Tracks'), (a) => a.tracks.map((tr) => tr.filename || tr.format).join(', ')],
      [t('Eingetragen am'), created],
    ];
  } else {
    rows = [
      [t('Datum'), (d) => fmtDayDate(d, { long: false })],
      [t('Ort'), (d) => d.location || ''],
      [t('Aktivitäten'), (d) => d.activities.map((a) => [actLabel(a), (() => { const s = actSpan(a); return s ? spanText(s) : ''; })(), a.duration_s ? fmtDuration(a.duration_s) : '', a.distance_m ? `${fmtKm(a.distance_m)} km` : ''].filter(Boolean).join(' · ')).join('\n')],
      [t('Wetter'), (d) => d.weather || ''],
      [t('Crew'), (d) => d.squad || ''],
      [t('Bewertung'), (d) => (d.rating ? '★'.repeat(d.rating) : '')],
      [t('Tage'), (d) => (d.day_count > 1 ? String(d.day_count) : '')],
      [t('Tracks'), (d) => { const n = tracksOf(d).length; return n ? String(n) : ''; }],
      [t('Quelle'), (d) => daySource(d)],
      [t('Notizen'), (d) => d.notes || ''],
      [t('Eingetragen am'), created],
    ];
  }
  const letter = (k) => String.fromCharCode(65 + k);
  const table = rows.map(([label, get]) => {
    const vals = items.map((it) => String(get(it) ?? ''));
    if (vals.every((v) => !v)) return '';
    const differs = new Set(vals).size > 1;
    return `<tr class="${differs ? 'diff' : 'same'}"><th scope="row">${esc(label)}</th>${vals.map((v) => `<td>${v ? esc(v) : '<span class="muted">–</span>'}</td>`).join('')}</tr>`;
  }).join('');
  const heads = items.map((it, k) => `<th scope="col"><span class="dup-swatch" style="background:${DUP_COLORS[k % DUP_COLORS.length]}"></span>${letter(k)} · ${esc(g.kind === 'acts' ? actSource(it) : daySource(it))}</th>`).join('');
  const anyTracks = items.some((it) => tracksOf(it).length);
  const title = g.kind === 'acts' ? t('{sport} zweimal an einem Tag', { sport: sportLabel(g.acts[0].sport) }) : t('Tage vergleichen');
  const ov = document.createElement('div');
  ov.className = 'overlay center';
  ov.innerHTML = `<div class="dialog dup-compare" role="dialog" aria-modal="true" aria-label="${esc(title)}">
    <div class="dup-compare-head"><div><h2>${esc(title)}</h2><div class="muted small">${esc(g.kind === 'acts' ? `${g.day.location || t('Ohne Ort')} · ${fmtDayDate(g.day, { long: false })}` : '')}</div></div>
      <button class="btn sm ghost" data-close aria-label="${t('Schließen')}">${icon('x')}</button></div>
    ${anyTracks ? `<div class="dup-map"></div><p class="muted small" style="margin:6px 0 0">${t('A durchgezogen, die anderen gestrichelt darüber – liegen die Linien aufeinander, ist es dieselbe Aufzeichnung.')}</p>` : ''}
    <div class="dup-table-wrap"><table class="data dup-table"><thead><tr><th></th>${heads}</tr></thead><tbody>${table}</tbody></table></div>
    <p class="muted small" style="margin:8px 0 0">${t('Hervorgehoben: Werte, die sich unterscheiden.')}</p>
    <div class="actions">${actions.map((a, k) => `<button class="btn ${a.ghost ? 'ghost' : ''}" data-act="${k}">${esc(a.label)}</button>`).join('')}<div class="spacer"></div><button class="btn" data-close>${t('Schließen')}</button></div>
  </div>`;
  document.body.appendChild(ov);
  let map = null;
  const close = () => { if (map) map.remove(); ov.remove(); document.removeEventListener('keydown', onKey); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  ov.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', close));
  ov.querySelectorAll('[data-act]').forEach((b) => b.addEventListener('click', () => { close(); actions[Number(b.dataset.act)].run(); }));
  if (!anyTracks) return;
  Promise.all(items.map((it) => Promise.all(tracksOf(it).map((tr) => Api.get(`/api/tracks/${tr.id}`)))))
    .then((sides) => {
      if (!document.body.contains(ov)) return;
      const bounds = sides.flat().flatMap((tr) => tr.points.map((p) => [p[0], p[1]]));
      if (!bounds.length) return;
      map = makeMap(ov.querySelector('.dup-map'), { scrollWheelZoom: true });
      map.fitBounds(bounds, { padding: [20, 20] }); // a view before any polyline
      sides.forEach((trs, k) => {
        const color = resolveColor(DUP_COLORS[k % DUP_COLORS.length]);
        for (const tr of trs) {
          const pts = tr.points.map((p) => [p[0], p[1]]);
          if (k === 0) casedLine(pts, color, 6).addTo(map);
          else L.polyline(pts, { color, weight: 3, dashArray: '8 8', lineJoin: 'round' }).addTo(map);
          L.circleMarker(pts[0], { radius: 5, color: '#fff', weight: 2, fillColor: color, fillOpacity: 1 }).addTo(map).bindTooltip(`${letter(k)} · ${t('Start')}${tr.start_time ? ` ${hhmm(Date.parse(tr.start_time))}` : ''}`);
        }
      });
      sizeSoon(map);
    })
    .catch((e) => toast(e.message, true));
}

function viewDuplicates(main) {
  const actLine = (a) => {
    const bits = [esc(actLabel(a))];
    const span = actSpan(a);
    if (span) bits.push(`${hhmm(span.start)}–${hhmm(span.end)}`);
    if (a.duration_s) bits.push(fmtDuration(a.duration_s));
    if (a.vertical_m) bits.push(`${fmtInt(a.vertical_m)} ${t('hm')}`);
    if (a.distance_m) bits.push(`${fmtKm(a.distance_m)} km`);
    if (a.tracks.length) bits.push(tn(a.tracks.length, '{n} Track', '{n} Tracks'));
    bits.push(esc(actSource(a)));
    return bits.join(' · ');
  };
  const letter = (k) => String.fromCharCode(65 + k);
  const sideHead = (k, main, sub) => `<div class="dup-head"><span class="dup-swatch" style="background:${DUP_COLORS[k % DUP_COLORS.length]}"></span><b>${letter(k)}</b><span class="dup-head-main">${main}</span>${sub ? `<span class="muted small">${sub}</span>` : ''}</div>`;
  // a small map of the item's tracks (filled in later from the previews), or a note without one
  const mini = (trackIds, k) => (trackIds.length
    ? `<div class="dup-mini" data-tracks="${trackIds.join(',')}" data-side="${k}"></div>`
    : `<div class="dup-mini none">${t('Kein Track')}</div>`);
  const kv = (rows) => {
    const html = rows.filter(([, v]) => v).map(([l, v]) => `<dt>${esc(l)}</dt><dd>${esc(v)}</dd>`).join('');
    return html ? `<dl class="dup-kv">${html}</dl>` : '';
  };
  const actRows = (a) => {
    const span = actSpan(a);
    const hr = a.tracks.find((tr) => tr.avg_hr);
    const maxHr = Math.max(0, ...a.tracks.map((tr) => tr.max_hr || 0));
    return [
      [t('Zeit'), span ? `${hhmm(span.start)}–${hhmm(span.end)}` : ''],
      [t('Dauer'), a.duration_s ? fmtDuration(a.duration_s) : ''],
      [t('Distanz'), a.distance_m ? `${fmtKm(a.distance_m)} km` : ''],
      [t('Höhenmeter'), a.vertical_m ? `${fmtInt(a.vertical_m)} ${t('hm')}` : ''],
      [t('Puls Ø / max'), hr ? `${hr.avg_hr}${maxHr ? ` / ${maxHr}` : ''}` : ''],
      [t('Bedingungen'), a.conditions || ''],
      [t('Datei'), a.tracks.map((tr) => tr.filename).filter(Boolean).join(', ')],
    ];
  };
  const dayBox = (d, k) => `<div class="dup-item" data-compare title="${t('Klicken zum Vergleichen')}">
    ${sideHead(k, esc(d.location || t('Ohne Ort')), esc(fmtDayDate(d, { long: false })))}
    ${mini(d.activities.flatMap((a) => a.tracks.map((tr) => tr.id)), k)}
    <ul class="dup-acts">${d.activities.map((a) => `<li>${actLine(a)}</li>`).join('')}</ul>
    ${d.notes ? `<div class="small muted">${esc(d.notes.slice(0, 160))}</div>` : ''}
    <div class="dup-actions" style="justify-content:flex-start"><button class="btn sm" data-keepday="${k}">${t('Diesen behalten, den anderen einfügen')}</button><a class="btn sm ghost" href="#/day/${d.id}">${t('Öffnen')}</a></div></div>`;
  const actBox = (a, k) => `<div class="dup-item" data-compare title="${t('Klicken zum Vergleichen')}">
    ${sideHead(k, esc(actLabel(a)), esc(actSource(a)))}
    ${mini(a.tracks.map((tr) => tr.id), k)}
    ${kv(actRows(a))}
    <button class="btn sm" data-keep="${k}">${t('Diese behalten, die andere einfügen')}</button></div>`;
  // track previews for the small maps: one request for all, loaded once per visit
  let previews = null;
  let minis = [];
  const dropMinis = () => { for (const m of minis) m.destroy(); minis = []; };
  App.cleanup.push(dropMinis);
  const observer = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { observer.unobserve(e.target); mountMini(e.target); }
  }, { rootMargin: '200px' }) : null;
  App.cleanup.push(() => observer?.disconnect());
  function mountMini(el) {
    if (!previews || el.dataset.mounted || !document.body.contains(el)) return;
    const lines = el.dataset.tracks.split(',').map((id) => previews.get(Number(id))).filter((p) => p && p.length > 1);
    if (!lines.length) { el.classList.add('none'); el.textContent = t('Keine Vorschau'); return; }
    el.dataset.mounted = '1';
    minis.push(mountMiniTrackMap(el, lines, resolveColor(DUP_COLORS[Number(el.dataset.side) % DUP_COLORS.length])));
  }
  const mountMinis = () => main.querySelectorAll('.dup-mini[data-tracks]').forEach((el) => (observer ? observer.observe(el) : mountMini(el)));
  if (findDuplicates().some((g) => (g.kind === 'acts' ? g.acts : g.days.flatMap((d) => d.activities)).some((a) => a.tracks.length))) {
    Api.get('/api/tracks/previews').then((p) => {
      previews = new Map(p.map((x) => [x.id, x.preview]));
      if (App.view === 'duplicates') mountMinis();
    }).catch((e) => toast(e.message, true));
  }
  const draw = () => {
    dropMinis();
    const list = findDuplicates();
    const ignoredCount = dupIgnored().size;
    main.innerHTML = `
      <div class="page-head"><a class="btn sm ghost back" href="#/settings">${icon('back')}${t('Mehr')}</a><h1>${t('Duplikate')}</h1></div>
      <p class="muted small" style="margin:-6px 0 16px">${t('Mehrere Tage an einem Datum, dieselbe Sportart zweimal an einem Tag (z. B. selbst eingetragen und von Strava; mit aufgezeichneten Zeiten nur, wenn sie sich überschneiden) und dieselbe Sportart am selben Ort an aufeinanderfolgenden Tagen, wenn einer davon von Strava kommt.')}</p>
      ${list.length ? list.map((g, i) => `<section class="card dup" data-i="${i}">
        <div class="card-head"><div><h2>${g.kind === 'days' ? tn(g.days.length, '{n} Tag am selben Datum', '{n} Tage am selben Datum') : g.kind === 'acts' ? t('{sport} zweimal an einem Tag', { sport: esc(sportLabel(g.acts[0].sport)) }) : t('Vielleicht derselbe Tag (Strava-Datum um einen Tag verschoben?)')}</h2>
          <div class="card-sub">${g.kind === 'acts' ? `${esc(g.day.location || t('Ohne Ort'))} · ${esc(fmtDayDate(g.day, { long: false }))}` : ''}</div></div></div>
        ${g.kind === 'acts'
          ? `<div class="dup-grid">${g.acts.map(actBox).join('')}</div>`
          : `<div class="dup-grid">${g.days.map(dayBox).join('')}</div>`}
        <div class="dup-actions"><button class="btn sm" data-compare-btn>${icon('list')}${t('Vergleichen')}</button><button class="btn sm ghost" data-ignore>${t('Kein Duplikat')}</button></div>
      </section>`).join('')
      : `<div class="card empty-state"><h2>${t('Keine Duplikate gefunden')}</h2><p>${t('Alles nur einmal eingetragen.')}</p></div>`}
      ${ignoredCount ? `<p class="muted small">${tn(ignoredCount, '{n} Paar als „Kein Duplikat“ markiert', '{n} Paare als „Kein Duplikat“ markiert')} · <button class="linkbtn" id="dup-reset">${t('wieder anzeigen')}</button></p>` : ''}`;
    main.querySelectorAll('.dup').forEach((card) => {
      const g = list[Number(card.dataset.i)];
      const compare = () => {
        const letter = (k) => String.fromCharCode(65 + k);
        const actions = g.kind === 'acts'
          ? g.acts.map((_, k) => ({ label: t('{a} behalten, {b} einfügen', { a: letter(k), b: letter(1 - k) }), run: () => card.querySelector(`[data-keep="${k}"]`).click() }))
          : g.days.map((_, k) => ({ label: t('{a} behalten, die anderen einfügen', { a: letter(k) }), run: () => card.querySelector(`[data-keepday="${k}"]`).click() }));
        actions.push({ label: t('Kein Duplikat'), ghost: true, run: () => card.querySelector('[data-ignore]').click() });
        openDupCompare(g, actions);
      };
      card.querySelector('[data-compare-btn]').addEventListener('click', compare);
      card.querySelectorAll('[data-compare]').forEach((el) => el.addEventListener('click', (e) => { if (!e.target.closest('button, a')) compare(); }));
      card.querySelector('[data-ignore]').addEventListener('click', () => {
        localStorage.setItem(DUP_IGNORE_KEY, JSON.stringify([...dupIgnored(), g.key]));
        draw();
      });
      card.querySelectorAll('[data-keep]').forEach((b) => b.addEventListener('click', async () => {
        const keep = g.acts[Number(b.dataset.keep)]; const drop = g.acts[1 - Number(b.dataset.keep)];
        try {
          await Api.post(`/api/days/${g.day.id}/merge-activities`, { keep: keep.id, drop: drop.id });
          await loadDays(); toast(t('Zusammengeführt')); draw();
        } catch (e) { toast(e.message, true); }
      }));
      card.querySelectorAll('[data-keepday]').forEach((b) => b.addEventListener('click', async () => {
        const keep = g.days[Number(b.dataset.keepday)];
        if (!(await confirmDialog(t('Zu einem Tag zusammenführen?'), t('Alle Aktivitäten und Tracks kommen in den Tag vom {date}, leere Felder werden aus dem anderen ergänzt, Notizen zusammengefügt. Der andere Tag wird gelöscht.', { date: fmtDayDate(keep, { long: false }) }), t('Zusammenführen')))) return;
        try {
          for (const other of g.days.filter((d) => d !== keep)) await Api.post(`/api/days/${keep.id}/merge`, { from: other.id });
          await loadDays(); toast(t('Zusammengeführt')); draw();
        } catch (e) { toast(e.message, true); }
      }));
    });
    main.querySelector('#dup-reset')?.addEventListener('click', () => { localStorage.removeItem(DUP_IGNORE_KEY); draw(); });
    mountMinis();
  };
  draw();
}

/* ---------------- settings ---------------- */
function viewSettings(main) {
  const isAdmin = App.user.role === 'admin';
  // Grouped by what you come here for: getting data in, the logbook's tools,
  // settings, then export and credits.
  main.innerHTML = `
    ${settingsHead('settings')}
    <div class="settings grid">
      <h2 class="settings-group ro-hide">${t('Daten holen')}</h2>
      <section class="card">
        <div class="card-head"><div><h2>${t('Import')}</h2><div class="card-sub">${t('GPS-Tracks von Uhr oder Vario, Strava-, Garmin- und Suunto-Export und die Excel-Tabelle')}</div></div><div class="spacer"></div><a class="btn primary" href="#/import">${icon('upload')}${t('Importieren')}</a></div>
      </section>
      <!-- always starts folded (the user's choice); its head shows the state -->
      <details class="card fold" id="garmin-card">
        <summary class="card-head"><div><h2>Garmin Connect</h2><div class="card-sub" id="garmin-sub">${t('Neue Aktivitäten automatisch aus Garmin Connect holen')}</div></div><div class="spacer"></div><span class="fold-chev" aria-hidden="true"></span></summary>
        <div id="garmin"><p class="muted small" style="margin:0">${t('Lädt …')}</p></div>
      </details>
      ${readOnly() ? '' : immichSettingsCardHtml()}
      <section class="card">
        <div class="card-head"><div><h2>${t('Duplikate')}</h2><div class="card-sub">${t('Doppelt Eingetragenes finden und zusammenführen – z. B. selbst eingetragen und von Strava importiert')}</div></div><div class="spacer"></div><a class="btn" href="#/duplicates">${icon('list')}${t('Duplikate suchen')}</a></div>
      </section>
      <h2 class="settings-group">${t('Logbuch')}</h2>
      <section class="card">
        <div class="card-head"><div><h2>${t('Ausrüstung')}</h2><div class="card-sub">${(() => {
          const act = (App.gear || []).filter((g) => !g.retired);
          const due = act.filter(gearServiceDue).length;
          return act.length ? `${tn(act.length, '{n} in Gebrauch', '{n} in Gebrauch')}${due ? ` · <b class="warn-text">${tn(due, '{n} Service fällig', '{n} Services fällig')}</b>` : ''}` : t('Ski, Schuhe, Bikes, Schirme: wie viel sie mitgemacht haben und wann der Service fällig ist');
        })()}</div></div><div class="spacer"></div><a class="btn" href="#/gear">${icon('pack')}${t('Ausrüstung öffnen')}</a></div>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>${t('Kosten')}</h2><div class="card-sub">${t('Saisonkarten, Tagestickets und Ausrüstung – pro Jahr oder Saison, mit Preis pro Tag')}</div></div><div class="spacer"></div><a class="btn" href="#/costs">${icon('chart')}${t('Kosten öffnen')}</a></div>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>${t('Tourenbuch')}</h2><div class="card-sub">${t('Alle Skitouren mit Gipfel, Exposition, Lawinenlage und Alarmzeichen')}</div></div><div class="spacer"></div><a class="btn" href="#/tourbook">${icon('peak')}${t('Tourenbuch öffnen')}</a></div>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>${t('Meine Crew')}</h2><div class="card-sub">${t('Familie & Freunde – im Formular mit einem Klick als Crew eintragen, in der Excel-Vorlage als Auswahlliste')}</div></div></div>
        <div class="crewlist" id="crew-list"></div>
        <form id="crew-form" class="crew-add"><input name="name" maxlength="60" placeholder="${t('Name, z. B. Anna')}" required><button class="btn" type="submit">${icon('plus')}${t('Hinzufügen')}</button></form>
        <div class="suggest" id="crew-from-days" style="margin-top:10px"></div>
      </section>
      <section class="card" id="family-card">
        <div class="card-head"><div><h2>${t('Familie & eigene Konten')}</h2><div class="card-sub">${t('Verknüpf jemanden aus deiner Crew mit einem eigenen Konto: dort erscheinen dann alle Aktivitäten, bei denen du die Person als Crew eingetragen hast – auch die früheren. Tage, die ihr beide eingetragen habt, werden miteinander verlinkt.')}</div></div></div>
        <div id="family"></div>
        <div class="fam-btns" style="margin-top:12px"><a class="btn" href="#/family">${icon('users')}${t('Familien-Dashboard')}</a><a class="btn" href="#/milestones">${icon('medal')}${t('Meilensteine')}</a></div>
      </section>
      <h2 class="settings-group">${t('Einstellungen')}</h2>
      <section class="card">
        <div class="card-head"><div><h2>${t('Ansicht')}</h2><div class="card-sub">${t('Gilt für dein Konto, auf allen Geräten')}</div></div></div>
        <label class="check"><input type="checkbox" id="ski-tab" ${App.user.skiTab ? 'checked' : ''}>${t('Tab „Skisaison“ zeigen')}</label>
        <p class="muted small" style="margin:6px 0 0">${t('Die Saisonübersicht nur fürs Skifahren.')}</p>
        <label class="check" style="margin-top:12px"><input type="checkbox" id="south" ${App.user.south ? 'checked' : ''}>${t('Südhalbkugel')}</label>
        <p class="muted small" style="margin:6px 0 0">${t('Eine Skisaison ist dann ein Kalenderjahr (z. B. „Saison 2026“, Winter Mai–November) statt August bis Juli („2025/26“).')}</p>
        <label class="check" style="margin-top:12px"><input type="checkbox" id="family-pref" ${App.user.family ? 'checked' : ''}>${t('Familie')}</label>
        <p class="muted small" style="margin:6px 0 0">${t('Verknüpfen mit Konten der Familie, Familien-Dashboard, Meilensteine und „Auch dabei“. Ausgeschaltet bleiben geteilte Aktivitäten trotzdem in deinem Logbuch.')}</p>
        <label class="check" style="margin-top:12px"><input type="checkbox" id="shared-pref" ${App.user.showShared ? 'checked' : ''}>${t('Geteilte Aktivitäten zeigen')}</label>
        <p class="muted small" style="margin:6px 0 0">${t('Aktivitäten, die dir jemand aus der Familie geteilt hat. Ausgeblendet bleiben sie gespeichert und kommen wieder, sobald du sie einschaltest.')}</p>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>Sprache / Language</h2><div class="card-sub">${t('Gilt für diesen Browser')}</div></div></div>
        <div class="seg" id="lang-seg" role="group" aria-label="Sprache / Language">
          <button type="button" data-lang="de" lang="de" class="${LANG === 'de' ? 'active' : ''}" aria-pressed="${LANG === 'de'}">Deutsch</button>
          <button type="button" data-lang="en" lang="en" class="${LANG === 'en' ? 'active' : ''}" aria-pressed="${LANG === 'en'}">English</button>
        </div>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>${t('Konto')}</h2><div class="card-sub">${t('Angemeldet als <b>{user}</b>', { user: esc(App.user.username) })}${isAdmin ? ` · ${t('Admin')}` : ''}</div></div></div>
        <form id="pw-form" class="form">
          <label class="field"><span>${t('Aktuelles Passwort')}</span><input type="password" name="cur" autocomplete="current-password" required></label>
          <label class="field"><span>${t('Neues Passwort')}</span><input type="password" name="new" autocomplete="new-password" minlength="8" required></label>
          <div class="full" style="display:flex;gap:10px;align-items:center"><button class="btn" type="submit">${t('Passwort ändern')}</button><span class="error-text" id="pw-error" hidden></span></div>
        </form>
      </section>
      ${installCard()}
      <h2 class="settings-group">${t('Daten & Info')}</h2>
      <section class="card">
        <div class="card-head"><div><h2>${t('Deine Daten')}</h2><div class="card-sub">${tn(App.days.length, '{n} Tag', '{n} Tage')} · ${tn(App.days.reduce((a, d) => a + d.activities.length, 0), '{n} Aktivität', '{n} Aktivitäten')} · ${tn(App.days.reduce((a, d) => a + d.activities.reduce((s, x) => s + x.tracks.length, 0), 0), '{n} Track', '{n} Tracks')}</div></div></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn" id="exp-csv">${icon('download')}${t('Tabelle (CSV für Excel)')}</button>
          <button class="btn" id="exp-json">${icon('download')}${t('Komplett-Export (JSON, mit Tracks)')}</button>
        </div>
      </section>
      ${readOnly() ? '' : apiKeysCardHtml()}
      <section class="card"><div class="card-head"><div><h2>${t('Über')}</h2></div></div>
        <p class="small muted" style="margin:0">${versionText()}. ${t('Karten: OpenTopoMap, basemap.at, Esri, OpenStreetMap, OpenSnowMap – die Kacheln lädt dein Browser direkt bei den Anbietern. Positionen aus Ortsnamen sind ungefähr.')}</p>
        <p class="small muted" style="margin:8px 0 0">${t('Gipfel und Skigebiete für die Vorschläge beim Tippen: © {osm}, verfügbar unter der {odbl}.', {
          osm: '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap-Mitwirkende</a>',
          odbl: '<a href="https://opendatacommons.org/licenses/odbl/1-0/" target="_blank" rel="noopener">Open Database License (ODbL)</a>',
        })}</p>
      </section>
    </div>`;
  wireInstall(main);
  main.querySelector('#ski-tab').addEventListener('change', async (e) => {
    const on = e.target.checked;
    try {
      ({ user: App.user } = await Api.put('/api/auth/prefs', { skiTab: on }));
      document.getElementById('nav').innerHTML = navLinks();
      document.querySelector('[data-nav="settings"]').classList.add('active');
      toast(on ? t('Tab „Skisaison“ ist da') : t('Tab „Skisaison“ ausgeblendet'));
    } catch (ex) { e.target.checked = !on; toast(ex.message, true); }
  });
  main.querySelector('#shared-pref').addEventListener('change', async (e) => {
    const on = e.target.checked;
    try {
      ({ user: App.user } = await Api.put('/api/auth/prefs', { showShared: on }));
      await loadDays();
      toast(on ? t('Geteilte Aktivitäten werden gezeigt') : t('Geteilte Aktivitäten ausgeblendet'));
    } catch (ex) { e.target.checked = !on; toast(ex.message, true); }
  });
  main.querySelector('#family-pref').addEventListener('change', async (e) => {
    const on = e.target.checked;
    try {
      ({ user: App.user } = await Api.put('/api/auth/prefs', { family: on }));
      await loadDays();
      renderView('settings');
      toast(on ? t('Familie eingeschaltet') : t('Familie ausgeschaltet'));
    } catch (ex) { e.target.checked = !on; toast(ex.message, true); }
  });
  main.querySelector('#south').addEventListener('change', async (e) => {
    const on = e.target.checked;
    try {
      ({ user: App.user } = await Api.put('/api/auth/prefs', { south: on }));
      App.periods.season = null; // a season of the other kind would not exist
      localStorage.removeItem(`${PERIOD_KEY}season`);
      toast(on ? t('Skisaisons laufen jetzt von Jänner bis Dezember') : t('Skisaisons laufen jetzt von August bis Juli'));
    } catch (ex) { e.target.checked = !on; toast(ex.message, true); }
  });
  main.querySelectorAll('#lang-seg [data-lang]').forEach((b) => b.addEventListener('click', () => { if (b.dataset.lang !== LANG) setLang(b.dataset.lang); }));
  wireSettingsHead(main);
  main.querySelector('#pw-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target; const err = main.querySelector('#pw-error');
    err.hidden = true;
    try {
      await Api.put('/api/auth/password', { currentPassword: f.cur.value, newPassword: f.new.value });
      f.reset();
      toast(t('Passwort geändert'));
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  });
  main.querySelector('#exp-csv').addEventListener('click', exportCsv);
  const drawCrew = () => {
    const crew = App.crew || [];
    main.querySelector('#crew-list').innerHTML = crew.length
      ? crew.map((c) => `<span class="crewchip${c.family ? ' fam' : ''}"${c.family ? ` title="${esc(t('Familie – mit eigenem Konto verknüpft'))}"` : ''}>${icon(c.family ? 'check' : 'users')}${esc(c.name)}${c.id == null || (c.family && !App.user.familyManage) ? '' : `<button type="button" data-crew-del="${c.id}" aria-label="${esc(t('{name} entfernen', { name: c.name }))}" title="${t('Entfernen')}">${icon('x')}</button>`}</span>`).join('')
      : `<p class="muted small" style="margin:0">${t('Noch niemand gespeichert.')}</p>`;
    const have = new Set(crew.map((c) => c.name.toLowerCase()));
    const fromDays = computeStats(sportDays('all'), catsFor('all')).crew.map((c) => c.name).filter((n) => !have.has(n.toLowerCase()) && !/[,&/+]/.test(n)).slice(0, 12);
    main.querySelector('#crew-from-days').innerHTML = fromDays.length
      ? `<span class="small muted" style="align-self:center">${t('Aus deinen Tagen:')}</span>${fromDays.map((n) => `<button type="button" data-crew-add="${esc(n)}">+ ${esc(n)}</button>`).join('')}`
      : '';
  };
  const addCrew = async (name) => {
    try { App.crew = await Api.post('/api/crew', { name }); drawCrew(); } catch (e) { toast(e.message, true); }
  };
  main.querySelector('#crew-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await addCrew(e.target.name.value);
    e.target.reset();
  });
  main.querySelector('#crew-from-days').addEventListener('click', (e) => {
    const b = e.target.closest('[data-crew-add]');
    if (b) addCrew(b.dataset.crewAdd);
  });
  main.querySelector('#crew-list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-crew-del]');
    if (!b) return;
    const ms = (App.milestones?.people || []).find((p) => p.id === `crew:${b.dataset.crewDel}`)?.items.filter((x) => x.editable).length;
    if (ms && !(await confirmDialog(t('Aus der Crew entfernen?'), tn(ms, 'Sein {n} Meilenstein wird mit gelöscht.', 'Die {n} Meilensteine dieser Person werden mit gelöscht.'), t('Entfernen')))) return;
    try { App.crew = await Api.del(`/api/crew/${b.dataset.crewDel}`); drawCrew(); } catch (ex) { toast(ex.message, true); }
  });
  drawCrew();
  // family: pair crew members with accounts, answer pairings others asked for
  const famEl = main.querySelector('#family');
  if (!App.user.family) main.querySelector('#family-card').remove();
  let linking = null; // crew id whose user-name field is open
  const drawFamily = () => {
    const f = App.family || { crew: [], incoming: [] };
    const inc = f.incoming.map((l) => `<div class="fam-row${l.status === 'pending' ? ' ask' : ''}">
      <div class="fam-text">${l.status === 'pending'
        ? t('<b>{owner}</b> möchte dich als „{name}“ verknüpfen – du siehst dann die Aktivitäten, bei denen {owner} dich eingetragen hat.', { owner: esc(l.owner), name: esc(l.name) })
        : t('Verknüpft mit <b>{owner}</b> (dort als „{name}“)', { owner: esc(l.owner), name: esc(l.name) })}</div>
      <div class="fam-btns">${l.status === 'pending'
        ? `<button class="btn sm" data-fam-answer="${l.id}" data-accept="0">${t('Ablehnen')}</button><button class="btn sm primary" data-fam-answer="${l.id}" data-accept="1">${t('Annehmen')}</button>`
        : App.user.familyManage ? `<button class="btn sm" data-fam-answer="${l.id}" data-accept="0">${t('Verknüpfung lösen')}</button>` : ''}</div></div>`).join('');
    const crew = f.crew.map((c) => {
      const l = c.link;
      const state = !l ? `<span class="muted">${t('kein Konto verknüpft')}</span>`
        : l.status === 'pending' ? `${t('wartet auf <b>{user}</b>', { user: esc(l.username) })}` : `${icon('check')} ${t('verknüpft mit <b>{user}</b>', { user: esc(l.username) })}`;
      const btns = !l ? `<button class="btn sm" data-fam-link="${c.id}">${icon('users')}${t('Mit Konto verknüpfen')}</button>`
        : l.status === 'pending' ? `<button class="btn sm" data-fam-unlink="${c.id}" data-pending>${t('Zurückziehen')}</button>`
        : App.user.familyManage ? `<button class="btn sm" data-fam-unlink="${c.id}">${t('Verknüpfung lösen')}</button>` : '';
      const form = linking === c.id ? `<form class="fam-form" data-fam-form="${c.id}"><input name="username" autocomplete="off" autocapitalize="none" maxlength="60" placeholder="${t('Benutzername des Kontos')}" required>
        <button class="btn sm primary" type="submit">${t('Anfragen')}</button><button class="btn sm ghost" type="button" data-fam-cancel>${t('Abbrechen')}</button></form>` : '';
      return `<div class="fam-row"><div class="fam-text"><b>${esc(c.name)}</b> · ${state}</div><div class="fam-btns">${btns}</div>${form}</div>`;
    }).join('');
    famEl.innerHTML = `${inc}${crew || (inc ? '' : `<p class="muted small" style="margin:0">${t('Trag zuerst jemanden in deine Crew ein.')}</p>`)}
      <p class="muted small" style="margin:10px 0 0">${t('Das andere Konto muss die Verknüpfung einmal annehmen (für ein Kind: einmal mit dessen Konto anmelden). Geteilte Aktivitäten kann nur ändern, wer sie eingetragen hat.')}
      ${t('Geteilte Aktivitäten bleiben für immer – auch wenn das Original gelöscht wird.')} ${App.user.familyManage ? t('Du darfst Verknüpfungen lösen und geteilte Aktivitäten entfernen.') : t('Verknüpfungen lösen und geteilte Aktivitäten entfernen darf nur ein Konto mit Familien-Berechtigung (vergibt ein Admin).')}</p>`;
    famEl.querySelector('[data-fam-form] input')?.focus();
  };
  const famCall = async (p, after) => {
    try { App.family = await p; if (after) await after(); drawFamily(); } catch (ex) { toast(ex.message, true); }
  };
  famEl.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.famLink) { linking = Number(b.dataset.famLink); drawFamily(); return; }
    if (b.hasAttribute('data-fam-cancel')) { linking = null; drawFamily(); return; }
    // ending an accepted pairing: the shared activities stay unless asked (escape = keep)
    const askCopies = () => confirmDialog(t('Geteilte Aktivitäten auch entfernen?'), t('Sonst bleiben sie in beiden Logbüchern, wie sie sind.'), t('Aus beiden entfernen'), t('Behalten'));
    if (b.dataset.famUnlink) {
      if (b.hasAttribute('data-pending')) { famCall(Api.del(`/api/crew/${b.dataset.famUnlink}/link`)); return; }
      if (!(await confirmDialog(t('Verknüpfung lösen?'), t('Neue Aktivitäten werden dann nicht mehr geteilt.'), t('Lösen')))) return;
      const remove = await askCopies();
      famCall(Api.del(`/api/crew/${b.dataset.famUnlink}/link${remove ? '?copies=remove' : ''}`), () => loadDays());
      return;
    }
    if (b.dataset.famAnswer) {
      const accept = b.dataset.accept === '1';
      const leaving = !accept && App.family.incoming.find((l) => l.id === Number(b.dataset.famAnswer))?.status === 'accepted';
      if (leaving && !(await confirmDialog(t('Verknüpfung beenden?'), t('Neue Aktivitäten werden dann nicht mehr geteilt.'), t('Beenden')))) return;
      const removeCopies = leaving ? await askCopies() : false;
      famCall(Api.post(`/api/crew/links/${b.dataset.famAnswer}`, { accept, removeCopies }), async () => {
        await loadDays();
        toast(accept ? t('Verknüpft – die geteilten Aktivitäten sind jetzt in deinem Logbuch') : t('Verknüpfung beendet'));
      });
    }
  });
  famEl.addEventListener('submit', (e) => {
    const f = e.target.closest('[data-fam-form]');
    if (!f) return;
    e.preventDefault();
    const id = Number(f.dataset.famForm);
    famCall(Api.put(`/api/crew/${id}/link`, { username: f.username.value.trim() }), () => { linking = null; toast(t('Anfrage gestellt – das andere Konto muss sie annehmen')); });
  });
  // the crew list changes the family list too
  const reloadFamily = () => Api.get('/api/crew/family').then((f) => { App.family = f; drawFamily(); }).catch(() => {}).then(() => (App.user.family ? loadMilestones() : null));
  main.querySelector('#crew-list').addEventListener('click', () => setTimeout(reloadFamily, 400));
  main.querySelector('#crew-form').addEventListener('submit', () => setTimeout(reloadFamily, 400));
  reloadFamily();
  drawFamily();
  main.querySelector('#exp-json').addEventListener('click', async () => {
    try {
      const res = await Api.req('GET', '/api/import/export', undefined, { raw: true });
      saveBlob(await res.blob(), `outdoor-days-diary-${ymd(new Date())}.json`);
    } catch (e) { toast(e.message, true); }
  });
  mountGarmin(main.querySelector('#garmin'), (html) => { const el = main.querySelector('#garmin-sub'); if (el) el.innerHTML = html; });
  if (!readOnly()) wireImmichCard(main);
  if (!readOnly()) wireApiKeysCard(main);
}

/* ---------------- admin (a tab of Mehr, admins only) ---------------- */

/** The head of Mehr and Admin: their tabs (only admins have two) and a big logout. */
function settingsHead(active) {
  const isAdmin = App.user.role === 'admin';
  return `<div class="page-head"><h1>${active === 'admin' ? t('Admin') : t('Mehr')}</h1>
    ${isAdmin ? `<div class="seg" role="tablist" aria-label="${t('Bereich')}">
      <button type="button" role="tab" data-go="#/settings" class="${active === 'settings' ? 'active' : ''}" aria-selected="${active === 'settings'}">${icon('settings')}${t('Einstellungen')}</button>
      <button type="button" role="tab" data-go="#/admin" class="${active === 'admin' ? 'active' : ''}" aria-selected="${active === 'admin'}">${icon('users')}${t('Admin')}</button>
    </div>` : ''}
    <div class="spacer"></div>
    <button class="btn danger" id="logout">${icon('logout')}${t('Abmelden')}</button></div>`;
}

function wireSettingsHead(main) {
  main.querySelectorAll('.page-head [data-go]').forEach((b) => b.addEventListener('click', () => { location.hash = b.dataset.go; }));
  main.querySelector('#logout').addEventListener('click', async () => {
    try { await Api.post('/api/auth/logout'); } catch { /* token may be gone already */ }
    Api.setToken(null);
    App.user = null;
    location.hash = '';
    showLogin();
  });
}

/** Accounts and backups: only for admins (others land on Mehr). */
function viewAdmin(main) {
  if (App.user.role !== 'admin') { location.hash = '#/settings'; return; }
  main.innerHTML = `
    ${settingsHead('admin')}
    <div class="settings grid">
      <section class="card">
        <div class="card-head"><div><h2>${t('Benutzer')}</h2><div class="card-sub">${t('Jedes Konto führt sein eigenes Tagebuch')}</div></div></div>
        <div id="users"></div>
        <form id="user-form" class="form" style="margin-top:14px">
          <label class="field"><span>${t('Benutzername')}</span><input name="username" required></label>
          <label class="field"><span>${t('Passwort')}</span><input name="password" type="password" minlength="8" autocomplete="new-password" required></label>
          <label class="field"><span>${t('Rolle')}</span><select name="role"><option value="user">${t('Benutzer')}</option><option value="kid">${t('Kind (nur ansehen)')}</option><option value="admin">${t('Admin')}</option></select></label>
          <div class="full" style="display:flex;gap:10px;align-items:center"><button class="btn" type="submit">${icon('plus')}${t('Konto anlegen')}</button><span class="error-text" id="user-error" hidden></span></div>
        </form>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>${t('Backups')}</h2><div class="card-sub">${t('Sicherung aller Konten, Tage und Tracks auf einen eigenen Speicher')}</div></div><div class="spacer"></div><button class="btn sm" id="bk-download" title="${t('Erstellt jetzt ein Backup und lädt es direkt herunter')}">${icon('download')}${t('Backup herunterladen')}</button></div>
        <div id="backups"><p class="muted small" style="margin:0">${t('Lädt …')}</p></div>
      </section>
    </div>`;
  wireSettingsHead(main);
  mountBackups(main.querySelector('#backups'));
  // a fresh archive straight to this browser (also without BACKUP_DIR)
  main.querySelector('#bk-download').addEventListener('click', async (e) => {
    const b = e.currentTarget;
    b.disabled = true;
    try {
      const { url } = await Api.post('/api/backups/now/download-ticket');
      const a = document.createElement('a');
      a.href = url;
      document.body.appendChild(a); a.click(); a.remove();
      toast(t('Backup wird erstellt – der Download startet gleich'));
    } catch (ex) { toast(ex.message, true); }
    setTimeout(() => { b.disabled = false; }, 3000);
  });
  const drawUsers = async () => {
    const users = await Api.get('/api/users');
    main.querySelector('#users').innerHTML = users.map((u) => `<div class="userrow"><span class="grow"><b>${esc(u.username)}</b> <span class="muted small">${tn(u.days, '{n} Tag', '{n} Tage')}</span></span>
      <select class="role-pick" data-role="${u.id}" aria-label="${esc(t('Rolle'))}">${[['user', t('Benutzer')], ['kid', t('Kind (nur ansehen)')], ['admin', t('Admin')]].map(([v, l]) => `<option value="${v}" ${u.role === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      <label class="check small fam-perm" title="${esc(t('Aktivitäten, die die Familie teilt, in diesem Logbuch zeigen'))}"><input type="checkbox" data-showshared="${u.id}" ${u.showShared ? 'checked' : ''}>${t('Geteilte zeigen')}</label>
      <label class="check small fam-perm" title="${esc(t('Darf Familien-Verknüpfungen lösen und geteilte Aktivitäten entfernen'))}"><input type="checkbox" data-famperm="${u.id}" ${u.familyManage ? 'checked' : ''}>${t('Familie lösen')}</label>
      <button class="btn sm" data-apikeys="${u.id}" data-name="${esc(u.username)}">${akTitle()}</button>
      <button class="btn sm" data-reset="${u.id}" data-name="${esc(u.username)}">${t('Passwort setzen')}</button>
      ${u.id === App.user.id ? '' : `<button class="btn sm danger" data-del="${u.id}" data-name="${esc(u.username)}">${icon('trash')}</button>`}</div>`).join('');
    main.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      if (!(await confirmDialog(t('Konto löschen?'), t('{name} und alle Tage und Tracks dieses Kontos werden gelöscht.', { name: b.dataset.name }), t('Löschen')))) return;
      try { await Api.del(`/api/users/${b.dataset.del}`); drawUsers(); } catch (e) { toast(e.message, true); }
    }));
    main.querySelectorAll('[data-role]').forEach((sel) => {
      const was = sel.value;
      sel.addEventListener('change', async () => {
        try { await Api.put(`/api/users/${sel.dataset.role}/role`, { role: sel.value }); toast(t('Rolle geändert')); if (Number(sel.dataset.role) === App.user.id) location.reload(); } catch (e) { sel.value = was; toast(e.message, true); }
      });
    });
    main.querySelectorAll('[data-showshared]').forEach((c) => c.addEventListener('change', async () => {
      try {
        await Api.put(`/api/users/${c.dataset.showshared}/show-shared`, { show: c.checked });
        if (Number(c.dataset.showshared) === App.user.id) { ({ user: App.user } = await Api.get('/api/auth/me')); await loadDays(); }
        toast(c.checked ? t('Geteilte Aktivitäten werden gezeigt') : t('Geteilte Aktivitäten ausgeblendet'));
      } catch (e) { c.checked = !c.checked; toast(e.message, true); }
    }));
    main.querySelectorAll('[data-famperm]').forEach((c) => c.addEventListener('change', async () => {
      try {
        await Api.put(`/api/users/${c.dataset.famperm}/family-permission`, { allowed: c.checked });
        if (Number(c.dataset.famperm) === App.user.id) ({ user: App.user } = await Api.get('/api/auth/me'));
        toast(c.checked ? t('Familien-Berechtigung erteilt') : t('Familien-Berechtigung entzogen'));
      } catch (e) { c.checked = !c.checked; toast(e.message, true); }
    }));
    main.querySelectorAll('[data-apikeys]').forEach((b) => b.addEventListener('click', () => openApiKeysAdmin(b.dataset.apikeys, b.dataset.name)));
    main.querySelectorAll('[data-reset]').forEach((b) => b.addEventListener('click', async () => {
      const pw = prompt(t('Neues Passwort für {name} (mind. 8 Zeichen):', { name: b.dataset.name }));
      if (!pw) return;
      try { await Api.put(`/api/users/${b.dataset.reset}/password`, { password: pw }); toast(t('Passwort gesetzt')); } catch (e) { toast(e.message, true); }
    }));
  };
  drawUsers().catch((e) => toast(e.message, true));
  main.querySelector('#user-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target; const err = main.querySelector('#user-error');
    err.hidden = true;
    try {
      await Api.post('/api/users', { username: f.username.value, password: f.password.value, role: f.role.value });
      f.reset();
      drawUsers();
      toast(t('Konto angelegt'));
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  });
}

/** CSV for Excel, one row per activity: German uses ";" and a decimal comma
    (Excel's default in German locales), English "," and a decimal point.
    Both start with a BOM. Every sport's own fields get a column. */
function exportCsv() {
  const sep = LANG === 'de' ? ';' : ',';
  const dec = (s) => (LANG === 'de' ? String(s).replace('.', ',') : String(s));
  const detailCols = [];
  for (const s of SPORTS) for (const f of s.fields) if (!detailCols.some((c) => c.key === f.key)) detailCols.push(f);
  const cols = [
    [t('Datum'), (d) => d.date], [t('Jahr'), (d) => d.year], [t('Saison'), (d) => seasonOfDay(d)],
    [t('Sportart'), (d, a) => sportLabel(a.sport)], [t('Art'), (d, a) => typeLabel(a.sport, a.type)],
    [t('Ort'), (d, a) => a.location], [t('Bedingungen'), (d, a) => a.conditions], [t('Wetter'), (d, a) => a.weather], [t('Crew'), (d, a) => a.squad],
    [t('Ausrüstung'), (d, a) => gearNames(a)],
    [t('Höhenmeter'), (d, a) => a.vertical_m], [t('Distanz km'), (d, a) => (a.distance_m ? dec((a.distance_m / 1000).toFixed(1)) : '')],
    [t('Dauer'), (d, a) => fmtHm(a.duration_s)],
    [t('Start'), (d, a) => { const sp = actSpan({ ...a, date: d.date }); return sp && sp.fromKnown !== false ? hhmm(sp.start) : ''; }],
    [t('Ende'), (d, a) => { const sp = actSpan({ ...a, date: d.date }); return sp && sp.toKnown !== false ? hhmm(sp.end) : ''; }],
    ...detailCols.map((f) => [L10N(f.label), (d, a) => { const v = a.details?.[f.key]; return v == null ? '' : f.kind === 'num' ? dec(v) : f.optionLabels ? detailText(a, f) : v; }]),
    [t('Tage'), (d) => d.day_count], [t('Bewertung'), (d, a) => a.rating], [t('Notizen'), (d, a) => a.notes],
    [t('Breite'), (d, a) => a.lat], [t('Länge'), (d, a) => a.lon],
    [t('Track-Distanz km'), (d, a) => (a.tracks.length ? dec((a.tracks.reduce((s, tr) => s + (tr.distance_m || 0), 0) / 1000).toFixed(1)) : '')],
    [t('Track-Aufstieg hm'), (d, a) => (a.tracks.length ? a.tracks.reduce((s, tr) => s + (tr.ascent_m || 0), 0) : '')],
    [t('Strava-ID'), (d, a) => (a.external_id?.startsWith('strava:') ? a.external_id.slice(7) : '')],
  ];
  const quote = new RegExp(`[${sep}"\n]`);
  const cell = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return quote.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [...App.days].sort(byDateDesc).reverse()
    .flatMap((d) => d.activities.map((a) => cols.map(([, f]) => cell(f(d, a))).join(sep)));
  const csv = `\ufeff${cols.map((c) => cell(c[0])).join(sep)}\n${rows.join('\n')}\n`;
  saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `outdoor-days-diary-${ymd(new Date())}.csv`);
}

boot();
