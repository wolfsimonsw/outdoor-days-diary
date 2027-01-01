/* Gear tracker (#/gear, a page of Mehr; #/gear/<id> = one item): the user's
   skis, boots, bikes, shoes, gliders … with how much each was used, the
   expected lifetime and the service interval. Usage comes from GET /api/gear
   (src/gear.js counts it from the linked activities). Also the gear picker
   of the activity form (gearPickHtml) and the helpers the day view, the
   bulk edit and the CSV use. Loaded before app.js; uses its globals (App,
   openDrawer …) at runtime. Kinds: gear-kinds.js. */
'use strict';

const GEAR_KIND = new Map(GEAR_KINDS.map((k) => [k.key, k]));
const gearKind = (key) => GEAR_KIND.get(key) || GEAR_KIND.get('other');
const gearById = (id) => (App.gear || []).find((g) => g.id === Number(id)) || null;
const gearColor = (g) => (gearKind(g.kind).sports[0] ? `var(${sportDef(gearKind(g.kind).sports[0]).color})` : 'var(--text-2)');
const gearIcon = (g) => gearKind(g.kind).icon;
const gearKindLabel = (g) => L10N(gearKind(g.kind).label);

/** Units of lifetime and service interval: label, value from a usage object, format. */
const GEAR_UNITS = {
  km: { label: () => t('Kilometer'), short: () => 'km', of: (u) => u.km, fmt: (v) => gearNum(v, v < 100 ? 1 : 0) },
  hm: { label: () => t('Höhenmeter'), short: () => t('hm'), of: (u) => u.hm, fmt: (v) => fmtInt(v) },
  days: { label: () => t('Tage'), short: (v) => tn(Math.round(v), '{n} Tag', '{n} Tage').replace(/^\S+\s*/, ''), of: (u) => u.days, fmt: (v) => fmtInt(v) },
  h: { label: () => t('Stunden'), short: () => t('h'), of: (u) => u.h, fmt: (v) => gearNum(v, v < 100 ? 1 : 0) },
  activities: { label: () => t('Aktivitäten'), short: () => t('Aktivitäten'), of: (u) => u.activities, fmt: (v) => fmtInt(v) },
};
const gearNum = (v, digits) => new Intl.NumberFormat(LOCALE, { maximumFractionDigits: digits }).format(v || 0);
const gearAmount = (v, unit) => `${GEAR_UNITS[unit].fmt(v)} ${GEAR_UNITS[unit].short(v)}`;

/** Not retired by that date (no date: not retired at all). */
const gearInUseOn = (g, date) => !g.retired || (!!date && g.retired >= date);
/** Gear a new activity of this sport/type gets on its own (as on the server: defaultGearFor). */
function gearDefaultsFor(sport, type, date) {
  return (App.gear || []).filter((g) => (g.defaults.includes(sport) || g.defaults.includes(`${sport}:${type}`))
    && gearInUseOn(g, date) && (!g.bought || !date || g.bought <= date)).map((g) => g.id);
}
/** Gear that belongs to a sport: by its kind or its defaults (kind "Sonstiges" fits all). */
const gearFits = (g, sport) => g.kind === 'other' || gearKind(g.kind).sports.includes(sport) || g.defaults.some((k) => k === sport || k.startsWith(`${sport}:`));

/** Lifetime and service: { pct, used, limit, unit, left } or null. */
function gearMeter(g, which) {
  const limit = which === 'life' ? g.life_value : g.service_value;
  const unit = which === 'life' ? g.life_unit : g.service_unit;
  if (!limit || !unit || !GEAR_UNITS[unit]) return null;
  const used = GEAR_UNITS[unit].of(which === 'life' ? g.usage : g.since_service);
  return { pct: used / limit, used, limit, unit, left: Math.max(0, limit - used) };
}
const gearServiceDue = (g) => !g.retired && (gearMeter(g, 'service')?.pct ?? 0) >= 1;
const meterTone = (m) => (m.pct >= 1 ? 'danger' : m.pct >= 0.85 ? 'warn' : '');
function meterHtml(g, which) {
  const m = gearMeter(g, which);
  if (!m) return '';
  const title = which === 'life' ? t('Lebensdauer') : t('Service');
  const note = which === 'life'
    ? (m.pct >= 1 ? t('Lebensdauer erreicht') : t('noch {left}', { left: gearAmount(m.left, m.unit) }))
    : (m.pct >= 1 ? t('Service fällig') : t('noch {left} bis zum Service', { left: gearAmount(m.left, m.unit) }));
  return `<div class="gear-meter ${meterTone(m)}">
    <div class="gear-meter-head"><span>${icon(which === 'life' ? 'clock' : 'wrench')}${esc(title)}</span><span><b>${esc(gearAmount(m.used, m.unit))}</b> / ${esc(gearAmount(m.limit, m.unit))}</span></div>
    <div class="goal-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(Math.min(1, m.pct) * 100)}" aria-label="${esc(title)}"><i style="width:${Math.min(100, m.pct * 100).toFixed(1)}%"></i></div>
    <div class="gear-meter-note">${esc(note)}</div></div>`;
}

/** The numbers that matter most for an item, biggest first. */
function gearHeadline(g) {
  const u = g.usage;
  const order = [gearKind(g.kind).unit, 'km', 'hm', 'days', 'h'];
  const seen = new Set();
  const out = [];
  for (const k of order) {
    if (seen.has(k)) continue;
    seen.add(k);
    const v = GEAR_UNITS[k].of(u);
    if (v) out.push([k, v]);
  }
  return out.slice(0, 3);
}

/* ---------------- the page ---------------- */
function viewGear(main) {
  const id = Number((location.hash.split('/')[2] || '').replace(/\D/g, ''));
  const g = id ? gearById(id) : null;
  if (id && g) return viewGearItem(main, g);
  const list = App.gear || [];
  const active = list.filter((x) => !x.retired);
  const retired = list.filter((x) => x.retired);
  const due = active.filter(gearServiceDue);
  main.innerHTML = `
    <div class="page-head"><a class="btn sm ghost back" href="#/settings">${icon('back')}${t('Mehr')}</a><h1>${t('Ausrüstung')}</h1><div class="spacer"></div>
      ${list.length ? `<button class="btn primary" id="gear-add">${icon('plus')}${t('Neue Ausrüstung')}</button>` : ''}</div>
    ${list.length ? `<p class="muted small gear-summary">${tn(active.length, '{n} in Gebrauch', '{n} in Gebrauch')}${retired.length ? ` · ${tn(retired.length, '{n} ausgemustert', '{n} ausgemustert')}` : ''}${due.length ? ` · <b class="warn-text">${tn(due.length, '{n} Service fällig', '{n} Services fällig')}</b>` : ''}</p>
      <div class="gear-grid">${active.map(gearCardHtml).join('')}</div>
      ${retired.length ? `<details class="gear-retired"><summary>${t('Ausgemustert ({n})', { n: retired.length })}</summary><div class="gear-grid">${retired.map(gearCardHtml).join('')}</div></details>` : ''}`
    : `<div class="empty-state">${icon('pack', 'big')}<h2>${t('Noch keine Ausrüstung')}</h2>
      <p>${t('Leg deine Ski, Schuhe, Bikes oder Schirme an: Das Tagebuch zählt, wie viele Tage, Kilometer und Stunden sie schon mitgemacht haben, und sagt dir, wann der nächste Service fällig ist.')}</p>
      <p class="small">${t('Mit „Standard für“ bekommt jede neue Aktivität dieser Art die Ausrüstung automatisch – auch bei Garmin-Sync und Import. Ein Strava-Export bringt seine Ausrüstung selbst mit.')}</p>
      <button class="btn primary" id="gear-add-empty">${icon('plus')}${t('Neue Ausrüstung')}</button></div>`}`;
  main.querySelector('#gear-add')?.addEventListener('click', () => openGearForm()); // the empty page has its own button only
  main.querySelector('#gear-add-empty')?.addEventListener('click', () => openGearForm());
  main.querySelectorAll('[data-gear-open]').forEach((c) => {
    const open = () => { location.hash = `#/gear/${c.dataset.gearOpen}`; };
    c.addEventListener('click', open);
    c.addEventListener('keydown', (e) => { if (e.key === 'Enter') open(); });
  });
}

function gearCardHtml(g) {
  const head = gearHeadline(g);
  const last = g.usage.last ? fmtDayDate({ date: g.usage.last, date_precision: 'day' }, { long: false, weekday: false }) : null;
  return `<div class="gear-card${g.retired ? ' retired' : ''}" data-gear-open="${g.id}" tabindex="0" role="link" style="--c:${gearColor(g)}">
    <div class="gear-card-head">
      <span class="gear-ico">${icon(gearIcon(g))}</span>
      <div class="gear-name"><b>${esc(g.name)}</b><span class="muted small">${esc([gearKindLabel(g), g.brand].filter(Boolean).join(' · '))}</span></div>
      ${gearServiceDue(g) ? `<span class="badge warn">${icon('wrench')}${t('Service')}</span>` : ''}
      ${g.retired ? `<span class="badge neutral">${t('ausgemustert')}</span>` : ''}
    </div>
    <div class="gear-nums">${head.length ? head.map(([k, v]) => `<span><b>${esc(GEAR_UNITS[k].fmt(v))}</b> ${esc(GEAR_UNITS[k].short(v))}</span>`).join('') : `<span class="muted">${t('Noch nicht benutzt')}</span>`}</div>
    ${meterHtml(g, 'life')}${g.retired ? '' : meterHtml(g, 'service')}
    <div class="gear-foot muted small">${tn(g.usage.activities, '{n} Aktivität', '{n} Aktivitäten')}${last ? ` · ${t('zuletzt {date}', { date: esc(last) })}` : ''}</div>
  </div>`;
}

/** The activities of an item, newest first, as list rows (grouped by day). */
function gearRows(g) {
  return [...App.days].sort(byDateDesc).map((d) => project(d, 'all')).filter(Boolean)
    .flatMap(actRows).filter((r) => (r.acts[0].gear || []).includes(g.id));
}

function viewGearItem(main, g) {
  const rows = gearRows(g);
  const u = g.usage;
  const fmtD = (date) => (date ? fmtDayDate({ date, date_precision: 'day' }, { long: true, weekday: false }) : '');
  const defaults = g.defaults.map((k) => { const [sp, ty] = k.split(':'); return ty ? `${sportLabel(sp)} – ${typeLabel(sp, ty)}` : t('{sport} (alle Arten)', { sport: sportLabel(sp) }); });
  // usage per year (exact dates only)
  const years = new Map();
  for (const r of rows) {
    if (!r.date || r.date_precision !== 'day') continue;
    const y = r.date.slice(0, 4);
    const e = years.get(y) || { n: 0, days: new Set(), km: 0, hm: 0, h: 0 };
    const a = r.acts[0];
    e.n++; e.days.add(r.day.id); e.km += (a.distance_m || 0) / 1000; e.hm += a.vertical_m || 0; e.h += (a.duration_s || 0) / 3600;
    years.set(y, e);
  }
  const yearRows = [...years].sort((a, b) => b[0].localeCompare(a[0]));
  const field = (label, value) => (value ? `<dt>${esc(label)}</dt><dd>${value}</dd>` : '');
  const start = [g.start_km ? gearAmount(g.start_km, 'km') : '', g.start_days ? gearAmount(g.start_days, 'days') : '', g.start_hours ? gearAmount(g.start_hours, 'h') : ''].filter(Boolean).join(' · ');
  const tiles = [
    [icon('list'), t('Aktivitäten'), fmtInt(u.activities), u.first ? t('seit {date}', { date: fmtDayDate({ date: u.first, date_precision: 'day' }, { long: false, weekday: false }) }) : ''],
    [icon('calendar'), t('Tage'), fmtInt(u.days), ''],
    ...(u.km ? [[icon('route'), t('Distanz'), `${GEAR_UNITS.km.fmt(u.km)} <small>km</small>`, '']] : []),
    ...(u.hm ? [[icon('up'), t('Höhenmeter'), `${fmtInt(u.hm)} <small>${t('hm')}</small>`, '']] : []),
    ...(u.h ? [[icon('clock'), t('Zeit'), `${GEAR_UNITS.h.fmt(u.h)} <small>${t('h')}</small>`, '']] : []),
  ].slice(0, 4);
  main.innerHTML = `
    <div class="page-head"><a class="btn sm ghost back" href="#/gear">${icon('back')}${t('Ausrüstung')}</a>
      <h1 class="gear-title" style="--c:${gearColor(g)}">${icon(gearIcon(g))}${esc(g.name)}</h1>
      ${g.retired ? `<span class="badge neutral">${t('ausgemustert')}</span>` : ''}
      <div class="spacer"></div><button class="btn" id="gear-edit">${icon('edit')}${t('Bearbeiten')}</button></div>
    <div class="tiles tiles-4">${tiles.map(([ic, label, value, foot]) => `<div class="tile"><div class="label">${ic}${esc(label)}</div><div class="value">${value}</div>${foot ? `<div class="foot">${esc(foot)}</div>` : ''}</div>`).join('')}</div>
    <div class="grid cols-2 gear-detail">
      <section class="card">
        <div class="card-head"><div><h2>${t('Lebensdauer & Service')}</h2>${g.serviced_at ? `<div class="card-sub">${t('Letzter Service: {date}', { date: esc(fmtD(g.serviced_at)) })}</div>` : ''}</div></div>
        ${meterHtml(g, 'life') + meterHtml(g, 'service') || `<p class="muted small" style="margin:0">${t('Keine Lebensdauer und kein Service-Intervall eingetragen – unter „Bearbeiten“ geht das, z. B. 800 km für Laufschuhe oder alle 10 Tage Ski wachsen.')}</p>`}
        ${!g.retired && g.service_value ? `<div class="gear-actions"><button class="btn" id="gear-serviced">${icon('wrench')}${t('Service erledigt')}</button></div>` : ''}
      </section>
      <section class="card">
        <div class="card-head"><div><h2>${t('Details')}</h2></div></div>
        <dl class="fields">
          ${field(t('Art'), esc(gearKindLabel(g)))}
          ${field(t('Marke / Modell'), esc(g.brand || ''))}
          ${field(t('Gekauft'), esc(fmtD(g.bought)))}
          ${field(t('Kaufpreis'), g.price != null ? `${esc(fmtEuro(g.price))}${u.days ? ` · ${esc(t('{price} pro Tag', { price: fmtEuro(g.price / u.days, true) }))}` : ''}` : '')}
          ${field(t('Ausgemustert'), esc(fmtD(g.retired)))}
          ${field(t('Vorher schon genutzt'), esc(start))}
          ${field(t('Standard für'), esc(defaults.join(', ')))}
          ${field(t('Notizen'), esc(g.notes || ''))}
        </dl>
        ${!g.defaults.length && !g.retired ? `<p class="muted small" style="margin:8px 0 0">${t('Tipp: Mit „Standard für“ bekommen neue Aktivitäten diese Ausrüstung automatisch.')}</p>` : ''}
      </section>
      ${yearRows.length > 1 ? `<section class="card">
        <div class="card-head"><div><h2>${t('Pro Jahr')}</h2></div></div>
        <div class="gear-table"><table class="data"><thead><tr><th>${t('Jahr')}</th><th>${t('Aktivitäten')}</th><th>${t('Tage')}</th>${u.km ? '<th>km</th>' : ''}${u.hm ? `<th>${t('hm')}</th>` : ''}${u.h ? `<th>${t('h')}</th>` : ''}</tr></thead>
        <tbody>${yearRows.map(([y, e]) => `<tr><td>${y}</td><td>${fmtInt(e.n)}</td><td>${fmtInt(e.days.size)}</td>${u.km ? `<td>${GEAR_UNITS.km.fmt(e.km)}</td>` : ''}${u.hm ? `<td>${fmtInt(e.hm)}</td>` : ''}${u.h ? `<td>${GEAR_UNITS.h.fmt(e.h)}</td>` : ''}</tr>`).join('')}</tbody></table></div>
      </section>` : ''}
    </div>
    <section class="card gear-acts">
      <div class="card-head"><div><h2>${t('Aktivitäten')}</h2><div class="card-sub">${rows.length ? tn(rows.length, '{n} Aktivität mit dieser Ausrüstung', '{n} Aktivitäten mit dieser Ausrüstung') : t('Noch keine Aktivität – wähl die Ausrüstung im Formular einer Aktivität oder unter Alle Aktivitäten → „Mehrere bearbeiten“.')}</div></div></div>
      <div class="daylist" id="gear-list">${dayGroupsHtml(rows.slice(0, 200))}</div>
      ${rows.length > 200 ? `<p class="muted small">${t('Die neuesten 200 – alle unter Tage.')}</p>` : ''}
    </section>`;
  wireDayRows(main.querySelector('#gear-list'));
  main.querySelector('#gear-edit').addEventListener('click', () => openGearForm(g));
  main.querySelector('#gear-serviced')?.addEventListener('click', async () => {
    try {
      App.gear = await Api.put(`/api/gear/${g.id}`, { serviced_at: ymd(new Date()) });
      toast(t('Service eingetragen'));
      renderView('gear');
    } catch (e) { toast(e.message, true); }
  });
}

/* ---------------- add / edit ---------------- */
function openGearForm(g = null) {
  if (readOnly()) return; // a kid account only looks (1.1.20)
  const kinds = GEAR_KINDS;
  const cur = g || { name: '', kind: 'ski', brand: '', notes: '', bought: '', retired: '', start_km: null, start_days: null, start_hours: null, life_value: null, life_unit: null, service_value: null, service_unit: null, serviced_at: '', defaults: [] };
  const unitSel = (name, val) => `<select name="${name}"><option value="">–</option>${Object.keys(GEAR_UNITS).map((k) => `<option value="${k}" ${k === val ? 'selected' : ''}>${esc(GEAR_UNITS[k].label())}</option>`).join('')}</select>`;
  const v = (x) => (x == null ? '' : esc(x));
  const { el } = openDrawer(`
    <div class="drawer-head">
      <button class="btn ghost icon-btn" data-close title="${t('Abbrechen')}" aria-label="${t('Abbrechen')}">${icon('x')}</button>
      <h2>${g ? t('Ausrüstung bearbeiten') : t('Neue Ausrüstung')}</h2>
      <button class="btn primary" form="gearform" type="submit">${t('Speichern')}</button>
    </div>
    <div class="drawer-body">
      <form id="gearform" class="form" autocomplete="off">
        <label class="field full"><span>${t('Name')}</span><input name="name" required maxlength="80" value="${v(cur.name)}" placeholder="${t('z. B. Tourenski Blizzard, Laufschuh Speedgoat')}"></label>
        <label class="field"><span>${t('Art')}</span><select name="kind">${kinds.map((k) => `<option value="${k.key}" ${k.key === cur.kind ? 'selected' : ''}>${esc(L10N(k.label))}</option>`).join('')}</select></label>
        <label class="field"><span>${t('Marke / Modell')}</span><input name="brand" maxlength="80" value="${v(cur.brand)}"></label>
        <label class="field"><span>${t('Gekauft am')}</span><input type="date" name="bought" value="${v(cur.bought)}"></label>
        <label class="field"><span>${t('Kaufpreis (optional)')}</span><input name="price" type="number" min="0" step="0.01" inputmode="decimal" value="${v(cur.price)}" placeholder="€"><span class="hint">${t('Zählt unter Mehr → Kosten')}</span></label>
        <label class="field"><span>${t('Ausgemustert am')}</span><input type="date" name="retired" value="${v(cur.retired)}"><span class="hint">${t('Leer = noch in Gebrauch')}</span></label>

        <div class="field full"><span>${t('Standard für')}</span><div class="hint" style="margin:0 0 6px">${t('Neue Aktivitäten dieser Arten bekommen die Ausrüstung automatisch – auch aus Garmin-Sync und Import.')}</div><div id="gear-defaults"></div></div>
        <label class="check full" id="gear-past-wrap" hidden><input type="checkbox" id="gear-past"><span id="gear-past-text"></span></label>

        <div class="field"><span>${t('Lebensdauer (optional)')}</span><div class="gear-pair"><input name="life_value" type="number" min="0" step="any" inputmode="decimal" value="${v(cur.life_value)}" placeholder="800">${unitSel('life_unit', cur.life_unit)}</div></div>
        <div class="field"><span>${t('Service alle (optional)')}</span><div class="gear-pair"><input name="service_value" type="number" min="0" step="any" inputmode="decimal" value="${v(cur.service_value)}" placeholder="10">${unitSel('service_unit', cur.service_unit)}</div></div>
        <label class="field"><span>${t('Letzter Service')}</span><input type="date" name="serviced_at" value="${v(cur.serviced_at)}"><span class="hint">${t('Ab hier zählt das Service-Intervall')}</span></label>
        <div class="field"><span>${t('Vorher schon genutzt')}</span><div class="gear-triple">
          <label><input name="start_km" type="number" min="0" step="any" inputmode="decimal" value="${v(cur.start_km)}" aria-label="km"><small>km</small></label>
          <label><input name="start_days" type="number" min="0" step="1" inputmode="numeric" value="${v(cur.start_days)}" aria-label="${t('Tage')}"><small>${t('Tage')}</small></label>
          <label><input name="start_hours" type="number" min="0" step="any" inputmode="decimal" value="${v(cur.start_hours)}" aria-label="${t('Stunden')}"><small>${t('h')}</small></label></div>
          <span class="hint">${t('z. B. Kilometer eines gebraucht gekauften Bikes')}</span></div>
        <label class="field full"><span>${t('Notizen')}</span><textarea name="notes" maxlength="2000">${esc(cur.notes || '')}</textarea></label>
        <div class="error-text full" id="gear-error" hidden></div>
        ${g ? `<div class="full gear-form-del"><button type="button" class="btn danger" id="gear-del">${icon('trash')}${t('Ausrüstung löschen')}</button></div>` : ''}
      </form>
    </div>`);
  const form = el.querySelector('#gearform');
  const defaults = new Set(cur.defaults);
  let showAllSports = false;
  let unitsTouched = !!g;
  const drawDefaults = () => {
    const kind = gearKind(form.kind.value);
    const mine = SPORTS.filter((s) => kind.sports.includes(s.key));
    const others = SPORTS.filter((s) => !kind.sports.includes(s.key));
    // a sport of the others with a tick stays visible
    const shown = showAllSports || !mine.length ? SPORTS : [...mine, ...others.filter((s) => s.types.some((x) => defaults.has(`${s.key}:${x.key}`)) || defaults.has(s.key))];
    const box = (key, label) => `<label class="gear-def${defaults.has(key) ? ' on' : ''}"><input type="checkbox" value="${key}" ${defaults.has(key) ? 'checked' : ''}>${esc(label)}</label>`;
    el.querySelector('#gear-defaults').innerHTML = shown.map((s) => `<div class="gear-def-sport" style="--c:var(${s.color})">
        ${box(s.key, t('{sport} – alle', { sport: sportLabel(s.key) }))}
        ${defaults.has(s.key) || s.types.length < 2 ? '' : `<div class="gear-def-types">${s.types.map((x) => box(`${s.key}:${x.key}`, typeLabel(s.key, x.key))).join('')}</div>`}
      </div>`).join('') + (shown.length < SPORTS.length ? `<button type="button" class="btn sm ghost" id="gear-more-sports">${t('Weitere Sportarten')}</button>` : '');
    pastHint();
  };
  // past activities that fit the defaults: offered to link once
  const pastMatches = () => {
    if (!defaults.size) return [];
    const bought = form.bought.value; const retired = form.retired.value;
    return App.days.flatMap((d) => d.activities.map((a) => ({ d, a })))
      .filter(({ d, a }) => (defaults.has(a.sport) || defaults.has(`${a.sport}:${a.type}`))
        && (!bought || (d.date_precision === 'day' && d.date >= bought))
        && (!retired || (d.date_precision === 'day' && d.date <= retired))
        && !(g && (a.gear || []).includes(g.id)))
      .map(({ a }) => a.id);
  };
  const pastHint = () => {
    const n = pastMatches().length;
    el.querySelector('#gear-past-wrap').hidden = !n;
    el.querySelector('#gear-past-text').textContent = form.bought.value
      ? tn(n, 'Auch {n} bisherige Aktivität ab dem Kaufdatum zuordnen', 'Auch die {n} bisherigen Aktivitäten ab dem Kaufdatum zuordnen')
      : tn(n, 'Auch {n} bisherige Aktivität dieser Arten zuordnen', 'Auch die {n} bisherigen Aktivitäten dieser Arten zuordnen');
  };
  el.querySelector('#gear-defaults').addEventListener('change', (e) => {
    const k = e.target.value;
    if (e.target.checked) {
      defaults.add(k);
      // "all types" replaces the single types of that sport
      if (!k.includes(':')) for (const x of [...defaults]) if (x.startsWith(`${k}:`)) defaults.delete(x);
    } else defaults.delete(k);
    drawDefaults();
  });
  el.querySelector('#gear-defaults').addEventListener('click', (e) => {
    if (e.target.closest('#gear-more-sports')) { showAllSports = true; drawDefaults(); }
  });
  const setUnits = () => {
    if (unitsTouched) return;
    const u = gearKind(form.kind.value).unit;
    form.life_unit.value = u;
    form.service_unit.value = u;
  };
  form.life_unit.addEventListener('change', () => { unitsTouched = true; });
  form.service_unit.addEventListener('change', () => { unitsTouched = true; });
  form.kind.addEventListener('change', () => {
    // a new item of a kind not owned yet: its sports as defaults to start with
    if (!g) {
      const kind = gearKind(form.kind.value);
      const owned = (App.gear || []).some((x) => !x.retired && x.kind === kind.key);
      defaults.clear();
      if (!owned) kind.sports.forEach((s) => defaults.add(s));
    }
    setUnits();
    drawDefaults();
  });
  form.bought.addEventListener('change', pastHint);
  form.retired.addEventListener('change', pastHint);
  if (!g) {
    const kind = gearKind(form.kind.value);
    if (!(App.gear || []).some((x) => !x.retired && x.kind === kind.key)) kind.sports.forEach((s) => defaults.add(s));
    setUnits();
  }
  drawDefaults();

  el.querySelector('#gear-del')?.addEventListener('click', async () => {
    if (!(await confirmDialog(t('Ausrüstung löschen?'), t('Die Aktivitäten bleiben, sie verlieren nur diese Ausrüstung. Für Ausrüstung, die du nicht mehr verwendest, ist „Ausgemustert am“ meist besser – dann bleibt die Statistik.'), t('Löschen')))) return;
    try {
      App.gear = await Api.del(`/api/gear/${g.id}`);
      await loadDays();
      closeDrawer();
      toast(t('Ausrüstung gelöscht'));
      location.hash = '#/gear';
      if (App.view === 'gear') renderView('gear');
    } catch (e) { toast(e.message, true); }
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = el.querySelector('#gear-error');
    const fail = (m) => { err.textContent = m; err.hidden = false; };
    err.hidden = true;
    const f = Object.fromEntries(new FormData(form));
    const n = (x) => (x === '' || x == null ? null : Number(x));
    const body = {
      name: f.name.trim(), kind: f.kind, brand: f.brand, notes: f.notes, bought: f.bought || null, retired: f.retired || null,
      start_km: n(f.start_km), start_days: n(f.start_days), start_hours: n(f.start_hours),
      life_value: n(f.life_value), life_unit: n(f.life_value) ? f.life_unit || null : null,
      service_value: n(f.service_value), service_unit: n(f.service_value) ? f.service_unit || null : null,
      serviced_at: f.serviced_at || null, defaults: [...defaults], price: n(f.price),
    };
    if (!body.name) return fail(t('Bitte gib der Ausrüstung einen Namen.'));
    if (body.life_value && !body.life_unit) return fail(t('Wähl die Einheit der Lebensdauer.'));
    if (body.service_value && !body.service_unit) return fail(t('Wähl die Einheit des Service-Intervalls.'));
    if (body.bought && body.retired && body.retired < body.bought) return fail(t('Ausgemustert kann nicht vor dem Kauf liegen.'));
    const past = el.querySelector('#gear-past').checked && !el.querySelector('#gear-past-wrap').hidden ? pastMatches() : [];
    try {
      const before = new Set((App.gear || []).map((x) => x.id));
      const list = g ? await Api.put(`/api/gear/${g.id}`, body) : await Api.post('/api/gear', body);
      const saved = g || list.find((x) => !before.has(x.id));
      if (past.length && saved) {
        for (let i = 0; i < past.length; i += 5000) await Api.post('/api/days/bulk-edit', { activities: past.slice(i, i + 5000), addGear: [saved.id] });
      }
      await loadDays();
      closeDrawer();
      toast(past.length ? tn(past.length, 'Gespeichert – {n} Aktivität zugeordnet', 'Gespeichert – {n} Aktivitäten zugeordnet') : t('Gespeichert'));
      if (!g && saved) location.hash = `#/gear/${saved.id}`;
      if (App.view === 'gear') renderView('gear');
    } catch (ex) { fail(ex.message); }
  });
}

/* ---------------- in the activity form, day view, bulk edit ---------------- */
/**
 * The gear chips of an activity card: the gear in use on that date that
 * fits the sport, plus whatever is picked; the rest behind "+ n weitere".
 */
function gearPickHtml(a, date) {
  const all = App.gear || [];
  if (!all.length) return `<span class="hint">${t('Ski, Schuhe, Bike, Schirm …: unter „Mehr → Ausrüstung“ anlegen, dann sind sie hier mit einem Tipp drin.')}</span>`;
  const picked = new Set(a.gear || []);
  const usable = all.filter((g) => picked.has(g.id) || gearInUseOn(g, date));
  const main = usable.filter((g) => picked.has(g.id) || gearFits(g, a.sport));
  const shown = a.gearAll || !main.length ? usable : main;
  const more = usable.length - shown.length;
  return shown.map((g) => `<button type="button" class="gearchip${picked.has(g.id) ? ' on' : ''}" data-gear="${g.id}" aria-pressed="${picked.has(g.id)}" style="--c:${gearColor(g)}">${icon(gearIcon(g))}<span>${esc(g.name)}</span></button>`).join('')
    + (more > 0 ? `<button type="button" class="gearchip more" data-gear-all>${t('+ {n} weitere', { n: more })}</button>` : '')
    + (shown.length ? '' : `<span class="hint">${t('Keine Ausrüstung in Gebrauch.')}</span>`);
}

/** Links to an activity's gear (day view). */
function gearLinksHtml(a) {
  return (a.gear || []).map(gearById).filter(Boolean)
    .map((g) => `<a class="gear-link" href="#/gear/${g.id}" style="--c:${gearColor(g)}">${icon(gearIcon(g))}${esc(g.name)}</a>`).join('');
}

const gearNames = (a) => (a.gear || []).map(gearById).filter(Boolean).map((g) => g.name).join(', ');
