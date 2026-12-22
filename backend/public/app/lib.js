/* Shared helpers: API client, formatting, icons, and the statistics the
   dashboard shows. Everything is computed in the browser from the day list. */
'use strict';

const TOKEN_KEY = 'ssv_token';

/* ---------------- API ---------------- */
const Api = {
  token: localStorage.getItem(TOKEN_KEY),
  setToken(t) {
    this.token = t;
    if (t) localStorage.setItem(TOKEN_KEY, t);
    else localStorage.removeItem(TOKEN_KEY);
  },
  async req(method, path, body, { raw = false, headers = {} } = {}) {
    const h = { ...headers };
    if (this.token) h.Authorization = `Bearer ${this.token}`;
    let payload;
    if (body instanceof Blob || body instanceof ArrayBuffer) payload = body;
    else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    let res;
    try {
      res = await fetch(path, { method, headers: h, body: payload });
    } catch (e) {
      throw new ApiError(t('Keine Verbindung zum Server.'), 0);
    }
    if (raw && res.ok) return res;
    let data = null;
    const text = await res.text();
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!res.ok) {
      if (res.status === 401 && !path.startsWith('/api/auth/login')) {
        this.setToken(null);
        window.dispatchEvent(new Event('ssv:logout'));
      }
      throw new ApiError(apiMessage(path, res.status, data), res.status, data?.code);
    }
    return data;
  },
  get(p) { return this.req('GET', p); },
  post(p, b, o) { return this.req('POST', p, b, o); },
  put(p, b) { return this.req('PUT', p, b); },
  del(p) { return this.req('DELETE', p); },
};

class ApiError extends Error {
  constructor(msg, status, code) { super(msg); this.status = status; this.code = code; }
}

/** The API answers in English (parser errors in German); this turns errors into
    UI text in the chosen language. Unknown errors keep the server's text. */
function apiMessage(path, status, data) {
  const code = data?.code;
  const detail = data?.error || '';
  if (code === 'bad_credentials') return t('Benutzername oder Passwort stimmt nicht.');
  if (code === 'bad_password') return t('Das aktuelle Passwort stimmt nicht.');
  if (code === 'taken') return t('Diesen Benutzernamen gibt es schon.');
  if (code === 'self') return t('Du kannst dich nicht selbst löschen.');
  if (code === 'too_large') return t('Die Datei ist zu groß.');
  if (code === 'empty') return t('Die Datei ist leer.');
  if (code === 'bad_file') {
    // parser messages are German (or English from the zip reader): translate the known ones
    const fit = /^FIT: Datensatz ohne Definition \(lokaler Typ (\d+)\) bei Byte (\d+)/.exec(detail);
    if (fit) return t('FIT: Datensatz ohne Definition (lokaler Typ {type}) bei Byte {byte}', { type: fit[1], byte: fit[2] });
    return t(detail);
  }
  if (/^Username:/.test(detail)) return t('Benutzername: 2–40 Zeichen, nur Buchstaben, Ziffern, . _ -');
  if (/^Password:/.test(detail)) return t('Das Passwort braucht mindestens 8 Zeichen.');
  if (/^Backups are not set up/.test(detail)) return t('Auf diesem Server ist kein Backup-Ordner eingerichtet.');
  if (/^Backups are switched off/.test(detail)) return t('Backups sind ausgeschaltet – schalte sie zuerst ein.');
  if (/^A backup is already running/.test(detail)) return t('Es läuft schon ein Backup.');
  if (/^enabled must be/.test(detail)) return t('Ungültige Einstellung.');
  if (/^Name must be/.test(detail)) return t('Der Name braucht 1–60 Zeichen.');
  if (/^Name must not contain/.test(detail)) return t('Bitte einen Namen pro Eintrag – ohne , & / +.');
  if (/date must be/.test(detail)) return t('Das Datum ist ungültig.');
  if (/date or a season/.test(detail)) return t('Gib ein Datum oder eine Saison an.');
  if (/out of range/.test(detail)) return t('Ein Wert liegt außerhalb des erlaubten Bereichs.');
  if (status === 401) return t('Bitte melde dich neu an.');
  if (status === 404) return t('Nicht gefunden.');
  if (status >= 500) return t('Serverfehler – versuch es gleich nochmal.');
  return detail || t('Fehler {status}', { status });
}

/* ---------------- formatting ---------------- */
const nf = new Intl.NumberFormat(LOCALE);
const fmtInt = (n) => (n === null || n === undefined || Number.isNaN(n) ? '–' : nf.format(Math.round(n)));
const fmt1 = (n) => new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1, minimumFractionDigits: 1 }).format(n);
const fmtKm = (m) => (m == null ? '–' : `${new Intl.NumberFormat(LOCALE, { maximumFractionDigits: m < 10000 ? 1 : 0 }).format(m / 1000)}`);
function fmtCompact(n) {
  if (Math.abs(n) >= 10000) return `${new Intl.NumberFormat(LOCALE, { maximumFractionDigits: 1 }).format(n / 1000)}k`;
  return fmtInt(n);
}
function fmtDuration(s) {
  if (s == null) return '–';
  const h = Math.floor(s / 3600);
  const m = Math.round((s % 3600) / 60);
  return h ? `${h}:${String(m).padStart(2, '0')} h` : `${m} min`;
}
// Month and weekday names follow the UI language (German keeps Austrian "Jänner").
const MONTHS = LANG === 'de'
  ? ['Jänner', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember']
  : ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const MONTHS_SHORT = LANG === 'de'
  ? ['Jän', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez']
  : ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = LANG === 'de' ? ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'] : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** Two letters, for the narrow date box in day rows (German's short names already are). */
const WEEKDAYS_MIN = LANG === 'de' ? WEEKDAYS : ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];
const WEEKDAYS_LONG = LANG === 'de'
  ? ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag']
  : ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** "1. Dez" / "1 Dec" */
const dayMonth = (d, m) => t('{d}. {m}', { d, m: MONTHS_SHORT[m] });

function parseYMD(s) {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d || 1);
}
function ymd(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function fmtDayDate(day, { long = true, weekday = true } = {}) {
  if (!day.date) return t('Saison {season}, ohne Datum', { season: day.season });
  if (day.date_precision === 'month') {
    const d = parseYMD(day.date);
    return `${MONTHS[d.getMonth()]} ${d.getFullYear()}${day.day_count > 1 ? ` · ${tn(day.day_count, '{n} Tag', '{n} Tage')}` : ''}`;
  }
  const d = parseYMD(day.date);
  return d.toLocaleDateString(LOCALE, {
    weekday: weekday ? (long ? 'long' : 'short') : undefined, day: 'numeric', month: long ? 'long' : 'short', year: 'numeric',
  });
}

function seasonOf(dateStr) {
  const m = /^(\d{4})-(\d{2})/.exec(dateStr || '');
  if (!m) return null;
  const y = Number(m[1]);
  return seasonLabel(Number(m[2]) >= 8 ? y : y - 1);
}
const seasonLabel = (y) => `${y}/${String((y + 1) % 100).padStart(2, '0')}`;
const seasonStart = (label) => Number(label.slice(0, 4));
const currentSeason = () => seasonOf(ymd(new Date()));
const shortSeason = (label) => `${label.slice(2, 4)}/${label.slice(5)}`;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const typeLabel = (type) => (type === 'tour' ? t('Skitour') : t('Piste'));

/** Sort key: dated days by date, month-only in the middle of their month, undated at the season's end in sheet order. */
function dayOrder(d) {
  if (d.date_precision === 'day') return `${d.date}~0`;
  if (d.date_precision === 'month') return `${d.date}-15~${String(d.sort_key).padStart(5, '0')}`;
  return `${seasonStart(d.season) + 1}-07-31~${String(d.sort_key).padStart(5, '0')}`;
}
const byDateDesc = (a, b) => (dayOrder(a) < dayOrder(b) ? 1 : dayOrder(a) > dayOrder(b) ? -1 : b.id - a.id);

/* ---------------- icons (24px stroke icons) ---------------- */
const ICON_PATHS = {
  mountain: '<path d="M3 20 9.5 8l4 7 2.5-4L21 20z"/><path d="m8 11 1.5 1.5L11 11"/>',
  chart: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  map: '<path d="m9 4-6 2v14l6-2 6 2 6-2V4l-6 2-6-2z"/><path d="M9 4v14M15 6v14"/>',
  upload: '<path d="M12 16V4M6 10l6-6 6 6"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  users: '<path d="M16 20v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1"/><circle cx="9" cy="7" r="4"/><path d="M22 20v-1a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  snow: '<path d="M12 2v20M4.9 7l14.2 10M4.9 17 19.1 7"/><path d="m9 4 3 2 3-2M9 20l3-2 3 2"/>',
  up: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  down: '<path d="M12 5v14M19 12l-7 7-7-7"/>',
  route: '<circle cx="6" cy="19" r="2"/><circle cx="18" cy="5" r="2"/><path d="M8 19h8.5a3.5 3.5 0 0 0 0-7h-9a3.5 3.5 0 0 1 0-7H16"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  speed: '<path d="M12 14 16 9"/><path d="M3.3 17a9 9 0 1 1 17.4 0"/>',
  heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21.2l8.8-8.8a5.5 5.5 0 0 0 0-7.8z"/>',
  peak: '<path d="m3 20 7-13 4 7 2-3 5 9z"/>',
  flame: '<path d="M12 22c4 0 7-3 7-7 0-5-5-8-6-12-2 3-3 5-3 7-1-1-2-2-2-4-2 2-3 5-3 9 0 4 3 7 7 7z"/>',
  thermo: '<path d="M14 14.8V4a2 2 0 1 0-4 0v10.8a4 4 0 1 0 4 0z"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 1 1 16 0z"/><circle cx="12" cy="10" r="3"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 1 1 3 3L7 19l-4 1 1-4z"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/>',
  download: '<path d="M12 4v12M6 10l6 6 6-6"/><path d="M4 20h16"/>',
  play: '<path d="M7 4v16l13-8z"/>',
  pause: '<path d="M8 4v16M16 4v16"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
  file: '<path d="M14 3H6a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8z"/><path d="M14 3v5h5"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
  ticket: '<path d="M3 8a2 2 0 0 0 0 4v0a2 2 0 0 1 0 4v2h18v-2a2 2 0 0 1 0-4 2 2 0 0 1 0-4V6H3z"/><path d="M13 6v12"/>',
  alert: '<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
  cloud: '<path d="M17.5 19a4.5 4.5 0 1 0-1.4-8.8A6 6 0 0 0 4 12a4 4 0 0 0 .5 7z"/>',
  lift: '<path d="M2 5l20-3"/><path d="M12 3.5V9"/><rect x="7" y="9" width="10" height="9" rx="2"/><path d="M7 13h10"/>',
  skier: '<circle cx="15" cy="4" r="2"/><path d="m4 20 16-4"/><path d="m8 18 2-5 3 1 2-4-4-2-3 2"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  crosshair: '<circle cx="12" cy="12" r="8"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
};
function icon(name, cls = '') {
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ''}</svg>`;
}
const LOGO = `<svg viewBox="0 0 48 48" aria-hidden="true">
  <defs><linearGradient id="lg-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#3a8ff0"/><stop offset="1" stop-color="#1a5fc0"/></linearGradient></defs>
  <rect x="2" y="2" width="44" height="44" rx="13" fill="url(#lg-sky)"/>
  <path d="M6 38 19 16l6 10 5-7 12 19z" fill="#fff" opacity=".95"/>
  <path d="M19 16l-3.2 5.4 2.4-1 1.6 1.6 1.8-1.8z" fill="#cfe3fb"/>
  <path d="M30 19l-2.6 3.6 2-.6 1.4 1.3z" fill="#cfe3fb"/>
  <path d="M8 41c8-3 14-2 20-6s10-4 14-4" stroke="#f47230" stroke-width="2.6" fill="none" stroke-linecap="round"/>
</svg>`;

/* ---------------- classification of free-text cells ---------------- */
const COND_CATS = [
  { key: 'powder', label: t('Powder'), color: 'var(--cat-blue)', test: /pow|powder|fresh|blower|deep|neuschnee|tiefschnee|\d+\s*cms?\b|nipple/ },
  { key: 'groomers', label: t('Pisten'), color: 'var(--cat-aqua)', test: /groom|grom|piste|slopes?\b|soft|grippy|good/ },
  { key: 'hard', label: t('Hart / eisig'), color: 'var(--cat-violet)', test: /ic[ey]|hard|firm|brick|crust|frozen|ice\b|rock/ },
  { key: 'spring', label: t('Sulz / nass'), color: 'var(--cat-yellow)', dark: true, test: /slush|spring|sulz|wet|sticky|heavy/ },
  { key: 'variable', label: t('Variabel / Wind'), color: 'var(--cat-magenta)', test: /./ },
];
function condCategory(text) {
  const s = String(text || '').toLowerCase();
  if (!s.trim()) return null;
  // Powder beats everything ("dust on crust / few pow turns" counts as a pow day)…
  if (COND_CATS[0].test.test(s)) return COND_CATS[0];
  // …hard/icy beats "groomers" ("hard packed groomers")…
  if (COND_CATS[2].test.test(s)) return COND_CATS[2];
  if (COND_CATS[3].test.test(s)) return COND_CATS[3];
  if (/variable|wind|chopped|mixed|crunch/.test(s)) return COND_CATS[4];
  if (COND_CATS[1].test.test(s)) return COND_CATS[1];
  return COND_CATS[4];
}
const WEATHER_CATS = [
  { key: 'sun', label: t('Sonne'), color: 'var(--cat-yellow)', dark: true, test: /bluebird|blurbird|sunny|sun\b|clear|sonne|good vis/ },
  { key: 'cloud', label: t('Wolken'), color: 'var(--cat-aqua)', test: /cloud|overcast|mixed|bewölkt/ },
  { key: 'snow', label: t('Schneefall / Sturm'), color: 'var(--cat-blue)', test: /snow|storm|blizzard|schnee/ },
  { key: 'fog', label: t('Nebel / keine Sicht'), color: 'var(--cat-magenta)', test: /fog|no vis|zero vis|flat light|whiteout|nebel/ },
  { key: 'night', label: t('Nacht'), color: 'var(--cat-violet)', test: /night|nacht/ },
];
function weatherCategory(text) {
  const s = String(text || '').toLowerCase();
  if (!s.trim()) return null;
  for (const k of ['night', 'snow', 'fog', 'sun', 'cloud']) {
    const c = WEATHER_CATS.find((w) => w.key === k);
    if (c.test.test(s)) return c;
  }
  return null;
}
const isPowder = (d) => condCategory(d.conditions)?.key === 'powder';
const isBluebird = (d) => /bluebird|blurbird|sunny|clear/i.test(d.weather || '') && !/night|nacht/i.test(d.weather || '');

function squadNames(squad) {
  if (!squad) return [];
  return String(squad)
    .replace(/\([^)]*\)/g, ' ')
    .split(/,|&|\/|\bund\b|\+|\busw\b/i)
    .map((s) => s.replace(/\b(co|friends|crew)\b\.?$/i, '').trim())
    .filter((s) => s && s !== '-' && !/^(co|usw|just cruising)$/i.test(s))
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1));
}

/** Leading euro amount of a price cell ("178€ / 28.200¥", "77€", "€ 50"). */
function priceEuro(text) {
  const m = /(\d+(?:[.,]\d+)?)\s*€|€\s*(\d+(?:[.,]\d+)?)/.exec(String(text || ''));
  return m ? Number((m[1] || m[2]).replace(',', '.')) : null;
}

/* ---------------- statistics ---------------- */
function computeStats(days) {
  const w = (d) => d.day_count || 1;
  const sum = (arr, f) => arr.reduce((s, d) => s + (f(d) || 0), 0);
  const resort = days.filter((d) => d.type === 'resort');
  const tours = days.filter((d) => d.type === 'tour');
  const tracks = days.flatMap((d) => d.tracks.map((t) => ({ ...t, day: d })));
  const locations = new Map();
  for (const d of days) {
    const key = (d.location || '').trim();
    if (!key) continue;
    const e = locations.get(key.toLowerCase()) || { name: key, resort: 0, tour: 0, vert: 0, days: [] };
    e[d.type] += w(d);
    e.vert += d.type === 'tour' ? d.vertical_m || 0 : 0;
    e.days.push(d);
    locations.set(key.toLowerCase(), e);
  }
  const crew = new Map();
  for (const d of days) {
    for (const n of squadNames(d.squad)) {
      const k = n.toLowerCase();
      const e = crew.get(k) || { name: n, count: 0, resort: 0, tour: 0 };
      e.count += w(d);
      e[d.type] += w(d);
      crew.set(k, e);
    }
  }
  const cond = new Map();
  const weather = new Map();
  for (const d of days) {
    const c = condCategory(d.conditions);
    if (c) cond.set(c.key, (cond.get(c.key) || 0) + w(d));
    const wc = weatherCategory(d.weather);
    if (wc) weather.set(wc.key, (weather.get(wc.key) || 0) + w(d));
  }
  const solo = days.filter((d) => !squadNames(d.squad).length);
  const spent = sum(days, (d) => priceEuro(d.ticket_price));

  // records
  const best = (arr, f) => arr.reduce((b, x) => (f(x) != null && (b == null || f(x) > f(b)) ? x : b), null);
  const recTourVert = best(tours.filter((d) => d.vertical_m), (d) => d.vertical_m);
  const recDist = best(tracks, (t) => t.distance_m);
  const recSpeed = best(tracks, (t) => t.max_speed);
  const recHigh = best(tracks, (t) => t.max_ele);
  const recRuns = best(tracks.filter((t) => t.day.type === 'resort'), (t) => t.runs);
  const recClimb = best(tracks, (t) => t.ascent_m);

  // longest streak of consecutive dated days
  const dates = [...new Set(days.filter((d) => d.date_precision === 'day').map((d) => d.date))].sort();
  let streak = 0; let cur = 0; let prev = null; let streakEnd = null;
  for (const ds of dates) {
    const dt = parseYMD(ds);
    cur = prev && (dt - prev) / 86400000 === 1 ? cur + 1 : 1;
    if (cur > streak) { streak = cur; streakEnd = ds; }
    prev = dt;
  }

  const weekdays = Array(7).fill(0);
  for (const d of days) if (d.date_precision === 'day') weekdays[parseYMD(d.date).getDay()] += w(d);

  return {
    total: sum(days, w),
    entries: days.length,
    resort: sum(resort, w),
    tours: sum(tours, w),
    tourVert: sum(tours, (d) => d.vertical_m),
    powder: sum(days.filter(isPowder), w),
    bluebird: sum(days.filter(isBluebird), w),
    night: sum(days.filter((d) => /night|nacht/i.test(d.weather || '') || /night/i.test(d.conditions || '')), w),
    solo: sum(solo, w),
    spent,
    pass: sum(days.filter((d) => /^ftt$/i.test(d.pass || '')), w),
    places: [...locations.values()].sort((a, b) => b.resort + b.tour - (a.resort + a.tour) || a.name.localeCompare(b.name)),
    crew: [...crew.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    cond, weather, weekdays,
    trackCount: tracks.length,
    trackKm: sum(tracks, (t) => t.distance_m) / 1000,
    trackAscent: sum(tracks, (t) => t.ascent_m),
    trackDescent: sum(tracks, (t) => t.descent_m),
    streak, streakEnd,
    records: { recTourVert, recDist, recSpeed, recHigh, recRuns, recClimb },
  };
}

/** Days per month of a season, Oct..Jun, split by type (month-only entries count in their month). */
function monthBuckets(days) {
  const order = [10, 11, 12, 1, 2, 3, 4, 5, 6];
  const rows = order.map((m) => ({ month: m, label: MONTHS_SHORT[m - 1], resort: 0, tour: 0 }));
  for (const d of days) {
    if (!d.date) continue;
    const m = Number(d.date.slice(5, 7));
    const r = rows.find((x) => x.month === m);
    if (r) r[d.type] += d.day_count || 1;
  }
  // Trim empty months at the edges (keep Nov..Apr at least).
  while (rows.length > 6 && rows[0].resort + rows[0].tour === 0 && rows[0].month !== 11) rows.shift();
  while (rows.length > 6 && rows[rows.length - 1].resort + rows[rows.length - 1].tour === 0 && rows[rows.length - 1].month !== 4) rows.pop();
  return rows;
}

function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

function toast(msg, isError = false) {
  const el = document.createElement('div');
  el.className = `toast${isError ? ' error' : ''}`;
  el.textContent = msg;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), isError ? 5000 : 2600);
}

/** Saves a Blob as a file. */
function saveBlob(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

/* tooltip for anything with data-tip (charts, calendar, bars) */
(() => {
  let tip;
  const show = (e) => {
    const t = e.target.closest?.('[data-tip]');
    tip ||= document.getElementById('tip');
    if (!tip) return;
    if (!t) { tip.classList.remove('show'); return; }
    tip.innerHTML = t.getAttribute('data-tip');
    tip.classList.add('show');
    const pad = 14;
    const r = tip.getBoundingClientRect();
    let x = e.clientX + pad;
    let y = e.clientY + pad;
    if (x + r.width > window.innerWidth - 8) x = e.clientX - r.width - pad;
    if (y + r.height > window.innerHeight - 8) y = e.clientY - r.height - pad;
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
  };
  document.addEventListener('pointermove', show);
  document.addEventListener('pointerdown', show);
  document.addEventListener('scroll', () => tip?.classList.remove('show'), true);
})();
