/* Training (#/training): status, fitness/fatigue/form, load, focus, zones,
   VO2max, goals and the heart-rate profile. The numbers come from
   GET /api/training (src/training.js); this file only draws them.
   Loaded before app.js; uses its globals (App, openDrawer …) at runtime. */
'use strict';

const TR_RANGE_KEY = 'odd_tr_range';
const TR_RANGES = [['3m', 91], ['6m', 182], ['1y', 365], ['all', Infinity]];

const TR_STATUS = {
  productive: { tone: 'good', icon: 'up', label: () => t('Produktiv'), text: () => t('Deine Fitness steigt und die Last passt dazu. Weiter so – und plan Erholung ein.') },
  peaking: { tone: 'good', icon: 'peak', label: () => t('Topform'), text: () => t('Hohe Fitness, wenig Ermüdung: ideal für ein großes Ziel oder einen Wettkampf.') },
  maintaining: { tone: '', icon: 'route', label: () => t('Erhaltend'), text: () => t('Deine Last hält die Fitness. Für mehr Fitness die Wochenlast langsam steigern.') },
  recovery: { tone: '', icon: 'heart', label: () => t('Erholung'), text: () => t('Weniger Last lässt deinen Körper erholen – gut nach einem harten Block.') },
  overreaching: { tone: 'danger', icon: 'alert', label: () => t('Überlastet'), text: () => t('Die Last der letzten Tage liegt weit über dem, was du gewohnt bist. Plan Ruhetage ein.') },
  detraining: { tone: 'warn', icon: 'down', label: () => t('Abbauend'), text: () => t('Seit einiger Zeit weniger Last als gewohnt – deine Fitness sinkt.') },
  none: { tone: '', icon: 'clock', label: () => t('Noch kein Status'), text: () => t('Trag ein paar Aktivitäten mit Datum und Dauer ein – ab etwa zwei Wochen gibt es einen Status.') },
};
const TR_FORM = {
  transition: () => t('Übergang'), fresh: () => t('Frisch'), neutral: () => t('Neutral'), optimal: () => t('Aufbau'), overload: () => t('Hohes Risiko'),
};
const TR_METRICS = {
  days: { label: () => t('Tage'), unit: () => t('Tage'), fmt: fmtInt },
  activities: { label: () => t('Aktivitäten'), unit: () => t('Aktivitäten'), fmt: fmtInt },
  hours: { label: () => t('Stunden'), unit: () => 'h', fmt: (v) => fmtNum(v) },
  km: { label: () => t('Kilometer'), unit: () => 'km', fmt: (v) => fmtNum(v) },
  vertical: { label: () => t('Höhenmeter'), unit: () => 'hm', fmt: fmtInt },
  load: { label: () => t('Trainingslast'), unit: () => '', fmt: fmtInt },
  airtime: { label: () => t('Flugzeit (h)'), unit: () => 'h', fmt: (v) => fmtNum(v) },
};
const TR_PERIODS = {
  week: () => t('pro Woche'), month: () => t('pro Monat'), year: () => t('pro Jahr'), season: () => t('pro Saison'), custom: () => t('im Zeitraum'),
};
const GOAL_PRESETS = [
  { metric: 'activities', period: 'week', target: 3 },
  { metric: 'hours', period: 'week', target: 5 },
  { metric: 'vertical', period: 'month', target: 10000 },
  { metric: 'days', period: 'season', target: 50, sport: 'ski' },
  { metric: 'vertical', period: 'year', target: 100000 },
  { metric: 'airtime', period: 'year', target: 30, sport: 'paragliding' },
  { metric: 'km', period: 'month', target: 100, sport: 'running' },
];
const fmtNum = (v) => new Intl.NumberFormat(LOCALE, { maximumFractionDigits: v < 100 ? 1 : 0 }).format(v || 0);
const signed = (v) => `${v > 0 ? '+' : v < 0 ? '−' : '±'}${fmtNum(Math.abs(v))}`;
const fmtRace = (s) => { const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const x = s % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };

function goalTitle(g) {
  if (g.title) return g.title;
  const M = TR_METRICS[g.metric];
  const what = g.sport ? (g.type ? typeLabel(g.sport, g.type) : sportLabel(g.sport)) : '';
  return `${M.fmt(g.target)} ${M.unit()}${g.metric === 'load' ? M.label() : ''}${what ? ` ${what}` : ''} ${TR_PERIODS[g.period]()}`.replace(/\s+/g, ' ').trim();
}

async function viewTraining(main) {
  main.innerHTML = `<div class="page-head"><h1>${t('Training')}</h1></div><p class="muted">${t('Lädt …')}</p>`;
  let data;
  try {
    data = await Api.get(`/api/training?tz=${new Date().getTimezoneOffset()}`);
  } catch (err) {
    main.innerHTML = `<div class="page-head"><h1>${t('Training')}</h1></div><p class="error-text">${esc(err.message)}</p>`;
    return;
  }
  if (App.view !== 'training') return;
  App.training = data;
  renderTraining(main, data);
}

function renderTraining(main, D) {
  const c = D.current;
  const st = TR_STATUS[c.status] || TR_STATUS.none;
  const range = localStorage.getItem(TR_RANGE_KEY) || '6m';
  const weekTarget = D.profile.saved?.weekly_load_target;
  const hasData = D.coverage.activities > 0;
  const vo2 = D.vo2max;

  const tiles = [
    tile('chart', t('Fitness'), fmtInt(c.fitness), t('{d} in 7 Tagen', { d: signed(c.ramp) })),
    tile('flame', t('Ermüdung'), fmtInt(c.fatigue), t('Last 7 Tage: {n}', { n: fmtInt(c.load7) })),
    tile('sun', t('Form'), signed(Math.round(c.form)), TR_FORM[c.formZone](), true),
    tile('clock', t('Erholung'), c.recoveryH ? `${c.recoveryH} h` : t('erholt'), c.daysSince == null ? '' : c.daysSince === 0 ? t('heute trainiert') : tn(c.daysSince, 'letzte Aktivität vor {n} Tag', 'letzte Aktivität vor {n} Tagen'), true),
    tile('heart', 'VO2max', vo2.value ? fmt1(vo2.value) : '–', vo2.value ? (vo2.fitnessAge ? t('Fitnessalter {n}', { n: vo2.fitnessAge }) : vo2.source === 'run' ? t('aus Läufen') : t('aus Wanderungen')) : t('braucht Läufe mit Puls'), !vo2.value),
    tile('calendar', t('Aktive Wochen'), fmtInt(D.activeWeeks), t('in Folge'), false),
  ];

  main.innerHTML = `
    <div class="page-head"><h1>${t('Training')}</h1><div class="spacer"></div>
      <button class="btn sm" id="tr-profile">${icon('heart')}${t('Pulsprofil')}</button>
      <button class="btn sm primary" id="tr-add-goal">${icon('plus')}${t('Neues Ziel')}</button>
    </div>
    ${!hasData ? `<div class="card empty-state"><h2>${t('Noch keine Trainingsdaten')}</h2><p>${t('Trag Tage mit Dauer ein oder importier Tracks – dann berechnet die App Trainingslast, Fitness und Form.')}</p></div>` : `
    <section class="hero tr-hero">
      ${ridgeSvg()}
      <div class="hero-content">
        <div class="tr-status">
          <div class="hero-label">${t('Trainingsstatus')}</div>
          <div class="tr-status-word tone-${st.tone || 'none'}">${icon(st.icon)}${st.label()}</div>
          <p class="tr-status-text">${st.text()}</p>
        </div>
        <div class="tr-gauges">
          <div class="tr-gauge">
            <div class="tr-gauge-head"><span>${t('Belastungsverhältnis')}</span><b>${c.acwr == null ? '–' : fmt1(c.acwr)}</b></div>
            ${rangeMeter(c.acwr ?? null, { min: 0, max: 2, ranges: [{ to: 0.8, label: t('Niedrig') }, { to: 1.3, label: t('Optimal'), tone: 'good' }, { to: 1.5, label: t('Hoch'), tone: 'warn' }, { to: Infinity, label: t('Sehr hoch'), tone: 'danger' }] })}
            <div class="tr-gauge-foot">${t('Akute Last (7 Tage) im Verhältnis zur gewohnten (42 Tage)')}</div>
          </div>
          <div class="tr-gauge">
            <div class="tr-gauge-head"><span>${t('Last der letzten 7 Tage')}</span><b>${fmtInt(c.load7)}${weekTarget ? ` / ${fmtInt(weekTarget)}` : ''}</b></div>
            ${rangeMeter(c.load7, { min: 0, max: Math.max(c.suggestion.weekHigh * 1.4, c.load7 * 1.1, 50), fmt: fmtInt, ranges: [{ to: c.suggestion.weekLow, label: t('Erhaltend') }, { to: c.suggestion.weekHigh, label: t('Aufbauend'), tone: 'good' }, { to: Infinity, label: t('Darüber'), tone: 'warn' }] })}
            <div class="tr-gauge-foot">${t('Für steigende Fitness: {lo}–{hi} pro Woche', { lo: fmtInt(c.suggestion.weekLow), hi: fmtInt(c.suggestion.weekHigh) })}</div>
          </div>
        </div>
      </div>
    </section>
    <section class="tiles">${tiles.join('')}</section>

    <section class="card" style="margin-bottom:16px">
      <div class="card-head"><div><h2>${t('Fitness & Form')}</h2><div class="card-sub">${t('Fitness = Last der letzten 42 Tage, Ermüdung = der letzten 7 Tage, Form = Fitness − Ermüdung')}</div></div><div class="spacer"></div>
        <div class="seg" id="tr-range">${TR_RANGES.map(([k]) => `<button type="button" data-r="${k}" class="${k === range ? 'active' : ''}">${{ '3m': t('3 M'), '6m': t('6 M'), '1y': t('1 J'), all: t('Alles') }[k]}</button>`).join('')}</div></div>
      <div id="c-fitness"></div>
      <div class="small muted" style="font-weight:600;margin-top:14px">${t('Form')}</div>
      <div id="c-form"></div>
    </section>

    <div class="grid cols-2" style="margin-bottom:16px">
      <section class="card"><div class="card-head"><div><h2>${t('Trainingslast pro Woche')}</h2><div class="card-sub">${t('Nach Sportart · 100 ≈ eine Stunde an der Schwelle')}</div></div></div><div id="c-weeks"></div></section>
      <section class="card"><div class="card-head"><div><h2>${t('Belastungsfokus')}</h2><div class="card-sub">${t('Last der letzten 4 Wochen nach Intensität')}</div></div></div><div id="c-focus"></div></section>
    </div>

    <div class="grid cols-3" style="margin-bottom:16px">
      <section class="card"><div class="card-head"><div><h2>${t('Letzte 4 Wochen')}</h2><div class="card-sub">${t('im Vergleich zu den 4 Wochen davor')}</div></div></div><div id="c-compare"></div></section>
      <section class="card"><div class="card-head"><div><h2>${t('Sportarten')}</h2><div class="card-sub">${t('Anteil an der Last, letzte 4 Wochen')}</div></div></div><div id="c-mix"></div></section>
      <section class="card"><div class="card-head"><div><h2>${t('Pulszonen')}</h2><div class="card-sub">${t('Zeit pro Zone, letzte 4 Wochen')}</div></div></div><div id="c-zones"></div></section>
    </div>`}

    <section class="card" style="margin-bottom:16px" id="goals-card">
      <div class="card-head"><div><h2>${t('Ziele')}</h2><div class="card-sub">${t('Fortschritt, Prognose und Serien')}</div></div><div class="spacer"></div><button class="btn sm" id="tr-add-goal2">${icon('plus')}${t('Neues Ziel')}</button></div>
      <div id="c-goals"></div>
    </section>

    ${hasData ? `<div class="grid cols-2" style="margin-bottom:16px">
      <section class="card"><div class="card-head"><div><h2>VO2max</h2><div class="card-sub">${t('Geschätzt aus Tempo, Steigung und Puls')}</div></div></div><div id="c-vo2"></div></section>
      <section class="card"><div class="card-head"><div><h2>${t('Letzte Aktivitäten')}</h2><div class="card-sub">${t('Trainingslast und Fokus je Aktivität')}</div></div></div><div id="c-recent"></div></section>
    </div>
    <details class="card tr-method"><summary><b>${t('So wird gerechnet')}</b><span class="muted small"> · ${t('{n} von {all} Aktivitäten mit Puls', { n: D.coverage.withHr, all: D.coverage.activities })}</span></summary>
      <ul class="small muted">
        <li>${t('Trainingslast: mit Puls aus der Herzfrequenz (TRIMP nach Banister), sonst aus Dauer × Intensität der Sportart, plus Höhenmeter aus eigener Kraft. 100 ≈ eine Stunde an der Laktatschwelle.')}</li>
        <li>${t('Ohne Dauer nimmt die App eine typische Dauer der Sportart an ({n} Aktivitäten). Einträge mit nur Monat oder ohne Datum zählen nicht ({u}).', { n: D.coverage.typical, u: D.coverage.undated })}</li>
        <li>${t('Fitness und Ermüdung sind gleitende Mittel der täglichen Last über 42 bzw. 7 Tage (wie „Fitness & Frische“ bei Strava, Trainingsstatus bei Garmin).')}</li>
        <li>${t('VO2max: aus gleichmäßigen Abschnitten von Läufen (oder Wanderungen) mit Puls; Laufzeiten nach Jack Daniels. Alles sind Schätzungen, keine Messungen.')}</li>
        <li>${t('Pulswerte: max. {max} ({src}), Ruhe {rest}, Schwelle {lthr}.', { max: D.profile.hrMax, src: { profile: t('Profil'), tracks: t('aus Tracks'), age: t('aus Alter'), default: t('Standard') }[D.profile.sources.hrMax], rest: D.profile.hrRest, lthr: D.profile.lthr })}</li>
      </ul>
    </details>` : ''}
    <footer class="app-foot">${versionText()}</footer>`;

  main.querySelector('#tr-profile').addEventListener('click', () => openTrainingProfile(D));
  main.querySelectorAll('#tr-add-goal, #tr-add-goal2').forEach((b) => b.addEventListener('click', () => openGoalForm(null)));
  renderGoals(main.querySelector('#c-goals'), D);
  if (!hasData) return;

  const charts = [];
  const drawFitness = () => {
    const r = localStorage.getItem(TR_RANGE_KEY) || '6m';
    const days = TR_RANGES.find((x) => x[0] === r)[1];
    const s = D.series.slice(days === Infinity ? 0 : -days);
    const dates = s.map((p) => p.date);
    charts.length = 0;
    charts.push(lineChart(main.querySelector('#c-fitness'), {
      dates, height: 240, fmt: fmtInt,
      series: [
        { key: 'ctl', label: t('Fitness'), color: 'var(--cat-blue)', values: s.map((p) => p.ctl), width: 2.5 },
        { key: 'atl', label: t('Ermüdung'), color: 'var(--cat-aqua)', values: s.map((p) => p.atl) },
      ],
    }));
    charts.push(lineChart(main.querySelector('#c-form'), {
      dates, height: 200, fmt: (v) => signed(Math.round(v)),
      series: [{ key: 'tsb', label: t('Form'), color: 'var(--cat-violet)', values: s.map((p) => p.tsb) }],
      bands: [
        { from: 25, to: Infinity, label: TR_FORM.transition() }, { from: 5, to: 25, label: TR_FORM.fresh() },
        { from: -10, to: 5, label: TR_FORM.neutral() }, { from: -30, to: -10, label: TR_FORM.optimal() },
        { from: -Infinity, to: -30, label: TR_FORM.overload() },
      ],
    }));
  };
  drawFitness();
  main.querySelectorAll('#tr-range [data-r]').forEach((b) => b.addEventListener('click', () => {
    localStorage.setItem(TR_RANGE_KEY, b.dataset.r);
    main.querySelectorAll('#tr-range [data-r]').forEach((x) => x.classList.toggle('active', x === b));
    drawFitness(); drawWeeks();
  }));

  // weekly load by sport
  const drawWeeks = () => {
    const r = localStorage.getItem(TR_RANGE_KEY) || '6m';
    const n = { '3m': 13, '6m': 26, '1y': 52, all: 52 }[r];
    const weeks = D.weeks.slice(-n);
    const sports = SPORTS.map((s) => s.key).filter((k) => weeks.some((w) => w.bySport[k]));
    const box = main.querySelector('#c-weeks');
    const every = Math.ceil(weeks.length / Math.max(3, Math.floor((box.clientWidth || 600) / 64)));
    charts.push(columnChart(main.querySelector('#c-weeks'), {
      categories: weeks.map((w, i) => {
        const d = parseYMD(w.start);
        return { key: w.start, label: (weeks.length - 1 - i) % every ? '' : dayMonth(d.getDate(), d.getMonth()), title: t('Woche ab {date}', { date: dayMonth(d.getDate(), d.getMonth()) }), strong: i === weeks.length - 1 };
      }),
      series: sports.map((k) => ({ key: k, label: sportLabel(k, true), color: sportColor(k), values: weeks.map((w) => w.bySport[k] || 0) })),
      tipTitle: (cat) => cat.title,
      height: 230, totals: 'strong',
    }));
  };
  drawWeeks();
  const onResize = debounce(() => charts.forEach((ch) => ch.redraw()), 150);
  window.addEventListener('resize', onResize);
  App.cleanup.push(() => window.removeEventListener('resize', onResize));

  renderFocus(main.querySelector('#c-focus'), D.focus);
  renderCompare(main.querySelector('#c-compare'), D.last28, D.prev28);
  const mix = Object.entries(D.sportMix).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1]);
  if (mix.length) segBar(main.querySelector('#c-mix'), mix.map(([k, v]) => ({ label: sportLabel(k, true), value: v, color: sportColor(k) })), { unit: t('Last') });
  else main.querySelector('#c-mix').innerHTML = `<p class="muted small">${t('In den letzten 4 Wochen nichts eingetragen.')}</p>`;
  renderZones(main.querySelector('#c-zones'), D);
  renderVo2(main.querySelector('#c-vo2'), D);
  renderRecentLoads(main.querySelector('#c-recent'), D);
}

/** Garmin's three buckets with the ranges a balanced block usually falls in. */
function renderFocus(el, f) {
  const total = f.low + f.high + f.anaerobic;
  if (!total) { el.innerHTML = `<p class="muted small">${t('In den letzten 4 Wochen nichts eingetragen.')}</p>`; return; }
  const rows = [
    { key: 'low', label: t('Niedrig aerob'), hint: t('Grundlage: lang und locker'), lo: 0.4, hi: 0.75, v: f.low },
    { key: 'high', label: t('Hoch aerob'), hint: t('Tempo, Schwelle, lange Anstiege'), lo: 0.2, hi: 0.45, v: f.high },
    { key: 'anaerobic', label: t('Anaerob'), hint: t('Kurz und sehr hart: Intervalle, Sprints'), lo: 0.03, hi: 0.2, v: f.anaerobic },
  ];
  const short = rows.filter((r) => r.v / total < r.lo);
  const verdict = !short.length ? t('Ausgewogen') : t('Zu wenig: {what}', { what: short.map((r) => r.label).join(', ') });
  el.innerHTML = `<div class="tr-focus">${rows.map((r) => {
    const pct = r.v / total;
    return `<div class="tr-focus-row" data-tip="${esc(`<b>${esc(r.label)}</b><div>${esc(r.hint)}</div><div>${fmtInt(r.v)} · ${Math.round(pct * 100)} %</div><div>${t('Ziel: {lo}–{hi} %', { lo: Math.round(r.lo * 100), hi: Math.round(r.hi * 100) })}</div>`)}">
      <div class="tr-focus-head"><span>${esc(r.label)}</span><b class="num">${Math.round(pct * 100)} %</b></div>
      <div class="tr-focus-track"><span class="tr-focus-target" style="left:${r.lo * 100}%;width:${(r.hi - r.lo) * 100}%"></span><i style="width:${Math.min(100, pct * 100)}%"></i></div>
    </div>`;
  }).join('')}</div>
  <p class="tr-verdict ${short.length ? 'tone-warn' : 'tone-good'}">${icon(short.length ? 'alert' : 'up')}${esc(verdict)}</p>
  <p class="small muted" style="margin:4px 0 0">${t('Graue Fläche: üblicher Bereich für ausgewogenes Training')}</p>`;
}

function renderCompare(el, a, b) {
  const rows = [
    [t('Trainingslast'), a.load, b.load, fmtInt],
    [t('Stunden'), a.hours, b.hours, fmtNum],
    [t('Tage'), a.days, b.days, fmtInt],
    [t('Aktivitäten'), a.activities, b.activities, fmtInt],
    [t('Kilometer'), a.km, b.km, fmtNum],
    [t('Höhenmeter'), a.vertical, b.vertical, fmtInt],
  ];
  el.innerHTML = `<table class="data tr-compare"><tbody>${rows.filter((r) => r[1] || r[2]).map(([label, x, y, f]) => {
    const d = y ? Math.round(((x - y) / y) * 100) : null;
    return `<tr><td>${esc(label)}</td><td class="num"><b>${f(x)}</b></td><td class="num muted">${f(y)}</td><td class="num">${d == null ? '' : `<span class="delta ${d > 0 ? 'up' : d < 0 ? 'down' : ''}">`}${d == null ? '' : `${d > 0 ? '▲' : d < 0 ? '▼' : '='} ${Math.abs(d)} %</span>`}</td></tr>`;
  }).join('')}</tbody></table>`;
}

function renderZones(el, D) {
  const z = D.zones;
  const total = z.reduce((s, v) => s + v, 0);
  if (!total) { el.innerHTML = `<p class="muted small">${t('Keine Pulsdaten in den letzten 4 Wochen. Importier Tracks von Uhr oder Brustgurt.')}</p>`; return; }
  const bounds = D.profile.zones;
  const names = [t('Zone 1 · Erholung'), t('Zone 2 · Grundlage'), t('Zone 3 · Tempo'), t('Zone 4 · Schwelle'), t('Zone 5 · Maximum')];
  hbarList(el, names.map((name, i) => ({
    name: `${name}`,
    total: Math.round(z[i + 1] / 60),
    parts: [{ value: z[i + 1] / 60, color: `color-mix(in srgb, var(--accent) ${40 + i * 15}%, var(--surface-3))`, label: name }],
  })), { fmt: (v) => fmtDuration(v * 60), unit: '' });
  el.insertAdjacentHTML('beforeend', `<p class="small muted" style="margin:10px 0 0">${t('Grenzen: {list} bpm', { list: bounds.join(' · ') })}${z[0] ? ` · ${t('darunter: {t}', { t: fmtDuration(z[0]) })}` : ''}</p>`);
}

function renderVo2(el, D) {
  const v = D.vo2max;
  if (!v.value) {
    el.innerHTML = `<p class="muted small">${t('Noch keine Schätzung: dafür braucht es Läufe (oder Wanderungen) mit GPS und Puls aus den letzten 4 Monaten, mit mindestens 10 Minuten gleichmäßigem Tempo.')}</p>`;
    return;
  }
  const vsNorm = v.norm ? v.value - v.norm : null;
  el.innerHTML = `
    <div class="tr-vo2">
      <div><div class="tr-big">${fmt1(v.value)}<small> ml/kg/min</small></div>
      <div class="small muted">${v.source === 'run' ? t('aus Läufen') : t('aus Wanderungen – meist etwas zu niedrig')}${vsNorm != null ? ` · ${vsNorm >= 0 ? t('{n} über dem Schnitt deines Alters', { n: fmt1(vsNorm) }) : t('{n} unter dem Schnitt deines Alters', { n: fmt1(-vsNorm) })}` : ` · ${t('Geburtsjahr im Pulsprofil für den Altersvergleich')}`}</div></div>
      ${v.fitnessAge ? `<div class="tr-fitage"><span>${t('Fitnessalter')}</span><b>${v.fitnessAge}</b></div>` : ''}
    </div>
    <div id="c-vo2-trend" style="margin-top:8px"></div>
    ${v.races.length ? `<div class="small muted" style="font-weight:600;margin-top:12px">${t('Prognose Laufzeiten')}</div>
    <div class="tr-races">${v.races.map((r) => `<div><span>${esc(r.label === 'Halbmarathon' ? t('Halbmarathon') : r.label)}</span><b class="num">${fmtRace(r.seconds)}</b></div>`).join('')}</div>` : ''}`;
  if (v.trend.length >= 2) {
    lineChart(el.querySelector('#c-vo2-trend'), { dates: v.trend.map((p) => `${p.month}-01`), height: 150, fmt: fmt1, tableEvery: 1, series: [{ key: 'vo2', label: 'VO2max', color: 'var(--cat-blue)', values: v.trend.map((p) => p.value) }] });
  }
}

function renderRecentLoads(el, D) {
  const rows = [];
  for (const d of [...App.days].filter((x) => x.date_precision === 'day').sort(byDateDesc)) {
    for (const a of d.activities) if (D.activities[a.id]) rows.push({ d, a, l: D.activities[a.id] });
    if (rows.length >= 10) break;
  }
  if (!rows.length) { el.innerHTML = `<p class="muted small">${t('Noch nichts.')}</p>`; return; }
  const focusLabel = { low: t('Niedrig aerob'), high: t('Hoch aerob'), anaerobic: t('Anaerob') };
  const max = Math.max(...rows.map((r) => r.l.load), 1);
  el.innerHTML = `<div class="tr-recent">${rows.slice(0, 10).map(({ d, a, l }) => `
    <a class="tr-recent-row" href="#/day/${d.id}" style="--c:${actColor(a)}">
      <span class="date">${esc(parseYMD(d.date).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' }))}</span>
      <span class="badge cat">${icon(sportDef(a.sport).icon)}${esc(actLabel(a))}</span>
      <span class="name">${esc(d.location || '')}</span>
      <span class="bar"><i style="width:${(l.load / max) * 100}%"></i></span>
      <b class="num" data-tip="${esc(`<b>${t('Trainingslast')} ${fmtInt(l.load)}</b><div>${focusLabel[l.focus]}</div><div>${l.source === 'hr' ? t('aus Puls') : l.source === 'duration' ? t('aus Dauer und Sportart geschätzt') : t('typische Dauer angenommen')}</div>`)}">${fmtInt(l.load)}${l.source === 'hr' ? icon('heart', 'tiny') : ''}</b>
    </a>`).join('')}</div>`;
}

function renderGoals(el, D) {
  if (!D.goals.length) {
    el.innerHTML = `<p class="muted small" style="margin-top:0">${t('Noch keine Ziele. Ein paar Vorschläge:')}</p>
      <div class="goal-presets">${GOAL_PRESETS.map((g, i) => `<button type="button" class="goal-preset" data-preset="${i}" style="--c:${g.sport ? sportColor(g.sport) : 'var(--accent)'}">${icon('plus')}${esc(goalTitle(g))}</button>`).join('')}</div>`;
    el.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', async () => {
      try { await Api.post('/api/training/goals', GOAL_PRESETS[Number(b.dataset.preset)]); reloadTraining(); } catch (err) { toast(err.message, true); }
    }));
    return;
  }
  el.innerHTML = `<div class="goals">${D.goals.map((g) => {
    const M = TR_METRICS[g.metric];
    const pct = Math.min(100, (g.value / g.target) * 100);
    const color = g.sport ? (g.type ? typeColor(g.sport, g.type) : sportColor(g.sport)) : 'var(--accent)';
    let foot;
    if (g.upcoming) foot = t('startet am {date}', { date: parseYMD(g.start).toLocaleDateString(LOCALE) });
    else if (g.done) foot = t('Geschafft!');
    else if (g.over) foot = t('Zeitraum vorbei');
    else foot = `${g.onTrack ? t('Im Plan') : t('{n} hinter dem Plan', { n: M.fmt(g.expected - g.value) })}${g.projected != null ? ` · ${t('Prognose {n}', { n: M.fmt(g.projected) })}` : ''}${g.perWeekNeeded && g.period !== 'week' ? ` · ${t('noch {n} pro Woche nötig', { n: M.fmt(g.perWeekNeeded) })}` : ''}`;
    return `<div class="goal" style="--c:${color}">
      <div class="goal-head">
        <span class="goal-title">${g.sport ? icon(sportDef(g.sport).icon) : icon('peak')}${esc(goalTitle(g))}</span>
        <span class="goal-val num"><b>${M.fmt(g.value)}</b> / ${M.fmt(g.target)} ${esc(M.unit())}</span>
        <button class="btn ghost icon-btn sm" data-edit="${g.id}" aria-label="${t('Bearbeiten')}" title="${t('Bearbeiten')}">${icon('edit')}</button>
      </div>
      <div class="goal-track" data-tip="${esc(`<b>${Math.round((g.value / g.target) * 100)} %</b><div>${t('Soll heute: {n}', { n: M.fmt(g.expected) })}</div>`)}"><i style="width:${pct}%"></i>${!g.done && !g.over && !g.upcoming ? `<span class="goal-mark" style="left:${g.elapsed * 100}%"></span>` : ''}</div>
      <div class="goal-foot">
        <span class="${g.done ? 'tone-good' : g.onTrack || g.upcoming ? '' : 'tone-warn'}">${esc(foot)}</span>
        <span class="spacer"></span>
        ${g.history.length ? `<span class="goal-hist" title="${t('Letzte Zeiträume')}">${g.history.map((h) => `<i class="${h.hit ? 'hit' : ''}" data-tip="${esc(`<b>${parseYMD(h.start).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' })}</b><div>${M.fmt(h.value)} / ${M.fmt(g.target)}</div>`)}"></i>`).join('')}</span>${g.streak >= 2 ? `<span class="small"><b>${tn(g.streak, '{n}× in Folge', '{n}× in Folge')}</b></span>` : ''}` : ''}
      </div>
    </div>`;
  }).join('')}</div>`;
  el.querySelectorAll('[data-edit]').forEach((b) => b.addEventListener('click', () => openGoalForm(D.goals.find((g) => g.id === Number(b.dataset.edit)))));
}

async function reloadTraining() {
  if (App.view !== 'training') return;
  const main = document.getElementById('main');
  const y = window.scrollY;
  try {
    const data = await Api.get(`/api/training?tz=${new Date().getTimezoneOffset()}`);
    runCleanup();
    App.training = data;
    renderTraining(main, data);
    window.scrollTo(0, y);
  } catch (err) { toast(err.message, true); }
}

function openGoalForm(goal) {
  if (readOnly()) return; // a kid account only looks (1.1.20)
  const g = goal || { metric: 'activities', period: 'week', target: 3 };
  const { el } = openDrawer(`
    <div class="drawer-head">
      <button class="btn ghost icon-btn" data-close title="${t('Abbrechen')}" aria-label="${t('Abbrechen')}">${icon('x')}</button>
      <h2>${goal ? t('Ziel bearbeiten') : t('Neues Ziel')}</h2>
      <button class="btn primary" form="goalform" type="submit">${t('Speichern')}</button>
    </div>
    <div class="drawer-body">
      <form id="goalform" class="form">
        <label class="field"><span>${t('Was')}</span><select name="metric">${Object.entries(TR_METRICS).map(([k, m]) => `<option value="${k}" ${k === g.metric ? 'selected' : ''}>${esc(m.label())}</option>`).join('')}</select></label>
        <label class="field"><span>${t('Zielwert')}</span><input name="target" type="number" min="0" step="any" required value="${g.target ?? ''}"></label>
        <label class="field"><span>${t('Zeitraum')}</span><select name="period">${Object.entries(TR_PERIODS).map(([k, f]) => `<option value="${k}" ${k === g.period ? 'selected' : ''}>${esc(f())}</option>`).join('')}</select></label>
        <label class="field"><span>${t('Sportart')}</span><select name="sport"><option value="">${t('Alle Sportarten')}</option>${SPORTS.map((s) => `<option value="${s.key}" ${s.key === g.sport ? 'selected' : ''}>${esc(sportLabel(s.key))}</option>`).join('')}</select></label>
        <label class="field" id="g-type-f"><span>${t('Art')}</span><select name="type"></select></label>
        <label class="field" id="g-title-f"><span>${t('Name (optional)')}</span><input name="title" maxlength="80" value="${esc(g.title || '')}"></label>
        <label class="field g-custom"><span>${t('Von')}</span><input name="start_date" type="date" value="${g.start_date || ''}"></label>
        <label class="field g-custom"><span>${t('Bis')}</span><input name="end_date" type="date" value="${g.end_date || ''}"></label>
        <p class="full small muted" id="g-preview" style="margin:0"></p>
        <span class="error-text full" id="g-error" hidden></span>
      </form>
      ${goal ? `<div><button class="btn danger" id="g-delete">${icon('trash')}${t('Ziel löschen')}</button></div>` : ''}
    </div>`);
  const f = el.querySelector('#goalform');
  const fillTypes = () => {
    const s = f.sport.value;
    el.querySelector('#g-type-f').hidden = !s;
    f.type.innerHTML = s ? `<option value="">${t('Alle Arten')}</option>${sportDef(s).types.map((x) => `<option value="${x.key}" ${x.key === g.type ? 'selected' : ''}>${esc(L10N(x.label))}</option>`).join('')}` : '';
  };
  const values = () => ({ metric: f.metric.value, target: Number(f.target.value), period: f.period.value, sport: f.sport.value || null, type: f.type.value || null, title: f.title.value.trim() || null, start_date: f.start_date.value || null, end_date: f.end_date.value || null });
  const update = () => {
    el.querySelectorAll('.g-custom').forEach((x) => { x.hidden = f.period.value !== 'custom'; });
    el.querySelector('#g-preview').textContent = f.target.value ? `→ ${goalTitle({ ...values(), title: null })}` : '';
  };
  fillTypes(); update();
  f.sport.addEventListener('change', () => { g.type = null; fillTypes(); update(); });
  f.addEventListener('input', update);
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = el.querySelector('#g-error');
    try {
      if (goal) await Api.put(`/api/training/goals/${goal.id}`, values()); else await Api.post('/api/training/goals', values());
      closeDrawer(); reloadTraining();
    } catch (x) { err.textContent = x.message; err.hidden = false; }
  });
  el.querySelector('#g-delete')?.addEventListener('click', async () => {
    if (!(await confirmDialog(t('Ziel löschen?'), goalTitle(goal), t('Löschen')))) return;
    try { await Api.del(`/api/training/goals/${goal.id}`); closeDrawer(); reloadTraining(); } catch (x) { toast(x.message, true); }
  });
}

function openTrainingProfile(D) {
  if (readOnly()) return; // a kid account only looks (1.1.20)
  const p = D.profile.saved || {};
  const derived = D.profile;
  const { el } = openDrawer(`
    <div class="drawer-head">
      <button class="btn ghost icon-btn" data-close title="${t('Abbrechen')}" aria-label="${t('Abbrechen')}">${icon('x')}</button>
      <h2>${t('Pulsprofil')}</h2>
      <button class="btn primary" form="hrform" type="submit">${t('Speichern')}</button>
    </div>
    <div class="drawer-body">
      <p class="small muted" style="margin:0">${t('Alles optional. Leere Felder schätzt die App aus deinen Tracks oder deinem Alter – eigene Werte (z. B. aus einem Leistungstest) machen Trainingslast, Zonen und VO2max genauer.')}</p>
      <form id="hrform" class="form">
        <label class="field"><span>${t('Geburtsjahr')}</span><input name="birth_year" type="number" min="1900" max="${new Date().getFullYear()}" value="${p.birth_year ?? ''}"></label>
        <label class="field"><span>${t('Geschlecht')}</span><select name="sex"><option value="">${t('keine Angabe')}</option><option value="f" ${p.sex === 'f' ? 'selected' : ''}>${t('weiblich')}</option><option value="m" ${p.sex === 'm' ? 'selected' : ''}>${t('männlich')}</option></select><span class="hint">${t('nur für Trainingslast und Altersvergleich')}</span></label>
        <label class="field"><span>${t('Maximalpuls')}</span><input name="hr_max" type="number" min="120" max="230" value="${p.hr_max ?? ''}" placeholder="${derived.hrMax}"><span class="hint">${{ profile: '', tracks: t('ohne Angabe: höchster Wert aus deinen Tracks ({n})', { n: derived.hrMax }), age: t('ohne Angabe: aus dem Alter ({n})', { n: derived.hrMax }), default: t('ohne Angabe: {n}', { n: derived.hrMax }) }[derived.sources.hrMax]}</span></label>
        <label class="field"><span>${t('Ruhepuls')}</span><input name="hr_rest" type="number" min="30" max="100" value="${p.hr_rest ?? ''}" placeholder="${derived.hrRest}"><span class="hint">${t('morgens im Liegen gemessen')}</span></label>
        <label class="field"><span>${t('Schwellenpuls')}</span><input name="lthr" type="number" min="100" max="220" value="${p.lthr ?? ''}" placeholder="${derived.lthr}"><span class="hint">${t('z. B. Ø-Puls der letzten 20 min eines 30-min-Tests')}</span></label>
        <label class="field"><span>${t('Ziel-Wochenlast')}</span><input name="weekly_load_target" type="number" min="0" max="5000" value="${p.weekly_load_target ?? ''}" placeholder="${D.current.suggestion.weekLow}–${D.current.suggestion.weekHigh}"><span class="hint">${t('erscheint bei der Wochenlast')}</span></label>
        <span class="error-text full" id="hr-error" hidden></span>
      </form>
      <div class="small muted">${t('Zonen jetzt (bpm, % vom Maximalpuls 50/60/70/80/90): {list}', { list: derived.zones.join(' · ') })}</div>
    </div>`);
  const f = el.querySelector('#hrform');
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(['birth_year', 'sex', 'hr_max', 'hr_rest', 'lthr', 'weekly_load_target'].map((k) => [k, f[k].value === '' ? null : f[k].value]));
    try { await Api.put('/api/training/profile', body); closeDrawer(); toast(t('Gespeichert')); reloadTraining(); } catch (x) { const er = el.querySelector('#hr-error'); er.textContent = x.message; er.hidden = false; }
  });
}
