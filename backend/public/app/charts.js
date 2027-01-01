/* Small hand-rolled SVG charts. Specs (from the data-viz rules this app
   follows): bars ≤ 24px with a 4px rounded data end, square at the
   baseline; 2px surface gap between stacked segments; hairline grid; legend
   for ≥ 2 series; hover tooltip on every mark; text in text colours, never
   in series colours; every chart can be flipped to a table. */
'use strict';

const SVGNS = 'http://www.w3.org/2000/svg';

function niceStep(max, ticks = 4) {
  if (max <= 0) return 1;
  const raw = max / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10;
  return Math.max(step * mag, 1);
}

/** Path for a bar whose top corners are rounded (r), bottom square. */
function topRoundedRect(x, y, w, h, r) {
  if (h <= 0) return '';
  const rr = Math.min(r, h, w / 2);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
}

/** Wraps a chart in a card body with a "Tabelle" toggle. */
function chartBlock(container, { legend = [], render, table }) {
  container.innerHTML = '';
  const head = document.createElement('div');
  head.style.cssText = 'display:flex;align-items:center;gap:8px;';
  if (legend.length) {
    const lg = document.createElement('div');
    lg.className = 'legend';
    lg.style.marginBottom = '0';
    lg.innerHTML = legend.map((l) => `<span>${l.line ? `<i class="key-line" style="background:${l.color}"></i>` : `<i class="swatch" style="background:${l.color}"></i>`}${esc(l.label)}</span>`).join('');
    head.appendChild(lg);
  }
  const spacer = document.createElement('div');
  spacer.style.flex = '1';
  head.appendChild(spacer);
  const toggle = document.createElement('button');
  toggle.className = 'table-toggle';
  toggle.type = 'button';
  toggle.textContent = t('Tabelle');
  head.appendChild(toggle);
  container.appendChild(head);
  const body = document.createElement('div');
  body.className = 'chart';
  body.style.marginTop = '8px';
  container.appendChild(body);
  let showTable = false;
  const draw = () => {
    if (showTable) {
      const t = table();
      body.innerHTML = `<div style="overflow-x:auto"><table class="data"><thead><tr>${t.head.map((h) => `<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${t.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    } else {
      body.innerHTML = '';
      render(body, body.clientWidth || container.clientWidth || 500);
    }
  };
  toggle.addEventListener('click', () => { showTable = !showTable; toggle.textContent = showTable ? t('Diagramm') : t('Tabelle'); draw(); });
  draw();
  return { redraw: draw };
}

/**
 * Stacked column chart.
 * categories: [{ key, label, strong, onClick }]
 * series: [{ key, label, color, values: [] }]
 */
function columnChart(container, { categories, series, height = 230, unit = '', fmt = fmtInt, tipTitle = (c) => c.label, totals = 'all' }) {
  const legend = series.length > 1 ? series.map((s) => ({ label: s.label, color: s.color })) : [];
  return chartBlock(container, {
    legend,
    table: () => ({
      head: ['', ...series.map((s) => s.label), ...(series.length > 1 ? [t('Gesamt')] : [])],
      rows: categories.map((c, i) => [c.label, ...series.map((s) => fmt(s.values[i])), ...(series.length > 1 ? [fmt(series.reduce((a, s) => a + s.values[i], 0))] : [])]),
    }),
    render(el, width) {
      const m = { l: 40, r: 6, t: 20, b: 26 };
      const W = Math.max(width, 240);
      const H = height;
      const pw = W - m.l - m.r;
      const ph = H - m.t - m.b;
      const totals = categories.map((_, i) => series.reduce((a, s) => a + (s.values[i] || 0), 0));
      const max = Math.max(1, ...totals);
      const step = niceStep(max);
      const top = Math.ceil(max / step) * step;
      const y = (v) => m.t + ph - (v / top) * ph;
      const band = pw / categories.length;
      const bw = Math.min(24, band * 0.56);
      let s = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img">`;
      for (let v = 0; v <= top + 1e-9; v += step) {
        const yy = Math.round(y(v)) + 0.5;
        s += `<g class="tick"><line class="${v === 0 ? 'baseline' : 'grid-line'}" x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}"/><text x="${m.l - 8}" y="${yy + 4}" text-anchor="end">${fmtCompact(v)}</text></g>`;
      }
      categories.forEach((c, i) => {
        const cx = m.l + band * i + band / 2;
        const x = cx - bw / 2;
        let acc = 0;
        let segs = '';
        const visible = series.filter((sr) => sr.values[i] > 0);
        series.forEach((sr) => {
          const v = sr.values[i] || 0;
          if (!v) return;
          const isTop = sr === visible[visible.length - 1];
          const y0 = y(acc);
          const y1 = y(acc + v);
          const gap = acc > 0 ? 2 : 0; // surface gap between stacked segments
          const h = Math.max(0, y0 - y1 - gap);
          segs += isTop
            ? `<path d="${topRoundedRect(x, y1, bw, h, 4)}" fill="${sr.color}"/>`
            : `<rect x="${x}" y="${y1}" width="${bw}" height="${h}" fill="${sr.color}"/>`;
          acc += v;
        });
        const tipRows = series.map((sr) => `<div class="row"><i class="swatch" style="background:${sr.color}"></i>${esc(sr.label)}: <b>${fmt(sr.values[i] || 0)}${unit}</b></div>`).join('');
        const total = totals[i];
        const tip = `<b>${esc(tipTitle(c))}</b>${series.length > 1 ? `${tipRows}<div style="margin-top:4px">${t('Gesamt')}: <b>${fmt(total)}${unit}</b></div>` : `<div>${fmt(total)}${unit}</div>`}`;
        s += `<g class="col-group"${c.onClick ? ' style="cursor:pointer"' : ''} data-i="${i}">`;
        s += `<rect class="hover-wash" x="${m.l + band * i + 2}" y="${m.t - 4}" width="${band - 4}" height="${ph + 4}" rx="6"/>`;
        s += segs;
        if (total > 0 && (totals === 'all' || c.strong || total === max)) s += `<text x="${cx}" y="${y(total) - 6}" text-anchor="middle" class="${c.strong ? 'label-strong' : ''}" style="font-variant-numeric:tabular-nums">${fmtCompact(total)}</text>`;
        s += `<text x="${cx}" y="${H - 8}" text-anchor="middle" class="${c.strong ? 'label-strong' : ''}">${esc(c.label)}</text>`;
        s += `<rect class="hit" x="${m.l + band * i}" y="${m.t - 4}" width="${band}" height="${ph + m.b}" data-tip="${esc(tip)}"/>`;
        s += '</g>';
      });
      s += '</svg>';
      el.innerHTML = s;
      el.querySelectorAll('.col-group').forEach((g) => {
        const c = categories[Number(g.dataset.i)];
        if (c.onClick) g.addEventListener('click', c.onClick);
      });
    },
  });
}

/**
 * Cumulative days through a period (calendar year, or ski season from
 * Oct 1), one line per period. The highlighted one is drawn in the accent
 * colour, the rest in grey. periods: [{ key, days }]
 */
function progressChart(container, { periods, kind, highlight, height = 250 }) {
  const win0 = periodWindow(periods[0]?.key || currentPeriod(kind), kind);
  const XMAX = win0.days;
  const lines = periods.map((p) => {
    const start = periodWindow(p.key, kind).from;
    const pts = [];
    const evs = p.days
      .filter((d) => d.date)
      .map((d) => {
        const dt = d.date_precision === 'month' ? parseYMD(`${d.date}-15`) : parseYMD(d.date);
        return { x: Math.round((dt - start) / 86400000), n: d.day_count || 1 };
      })
      .filter((e) => e.x >= 0 && e.x <= XMAX)
      .sort((a, b) => a.x - b.x);
    let acc = 0;
    pts.push([0, 0]);
    for (const e of evs) { acc += e.n; pts.push([e.x, acc]); }
    const today = new Date();
    const lastX = p.key === currentPeriod(kind) ? Math.min(XMAX, Math.round((today - start) / 86400000)) : XMAX;
    if (lastX > 0) pts.push([Math.max(lastX, pts[pts.length - 1][0]), acc]);
    return { key: p.key, pts, total: acc };
  });
  const valueAt = (line, x) => {
    let v = 0;
    for (const [px, py] of line.pts) { if (px <= x) v = py; else break; }
    return v;
  };
  // month starts inside the window: [x, month index]
  const monthStarts = [];
  for (let i = 0; i < 13; i++) {
    const d = new Date(win0.from.getFullYear(), win0.from.getMonth() + i, 1);
    const x = Math.round((d - win0.from) / 86400000);
    if (x > XMAX) break;
    monthStarts.push([x, d.getMonth()]);
  }
  const legend = [
    { label: highlight, color: 'var(--accent)', line: true },
    { label: kind === 'season' ? t('andere Saisons') : t('andere Jahre'), color: 'var(--axis)', line: true },
  ];
  const short = (k) => shortPeriod(k, kind);
  return chartBlock(container, {
    legend: periods.length > 1 ? legend : [],
    table: () => {
      const marks = [...monthStarts.filter((m, i) => i > 0 && i % 2 === 0).map(([x, mi]) => [dayMonth(1, mi), x]), [t('Ende'), XMAX]];
      return { head: [kind === 'season' ? t('Saison') : t('Jahr'), ...marks.map((m) => m[0])], rows: lines.map((l) => [l.key, ...marks.map((m) => fmtInt(valueAt(l, m[1])))]) };
    },
    render(el, width) {
      const m = { l: 36, r: 64, t: 12, b: 26 };
      const W = Math.max(width, 260);
      const H = height;
      const pw = W - m.l - m.r;
      const ph = H - m.t - m.b;
      const max = Math.max(5, ...lines.map((l) => l.total));
      const step = niceStep(max);
      const top = Math.ceil(max / step) * step;
      const x = (v) => m.l + (v / XMAX) * pw;
      const y = (v) => m.t + ph - (v / top) * ph;
      let s = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img">`;
      for (let v = 0; v <= top + 1e-9; v += step) {
        const yy = Math.round(y(v)) + 0.5;
        s += `<g class="tick"><line class="${v === 0 ? 'baseline' : 'grid-line'}" x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}"/><text x="${m.l - 8}" y="${yy + 4}" text-anchor="end">${fmtInt(v)}</text></g>`;
      }
      const every = pw < 420 && monthStarts.length > 9 ? 2 : 1;
      monthStarts.forEach(([mx, mi], i) => { if (mx < XMAX - 10 && i % every === 0) s += `<text x="${x(mx) + 2}" y="${H - 8}">${MONTHS_SHORT[mi]}</text>`; });
      const path = (pts) => pts.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join('');
      // step lines: each new day is a step up
      const stepPts = (pts) => {
        const out = [];
        pts.forEach((p, i) => { if (i) out.push([p[0], pts[i - 1][1]]); out.push(p); });
        return out;
      };
      const ordered = [...lines].sort((a, b) => (a.key === highlight) - (b.key === highlight));
      for (const l of ordered) {
        const hi = l.key === highlight;
        s += `<path d="${path(stepPts(l.pts))}" fill="none" stroke="${hi ? 'var(--accent)' : 'var(--axis)'}" stroke-width="${hi ? 2.5 : 1.5}" stroke-linejoin="round" stroke-linecap="round" opacity="${hi ? 1 : 0.9}"/>`;
      }
      // end labels: highlighted period + the overall best, spaced apart
      const labelled = [];
      for (const l of [...lines].sort((a, b) => (b.key === highlight) - (a.key === highlight) || b.total - a.total)) {
        const last = l.pts[l.pts.length - 1];
        const ly = y(last[1]);
        if (labelled.some((v) => Math.abs(v - ly) < 14)) continue;
        if (l.key !== highlight && labelled.length >= 3) continue;
        labelled.push(ly);
        const hi = l.key === highlight;
        s += `<circle cx="${x(last[0])}" cy="${ly}" r="4" fill="${hi ? 'var(--accent)' : 'var(--axis)'}" stroke="var(--surface)" stroke-width="2"/>`;
        s += `<text x="${x(last[0]) + 8}" y="${ly + 4}" class="${hi ? 'label-strong' : ''}">${short(l.key)} · ${l.total}</text>`;
      }
      s += `<line class="xhair" x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}" stroke="var(--text-3)" stroke-width="1" opacity="0"/>`;
      s += `<rect class="hit" x="${m.l}" y="${m.t}" width="${pw}" height="${ph}" data-tip=""/>`;
      s += '</svg>';
      el.innerHTML = s;
      const svg = el.querySelector('svg');
      const hit = svg.querySelector('.hit');
      const xh = svg.querySelector('.xhair');
      hit.addEventListener('pointermove', (e) => {
        const r = svg.getBoundingClientRect();
        const px = ((e.clientX - r.left) / r.width) * W;
        const dx = Math.max(0, Math.min(XMAX, Math.round(((px - m.l) / pw) * XMAX)));
        const date = new Date(win0.from.getFullYear(), win0.from.getMonth(), win0.from.getDate() + dx);
        xh.setAttribute('x1', x(dx)); xh.setAttribute('x2', x(dx)); xh.setAttribute('opacity', 1);
        const rows = [...lines].sort((a, b) => valueAt(b, dx) - valueAt(a, dx))
          .map((l) => `<div class="row"><i class="key-line" style="background:${l.key === highlight ? 'var(--accent)' : 'var(--axis)'};width:12px;height:2px;display:inline-block"></i>${l.key}: <b>${valueAt(l, dx)}</b></div>`).join('');
        hit.setAttribute('data-tip', `<b>${t('bis {date}', { date: dayMonth(date.getDate(), date.getMonth()) })}</b>${rows}`);
      });
      hit.addEventListener('pointerleave', () => xh.setAttribute('opacity', 0));
    },
  });
}

/** Horizontal bar list (HTML). rows: [{ name, parts: [{ value, color, label }], total, onClick }] */
function hbarList(container, rows, { fmt = fmtInt, unit = '' } = {}) {
  const max = Math.max(1, ...rows.map((r) => r.total));
  container.innerHTML = `<div class="hbars">${rows.map((r, i) => {
    const tip = `<b>${esc(r.name)}</b>${r.parts.length > 1 ? r.parts.filter((p) => p.value).map((p) => `<div class="row"><i class="swatch" style="background:${p.color}"></i>${esc(p.label)}: <b>${fmt(p.value)}${unit}</b></div>`).join('') : `<div>${fmt(r.total)}${unit}</div>`}`;
    return `<div class="hbar${r.onClick ? ' clickable' : ''}" data-i="${i}" data-tip="${esc(tip)}">
      <span class="name">${esc(r.name)}</span>
      <span class="track">${r.parts.filter((p) => p.value > 0).map((p) => `<i style="width:${(p.value / max) * 100}%;background:${p.color}"></i>`).join('')}</span>
      <span class="val">${fmt(r.total)}</span></div>`;
  }).join('')}</div>`;
  container.querySelectorAll('.hbar.clickable').forEach((el) => el.addEventListener('click', rows[Number(el.dataset.i)].onClick));
}

/** One whole split into parts, with labels inside wide enough blocks and a legend. */
function segBar(container, parts, { unit = t('Tage') } = {}) {
  const total = parts.reduce((a, p) => a + p.value, 0);
  if (!total) { container.innerHTML = `<p class="muted small">${t('Noch keine Angaben.')}</p>`; return; }
  const shown = parts.filter((p) => p.value > 0);
  container.innerHTML = `<div class="segbar" role="img" aria-label="${esc(shown.map((p) => `${p.label} ${p.value}`).join(', '))}">${shown.map((p) => {
    const pct = (p.value / total) * 100;
    return `<i style="flex:${p.value} 1 0;background:${p.color};color:${p.dark ? '#0b0b0b' : '#fff'}" data-tip="${esc(`<b>${p.label}</b><div>${p.value} ${unit} · ${Math.round(pct)}%</div>`)}">${pct >= 12 ? `${Math.round(pct)}%` : ''}</i>`;
  }).join('')}</div>
  <div class="seg-legend">${shown.map((p) => `<span><i class="swatch" style="background:${p.color}"></i>${esc(p.label)} <b class="num" style="color:var(--text)">${p.value}</b></span>`).join('')}</div>`;
}

/** Path for a horizontal bar segment with rounded left (rl) / right (rr) ends. */
function hRoundedRect(x, y, w, h, rl, rr) {
  if (w <= 0) return '';
  const a = Math.min(rl, h / 2, w / 2);
  const b = Math.min(rr, h / 2, w / 2);
  return `M${x + a},${y}H${x + w - b}${b ? `Q${x + w},${y} ${x + w},${y + b}` : ''}V${y + h - b}${b ? `Q${x + w},${y + h} ${x + w - b},${y + h}` : ''}H${x + a}${a ? `Q${x},${y + h} ${x},${y + h - a}` : ''}V${y + a}${a ? `Q${x},${y} ${x + a},${y}` : ''}Z`;
}

/**
 * Calendar of a period: weeks as columns (Mon–Sun rows); a ski season
 * Oct–May, a calendar year Jan–Dec. Each day is coloured by its category;
 * a day with two categories is split diagonally. days = projected days.
 * Entries with only a month (older logs) fill a thin month band below the
 * rows (one bar per month, split by category, weighted by day_count);
 * undated ones are chips under the legend. One entry opens its day
 * (onDay), several the list (onMany, default Tage / Skitage).
 */
function periodCalendar(container, { period, kind, days, cats, onDay, onMany }) {
  const catBy = new Map(cats.map((c) => [c.key, c]));
  const color = (k) => catBy.get(k)?.color || 'var(--text-3)';
  const catLabel = (k) => catBy.get(k)?.label || k;
  const w8 = (d) => d.day_count || 1;
  const openMany = onMany || (() => { location.hash = kind === 'season' ? '#/skidays' : '#/days'; });
  const open = (list) => (list.length === 1 ? onDay(list) : openMany(list));
  const win = periodWindow(period, kind);
  const byDate = new Map();
  const byMonth = new Map(); // 'YYYY-MM' -> month-only entries
  const undated = [];
  for (const d of days) {
    if (d.date_precision === 'day') {
      if (!byDate.has(d.date)) byDate.set(d.date, []);
      byDate.get(d.date).push(d);
    } else if (d.date_precision === 'month' && /^\d{4}-\d{2}$/.test(d.date || '')) {
      if (!byMonth.has(d.date)) byMonth.set(d.date, []);
      byMonth.get(d.date).push(d);
    } else undated.push(d);
  }
  let first = win.calFrom;
  let last = win.calTo;
  const dated = [...byDate.keys(), ...[...byMonth.keys()].map((m) => `${m}-01`)].sort();
  if (dated.length) {
    const f = parseYMD(dated[0]); const l = parseYMD(dated[dated.length - 1]);
    if (f < first) first = new Date(f.getFullYear(), f.getMonth(), 1);
    if (l > last) last = new Date(l.getFullYear(), l.getMonth() + 1, 0);
  }
  const start = new Date(first);
  start.setDate(start.getDate() - ((start.getDay() + 6) % 7)); // back to Monday
  const cell = 13; const gap = 3; const left = 24; const topPad = 18;
  const bandGap = 8; const bandH = 10;
  const weeks = Math.ceil(((last - start) / 86400000 + 1) / 7);
  const W = left + weeks * (cell + gap);
  const gridH = topPad + 7 * (cell + gap);
  const H = gridH + (byMonth.size ? bandGap + bandH + 2 : 0);
  let s = `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t('Kalender: {period}', { period: periodLabel(period, kind) }))}">`;
  [WEEKDAYS[1], '', WEEKDAYS[3], '', WEEKDAYS[5], '', WEEKDAYS[0]].forEach((l, i) => { if (l) s += `<text x="0" y="${topPad + i * (cell + gap) + 10}" style="font-size:10px;fill:var(--text-3)">${l}</text>`; });
  const today = ymd(new Date());
  let lastMonth = -1;
  for (let wk = 0; wk < weeks; wk++) {
    for (let dow = 0; dow < 7; dow++) {
      const dt = new Date(start);
      dt.setDate(start.getDate() + wk * 7 + dow);
      if (dt < first || dt > last) continue;
      const x = left + wk * (cell + gap);
      const yy = topPad + dow * (cell + gap);
      if ((dt.getDate() <= 7 && dow === 0 && dt.getMonth() !== lastMonth) || (wk === 0 && dow === 0)) {
        lastMonth = dt.getMonth();
        s += `<text x="${x}" y="11" style="font-size:10.5px;fill:var(--text-2)">${MONTHS_SHORT[dt.getMonth()]}</text>`;
      }
      const key = ymd(dt);
      const list = byDate.get(key);
      const label = dt.toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
      if (!list) {
        s += `<rect class="empty" x="${x}" y="${yy}" width="${cell}" height="${cell}" rx="3" ${key === today ? 'stroke="var(--text-2)" stroke-width="1.5"' : ''} data-tip="${esc(`${label}<div class='muted'>${t('kein Eintrag')}</div>`)}"/>`;
        continue;
      }
      const keys = [...new Set(list.flatMap((d) => d.cats))];
      const tip = `<b>${esc(label)}</b>${list.map((d) => `<div class="row"><i class="swatch" style="background:${color(d.cat)}"></i>${esc(d.location || d.acts.map(actLabel).join(' + '))}${d.vertical ? ` · ${fmtInt(d.vertical)} ${t('hm')}` : ''}</div>`).join('')}`;
      if (keys.length >= 2) {
        s += `<g data-date="${key}" style="cursor:pointer" data-tip="${esc(tip)}"><rect x="${x}" y="${yy}" width="${cell}" height="${cell}" rx="3" fill="${color(keys[0])}"/><path d="M${x + cell},${yy}V${yy + cell}H${x}Z" fill="${color(keys[1])}"/></g>`;
      } else {
        s += `<rect data-date="${key}" style="cursor:pointer" x="${x}" y="${yy}" width="${cell}" height="${cell}" rx="3" fill="${color(keys[0])}" data-tip="${esc(tip)}"/>`;
      }
    }
  }
  // month band: entries known only by their month, under the weeks they cover
  const segs = [];
  if (byMonth.size) {
    const xOf = (dt) => left + ((dt - start) / 86400000 / 7) * (cell + gap);
    const by = gridH + bandGap;
    s += `<line x1="${left}" x2="${W - gap}" y1="${gridH + bandGap / 2 - 0.5}" y2="${gridH + bandGap / 2 - 0.5}" stroke="var(--grid, var(--border))" stroke-width="1" shape-rendering="crispEdges"/>`;
    for (const [mk, list] of [...byMonth].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
      const [yr, mo] = mk.split('-').map(Number);
      const x0 = Math.max(left, xOf(new Date(yr, mo - 1, 1)));
      const x1 = Math.min(W - gap, xOf(new Date(yr, mo, 1)) - gap);
      const bw = x1 - x0;
      if (bw <= 0) continue;
      const total = list.reduce((a, d) => a + w8(d), 0);
      const groups = cats.map((c) => c.key).concat([...new Set(list.map((d) => d.cat))].filter((k) => !catBy.has(k)))
        .map((k) => ({ k, list: list.filter((d) => d.cat === k) })).filter((g) => g.list.length);
      const month = `${MONTHS[mo - 1]} ${yr}`;
      let acc = 0;
      groups.forEach((g, gi) => {
        const n = g.list.reduce((a, d) => a + w8(d), 0);
        const sx = x0 + (acc / total) * bw + (gi ? 1 : 0);
        const sw = (n / total) * bw - (gi ? 1 : 0) - (gi < groups.length - 1 ? 1 : 0); // 2px gap between segments
        acc += n;
        const tip = `<b>${esc(month)}</b><div class="muted">${t('nur Monat bekannt')}</div>${g.list.map((d) => `<div class="row"><i class="swatch" style="background:${color(d.cat)}"></i>${esc(d.location || d.acts.map(actLabel).join(' + '))} · ${esc(catLabel(d.cat))} · <b>${tn(w8(d), '{n} Tag', '{n} Tage')}</b></div>`).join('')}`;
        segs.push(g.list);
        s += `<path data-seg="${segs.length - 1}" style="cursor:pointer" d="${hRoundedRect(sx, by, Math.max(1, sw), bandH, gi === 0 ? 4 : 0, gi === groups.length - 1 ? 4 : 0)}" fill="${color(g.k)}" data-tip="${esc(tip)}"/>`;
      });
    }
  }
  s += '</svg>';
  // legend from every entry of the period, drawn in the grid or not
  const used = new Set(days.flatMap((d) => d.cats || [d.cat]));
  const monthOnly = [...byMonth.values()].flat().reduce((a, d) => a + w8(d), 0);
  const undatedGroups = cats.map((c) => c.key).concat([...new Set(undated.map((d) => d.cat))].filter((k) => !catBy.has(k)))
    .map((k) => ({ k, list: undated.filter((d) => d.cat === k) })).filter((g) => g.list.length);
  const chip = (g, i) => {
    const n = g.list.reduce((a, d) => a + w8(d), 0);
    const tip = `<b>${esc(catLabel(g.k))}</b><div class="muted">${t('ohne Datum')}</div>${g.list.map((d) => `<div class="row">${esc(d.location || d.acts.map(actLabel).join(' + '))} · <b>${tn(w8(d), '{n} Tag', '{n} Tage')}</b></div>`).join('')}`;
    return `<button type="button" class="chip" data-undated="${i}" style="display:inline-flex;align-items:center;gap:6px" data-tip="${esc(tip)}"><i class="swatch" style="background:${color(g.k)}"></i>${n}× ${esc(catLabel(g.k))}</button>`;
  };
  container.innerHTML = `<div class="cal">${s}</div>
    <div class="legend" style="margin-top:8px">${cats.filter((c) => used.has(c.key)).map((c) => `<span><i class="swatch" style="background:${c.color}"></i>${esc(c.label)}</span>`).join('')}<span><i class="swatch" style="background:var(--surface-2)"></i>${t('kein Eintrag')}</span>${monthOnly ? `<span class="muted">${tn(monthOnly, '{n} Tag nur mit Monat – im Monatsstreifen', '{n} Tage nur mit Monat – im Monatsstreifen')}</span>` : ''}</div>
    ${undatedGroups.length ? `<div class="cal-undated" style="display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:8px;font-size:12.5px;color:var(--text-2)"><span>${t('Ohne Datum:')}</span>${undatedGroups.map(chip).join('')}</div>` : ''}`;
  container.querySelectorAll('[data-date]').forEach((el) => el.addEventListener('click', () => onDay(byDate.get(el.dataset.date))));
  container.querySelectorAll('[data-seg]').forEach((el) => el.addEventListener('click', () => open(segs[Number(el.dataset.seg)])));
  container.querySelectorAll('[data-undated]').forEach((el) => el.addEventListener('click', () => open(undatedGroups[Number(el.dataset.undated)].list)));
  // start scrolled to today in a running period
  const cal = container.querySelector('.cal');
  if (period === currentPeriod(kind)) {
    const wk = Math.floor((new Date() - start) / 86400000 / 7);
    cal.scrollLeft = Math.max(0, left + wk * (cell + gap) - cal.clientWidth / 2);
  }
}

/** Small polyline preview for an uploaded track (no map tiles). */
function trackPreviewSvg(preview, color = 'var(--tour)') {
  if (!preview?.length) return '';
  const lats = preview.map((p) => p[0]);
  const lons = preview.map((p) => p[1]);
  const midLat = (Math.min(...lats) + Math.max(...lats)) / 2;
  const k = Math.cos((midLat * Math.PI) / 180);
  const xs = lons.map((v) => v * k);
  const minX = Math.min(...xs); const maxX = Math.max(...xs);
  const minY = Math.min(...lats); const maxY = Math.max(...lats);
  const span = Math.max(maxX - minX, maxY - minY) || 1e-6;
  const pad = 10; const size = 150;
  const sc = (size - 2 * pad) / span;
  const ox = pad + ((size - 2 * pad) - (maxX - minX) * sc) / 2;
  const oy = pad + ((size - 2 * pad) - (maxY - minY) * sc) / 2;
  const pts = preview.map((p, i) => `${(ox + (xs[i] - minX) * sc).toFixed(1)},${(oy + (maxY - p[0]) * sc).toFixed(1)}`);
  return `<svg class="pv" viewBox="0 0 ${size} ${size}"><polyline points="${pts.join(' ')}" fill="none" stroke="${color}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${pts[0].split(',')[0]}" cy="${pts[0].split(',')[1]}" r="4" fill="var(--good)" stroke="var(--surface)" stroke-width="2"/></svg>`;
}

/**
 * Line chart over days on one y-axis (may go below 0), crosshair tooltip,
 * names at the line ends. dates: ['YYYY-MM-DD'], series: [{ key, label,
 * color, values, width }], bands: [{ from, to, label }] (horizontal value
 * ranges, drawn as faint washes, named in the right margin – the line end
 * then only gets its dot).
 */
function lineChart(container, { dates, series, bands = [], height = 260, fmt = fmtInt, unit = '', tableEvery = 7 }) {
  return chartBlock(container, {
    legend: series.length > 1 ? series.map((s) => ({ label: s.label, color: s.color, line: true })) : [],
    table: () => {
      const rows = [];
      for (let i = dates.length - 1; i >= 0; i -= tableEvery) rows.push([parseYMD(dates[i]).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: '2-digit' }), ...series.map((s) => fmt(s.values[i]))]);
      return { head: [t('Datum'), ...series.map((s) => s.label)], rows };
    },
    render(el, width) {
      const m = { l: 40, r: 84, t: 12, b: 26 };
      const W = Math.max(width, 260);
      const H = height;
      const pw = W - m.l - m.r;
      const ph = H - m.t - m.b;
      const all = series.flatMap((s) => s.values).filter((v) => v != null);
      let lo = Math.min(0, ...all); let hi = Math.max(10, ...all);
      for (const b of bands) { if (b.to !== Infinity && b.to <= hi * 1.4) hi = Math.max(hi, Math.min(b.to, hi * 1.2)); }
      const step = niceStep(hi - lo);
      lo = Math.floor(lo / step) * step; hi = Math.ceil(hi / step) * step;
      const n = Math.max(1, dates.length - 1);
      const x = (i) => m.l + (i / n) * pw;
      const y = (v) => m.t + ph - ((v - lo) / (hi - lo)) * ph;
      let s = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img">`;
      bands.forEach((b, bi) => {
        const y0 = y(Math.min(hi, b.to)); const y1 = y(Math.max(lo, b.from));
        if (y1 - y0 < 2) return;
        s += `<rect x="${m.l}" y="${y0}" width="${pw}" height="${y1 - y0}" fill="var(--text)" opacity="${bi % 2 ? 0.025 : 0.05}"/>`;
        if (y1 - y0 >= 11) s += `<text x="${m.l + pw + 8}" y="${(y0 + y1) / 2 + 4}" style="font-size:10.5px;fill:var(--text-3)">${esc(b.label)}</text>`;
      });
      for (let v = lo; v <= hi + 1e-9; v += step) {
        const yy = Math.round(y(v)) + 0.5;
        s += `<g class="tick"><line class="${v === 0 ? 'baseline' : 'grid-line'}" x1="${m.l}" x2="${m.l + pw}" y1="${yy}" y2="${yy}"/><text x="${m.l - 8}" y="${yy + 4}" text-anchor="end">${fmtCompact(v)}</text></g>`;
      }
      // x labels: month starts, thinned to fit
      const marks = [];
      dates.forEach((d, i) => { if (d.slice(8) === '01') marks.push(i); });
      const every = Math.max(1, Math.ceil(marks.length / Math.max(2, Math.floor(pw / 56))));
      marks.forEach((i, k) => {
        if (k % every) return;
        const d = parseYMD(dates[i]);
        s += `<text x="${x(i) + 2}" y="${H - 8}">${MONTHS_SHORT[d.getMonth()]}${d.getMonth() === 0 || k === 0 ? ` ’${String(d.getFullYear()).slice(2)}` : ''}</text>`;
      });
      const ends = [];
      for (const sr of series) {
        let p = '';
        sr.values.forEach((v, i) => { if (v == null) return; p += `${p ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`; });
        s += `<path d="${p}" fill="none" stroke="${sr.color}" stroke-width="${sr.width || 2}" stroke-linejoin="round" stroke-linecap="round"${sr.dash ? ` stroke-dasharray="${sr.dash}"` : ''}/>`;
        const last = sr.values[sr.values.length - 1];
        if (last != null) ends.push({ sr, v: last, yy: y(last) });
      }
      // end labels, pushed apart
      ends.sort((a, b) => a.yy - b.yy);
      for (let i = 1; i < ends.length; i++) if (ends[i].yy - ends[i - 1].yy < 14) ends[i].yy = ends[i - 1].yy + 14;
      for (const e of ends) {
        s += `<circle cx="${x(n)}" cy="${y(e.v)}" r="4" fill="${e.sr.color}" stroke="var(--surface)" stroke-width="2"/>`;
        if (!bands.length) s += `<text x="${x(n) + 8}" y="${e.yy + 4}" class="label-strong">${esc(e.sr.short || e.sr.label)} ${fmt(e.v)}</text>`;
      }
      s += `<line class="xhair" x1="0" x2="0" y1="${m.t}" y2="${m.t + ph}" stroke="var(--text-3)" stroke-width="1" opacity="0"/>`;
      s += series.map((sr, k) => `<circle class="xdot" data-k="${k}" r="4" fill="${sr.color}" stroke="var(--surface)" stroke-width="2" opacity="0"/>`).join('');
      s += `<rect class="hit" x="${m.l}" y="${m.t}" width="${pw}" height="${ph}" data-tip=""/>`;
      s += '</svg>';
      el.innerHTML = s;
      const svg = el.querySelector('svg');
      const hit = svg.querySelector('.hit');
      const xh = svg.querySelector('.xhair');
      const dots = [...svg.querySelectorAll('.xdot')];
      hit.addEventListener('pointermove', (ev) => {
        const r = svg.getBoundingClientRect();
        const px = ((ev.clientX - r.left) / r.width) * W;
        const i = Math.max(0, Math.min(n, Math.round(((px - m.l) / pw) * n)));
        xh.setAttribute('x1', x(i)); xh.setAttribute('x2', x(i)); xh.setAttribute('opacity', 1);
        dots.forEach((d, k) => { const v = series[k].values[i]; d.setAttribute('cx', x(i)); d.setAttribute('cy', y(v ?? 0)); d.setAttribute('opacity', v == null ? 0 : 1); });
        const d = parseYMD(dates[i]);
        hit.setAttribute('data-tip', `<b>${d.toLocaleDateString(LOCALE, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</b>${series.map((sr) => `<div class="row"><i class="key-line" style="background:${sr.color};width:12px;height:2px;display:inline-block"></i>${esc(sr.label)}: <b>${sr.values[i] == null ? '–' : fmt(sr.values[i]) + unit}</b></div>`).join('')}`);
      });
      hit.addEventListener('pointerleave', () => { xh.setAttribute('opacity', 0); dots.forEach((d) => d.setAttribute('opacity', 0)); });
    },
  });
}

/**
 * A value on a scale of ranges (Garmin-style gauge), in HTML.
 * ranges: [{ to, label, tone }] ascending; tone: '' | 'good' | 'warn' | 'danger'.
 */
function rangeMeter(value, { min, max, ranges, fmt = fmt1 }) {
  const pos = (v) => Math.max(0, Math.min(100, ((v - min) / (max - min)) * 100));
  let from = min;
  const segs = ranges.map((r) => { const h = `<i class="rm-seg ${r.tone || ''}" style="flex:${Math.min(r.to, max) - from}" title="${esc(r.label)}"></i>`; from = Math.min(r.to, max); return h; }).join('');
  const cur = ranges.find((r) => value < r.to) || ranges[ranges.length - 1];
  return `<div class="rmeter" data-tip="${esc(`<b>${esc(cur.label)}</b><div>${ranges.map((r, i) => `${i ? fmt(ranges[i - 1].to) : '&lt;'}${i ? '–' : ' '}${r.to === Infinity ? '' : fmt(r.to)} ${esc(r.label)}`).join('<br>')}</div>`)}">
    <div class="rm-track">${segs}</div>
    ${value == null ? '' : `<span class="rm-mark" style="left:${pos(value)}%"></span>`}
  </div>`;
}
