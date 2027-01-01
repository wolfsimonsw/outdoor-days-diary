/* Milestones (Meilensteine, #/milestones, 1.1.21): a child's (or your own)
   firsts in skiing and snowboarding – first chairlift, first black run …
   The catalogue is milestones-data.js (global MILESTONES, shared with the
   server). Stored: what the user records (GET/POST/PUT/DELETE
   /api/milestones, App.milestones). Detected here from the log and never
   stored: first ski day, first snowboard day, first ski tour, 10/25/50/100
   ski days, first day with 1000 hm – a recorded one wins over a detected one.
   People: "Du" and the crew; a crew member's activities are the user's own
   with the name in the crew field, plus – when paired with an account – that
   account's own log (App.familyStats). Records of paired accounts come along
   read-only (by = who recorded it); for a key recorded by both, the earlier
   date shows. Loaded before app.js. */

const MS_PERSON_KEY = 'odd_ms_person';
const MS_MODE_KEY = 'odd_ms_mode_'; // + person id: 'ski' | 'snowboard' | 'both'
const MS_BY_KEY = new Map(MILESTONES.map((m) => [m.key, m]));
const MS_BOARD_TYPES = ['snowboard', 'splitboard'];

// a medal for the day view's milestone lines (lib.js has none)
if (typeof ICON_PATHS !== 'undefined' && !ICON_PATHS.medal) {
  ICON_PATHS.medal = '<circle cx="12" cy="15" r="6"/><path d="M8.6 10.1 6 3h4l2 4.5L14 3h4l-2.6 7.1"/><path d="m12 12.6.8 1.6 1.7.2-1.2 1.2.3 1.7-1.6-.8-1.6.8.3-1.7-1.2-1.2 1.7-.2z"/>';
}
// a badge in the day view opens the page on that person
document.addEventListener('click', (e) => {
  const a = e.target.closest && e.target.closest('[data-ms-person]');
  if (a) localStorage.setItem(MS_PERSON_KEY, a.dataset.msPerson);
});

/** Loads the recorded milestones (App.milestones = { people: [...] }). */
async function loadMilestones() {
  App.milestones = await Api.get('/api/milestones').catch(() => ({ people: [] }));
  return App.milestones;
}

const msLabel = (item) => (item.key === 'custom' ? item.title || '' : t(MS_BY_KEY.get(item.key)?.label || item.key));
const msPersonName = (p) => (p.id === 'self' ? t('Du') : p.name);
const msPeopleList = () => {
  const list = App.milestones?.people || [];
  return list.some((p) => p.id === 'self') ? list : [{ id: 'self', name: App.user?.username || '', crewId: null, account: null, items: [] }, ...list];
};
const msDateText = (x) => (x && x.date ? fmtDayDate(x.date_precision ? x : { date: x.date, date_precision: 'day' }, { long: false, weekday: false }) : '');
/** Sort key of a short activity/day: dated by date, month-only mid-month, undated at the end of its season / year. */
const msOrder = (x) => (x.date_precision === 'day' ? x.date : x.date_precision === 'month' ? `${x.date}-15`
  : x.season ? `${Number(String(x.season).slice(0, 4)) + 1}-07-31` : `${x.year || 0}-12-31`);

/**
 * The person's skiing (sport 'ski', any type) in short, oldest first:
 * [{ date, date_precision, year, season, day_count, type, vertical_m, location, id, shared_from, dayId, src }]
 * src 'log' = in the user's own days (can be linked to a milestone), 'acc' = the paired account's log.
 */
function msActs(person) {
  const out = [];
  const lc = String(person.name || '').toLowerCase();
  for (const d of App.days || []) {
    for (const a of d.activities) {
      if (a.sport !== 'ski') continue;
      if (person.id !== 'self' && !String(a.squad || '').split(',').some((s) => s.trim().toLowerCase() === lc)) continue;
      out.push({ date: d.date, date_precision: d.date_precision, year: d.year, season: d.season, day_count: d.day_count || 1, type: a.type,
        vertical_m: a.vertical_m, location: a.location, id: a.id, shared_from: a.shared_from || null, dayId: d.id, src: 'log' });
    }
  }
  if (person.account) {
    const fam = (App.familyStats || []).find((m) => m.username && m.username.toLowerCase() === String(person.account).toLowerCase());
    for (const x of fam?.activities || []) {
      if (x.sport !== 'ski') continue;
      out.push({ ...x, day_count: x.day_count || 1, id: null, shared_from: null, dayId: null, src: 'acc' });
    }
  }
  return out.sort((a, b) => (msOrder(a) < msOrder(b) ? -1 : msOrder(a) > msOrder(b) ? 1 : 0));
}

/** Milestones the log shows by itself: Map key → { act } (the activity it happened on). */
function msAuto(acts) {
  const found = new Map();
  if (App.user?.msAuto === false) return found; // switched off on the page (users.ms_auto)
  const first = (key, test) => { const a = acts.find(test); if (a) found.set(key, { act: a }); };
  first('first_ski', (a) => !MS_BOARD_TYPES.includes(a.type));
  first('first_snowboard', (a) => MS_BOARD_TYPES.includes(a.type));
  first('first_tour', (a) => a.type === 'tour' || a.type === 'splitboard');
  // ski days: a date once (both logs may hold the same day), other entries by day_count
  const seen = new Set();
  let n = 0;
  const goals = MILESTONES.filter((m) => /^days:\d+$/.test(m.auto || '')).map((m) => Number(m.auto.slice(5))).sort((a, b) => a - b);
  for (const a of acts) {
    const k = a.date_precision === 'day' ? a.date : `${a.date || ''}|${a.season || ''}|${a.year || ''}|${a.type}|${a.vertical_m || ''}|${a.location || ''}`;
    if (seen.has(k)) continue;
    seen.add(k);
    const before = n;
    n += a.date_precision === 'day' ? 1 : a.day_count || 1;
    for (const g of goals) if (before < g && n >= g) found.set(`days:${g}`, { act: a });
  }
  // 1000 hm on one date: per log summed, the larger log counts (the same day can be in both)
  const vert = new Map();
  for (const a of acts) {
    if (a.date_precision !== 'day' || !a.vertical_m) continue;
    const v = vert.get(a.date) || { log: 0, acc: 0, act: null };
    v[a.src] += a.vertical_m;
    if (!v.act || a.src === 'log') v.act = a;
    vert.set(a.date, v);
  }
  const big = [...vert.entries()].filter(([, v]) => Math.max(v.log, v.acc) >= 1000).sort(([a], [b]) => (a < b ? -1 : 1))[0];
  if (big) found.set('vert1000', { act: big[1].act });
  // rule id → catalogue key
  const byKey = new Map();
  for (const m of MILESTONES) if (m.auto && found.has(m.auto)) byKey.set(m.key, found.get(m.auto));
  return byKey;
}

/** Does a record (activity_id, activity_from = the original of a shared copy) point at this activity of the user's log? */
const msOnAct = (i, a) => !!(i && i.activity_id && a) && (a.id === i.activity_id || a.shared_from === i.activity_id
  || (i.activity_from && (a.id === i.activity_from || a.shared_from === i.activity_from)));
/** The day (in App.days) a record's activity belongs to: the activity, its original or the user's copy of either. */
function msDayOf(item) {
  if (!item || !item.activity_id) return null;
  for (const d of App.days || []) if (d.activities.some((a) => msOnAct(item, a))) return d;
  return null;
}

/** Ski, snowboard or both: chosen per person, else from the log (a board day → snowboard too). */
function msMode(person, acts) {
  const saved = localStorage.getItem(MS_MODE_KEY + person.id);
  if (['ski', 'snowboard', 'both'].includes(saved)) return saved;
  const board = acts.some((a) => MS_BOARD_TYPES.includes(a.type));
  const skis = acts.some((a) => !MS_BOARD_TYPES.includes(a.type));
  return board && skis ? 'both' : board ? 'snowboard' : 'ski';
}

/**
 * Everything the page and the summary need for one person: per catalogue
 * entry its state { m, items (recorded, earliest first), own (editable
 * record), shown (the earliest), auto, reached, date }, the visible ones for
 * the mode, the custom records, reached / total and the latest.
 */
function msState(person) {
  const acts = msActs(person);
  const auto = msAuto(acts);
  const mode = msMode(person, acts);
  const byKey = new Map();
  for (const i of person.items || []) {
    if (!byKey.has(i.key)) byKey.set(i.key, []);
    byKey.get(i.key).push(i);
  }
  const earliest = (list) => [...list].sort((a, b) => (a.date || '9999') < (b.date || '9999') ? -1 : (a.date || '9999') > (b.date || '9999') ? 1 : a.id - b.id);
  const entries = MILESTONES.map((m) => {
    const items = earliest(byKey.get(m.key) || []);
    const a = auto.get(m.key) || null;
    const shown = items[0] || null;
    const date = shown ? shown.date : a && a.act.date_precision === 'day' ? a.act.date : null;
    return { m, items, own: items.find((i) => i.editable) || null, shown, auto: shown ? null : a, reached: !!(shown || a), date };
  });
  const fits = (m) => mode === 'both' || m.sports.includes(mode);
  const visible = entries.filter((e) => fits(e.m) || e.reached);
  const custom = earliest(byKey.get('custom') || []);
  const reached = visible.filter((e) => e.reached);
  const dated = [...reached.map((e) => ({ label: t(e.m.label), date: e.date })), ...custom.map((i) => ({ label: i.title, date: i.date }))].filter((x) => x.date)
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  return { person, acts, mode, entries, visible, custom, reached: reached.length, total: visible.length, latest: dated[0] || null };
}

/**
 * For the family dashboard's cards: { reached, total, latest: { label, date } | null }
 * of a person by the name shown there (crew name, account name, or your own user name).
 */
function milestoneSummary(personName) {
  const lc = String(personName || '').toLowerCase();
  const people = msPeopleList();
  let p = lc && lc === String(App.user?.username || '').toLowerCase() ? people.find((x) => x.id === 'self')
    : people.find((x) => x.id !== 'self' && (x.name.toLowerCase() === lc || String(x.account || '').toLowerCase() === lc));
  if (!p) {
    // a paired account that is not in the crew (e.g. the parent, seen from the child's account)
    const fam = (App.familyStats || []).find((m) => String(m.name).toLowerCase() === lc || String(m.username || '').toLowerCase() === lc);
    p = { id: `acc:${fam?.username || lc}`, name: fam?.name || personName, crewId: null, account: fam?.username || null, items: [] };
  }
  const s = msState(p);
  return { reached: s.reached, total: s.total, latest: s.latest };
}

/** The day view: one line per milestone recorded on this activity ('' when none). */
function milestoneBadgesHtml(activity) {
  if (!activity || !App.milestones || App.user?.family === false) return '';
  const lines = new Map();
  for (const p of App.milestones.people || []) {
    for (const i of p.items) {
      if (!msOnAct(i, activity)) continue;
      const who = msPersonName(p);
      const label = msLabel(i);
      const k = `${who}|${label}`.toLowerCase();
      if (!lines.has(k)) lines.set(k, `<a class="ms-badge" href="#/milestones" data-ms-person="${esc(p.id)}">${icon('medal')}<span><b>${esc(who)}:</b> ${esc(label)}</span></a>`);
    }
  }
  return lines.size ? `<div class="ms-badges">${[...lines.values()].join('')}</div>` : '';
}

/** People with chips on the page: you, everyone with records or tagged ski days, paired crew, the chosen one. */
function msShownPeople(chosenId) {
  return msPeopleList().filter((p) => p.id === 'self' || p.id === chosenId || p.items.length || p.account || msActs(p).length);
}

function viewMilestones(main) {
  const all = msPeopleList();
  const saved = localStorage.getItem(MS_PERSON_KEY);
  let shown = msShownPeople(saved);
  // first visit: the crew member with a paired account, else the most records, else the most ski days
  const weight = (p) => (p.account ? 1e6 : 0) + p.items.length * 1000 + msActs(p).length;
  const chosen = shown.find((p) => p.id === saved) || shown.filter((p) => p.id !== 'self').sort((a, b) => weight(b) - weight(a))[0] || shown[0];
  shown = msShownPeople(chosen.id);
  const others = all.filter((p) => !shown.includes(p));
  const s = msState(chosen);
  const pct = s.total ? Math.round((s.reached / s.total) * 100) : 0;
  const who = msPersonName(chosen);
  const sub = chosen.id === 'self' ? esc(chosen.name)
    : chosen.account ? `${icon('check')} ${esc(t('eigenes Konto: {user}', { user: chosen.account }))}` : esc(t('aus deinem Logbuch'));
  const autoFrom = chosen.id === 'self' ? t('Automatisch erkannt aus deinem Logbuch: erster Ski- und Snowboardtag, erste Skitour, Skitage und 1000 Höhenmeter.')
    : chosen.account ? t('Automatisch erkannt aus deinen Aktivitäten mit {name} in der Crew und aus dem Logbuch von {user}.', { name: chosen.name, user: chosen.account })
      : t('Automatisch erkannt aus deinen Aktivitäten mit {name} in der Crew.', { name: chosen.name });
  const groups = [...new Set(MILESTONES.map((m) => m.group))];
  // a row: the milestone (tap = drawer) and, when it happened on a day of the log, a link to that day
  const rowHtml = (attr, cls, ico, label, lines, state, dayId) => `<div class="ms-row ${cls}">
      <button type="button" class="ms-main" ${attr}>
        <span class="ms-ico">${icon(ico)}</span>
        <span class="ms-text"><span class="ms-label">${esc(label)}</span>${lines.length ? `<span class="ms-sub">${lines.join(' · ')}</span>` : ''}</span>
        <span class="ms-state" title="${state === 'check' ? t('erreicht') : t('eintragen')}">${icon(state)}</span></button>
      ${dayId ? `<a class="ms-day" href="#/day/${dayId}" title="${t('Zum Tag')}" aria-label="${t('Zum Tag')}">${icon('calendar')}</a>` : ''}</div>`;
  const row = (e) => {
    const lines = [];
    let dayId = null;
    if (e.reached) {
      const rec = e.shown;
      const act = rec ? null : e.auto.act;
      const day = rec ? msDayOf(rec) : act.dayId ? { id: act.dayId } : null;
      dayId = day?.id || null;
      const date = e.date ? msDateText({ date: e.date }) : act && act.date ? msDateText(act) : rec ? t('ohne Datum') : '';
      const place = rec ? rec.place || day?.location : act.location;
      if (date) lines.push(esc(date));
      if (place) lines.push(esc(place));
      if (!rec) lines.push(`<span class="ms-auto">${t('automatisch erkannt')}</span>`);
      else if (rec.by) lines.push(`<span class="ms-by">${esc(t('von {user}', { user: rec.by }))}</span>`);
    }
    return rowHtml(`data-ms="${esc(e.m.key)}"`, e.reached ? 'reached' : 'open', e.m.icon, t(e.m.label), lines, e.reached ? 'check' : 'plus', dayId);
  };
  const customRow = (i) => {
    const day = msDayOf(i);
    const place = i.place || day?.location;
    const lines = [i.date ? esc(msDateText(i)) : t('ohne Datum'), place ? esc(place) : '', i.by ? `<span class="ms-by">${esc(t('von {user}', { user: i.by }))}</span>` : ''].filter(Boolean);
    return rowHtml(`data-ms-id="${i.id}"`, 'reached', 'medal', i.title || '', lines, 'check', day?.id);
  };
  main.innerHTML = `
    <div class="page-head"><a class="btn sm ghost back" href="#/family">${icon('back')}${t('Familie')}</a><h1>${t('Meilensteine')}</h1></div>
    <div class="cost-stack ms-page">
      <div class="ms-people">
        <div class="ms-chips" role="tablist" aria-label="${t('Person')}">${shown.map((p) => `<button type="button" class="chip ${p.id === chosen.id ? 'active' : ''}" data-person="${esc(p.id)}" role="tab" aria-selected="${p.id === chosen.id}">${esc(msPersonName(p))}</button>`).join('')}</div>
        ${others.length ? `<select id="ms-add" class="ms-add" aria-label="${t('Person hinzufügen')}"><option value="">${t('+ Person hinzufügen')}</option>${others.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select>` : ''}
      </div>
      <section class="card ms-hero">
        <div class="card-head"><div style="min-width:0"><h2>${esc(who)}</h2><div class="card-sub">${sub}</div></div><div class="spacer"></div>
          <div class="seg" role="group" aria-label="${t('Sportart')}">${[['ski', t('Ski')], ['snowboard', t('Snowboard')], ['both', t('Beides')]].map(([k, l]) => `<button type="button" data-mode="${k}" class="${s.mode === k ? 'active' : ''}">${l}</button>`).join('')}</div></div>
        <div class="ms-progress"><div class="ms-count"><b>${fmtInt(s.reached)}</b><span>${esc(t('von {n} erreicht', { n: fmtInt(s.total) }))}</span></div>
          <div class="ms-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${s.total}" aria-valuenow="${s.reached}" aria-label="${t('Fortschritt')}"><i style="width:${pct}%"></i></div>
          ${s.latest ? `<div class="ms-latest">${icon('medal')}<span>${esc(t('Zuletzt: {label}', { label: s.latest.label }))} · ${esc(msDateText({ date: s.latest.date }))}</span></div>` : ''}</div>
        <p class="muted small ms-hint">${esc(App.user?.msAuto === false ? t('Automatische Erkennung ist aus – es zählen nur eingetragene Meilensteine.') : autoFrom)}</p>
        <label class="check small ms-auto-pref"><input type="checkbox" id="ms-auto-pref" ${App.user?.msAuto === false ? '' : 'checked'}>${t('Meilensteine automatisch erkennen')}</label>
      </section>
      ${groups.map((g) => {
    const list = s.visible.filter((e) => e.m.group === g);
    if (!list.length) return '';
    const n = list.filter((e) => e.reached).length;
    return `<section class="card ms-group"><div class="card-head"><h2>${esc(t(g))}</h2><div class="spacer"></div><span class="badge neutral">${n}/${list.length}</span></div>
          <div class="ms-list">${list.map(row).join('')}</div></section>`;
  }).join('')}
      <section class="card ms-group"><div class="card-head"><div><h2>${t('Eigene Meilensteine')}</h2><div class="card-sub">${t('Was sonst noch zählt – der erste Kaiserschmarrn auf der Hütte, die ersten eigenen Ski …')}</div></div></div>
        ${s.custom.length ? `<div class="ms-list">${s.custom.map(customRow).join('')}</div>` : ''}
        <div class="ms-actions"><button type="button" class="btn" id="ms-custom">${icon('plus')}${t('Eigener Meilenstein')}</button></div></section>
    </div>`;
  const redraw = () => renderView(App.view || 'milestones');
  main.querySelectorAll('[data-person]').forEach((b) => b.addEventListener('click', () => { localStorage.setItem(MS_PERSON_KEY, b.dataset.person); redraw(); }));
  main.querySelector('#ms-add')?.addEventListener('change', (e) => { if (e.target.value) { localStorage.setItem(MS_PERSON_KEY, e.target.value); redraw(); } });
  main.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => { localStorage.setItem(MS_MODE_KEY + chosen.id, b.dataset.mode); redraw(); }));
  main.querySelectorAll('[data-ms]').forEach((b) => b.addEventListener('click', () => openMilestoneForm(s, s.entries.find((e) => e.m.key === b.dataset.ms))));
  main.querySelectorAll('[data-ms-id]').forEach((b) => b.addEventListener('click', () => openMilestoneForm(s, null, s.custom.find((i) => i.id === Number(b.dataset.msId)))));
  main.querySelector('#ms-custom').addEventListener('click', () => openMilestoneForm(s, null, null));
  main.querySelector('#ms-auto-pref').addEventListener('change', async (e) => {
    const on = e.target.checked;
    try {
      ({ user: App.user } = await Api.put('/api/auth/prefs', { msAuto: on }));
      toast(on ? t('Meilensteine werden automatisch erkannt') : t('Automatische Erkennung aus'));
      redraw();
    } catch (ex) { e.target.checked = !on; toast(ex.message, true); }
  });
}

/**
 * The drawer of one milestone: `entry` (catalogue, from msState) or a custom
 * record `custom` (null + no entry = a new custom one). Date (default: the
 * detected one, else today), the activity it happened on (the person's ski
 * activities in the user's log, newest first), note. Records of other
 * accounts are only shown.
 */
function openMilestoneForm(state, entry, custom) {
  const person = state.person;
  const isCustom = !entry;
  const rec = isCustom ? custom : entry.own;
  // a kid account (1.1.21) only looks: recorded ones open read-only, open ones not at all
  const kid = App.user?.role === 'kid';
  if (kid && !(isCustom ? custom : entry.shown)) return;
  const readOnly = kid || (isCustom ? !!(custom && !custom.editable) : !entry.own && !!entry.shown);
  const foreign = isCustom ? (readOnly ? custom : null) : readOnly ? entry.shown : null;
  const autoAct = entry?.auto?.act || null;
  const title = isCustom ? (custom ? custom.title : t('Eigener Meilenstein')) : t(entry.m.label);
  const today = ymd(new Date());
  const date = rec ? rec.date || '' : autoAct && autoAct.date_precision === 'day' ? autoAct.date : today;
  // the person's activities in the user's own log (only those can be linked)
  const picks = state.acts.filter((a) => a.src === 'log').slice().reverse().slice(0, 400);
  const actId = rec ? picks.find((a) => msOnAct(rec, a))?.id || null : autoAct?.src === 'log' ? autoAct.id : null;
  const optLabel = (a) => [msDateText(a) || t('ohne Datum'), a.location || '–', typeLabel('ski', a.type, true)].join(' · ');
  const others = !isCustom ? entry.items.filter((i) => !i.editable && i !== foreign) : [];
  const otherLine = (i) => `<li>${esc(t('von {user}', { user: i.by }))}: ${esc(i.date ? msDateText(i) : t('ohne Datum'))}${i.place ? ` · ${esc(i.place)}` : ''}${i.note ? ` – ${esc(i.note)}` : ''}</li>`;
  const { el } = openDrawer(`
    <div class="drawer-head">
      <button class="btn ghost icon-btn" data-close title="${t('Schließen')}" aria-label="${t('Schließen')}">${icon('x')}</button>
      <h2>${esc(title)}</h2>
      ${readOnly ? '' : `<button class="btn primary" form="msform" type="submit">${t('Speichern')}</button>`}
    </div>
    <div class="drawer-body">
      <div class="ms-form-who"><span class="ms-ico">${icon(isCustom ? 'medal' : entry.m.icon)}</span><span class="ms-text"><b>${esc(title)}</b><span class="muted small">${esc(t('Meilenstein von {name}', { name: msPersonName(person) }))}</span></span></div>
      ${readOnly ? `<div class="ms-readonly card">
          <p style="margin:0"><b>${esc(t('Eingetragen von {user}', { user: foreign.by }))}</b></p>
          <p class="muted" style="margin:6px 0 0">${esc(foreign.date ? msDateText(foreign) : t('ohne Datum'))}${foreign.place ? ` · ${esc(foreign.place)}` : ''}</p>
          ${foreign.note ? `<p style="margin:6px 0 0">${esc(foreign.note)}</p>` : ''}
          ${msDayOf(foreign) ? `<p style="margin:10px 0 0"><a class="btn sm" href="#/day/${msDayOf(foreign).id}">${icon('calendar')}${t('Zum Tag')}</a></p>` : ''}
          <p class="muted small" style="margin:10px 0 0">${t('Nur die Person, die ihn eingetragen hat, kann ihn ändern.')}</p></div>` : `
      <form id="msform" class="form" autocomplete="off">
        ${isCustom ? `<label class="field full"><span>${t('Titel')}</span><input name="title" maxlength="80" required value="${esc(custom?.title || '')}" placeholder="${esc(t('z. B. Erster Kaiserschmarrn auf der Hütte'))}"></label>` : ''}
        <label class="field"><span>${t('Datum')}</span><input type="date" name="date" value="${esc(date)}" max="${today}"></label>
        <label class="field full"><span>${t('Aktivität (optional)')}</span><select name="activity_id"><option value="">${t('– keine –')}</option>${picks.map((a) => `<option value="${a.id}" ${a.id === actId ? 'selected' : ''}>${esc(optLabel(a))}</option>`).join('')}</select>
          <span class="hint">${picks.length ? t('Die Auswahl übernimmt das Datum.') : person.id === 'self' ? t('Noch keine Skitage im Logbuch.') : t('Noch keine Skitage mit {name} in der Crew.', { name: person.name })}</span></label>
        <label class="field full"><span>${t('Notiz')}</span><textarea name="note" maxlength="300" placeholder="${esc(t('Wie war es? Wer war dabei?'))}">${esc(rec?.note || '')}</textarea></label>
        ${!rec && entry?.auto ? `<p class="muted small full" style="margin:0">${t('Automatisch erkannt – speichern, um ihn mit Datum und Notiz festzuhalten.')}</p>` : ''}
        <div class="error-text full" id="ms-error" hidden></div>
        ${rec ? `<div class="full"><button type="button" class="btn danger" id="ms-del">${icon('trash')}${t('Meilenstein entfernen')}</button></div>` : ''}
      </form>`}
      ${others.length ? `<div class="ms-others"><span class="muted small">${t('Auch eingetragen')}</span><ul class="small">${others.map(otherLine).join('')}</ul></div>` : ''}
    </div>`);
  const done = (list) => {
    App.milestones = list;
    closeDrawer();
    renderView(App.view || 'milestones');
  };
  if (readOnly) return;
  const form = el.querySelector('#msform');
  form.activity_id.addEventListener('change', () => {
    const a = picks.find((x) => String(x.id) === form.activity_id.value);
    if (a && a.date_precision === 'day') form.date.value = a.date;
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = el.querySelector('#ms-error');
    err.hidden = true;
    const body = { date: form.date.value || null, activity_id: form.activity_id.value ? Number(form.activity_id.value) : null, note: form.note.value };
    if (isCustom) body.title = form.title.value;
    try {
      const list = rec ? await Api.put(`/api/milestones/${rec.id}`, body)
        : await Api.post('/api/milestones', { ...body, crew_id: person.crewId, key: isCustom ? 'custom' : entry.m.key });
      done(list);
      toast(t('Gespeichert'));
    } catch (ex) { err.textContent = msError(ex); err.hidden = false; }
  });
  el.querySelector('#ms-del')?.addEventListener('click', async () => {
    if (!(await confirmDialog(t('Meilenstein entfernen?'), t('Nur der Eintrag wird gelöscht – deine Tage bleiben.'), t('Entfernen')))) return;
    try { done(await Api.del(`/api/milestones/${rec.id}`)); } catch (ex) { toast(msError(ex), true); }
  });
}

/** The API's English errors in the UI language. */
function msError(ex) {
  const m = String(ex?.message || '');
  if (/^date must be/.test(m)) return t('Bitte ein gültiges Datum eintragen.');
  if (/^title is required/.test(m)) return t('Bitte einen Titel eintragen.');
  if (/^title must be/.test(m)) return t('Der Titel darf höchstens 80 Zeichen lang sein.');
  if (/^note must be/.test(m)) return t('Die Notiz darf höchstens 300 Zeichen lang sein.');
  if (/^Activity not found/.test(m)) return t('Diese Aktivität gibt es nicht mehr.');
  if (/^Crew member not found/.test(m)) return t('Diese Person gibt es nicht mehr in deiner Crew.');
  return m;
}
