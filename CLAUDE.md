# CLAUDE.md

Guidance for Claude Code in this repository.

## What this is

Ski Season Stats: a self-hosted ski diary. Node + Express + SQLite
(better-sqlite3) in one Docker image; the frontend is static files with no
build step. Deployment model: Tailscale/LAN only, no HTTPS or rate
limiting of its own, manual redeploys in Portainer. Repo `github.com/wolfsimonsw/ski-season-statistics` (MIT),
image on ghcr.io, CI on GitHub Actions.

```
backend/src/index.js          Express app, static serving, error handler
backend/src/db.js             schema (users, sessions, days, tracks, crew_members, settings)
backend/src/auth.js           bearer-token sessions
backend/src/days-store.js     day validation/normalisation, coordinates, shared queries
backend/src/places.js         hand-entered approximate coordinates of known places
backend/src/xlsx-template.js  writes the empty import template (zip + XML by hand)
backend/src/backup.js         built-in backups (tar of SQLite snapshot + tracks/);
                              routes/backups.js (admin, download tickets)
backend/src/routes/crew.js    the user's saved crew (family/friends)
backend/src/season.js         season = Aug 1 – Jul 31, written "2025/26"
backend/src/parsers/xlsx.js   minimal .xlsx reader (zip + XML by hand, no dependency)
backend/src/parsers/excel-import.js  the "Ski Season Stats" workbook -> days
backend/src/parsers/fit.js    FIT reader (records + session), hand-written
backend/src/parsers/gpx.js    GPX reader (regex, no XML library)
backend/src/parsers/track.js  totals, climbs/runs, tour-vs-resort guess, downsampling
backend/src/routes/           auth, users (admin), days, import (xlsx + export), tracks
backend/public/app/           index.html, app.css, i18n.js, lib.js, charts.js, maps.js, app.js
backend/public/app/ftt-resorts.js  FTT winter resorts: one list for the form (browser)
                              and the template dropdown (require on the server)
backend/public/vendor/leaflet Leaflet 1.9.4, vendored unmodified (BSD-2, LICENSE.txt)
backend/test/                 node:test; builds synthetic FIT/GPX files
```

## Commands

- `cd backend && npm install && npm start` (port 3000, data in `backend/data`)
- `npm test` (`node --test test/*.test.js` – Node 22 no longer accepts a
  bare folder there). The real-workbook test runs only if a
  `Ski-Season-Stats.xlsx` lies next to the repo folder (it is never
  committed: personal data).
- Docker: `docker compose up -d --build`; Portainer: `deploy/compose.yml`;
  CI `.github/workflows/image.yml` runs the tests, then builds
  `ghcr.io/wolfsimonsw/ski-season-statistics` for amd64 + arm64
  (`:latest`, `:sha-…`, `:X.Y.Z` on `vX.Y.Z` tags) with the workflow's
  own `GITHUB_TOKEN` – no secrets.
  Setup, release, rollback and backup steps: `docs/DEPLOYMENT.md` – keep it
  current when the workflow, compose file or data layout changes.
- **One version number:** `"version"` in `backend/package.json` (+ the two
  entries at the top of `package-lock.json`). Bump the patch with every
  commit that changes the image or the app; docs-only commits keep it.
  Shown in the footer via `GET /health`.

## Data model

- `days`: one row per log entry, owned by a user. `date` is `YYYY-MM-DD`
  (`date_precision` 'day'), `YYYY-MM` ('month' – older logs only have
  months) or NULL ('none'); `season` is always set. `day_count` > 1 for
  multi-day entries ("Ischgl (Feb) 2 Days"); every statistic weights by it.
  `source` is manual | xlsx | track. Coordinates: `coord_source` is
  'track' (from an attached track: summit for tours, start for resort days),
  'manual' (user pin; wins over everything) or 'approx' (from `places.js`
  by name). `normalizeDay` is the only place that turns input into a row.
- `tracks`: parsed track (summary JSON, downsampled points
  `[lat, lon, ele, sec, hr, metres]` ≤ 3000, preview ≤ ~160 points, bbox);
  `day_id` NULL until the user picks a day (leftovers deleted after 24 h).
  The original file is `DATA_DIR/tracks/<id>.<format>`; deleting a day,
  track or user must delete these files too (`deleteTrackFiles`).

## Excel import rules

Columns are found by header text (the layout changed between seasons).
Wrong-year dates are moved into the sheet's season and noted on the day and
in the report – never silently. "X" in the FTT column = Freizeitticket Tirol
season pass (`pass = 'FTT'`). Avalanche "0.666…" is Numbers' conversion of
"2/3" and is turned back. Re-import replaces earlier `source='xlsx'` rows
except edited ones (`updated_at != created_at`) or ones with a track.
The import preview compares counts against the sheet's own totals; keep
that check passing (`test/parsers.test.js`).

The template (`GET /api/import/template?season=YYYY`, login needed because
it lists the user's crew) must read back through the same importer: header
names (English in both languages), the `YYYY-YYYY` sheet name, and the
hidden `Listen`/`Lists` sheet (no year, so the import skips it). `?lang=en`
switches hint, prompts and date format. Avy = avalanche danger level, 1–5 only.
Desktop Excel has no date picker; the When cells only carry a date
validation (Numbers on iOS / Google Sheets show a picker for it).

FTT resorts: `ftt-resorts.js` stores `[saved name, official name]`; the
saved name follows the short names already in the log ("Stubai",
"Schlick") so statistics don't split a resort. Source:
freizeitticket.at/winter/ski-snowboard/ (32 areas, Dec 2026) – check it
once a season.

## Frontend

- Two languages: German (source, informal "du") and English. `i18n.js`
  (loaded first): `t('German text {x}', {x})` / `tn(n, one, many)`; the
  German text is the key, English lives in the `EN` dictionary – every new
  UI string needs an `EN` entry (set `localStorage.ssv_i18n_debug` to get
  warnings for missing ones). Language = `localStorage.ssv_lang`, else the
  browser (de* → German, otherwise English); switch under More and on the
  login card. Numbers/dates use `LOCALE` (de-DE / en-GB), never a fixed
  locale. API errors are English, mapped in `apiMessage()` (lib.js).
- Dark by default, light under `prefers-color-scheme: light`, CSS variables
  only. Resort = blue (`--resort`), tour = orange (`--tour`) everywhere.
- Charts are hand-rolled SVG (charts.js) following data-viz rules: bars
  ≤ 24px with 4px rounded ends, 2px gaps between stacked segments, hairline
  grid, legend for ≥ 2 series, tooltip on every mark (`data-tip`, one
  global handler in lib.js), "Tabelle" toggle on each chart. The category
  colours (`--cat-*`) were checked with the dataviz palette validator in
  both modes – re-run it if they change.
- Leaflet: a map needs a view before polylines are added (else
  `_clipPoints` crashes). Tiles load directly from the providers.
- The header's `backdrop-filter` is switched off under 860px: it would make
  the header the containing block of the fixed bottom nav.
