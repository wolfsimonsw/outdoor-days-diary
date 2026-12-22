/* Ski Season Stats — the app. One page, hash routes:
   #/overview  #/days  #/day/<id>  #/map  #/import  #/settings
   UI German ("du") or English via t() (i18n.js), API English. Data: GET /api/days once, kept in App.days. */
'use strict';

const SEASON_KEY = 'ssv_season';
const App = {
  user: null,
  days: [],
  season: localStorage.getItem(SEASON_KEY) || null,
  view: null,
  filters: { q: '', type: 'all' },
  cleanup: [],
  drawer: null,
  version: null,
};
const root = document.getElementById('root');

/* ---------------- boot & auth ---------------- */
window.addEventListener('ssv:logout', () => { App.user = null; showLogin(); });

async function boot() {
  Api.get('/health').then((h) => { App.version = h; }).catch(() => {});
  if (Api.token) {
    try {
      const { user } = await Api.get('/api/auth/me');
      App.user = user;
      await loadDays();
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
    <div class="brand">${LOGO}<div>Ski Season Stats</div></div>
    <p>${needsBootstrap ? t('Willkommen! Leg dein Konto an – es wird das Admin-Konto.') : t('Melde dich an, um deine Saison zu sehen.')}</p>
    <form id="login-form">
      <label class="field"><span>${t('Benutzername')}</span><input name="username" autocomplete="username" required autofocus></label>
      <label class="field"><span>${t('Passwort')}</span><input name="password" type="password" autocomplete="${needsBootstrap ? 'new-password' : 'current-password'}" required minlength="${needsBootstrap ? 8 : 1}"></label>
      <div class="error-text" id="login-error" hidden></div>
      <button class="btn primary" type="submit">${needsBootstrap ? t('Konto anlegen') : t('Anmelden')}</button>
    </form></div></div>`;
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
      startApp();
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  });
}

async function loadDays() {
  [App.days, App.crew] = await Promise.all([Api.get('/api/days'), Api.get('/api/crew').catch(() => [])]);
}

function seasons() {
  const set = new Set(App.days.map((d) => d.season));
  set.add(currentSeason());
  return [...set].sort().reverse();
}
function activeSeason() {
  const all = seasons();
  if (App.season === 'all') return 'all';
  if (App.season && all.includes(App.season)) return App.season;
  // default: the running season if it has days, else the latest with data
  const cur = currentSeason();
  if (App.days.some((d) => d.season === cur)) return cur;
  return App.days.length ? [...new Set(App.days.map((d) => d.season))].sort().pop() : cur;
}
function setSeason(s) {
  App.season = s;
  localStorage.setItem(SEASON_KEY, s);
  route();
}
const daysIn = (season) => (season === 'all' ? App.days : App.days.filter((d) => d.season === season));

/* ---------------- shell & routing ---------------- */
function startApp() {
  root.innerHTML = `<div class="app">
    <header class="topbar"><div class="topbar-inner">
      <a class="brand" href="#/overview">${LOGO}<div>Ski Season Stats<small>${t('Saison-Tagebuch')}</small></div></a>
      <nav class="nav">
        <a href="#/overview" data-nav="overview">${icon('chart')}<span>${t('Übersicht')}</span></a>
        <a href="#/days" data-nav="days">${icon('list')}<span>${t('Skitage')}</span></a>
        <a href="#/map" data-nav="map">${icon('map')}<span>${t('Karte')}</span></a>
        <a href="#/import" data-nav="import">${icon('upload')}<span>${t('Import')}</span></a>
        <a href="#/settings" data-nav="settings">${icon('settings')}<span>${t('Mehr')}</span></a>
      </nav>
      <div class="spacer"></div>
      <button class="btn primary" id="add-day" aria-label="${t('Skitag eintragen')}">${icon('plus')}<span class="add-label">${t('Skitag')}</span></button>
    </div></header>
    <main id="main"></main>
  </div>`;
  document.getElementById('add-day').addEventListener('click', () => openForm(null));
  window.onhashchange = route;
  route();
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
  App.view = view;
  document.querySelectorAll('[data-nav]').forEach((a) => a.classList.toggle('active', a.dataset.nav === view));
  const main = document.getElementById('main');
  main.className = view === 'map' ? 'full' : '';
  main.innerHTML = '';
  window.scrollTo(0, 0);
  ({ overview: viewOverview, days: viewDays, map: viewMap, import: viewImport, settings: viewSettings }[view] || viewOverview)(main);
}

function seasonBar(onPick, { includeAll = true, current = activeSeason() } = {}) {
  const cur = currentSeason();
  return `<div class="seasonbar" role="tablist">
    ${includeAll ? `<button class="chip ${current === 'all' ? 'active' : ''}" data-season="all">${t('Alle')}</button>` : ''}
    ${seasons().map((s) => `<button class="chip ${current === s ? 'active' : ''}" data-season="${s}" title="${t('Saison {season}', { season: s })}">${s}${s === cur ? `<span class="dot" title="${t('laufende Saison')}"></span>` : ''}</button>`).join('')}
  </div>`;
}
function wireSeasonBar(el, onPick = setSeason) {
  el.querySelectorAll('[data-season]').forEach((b) => b.addEventListener('click', () => onPick(b.dataset.season)));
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

function viewOverview(main) {
  const season = activeSeason();
  const days = daysIn(season);
  const st = computeStats(days);
  const allSeasons = seasons().slice().reverse();
  const isAll = season === 'all';

  // delta vs previous season (same point in time for a running season)
  let deltaHtml = '';
  if (!isAll) {
    const prev = seasonLabel(seasonStart(season) - 1);
    const prevDays = daysIn(prev);
    if (prevDays.length) {
      let prevCount;
      let label;
      if (season === currentSeason()) {
        const offset = (new Date() - new Date(seasonStart(season), 7, 1)) / 86400000;
        prevCount = prevDays.filter((d) => d.date && (parseYMD(d.date_precision === 'month' ? `${d.date}-15` : d.date) - new Date(seasonStart(prev), 7, 1)) / 86400000 <= offset).reduce((a, d) => a + (d.day_count || 1), 0);
        label = t('ggü. {prev} bis heute', { prev });
      } else {
        prevCount = prevDays.reduce((a, d) => a + (d.day_count || 1), 0);
        label = t('ggü. {prev}', { prev });
      }
      const diff = st.total - prevCount;
      deltaHtml = `<span class="delta ${diff > 0 ? 'up' : diff < 0 ? 'down' : ''}">${diff > 0 ? '▲' : diff < 0 ? '▼' : '='} ${diff > 0 ? '+' : ''}${diff} ${label}</span>`;
    }
  }
  const seasonsWithData = new Set(App.days.map((d) => d.season)).size;

  main.innerHTML = `
    <div class="page-head"><h1>${isAll ? t('Alle Saisons') : t('Saison {season}', { season })}</h1><div class="spacer"></div>${seasonBar()}</div>
    ${!App.days.length ? emptyState() : `
    <section class="hero">
      ${ridgeSvg()}
      <div class="hero-content">
        <div>
          <div class="hero-label">${isAll ? tn(seasonsWithData, 'Skitage in {n} Saison', 'Skitage in {n} Saisons') : season === currentSeason() ? t('Skitage bisher') : t('Skitage')}</div>
          <div class="hero-number">${fmtInt(st.total)}${isAll ? `<small>${t('Ø {avg} pro Saison', { avg: fmt1(st.total / Math.max(1, seasonsWithData)) })}</small>` : ''}</div>
          <div class="hero-split">
            <span><i class="swatch resort"></i>${tn(st.resort, '{n} Pistentag', '{n} Pistentage', { n: fmtInt(st.resort) })}</span>
            <span><i class="swatch tour"></i>${tn(st.tours, '{n} Skitour', '{n} Skitouren', { n: fmtInt(st.tours) })}</span>
            ${deltaHtml}
          </div>
          <div class="hero-bar" aria-hidden="true">${st.total ? `<i style="flex:${st.resort};background:var(--resort)"></i><i style="flex:${st.tours};background:var(--tour)"></i>` : ''}</div>
        </div>
      </div>
    </section>
    <section class="tiles">
      ${tile('peak', t('Tourenhöhenmeter'), fmtInt(st.tourVert), st.tours ? t('Ø {vert} hm pro Tour', { vert: fmtInt(st.tourVert / Math.max(1, days.filter((d) => d.type === 'tour' && d.vertical_m).length)) }) : t('noch keine Touren'))}
      ${tile('snow', t('Powder-Tage'), fmtInt(st.powder), st.total ? t('{pct} % aller Tage', { pct: Math.round((st.powder / st.total) * 100) }) : '')}
      ${tile('sun', t('Bluebird-Tage'), fmtInt(st.bluebird), st.total ? `${t('{pct} %', { pct: Math.round((st.bluebird / st.total) * 100) })} · ${tn(st.night, '{n} Nacht-Session', '{n} Nacht-Sessions')}` : '')}
      ${tile('pin', t('Orte'), fmtInt(st.places.length), st.places[0] ? t('meist: {place}', { place: st.places[0].name }) : '')}
      ${tile('users', t('Top-Crew'), st.crew[0]?.name || '–', st.crew[0] ? tn(st.crew[0].count, '{n} Tag zusammen', '{n} Tage zusammen') : '', true)}
      ${tile('calendar', t('Längste Serie'), st.streak ? tn(st.streak, '{n} Tag', '{n} Tage') : '–', st.streakEnd ? t('bis {date}', { date: parseYMD(st.streakEnd).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: '2-digit' }) }) : '', true)}
    </section>
    <div class="grid cols-2" style="margin-bottom:16px">
      <section class="card"><div class="card-head"><div><h2>${t('Skitage pro Saison')}</h2><div class="card-sub">${t('Klick auf eine Saison, um sie anzusehen')}</div></div></div><div id="c-seasons"></div></section>
      <section class="card"><div class="card-head"><div><h2>${t('Tourenhöhenmeter pro Saison')}</h2><div class="card-sub">${t('Summe der Aufstiege aller Skitouren')}</div></div></div><div id="c-vert"></div></section>
    </div>
    <section class="card" style="margin-bottom:16px"><div class="card-head"><div><h2>${t('Saisonverlauf')}</h2><div class="card-sub">${t('Skitage kumuliert ab 1. Oktober')}${App.days.some((d) => d.date_precision === 'month') ? ` · ${t('Einträge mit nur Monat zählen zur Monatsmitte')}` : ''}</div></div></div><div id="c-progress"></div></section>
    <div class="grid cols-2" style="margin-bottom:16px">
      <section class="card"><div class="card-head"><div><h2>${t('Skitage pro Monat')}</h2><div class="card-sub">${isAll ? t('alle Saisons zusammen') : t('Saison {season}', { season })}</div></div></div><div id="c-months"></div></section>
      ${isAll
        ? `<section class="card"><div class="card-head"><div><h2>${t('Wochentage')}</h2><div class="card-sub">${t('Wann du am liebsten auf Ski stehst')}</div></div></div><div id="c-weekdays"></div></section>`
        : `<section class="card"><div class="card-head"><div><h2>${t('Kalender')}</h2><div class="card-sub">${t('Jeder Skitag der Saison')}</div></div></div><div id="c-cal"></div></section>`}
    </div>
    <div class="grid cols-3" style="margin-bottom:16px">
      <section class="card"><div class="card-head"><div><h2>${t('Top-Spots')}</h2><div class="card-sub">${t('Tage pro Ort')}</div></div></div><div id="c-places"></div></section>
      <section class="card"><div class="card-head"><div><h2>${t('Crew')}</h2><div class="card-sub">${t('Mit wem du unterwegs warst')}${st.solo ? ` · ${tn(st.solo, '{n} Tag ohne Angabe', '{n} Tage ohne Angabe')}` : ''}</div></div></div><div id="c-crew"></div></section>
      <section class="card"><div class="card-head"><div><h2>${t('Schnee &amp; Wetter')}</h2><div class="card-sub">${t('aus deinen Notizen zu Bedingungen und Wetter')}</div></div></div>
        <div class="small muted" style="font-weight:600">${t('Bedingungen')}</div><div id="c-cond"></div>
        <div class="small muted" style="font-weight:600;margin-top:16px">${t('Wetter')}</div><div id="c-weather"></div>
      </section>
    </div>
    <div class="grid cols-2">
      <section class="card"><div class="card-head"><div><h2>${t('Bestwerte')}</h2><div class="card-sub">${st.trackCount ? tn(st.trackCount, '{n} GPS-Track · {km} km aufgezeichnet', '{n} GPS-Tracks · {km} km aufgezeichnet', { km: fmtInt(st.trackKm) }) : t('Importier Tracks von deiner Uhr für mehr Bestwerte')}</div></div></div><div id="c-records"></div></section>
      <section class="card"><div class="card-head"><div><h2>${t('Zuletzt')}</h2></div><div class="spacer"></div><a class="btn sm ghost" href="#/days">${t('Alle Tage')}</a></div><div id="c-recent" class="daylist"></div></section>
    </div>`}
    <footer class="app-foot">${versionText()}</footer>`;
  wireSeasonBar(main);
  if (!App.days.length) { wireEmptyState(main); return; }

  const blue = 'var(--resort)'; const orange = 'var(--tour)';
  const per = allSeasons.map((s) => ({ s, days: daysIn(s) }));
  const charts = [];
  charts.push(columnChart(main.querySelector('#c-seasons'), {
    categories: per.map((p) => ({ key: p.s, label: shortSeason(p.s), strong: p.s === season, onClick: () => setSeason(p.s) })),
    series: [
      { key: 'resort', label: t('Piste'), color: blue, values: per.map((p) => p.days.filter((d) => d.type === 'resort').reduce((a, d) => a + (d.day_count || 1), 0)) },
      { key: 'tour', label: t('Skitour'), color: orange, values: per.map((p) => p.days.filter((d) => d.type === 'tour').reduce((a, d) => a + (d.day_count || 1), 0)) },
    ],
    tipTitle: (c) => t('Saison {season}', { season: c.key }),
  }));
  charts.push(columnChart(main.querySelector('#c-vert'), {
    categories: per.map((p) => ({ key: p.s, label: shortSeason(p.s), strong: p.s === season, onClick: () => setSeason(p.s) })),
    series: [{ key: 'vert', label: t('Höhenmeter'), color: orange, values: per.map((p) => p.days.filter((d) => d.type === 'tour').reduce((a, d) => a + (d.vertical_m || 0), 0)) }],
    unit: ` ${t('hm')}`, tipTitle: (c) => t('Saison {season}', { season: c.key }),
  }));
  charts.push(progressChart(main.querySelector('#c-progress'), {
    seasons: per.map((p) => ({ season: p.s, days: p.days })), highlight: isAll ? (per.some((p) => p.s === currentSeason() && p.days.length) ? currentSeason() : per[per.length - 1].s) : season,
  }));
  const mb = monthBuckets(days);
  charts.push(columnChart(main.querySelector('#c-months'), {
    categories: mb.map((r) => ({ key: r.month, label: r.label })),
    series: [
      { key: 'resort', label: t('Piste'), color: blue, values: mb.map((r) => r.resort) },
      { key: 'tour', label: t('Skitour'), color: orange, values: mb.map((r) => r.tour) },
    ],
    tipTitle: (c) => MONTHS[c.key - 1],
  }));
  if (isAll) {
    const order = [1, 2, 3, 4, 5, 6, 0];
    charts.push(columnChart(main.querySelector('#c-weekdays'), {
      categories: order.map((i) => ({ key: i, label: WEEKDAYS[i] })),
      series: [{ key: 'n', label: t('Skitage'), color: blue, values: order.map((i) => st.weekdays[i]) }],
      tipTitle: (c) => WEEKDAYS_LONG[c.key],
    }));
  } else {
    seasonCalendar(main.querySelector('#c-cal'), {
      season, days,
      onDay: (list) => { location.hash = `#/day/${list[0].id}`; },
    });
  }
  hbarList(main.querySelector('#c-places'), st.places.slice(0, 8).map((p) => ({
    name: p.name, total: p.resort + p.tour,
    parts: [{ value: p.resort, color: blue, label: t('Piste') }, { value: p.tour, color: orange, label: t('Skitour') }],
    onClick: () => { App.filters.q = p.name; location.hash = '#/days'; },
  })));
  if (st.crew.length) {
    hbarList(main.querySelector('#c-crew'), st.crew.slice(0, 8).map((c) => ({
      name: c.name, total: c.count,
      parts: [{ value: c.resort, color: blue, label: t('Piste') }, { value: c.tour, color: orange, label: t('Skitour') }],
      onClick: () => { App.filters.q = c.name; location.hash = '#/days'; },
    })));
  } else main.querySelector('#c-crew').innerHTML = `<p class="muted small">${t('Noch niemand eingetragen.')}</p>`;
  segBar(main.querySelector('#c-cond'), COND_CATS.map((c) => ({ label: c.label, color: c.color, dark: c.dark, value: st.cond.get(c.key) || 0 })));
  segBar(main.querySelector('#c-weather'), WEATHER_CATS.map((c) => ({ label: c.label, color: c.color, dark: c.dark, value: st.weather.get(c.key) || 0 })));
  renderRecords(main.querySelector('#c-records'), st, days);
  const recent = [...days].sort(byDateDesc).slice(0, 5);
  main.querySelector('#c-recent').innerHTML = recent.map(dayRowHtml).join('');
  wireDayRows(main.querySelector('#c-recent'));

  const onResize = debounce(() => charts.forEach((c) => c.redraw()), 150);
  window.addEventListener('resize', onResize);
  App.cleanup.push(() => window.removeEventListener('resize', onResize));
}

function tile(ic, label, value, foot, isText = false) {
  return `<div class="tile"><div class="label">${icon(ic)}${esc(label)}</div><div class="value${isText ? ' text' : ''}" title="${esc(value)}">${esc(value)}</div><div class="foot" title="${esc(foot)}">${esc(foot)}</div></div>`;
}

function renderRecords(el, st, days) {
  const r = st.records;
  const items = [];
  const add = (label, value, d, extra = '') => items.push({ label, value, d, extra });
  if (r.recTourVert) add(t('Meiste Tourenhöhenmeter'), `${fmtInt(r.recTourVert.vertical_m)} ${t('hm')}`, r.recTourVert);
  if (r.recClimb && (!r.recTourVert || r.recClimb.ascent_m !== r.recTourVert.vertical_m)) add(t('Größter Aufstieg (GPS)'), `${fmtInt(r.recClimb.ascent_m)} ${t('hm')}`, r.recClimb.day);
  if (r.recHigh) add(t('Höchster Punkt'), `${fmtInt(r.recHigh.max_ele)} m`, r.recHigh.day);
  if (r.recDist) add(t('Längster Track'), `${fmtKm(r.recDist.distance_m)} km`, r.recDist.day);
  if (r.recSpeed) add(t('Top-Speed'), `${fmtInt(r.recSpeed.max_speed * 3.6)} km/h`, r.recSpeed.day);
  if (r.recRuns && r.recRuns.runs) add(t('Meiste Abfahrten'), tn(r.recRuns.runs, '{n} Abfahrt', '{n} Abfahrten'), r.recRuns.day);
  const mostVisited = st.places[0];
  if (mostVisited) items.push({ label: t('Stammgebiet'), value: mostVisited.name, extra: tn(mostVisited.resort + mostVisited.tour, '{n} Tag', '{n} Tage'), place: mostVisited.name });
  if (st.spent > 0) items.push({ label: t('Liftkarten bezahlt'), value: `${fmtInt(st.spent)} €`, extra: tn(st.pass, '{n} Tag mit Freizeitticket', '{n} Tage mit Freizeitticket') });
  else if (st.pass) items.push({ label: t('Freizeitticket-Tage'), value: `${st.pass}`, extra: t('mit Saisonkarte') });
  if (!items.length) { el.innerHTML = `<p class="muted small">${t('Noch keine Bestwerte.')}</p>`; return; }
  el.innerHTML = `<div class="records">${items.map((it, i) => `<div class="record" data-i="${i}">
    <div class="label">${esc(it.label)}</div><div class="value">${esc(it.value)}</div>
    <div class="where">${it.d ? `${esc(it.d.location || typeLabel(it.d.type))} · ${esc(fmtDayDate(it.d, { long: false, weekday: false }))}` : esc(it.extra)}</div></div>`).join('')}</div>`;
  el.querySelectorAll('.record').forEach((c) => c.addEventListener('click', () => {
    const it = items[Number(c.dataset.i)];
    if (it.d) location.hash = `#/day/${it.d.id}`;
    else if (it.place) { App.filters.q = it.place; location.hash = '#/days'; }
  }));
}

function emptyState() {
  return `<div class="card empty-state">
    <svg class="big" viewBox="0 0 140 90" aria-hidden="true"><path d="M5 85 50 25l20 28 15-18 50 50z" fill="var(--surface-3)"/><path d="M50 25l-9 12 6-2 3 4 5-6z" fill="var(--snow)"/><path d="M10 88c25-8 45-4 65-14s35-8 55-8" stroke="var(--tour)" stroke-width="3" fill="none" stroke-dasharray="4 6" stroke-linecap="round"/></svg>
    <h2>${t('Noch keine Skitage')}</h2>
    <p>${t('Importier deine Excel-Tabelle, lade Tracks von deiner Uhr hoch oder trag deinen ersten Tag ein.')}</p>
    <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap;margin-top:14px">
      <a class="btn primary" href="#/import">${icon('upload')}${t('Excel / Tracks importieren')}</a>
      <button class="btn" data-empty-add>${icon('plus')}${t('Skitag eintragen')}</button>
    </div></div>`;
}
function wireEmptyState(main) {
  main.querySelector('[data-empty-add]')?.addEventListener('click', () => openForm(null));
}
function versionText() {
  return App.version ? `Ski Season Stats ${esc(App.version.version)}${App.version.revision && App.version.revision !== 'unknown' ? ` · ${esc(App.version.revision.slice(0, 7))}` : ''}` : 'Ski Season Stats';
}

/* ---------------- day list ---------------- */
function dayRowHtml(d) {
  const vague = d.date_precision !== 'day';
  const dt = d.date ? parseYMD(d.date) : null;
  const dateBox = !d.date
    ? `<div class="datebox vague"><div class="d">?</div><div class="w">${t('ohne')}</div></div>`
    : vague
      ? `<div class="datebox vague"><div class="d">${MONTHS_SHORT[dt.getMonth()]}</div><div class="w">${d.day_count > 1 ? tn(d.day_count, '{n} Tag', '{n} Tage') : dt.getFullYear()}</div></div>`
      : `<div class="datebox"><div class="d">${dt.getDate()}</div><div class="w">${WEEKDAYS_MIN[dt.getDay()]} · ${MONTHS_SHORT[dt.getMonth()]}</div></div>`;
  const meta = [];
  if (d.conditions) meta.push(`<span>${icon('snow')}${esc(d.conditions)}</span>`);
  if (d.weather) meta.push(`<span>${icon(weatherCategory(d.weather)?.key === 'sun' ? 'sun' : 'cloud')}${esc(d.weather)}</span>`);
  if (d.squad) meta.push(`<span>${icon('users')}${esc(d.squad)}</span>`);
  const hasTrack = d.tracks.length > 0;
  const vert = d.type === 'tour' && d.vertical_m ? `<div class="vert">${fmtInt(d.vertical_m)} <small>${t('hm')}</small></div>`
    : hasTrack && d.tracks[0].runs ? `<div class="vert">${d.tracks[0].runs} <small>${d.tracks[0].runs === 1 ? t('Abfahrt') : t('Abfahrten')}</small></div>` : '';
  return `<div class="dayrow ${d.type}" data-day="${d.id}" tabindex="0" role="button">
    ${dateBox}
    <div style="min-width:0">
      <div class="title"><span class="loc">${esc(d.location || typeLabel(d.type))}</span><span class="badge ${d.type}">${typeLabel(d.type)}</span>${d.rating ? `<span class="stars">${'★'.repeat(d.rating)}</span>` : ''}</div>
      ${meta.length ? `<div class="meta">${meta.join('')}</div>` : ''}
    </div>
    <div class="right">${vert}<div class="icons">${hasTrack ? `<span title="${t('GPS-Track')}" class="has">${icon('route')}</span>` : ''}${d.avy ? `<span title="${esc(t('Lawinenwarnstufe {level}', { level: d.avy }))}" class="badge neutral">⚠ ${esc(d.avy)}</span>` : ''}${d.notes ? `<span title="${t('Notizen')}">${icon('file')}</span>` : ''}</div></div>
  </div>`;
}
function wireDayRows(el) {
  el.querySelectorAll('[data-day]').forEach((r) => {
    const open = () => { location.hash = `#/day/${r.dataset.day}`; };
    r.addEventListener('click', open);
    r.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
  });
}

function viewDays(main) {
  const season = activeSeason();
  main.innerHTML = `
    <div class="page-head"><h1>${t('Skitage')}</h1><div class="spacer"></div>${seasonBar()}</div>
    <div class="filters">
      <label class="search">${icon('search')}<input id="q" type="search" placeholder="${t('Suche nach Ort, Crew, Bedingungen …')}" value="${esc(App.filters.q)}"></label>
      <div class="seg" id="typeseg">
        <button data-type="all">${t('Alle')}</button>
        <button data-type="resort"><i class="swatch resort"></i>${t('Piste')}</button>
        <button data-type="tour"><i class="swatch tour"></i>${t('Skitour')}</button>
        <button data-type="track">${icon('route')}${t('Mit Track')}</button>
      </div>
    </div>
    <div id="list"></div>
    <footer class="app-foot">${versionText()}</footer>`;
  wireSeasonBar(main);
  const list = main.querySelector('#list');
  const seg = main.querySelector('#typeseg');
  const draw = () => {
    seg.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.type === App.filters.type));
    const q = App.filters.q.trim().toLowerCase();
    let days = daysIn(season).filter((d) => {
      if (App.filters.type === 'track') { if (!d.tracks.length) return false; } else if (App.filters.type !== 'all' && d.type !== App.filters.type) return false;
      if (!q) return true;
      return [d.location, d.conditions, d.squad, d.weather, d.notes, d.pass, d.date].some((v) => (v || '').toLowerCase().includes(q));
    });
    days = days.sort(byDateDesc);
    if (!App.days.length) { list.innerHTML = emptyState(); wireEmptyState(list); return; }
    if (!days.length) { list.innerHTML = `<div class="card empty-state"><h2>${t('Nichts gefunden')}</h2><p>${t('Keine Skitage passen zu deiner Auswahl.')}</p></div>`; return; }
    const groups = [];
    for (const d of days) {
      const key = d.date ? d.date.slice(0, 7) : `x-${d.season}`;
      let g = groups[groups.length - 1];
      if (!g || g.key !== key) { g = { key, days: [], season: d.season }; groups.push(g); }
      g.days.push(d);
    }
    const total = days.reduce((a, d) => a + (d.day_count || 1), 0);
    const vert = days.filter((d) => d.type === 'tour').reduce((a, d) => a + (d.vertical_m || 0), 0);
    list.innerHTML = `<div class="muted small" style="margin:-4px 4px 14px">${tn(total, '{n} Skitag', '{n} Skitage')}${vert ? ` · ${t('{vert} Tourenhöhenmeter', { vert: fmtInt(vert) })}` : ''}</div>` + groups.map((g) => {
      const n = g.days.reduce((a, d) => a + (d.day_count || 1), 0);
      const title = g.key.startsWith('x-') ? t('Saison {season} · ohne Datum', { season: g.season }) : `${MONTHS[Number(g.key.slice(5, 7)) - 1]} ${g.key.slice(0, 4)}`;
      return `<div class="month-head">${esc(title)}<span class="count">${tn(n, '{n} Tag', '{n} Tage')}</span></div><div class="daylist">${g.days.map(dayRowHtml).join('')}</div>`;
    }).join('');
    wireDayRows(list);
  };
  main.querySelector('#q').addEventListener('input', debounce((e) => { App.filters.q = e.target.value; draw(); }, 120));
  seg.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { App.filters.type = b.dataset.type; draw(); } });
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
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && App.drawer && !document.querySelector('.overlay.center')) requestClose(); });

/* ---------------- day detail ---------------- */
async function openDay(id) {
  const day = App.days.find((d) => d.id === id);
  if (!day) { toast(t('Diesen Skitag gibt es nicht (mehr).'), true); history.replaceState(null, '', `#/${App.view || 'days'}`); return; }
  const t0 = day.tracks[0];
  const statItems = [];
  const stat = (ic, label, value, unit = '') => statItems.push(`<div class="stat"><div class="label">${icon(ic)}${label}</div><div class="value">${value}${unit ? `<small>${unit}</small>` : ''}</div></div>`);
  if (day.tracks.length) {
    const sum = (k) => day.tracks.reduce((a, t) => a + (t[k] || 0), 0);
    const max = (k) => Math.max(...day.tracks.map((t) => t[k] || 0));
    stat('up', t('Aufstieg'), fmtInt(sum('ascent_m')), t('hm'));
    stat('down', t('Abfahrt'), fmtInt(sum('descent_m')), t('hm'));
    stat('route', t('Distanz'), fmtKm(sum('distance_m')), 'km');
    stat('clock', t('Dauer'), fmtDuration(sum('duration_s')));
    stat('peak', t('Höchster Punkt'), fmtInt(max('max_ele')), 'm');
    if (max('max_speed')) stat('speed', t('Top-Speed'), fmtInt(max('max_speed') * 3.6), 'km/h');
    if (day.type === 'resort' && sum('runs')) stat('skier', t('Abfahrten'), fmtInt(sum('runs')));
    if (day.type === 'tour' && t0.climb_rate) stat('flame', t('Aufstiegstempo'), fmtInt(t0.climb_rate), t('hm/h'));
    if (t0.avg_hr) stat('heart', t('Puls Ø / max'), `${t0.avg_hr}${t0.max_hr ? ` / ${t0.max_hr}` : ''}`);
    if (sum('calories')) stat('flame', t('Kalorien'), fmtInt(sum('calories')), 'kcal');
    if (t0.min_temp != null) stat('thermo', t('Temperatur'), `${t0.min_temp}…${t0.max_temp}`, '°C');
  } else if (day.vertical_m) {
    stat('up', day.type === 'tour' ? t('Aufstieg') : t('Höhenmeter'), fmtInt(day.vertical_m), t('hm'));
  }
  const field = (label, value) => (value ? `<dt>${label}</dt><dd>${esc(value)}</dd>` : '');
  const fields = [
    field(t('Bedingungen'), day.conditions),
    field(t('Wetter'), day.weather),
    field(t('Crew'), day.squad),
    day.type === 'tour' ? field(t('Lawinenwarnstufe'), day.avy) : '',
    day.vertical_m && day.tracks.length && day.vertical_m !== day.tracks.reduce((a, tr) => a + (tr.ascent_m || 0), 0) ? field(t('Höhenmeter (Log)'), `${fmtInt(day.vertical_m)} ${t('hm')}`) : '',
    field(t('Liftkarte / Pass'), day.pass === 'FTT' ? 'Freizeitticket Tirol' : day.pass),
    field(t('Preis'), day.ticket_price),
    day.day_count > 1 ? field(t('Anzahl Tage'), String(day.day_count)) : '',
    field(t('Notizen'), day.notes),
  ].join('');
  const { el, cleanups } = openDrawer(`
    <div class="drawer-head">
      <button class="btn ghost icon-btn" data-close title="${t('Schließen')}" aria-label="${t('Schließen')}">${icon('back')}</button>
      <h2>${esc(day.location || typeLabel(day.type))}</h2>
      <button class="btn sm" data-edit>${icon('edit')}<span>${t('Bearbeiten')}</span></button>
    </div>
    <div class="drawer-body">
      <div class="day-hero">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span class="badge ${day.type}">${typeLabel(day.type)}</span><span class="badge neutral">${t('Saison {season}', { season: day.season })}</span>${day.rating ? `<span class="stars" style="font-size:15px">${'★'.repeat(day.rating)}${'☆'.repeat(5 - day.rating)}</span>` : ''}${day.source === 'xlsx' ? `<span class="badge neutral">${t('aus Excel')}</span>` : ''}</div>
        <h1>${esc(day.location || typeLabel(day.type))}</h1>
        <div class="when">${esc(fmtDayDate(day))}${t0?.start_time ? ` · ${t('{time} Uhr', { time: new Date(t0.start_time).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' }) })}` : ''}</div>
      </div>
      ${day.lat != null || day.tracks.length ? `<div class="daymap${day.tracks.length ? '' : ' small'}" id="daymap"></div>` : ''}
      ${day.coord_source === 'approx' && !day.tracks.length ? `<div class="approx-note">${icon('pin')}${t('Ungefähre Position des Gebiets – setz den genauen Punkt unter „Bearbeiten“.')}</div>` : ''}
      ${day.tracks.length ? '<div class="card" style="padding:14px"><div id="profile"></div></div>' : ''}
      ${statItems.length ? `<div class="statgrid">${statItems.join('')}</div>` : ''}
      ${fields ? `<dl class="fields card" style="margin:0">${fields}</dl>` : ''}
      <div>
        <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px"><h3 style="margin:0;font-size:15px">${t('GPS-Tracks')}</h3><div style="flex:1"></div>
          <label class="btn sm">${icon('upload')}<span>${t('Track hinzufügen')}</span><input type="file" accept=".fit,.gpx" hidden data-addtrack></label></div>
        ${day.tracks.length ? `<div class="tracklist">${day.tracks.map((tr) => `<div class="trackitem">${icon('route')}<span class="grow" title="${esc(tr.filename)}">${esc(tr.filename)} <span class="muted">· ${tr.format.toUpperCase()}${tr.sport ? ` · ${esc(tr.sport)}` : ''}</span></span>
          <button class="btn sm ghost" data-dl="${tr.id}" title="${t('Original herunterladen')}">${icon('download')}</button>
          <button class="btn sm ghost danger" data-rmtrack="${tr.id}" title="${t('Track entfernen')}">${icon('trash')}</button></div>`).join('')}</div>` : `<p class="muted small" style="margin:0">${t('Noch kein Track. Lade eine .fit- oder .gpx-Datei von deiner Uhr hoch.')}</p>`}
      </div>
      <div style="display:flex;justify-content:space-between;gap:8px;margin-top:6px">
        <button class="btn danger" data-delete>${icon('trash')}${t('Skitag löschen')}</button>
        <button class="btn" data-close>${t('Schließen')}</button>
      </div>
    </div>`);
  el.querySelector('[data-edit]').addEventListener('click', () => openForm(day));
  el.querySelector('[data-delete]').addEventListener('click', async () => {
    if (!(await confirmDialog(t('Skitag löschen?'), t(day.tracks.length ? '„{name}“ ({date}) und seine Tracks werden gelöscht.' : '„{name}“ ({date}) wird gelöscht.', { name: day.location || typeLabel(day.type), date: fmtDayDate(day, { long: false }) }), t('Löschen')))) return;
    try {
      await Api.del(`/api/days/${day.id}`);
      App.days = App.days.filter((d) => d.id !== day.id);
      closeDrawer();
      renderView(App.view);
      toast(t('Skitag gelöscht'));
    } catch (e) { toast(e.message, true); }
  });
  el.querySelectorAll('[data-dl]').forEach((b) => b.addEventListener('click', async () => {
    try {
      const res = await Api.req('GET', `/api/tracks/${b.dataset.dl}/file`, undefined, { raw: true });
      const tr = day.tracks.find((x) => String(x.id) === b.dataset.dl);
      saveBlob(await res.blob(), tr.filename);
    } catch (e) { toast(e.message, true); }
  }));
  el.querySelectorAll('[data-rmtrack]').forEach((b) => b.addEventListener('click', async () => {
    if (!(await confirmDialog(t('Track entfernen?'), t('Der Skitag bleibt, nur der GPS-Track wird gelöscht.'), t('Entfernen')))) return;
    try {
      await Api.del(`/api/tracks/${b.dataset.rmtrack}`);
      await refreshDay(day.id);
      openDay(day.id);
    } catch (e) { toast(e.message, true); }
  }));
  el.querySelector('[data-addtrack]').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const up = await uploadTrack(file);
      await Api.post(`/api/tracks/${up.track.id}/attach`, { dayId: day.id });
      await refreshDay(day.id);
      toast(t('Track hinzugefügt'));
      openDay(day.id);
    } catch (ex) { toast(ex.message, true); }
  });

  // map + profile (needs the full points)
  const mapEl = el.querySelector('#daymap');
  if (mapEl) {
    let full = [];
    try { full = await Promise.all(day.tracks.map((tr) => Api.get(`/api/tracks/${tr.id}`))); } catch (e) { toast(e.message, true); }
    if (!App.drawer || !document.body.contains(mapEl)) return;
    const ctl = mountDayMap(mapEl, day, full);
    cleanups.push(() => ctl.destroy());
    if (full[0]) {
      const prof = mountProfile(el.querySelector('#profile'), full[0], ctl, day.type);
      cleanups.push(() => prof.destroy());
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

function confirmDialog(title, text, okLabel = t('OK')) {
  return new Promise((resolve) => {
    const ov = document.createElement('div');
    ov.className = 'overlay center';
    ov.innerHTML = `<div class="dialog" role="alertdialog"><h2>${esc(title)}</h2><p class="muted" style="margin:0">${esc(text)}</p>
      <div class="actions"><button class="btn" data-no>${t('Abbrechen')}</button><button class="btn primary" data-yes>${esc(okLabel)}</button></div></div>`;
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

/* ---------------- add / edit form ---------------- */
function topValues(key, n = 40) {
  const counts = new Map();
  for (const d of App.days) {
    const v = (d[key] || '').trim();
    if (v) counts.set(v, (counts.get(v) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map((e) => e[0]);
}

function openForm(existing, preset = {}) {
  const d = existing ? { ...existing } : {
    type: preset.type || 'resort', date: ymd(new Date()), date_precision: 'day', season: currentSeason(), location: '', conditions: '', squad: '',
    weather: '', avy: '', vertical_m: '', day_count: 1, pass: '', ticket_price: '', notes: '', rating: null, lat: null, lon: null, coord_source: null, ...preset,
  };
  const dateMode = d.date_precision === 'day' ? 'day' : d.date_precision === 'month' ? 'month' : 'none';
  const saved = (App.crew || []).map((c) => c.name);
  const savedLc = new Set(saved.map((n) => n.toLowerCase()));
  const pastCrew = computeStats(App.days).crew.map((c) => c.name).filter((n) => !savedLc.has(n.toLowerCase())).slice(0, 10);
  const fttNames = new Set(FTT_RESORTS.map(([n]) => n.toLowerCase()));
  const avyOptions = ['', '1', '2', '3', '4', '5']; // avalanche danger level; old entries may hold e.g. "2/3"
  if (d.avy && !avyOptions.includes(d.avy)) avyOptions.push(d.avy);
  const allSeasons = [...new Set([...seasons(), seasonLabel(seasonStart(currentSeason()) + 1)])].sort().reverse();
  const { el, cleanups } = openDrawer(`
    <div class="drawer-head">
      <button class="btn ghost icon-btn" data-close title="${t('Abbrechen')}" aria-label="${t('Abbrechen')}">${icon('x')}</button>
      <h2>${existing ? t('Skitag bearbeiten') : t('Neuer Skitag')}</h2>
      <button class="btn primary" form="dayform" type="submit">${t('Speichern')}</button>
    </div>
    <div class="drawer-body">
      <form id="dayform" class="form" autocomplete="off">
        <div class="full typepick">
          <button type="button" class="resort" data-type="resort">${icon('lift')}<span>${t('Pistentag')}<small>${t('Skigebiet, Lift')}</small></span></button>
          <button type="button" class="tour" data-type="tour">${icon('peak')}<span>${t('Skitour')}<small>${t('Aufstieg aus eigener Kraft')}</small></span></button>
        </div>
        <label class="field"><span>${t('Datum')}</span>
          <select name="dateMode"><option value="day">${t('Genaues Datum')}</option><option value="month">${t('Nur Monat bekannt')}</option><option value="none">${t('Datum unbekannt')}</option></select></label>
        <label class="field" data-show="day"><span>${t('Tag')}</span><input type="date" name="date_day" value="${d.date_precision === 'day' ? esc(d.date) : ''}"></label>
        <label class="field" data-show="month"><span>${t('Monat')}</span><input type="month" name="date_month" value="${d.date ? esc(d.date.slice(0, 7)) : ''}"></label>
        <label class="field" data-show="none"><span>${t('Saison')}</span><select name="season">${allSeasons.map((s) => `<option ${s === d.season ? 'selected' : ''}>${s}</option>`).join('')}</select></label>
        <label class="field full"><span>${t('Ort')}</span><div class="loc-row"><input name="location" list="dl-loc" value="${esc(d.location)}" placeholder="${t('z. B. Kühtai, Birgitzköpfl, Hakuba …')}">
          <select id="ftt-pick" data-resort aria-label="${t('FTT-Skigebiet wählen')}"><option value="">${t('FTT-Skigebiet …')}</option>${FTT_RESORTS.map(([n, official]) => `<option value="${esc(n)}">${esc(n)}${official !== n ? ` – ${esc(official)}` : ''}</option>`).join('')}</select></div></label>
        <label class="field"><span>${t('Bedingungen')}</span><input name="conditions" list="dl-cond" value="${esc(d.conditions)}" placeholder="Powder, Groomers, Icy …"></label>
        <label class="field"><span>${t('Wetter')}</span><input name="weather" list="dl-weather" value="${esc(d.weather)}" placeholder="Bluebird, Overcast, Nightskiing …"></label>
        <label class="field full"><span>${t('Crew')}</span><input name="squad" value="${esc(d.squad)}" placeholder="${t('Namen, mit Komma getrennt')}">${saved.length ? '' : `<span class="hint">${t('Tipp: Familie & Freunde unter „Mehr → Meine Crew“ speichern, dann sind sie hier mit einem Klick drin.')}</span>`}
          <div class="suggest" id="crew-suggest"></div></label>
        <label class="field" data-tour><span>${t('Lawinenwarnstufe')}</span><select name="avy">${avyOptions.map((o) => `<option value="${esc(o)}" ${o === (d.avy || '') ? 'selected' : ''}>${o ? esc(o) : '–'}</option>`).join('')}</select></label>
        <label class="field"><span data-vert-label>${t('Höhenmeter')}</span><input name="vertical_m" type="number" min="0" max="20000" step="1" inputmode="numeric" value="${d.vertical_m ?? ''}"></label>
        <label class="field" data-resort><span>${t('Liftkarte / Pass')}</span><input name="pass" list="dl-pass" value="${esc(d.pass)}" placeholder="${t('FTT, Tageskarte …')}"><span class="hint">${t('„FTT“ = Freizeitticket Tirol')}</span></label>
        <label class="field" data-resort><span>${t('Preis')}</span><input name="ticket_price" value="${esc(d.ticket_price)}" placeholder="${t('z. B. 62€')}"></label>
        <label class="field" data-daycount><span>${t('Anzahl Tage')}</span><input name="day_count" type="number" min="1" max="60" value="${d.day_count || 1}"><span class="hint">${t('für Sammel-Einträge wie „3 Days“')}</span></label>
        <div class="field"><span>${t('Bewertung')}</span><div class="starpick" id="stars">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-star="${n}" aria-label="${tn(n, '{n} Stern', '{n} Sterne')}">★</button>`).join('')}</div></div>
        <label class="field full"><span>${t('Notizen')}</span><textarea name="notes" placeholder="${t('Was war besonders?')}">${esc(d.notes)}</textarea></label>
        <div class="field full"><span>${t('Position auf der Karte')}</span>
          <div class="pinmap" id="pinmap"></div>
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:4px">
            <span class="hint" id="pin-hint"></span><div style="flex:1"></div>
            <button type="button" class="btn sm" id="pin-clear">${icon('x')}${t('Pin entfernen')}</button>
          </div>
          <label class="check" id="apply-wrap"><input type="checkbox" name="applyPin">${t('Position für alle Tage an diesem Ort übernehmen')}</label>
        </div>
        <div class="error-text full" id="form-error" hidden></div>
      </form>
      <datalist id="dl-loc">${[...new Set([...topValues('location', 200), ...FTT_RESORTS.map(([n]) => n)])].map((v) => `<option value="${esc(v)}">`).join('')}</datalist>
      <datalist id="dl-cond">${topValues('conditions').map((v) => `<option value="${esc(v)}">`).join('')}</datalist>
      <datalist id="dl-weather">${topValues('weather').map((v) => `<option value="${esc(v)}">`).join('')}</datalist>
      <datalist id="dl-pass">${['FTT', ...topValues('pass')].filter((v, i, a) => a.indexOf(v) === i).map((v) => `<option value="${esc(v)}">`).join('')}</datalist>
    </div>`, {
    onClose: () => { if (existing) openDay(existing.id); else closeDrawer(); },
  });
  const form = el.querySelector('#dayform');
  let type = d.type;
  let rating = d.rating || null;
  let pin = d.coord_source && d.coord_source !== 'approx' && d.lat != null ? { lat: d.lat, lon: d.lon } : null;
  let pinTouched = false;
  const sync = () => {
    el.querySelectorAll('[data-type]').forEach((b) => b.classList.toggle('active', b.dataset.type === type));
    el.querySelectorAll('[data-tour]').forEach((x) => { x.hidden = type !== 'tour'; });
    el.querySelectorAll('[data-resort]').forEach((x) => { x.hidden = type !== 'resort'; });
    el.querySelector('[data-vert-label]').textContent = type === 'tour' ? t('Höhenmeter (Aufstieg)') : t('Höhenmeter (optional)');
    const mode = form.dateMode.value;
    el.querySelectorAll('[data-show]').forEach((x) => { x.hidden = x.dataset.show !== mode; });
    el.querySelector('[data-daycount]').hidden = !(mode !== 'day' || (d.day_count || 1) > 1);
    el.querySelectorAll('[data-star]').forEach((b) => b.classList.toggle('on', rating && Number(b.dataset.star) <= rating));
    const names = new Set(squadNames(form.squad.value).map((n) => n.toLowerCase()));
    el.querySelector('#crew-suggest').innerHTML = [
      ...saved.filter((c) => !names.has(c.toLowerCase())).map((c) => `<button type="button" class="fav" data-crew="${esc(c)}">+ ${esc(c)}</button>`),
      ...pastCrew.filter((c) => !names.has(c.toLowerCase())).map((c) => `<button type="button" data-crew="${esc(c)}">+ ${esc(c)}</button>`),
    ].join('');
    el.querySelector('#pin-hint').textContent = pin ? `${pin.lat.toFixed(5)}, ${pin.lon.toFixed(5)}${d.coord_source === 'track' && !pinTouched ? ` · ${t('vom GPS-Track')}` : ''}` : d.coord_source === 'approx' ? t('Ungefähre Position aus dem Ortsnamen – klick auf die Karte für den genauen Punkt') : t('Klick auf die Karte, um den Ort zu markieren');
    el.querySelector('#apply-wrap').hidden = !(pin && pinTouched && form.location.value.trim());
    picker?.refreshIcon();
  };
  form.dateMode.value = dateMode;
  el.querySelectorAll('[data-type]').forEach((b) => b.addEventListener('click', () => { type = b.dataset.type; sync(); }));
  form.dateMode.addEventListener('change', sync);
  form.squad.addEventListener('input', sync);
  form.location.addEventListener('input', sync);
  el.querySelector('#ftt-pick').addEventListener('change', (e) => {
    const v = e.target.value;
    if (!v) return;
    form.location.value = v;
    if (!form.pass.value.trim()) form.pass.value = 'FTT';
    e.target.value = '';
    sync();
  });
  // typing an FTT resort's name also fills in the pass, if it's still empty
  form.location.addEventListener('change', () => {
    if (type === 'resort' && fttNames.has(form.location.value.trim().toLowerCase()) && !form.pass.value.trim()) form.pass.value = 'FTT';
  });
  el.querySelector('#crew-suggest').addEventListener('click', (e) => {
    const b = e.target.closest('[data-crew]');
    if (!b) return;
    const cur = form.squad.value.trim();
    form.squad.value = cur ? `${cur.replace(/[,\s]+$/, '')}, ${b.dataset.crew}` : b.dataset.crew;
    sync();
  });
  el.querySelector('#stars').addEventListener('click', (e) => {
    const b = e.target.closest('[data-star]');
    if (!b) return;
    const n = Number(b.dataset.star);
    rating = rating === n ? null : n;
    sync();
  });
  const picker = mountPinPicker(el.querySelector('#pinmap'), {
    lat: d.lat, lon: d.lon, approx: d.coord_source === 'approx', type: () => type,
    onChange: (ll) => { pin = ll ? { lat: ll.lat, lon: ll.lng } : null; pinTouched = true; sync(); },
  });
  cleanups.push(() => picker.destroy());
  el.querySelector('#pin-clear').addEventListener('click', () => picker.clear());
  sync();

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = el.querySelector('#form-error');
    err.hidden = true;
    const mode = form.dateMode.value;
    const body = {
      type,
      date: mode === 'day' ? form.date_day.value : mode === 'month' ? form.date_month.value : null,
      season: form.season.value,
      location: form.location.value,
      conditions: form.conditions.value,
      weather: form.weather.value,
      squad: form.squad.value,
      avy: type === 'tour' ? form.avy.value : null,
      vertical_m: form.vertical_m.value === '' ? null : Number(form.vertical_m.value),
      pass: type === 'resort' ? form.pass.value : null,
      ticket_price: type === 'resort' ? form.ticket_price.value : null,
      day_count: mode === 'day' && (d.day_count || 1) <= 1 ? 1 : Number(form.day_count.value || 1),
      rating,
      notes: form.notes.value,
    };
    if (mode === 'day' && !body.date) { err.textContent = t('Bitte wähl ein Datum.'); err.hidden = false; return; }
    if (mode === 'month' && !body.date) { err.textContent = t('Bitte wähl einen Monat.'); err.hidden = false; return; }
    if (pinTouched) {
      body.lat = pin ? pin.lat : null;
      body.lon = pin ? pin.lon : null;
      body.applyPinToSameLocation = !!(pin && form.applyPin.checked);
    } else if (!pin && body.location.trim()) {
      // reuse a position the user set (or a track gave) for the same place
      const same = App.days.find((x) => x.id !== d.id && x.lat != null && (x.coord_source === 'manual' || x.coord_source === 'track') && x.location.trim().toLowerCase() === body.location.trim().toLowerCase());
      if (same) { body.lat = same.lat; body.lon = same.lon; }
    }
    try {
      const saved = existing ? await Api.put(`/api/days/${existing.id}`, body) : await Api.post('/api/days', body);
      if (body.applyPinToSameLocation) await loadDays();
      else {
        const i = App.days.findIndex((x) => x.id === saved.id);
        if (i >= 0) App.days[i] = saved; else App.days.push(saved);
      }
      closeDrawer(true);
      toast(existing ? t('Gespeichert') : t('Skitag eingetragen'));
      if (!existing && saved.season !== activeSeason() && activeSeason() !== 'all') { App.season = saved.season; localStorage.setItem(SEASON_KEY, saved.season); }
      renderView(App.view === 'day' ? 'days' : App.view);
      location.hash = `#/day/${saved.id}`;
      if (location.hash === `#/day/${saved.id}`) openDay(saved.id);
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  });
}

/* ---------------- overview map ---------------- */
function viewMap(main) {
  const season = activeSeason();
  const state = { types: new Set(['resort', 'tour']), tracks: true, pins: true };
  main.innerHTML = `<div class="mapwrap"><div id="bigmap"></div>
    <aside class="map-panel" id="mappanel">
      <div style="display:flex;align-items:center;gap:8px"><h2 style="flex:1">${t('Karte')}</h2><button class="btn sm ghost map-toggle" id="mp-toggle" title="${t('Ein-/ausklappen')}" aria-label="${t('Ein-/ausklappen')}">${icon('layers')}</button></div>
      <div class="collapsible">
        <div class="muted small" id="mp-sum"></div>
        ${seasonBar()}
        <div class="row"><label class="check"><input type="checkbox" data-t="resort" checked><i class="swatch resort"></i>${t('Pistentage')}</label></div>
        <div class="row"><label class="check"><input type="checkbox" data-t="tour" checked><i class="swatch tour"></i>${t('Skitouren')}</label></div>
        <div class="row"><label class="check"><input type="checkbox" data-l="tracks" checked>${icon('route').replace('<svg', '<svg width="15" height="15"')}${t('GPS-Tracks')}</label><label class="check"><input type="checkbox" data-l="pins" checked>${icon('pin').replace('<svg', '<svg width="15" height="15"')}${t('Orte')}</label></div>
        <div class="list" id="mp-list"></div>
      </div>
    </aside></div>`;
  wireSeasonBar(main);
  main.querySelector('#mp-toggle').addEventListener('click', () => main.querySelector('#mappanel').classList.toggle('collapsed'));
  if (window.innerWidth <= 860) main.querySelector('#mappanel').classList.add('collapsed');
  let previews = [];
  const draw = () => {
    const days = daysIn(season).filter((d) => state.types.has(d.type));
    const withPos = days.filter((d) => d.lat != null);
    const ids = new Set(days.map((d) => d.id));
    const pv = previews.filter((p) => ids.has(p.day_id));
    BigMap.mount(main.querySelector('#bigmap'), state.pins ? days : [], { previews: state.tracks ? pv : [] });
    const missing = days.filter((d) => d.lat == null).length;
    main.querySelector('#mp-sum').textContent = `${t('{shown} von {total} Einträgen auf der Karte', { shown: withPos.length, total: days.length })} · ${tn(pv.length, '{n} Track', '{n} Tracks')}${missing ? ` · ${t('{n} ohne Position', { n: missing })}` : ''}`;
    const places = computeStats(withPos).places.slice(0, 12);
    main.querySelector('#mp-list').innerHTML = places.map((p, i) => `<a href="#" data-i="${i}"><i class="swatch ${p.tour > p.resort ? 'tour' : 'resort'}"></i><span class="grow">${esc(p.name)}</span><span class="muted num">${p.resort + p.tour}</span></a>`).join('');
    main.querySelectorAll('#mp-list a').forEach((a) => a.addEventListener('click', (e) => {
      e.preventDefault();
      const p = places[Number(a.dataset.i)];
      const d = p.days.find((x) => x.lat != null);
      if (d) BigMap.flyTo(d.lat, d.lon);
      if (window.innerWidth <= 860) main.querySelector('#mappanel').classList.add('collapsed');
    }));
  };
  main.querySelectorAll('[data-t]').forEach((c) => c.addEventListener('change', () => { if (c.checked) state.types.add(c.dataset.t); else state.types.delete(c.dataset.t); draw(); }));
  main.querySelectorAll('[data-l]').forEach((c) => c.addEventListener('change', () => { state[c.dataset.l] = c.checked; draw(); }));
  App.cleanup.push(() => BigMap.destroy());
  draw();
  Api.get('/api/tracks/previews').then((p) => { previews = p; if (App.view === 'map') draw(); }).catch((e) => toast(e.message, true));
}

/* ---------------- import ---------------- */
async function uploadTrack(file) {
  const buf = await file.arrayBuffer();
  return Api.post(`/api/tracks?filename=${encodeURIComponent(file.name)}&tz=${new Date().getTimezoneOffset()}`, buf, { headers: { 'Content-Type': 'application/octet-stream' } });
}

/** Nearest known place (from days with a position) within maxKm. */
function nearestPlace(lat, lon, maxKm = 4) {
  let best = null;
  for (const d of App.days) {
    if (d.lat == null || !d.location) continue;
    const dy = (d.lat - lat) * 111.2;
    const dx = (d.lon - lon) * 111.2 * Math.cos((lat * Math.PI) / 180);
    const km = Math.hypot(dx, dy);
    if (km <= maxKm && (!best || km < best.km || (km === best.km && d.coord_source !== 'approx'))) best = { km, name: d.location };
  }
  return best?.name || null;
}

function viewImport(main) {
  main.innerHTML = `
    <div class="page-head"><h1>${t('Import')}</h1></div>
    <div class="grid cols-2">
      <section class="card">
        <div class="card-head"><div><h2>${t('GPS-Tracks von der Uhr')}</h2><div class="card-sub">${t('.fit (Garmin, Coros, Suunto, Wahoo …) oder .gpx – auch mehrere auf einmal')}</div></div></div>
        <label class="dropzone" id="track-drop">${icon('route')}<div>${t('<b>Dateien hierher ziehen</b> oder klicken')}</div><div class="small">${t('Jeder Track wird einem Skitag zugeordnet – bestehend oder neu')}</div>
          <input type="file" id="track-input" accept=".fit,.gpx" multiple hidden></label>
        <div id="track-items"></div>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>${t('Excel-Tabelle')}</h2><div class="card-sub">${t('„Ski Season Stats“ – ein Blatt pro Saison (z. B. „2025-2026 …“)')}</div></div><div class="spacer"></div><button class="btn sm" id="xlsx-template" data-tip="${esc(t('Leere Tabelle für die aktuelle Saison – mit Datumsprüfung und Auswahllisten für FTT-Skigebiete, deine Crew und die Lawinenwarnstufe'))}">${icon('download')}${t('Leere Vorlage')}</button></div>
        <label class="dropzone" id="xlsx-drop">${icon('file')}<div>${t('<b>.xlsx auswählen</b> oder hierher ziehen')}</div><div class="small">${t('Du siehst zuerst eine Vorschau – erst dann wird importiert')}</div>
          <input type="file" id="xlsx-input" accept=".xlsx" hidden></label>
        <div id="xlsx-result"></div>
        <p class="muted small" style="margin:14px 0 0">${t('Erneut importieren ist sicher: frühere Excel-Einträge werden ersetzt – außer solche, die du in der App bearbeitet oder mit einem Track verknüpft hast.')}</p>
      </section>
    </div>
    <footer class="app-foot">${versionText()}</footer>`;

  // drag & drop for both zones
  main.querySelector('#xlsx-template').addEventListener('click', async () => {
    try {
      const start = seasonStart(currentSeason());
      const res = await Api.req('GET', `/api/import/template?season=${start}&lang=${LANG}`, undefined, { raw: true });
      saveBlob(await res.blob(), `${t('Ski-Season-Stats-Vorlage')}-${start}-${start + 1}.xlsx`);
    } catch (e) { toast(e.message, true); }
  });
  for (const [zoneId, inputId, handler] of [['track-drop', 'track-input', handleTracks], ['xlsx-drop', 'xlsx-input', (fs) => handleXlsx(fs[0])]]) {
    const zone = main.querySelector(`#${zoneId}`);
    const input = main.querySelector(`#${inputId}`);
    input.addEventListener('change', () => { if (input.files.length) handler([...input.files]); input.value = ''; });
    zone.addEventListener('dragover', (e) => { e.preventDefault(); zone.classList.add('over'); });
    zone.addEventListener('dragleave', () => zone.classList.remove('over'));
    zone.addEventListener('drop', (e) => { e.preventDefault(); zone.classList.remove('over'); if (e.dataTransfer.files.length) handler([...e.dataTransfer.files]); });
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
    const guess = nearestPlace(tr.summit_lat ?? tr.start_lat, tr.summit_lon ?? tr.start_lon) || nearestPlace(tr.start_lat, tr.start_lon) || tr.name || '';
    const best = matches.find((m) => m.type === tr.suggested_type && !m.track_count) || matches.find((m) => !m.track_count) || null;
    item.innerHTML = `${trackPreviewSvg(tr.preview, tr.suggested_type === 'tour' ? 'var(--tour)' : 'var(--resort)')}
      <div style="min-width:0">
        <h3>${esc(tr.name || tr.filename)}</h3>
        <div class="kv"><span>${esc(date)}${tr.start_time ? `, ${new Date(tr.start_time).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })}` : ''}</span>
          <span>↑ <b>${fmtInt(tr.ascent_m)}</b> ${t('hm')}</span><span>↓ <b>${fmtInt(tr.descent_m)}</b> ${t('hm')}</span><span><b>${fmtKm(tr.distance_m)}</b> km</span><span><b>${fmtDuration(tr.duration_s)}</b></span>${tr.max_ele ? `<span>max <b>${fmtInt(tr.max_ele)}</b> m</span>` : ''}</div>
        <div class="kv" style="margin-top:4px"><span>${t('Sieht aus wie:')} <b>${typeLabel(tr.suggested_type)}</b>${tr.climb_rate ? ` (${t('Aufstieg')} ${fmtInt(tr.climb_rate)} ${t('hm/h')})` : ''}</span>${tr.sport ? `<span>${t('Uhr: {sport}', { sport: esc(tr.sport) })}</span>` : ''}</div>
        ${duplicateOfDay ? `<p class="small" style="color:var(--warn);margin:6px 0 0">${t('Diese Datei wurde schon einmal importiert – <a href="#/day/{id}">zum Skitag</a>.', { id: duplicateOfDay })}</p>` : ''}
        <div class="chosen">
          ${matches.map((m) => `<label class="opt"><input type="radio" name="t${tr.id}" value="${m.id}" ${best && best.id === m.id ? 'checked' : ''}><span>${t('An <b>{name}</b> anhängen', { name: esc(m.location || typeLabel(m.type)) })} <span class="badge ${m.type}">${typeLabel(m.type)}</span>${m.track_count ? ` <span class="muted small">${t('(hat schon einen Track)')}</span>` : ''}</span></label>`).join('')}
          <label class="opt"><input type="radio" name="t${tr.id}" value="new" ${best ? '' : 'checked'}><span>${t('Neuer Skitag am {date}', { date: esc(tr.local_date ? parseYMD(tr.local_date).toLocaleDateString(LOCALE) : '–') })}</span></label>
          <div class="newday" data-new>
            <select data-type><option value="tour" ${tr.suggested_type === 'tour' ? 'selected' : ''}>${t('Skitour')}</option><option value="resort" ${tr.suggested_type === 'resort' ? 'selected' : ''}>${t('Piste')}</option></select>
            <input data-loc list="dl-imp-loc" placeholder="${t('Ort')}" value="${esc(guess)}" style="background:var(--surface);border:1px solid var(--border);border-radius:9px;padding:7px 10px">
          </div>
          <div style="display:flex;gap:8px;margin-top:4px"><button class="btn primary sm" data-save>${t('Speichern')}</button></div>
        </div>
      </div>`;
    if (!document.getElementById('dl-imp-loc')) {
      const dl = document.createElement('datalist');
      dl.id = 'dl-imp-loc';
      dl.innerHTML = topValues('location', 200).map((v) => `<option value="${esc(v)}">`).join('');
      main.appendChild(dl);
    }
    const syncNew = () => { item.querySelector('[data-new]').hidden = item.querySelector(`input[name="t${tr.id}"]:checked`)?.value !== 'new'; };
    item.querySelectorAll(`input[name="t${tr.id}"]`).forEach((r) => r.addEventListener('change', syncNew));
    syncNew();
    item.querySelector('[data-save]').addEventListener('click', async (e) => {
      const choice = item.querySelector(`input[name="t${tr.id}"]:checked`).value;
      e.target.disabled = true;
      try {
        const body = choice === 'new'
          ? { day: { type: item.querySelector('[data-type]').value, location: item.querySelector('[data-loc]').value } }
          : { dayId: Number(choice) };
        const day = await Api.post(`/api/tracks/${tr.id}/attach`, body);
        const i = App.days.findIndex((x) => x.id === day.id);
        if (i >= 0) App.days[i] = day; else App.days.push(day);
        item.querySelector('.chosen').innerHTML = `<p class="ok" style="margin:8px 0 4px">✓ ${t('Gespeichert bei „{name}“', { name: esc(day.location || typeLabel(day.type)) })}</p><div><a class="btn sm" href="#/day/${day.id}">${icon('map')}${t('Skitag öffnen')}</a></div>`;
      } catch (ex) { toast(ex.message, true); e.target.disabled = false; }
    });
  }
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

/* ---------------- settings ---------------- */
function viewSettings(main) {
  const isAdmin = App.user.role === 'admin';
  main.innerHTML = `
    <div class="page-head"><h1>${t('Mehr')}</h1></div>
    <div class="settings grid">
      <section class="card">
        <div class="card-head"><div><h2>${t('Konto')}</h2><div class="card-sub">${t('Angemeldet als <b>{user}</b>', { user: esc(App.user.username) })}${isAdmin ? ` · ${t('Admin')}` : ''}</div></div><div class="spacer"></div><button class="btn sm" id="logout">${icon('logout')}${t('Abmelden')}</button></div>
        <form id="pw-form" class="form">
          <label class="field"><span>${t('Aktuelles Passwort')}</span><input type="password" name="cur" autocomplete="current-password" required></label>
          <label class="field"><span>${t('Neues Passwort')}</span><input type="password" name="new" autocomplete="new-password" minlength="8" required></label>
          <div class="full" style="display:flex;gap:10px;align-items:center"><button class="btn" type="submit">${t('Passwort ändern')}</button><span class="error-text" id="pw-error" hidden></span></div>
        </form>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>Sprache / Language</h2><div class="card-sub">${t('Gilt für diesen Browser')}</div></div></div>
        <div class="seg" id="lang-seg" role="group" aria-label="Sprache / Language">
          <button type="button" data-lang="de" lang="de" class="${LANG === 'de' ? 'active' : ''}" aria-pressed="${LANG === 'de'}">Deutsch</button>
          <button type="button" data-lang="en" lang="en" class="${LANG === 'en' ? 'active' : ''}" aria-pressed="${LANG === 'en'}">English</button>
        </div>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>${t('Deine Daten')}</h2><div class="card-sub">${tn(App.days.length, '{n} Eintrag', '{n} Einträge')} · ${tn(App.days.reduce((a, d) => a + d.tracks.length, 0), '{n} Track', '{n} Tracks')}</div></div></div>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          <button class="btn" id="exp-csv">${icon('download')}${t('Tabelle (CSV für Excel)')}</button>
          <button class="btn" id="exp-json">${icon('download')}${t('Komplett-Export (JSON, mit Tracks)')}</button>
        </div>
      </section>
      <section class="card">
        <div class="card-head"><div><h2>${t('Meine Crew')}</h2><div class="card-sub">${t('Familie & Freunde – im Formular mit einem Klick als Crew eintragen, in der Excel-Vorlage als Auswahlliste')}</div></div></div>
        <div class="crewlist" id="crew-list"></div>
        <form id="crew-form" class="crew-add"><input name="name" maxlength="60" placeholder="${t('Name, z. B. Anna')}" required><button class="btn" type="submit">${icon('plus')}${t('Hinzufügen')}</button></form>
        <div class="suggest" id="crew-from-days" style="margin-top:10px"></div>
      </section>
      ${isAdmin ? `<section class="card">
        <div class="card-head"><div><h2>${t('Benutzer')}</h2><div class="card-sub">${t('Jedes Konto führt sein eigenes Ski-Tagebuch')}</div></div></div>
        <div id="users"></div>
        <form id="user-form" class="form" style="margin-top:14px">
          <label class="field"><span>${t('Benutzername')}</span><input name="username" required></label>
          <label class="field"><span>${t('Passwort')}</span><input name="password" type="password" minlength="8" autocomplete="new-password" required></label>
          <label class="check"><input type="checkbox" name="admin">${t('Admin')}</label>
          <div class="full" style="display:flex;gap:10px;align-items:center"><button class="btn" type="submit">${icon('plus')}${t('Konto anlegen')}</button><span class="error-text" id="user-error" hidden></span></div>
        </form>
      </section>` : ''}
      ${isAdmin ? `<section class="card">
        <div class="card-head"><div><h2>${t('Backups')}</h2><div class="card-sub">${t('Sicherung aller Konten, Skitage und Tracks auf einen eigenen Speicher')}</div></div></div>
        <div id="backups"><p class="muted small" style="margin:0">${t('Lädt …')}</p></div>
      </section>` : ''}
      <section class="card"><div class="card-head"><div><h2>${t('Über')}</h2></div></div>
        <p class="small muted" style="margin:0">${versionText()}. ${t('Karten: OpenTopoMap, basemap.at, Esri, OpenStreetMap, OpenSnowMap – die Kacheln lädt dein Browser direkt bei den Anbietern. Positionen aus Ortsnamen sind ungefähr.')}</p>
      </section>
    </div>`;
  main.querySelectorAll('#lang-seg [data-lang]').forEach((b) => b.addEventListener('click', () => { if (b.dataset.lang !== LANG) setLang(b.dataset.lang); }));
  main.querySelector('#logout').addEventListener('click', async () => {
    try { await Api.post('/api/auth/logout'); } catch { /* token may be gone already */ }
    Api.setToken(null);
    App.user = null;
    location.hash = '';
    showLogin();
  });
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
      ? crew.map((c) => `<span class="crewchip">${icon('users')}${esc(c.name)}<button type="button" data-crew-del="${c.id}" aria-label="${esc(t('{name} entfernen', { name: c.name }))}" title="${t('Entfernen')}">${icon('x')}</button></span>`).join('')
      : `<p class="muted small" style="margin:0">${t('Noch niemand gespeichert.')}</p>`;
    const have = new Set(crew.map((c) => c.name.toLowerCase()));
    const fromDays = computeStats(App.days).crew.map((c) => c.name).filter((n) => !have.has(n.toLowerCase()) && !/[,&/+]/.test(n)).slice(0, 12);
    main.querySelector('#crew-from-days').innerHTML = fromDays.length
      ? `<span class="small muted" style="align-self:center">${t('Aus deinen Skitagen:')}</span>${fromDays.map((n) => `<button type="button" data-crew-add="${esc(n)}">+ ${esc(n)}</button>`).join('')}`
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
    try { App.crew = await Api.del(`/api/crew/${b.dataset.crewDel}`); drawCrew(); } catch (ex) { toast(ex.message, true); }
  });
  drawCrew();
  main.querySelector('#exp-json').addEventListener('click', async () => {
    try {
      const res = await Api.req('GET', '/api/import/export', undefined, { raw: true });
      saveBlob(await res.blob(), `ski-season-stats-${ymd(new Date())}.json`);
    } catch (e) { toast(e.message, true); }
  });
  if (isAdmin) mountBackups(main.querySelector('#backups'));
  if (isAdmin) {
    const drawUsers = async () => {
      const users = await Api.get('/api/users');
      main.querySelector('#users').innerHTML = users.map((u) => `<div class="userrow"><span class="grow"><b>${esc(u.username)}</b> <span class="muted small">${u.role === 'admin' ? `${t('Admin')} · ` : ''}${tn(u.days, '{n} Eintrag', '{n} Einträge')}</span></span>
        <button class="btn sm" data-reset="${u.id}" data-name="${esc(u.username)}">${t('Passwort setzen')}</button>
        ${u.id === App.user.id ? '' : `<button class="btn sm danger" data-del="${u.id}" data-name="${esc(u.username)}">${icon('trash')}</button>`}</div>`).join('');
      main.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
        if (!(await confirmDialog(t('Konto löschen?'), t('{name} und alle Skitage und Tracks dieses Kontos werden gelöscht.', { name: b.dataset.name }), t('Löschen')))) return;
        try { await Api.del(`/api/users/${b.dataset.del}`); drawUsers(); } catch (e) { toast(e.message, true); }
      }));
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
        await Api.post('/api/users', { username: f.username.value, password: f.password.value, role: f.admin.checked ? 'admin' : 'user' });
        f.reset();
        drawUsers();
        toast(t('Konto angelegt'));
      } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    });
  }
}

/** CSV for Excel: German uses ";" and a decimal comma (Excel's default in German
    locales), English "," and a decimal point. Both start with a BOM. */
function exportCsv() {
  const sep = LANG === 'de' ? ';' : ',';
  const dec = (s) => (LANG === 'de' ? s.replace('.', ',') : s);
  const cols = [
    [t('Saison'), 'season'], [t('Datum'), 'date'], [t('Typ'), (d) => typeLabel(d.type)], [t('Ort'), 'location'], [t('Bedingungen'), 'conditions'],
    [t('Wetter'), 'weather'], [t('Crew'), 'squad'], [t('Lawinenwarnstufe'), 'avy'], [t('Höhenmeter'), 'vertical_m'], [t('Tage'), 'day_count'],
    [t('Pass'), 'pass'], [t('Preis'), 'ticket_price'], [t('Bewertung'), 'rating'], [t('Notizen'), 'notes'], [t('Breite'), 'lat'], [t('Länge'), 'lon'],
    [t('Track-Distanz km'), (d) => (d.tracks.length ? dec((d.tracks.reduce((a, tr) => a + (tr.distance_m || 0), 0) / 1000).toFixed(1)) : '')],
    [t('Track-Aufstieg hm'), (d) => (d.tracks.length ? d.tracks.reduce((a, tr) => a + (tr.ascent_m || 0), 0) : '')],
  ];
  const quote = new RegExp(`[${sep}"\n]`);
  const cell = (v) => {
    const s = v === null || v === undefined ? '' : String(v);
    return quote.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [...App.days].sort(byDateDesc).reverse().map((d) => cols.map(([, k]) => cell(typeof k === 'function' ? k(d) : d[k])).join(sep));
  const csv = `\ufeff${cols.map((c) => cell(c[0])).join(sep)}\n${rows.join('\n')}\n`;
  saveBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), `ski-season-stats-${ymd(new Date())}.csv`);
}

boot();
