// Turns the "Ski Season Stats" workbook (exported from Numbers, one sheet per
// season) into ski days. Each season sheet has a totals block, a "Ski Resort
// Days" table and a "Ski Tours" table. The column layout changed over the
// years, so columns are found by their header text, not their position:
//
//   older  resort: Where? (with "(Nov)" and "3 Days") | Conditions | Squad | Weather
//          tours:  Where / When? ("Kühtai 28.11") | Conditions | Avy | Vert | Weather | Squad
//   newer  resort: When? (date cell) | Where? | Conditions | Squad | Weather [| FTT? | Ticket Price?]
//
// Date cells are Excel serial numbers. Some carry a wrong year (e.g. a
// December date typed with the next season's year); a date outside its
// sheet's season is moved by whole years into the season and the change is
// noted on the day and in the report, never silently.
const { readWorkbook } = require('./xlsx');
const { seasonLabel, yearInSeason, pad } = require('../season');

const MONTHS = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5,
  jun: 6, june: 6, jul: 7, july: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

function headerKey(label) {
  const t = String(label).toLowerCase().replace(/[?]/g, '').trim();
  if (/when\s*\/\s*where|where\s*\/\s*when/.test(t)) return 'whereWhen';
  if (t.startsWith('when')) return 'when';
  if (t.startsWith('where')) return 'where';
  if (t.startsWith('condition')) return 'conditions';
  if (t.startsWith('squad')) return 'squad';
  if (t.startsWith('weather')) return 'weather';
  if (t.startsWith('avy') || t.includes('avalanche')) return 'avy';
  if (t.startsWith('vert')) return 'vertical';
  if (t.startsWith('ftt')) return 'pass';
  if (t.startsWith('ticket')) return 'price';
  return null;
}

function clean(v) {
  if (v === null || v === undefined) return null;
  const s = String(v).replace(/\s+/g, ' ').trim();
  return s === '' || s === '-' ? null : s;
}

function serialToDate(serial) {
  // Excel's day 25569 is 1970-01-01 (the 1900 leap-year bug is before that).
  const d = new Date(Math.round((serial - 25569) * 86400000));
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
}

/** A date typed as text into a When cell: "26.11.", "26.11.2026", "26.11.26". */
function textToDate(v, startYear) {
  if (typeof v !== 'string') return null;
  const m = /^\s*(\d{1,2})\.(\d{1,2})\.?(?:(\d{2}|\d{4}))?\s*$/.exec(v);
  if (!m) return null;
  const d = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  let y = m[3] ? Number(m[3]) : yearInSeason(startYear, mo);
  if (y < 100) y += 2000;
  return { y, m: mo, d };
}

function fmtDate({ y, m, d }) {
  return `${y}-${pad(m)}-${pad(d)}`;
}

function deDate({ y, m, d }) {
  return `${pad(d)}.${pad(m)}.${y}`;
}

/** Numbers turns "2/3" typed into a cell into 0.666…; turn it back. */
function avyText(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number' && !Number.isInteger(v) && v > 0 && v < 1) {
    for (let den = 2; den <= 5; den++) {
      const num = Math.round(v * den);
      if (Math.abs(num / den - v) < 1e-6) return `${num}/${den}`;
    }
  }
  return clean(v);
}

function passText(v) {
  const s = clean(v);
  if (!s) return { pass: null, price: null };
  if (/^x$/i.test(s)) return { pass: 'FTT', price: null }; // Freizeitticket Tirol (season pass)
  if (/^\d+([.,]\d+)?$/.test(s)) return { pass: null, price: `${s}€` }; // a price typed into the FTT column
  return { pass: s, price: null };
}

/** "Kühtai  28.11", "4.2.  Lizum", "19.12. / Glungezer", "Rosskogel 9.3. (lift assisted)" */
function parseWhereWhen(text, startYear) {
  let t = String(text).replace(/\s+/g, ' ').trim();
  const notes = [];
  if (/\(lift assisted\)/i.test(t)) {
    notes.push('Lift-unterstützt');
    t = t.replace(/\(lift assisted\)/gi, ' ');
  }
  let date = null;
  const m = /(^|[\s/])(\d{1,2})\.(\d{1,2})\.?(?=[\s/]|$)/.exec(t);
  if (m) {
    const day = Number(m[2]);
    const month = Number(m[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      date = { y: yearInSeason(startYear, month), m: month, d: day };
      t = t.slice(0, m.index) + m[1] + t.slice(m.index + m[0].length);
    }
  }
  const location = t.replace(/\s*\/\s*/g, ' / ').replace(/^[\s/]+|[\s/]+$/g, '').replace(/\s+/g, ' ').trim();
  return { location, date, notes };
}

/** "Sölden (Nov)", "Ischgl (Feb) 2 Days", "Kaunertal (April)" */
function parseResortWhere(text, startYear) {
  let t = String(text).replace(/\s+/g, ' ').trim();
  let month = null;
  let dayCount = 1;
  const mm = /\(([A-Za-z]+)\)/.exec(t);
  if (mm && MONTHS[mm[1].toLowerCase()]) {
    month = MONTHS[mm[1].toLowerCase()];
    t = t.replace(mm[0], ' ');
  }
  const dc = /(\d+)\s*Days?\b/i.exec(t);
  if (dc) {
    dayCount = Math.max(1, Number(dc[1]));
    t = t.replace(dc[0], ' ');
  }
  return {
    location: t.replace(/\s+/g, ' ').trim(),
    month: month ? { y: yearInSeason(startYear, month), m: month } : null,
    dayCount,
  };
}

function seasonOfSheet(sheet) {
  const m = /(\d{4})\s*-\s*(\d{4})/.exec(sheet.name);
  if (m && Number(m[2]) === Number(m[1]) + 1) return Number(m[1]);
  return null;
}

function rowText(row) {
  return (row || []).filter((v) => v !== null && v !== undefined).map(String);
}

function parseSheet(sheet, startYear) {
  const season = seasonLabel(startYear);
  const days = [];
  const warnings = [];
  const totals = {};
  const rows = sheet.rows;

  // Merged ranges: copy the top-left value into the covered cells of the
  // pass column only (a "3 day pass" spans three rows; its price does not).
  const mergedFrom = new Map();
  for (const mg of sheet.merges) {
    if (mg.r2 > mg.r1 && mg.c1 === mg.c2) {
      for (let r = mg.r1 + 1; r <= mg.r2; r++) mergedFrom.set(`${r}:${mg.c1}`, `${mg.r1}:${mg.c1}`);
    }
  }
  const cellAt = (r, c) => (rows[r] ? rows[r][c] : undefined);

  let section = null;
  let columns = null;
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    if (!row) continue;
    const texts = rowText(row);
    const first = texts[0] || '';

    if (texts.some((t) => /^total days$/i.test(t.trim()))) {
      const next = rows[r + 1] || [];
      row.forEach((label, c) => {
        const k = String(label || '').toLowerCase();
        const raw = next[c];
        const v = typeof raw === 'number' ? raw : (typeof raw === 'string' && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : null);
        if (k.startsWith('total days')) totals.days = v;
        else if (k.startsWith('total vert')) totals.vertical = v;
        else if (k.startsWith('resort')) totals.resort = v;
        else if (k.startsWith('ski tour')) totals.tours = v;
      });
      r++;
      continue;
    }
    if (texts.length === 1 && /ski resort days/i.test(first)) { section = 'resort'; columns = null; continue; }
    if (texts.length === 1 && /^ski tours?$/i.test(first.trim())) { section = 'tour'; columns = null; continue; }
    if (!section) continue;

    if (!columns) {
      const keys = {};
      row.forEach((label, c) => {
        const k = typeof label === 'string' ? headerKey(label) : null;
        if (k && keys[k] === undefined) keys[k] = c;
      });
      if (Object.keys(keys).length >= 2) columns = keys;
      continue;
    }

    const get = (k) => (columns[k] === undefined ? undefined : cellAt(r, columns[k]));
    const getMerged = (k) => {
      const c = columns[k];
      if (c === undefined) return undefined;
      const v = cellAt(r, c);
      if (v !== undefined) return v;
      const src = mergedFrom.get(`${r}:${c}`);
      if (!src) return undefined;
      const [sr, sc] = src.split(':').map(Number);
      return cellAt(sr, sc);
    };

    const hasData = ['when', 'where', 'whereWhen', 'conditions'].some((k) => clean(get(k)));
    if (!hasData) continue;

    const day = {
      season,
      type: section,
      date: null,
      date_precision: 'none',
      location: '',
      conditions: clean(get('conditions')),
      squad: clean(get('squad')),
      weather: clean(get('weather')),
      avy: section === 'tour' ? avyText(get('avy')) : null,
      vertical_m: null,
      day_count: 1,
      pass: null,
      ticket_price: null,
      notes: null,
      sort_key: r,
    };
    const notes = [];

    if (columns.whereWhen !== undefined) {
      const p = parseWhereWhen(get('whereWhen') ?? '', startYear);
      day.location = p.location;
      notes.push(...p.notes);
      if (p.date) { day.date = fmtDate(p.date); day.date_precision = 'day'; }
    } else {
      const where = get('where');
      if (columns.when !== undefined) {
        day.location = clean(where) || '';
        const w = get('when');
        let dt = typeof w === 'number' ? serialToDate(w) : textToDate(w, startYear);
        if (dt) {
          const original = { ...dt };
          if (dt.y !== yearInSeason(startYear, dt.m)) {
            dt = { ...dt, y: yearInSeason(startYear, dt.m) };
            // Feb 29 in a year without one: keep the day valid.
            if (dt.m === 2 && dt.d === 29 && new Date(Date.UTC(dt.y, 1, 29)).getUTCMonth() !== 1) dt.d = 28;
            const msg = `Datum korrigiert: Excel sagt ${deDate(original)}, liegt aber außerhalb der Saison ${season}`;
            notes.push(msg);
            warnings.push(`${season}: ${day.location || '?'} – ${deDate(original)} → ${deDate(dt)}`);
          }
          day.date = fmtDate(dt);
          day.date_precision = 'day';
        }
      } else if (where !== undefined) {
        const p = parseResortWhere(where, startYear);
        day.location = p.location;
        day.day_count = p.dayCount;
        if (p.month) { day.date = `${p.month.y}-${pad(p.month.m)}`; day.date_precision = 'month'; }
      }
    }

    const vert = get('vertical');
    if (typeof vert === 'number' && vert > 0) day.vertical_m = Math.round(vert);
    else if (typeof vert === 'string' && /^\d+$/.test(vert.trim())) day.vertical_m = Number(vert.trim());

    if (columns.pass !== undefined) {
      const p = passText(getMerged('pass'));
      day.pass = p.pass;
      if (p.price) day.ticket_price = p.price;
    }
    const price = clean(get('price'));
    if (price) day.ticket_price = price;

    if (notes.length) day.notes = notes.join('\n');
    days.push(day);
  }

  const counted = {
    days: days.reduce((s, d) => s + d.day_count, 0),
    resort: days.filter((d) => d.type === 'resort').reduce((s, d) => s + d.day_count, 0),
    tours: days.filter((d) => d.type === 'tour').reduce((s, d) => s + d.day_count, 0),
    vertical: days.reduce((s, d) => s + (d.type === 'tour' ? d.vertical_m || 0 : 0), 0),
  };
  return { season, days, warnings, totals, counted };
}

function parseExcel(buf) {
  const sheets = readWorkbook(buf);
  const seasons = [];
  const seen = new Set();
  for (const sheet of sheets) {
    const startYear = seasonOfSheet(sheet);
    if (startYear === null) continue;
    if (seen.has(startYear)) continue;
    seen.add(startYear);
    seasons.push(parseSheet(sheet, startYear));
  }
  if (!seasons.length) {
    throw new Error('Keine Saison-Blätter gefunden (erwartet Blattnamen wie "2021-2022 …")');
  }
  return seasons;
}

module.exports = { parseExcel, parseWhereWhen, parseResortWhere, avyText, serialToDate };
