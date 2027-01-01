/* The Kosten page (#/costs, a page of Mehr): what the outdoor days cost, per
   calendar year or ski season, or over everything:
   - season passes (App.passes): the price (family: the whole family price;
     else yours + the members' own), in the period of its validity's start
     (season view: its season); cards as in the ski view (passOneHtml),
   - day tickets: the € amounts in the activities' ticket fields (ski
     "Preis" = ticket_price, downhill "Lift- / Bike-Ticket" = bike_ticket),
     on the activity's day,
   - gear (App.gear): its purchase price, in the period of its purchase
     date (without one: only under "Alle"), with € per day of use.
   Nothing is stored here; it all comes from the days, passes and gear.
   Loaded before app.js; uses lib.js, passes.js and app.js globals at call time. */

/** Activity fields that hold what was paid on the day. */
const TICKET_FIELDS = ['ticket_price', 'bike_ticket'];
/** Every € amount in a text, added up ("39€ Tageskarte, 25€ Bike-Ticket" → 64); a bare number counts too. */
function euroSum(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  if (/^\d+(?:[.,]\d{1,2})?$/.test(s)) return Number(s.replace(',', '.'));
  const all = [...s.matchAll(/(\d+(?:[.,]\d{1,2})?)\s*(?:€|eur\b|euro\b)|€\s*(\d+(?:[.,]\d{1,2})?)/gi)];
  return all.length ? all.reduce((sum, m) => sum + Number((m[1] || m[2]).replace(',', '.')), 0) : null;
}

/** 'year' or 'season', kept in the browser. */
const costKind = () => (localStorage.getItem('odd_cost_kind') === 'season' ? 'season' : 'year');
const costPeriodOfDate = (date, kind) => (!date ? null : kind === 'season' ? seasonOf(date) : date.slice(0, 4));
const passPeriod = (p, kind) => (kind === 'season' ? p.season : passRange(p)[0].slice(0, 4));
/** What a pass cost the family/everyone on it (null: no price). */
function passTotal(p) {
  if (p.family) return p.price;
  const all = [p.price, ...p.members.map((m) => m.price)].filter((x) => x != null);
  return all.length ? all.reduce((a, b) => a + b, 0) : null;
}

/** Everything with a price, each tagged with its period. */
function costItems(kind) {
  const tickets = [];
  for (const d of App.days) {
    for (const a of d.activities) {
      const amount = TICKET_FIELDS.reduce((s, k) => s + (euroSum(a.details?.[k]) || 0), 0);
      if (amount > 0) tickets.push({ d, a, amount, period: periodOf(d, kind) });
    }
  }
  const passes = (App.passes || []).map((p) => ({ p, amount: passTotal(p), period: passPeriod(p, kind), stats: passStats(p) }));
  const gear = (App.gear || []).filter((g) => g.price != null).map((g) => ({ g, amount: g.price, period: costPeriodOfDate(g.bought, kind) }));
  return { tickets, passes, gear };
}

function viewCosts(main) {
  const kind = costKind();
  const items = costItems(kind);
  const periodsSet = new Set([...items.tickets, ...items.passes, ...items.gear].map((x) => x.period).filter(Boolean));
  const list = [...periodsSet].sort().reverse();
  const saved = localStorage.getItem(`odd_cost_period_${kind}`);
  const period = saved === 'all' || list.includes(saved) ? saved : list[0] || 'all';
  const inP = (x) => period === 'all' || x.period === period;
  const tickets = items.tickets.filter(inP).sort((a, b) => byDateDesc(a.d, b.d));
  const passes = items.passes.filter(inP);
  const gear = items.gear.filter(inP).sort((a, b) => String(b.g.bought || '').localeCompare(String(a.g.bought || '')));
  const sum = (xs) => xs.reduce((s, x) => s + (x.amount || 0), 0);
  const tPass = sum(passes); const tTick = sum(tickets); const tGear = sum(gear);
  const total = tPass + tTick + tGear;
  // outdoor days of the period (all sports, a day once, weighted by day_count)
  const days = App.days.filter((d) => period === 'all' || periodOf(d, kind) === period).reduce((s, d) => s + (d.day_count || 1), 0);
  const hasAny = items.tickets.length || items.passes.length || items.gear.length;
  const label = (p) => (p === 'all' ? t('Alle') : p);
  main.innerHTML = `
    <div class="page-head"><a class="btn sm ghost back" href="#/settings">${icon('back')}${t('Mehr')}</a><h1>${t('Kosten')}</h1><div class="spacer"></div>
      <div class="seg" role="group" aria-label="${t('Zeitraum')}"><button type="button" data-ck="year" class="${kind === 'year' ? 'active' : ''}">${t('Jahr')}</button><button type="button" data-ck="season" class="${kind === 'season' ? 'active' : ''}">${t('Wintersaison')}</button></div></div>
    ${!hasAny ? `<div class="card empty-state">${icon('chart', 'big')}<h2>${t('Noch keine Kosten')}</h2>
      <p>${t('Hier landet, was deine Tage draußen kosten: Saisonkarten (Wintersaison-Tab), Tagestickets (Feld „Preis“ beim Skifahren, „Lift- / Bike-Ticket“ beim Downhill) und der Kaufpreis deiner Ausrüstung (Mehr → Ausrüstung).')}</p></div>` : `
    <div class="cost-stack"><div class="seasonbar" role="tablist" aria-label="${kind === 'season' ? t('Saison') : t('Jahr')}">
      ${['all', ...list].map((p) => `<button class="chip ${p === period ? 'active' : ''}" data-cp="${esc(p)}">${esc(label(p))}</button>`).join('')}
    </div>
    <div class="tiles tiles-4 cost-tiles">
      <div class="tile"><div class="label">${icon('chart')}${t('Gesamt')}</div><div class="value">${fmtEuro(total)}</div><div class="foot">${days ? t('{price} pro Tag draußen ({n})', { price: fmtEuro(total / days, true), n: fmtInt(days) }) : ''}</div></div>
      <div class="tile"><div class="label">${icon('ticket')}${t('Saisonkarten')}</div><div class="value">${fmtEuro(tPass)}</div><div class="foot">${tn(passes.length, '{n} Karte', '{n} Karten')}</div></div>
      <div class="tile"><div class="label">${icon('lift')}${t('Tagestickets')}</div><div class="value">${fmtEuro(tTick)}</div><div class="foot">${tn(tickets.length, '{n} Ticket', '{n} Tickets')}</div></div>
      <div class="tile"><div class="label">${icon('pack')}${t('Ausrüstung')}</div><div class="value">${fmtEuro(tGear)}</div><div class="foot">${tn(gear.length, '{n} Teil gekauft', '{n} Teile gekauft')}</div></div>
    </div>
    ${list.length > 1 ? `<section class="card"><div class="card-head"><div><h2>${kind === 'season' ? t('Kosten pro Saison') : t('Kosten pro Jahr')}</h2></div></div><div id="c-costs"></div></section>` : ''}
    ${passes.length ? `<h2 class="settings-group">${t('Saisonkarten')}</h2><div class="pass-cards cost-stack">${passes.map((x) => passOneHtml(x.p, { sport: 'all' })).join('')}</div>` : ''}
    ${tickets.length ? `<section class="card"><div class="card-head"><div><h2>${t('Tagestickets')}</h2><div class="card-sub">${t('Aus den Feldern „Preis“ (Skifahren) und „Lift- / Bike-Ticket“ (Downhill)')}</div></div></div>
      <div class="table-scroll"><table class="data cost-table"><thead><tr><th>${t('Datum')}</th><th>${t('Ort')}</th><th>${t('Sport')}</th><th>${t('Preis')}</th></tr></thead>
      <tbody>${tickets.map((x) => `<tr class="clickable" data-day="${x.d.id}"><td style="white-space:nowrap">${esc(fmtDayDate(x.d, { long: false, weekday: false }))}</td><td>${esc(x.a.location || '')}</td><td>${esc(typeLabel(x.a.sport, x.a.type, true))}</td><td><b>${fmtEuro(x.amount)}</b></td></tr>`).join('')}
      <tr class="total"><td colspan="3">${t('Gesamt')}</td><td>${fmtEuro(tTick)}</td></tr></tbody></table></div></section>` : ''}
    ${gear.length ? `<section class="card"><div class="card-head"><div><h2>${t('Ausrüstung')}</h2><div class="card-sub">${t('Kaufpreis und was ein Tag damit bisher gekostet hat')}</div></div></div>
      <div class="table-scroll"><table class="data cost-table"><thead><tr><th>${t('Ausrüstung')}</th><th>${t('Preis')}</th><th>${t('Tage')}</th><th>${t('€ pro Tag')}</th></tr></thead>
      <tbody>${gear.map(({ g }) => `<tr class="clickable" data-gear="${g.id}"><td>${esc(g.name)}<div class="muted small">${esc([g.bought ? t('gekauft {date}', { date: fmtDayDate({ date: g.bought, date_precision: 'day' }, { long: false, weekday: false }) }) : '', g.retired ? t('ausgemustert') : ''].filter(Boolean).join(' · '))}</div></td><td>${fmtEuro(g.price)}</td><td>${fmtInt(g.usage.days)}</td><td><b>${g.usage.days ? fmtEuro(g.price / g.usage.days, true) : '–'}</b></td></tr>`).join('')}
      <tr class="total"><td>${t('Gesamt')}</td><td>${fmtEuro(tGear)}</td><td></td><td></td></tr></tbody></table></div></section>` : ''}
    ${(App.gear || []).length && !(App.gear || []).some((g) => g.price != null) ? `<p class="muted small">${t('Tipp: Trag unter Mehr → Ausrüstung den Kaufpreis ein, dann zählt er hier mit.')}</p>` : ''}
    ${period !== 'all' && (App.gear || []).some((g) => g.price != null && !g.bought) ? `<p class="muted small">${t('Ausrüstung ohne Kaufdatum zählt nur unter „Alle“.')}</p>` : ''}</div>`}`;
  main.querySelectorAll('[data-ck]').forEach((b) => b.addEventListener('click', () => { localStorage.setItem('odd_cost_kind', b.dataset.ck); renderView('costs'); }));
  main.querySelectorAll('[data-cp]').forEach((b) => b.addEventListener('click', () => { localStorage.setItem(`odd_cost_period_${kind}`, b.dataset.cp); renderView('costs'); }));
  main.querySelectorAll('tr[data-day]').forEach((r) => r.addEventListener('click', () => { location.hash = `#/day/${r.dataset.day}`; }));
  main.querySelectorAll('tr[data-gear]').forEach((r) => r.addEventListener('click', () => { location.hash = `#/gear/${r.dataset.gear}`; }));
  wirePassCards(main);
  const box = main.querySelector('#c-costs');
  if (box) {
    const ps = [...list].reverse();
    const per = (xs) => ps.map((p) => xs.filter((x) => x.period === p).reduce((s, x) => s + (x.amount || 0), 0));
    const series = [
      { key: 'pass', label: t('Saisonkarten'), color: 'var(--cat-blue)', values: per(items.passes) },
      { key: 'tick', label: t('Tagestickets'), color: 'var(--cat-yellow)', values: per(items.tickets) },
      { key: 'gear', label: t('Ausrüstung'), color: 'var(--cat-aqua)', values: per(items.gear) },
    ].filter((s) => s.values.some(Boolean));
    const chart = columnChart(box, {
      categories: ps.map((p) => ({ key: p, label: kind === 'season' ? shortSeason(p) : p, strong: p === period, onClick: () => { localStorage.setItem(`odd_cost_period_${kind}`, p); renderView('costs'); } })),
      series,
      fmt: (v) => fmtEuro(v),
    });
    const onResize = debounce(() => chart.redraw(), 150);
    window.addEventListener('resize', onResize);
    App.cleanup.push(() => window.removeEventListener('resize', onResize));
  }
}
