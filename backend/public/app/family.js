/* The family dashboard (#/family, a page of Mehr, 1.1.18) and the small
   family card of the Skisaison tab. People: you, the accounts paired with
   you (their own log from GET /api/crew/family/stats – own activities and
   the copies they got) and your crew without an account (only what your log
   says: days they are in your crew field). Per period (calendar year or ski
   season, like the Kosten page): days out, ski days, vertical, km, and the
   days spent together with you – a date you both logged, or one of your
   activities with them in the crew. Nothing is stored. */

let famSetupOpen = false; // the family page's setup card, kept open after it was used (while the app is open)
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
  const f = App.family || { crew: [], incoming: [] };
  const asks = f.incoming.filter((l) => l.status === 'pending').length;
  const linked = f.crew.filter((c) => c.link?.status === 'accepted').length + f.incoming.filter((l) => l.status === 'accepted').length;
  // the setup sits on this page (1.2.10): open while there is nobody yet, a request waits, or it was just used
  const setupOpen = famSetupOpen || asks > 0 || !others.length;
  const setupSub = asks ? `<b class="warn-text">${tn(asks, '{n} Anfrage wartet auf dich', '{n} Anfragen warten auf dich')}</b>`
    : f.crew.length || linked ? [f.crew.length && tn(f.crew.length, '{n} Person in deiner Crew', '{n} Personen in deiner Crew'), linked && tn(linked, '{n} Konto verknüpft', '{n} Konten verknüpft')].filter(Boolean).join(' · ')
    : t('Personen eintragen und mit ihren Konten verknüpfen');
  const setupCard = `<details class="card fold fam-setup" id="fam-setup"${setupOpen ? ' open' : ''}>
      <summary class="card-head"><div><h2>${others.length ? t('Familie verwalten') : t('Familie einrichten')}</h2><div class="card-sub">${setupSub}</div></div><div class="spacer"></div><span class="fold-chev" aria-hidden="true"></span></summary>
      ${others.length ? '' : `<p class="muted small" style="margin:0 0 12px">${t('Trag hier deine Familie ein. Wer ein eigenes Konto in dieser App hat, wird damit verknüpft: dort erscheinen dann alle Aktivitäten, bei denen du die Person als Crew eingetragen hast – auch die früheren –, und hier ihre eigenen Zahlen. Ohne Konto zählt, was du mit ihr unterwegs warst.')}</p>`}
      <div id="fam-setup-box"></div>
    </details>`;
  main.innerHTML = `
    <div class="page-head"><a class="btn sm ghost back" href="#/settings">${icon('back')}${t('Mehr')}</a><h1>${t('Familie')}</h1><div class="spacer"></div><a class="btn sm" href="#/milestones">${icon('medal')}${t('Meilensteine')}</a>
      ${others.length ? `<div class="seg" role="group" aria-label="${t('Zeitraum')}"><button type="button" data-fk="season" class="${kind === 'season' ? 'active' : ''}">${t('Wintersaison')}</button><button type="button" data-fk="year" class="${kind === 'year' ? 'active' : ''}">${t('Jahr')}</button></div>` : ''}</div>
    <div class="cost-stack">
    ${others.length ? `<div class="seasonbar" role="tablist">${['all', ...periodsAll].map((p) => `<button class="chip ${p === period ? 'active' : ''}" data-fp="${esc(p)}">${esc(label(p))}</button>`).join('')}</div>` : ''}
    ${setupCard}
    ${!others.length ? '' : `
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
      <div class="daylist" id="fam-recent">${togetherRows.length ? '' : `<p class="muted small" style="margin:0">${t('In diesem Zeitraum noch nichts zusammen.')}</p>`}</div></section>`}
    </div>`;
  main.querySelectorAll('[data-fk]').forEach((b) => b.addEventListener('click', () => { localStorage.setItem('odd_fam_kind', b.dataset.fk); renderView('family'); }));
  main.querySelectorAll('[data-fp]').forEach((b) => b.addEventListener('click', () => { localStorage.setItem(`odd_fam_period_${kind}`, b.dataset.fp); renderView('family'); }));
  const setup = main.querySelector('#fam-setup');
  setup.addEventListener('toggle', () => { famSetupOpen = setup.open; });
  mountFamilySetup(main.querySelector('#fam-setup-box'), {
    add: true,
    // a change may bring someone onto the page (a pairing accepted): count again, the setup stays open
    onChange: async () => { famSetupOpen = true; await loadFamilyStats(); if (App.view === 'family') renderView('family'); },
  });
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

/* ---------------- family setup (1.2.10) ---------------- */
/**
 * The family's people and their accounts in one place: requests from other
 * accounts to answer, each crew member with its pairing (ask an account,
 * withdraw, end) and – with `add` – a form that adds a person to the crew
 * and, given a user name, asks that account right away. The family page
 * shows it (add: true), so setting up needs no trip to Mehr; Mehr's
 * "Familie & eigene Konten" card uses it too (its crew card adds people).
 * `onChange` runs after every change. Returns { reload }.
 */
function mountFamilySetup(box, { add = false, onChange = null } = {}) {
  let linking = null; // crew id whose user-name field is open
  const addForm = () => (add && !readOnly() ? `<form class="fam-add" data-fam-add>
      <label class="field"><span>${t('Name')}</span><input name="name" maxlength="60" autocomplete="off" placeholder="${t('z. B. Anna')}" required></label>
      <label class="field"><span>${t('Eigenes Konto hier? (optional)')}</span><input name="username" maxlength="60" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="${t('Benutzername')}"></label>
      <button class="btn primary" type="submit">${icon('plus')}${t('Hinzufügen')}</button>
    </form>` : '');
  const draw = () => {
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
    box.innerHTML = `${inc}${crew || (inc || add ? '' : `<p class="muted small" style="margin:0">${t('Trag zuerst jemanden in deine Crew ein.')}</p>`)}${addForm()}
      <p class="muted small" style="margin:10px 0 0">${t('Das andere Konto muss die Verknüpfung einmal annehmen (für ein Kind: einmal mit dessen Konto anmelden). Geteilte Aktivitäten kann nur ändern, wer sie eingetragen hat.')}
      ${t('Geteilte Aktivitäten bleiben für immer – auch wenn das Original gelöscht wird.')} ${App.user.familyManage ? t('Du darfst Verknüpfungen lösen und geteilte Aktivitäten entfernen.') : t('Verknüpfungen lösen und geteilte Aktivitäten entfernen darf nur ein Konto mit Familien-Berechtigung (vergibt ein Admin).')}</p>`;
    box.querySelector('[data-fam-form] input')?.focus();
  };
  const famCall = async (p, after) => {
    try { App.family = await p; if (after) await after(); draw(); if (onChange) await onChange(); } catch (ex) { toast(ex.message, true); }
  };
  box.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.famLink) { linking = Number(b.dataset.famLink); draw(); return; }
    if (b.hasAttribute('data-fam-cancel')) { linking = null; draw(); return; }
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
  box.addEventListener('submit', (e) => {
    const f = e.target.closest('[data-fam-form]');
    if (!f) return;
    e.preventDefault();
    const id = Number(f.dataset.famForm);
    famCall(Api.put(`/api/crew/${id}/link`, { username: f.username.value.trim() }), () => { linking = null; toast(t('Anfrage gestellt – das andere Konto muss sie annehmen')); });
  });
  // a new person: into the crew, then (with a user name) the pairing request
  box.addEventListener('submit', async (e) => {
    const form = e.target.closest('[data-fam-add]');
    if (!form) return;
    e.preventDefault();
    const name = form.name.value.trim();
    const username = form.username.value.trim();
    if (!name) return;
    try {
      App.crew = await Api.post('/api/crew', { name });
      const c = App.crew.find((x) => x.id != null && x.name.toLowerCase() === name.toLowerCase());
      if (username && c) {
        App.family = await Api.put(`/api/crew/${c.id}/link`, { username });
        toast(t('{name} hinzugefügt – {user} muss die Verknüpfung einmal annehmen', { name, user: username }));
      } else {
        App.family = await Api.get('/api/crew/family');
        toast(t('{name} hinzugefügt', { name }));
      }
      draw();
      if (onChange) await onChange();
    } catch (ex) {
      // the name may be saved already: show it, keep the form filled for another try
      App.family = await Api.get('/api/crew/family').catch(() => App.family);
      App.crew = await Api.get('/api/crew').catch(() => App.crew);
      toast(ex.message, true);
      draw(); // the name is in the list now – "Mit Konto verknüpfen" there tries the account again
      if (onChange) await onChange();
    }
  });
  const reload = () => Api.get('/api/crew/family').then((x) => { App.family = x; draw(); }).catch(() => {});
  reload();
  draw();
  return { reload };
}
