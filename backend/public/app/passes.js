/* Season passes (FTT and others): what a ski day cost over a season, for
   you and the family members on the pass. Prices come from /api/passes
   (App.passes); days are counted from the activities:
   - you: a day with an activity whose "Liftkarte / Pass" field names the
     pass (for FTT also "Freizeitticket …") – skiing, and in summer hiking,
     paragliding and downhill biking (sports.js has the field there too),
   - a member: such an activity that also has the member in its crew.
   Only days inside the pass's validity count (valid_from – valid_to: the
   FTT runs 1 Oct – 30 Sep, so summer days count too); a pass without dates
   covers its season. A family pass has one price, shared evenly by
   everyone on it; otherwise each person has their own price. The Skisaison
   tab (and the overview's ski chip) shows every pass valid in the season;
   hiking, paragliding and bike show the passes used there in the period.
   Edited in a drawer (openPassForm), with presets for the usual passes.
   Loaded before app.js; uses lib.js and app.js globals at call time. */

/** Euros: cents only where there are any (322,50 € – 1.290 €), always for a per-day price. */
const fmtEuro = (n, cents = false) => (n == null || !Number.isFinite(n) ? '–'
  : new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'EUR', minimumFractionDigits: cents || Math.round(n * 100) % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(n));

/* Usual passes: name as written in the activities, and the validity for
   the season starting in year y (summer passes: the summer after it). The
   form fills these in; every date can be changed. Sources: freizeitticket.at
   (AGB: 1 Oct – 30 Sep), Snow Card Tirol FAQ 2025/26 (1 Oct – 15 May),
   Gravity Card 2026 (4 Apr – 8 Nov 2026; other years: about Apr – Nov). */
const PASS_PRESETS = [
  { name: 'FTT', label: 'Freizeitticket Tirol (FTT)', dates: (y) => [`${y}-10-01`, `${y + 1}-09-30`] },
  { name: 'Snow Card Tirol', label: 'Snow Card Tirol', dates: (y) => [`${y}-10-01`, `${y + 1}-05-15`] },
  { name: 'Gravity Card', label: 'Gravity Card', summer: true, dates: (y) => (y === 2026 ? ['2026-04-04', '2026-11-08'] : [`${y}-04-01`, `${y}-11-15`]) },
];
const presetOf = (name) => PASS_PRESETS.find((p) => p.name.toLowerCase() === String(name || '').trim().toLowerCase()) || null;
/** A preset's dates for a season as the app shows it ('2025/26' or, southern, '2026'). */
function presetDates(preset, season) {
  const y = seasonStart(season);
  return preset.dates(preset.summer && !isSouth() ? y + 1 : y);
}
/** First and last day of a season or year: ['YYYY-MM-DD', 'YYYY-MM-DD']. */
function periodRange(p, kind) {
  const y = seasonStart(String(p));
  if (kind === 'season' && !isSouth()) return [`${y}-08-01`, `${y + 1}-07-31`];
  return [`${y}-01-01`, `${y}-12-31`];
}
/** When a pass is valid: its dates, else its whole season. */
const passRange = (p) => (p.valid_from && p.valid_to ? [p.valid_from, p.valid_to] : periodRange(p.season, 'season'));
/** The date a day counts on (month-only entries: the 15th), or null. */
const dayKey = (d) => (d.date_precision === 'day' ? d.date : d.date_precision === 'month' ? `${d.date}-15` : null);
const fmtRange = ([a, b]) => `${parseYMD(a).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' })} – ${parseYMD(b).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' })}`;

/** Does activity a use the pass called `name`? */
function usesPass(a, name) {
  const p = String(a.details?.pass || '').trim().toLowerCase();
  if (!p) return false;
  const n = name.trim().toLowerCase();
  return p === n || (n === 'ftt' && /^freizeitticket/.test(p));
}

/**
 * Days and cost per person of one pass: { people: [{ name, me, days, cost,
 * perDay }], total, days, perDay, dayPrice, breakEven, saved }. cost is
 * null when no price is known.
 */
function passStats(pass, days = App.days) {
  const people = [{ name: t('Ich'), me: true, days: 0, other: 0 }, ...pass.members.map((m) => ({ name: m.name, days: 0, price: m.price }))];
  const lc = people.map((p) => (p.me ? null : p.name.toLowerCase()));
  const [from, to] = passRange(pass);
  for (const d of days) {
    const k = dayKey(d);
    if (!k || k < from || k > to) continue;
    const acts = d.activities.filter((a) => usesPass(a, pass.name));
    if (!acts.length) continue;
    const w = d.day_count || 1;
    people[0].days += w;
    if (!acts.some((a) => a.sport === 'ski')) people[0].other += w; // a summer day: hike, flight, bike park
    const crew = new Set(acts.flatMap((a) => squadNames(a.squad).map((n) => n.toLowerCase())));
    people.forEach((p, i) => { if (!p.me && crew.has(lc[i])) p.days += w; });
  }
  const share = pass.family && pass.price != null ? pass.price / people.length : null;
  for (const p of people) {
    p.cost = pass.family ? share : p.me ? pass.price : p.price;
    p.perDay = p.cost != null && p.days ? p.cost / p.days : null;
  }
  const known = people.filter((p) => p.cost != null);
  const total = known.length ? known.reduce((s, p) => s + p.cost, 0) : null;
  const allDays = people.reduce((s, p) => s + p.days, 0);
  const me = people[0];
  const dp = pass.day_price;
  return {
    people,
    total,
    days: allDays,
    perDay: total != null && allDays ? total / allDays : null,
    dayPrice: dp,
    // your own days from which the pass beats day tickets, and what it saved
    breakEven: dp && me.cost != null ? Math.ceil(me.cost / dp) : null,
    saved: dp && me.cost != null ? me.days * dp - me.cost : null,
  };
}

/** Sports whose activities can have a pass (the `pass` field in sports.js). */
const PASS_SPORTS = ['ski', 'hiking', 'paragliding', 'bike'];
/** Has a pass been used for `sport` (inside its validity, and inside [from, to] if given)? */
function passUsedFor(p, sport, from = '0000', to = '9999') {
  const [a, b] = passRange(p);
  return App.days.some((d) => { const k = dayKey(d); return k && k >= a && k <= b && k >= from && k <= to && d.activities.some((x) => x.sport === sport && usesPass(x, p.name)); });
}
/**
 * The passes a view shows: the ski view every pass valid in its season (it
 * is where they are kept); hiking, paragliding and bike the ones used for
 * that sport in the period. period 'all': every pass (used for the sport).
 */
function passesFor(period, kind, sport) {
  const all = App.passes || [];
  if (period === 'all') return sport === 'ski' ? all : all.filter((p) => passUsedFor(p, sport));
  const [from, to] = periodRange(period, kind);
  // A season shows the passes of that season only: an FTT (1 Oct – 30 Sep)
  // overlaps the next season's August and September, and showing it there
  // hid that season's own "add a pass" card and made deleting it look like
  // it vanished from both. Overlap decides only for calendar years, and for a
  // pass saved under the other hemisphere's season format.
  const sameFormat = (p) => /\//.test(p.season) === /\//.test(period);
  const valid = all.filter((p) => {
    if (kind === 'season' && sameFormat(p)) return p.season === period;
    const [a, b] = passRange(p); return a <= to && b >= from;
  });
  return sport === 'ski' ? valid : valid.filter((p) => passUsedFor(p, sport, from, to));
}
/** Pass names in a season's activities, while no price is entered: the card offers to add it. */
const passNamesUsed = (season) => [...new Set(App.days.filter((d) => seasonOfDay(d) === season)
  .flatMap((d) => d.activities.filter((a) => String(a.details?.pass || '').trim()).map((a) => a.details.pass.trim())))];
const passTitle = (p) => presetOf(p.name)?.label || p.name;

/** The Saisonkarte cards of an overview: one period, or all of them (a table). */
function passCardHtml(period, kind = 'season', sport = 'ski') {
  if (!PASS_SPORTS.includes(sport)) return '';
  const head = (sub, btn, title = t('Saisonkarte')) => `<div class="card-head"><div><h2>${esc(title)}</h2><div class="card-sub">${sub}</div></div><div class="spacer"></div>${btn}</div>`;
  const addBtn = (season) => `<button class="btn sm" data-pass-add="${esc(season)}">${icon('plus')}${t('Saisonkarte')}</button>`;
  if (period === 'all') {
    const rows = passesFor('all', kind, sport).map((p) => ({ p, s: passStats(p) })).sort((a, b) => (passRange(a.p)[0] < passRange(b.p)[0] ? 1 : -1));
    if (!rows.length) return '';
    return `<section class="card pass-card">${head(t('Was ein Tag mit der Karte gekostet hat'), '')}
      <div class="table-scroll"><table class="data pass-hist"><thead><tr><th>${t('Gültig')}</th><th>${t('Liftkarte')}</th><th>${t('Preis')}</th><th>${t('Tage')}</th><th>${t('€ pro Tag')}</th></tr></thead>
      <tbody>${rows.map(({ p, s }) => `<tr data-pass-edit="${p.id}" class="clickable"><td style="white-space:nowrap">${esc(fmtRange(passRange(p)))}</td><td>${esc(p.name)}${p.members.length ? ` <span class="muted small">· ${tn(s.people.length, '{n} Person', '{n} Personen')}</span>` : ''}</td>
        <td>${fmtEuro(s.total)}</td><td>${fmtInt(s.days)}</td><td><b>${fmtEuro(s.perDay, true)}</b></td></tr>`).join('')}</tbody></table></div></section>`;
  }
  const list = passesFor(period, kind, sport);
  if (!list.length && (sport !== 'ski' || readOnly())) return '';
  if (!list.length) {
    const used = passNamesUsed(period);
    const known = used.find((n) => /^ftt$|^freizeitticket/i.test(n)) || used[0];
    return `<section class="card pass-card">${head(known ? t('Wie viel hat dich ein Skitag mit „{pass}“ gekostet? Trag den Preis ein.', { pass: esc(known) }) : t('Trag den Preis deiner Saisonkarte ein (z. B. Freizeitticket Tirol) – die App rechnet aus, was dich ein Skitag gekostet hat.'), addBtn(period))}</section>`;
  }
  return list.map((p, i) => passOneHtml(p, { sport, add: sport === 'ski' && i === list.length - 1 ? period : null })).join('');
}

/** One pass's card; `add`: a period for the small "+" (another pass). Also used by the Kosten page. */
function passOneHtml(p, { sport = 'ski', add = null } = {}) {
  const head = (sub, btn, title) => `<div class="card-head"><div><h2>${esc(title)}</h2><div class="card-sub">${sub}</div></div><div class="spacer"></div>${btn}</div>`;
    const s = passStats(p);
    const me = s.people[0];
    const tiles = [
      [me.other || sport !== 'ski' ? t('€ pro Tag') : t('€ pro Skitag'), fmtEuro(me.perDay, true), !me.days ? t('noch kein Tag mit der Karte')
        : me.other && me.other < me.days ? t('{ski} Skitage + {other} ohne Ski', { ski: fmtInt(me.days - me.other), other: fmtInt(me.other) })
          : tn(me.days, '{n} Tag mit der Karte', '{n} Tage mit der Karte')],
      [p.family ? t('Dein Anteil') : t('Preis'), fmtEuro(me.cost), p.family ? t('Familienpreis {price} ÷ {n}', { price: fmtEuro(p.price), n: s.people.length }) : ''],
    ];
    if (s.dayPrice) {
      tiles.push(s.saved >= 0
        ? [t('Gespart'), fmtEuro(Math.round(s.saved)), t('gegenüber Tageskarten zu {price}', { price: fmtEuro(s.dayPrice) })]
        : [t('Rechnet sich ab'), tn(s.breakEven, 'Tag {n}', 'Tag {n}'), tn(s.breakEven - me.days, 'noch {n} Tag', 'noch {n} Tage')]);
    }
    const family = s.people.length > 1 ? `<div class="table-scroll" style="margin-top:12px"><table class="data"><thead><tr><th>${t('Wer')}</th><th>${t('Tage')}</th><th>${p.family ? t('Anteil') : t('Preis')}</th><th>${t('€ pro Tag')}</th></tr></thead>
      <tbody>${s.people.map((x) => `<tr><td>${esc(x.name)}</td><td>${fmtInt(x.days)}</td><td>${fmtEuro(x.cost)}</td><td><b>${fmtEuro(x.perDay, true)}</b></td></tr>`).join('')}
      <tr class="total"><td>${t('Familie gesamt')}</td><td>${fmtInt(s.days)}</td><td>${fmtEuro(s.total)}</td><td><b>${fmtEuro(s.perDay, true)}</b></td></tr></tbody></table></div>
      <p class="muted small" style="margin:8px 0 0">${t('Ein Familienmitglied zählt an Tagen, an denen es bei einer Aktivität mit dieser Karte in der Crew steht.')}</p>` : '';
    return `<section class="card pass-card">${head(`${p.family ? `${t('Familienkarte')} · ` : `${t('Saisonkarte')} · `}${esc(fmtRange(passRange(p)))}`,
      `<div class="pass-head-btns"><button class="btn sm" data-pass-edit="${p.id}">${icon('edit')}${t('Bearbeiten')}</button>${add ? `<button class="btn sm ghost" data-pass-add="${esc(add)}" title="${t('Weitere Saisonkarte')}" aria-label="${t('Weitere Saisonkarte')}">${icon('plus')}</button>` : ''}</div>`, passTitle(p))}
      <div class="records pass-tiles">${tiles.map(([l, v, w]) => `<div class="record static"><div class="label">${esc(l)}</div><div class="value">${esc(v)}</div><div class="where">${esc(w)}</div></div>`).join('')}</div>
      ${family}</section>`;
}

/** Wires the buttons of passCardHtml inside `root`. */
function wirePassCards(root) {
  root.querySelectorAll('[data-pass-add]').forEach((b) => b.addEventListener('click', () => openPassForm(null, b.dataset.passAdd)));
  root.querySelectorAll('[data-pass-edit]').forEach((b) => b.addEventListener('click', () => openPassForm((App.passes || []).find((p) => p.id === Number(b.dataset.passEdit)))));
}

/** Add or edit a season pass (drawer). */
function openPassForm(pass, season = currentSeason()) {
  if (readOnly()) return; // a kid account only looks (1.1.20)
  const cur = pass || { season, name: 'FTT', price: null, family: false, members: [], day_price: null, valid_from: null, valid_to: null };
  if (!pass) [cur.valid_from, cur.valid_to] = presetDates(PASS_PRESETS[0], season);
  const seasons = [...new Set([...periods('season', sportDays('ski')), currentSeason(), seasonLabel(seasonStart(currentSeason()) + 1), cur.season])].sort().reverse();
  const names = [...new Set(['FTT', ...App.days.flatMap((d) => d.activities.map((a) => String(a.details?.pass || '').trim())).filter(Boolean)])].slice(0, 30);
  const crewNames = [...new Set([...(App.crew || []).map((c) => c.name), ...computeStats(sportDays('ski'), catsFor('ski')).crew.map((c) => c.name)])].slice(0, 40);
  const v = (x) => (x == null ? '' : esc(x));
  const { el } = openDrawer(`
    <div class="drawer-head">
      <button class="btn ghost icon-btn" data-close title="${t('Abbrechen')}" aria-label="${t('Abbrechen')}">${icon('x')}</button>
      <h2>${pass ? t('Saisonkarte bearbeiten') : t('Neue Saisonkarte')}</h2>
      <button class="btn primary" form="passform" type="submit">${t('Speichern')}</button>
    </div>
    <div class="drawer-body">
      <form id="passform" class="form" autocomplete="off">
        <label class="field"><span>${t('Saison')}</span><select name="season">${seasons.map((s) => `<option ${s === cur.season ? 'selected' : ''}>${esc(s)}</option>`).join('')}</select></label>
        <label class="field"><span>${t('Vorlage')}</span><select name="preset">${PASS_PRESETS.map((x) => `<option value="${esc(x.name)}" ${presetOf(cur.name) === x ? 'selected' : ''}>${esc(x.label)}</option>`).join('')}<option value="" ${presetOf(cur.name) ? '' : 'selected'}>${t('Andere Karte')}</option></select></label>
        <label class="field"><span>${t('Liftkarte')}</span><input name="name" maxlength="60" required value="${v(cur.name)}" list="dl-passnames">
          <span class="hint">${t('So wie im Feld „Liftkarte / Pass“ deiner Aktivitäten – Skifahren, auch Wandern, Paragleiten und Bikepark')}</span></label>
        <datalist id="dl-passnames">${names.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
        <div class="field full"><span>${t('Gültig')}</span><div class="pass-dates"><input type="date" name="valid_from" value="${v(cur.valid_from)}" aria-label="${t('Gültig ab')}"><span aria-hidden="true">–</span><input type="date" name="valid_to" value="${v(cur.valid_to)}" aria-label="${t('Gültig bis')}"></div>
          <span class="hint" id="pass-dates-hint"></span></div>
        <label class="check full"><input type="checkbox" name="family" ${cur.family ? 'checked' : ''}>${t('Familienkarte – ein Preis für alle')}</label>
        <label class="field"><span id="pass-price-label"></span><input name="price" type="number" min="0" step="0.01" inputmode="decimal" value="${v(cur.price)}" placeholder="€"></label>
        <label class="field"><span>${t('Tageskarte zum Vergleich (optional)')}</span><input name="day_price" type="number" min="0" step="0.01" inputmode="decimal" value="${v(cur.day_price)}" placeholder="€"></label>
        <div class="field full"><span>${t('Familienmitglieder')}</span>
          <div class="hint" style="margin:0 0 6px">${t('Sie zählen an Tagen, an denen sie bei einer Aktivität mit dieser Karte in der Crew stehen.')}</div>
          <div id="pass-members" class="pass-members"></div>
          <button type="button" class="btn sm" id="pass-add-member" style="margin-top:6px">${icon('plus')}${t('Person hinzufügen')}</button>
          <datalist id="dl-passcrew">${crewNames.map((n) => `<option value="${esc(n)}">`).join('')}</datalist></div>
        <div class="error-text full" id="pass-error" hidden></div>
        ${pass ? `<div class="full gear-form-del"><button type="button" class="btn danger" id="pass-del">${icon('trash')}${t('Saisonkarte löschen')}</button></div>` : ''}
      </form>
    </div>`);
  const form = el.querySelector('#passform');
  const box = el.querySelector('#pass-members');
  const memberRow = (m = { name: '', price: null }) => {
    const row = document.createElement('div');
    row.className = 'pass-member';
    row.innerHTML = `<input name="m_name" maxlength="60" list="dl-passcrew" value="${v(m.name)}" placeholder="${t('Name, z. B. Anna')}" aria-label="${t('Name')}">
      <input name="m_price" type="number" min="0" step="0.01" inputmode="decimal" value="${v(m.price)}" placeholder="€" aria-label="${t('Preis')}">
      <button type="button" class="btn ghost icon-btn" title="${t('Entfernen')}" aria-label="${t('Entfernen')}">${icon('x')}</button>`;
    row.querySelector('button').addEventListener('click', () => row.remove());
    box.appendChild(row);
    return row;
  };
  cur.members.forEach((m) => memberRow(m));
  // presets fill in name and dates; dates changed by hand stay until another preset is picked
  let datesTouched = !!pass;
  const hint = () => {
    const pre = presetOf(form.name.value);
    const exp = pre && presetDates(pre, form.season.value);
    el.querySelector('#pass-dates-hint').textContent = exp && (form.valid_from.value !== exp[0] || form.valid_to.value !== exp[1])
      ? t('Üblich für {pass}: {range}', { pass: pre.label, range: fmtRange(exp) }) : !form.valid_from.value ? t('Leer = die ganze Saison') : '';
  };
  const fill = () => {
    const pre = presetOf(form.name.value);
    if (pre && !datesTouched) [form.valid_from.value, form.valid_to.value] = presetDates(pre, form.season.value);
    hint();
  };
  form.preset.addEventListener('change', () => {
    if (form.preset.value) form.name.value = form.preset.value;
    else if (presetOf(form.name.value)) form.name.value = '';
    datesTouched = false;
    if (!form.preset.value) { form.valid_from.value = ''; form.valid_to.value = ''; form.name.focus(); }
    fill();
  });
  form.season.addEventListener('change', fill);
  form.name.addEventListener('input', () => { form.preset.value = presetOf(form.name.value)?.name || ''; fill(); });
  for (const f of [form.valid_from, form.valid_to]) f.addEventListener('change', () => { datesTouched = true; hint(); });
  hint();
  const sync = () => {
    const fam = form.family.checked;
    el.querySelector('#pass-price-label').textContent = fam ? t('Familienpreis gesamt') : t('Dein Preis');
    box.classList.toggle('family', fam);
  };
  form.family.addEventListener('change', () => { sync(); if (form.family.checked && !box.children.length) memberRow().querySelector('input').focus(); });
  sync();
  el.querySelector('#pass-add-member').addEventListener('click', () => memberRow().querySelector('input').focus());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = el.querySelector('#pass-error');
    err.hidden = true;
    const members = [...box.querySelectorAll('.pass-member')].map((r) => ({ name: r.querySelector('[name=m_name]').value, price: r.querySelector('[name=m_price]').value || null }))
      .filter((m) => m.name.trim());
    const body = { id: pass?.id, season: form.season.value, name: form.name.value, price: form.price.value || null, family: form.family.checked, members, day_price: form.day_price.value || null,
      valid_from: form.valid_from.value || null, valid_to: form.valid_to.value || null };
    try {
      App.passes = await Api.put('/api/passes', body);
      closeDrawer();
      renderView(App.view);
      toast(t('Gespeichert'));
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  });
  el.querySelector('#pass-del')?.addEventListener('click', async () => {
    if (!(await confirmDialog(t('Saisonkarte löschen?'), t('Nur der Preis wird gelöscht – deine Tage bleiben.'), t('Löschen')))) return;
    try { App.passes = await Api.del(`/api/passes/${pass.id}`); closeDrawer(); renderView(App.view); } catch (ex) { toast(ex.message, true); }
  });
}
