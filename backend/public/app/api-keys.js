/* API keys (1.2.x): read access to this account's data for other tools, via
   /api/v1 (server: api-keys.js, routes/api-keys.js, routes/api-v1.js; guide:
   docs/wiki/API.md).
   - Mehr → "Daten & Info": apiKeysCardHtml() + wireApiKeysCard(main) – a
     fold-out card (starts folded) with the keys, "Neuer Schlüssel" and a
     curl example. Not for kid accounts (they can't create keys).
   - Admin: openApiKeysAdmin(userId, name) – the same panel for any account,
     in a dialog.
   - After creating: showApiToken(token) – the token once, with a copy button.
   Loaded before app.js; uses Api, t, tn, esc, icon, toast, confirmDialog, LOCALE. */
'use strict';

const AK_KEY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="15" r="4"/><path d="M10.8 12.2 20 3m-4 4 3 3m-5-1 2 2"/></svg>';

/** The scopes in the app's words (the server sends the list; unknown ones show their key). */
function akScopeText(key) {
  return {
    'activities:read': [t('Aktivitäten'), t('Tage und Aktivitäten mit Details, Ausrüstung und Crew')],
    'tracks:read': [t('GPS-Tracks'), t('Punkte und Originaldateien – zeigen genau, wo du warst')],
    'gear:read': [t('Ausrüstung'), t('Deine Ausrüstung mit Nutzung')],
    'passes:read': [t('Saisonkarten'), t('Saisonkarten mit Preisen und Gültigkeit')],
    'training:read': [t('Training'), t('Trainingsanalyse, Herzfrequenz-Profil und Ziele')],
    'family:read': [t('Familie & Crew'), t('Crew, Familien-Verknüpfungen, Familien-Dashboard und Meilensteine')],
    'profile:read': [t('Profil'), t('Benutzername und Einstellungen – nie Passwort oder Anmeldungen')],
    'export:read': [t('Komplett-Export'), t('Alles als JSON wie der Export hier, mit GPS-Punkten')],
  }[key] || [key, ''];
}

/** "API-Schlüssel" is singular in EN (the Immich card's key); the card and the admin button mean the list. */
const akTitle = () => (LANG === 'de' ? 'API-Schlüssel' : 'API keys');

const akDate = (iso, time = false) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(LOCALE, time ? { dateStyle: 'medium', timeStyle: 'short' } : { dateStyle: 'medium' });
};

/** Copies text: the Clipboard API needs https – on plain http (LAN, tailnet) the selected field is copied instead. */
async function akCopy(text, field) {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* fall through */ }
  if (!field) return false;
  field.focus();
  field.select();
  field.setSelectionRange(0, text.length);
  try { return document.execCommand('copy'); } catch { return false; }
}

/** The token, once: copy button and the warning that it won't come back. */
function showApiToken(token, name) {
  return new Promise((resolve) => {
    const ov = document.createElement('div');
    ov.className = 'overlay center';
    ov.innerHTML = `<div class="dialog ak-token-dialog" role="dialog" aria-modal="true" aria-labelledby="ak-token-title">
      <h2 id="ak-token-title">${t('Dein neuer API-Schlüssel')}</h2>
      <p class="muted small" style="margin:0 0 10px">${esc(name)}</p>
      <div class="ak-token-row"><textarea class="ak-token" readonly rows="2" aria-label="${esc(t('API-Schlüssel'))}" spellcheck="false">${esc(token)}</textarea><button class="btn primary" type="button" data-ak-copy>${t('Kopieren')}</button></div>
      <p class="ak-warn">${icon('alert')}<span>${t('Kopier ihn jetzt – er wird nie wieder angezeigt. Wer ihn hat, kann die freigegebenen Daten lesen.')}</span></p>
      <div class="actions"><button class="btn" type="button" data-ak-done>${t('Fertig')}</button></div>
    </div>`;
    document.body.appendChild(ov);
    const field = ov.querySelector('.ak-token');
    const done = () => { ov.remove(); document.removeEventListener('keydown', onKey); resolve(); };
    const onKey = (e) => { if (e.key === 'Escape') done(); };
    document.addEventListener('keydown', onKey);
    ov.querySelector('[data-ak-done]').addEventListener('click', done);
    const copyBtn = ov.querySelector('[data-ak-copy]');
    copyBtn.addEventListener('click', async () => {
      const ok = await akCopy(token, field);
      if (ok) { copyBtn.textContent = t('Kopiert'); toast(t('API-Schlüssel kopiert')); } else { field.select(); toast(t('Bitte markieren und selbst kopieren'), true); }
    });
    field.addEventListener('focus', () => field.select());
    field.select();
  });
}

/** One key as a row: name, prefix, scopes as chips, dates, "Widerrufen". */
function akRowHtml(k) {
  const meta = [
    t('erstellt {date}', { date: akDate(k.created_at) }) + (k.created_by ? ` ${t('von {name}', { name: esc(k.created_by) })}` : ''),
    k.last_used_at ? t('zuletzt benutzt {date}', { date: akDate(k.last_used_at, true) }) : t('noch nie benutzt'),
    k.expired ? `<b class="warn-text">${t('abgelaufen {date}', { date: akDate(k.expires_at) })}</b>`
      : k.expires_at ? t('läuft ab {date}', { date: akDate(k.expires_at) }) : t('läuft nie ab'),
  ];
  return `<div class="ak-row${k.expired ? ' ak-expired' : ''}">
    <div class="ak-main">
      <div class="ak-name"><b>${esc(k.name)}</b> <code class="ak-prefix">${esc(k.prefix)}…</code></div>
      <div class="ak-chips">${k.scopes.map((s) => `<span class="ak-chip${['tracks:read', 'export:read'].includes(s) ? ' ak-sensitive' : ''}" title="${esc(akScopeText(s)[1])}">${esc(akScopeText(s)[0])}</span>`).join('')}${k.include_shared ? '' : `<span class="ak-chip ak-off">${t('ohne Geteilte')}</span>`}</div>
      <div class="muted small ak-meta">${meta.join(' · ')}</div>
    </div>
    <button class="btn sm ghost danger" type="button" data-ak-revoke="${k.id}" data-name="${esc(k.name)}">${t('Widerrufen')}</button>
  </div>`;
}

/** The new-key form: name, scopes (tracks and export marked sensitive), shared copies, expiry. */
function akFormHtml(scopes) {
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  return `<form class="ak-form" autocomplete="off" hidden>
    <label class="field"><span>${t('Name')}</span><input name="name" maxlength="60" required placeholder="${esc(t('z. B. Home Assistant'))}"></label>
    <fieldset class="ak-scopes"><legend>${t('Darf lesen')}</legend>
      ${scopes.map((s) => { const [label, what] = akScopeText(s.key); return `<label class="ak-scope"><input type="checkbox" name="scope" value="${esc(s.key)}" ${s.key === 'activities:read' ? 'checked' : ''}>
        <span><b>${esc(label)}</b>${s.sensitive ? ` <span class="ak-chip ak-sensitive">${t('sensibel')}</span>` : ''}<span class="muted small ak-what">${esc(what)}</span></span></label>`; }).join('')}
    </fieldset>
    <label class="check"><input type="checkbox" name="shared" checked>${t('Geteilte Aktivitäten der Familie mitliefern')}</label>
    <div class="ak-exp">
      <label class="field"><span>${t('Gültig')}</span><select name="exp">
        <option value="">${t('unbegrenzt')}</option><option value="30">${t('30 Tage')}</option><option value="90" selected>${t('90 Tage')}</option>
        <option value="365">${t('1 Jahr')}</option><option value="date">${t('bis Datum …')}</option></select></label>
      <label class="field" data-ak-date hidden><span>${t('Bis einschließlich')}</span><input type="date" name="until" min="${tomorrow}"></label>
    </div>
    <div class="ak-actions"><button class="btn primary" type="submit">${t('Schlüssel erstellen')}</button><button class="btn" type="button" data-ak-cancel>${t('Abbrechen')}</button><span class="error-text" data-ak-error hidden></span></div>
  </form>`;
}

/** Server errors about keys in the chosen language. */
function akMessage(e) {
  if (e?.code === 'no_scope') return t('Wähl mindestens einen Bereich aus.');
  if (e?.code === 'too_many_keys') return t('Höchstens 50 Schlüssel pro Konto – widerruf erst einen alten.');
  if (/^The expiry date must lie in the future/.test(e?.message || '')) return t('Das Ablaufdatum muss in der Zukunft liegen.');
  return e?.message || String(e);
}

/**
 * Fills `box` with the keys of `base` ('/api/api-keys', or an admin's
 * '/api/api-keys/users/<id>'), the new-key form and the curl example.
 * onCount(n) gets the number of keys after each load.
 */
function mountApiKeys(box, { base = '/api/api-keys', onCount = () => {} } = {}) {
  let state = null;
  const draw = () => {
    if (!box.isConnected || !state) return;
    onCount(state.keys.length);
    const origin = location.origin;
    box.innerHTML = `<div class="ak-list">${state.keys.length ? state.keys.map(akRowHtml).join('') : `<p class="muted small" style="margin:0">${t('Noch keine Schlüssel.')}</p>`}</div>
      <div class="ak-new"><button class="btn" type="button" data-ak-new>${icon('plus')}${t('Neuer Schlüssel')}</button></div>
      ${akFormHtml(state.scopes)}
      <details class="ak-help"><summary>${t('So fragt ein Programm die Daten ab')}</summary>
        <pre class="ak-curl"><code>curl -H "Authorization: Bearer odd_…" \\
  "${esc(origin)}/api/v1/activities?limit=10"</code></pre>
        <p class="muted small">${t('Nur lesen, Antworten als JSON. Alle Endpunkte, Seiten und Filter stehen in der Anleitung (docs/wiki/API.md). Gedacht für Programme auf einem Server, nicht für Webseiten im Browser (kein CORS). Bis zu 10 Abfragen pro Sekunde je Schlüssel.')}</p>
      </details>`;
    const form = box.querySelector('.ak-form');
    const newBtn = box.querySelector('[data-ak-new]');
    const err = form.querySelector('[data-ak-error]');
    const dateField = form.querySelector('[data-ak-date]');
    newBtn.addEventListener('click', () => { form.hidden = false; newBtn.parentElement.hidden = true; form.name.focus(); });
    form.querySelector('[data-ak-cancel]').addEventListener('click', () => { form.reset(); form.hidden = true; newBtn.parentElement.hidden = false; dateField.hidden = true; err.hidden = true; });
    form.exp.addEventListener('change', () => { dateField.hidden = form.exp.value !== 'date'; form.until.required = form.exp.value === 'date'; });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      err.hidden = true;
      const scopes = [...form.querySelectorAll('input[name="scope"]:checked')].map((c) => c.value);
      if (!scopes.length) { err.textContent = akMessage({ code: 'no_scope' }); err.hidden = false; return; }
      const body = { name: form.name.value, scopes, include_shared: form.shared.checked };
      if (form.exp.value === 'date') body.expires_at = form.until.value;
      else if (form.exp.value) body.expires_in_days = Number(form.exp.value);
      const btn = form.querySelector('[type="submit"]');
      btn.disabled = true;
      try {
        const r = await Api.post(base, body);
        await showApiToken(r.token, r.key.name);
        await load();
      } catch (ex) { err.textContent = akMessage(ex); err.hidden = false; btn.disabled = false; }
    });
    box.querySelectorAll('[data-ak-revoke]').forEach((b) => b.addEventListener('click', async () => {
      if (!(await confirmDialog(t('Schlüssel widerrufen?'), t('„{name}“ funktioniert danach sofort nicht mehr. Programme, die ihn nutzen, bekommen keine Daten mehr.', { name: b.dataset.name }), t('Widerrufen')))) return;
      try {
        const r = await Api.del(`${base}/${b.dataset.akRevoke}`);
        state = { ...state, keys: r.keys };
        draw();
        toast(t('Schlüssel widerrufen'));
      } catch (ex) { toast(akMessage(ex), true); }
    }));
  };
  const load = async () => {
    try { state = await Api.get(base); draw(); } catch (ex) { if (box.isConnected) box.innerHTML = `<p class="error-text" style="margin:0">${esc(ex.message)}</p>`; }
  };
  load();
  return { reload: load };
}

/* ---------------- Mehr: the card ---------------- */

function apiKeysCardHtml() {
  // a fold-out like Garmin and Immich: always starts folded
  return `<details class="card fold" id="api-card">
    <summary class="card-head"><div><h2>${akTitle()}</h2><div class="card-sub" id="api-sub">${t('Andere Programme deine Daten lesen lassen – mit Schlüsseln, die nur das Nötige dürfen')}</div></div><div class="spacer"></div><span class="fold-chev" aria-hidden="true"></span></summary>
    <div id="api-box"><p class="muted small" style="margin:0">${t('Lädt …')}</p></div>
  </details>`;
}

function wireApiKeysCard(main) {
  const card = main.querySelector('#api-card');
  if (!card) return;
  const sub = card.querySelector('#api-sub');
  let mounted = false;
  // loaded when first opened (nothing to fetch for a folded card)
  card.addEventListener('toggle', () => {
    if (!card.open || mounted) return;
    mounted = true;
    mountApiKeys(card.querySelector('#api-box'), {
      onCount: (n) => { if (sub.isConnected) sub.textContent = n ? tn(n, '{n} aktiver Schlüssel', '{n} aktive Schlüssel') : t('Andere Programme deine Daten lesen lassen – mit Schlüsseln, die nur das Nötige dürfen'); },
    });
  });
}

/* ---------------- Admin: keys of any account ---------------- */

function openApiKeysAdmin(userId, name) {
  const ov = document.createElement('div');
  ov.className = 'overlay center';
  ov.innerHTML = `<div class="dialog ak-dialog" role="dialog" aria-modal="true" aria-labelledby="ak-admin-title">
    <div class="ak-dialog-head"><h2 id="ak-admin-title">${AK_KEY}${t('API-Schlüssel von {name}', { name: esc(name) })}</h2><button class="btn sm ghost" type="button" data-ak-close aria-label="${esc(t('Schließen'))}">${icon('x')}</button></div>
    <p class="muted small" style="margin:0 0 12px">${t('Schlüssel, die du hier erstellst, lesen die Daten dieses Kontos – auch für Kinder-Konten, die selbst keine anlegen können.')}</p>
    <div data-ak-box><p class="muted small" style="margin:0">${t('Lädt …')}</p></div>
  </div>`;
  document.body.appendChild(ov);
  const close = () => { ov.remove(); document.removeEventListener('keydown', onKey); };
  // Escape closes this dialog only when no token/confirm dialog sits on top
  const onKey = (e) => { if (e.key === 'Escape' && document.querySelectorAll('.overlay').length === 1) close(); };
  document.addEventListener('keydown', onKey);
  ov.querySelector('[data-ak-close]').addEventListener('click', close);
  ov.addEventListener('mousedown', (e) => { if (e.target === ov) close(); });
  mountApiKeys(ov.querySelector('[data-ak-box]'), { base: `/api/api-keys/users/${userId}` });
}
