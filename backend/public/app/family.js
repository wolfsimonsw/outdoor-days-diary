/* The family dashboard (#/family, a page of Mehr, 1.1.18) and the small
   family card of the Skisaison tab. People: you, the accounts paired with
   you (their own log from GET /api/crew/family/stats – own activities and
   the copies they got) and your crew without an account (only what your log
   says: days they are in your crew field). Per period (calendar year or ski
   season, like the Kosten page): days out, ski days, vertical, km, and the
   days spent together with you – a date you both logged, or one of your
   activities with them in the crew. Nothing is stored. */

const famKind = () => (localStorage.getItem('odd_fam_kind') === 'year' ? 'year' : 'season');

/** Loads the paired accounts' activities once per loadDays (only if there are any). */
async function loadFamilyStats() {
  const paired = (App.family?.crew || []).some((c) => c.link?.status === 'accepted') || (App.family?.incoming || []).some((l) => l.status === 'accepted');
  App.familyStats = paired ? await Api.get('/api/crew/family/stats').catch(() => []) : [];
  return App.familyStats;
}

/** One person's activities in short: { date, date_precision, year, season, day_count, sport, type, vertical_m, distance_m }. */
const myShortActs = () => App.days.flatMap((d) => d.activities.map((a) => ({
  date: d.date, date_precision: d.date_precision, year: d.year, season: d.season, day_count: d.day_count, sport: a.sport, type: a.type,
  vertical_m: a.vertical_m, distance_m: a.distance_m, location: a.location, squad: a.squad,
})));
const famPeriodOf = (x, kind) => (kind === 'season' ? seasonOfDay(x) : x.year ?? (x.date ? Number(String(x.date).slice(0, 4)) : null));

/** Counts of one person in a period; `together`: dates also in `mine` (Set). */
function famNumbers(acts, kind, period, mine = null) {
  const inP = acts.filter((x) => period === 'all' || String(famPeriodOf(x, kind)) === String(period));
  const dayKeys = new Map(); // a day once, weighted by day_count
  const skiDays = new Set();
  let vert = 0; let dist = 0;
  inP.forEach((x, i) => {
    const k = x.date_precision === 'day' ? x.date : `x${i}`;
    dayKeys.set(k, Math.max(dayKeys.get(k) || 0, x.day_count || 1));
    if (x.sport === 'ski') skiDays.add(k);
    vert += x.vertical_m || 0; // as entered or from the tracks, like the day view
    dist += x.distance_m || 0;
  });
  const dates = new Set(inP.filter((x) => x.date_precision === 'day').map((x) => x.date));
  const together = mine ? [...dates].filter((d) => mine.has(d)) : [];
  const togetherSki = mine ? new Set(inP.filter((x) => x.sport === 'ski' && x.date_precision === 'day' && mine.has(x.date)).map((x) => x.date)).size : 0;
  return {
    acts: inP.length, days: [...dayKeys.values()].reduce((a, b) => a + b, 0), ski: [...skiDays].reduce((s, k) => s + (dayKeys.get(k) || 1), 0),
    vert, dist, together: together.length, togetherSki, dates,
  };
}

/** Everyone of the dashboard for a period: [{ name, account, self, n }] (crew only with days together). */
function famPeople(kind, period) {
  const mine = myShortActs();
  const me = famNumbers(mine, kind, period);
  const people = [{ name: App.user.username, self: true, account: true, n: me }];
  const paired = new Set();
  for (const m of App.familyStats || []) {
    people.push({ name: m.name, account: m.username, n: famNumbers(m.activities, kind, period, me.dates) });
    paired.add(m.name.toLowerCase());
    if (m.username) paired.add(m.username.toLowerCase());
  }
  // crew without an account: dates of my activities with them in the crew field
  for (const c of App.crew || []) {
    if (paired.has(c.name.toLowerCase())) continue;
    const lc = c.name.toLowerCase();
    const theirs = mine.filter((x) => String(x.squad || '').split(',').some((s) => s.trim().toLowerCase() === lc));
    const n = famNumbers(theirs, kind, period, me.dates);
    if (n.acts) people.push({ name: c.name, account: null, n: { ...n, together: n.dates.size || n.days, togetherSki: n.ski } });
  }
  return people;
}

/** A person card's milestone line: reached of all, the latest; opens the milestones page on that person. */
function famMilestoneLine(p) {
  if (typeof milestoneSummary !== 'function') return '';
  const ms = milestoneSummary(p.self ? App.user.username : p.name);
  if (!ms || !ms.reached) return '';
  const crew = !p.self && (App.crew || []).find((c) => c.id != null && c.name.toLowerCase() === p.name.toLowerCase());
  const person = p.self ? 'self' : crew ? `crew:${crew.id}` : '';
  return `<a class="fam-ms" href="#/milestones"${person ? ` data-ms-person="${person}"` : ''}>${icon('medal')}<span><b>${t('{n} von {total} Meilensteinen', { n: fmtInt(ms.reached), total: fmtInt(ms.total) })}</b>${ms.latest ? ` · ${esc(t('zuletzt: {label}', { label: ms.latest.label }))}` : ''}</span></a>`;
}

function viewFamily(main) {
  const kind = famKind();
  const periodsAll = [...new Set([...myShortActs(), ...(App.familyStats || []).flatMap((m) => m.activities)].map((x) => famPeriodOf(x, kind)).filter((p) => p != null).map(String))].sort().reverse();
  const saved = localStorage.getItem(`odd_fam_period_${kind}`);
  const cur = String(kind === 'season' ? currentSeason() : new Date().getFullYear());
  const period = saved === 'all' || periodsAll.includes(saved) ? saved : periodsAll.includes(cur) ? cur : periodsAll[0] || 'all';
  const people = famPeople(kind, period);
  const others = people.filter((p) => !p.self);
  const label = (p) => (p === 'all' ? t('Alle') : p);
  const tile = (ic, lbl, value, foot = '') => `<div class="tile"><div class="label">${icon(ic)}${lbl}</div><div class="value">${value}</div><div class="foot">${foot}</div></div>`;
  // my activities on days together (newest first), for the list
  const famNames = new Set(others.flatMap((p) => [p.name, p.account].filter(Boolean).map((x) => String(x).toLowerCase())));
  const togetherRows = App.days.filter((d) => period === 'all' || String(famPeriodOf(d, kind)) === String(period)).sort(byDateDesc)
    .flatMap((d) => actRows(project(d, 'all')))
    .filter((r) => r.acts.some((a) => (a.companions || []).length || a.shared || String(a.squad || '').split(',').some((s) => famNames.has(s.trim().toLowerCase()))))
    .slice(0, 12);
  const pairedCount = (App.familyStats || []).length;
  main.innerHTML = `
    <div class="page-head"><a class="btn sm ghost back" href="#/settings">${icon('back')}${t('Mehr')}</a><h1>${t('Familie')}</h1><div class="spacer"></div><a class="btn sm" href="#/milestones">${icon('medal')}${t('Meilensteine')}</a>
      <div class="seg" role="group" aria-label="${t('Zeitraum')}"><button type="button" data-fk="season" class="${kind === 'season' ? 'active' : ''}">${t('Skisaison')}</button><button type="button" data-fk="year" class="${kind === 'year' ? 'active' : ''}">${t('Jahr')}</button></div></div>
    <div class="cost-stack">
    <div class="seasonbar" role="tablist">${['all', ...periodsAll].map((p) => `<button class="chip ${p === period ? 'active' : ''}" data-fp="${esc(p)}">${esc(label(p))}</button>`).join('')}</div>
    ${!others.length ? `<div class="card empty-state">${icon('users', 'big')}<h2>${t('Noch niemand aus der Familie')}</h2>
      <p>${t('Trag deine Familie unter „Meine Crew“ ein und bei den Aktivitäten als Crew. Mit eigenem Konto verknüpft, sehen sie ihre Tage mit dir auch in ihrem Logbuch – und hier erscheinen ihre eigenen Zahlen.')}</p>
      <a class="btn primary" href="#/settings" data-scroll-family>${icon('users')}${t('Familie einrichten')}</a></div>` : `
    <div class="fam-grid">${people.map((p) => `<section class="card fam-card${p.self ? ' me' : ''}">
      <div class="card-head"><div><h2>${esc(p.self ? t('Du') : p.name)}</h2><div class="card-sub">${p.self ? esc(p.name) : p.account ? `${icon('check')} ${esc(t('eigenes Konto: {user}', { user: p.account }))}` : esc(t('ohne Konto – aus deinem Logbuch'))}</div></div>
        ${p.self ? '' : `<div class="spacer"></div><div class="fam-together" title="${esc(t('Tage zusammen mit dir'))}"><b>${fmtInt(p.n.together)}</b><span>${t('zusammen')}</span></div>`}</div>
      <div class="tiles tiles-4 fam-tiles">
        ${tile('calendar', t('Tage'), fmtInt(p.n.days))}
        ${tile('snow', t('Skitage'), fmtInt(p.n.ski), p.self ? '' : t('{n} zusammen', { n: fmtInt(p.n.togetherSki) }))}
        ${tile('up', t('Höhenmeter'), fmtInt(p.n.vert))}
        ${tile('route', t('Distanz'), `${fmtInt(p.n.dist / 1000)} km`)}
      </div>${famMilestoneLine(p)}</section>`).join('')}</div>
    <section class="card"><div class="card-head"><div><h2>${t('Zusammen unterwegs')}</h2><div class="card-sub">${t('Deine Aktivitäten mit der Familie – eingetragen als Crew, geteilt oder von beiden geloggt')}</div></div></div>
      <div class="daylist" id="fam-recent">${togetherRows.length ? '' : `<p class="muted small" style="margin:0">${t('In diesem Zeitraum noch nichts zusammen.')}</p>`}</div></section>
    ${pairedCount ? '' : `<p class="muted small">${t('Tipp: Verknüpf jemanden aus deiner Crew mit einem eigenen Konto (Mehr → Familie & eigene Konten) – dann stehen hier auch die eigenen Tage dieser Person.')}</p>`}`}
    </div>`;
  main.querySelectorAll('[data-fk]').forEach((b) => b.addEventListener('click', () => { localStorage.setItem('odd_fam_kind', b.dataset.fk); renderView('family'); }));
  main.querySelectorAll('[data-fp]').forEach((b) => b.addEventListener('click', () => { localStorage.setItem(`odd_fam_period_${kind}`, b.dataset.fp); renderView('family'); }));
  const rec = main.querySelector('#fam-recent');
  if (rec && togetherRows.length) { rec.innerHTML = dayGroupsHtml(togetherRows); wireDayRows(rec); }
  // the stats may still be loading on the first visit
  if (App.familyStats === undefined) loadFamilyStats().then(() => { if (App.view === 'family') renderView('family'); });
}

/** The Skisaison tab's small family card: each person's ski days this season and how many with you. */
function familySkiCardHtml(season) {
  const people = famPeople('season', season).filter((p) => !p.self && (p.n.ski || p.n.togetherSki));
  if (!people.length) return '';
  return `<section class="card fam-ski"><div class="card-head"><div><h2>${t('Familie')}</h2><div class="card-sub">${t('Skitage in der Saison {season} – und wie viele davon mit dir', { season })}</div></div><div class="spacer"></div>
    <a class="btn sm ghost" href="#/family">${icon('users')}${t('Familien-Dashboard')}</a></div>
    <div class="fam-chips">${people.map((p) => `<div class="fam-chip"><b>${esc(p.name)}</b><span>${tn(p.n.ski, '{n} Skitag', '{n} Skitage', { n: fmtInt(p.n.ski) })}</span><span class="muted">${t('{n} zusammen', { n: fmtInt(p.n.togetherSki) })}</span></div>`).join('')}</div></section>`;
}
