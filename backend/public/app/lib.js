/* Shared helpers: API client, formatting, sports, icons, and the statistics
   the dashboard shows. Everything is computed in the browser from the day
   list (days with their activities, GET /api/days). */
'use strict';

const TOKEN_KEY = 'odd_token';

/* ---------------- API ---------------- */
const Api = {
  token: localStorage.getItem(TOKEN_KEY),
  setToken(t) {
    this.token = t;
    if (t) localStorage.setItem(TOKEN_KEY, t);
    else {
      localStorage.removeItem(TOKEN_KEY);
      navigator.serviceWorker?.controller?.postMessage('logout'); // drop the offline copy of the data
    }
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
        window.dispatchEvent(new Event('odd:logout'));
      }
      throw new ApiError(apiMessage(path, res.status, data), res.status, data?.code);
    }
    return data;
  },
  /** POST a File/Blob as the raw body with upload progress (fetch can't report it). onProgress(loadedBytes). */
  upload(path, blob, onProgress = () => {}) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', path);
      if (this.token) xhr.setRequestHeader('Authorization', `Bearer ${this.token}`);
      xhr.setRequestHeader('Content-Type', 'application/octet-stream');
      xhr.upload.onprogress = (e) => onProgress(e.loaded);
      xhr.onerror = () => reject(new ApiError(t('Keine Verbindung zum Server.'), 0));
      xhr.onload = () => {
        let data = null;
        try { data = xhr.responseText ? JSON.parse(xhr.responseText) : null; } catch { data = null; }
        if (xhr.status >= 200 && xhr.status < 300) { resolve(data); return; }
        if (xhr.status === 401) { this.setToken(null); window.dispatchEvent(new Event('odd:logout')); }
        reject(new ApiError(apiMessage(path, xhr.status, data), xhr.status, data?.code));
      };
      xhr.send(blob);
    });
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
  if (code === 'no_scope') return t('Wähl mindestens einen Bereich aus.');
  if (code === 'too_many_keys') return t('Höchstens 50 Schlüssel pro Konto – widerruf erst einen alten.');
  if (code === 'no_space') return t('Auf dem Server ist nicht genug Platz frei für diese Datei.');
  if (code === 'empty') return t('Die Datei ist leer.');
  if (code === 'not_fresh') return t('Es gibt schon ein Konto – ein Backup lässt sich nur beim ersten Start einspielen.');
  if (code === 'immich_unreachable') return t('Immich ist nicht erreichbar – stimmt die Adresse, läuft der Server?');
  if (code === 'immich_unauthorized') return t('Immich hat den API-Schlüssel nicht angenommen.');
  if (code === 'immich_forbidden') return t('Dem API-Schlüssel fehlen Berechtigungen (asset.read und asset.view).');
  if (code === 'immich_not_immich') return t('Unter dieser Adresse antwortet kein Immich-Server.');
  if (code === 'immich_http') return t('Immich hat mit einem Fehler geantwortet – versuch es später nochmal.');
  if (code === 'read_only') return t('Dieses Konto kann nur ansehen.');
  if (code === 'last_admin') return t('Das letzte Admin-Konto muss Admin bleiben.');
  if (code === 'family_permission') return t('Das darf nur ein Konto mit Familien-Berechtigung (vergibt ein Admin unter Mehr → Admin).');
  if (code === 'busy') return t('Es läuft schon eine Wiederherstellung.');
  if (code === 'garmin_auth') return t('Garmin hat den Schlüssel nicht angenommen – prüf, ob du ihn vollständig kopiert hast und er noch gilt.');
  if (code === 'garmin_unreachable') return t('Garmin ist gerade nicht erreichbar – versuch es gleich nochmal.');
  if (code === 'garmin_rate_limited') return t('Garmin bremst gerade (zu viele Anfragen) – versuch es später nochmal.');
  if (code === 'garmin_http') return t('Garmin hat mit einem Fehler geantwortet – versuch es später nochmal.');
  if (code === 'not_configured') return t('Garmin ist noch nicht verbunden.');
  if (code === 'running') return t('Die Synchronisierung läuft gerade – warte, bis sie fertig ist.');
  if (code === 'expired') return t('Der Upload ist abgelaufen – bitte nochmal ablegen.');
  if (detail === 'End time must be after start time') return t('Die Endzeit muss nach der Startzeit liegen.');
  if (/^time_(from|to) must be a time/.test(detail)) return t('Bitte eine Uhrzeit wie 14:30 eintragen.');
  if (/^Invalid start date/.test(detail)) return t('Das Startdatum ist ungültig (nicht in der Zukunft).');
  if (/^(API key missing|Invalid API key)/.test(detail)) return t('Bitte einen gültigen Schlüssel eintragen.');
  if (code === 'bad_backup') {
    if (/no tar header/.test(detail)) return t('Das ist kein Backup-Archiv (.tar).');
    if (/No backup\.db/.test(detail)) return t('Im Archiv fehlt backup.db – ist das ein Backup aus dieser App?');
    if (/no accounts/.test(detail)) return t('Das Backup enthält keine Konten.');
    if (/incomplete/.test(detail)) return t('Das Backup-Archiv ist unvollständig (abgeschnitten).');
    return t('Die Datenbank im Backup ist beschädigt.');
  }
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
  if (/date, a year or a season/.test(detail)) return t('Gib ein Datum, ein Jahr oder eine Saison an.');
  if (/at least one activity/.test(detail)) return t('Ein Tag braucht mindestens eine Aktivität.');
  if (/^Unknown (sport|type)/.test(detail)) return t('Unbekannte Sportart oder Art.');
  if (/ must be one of /.test(detail)) return t('Ein Wert passt nicht zur Auswahl.');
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
  if (!day.date) return day.season ? t('Saison {season}, ohne Datum', { season: day.season }) : t('{year}, ohne Datum', { year: day.year ?? '?' });
  if (day.date_precision === 'month') {
    const d = parseYMD(day.date);
    return `${MONTHS[d.getMonth()]} ${d.getFullYear()}${day.day_count > 1 ? ` · ${tn(day.day_count, '{n} Tag', '{n} Tage')}` : ''}`;
  }
  const d = parseYMD(day.date);
  return d.toLocaleDateString(LOCALE, {
    weekday: weekday ? (long ? 'long' : 'short') : undefined, day: 'numeric', month: long ? 'long' : 'short', year: 'numeric',
  });
}

/* Ski seasons: Aug 1 – Jul 31, written "2025/26" – or, in southern mode
   (Mehr → Ansicht, user.south), the calendar year, written "2026". The
   server stores days.season the northern way; in southern mode the browser
   derives the season from the date (seasonOfDay). */
const isSouth = () => typeof App !== 'undefined' && !!App.user?.south;
function seasonOf(dateStr) {
  const m = /^(\d{4})-(\d{2})/.exec(dateStr || '');
  if (!m) return null;
  const y = Number(m[1]);
  if (isSouth()) return String(y);
  return seasonLabel(Number(m[2]) >= 8 ? y : y - 1);
}
const seasonLabel = (y) => (isSouth() ? String(y) : `${y}/${String((y + 1) % 100).padStart(2, '0')}`);
const seasonStart = (label) => Number(label.slice(0, 4));
const currentSeason = () => seasonOf(ymd(new Date()));
const shortSeason = (label) => (/^\d{4}$/.test(label) ? `’${label.slice(2)}` : `${label.slice(2, 4)}/${label.slice(5)}`);
/** The season a day belongs to, as the app shows it (null: none known). */
function seasonOfDay(d) {
  if (!isSouth()) return d.season || null;
  if (d.date) return d.date.slice(0, 4);
  return d.year != null ? String(d.year) : null;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ---------------- sports (sports.js) ---------------- */
const SPORT_BY_KEY = new Map(SPORTS.map((s) => [s.key, s]));
/** Picks the UI language from a { de, en } label. */
const L10N = (o) => (o ? o[LANG] || o.de : '');
const sportDef = (key) => SPORT_BY_KEY.get(key) || SPORT_BY_KEY.get('other');
const typeDef = (sport, type) => { const s = sportDef(sport); return s.types.find((x) => x.key === type) || s.types[0]; };
const sportLabel = (key, short = false) => { const s = sportDef(key); return L10N(short && s.short ? s.short : s.label); };
const typeLabel = (sport, type, short = false) => { const d = typeDef(sport, type); return L10N(short && d.short ? d.short : d.label); };
const sportColor = (key) => `var(${sportDef(key).color})`;
/** A list field's value (sports.js kind 'list': the ski tour's summits) as its items. */
const LIST_SEP = ' · ';
const splitList = (v) => (Array.isArray(v) ? v : String(v ?? '').split(/\s*[·;]\s*/)).map((x) => String(x ?? '').trim()).filter(Boolean)
  .filter((x, i, arr) => arr.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i);
/** Ski and splitboard tours (1.2.9): no place of their own, the first summit is it. */
const placeIsSummit = (a) => !!typeDef(a.sport, a.type)?.placeIsSummit;
const typeColor = (sport, type) => `var(${typeDef(sport, type).color})`;
/** "Skitour", "Wanderung" – or the sport's name when it has only one type. */
const actLabel = (a) => (sportDef(a.sport).types.length > 1 ? typeLabel(a.sport, a.type) : sportLabel(a.sport));
const actColor = (a) => (a.sport === 'other' ? sportColor('other') : typeColor(a.sport, a.type));
const isAssisted = (a) => !!typeDef(a.sport, a.type).assisted;

/**
 * Categories the statistics split by: sports in the "all" view, the sport's
 * types when one sport is picked. [{ key, label, color }]
 */
function catsFor(sport) {
  if (sport === 'all') return SPORTS.map((s) => ({ key: s.key, label: sportLabel(s.key, true), color: sportColor(s.key), icon: s.icon }));
  return sportDef(sport).types.map((x) => ({ key: x.key, label: typeLabel(sport, x.key, true), color: `var(${x.color})`, icon: x.icon }));
}

/** Distinct non-empty texts, first spelling kept, any case. */
function uniqText(values) {
  const seen = new Set();
  return values.map((v) => String(v ?? '').trim()).filter((v) => v && !seen.has(v.toLowerCase()) && seen.add(v.toLowerCase()));
}

/**
 * Place, crew, weather, rating, notes and pin of some activities of a day
 * (they hold them since 1.0.17): places = the distinct places (statistics
 * count a day once per place), location = them joined, crew joined without
 * repeats, the best rating, the strongest pin (manual > track > approx).
 */
function actsContext(acts) {
  const places = uniqText(acts.map((a) => a.location));
  const rank = { manual: 0, track: 1, approx: 2 };
  const pin = acts.filter((a) => a.lat != null && a.lon != null).sort((x, y) => (rank[x.coord_source] ?? 3) - (rank[y.coord_source] ?? 3))[0];
  return {
    places,
    location: places.join(' · '),
    squad: uniqText(acts.flatMap((a) => String(a.squad || '').split(','))).join(', '),
    weather: uniqText(acts.map((a) => a.weather)).join(', '),
    rating: Math.max(0, ...acts.map((a) => a.rating || 0)) || null,
    notes: uniqText(acts.map((a) => a.notes)).join('\n\n'),
    lat: pin?.lat ?? null,
    lon: pin?.lon ?? null,
    coord_source: pin?.coord_source ?? null,
  };
}

/**
 * A day as one sport's view sees it (null if it has none of that sport):
 * acts = the matching activities, cat = the first one's category (sport in
 * the "all" view, else type), vertical = climbed metres (assisted ascents
 * left out), tracks of those activities (each with .act); place, crew,
 * weather, rating, notes and pin from those activities (actsContext).
 */
function project(d, sport) {
  const acts = sport === 'all' ? d.activities : d.activities.filter((a) => a.sport === sport);
  if (!acts.length) return null;
  const catOf = (a) => (sport === 'all' ? a.sport : a.type);
  return {
    ...d,
    ...actsContext(acts),
    acts,
    catOf,
    cat: catOf(acts[0]),
    cats: [...new Set(acts.map(catOf))],
    tracks: acts.flatMap((a) => a.tracks.map((tr) => ({ ...tr, act: a }))),
    vertical: acts.reduce((s, a) => s + (isAssisted(a) ? 0 : a.vertical_m || 0), 0),
    distance: acts.reduce((s, a) => s + (a.distance_m || 0), 0),
    duration: acts.reduce((s, a) => s + (a.duration_s || 0), 0),
    conditions: acts.map((a) => a.conditions).filter(Boolean).join(' · '),
  };
}

/** Sort key: dated days by date, month-only in the middle of their month, undated at their season's/year's end in sheet order. */
function dayOrder(d) {
  if (d.date_precision === 'day') return `${d.date}~0`;
  if (d.date_precision === 'month') return `${d.date}-15~${String(d.sort_key).padStart(5, '0')}`;
  const end = d.season ? `${seasonStart(d.season) + 1}-07-31` : `${d.year || 0}-12-31`;
  return `${end}~${String(d.sort_key).padStart(5, '0')}`;
}
const byDateDesc = (a, b) => (dayOrder(a) < dayOrder(b) ? 1 : dayOrder(a) > dayOrder(b) ? -1 : b.id - a.id);

/* ---------------- icons (24px stroke icons) ---------------- */
const ICON_PATHS = {
  pack: '<path d="M9 5V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1"/><path d="M6 9a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v11a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2z"/><path d="M9 13h6v4H9z"/>',
  wrench: '<path d="M14.7 6.3a4 4 0 0 0-5.3 5.3L3.5 17.5a2.1 2.1 0 0 0 3 3l5.9-5.9a4 4 0 0 0 5.3-5.3l-2.6 2.6-2.4-.6-.6-2.4z"/>',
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
  check: '<path d="M20 6 9 17l-5-5"/>',
  crosshair: '<circle cx="12" cy="12" r="8"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/>',
  glider: '<path d="M2 9c3-4 7-6 10-6s7 2 10 6"/><path d="M2 9l9 9M22 9l-9 9M12 3v15"/><circle cx="12" cy="20" r="1.6"/>',
  boot: '<path d="M7 3h5l1 6 6 3a2 2 0 0 1 1 1.7V18H4V6a3 3 0 0 1 3-3z"/><path d="M4 18v2h16v-2M9 9h4M9 12h5"/>',
  bike: '<circle cx="5.5" cy="17" r="3.5"/><circle cx="18.5" cy="17" r="3.5"/><path d="M5.5 17 9 9h6l3.5 8M9 9 12 17h-1M15 9l-1-3h-2"/>',
  climb: '<circle cx="14" cy="4" r="2"/><path d="m9 21 2-6 3 2 1 4M11 15l-2-4 4-3 3 2 3-1M13 8l-1-1M19 3v18"/>',
  run: '<circle cx="15" cy="4" r="2"/><path d="m6 21 3-6 3 2v5M9 15l1.5-5 3.5 1 2 3 3 1M10.5 10 7 12"/>',
  surf: '<path d="M2 16c3 0 5-2 6-5.5S11.5 4 16 4c2.5 0 4.5 1 6 3-2.5-.5-5 .5-5 3.5 0 2 1.5 3 3.5 2.5"/><path d="M2 20.5c2-1.3 4-1.3 6 0s4 1.3 6 0 4-1.3 6 0"/>',
  mask: '<path d="M2.5 8.5h15v4.5a3 3 0 0 1-3 3h-2l-2-2h-1l-2 2h-2a3 3 0 0 1-3-3z"/><path d="M20.5 3v11a6 6 0 0 1-6 6h-2"/>',
  wave: '<path d="M2 7c2-2 4-2 6 0s4 2 6 0 4-2 6 0M2 12c2-2 4-2 6 0s4 2 6 0 4-2 6 0M2 17c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/>',
  dumbbell: '<path d="M6 6v12M18 6v12M3 9v6M21 9v6M6 12h12"/>',
  pulse: '<path d="M3 12h4l2.5-6 5 12 2.5-6h4"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
};
function icon(name, cls = '') {
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ''}</svg>`;
}
/** The app icon (branding/icon.svg), inline for the header and the login card. */
const LOGO = `<svg viewBox="0 0 48 48" aria-hidden="true">
  <defs>
    <linearGradient id="lg-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#23a98f"/><stop offset="1" stop-color="#0e5360"/></linearGradient>
    <clipPath id="lg-clip"><rect x="2" y="2" width="44" height="44" rx="13"/></clipPath>
  </defs>
  <rect x="2" y="2" width="44" height="44" rx="13" fill="url(#lg-sky)"/>
  <g clip-path="url(#lg-clip)">
    <circle cx="34.5" cy="14.5" r="5.5" fill="#ffc857"/>
    <path d="M22 48 36 28l14 20z" fill="#86d6c3" opacity=".5"/>
    <path d="M-2 48 19 17l8 11 4-5 13 25z" fill="#fff"/>
    <path d="M19 17l8 11 4-5 13 25H26z" fill="#d3eee7"/>
    <path d="M10 46 22 41 15 36 21 31 18.5 26" fill="none" stroke="#1b8f7b" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" stroke-dasharray="0.01 3.1"/>
    <path d="M7.6 12.8 13 19M18.4 12.8 13 19" stroke="#fff" stroke-width=".9" opacity=".85"/>
    <path d="M7 12.8Q13 7 19 12.8" fill="none" stroke="#f47230" stroke-width="3.2" stroke-linecap="round"/>
    <circle cx="13" cy="19.6" r="1.4" fill="#fff"/>
  </g>
</svg>`;

/* ---------------- classification of free-text cells ---------------- */
const COND_CATS = [
  { key: 'powder', label: t('Powder'), color: 'var(--cat-blue)', test: /pow|powder|pulver|fresh|blower|deep|neuschnee|tiefschnee|\d+\s*cms?\b|nipple/ },
  { key: 'groomers', label: t('Pisten'), color: 'var(--cat-aqua)', test: /groom|grom|piste|slopes?\b|soft|grippy|good/ },
  { key: 'hard', label: t('Hart / eisig'), color: 'var(--cat-violet)', test: /ic[ey]|hard|firm|brick|crust|frozen|ice\b|rock|eisig|harsch|hart\b|vereist/ },
  { key: 'spring', label: t('Sulz / nass'), color: 'var(--cat-yellow)', dark: true, test: /slush|spring|sulz|firn|wet|nass|sticky|heavy|faul/ },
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
/* Piste and lift distance (1.1.9): for lift-served types, a track's distance
   splits into lift_m (climbing legs ≥ 80 m, parsers/track.js liftShare) and
   piste_m (the rest: runs, cat tracks). */
const LIFT_KM_TYPES = new Set(['ski:resort', 'ski:snowboard', 'bike:downhill']);
/**
 * { piste, lift } in metres for an activity, or null: from its tracks' split,
 * else from the details piste_km / lift_km (Skiline import or typed in).
 */
function pisteOf(a) {
  if (!LIFT_KM_TYPES.has(`${a.sport}:${a.type}`)) return null;
  const trs = a.tracks || [];
  if (trs.length && trs.every((tr) => typeof tr.piste_m === 'number')) {
    return { piste: trs.reduce((s, tr) => s + tr.piste_m, 0), lift: trs.reduce((s, tr) => s + (tr.lift_m || 0), 0) };
  }
  const p = Number(a.details?.piste_km);
  if (a.details?.piste_km != null && a.details.piste_km !== '' && Number.isFinite(p)) return { piste: p * 1000, lift: (Number(a.details.lift_km) || 0) * 1000 };
  return null;
}
/** Labels: "km Piste" in list rows, "Distanz Piste" in the day view ("Trails" for the bike park). */
const pisteWord = (a) => (a.sport === 'bike' ? { row: t('km Trails'), stat: t('Distanz Trails') } : { row: t('km Piste'), stat: t('Distanz Piste') });

function priceEuro(text) {
  const m = /(\d+(?:[.,]\d+)?)\s*€|€\s*(\d+(?:[.,]\d+)?)/.exec(String(text || ''));
  return m ? Number((m[1] || m[2]).replace(',', '.')) : null;
}

/* ---------------- periods: calendar years, or ski seasons for skiing ---------------- */
/** 'year' for everything; 'season' (Aug 1 – Jul 31, or the calendar year in southern mode) when one sport with seasons is picked. */
const periodKind = (sport) => (sport !== 'all' && sportDef(sport).seasons ? 'season' : 'year');
const periodOf = (d, kind) => (kind === 'season' ? seasonOfDay(d) : d.year != null ? String(d.year) : null);
const currentPeriod = (kind) => (kind === 'season' ? currentSeason() : String(new Date().getFullYear()));
const periodLabel = (p, kind) => (kind === 'season' ? t('Saison {season}', { season: p }) : p);
const shortPeriod = (p, kind) => (kind === 'season' ? shortSeason(p) : `’${p.slice(2)}`);
const prevPeriod = (p, kind) => (kind === 'season' ? seasonLabel(seasonStart(p) - 1) : String(Number(p) - 1));
/** First day of a period, and the window its progress chart and calendar show. */
function periodWindow(p, kind) {
  if (kind === 'season' && isSouth()) {
    // southern winter: May to November
    const y = seasonStart(p);
    return { start: new Date(y, 0, 1), from: new Date(y, 4, 1), days: 214, calFrom: new Date(y, 4, 1), calTo: new Date(y, 10, 30) };
  }
  if (kind === 'season') {
    const y = seasonStart(p);
    return { start: new Date(y, 7, 1), from: new Date(y, 9, 1), days: 257, calFrom: new Date(y, 9, 1), calTo: new Date(y + 1, 4, 31) };
  }
  const y = Number(p);
  return { start: new Date(y, 0, 1), from: new Date(y, 0, 1), days: 365, calFrom: new Date(y, 0, 1), calTo: new Date(y, 11, 31) };
}

/* ---------------- statistics ---------------- */
/**
 * Statistics of projected days (see project()). cats = catsFor(sport):
 * every count is also split by category (d.cat). Days weigh by day_count.
 */
function computeStats(days, cats) {
  const w = (d) => d.day_count || 1;
  const sum = (arr, f) => arr.reduce((s, d) => s + (f(d) || 0), 0);
  const zero = () => Object.fromEntries(cats.map((c) => [c.key, 0]));
  const byCat = zero();
  const withCat = zero(); // days that have the category at all (a mixed day counts for each)
  for (const d of days) {
    byCat[d.cat] = (byCat[d.cat] || 0) + w(d);
    for (const c of d.cats) withCat[c] = (withCat[c] || 0) + w(d);
  }
  const tracks = days.flatMap((d) => d.tracks.map((tr) => ({ ...tr, day: d })));
  const locations = new Map();
  for (const d of days) {
    // a day counts once for each of its places (places are per activity)
    for (const key of d.places || uniqText([d.location])) {
      const here = d.acts.filter((a) => String(a.location || '').trim().toLowerCase() === key.toLowerCase());
      const e = locations.get(key.toLowerCase()) || { name: key, total: 0, byCat: zero(), vert: 0, days: [] };
      e.total += w(d);
      const cat = here.length && d.catOf ? d.catOf(here[0]) : d.cat;
      e.byCat[cat] = (e.byCat[cat] || 0) + w(d);
      e.vert += here.length ? here.reduce((x, a) => x + (isAssisted(a) ? 0 : a.vertical_m || 0), 0) : d.vertical;
      e.days.push(d);
      locations.set(key.toLowerCase(), e);
    }
  }
  const crew = new Map();
  for (const d of days) {
    for (const n of squadNames(d.squad)) {
      const k = n.toLowerCase();
      const e = crew.get(k) || { name: n, count: 0, byCat: zero() };
      e.count += w(d);
      e.byCat[d.cat] = (e.byCat[d.cat] || 0) + w(d);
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
  const acts = days.flatMap((d) => d.acts.map((a) => ({ ...a, day: d })));
  const ski = acts.filter((a) => a.sport === 'ski');
  const flying = acts.filter((a) => a.sport === 'paragliding');
  const detail = (a, k) => (a.details && a.details[k] != null ? Number(a.details[k]) : null);

  // records
  const best = (arr, f) => arr.reduce((b, x) => (f(x) != null && f(x) > 0 && (b == null || f(x) > f(b)) ? x : b), null);
  const recVert = best(days.filter((d) => d.vertical), (d) => d.vertical);
  const recDist = best(tracks, (tr) => tr.distance_m);
  const recSpeed = best(tracks.filter((tr) => tr.act.sport !== 'paragliding'), (tr) => tr.max_speed);
  const recHigh = best(tracks, (tr) => tr.max_ele);
  const recRuns = best(tracks.filter((tr) => tr.act.sport === 'ski' && tr.act.type === 'resort'), (tr) => tr.runs);
  const recClimb = best(tracks.filter((tr) => !isAssisted(tr.act)), (tr) => tr.ascent_m);
  const recAirtime = best(flying, (a) => detail(a, 'airtime_min'));
  const recXc = best(flying, (a) => detail(a, 'xc_km'));
  const recLong = best(days.filter((d) => d.duration), (d) => d.duration);

  // longest streak of consecutive dated days
  const dates = [...new Set(days.filter((d) => d.date_precision === 'day').map((d) => d.date))].sort();
  let streak = 0; let cur = 0; let prev = null; let streakEnd = null;
  for (const ds of dates) {
    const dt = parseYMD(ds);
    cur = prev && Math.round((dt - prev) / 86400000) === 1 ? cur + 1 : 1;
    if (cur > streak) { streak = cur; streakEnd = ds; }
    prev = dt;
  }

  const weekdays = Array(7).fill(0);
  for (const d of days) if (d.date_precision === 'day') weekdays[parseYMD(d.date).getDay()] += w(d);

  return {
    total: sum(days, w),
    entries: days.length,
    byCat,
    withCat,
    activities: acts.length,
    vert: sum(days, (d) => d.vertical),
    vertDays: days.filter((d) => d.vertical).length,
    distance: sum(days, (d) => d.distance),
    duration: sum(days, (d) => d.duration),
    powder: sum(days.filter((d) => d.acts.some((a) => a.sport === 'ski') && isPowder(d)), w),
    bluebird: sum(days.filter(isBluebird), w),
    night: sum(days.filter((d) => /night|nacht/i.test(d.weather || '') || /night/i.test(d.conditions || '')), w),
    solo: sum(days.filter((d) => !squadNames(d.squad).length), w),
    spent: sum(ski, (a) => priceEuro(a.details?.ticket_price)),
    pass: ski.filter((a) => /^ftt$/i.test(a.details?.pass || '')).reduce((s, a) => s + w(a.day), 0),
    airtime: sum(flying, (a) => detail(a, 'airtime_min')),
    flights: sum(flying, (a) => detail(a, 'flights') || 1),
    xc: sum(flying, (a) => detail(a, 'xc_km')),
    places: [...locations.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name)),
    crew: [...crew.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
    cond, weather, weekdays,
    trackCount: tracks.length,
    trackKm: sum(tracks, (tr) => tr.distance_m) / 1000,
    streak, streakEnd,
    records: { recVert, recDist, recSpeed, recHigh, recRuns, recClimb, recAirtime, recXc, recLong },
  };
}

/**
 * Days per month and category: a season Oct..Jun (southern: Jan..Dec, empty edges trimmed to Jun..Oct), a calendar year Jan..Dec
 * (month-only entries count in their month). Empty months at the edges of a
 * season are trimmed (Nov..Apr stay).
 */
function monthBuckets(days, kind, cats) {
  const south = kind === 'season' && isSouth();
  const order = kind !== 'season' ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] : south ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] : [10, 11, 12, 1, 2, 3, 4, 5, 6];
  const [keepFirst, keepLast] = south ? [6, 10] : [11, 4]; // never trimmed
  const rows = order.map((m) => ({ month: m, label: MONTHS_SHORT[m - 1], byCat: Object.fromEntries(cats.map((c) => [c.key, 0])), total: 0 }));
  for (const d of days) {
    if (!d.date) continue;
    const r = rows.find((x) => x.month === Number(d.date.slice(5, 7)));
    if (r) { r.byCat[d.cat] = (r.byCat[d.cat] || 0) + (d.day_count || 1); r.total += d.day_count || 1; }
  }
  if (kind === 'season') {
    while (rows.length > 6 && rows[0].total === 0 && rows[0].month !== keepFirst) rows.shift();
    while (rows.length > 6 && rows[rows.length - 1].total === 0 && rows[rows.length - 1].month !== keepLast) rows.pop();
  }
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
