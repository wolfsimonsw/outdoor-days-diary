/* Season passes (FTT and others): what a ski day cost over a season, for
   you and the family members on the pass. Prices come from /api/passes
   (App.passes); days are counted from the activities:
   - you: a day with an activity whose "Liftkarte / Pass" field names the
     pass (for FTT also "Freizeitticket …") – skiing, and in summer hiking,
     paragliding and downhill biking (sports.js has the field there too),
   - a member: such an activity that also has the member in its crew.
   A family pass has one price, shared evenly by everyone on it; otherwise
   each person has their own price. Shown in the Skisaison tab (and the
   overview with the ski chip); edited in a drawer (openPassForm).
   Loaded before app.js; uses lib.js and app.js globals at call time. */

/** Euros: cents only where there are any (322,50 € – 1.290 €), always for a per-day price. */
const fmtEuro = (n, cents = false) => (n == null || !Number.isFinite(n) ? '–'
  : new Intl.NumberFormat(LOCALE, { style: 'currency', currency: 'EUR', minimumFractionDigits: cents || Math.round(n * 100) % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(n));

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
  for (const d of days) {
    if (seasonOfDay(d) !== pass.season) continue;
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

const passesOf = (season) => (App.passes || []).filter((p) => p.season === season);
/** Days of a season that used a pass, while no price is entered: the card offers to add it. */
const passNamesUsed = (season) => [...new Set(App.days.filter((d) => seasonOfDay(d) === season)
  .flatMap((d) => d.activities.filter((a) => String(a.details?.pass || '').trim()).map((a) => a.details.pass.trim())))];

/** The Saisonkarte card of the ski view: one season, or all of them. */
function passCardHtml(period) {
  const head = (sub, btn) => `<div class="card-head"><div><h2>${t('Saisonkarte')}</h2><div class="card-sub">${sub}</div></div><div class="spacer"></div>${btn}</div>`;
  const addBtn = (season) => `<button class="btn sm" data-pass-add="${esc(season)}">${icon('plus')}${t('Saisonkarte')}</button>`;
  if (period === 'all') {
    const rows = (App.passes || []).map((p) => ({ p, s: passStats(p) }));
    if (!rows.length) return '';
    return `<section class="card pass-card">${head(t('Was ein Skitag pro Saison gekostet hat'), '')}
      <div class="table-scroll"><table class="data pass-hist"><thead><tr><th>${t('Saison')}</th><th>${t('Liftkarte')}</th><th>${t('Preis')}</th><th>${t('Tage')}</th><th>${t('€ pro Tag')}</th></tr></thead>
      <tbody>${rows.map(({ p, s }) => `<tr data-pass-edit="${p.id}" class="clickable"><td>${esc(p.season)}</td><td>${esc(p.name)}${p.members.length ? ` <span class="muted small">· ${tn(s.people.length, '{n} Person', '{n} Personen')}</span>` : ''}</td>
        <td>${fmtEuro(s.total)}</td><td>${fmtInt(s.days)}</td><td><b>${fmtEuro(s.perDay, true)}</b></td></tr>`).join('')}</tbody></table></div></section>`;
  }
  const list = passesOf(period);
  if (!list.length) {
    const used = passNamesUsed(period);
    const known = used.find((n) => /^ftt$|^freizeitticket/i.test(n)) || used[0];
    return `<section class="card pass-card">${head(known ? t('Wie viel hat dich ein Skitag mit „{pass}“ gekostet? Trag den Preis ein.', { pass: esc(known) }) : t('Trag den Preis deiner Saisonkarte ein (z. B. Freizeitticket Tirol) – die App rechnet aus, was dich ein Skitag gekostet hat.'), addBtn(period))}</section>`;
  }
  return list.map((p) => {
    const s = passStats(p);
    const me = s.people[0];
    const tiles = [
      [me.other ? t('€ pro Tag') : t('€ pro Skitag'), fmtEuro(me.perDay, true), !me.days ? t('noch kein Tag mit der Karte')
        : me.other ? t('{ski} Skitage + {other} ohne Ski', { ski: fmtInt(me.days - me.other), other: fmtInt(me.other) })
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
    return `<section class="card pass-card">${head(`${esc(p.name === 'FTT' ? 'Freizeitticket Tirol (FTT)' : p.name)}${p.family ? ` · ${t('Familienkarte')}` : ''}`,
      `<button class="btn sm" data-pass-edit="${p.id}">${icon('edit')}${t('Bearbeiten')}</button>`)}
      <div class="records pass-tiles">${tiles.map(([l, v, w]) => `<div class="record static"><div class="label">${esc(l)}</div><div class="value">${esc(v)}</div><div class="where">${esc(w)}</div></div>`).join('')}</div>
      ${family}</section>`;
  }).join('');
}

/** Wires the buttons of passCardHtml inside `root`. */
function wirePassCards(root) {
  root.querySelectorAll('[data-pass-add]').forEach((b) => b.addEventListener('click', () => openPassForm(null, b.dataset.passAdd)));
  root.querySelectorAll('[data-pass-edit]').forEach((b) => b.addEventListener('click', () => openPassForm((App.passes || []).find((p) => p.id === Number(b.dataset.passEdit)))));
}

/** Add or edit a season pass (drawer). */
function openPassForm(pass, season = currentSeason()) {
  const cur = pass || { season, name: 'FTT', price: null, family: false, members: [], day_price: null };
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
        <label class="field"><span>${t('Liftkarte')}</span><input name="name" maxlength="60" required value="${v(cur.name)}" list="dl-passnames">
          <span class="hint">${t('So wie im Feld „Liftkarte / Pass“ deiner Aktivitäten – Skifahren, auch Wandern, Paragleiten und Bikepark')}</span></label>
        <datalist id="dl-passnames">${names.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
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
    const body = { id: pass?.id, season: form.season.value, name: form.name.value, price: form.price.value || null, family: form.family.checked, members, day_price: form.day_price.value || null };
    try {
      App.passes = await Api.put('/api/passes', body);
      closeDrawer();
      renderView(App.view);
      toast(t('Gespeichert'));
    } catch (ex) { err.textContent = ex.message; err.hidden = false; }
  });
  el.querySelector('#pass-del')?.addEventListener('click', async () => {
    if (!(await confirmDialog(t('Saisonkarte löschen?'), t('Nur der Preis wird gelöscht – deine Skitage bleiben.'), t('Löschen')))) return;
    try { App.passes = await Api.del(`/api/passes/${pass.id}`); closeDrawer(); renderView(App.view); } catch (ex) { toast(ex.message, true); }
  });
}
