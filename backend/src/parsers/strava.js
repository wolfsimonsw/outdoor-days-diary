// Strava's account export ("Download or delete your account" -> request
// archive): a ZIP with activities.csv and the original files under
// activities/ (123.fit.gz, 456.gpx, 789.tcx.gz …). Strava documents none of
// it; what this reads, from community parsers and real exports:
// - The header follows the account language (English or German here).
//   Some names occur twice: the first "Elapsed Time"/"Distance" is the
//   display value (distance in km or miles), the second the raw seconds /
//   metres. So columns are looked up by position, not by name.
// - "Activity Date" is UTC, written like "Oct 22, 2026, 7:20:37 AM" (English)
//   or "22.10.2026, 07:20:37" (German).
// - "Filename" may be empty (manual entries) or "#error#".
// - Activity types are display names ("Alpine Ski", "Mountain Bike Ride");
//   there is no paragliding type: such flights are found by their name.
const { readZip, openZipFile } = require('./xlsx');
const { sportFromLabel } = require('./track');

/** RFC 4180 CSV: quoted cells may hold commas, quotes ("") and line breaks. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  const s = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"') {
        if (s[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

// Column name patterns (English | German), lower case.
const COLUMNS = {
  id: /^(activity id|aktivitäts-id|aktivitäts id)$/,
  date: /^(activity date|aktivitätsdatum|datum der aktivität)$/,
  name: /^(activity name|name der aktivität|aktivitätsname)$/,
  type: /^(activity type|aktivitätsart|aktivitätstyp|sportart)$/,
  description: /^(activity description|aktivitätsbeschreibung|beschreibung der aktivität)$/,
  elapsed: /^(elapsed time|verstrichene zeit|gesamtzeit)$/,
  moving: /^(moving time|bewegungszeit)$/,
  distance: /^(distance|distanz|strecke)$/,
  elevation: /^(elevation gain|höhenzunahme|höhenmeter|anstieg)$/,
  filename: /^(filename|dateiname)$/,
  gear: /^(activity gear|aktivitätsausrüstung|ausrüstung der aktivität|ausrüstung für aktivität|ausrüstung)$/,
};

const MONTHS = {
  jan: 0, feb: 1, mar: 2, mär: 2, apr: 3, may: 4, mai: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, okt: 9, nov: 10, dec: 11, dez: 11,
};

/** "Oct 22, 2026, 7:20:37 AM" / "22.10.2026, 07:20:37" / "22. Okt. 2026, 07:20:37" (UTC) -> ISO, or null. */
function parseStravaDate(v) {
  const s = String(v || '').trim();
  let m = /^([A-Za-zä]{3})[a-zä]*\.? (\d{1,2}), (\d{4}),? (\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)?/i.exec(s);
  if (m && MONTHS[m[1].toLowerCase()] !== undefined) {
    let h = Number(m[4]);
    if (m[7]) h = (h % 12) + (/pm/i.test(m[7]) ? 12 : 0);
    return new Date(Date.UTC(Number(m[3]), MONTHS[m[1].toLowerCase()], Number(m[2]), h, Number(m[5]), Number(m[6] || 0))).toISOString();
  }
  m = /^(\d{1,2})\.\s*(\d{1,2}|[A-Za-zä]{3})[a-zä]*\.?\s*(\d{4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/i.exec(s);
  if (m) {
    const mon = /^\d+$/.test(m[2]) ? Number(m[2]) - 1 : MONTHS[m[2].toLowerCase()];
    if (mon === undefined) return null;
    return new Date(Date.UTC(Number(m[3]), mon, Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6] || 0))).toISOString();
  }
  const t = Date.parse(s.includes('Z') || /[+-]\d{2}:?\d{2}$/.test(s) ? s : `${s} UTC`);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** "1,234.5" / "1.234,5" / "12,5" -> number, or null. */
function num(v) {
  let s = String(v ?? '').trim();
  if (!s) return null;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  else s = s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** "3725" or "1:02:05" -> seconds. */
function seconds(v) {
  const s = String(v ?? '').trim();
  if (/^\d+(:\d{1,2}){1,2}$/.test(s)) return s.split(':').map(Number).reduce((a, b) => a * 60 + b, 0);
  return num(s);
}

/**
 * Sport and type for a Strava activity: paragliding by its name (Strava has
 * no such type), else by the type (src/sport-map.js); null for a type the
 * rules don't know. Indoor types map to "fitness"; the preview offers
 * those as "don't import" first.
 */
function mapStravaType(type, name = '') {
  // Strava has no paragliding type: flights are recorded as "Workout",
  // "Hike" … and recognised by their name
  if (/paraglid|gleitschirm|hike\s*(&|and|\+|n)\s*fly|\bh&f\b|ski\s*(tour\s*)?(&|and|\+|n|und)\s*fly|\bs&f\b|\bpg\b|thermik|soaring|speedfly|speedrid|drachenflie|hang ?glid/i.test(name)) {
    const m = sportFromLabel(name);
    return m && m.sport === 'paragliding' ? m : { sport: 'paragliding', type: /ski|s&f/i.test(name) ? 'skifly' : /hike|h&f/i.test(name) ? 'hikefly' : 'flight' };
  }
  if (/via ferrata|klettersteig/i.test(name) && /hike|walk|climb|wander|kletter|workout/i.test(type || '')) return { sport: 'hiking', type: 'via_ferrata' };
  return sportFromLabel(type);
}

/**
 * Reads the export: a Buffer, or the path of the ZIP on disk (then only
 * activities.csv and the files asked for are read; call close() when done).
 * Returns { activities, readFile(path), close() }; each activity:
 * { id, start (UTC ISO), name, type, description, elapsed_s, moving_s,
 *   distance_m, elevation_m, gear (name or null), file, mapped: { sport, type } | null }.
 */
function readStravaExport(input) {
  const zip = Buffer.isBuffer(input) ? readZip(input) : openZipFile(input);
  try {
    return readActivities(zip);
  } catch (e) {
    zip.close();
    throw e;
  }
}

function readActivities(zip) {
  const csvName = zip.names().find((n) => /(^|\/)activities\.csv$/i.test(n));
  if (!csvName) throw new Error('Kein Strava-Export: activities.csv fehlt im ZIP');
  const prefix = csvName.slice(0, csvName.length - 'activities.csv'.length);
  const rows = parseCsv(zip.readBuffer(csvName).toString('utf8'));
  if (rows.length < 1) throw new Error('activities.csv ist leer');
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const at = (key, which = 'first') => {
    const idx = header.map((h, i) => (COLUMNS[key].test(h) ? i : -1)).filter((i) => i >= 0);
    return which === 'last' ? idx[idx.length - 1] : idx[0];
  };
  const col = {
    id: at('id'), date: at('date'), name: at('name'), type: at('type'), description: at('description'),
    elapsed: at('elapsed', 'last'), moving: at('moving'), elevation: at('elevation'), filename: at('filename'), gear: at('gear'),
  };
  // Distance: the second column is metres; a lone one is the display value in km.
  const distIdx = header.map((h, i) => (COLUMNS.distance.test(h) ? i : -1)).filter((i) => i >= 0);
  if (col.id === undefined || col.date === undefined || col.type === undefined) {
    throw new Error('activities.csv: Spalten „Activity ID“, „Activity Date“ oder „Activity Type“ fehlen');
  }
  const activities = [];
  for (const r of rows.slice(1)) {
    const get = (i) => (i === undefined ? '' : (r[i] ?? '').trim());
    const id = get(col.id);
    if (!/^\d+$/.test(id)) continue;
    let distance = null;
    if (distIdx.length > 1) distance = num(get(distIdx[distIdx.length - 1]));
    if (distance === null && distIdx.length) { const km = num(get(distIdx[0])); distance = km === null ? null : km * 1000; }
    const file = get(col.filename);
    const name = get(col.name);
    const type = get(col.type);
    activities.push({
      id,
      start: parseStravaDate(get(col.date)),
      name,
      type,
      description: get(col.description),
      elapsed_s: seconds(get(col.elapsed)),
      moving_s: seconds(get(col.moving)),
      distance_m: distance === null ? null : Math.round(distance),
      elevation_m: num(get(col.elevation)),
      gear: get(col.gear) || null, // the bike / shoes picked on Strava (by name)
      file: file && file !== '#error#' && zip.has(prefix + file) ? prefix + file : null,
      mapped: mapStravaType(type, name),
    });
  }
  return { activities, readFile: (path) => zip.readBuffer(path), close: zip.close };
}

module.exports = { readStravaExport, parseCsv, parseStravaDate, mapStravaType, num };
