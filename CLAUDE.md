# CLAUDE.md

Guidance for Claude Code in this repository.

## What this is

Outdoor Days Diary: a self-hosted logbook of outdoor days (skiing,
paragliding, hiking, biking, climbing …). Node + Express + SQLite
(better-sqlite3) in one Docker image; the frontend is static files with no
build step. Deployment model: Tailscale/LAN only, no HTTPS or rate
limiting of its own, manual redeploys in Portainer. Repo `github.com/wolfsimonsw/outdoor-days-diary` (MIT),
image on ghcr.io, CI on GitHub Actions.

```
backend/src/index.js          Express app, static serving, error handler
backend/src/db.js             schema (users, sessions, days, activities, tracks, crew_members,
                              settings); converts an older ski-only database on start
backend/src/auth.js           bearer-token sessions
backend/src/days-store.js     day + activity validation/normalisation, coordinates, totals
                              from tracks, shared queries
backend/src/places.js         hand-entered approximate coordinates of known places
backend/src/xlsx-template.js  writes the empty import template (zip + XML by hand)
backend/src/restore.js        restoring a backup tar on a fresh start (POST /api/auth/restore,
                              only while no account exists): checks it, copies it into the
                              live app.db with SQLite's backup API, then db.migrate()
backend/src/backup.js         built-in backups (tar of SQLite snapshot + tracks/, not tmp/);
                              routes/backups.js (admin, download tickets); "Backup
                              herunterladen" = streamArchive(), POST /api/backups/now/
                              download-ticket → GET /now/download, works without BACKUP_DIR
backend/src/routes/crew.js    the user's saved crew (family/friends); pairing endpoints (family.js)
backend/src/family.js         family (1.1.18): crew member ↔ account pairing, read-only copies of
                              tagged activities, "also there" links, family dashboard data
backend/src/immich.js         Immich (1.2.0, per user: immich_settings url/web_url/key/enabled/radius_km; key
                              never sent back, only its last 4): matching photos/videos to activities
                              (pure functions); routes/immich.js (settings, /day/:id matches, media
                              proxy with tickets); public/app/immich.js (Mehr card, strips, lightbox)
backend/src/api-keys.js       API keys (1.2.3): scopes, create/list/revoke (sha256 only), key auth +
                              rate limit for /api/v1; routes/api-keys.js (management, session),
                              routes/api-v1.js (the read API); public/app/api-keys.js (Mehr card,
                              admin dialog, token shown once)
backend/src/dive-import.js    dive logs (1.2.5): UDDF / Subsurface XML / FIT (+ ZIP) → diving activities,
                              the same dive twice (±5 min / dive no.) only fills empty fields,
                              dive_profiles; parsers/dive-log.js (hand-written, streamed XML);
                              routes/dives.js (POST /api/dives/import, GET /api/dives/profiles);
                              public/app/divelog.js (Import card, day-view depth profile)
backend/src/milestones.js     milestones (1.1.21): records per person, paired accounts' records
                              read-only; routes/milestones.js (GET/POST/PUT/DELETE /api/milestones)
backend/src/gear.js           gear tracker: items, activity links, usage (counted, never stored),
                              default gear; routes/gear.js (GET/POST/PUT/DELETE /api/gear)
backend/src/routes/passes.js  season passes (FTT …): price per season, family pass/members
                              (GET/PUT/DELETE /api/passes); days are counted in the browser
backend/src/season.js         season = Aug 1 – Jul 31, written "2025/26" (stored like that
                              always; southern mode is derived in the browser)
backend/src/parsers/xlsx.js   minimal .xlsx reader (zip + XML by hand, no dependency)
backend/src/parsers/excel-import.js  the Excel ski log workbook -> days (one ski activity each)
backend/src/parsers/strava.js the Strava account export: activities.csv (English or German
                              headers) + activities/* files; Strava type -> sport/type
backend/src/parsers/fit.js    FIT reader (records, session, file_id, activity), hand-written;
                              full sport and sub_sport tables of FIT profile 21.223.0
backend/src/parsers/export-scan.js  finds activity files in Garmin/Suunto exports, ZIPs in
                              ZIPs, folders; Garmin's summarizedActivities JSON; FIT+GPX twins
backend/src/activity-import.js  one activity file -> activity of its day, with the duplicate
                              checks; shared by routes/files.js (bulk) and garmin.js (sync)
backend/src/garmin.js         Garmin Personal API client + sync (scheduler in index.js);
                              routes/garmin.js
backend/src/repair.js         start-up repairs of older imports (0°/0° tracks, GPX twins);
                              each finds nothing once done
backend/src/resort-match.js   ski area of a Skiline day from its lift names (src/data/lifts.json,
                              OSM, tools/build-lifts.js)
backend/src/place-guess.js    place names and summits from tracks for empty fields (after every
                              import; proposals for older days: /api/days/place-proposals)
backend/src/parsers/gpx.js    GPX reader (regex, no XML library); tcx.js, igc.js likewise
backend/src/parsers/track.js  format detection (+ .gz), totals, climbs/runs, sport guess,
                              downsampling
backend/src/sport-map.js      ordered rules: FIT sport/sub_sport names, Strava types (API
                              and export spelling, EN/DE), free text -> sport/type;
                              test/sport-map.test.js checks every FIT and Strava sport
backend/src/training.js       training model (pure functions): load per activity (HR TRIMP or
                              duration × intensity²), fitness/fatigue/form (42/7-day EWMA),
                              status, ACWR, focus, zones, VO2max (ACSM + HR reserve), race
                              times (Daniels), goals; routes/training.js (GET /, profile, goals)
backend/src/routes/           auth, users (admin), days, import (xlsx + export), strava, files
                              (Garmin/Suunto bulk), garmin (sync), tracks, training
backend/public/app/sports.js  THE list of sports, their types, colours and detail fields;
                              used by the browser and (require) the server's validation
backend/public/app/           index.html, app.css, i18n.js, lib.js, charts.js, maps.js,
                              training.js (the #/training page, loaded before app.js), app.js
backend/public/app/sw.js      service worker + manifest.webmanifest: installable app;
                              network first for app files and the read-only API GETs (offline
                              copy, cleared on logout); icons in public/brand (PNG rendered
                              from branding/*.svg)
backend/public/app/gear-kinds.js  kinds of gear (label, icon, sports, usual unit): one list
                              for the browser and the server's validation
backend/public/app/gear.js    the #/gear page (list, item, add/edit), the form's gear picker,
                              helpers for day view, bulk edit and CSV; loaded before app.js
backend/public/app/passes.js  season pass card of the ski view (passStats, passCardHtml,
                              passOneHtml) and its drawer (openPassForm); loaded before app.js
backend/public/app/family.js  the family dashboard (#/family, a page of Mehr) and the Skisaison
                              tab's family card; `mountFamilySetup` (1.2.10): requests to answer,
                              crew members with their pairing, optional add form (name + user
                              name → POST /api/crew, then PUT /api/crew/:id/link) – on the
                              dashboard ("Familie einrichten/verwalten", a fold card open while
                              nobody is set up or a request waits) and in Mehr's family card;
                              loaded before app.js
backend/public/app/milestones-data.js  milestone catalogue (44, groups, sports, auto rules):
                              one list for the browser and the server's validation
backend/public/app/milestones.js  the #/milestones page, auto-detection, day view lines,
                              milestoneSummary for the dashboard; loaded before app.js
backend/public/app/costs.js   the Kosten page (#/costs, a page of Mehr): passes, day tickets,
                              gear prices per year/season; loaded before app.js
backend/public/app/ftt-resorts.js  FTT winter resorts: one list for the form (browser)
                              and the template dropdown (require on the server)
backend/public/vendor/leaflet Leaflet 1.9.4, vendored unmodified (BSD-2, LICENSE.txt)
backend/test/                 node:test; builds synthetic FIT/GPX files
```

## Commands

- `cd backend && npm install && npm start` (port 3000, data in `backend/data`)
- `npm test` (`node --test test/*.test.js` – Node 22+ no longer accepts a
  bare folder there). The real-workbook test runs only if a
  `ski-log.xlsx` lies next to the repo folder (it is never
  committed: personal data).
- Docker: `docker-compose.yml` pulls `:latest` from ghcr.io (`pull_policy: always`,
  bind mounts `./data` + `./backups` next to the file – the no-Portainer
  deploy); `docker-compose.build.yml` builds from source; Portainer: `deploy/compose.yml`
  (named volumes). Repo and image are public: pulling needs no login.
  CI `.github/workflows/image.yml` runs the tests, then builds
  `ghcr.io/wolfsimonsw/outdoor-days-diary` for amd64 + arm64
  (`:latest`, `:sha-…`; a push to main with a new version also gets
  `:X.Y.Z` + `:X.Y`, and the workflow creates the git tag `vX.Y.Z` itself –
  never tag by hand) with the workflow's own `GITHUB_TOKEN` – no secrets.
  Setup and backup steps: `docs/DEPLOYMENT.md`; releases, image tags and
  rollback: `deploy/README.md` (the README itself never describes the
  release process – the user's rule) – keep both current when the
  workflow, compose file or data layout changes. The user
  guide is `docs/wiki/` (the user's "wiki": one page per area, English UI
  labels with the German ones in brackets, relative links) – update the
  page(s) a feature change touches, like the README's feature list.
  Screenshots live in `docs/wiki/images/` (webp, English UI, light mode,
  1280 px desktop / 390 px phone at 2×) and show only made-up demo data –
  never the user's own diary. `tools/demo-data.js seed <url>` fills an empty
  instance through the API (anna/lena/leo, ~3 years relative to today, GPX
  tracks with heart rate on real OSM peaks, gear, passes, milestones, a
  duplicate, a Skiline file, a stand-in Immich via `demo-data.js immich`);
  `tools/wiki-screenshots.js` starts its own server + seed and re-shoots all
  32 pictures (list `SHOTS`; `--only a,b`; needs playwright-core and `CHROME`).
  A new screenshot = a line in `SHOTS` (and data in the seed if needed).
- **One version number:** `"version"` in `backend/package.json` (+ the two
  entries at the top of `package-lock.json`). Bump the patch with every
  commit that changes the image or the app; docs-only commits keep it.
  Shown in the footer via `GET /health`.

## Data model

- `days`: one row per day (or log entry), owned by a user: date, day_count,
  source. Its place, weather, crew, rating, notes and position are only a
  summary of its activities (`syncDay` in days-store.js: places and crews
  joined without repeats, the best rating, the strongest pin) – kept up to
  date by every write, never edited directly. `date` is `YYYY-MM-DD` (`date_precision`
  'day'), `YYYY-MM` ('month' – older logs only have months) or NULL
  ('none'); then `year` and/or `season` say where it belongs. `year` is
  the calendar year, `season` the ski season (Aug 1 – Jul 31, "2025/26");
  both are derived from a date. `day_count` > 1 for multi-day entries
  ("Ischgl (Feb) 2 Days"); every statistic weights by it. `source` is
  manual | xlsx | track | strava | garmin | suunto | skiline | shared | divelog. Coordinates: `coord_source` is 'track'
  (from an attached track: summit for types flagged `summit`, else start),
  'manual' (user pin; wins over everything) or 'approx' (from `places.js`
  by name) – per activity, like the place.
- `activities`: 1..n per day (`position` orders them; the first is the
  day's "primary" one for stacked charts). `sport` + `type` must exist in
  `sports.js`; `details` is JSON holding only the fields that sport/type
  defines (validated by kind: text/int/num/select). `conditions`,
  `vertical_m`, `distance_m`, `duration_s` are common to all, and (since
  1.0.17, the user's choice "fully per activity") `location`, `squad`,
  `weather`, `rating`, `notes`, `lat`/`lon`/`coord_source`: where, with
  whom and how it was belong to the activity. The 1.0.17 migration copied
  them from each day to all its activities (notes to the first only). Day-level
  values in a request (older clients, imports that know only the day) go to
  the activities without their own (`inheritDayFields`). Counting (the
  user's rule, 1.0.18): the Skisaison tab counts days (Skitage, days per
  place, crew days – a day counts once per distinct place or crew member,
  `actsContext` in lib.js, used by `project()`); everything else (the
  general overview, Tage list, map) counts activities: `viewOverview` feeds
  `actRows` (one day-like row per activity) instead of days to
  `computeStats` and the charts. Empty
  totals are filled from the activity's tracks, except vertical for
  assisted types and any flight (`ASSISTED_ASCENT`, derived from the
  `assisted` flags in sports.js). `trackTotals(a, summaries)` (days-store.js)
  computes them; `linkTrack` passes the totals of the tracks already there
  (`currentTrackTotals`) so a value still equal to them is recomputed with
  the new track (1.2.6: a second track adds up; typed-in values stay). Types
  flagged `legs` (1.2.6: paragliding hikefly, skifly – skifly has copies of
  the ski tour's summit/aspect_up/avy/avy_problems/alarm fields, appended at
  the end of sports.js): with flight tracks (`isFlightTrack`: IGC, or the
  device said paragliding other than a legs type) AND ground tracks, vertical
  = the ground tracks' ascent, airtime/flights = the flight tracks; one
  combined recording keeps the rule above. The day view's "Track hinzufügen"
  takes several files; the import card offers a legs activity for every track
  of its day. A type that moves to another sport needs a
  line in `MOVED_TYPES` (db.js), which rewrites stored rows on start
  (activities, training goals, gear defaults), and in `MOVED_KEYS` (app.js:
  import choices remembered in localStorage). 1.2.1: water:surf →
  surfing:surf, water:dive → diving:scuba (surfing and diving became sports:
  surf, bodyboard, foil, river, wavepool / scuba, freedive, snorkel).
  Dive computers: FIT record field 92 = depth (mm) → track `summary.max_depth_m`;
  `fillActivityFromTracks` fills a dive's empty `max_depth_m` and
  `water_temp_c` (its coldest reading); dive logs and FIT dives without GPS: see
  "Dive logs" below.
  `external_id`
  ('strava:<id>', 'garmin:<id>', 'fit:…', 'file:…') is unique per user: it
  keeps a re-import from duplicating anything. `normalizeDay` / `normalizeActivity` are the only
  places that turn input into rows; PUT /api/days/:id syncs the whole
  activities list (with id = update, without = insert, missing = delete).
  The app enters and edits one activity at a time (1.0.18):
  `POST /api/days/activities` / `PUT /api/days/activities/:id`
  (`saveActivity`): with an exact date it joins the user's day of that date
  (the same lookup as the importers and the Garmin sync, so hand-entered and
  synced activities share a day), else a new day; undated / month-only
  entries never join others; a new date moves the activity (tracks along),
  a day left empty goes.
- `gear` (1.1, per user: name, kind from gear-kinds.js, brand, bought,
  retired, `start_*` = use before the log, `life_*` / `service_*` = value +
  unit km|hm|days|h|activities, `serviced_at`, `defaults` = JSON list of
  "sport" / "sport:type", `price` = purchase price €, 1.1.7, optional)
  and `activity_gear` (activity_id, gear_id; both
  ON DELETE CASCADE: deleting an activity or an item drops the links only).
  Usage is counted on every GET /api/gear (`listGear`: activities, days
  weighted by day_count, km, hm, h, first/last; `since_service` counts only
  exact dates from `serviced_at` on). Activities carry `gear: [ids]` in
  every day answer. `insertActivity(userId, dayId, row, gear)`: a list
  links exactly that gear; left out, the default gear is linked
  (`applyDefaultGear`: listed for the sport or type, not retired by the
  date, not bought after it) – that is how imports and the Garmin sync get
  it. `saveActivity` takes `activity.gear` (always sent by the form; an
  edit without it keeps the links); bulk edit `addGear` / `removeGear`;
  `mergeActivities` keeps both sides' gear. Strava: the "Activity Gear"
  column (name) → `gearByName` (any case; a new name becomes an item, kind
  guessed from the sport), linked to new activities, earlier imports and a
  watch twin (links are only added). Bad input throws the one
  `InputError` (= `GearInputError`, shared by days-store.js and gear.js).
- `season_passes` (1.1.4, per user: season as the app shows it –
  '2025/26', or '2026' in southern mode –, name = the pass as written in
  the activities' `details.pass`, default 'FTT', price, family 0/1,
  members JSON [{ name, price }], day_price for comparison, 1.1.6:
  `valid_from`/`valid_to` – both or none, none = the whole season; UNIQUE
  user + season + name, PUT without id upserts on that). Only prices and
  dates are stored: `passStats` (passes.js) counts a day (`dayKey`: the
  date, month-only = the 15th) inside `passRange(p)` when one of its
  activities uses the pass (`usesPass`: same name, any case; FTT also
  "Freizeitticket …"; skiing, and hiking, paragliding and bike:downhill
  have the `pass` field – summer days count, the card splits them off),
  for a member when that activity also has the member in its crew
  (`squadNames`); family = price ÷ (1 + members), else each person's own
  price; € per day, family total, saved vs day tickets / break-even day.
  `PASS_PRESETS` (FTT 1 Oct – 30 Sep, Snow Card Tirol 1 Oct – 15 May,
  Gravity Card Apr – Nov of the summer after the season start, exact for
  2026) fill name and dates in the form (`presetDates`); dates changed by
  hand stay. Where: `passesFor(period, kind, sport)` – the ski view
  (Skisaison tab and the overview's ski chip) shows the passes saved for
  that season only (1.1.15: an FTT, 1 Oct – 30 Sep, overlaps the next
  season's Aug/Sep and showed up there too – one row, so deleting it there
  removed it from its own season); overlap decides for calendar years and
  for a pass saved in the other hemisphere's season format. The ski view is
  where passes are added; hiking,
  paragliding and bike overviews show the passes used for that sport in
  the period; "Alle" = one table (sorted by validity). In the JSON export
  as `passes`.
- Kosten page (1.1.7, `viewCosts` in costs.js, `#/costs`, highlights
  Mehr; listed under Mehr → Logbuch): nothing stored. Per calendar year or
  ski season (`localStorage.odd_cost_kind`, chosen period
  `odd_cost_period_<kind>`): passes at `passTotal` (family price, else
  yours + the members' own) in the year their validity starts (season
  view: `p.season`); day tickets = `euroSum` of the `TICKET_FIELDS`
  (ski `ticket_price`, downhill `bike_ticket`; every "€" amount in the
  text, a bare number too) on the activity's day; gear at `price` in the
  period of `bought` (none: only "Alle"), € per day = price ÷ usage days.
  Total ÷ days outdoors (all sports, day_count-weighted).
- Family (1.1.18, `family.js`): `crew_links` pairs one of the owner's
  `crew_members` with another account (`status` pending → accepted when that
  account answers `POST /api/crew/links/:id { accept }`; unique per crew
  member and per owner + account; `PUT/DELETE /api/crew/:id/link`, `GET
  /api/crew/family`). The paired account gets **copies**: rows in its own
  `activities` with `shared_from` = the original's id and `shared_by` = the
  owner, for every owner activity whose squad holds the crew name (any case) –
  old ones too. Both ways (1.1.20): each side's activities tagged with the name
  the other side uses for it (`partners(other).get(me)`: the crew name, or
  the owner's user name) are copied.
  `syncShared(userId)` reconciles them on every GET /api/days (no hooks in
  the write or import paths): inserts missing ones (joining the user's day of
  that date, else a new day with source 'shared'), updates changed ones, moves
  ones whose original changed date. **Copies are permanent** (1.1.20, the
  user's rule): an original deleted or untagged, or the pairing ended, leaves
  the copy as it is ("frozen", `shared.frozen` in the answer, badge "fest");
  before the owner deletes originals, `hide()` syncs the partners so a copy
  exists. Only a copy covered by an own activity of the same date and sport
  goes (no copy is made then either: "also there"). Unpairing an accepted
  pairing (either side), removing copies (bulk delete, day delete, PUT of a
  day) and deleting a paired crew member need `users.family_manage` – the
  family permission an admin grants per account (`PUT /api/users/:id/
  family-permission { allowed }`, Admin → "Familie lösen"); else 403 `code:
  'family_permission'`. Unpairing takes the copies along only when asked
  (`?copies=remove` / `removeCopies`, both sides); a removed copy lands in
  `shared_hidden` and never comes back. Paired accounts are always in the
  crew list (GET /api/crew adds `{ id: null, name, family: true }` for
  partners not saved; a paired crew member has `family: true`). `users.family`
  (default on, Mehr → Ansicht "Familie", `PUT /api/auth/prefs { family }`):
  shows/hides the family screens (pairing card, dashboard, milestones, ski
  card, "Auch dabei"); the sharing itself goes on either way. The copy's squad is
  the owner's name + the others, minus the user. Copies are read-only
  (`assertNotShared` in saveActivity, bulk edits, merges; the PUT of a day
  keeps them as they are) and show the original's tracks (`withSharedTracks`,
  `canReadTrack`, /api/tracks/previews). `attachCompanions` adds
  `companions` (paired accounts' own activities of the same date and sport)
  and `shared: { from }` to each activity of the day answer. Stats count
  copies like own activities (they are the user's days). Dashboard: `GET
  /api/crew/family/stats` (paired accounts' activities in short); the
  browser counts (family.js: per season/year `localStorage.odd_fam_kind` /
  `odd_fam_period_<kind>`; crew without an account from the user's own
  squads). A copy whose original still tags the user follows it (a new date
  moves the copy, same id); when originals are deleted, their copies first get
  their own copy of the tracks (`keepTracks`: rows + files). Merging a day that
  holds copies is refused. Permission errors carry `httpStatus` 403 (index.js
  error handler). `users.show_shared` (default on; Mehr → Ansicht "Geteilte
  Aktivitäten zeigen", `PUT /api/auth/prefs { showShared }`, and per account
  under Admin "Geteilte zeigen", `PUT /api/users/:id/show-shared`): off leaves
  the copies out of GET /api/days (they stay stored and synced).
- Roles (1.1.20): `users.role` admin | user | kid. A **kid** account only
  looks: `requireAuth` (auth.js, `kidMayWrite`) refuses every non-GET with 403
  `code: 'read_only'` except logout, password, prefs, accepting a pairing
  (`accept: true` only) and Immich media tickets – one place, so new routes are
  covered. The app sets `body.readonly` (`readOnly()` in app.js): write dialogs
  return early (openForm, bulkDialog, dayBulkDialog, openGearForm,
  openPassForm, openGoalForm, openTrainingProfile, mountGarmin; milestones open
  read-only), #/import and #/duplicates fall back to Mehr, and the remaining
  write controls are hidden by the `body.readonly` block in app.css – add a new
  write control's selector there. Admin → Benutzer: role per account (`PUT
  /api/users/:id/role`; the last admin stays one) and on creation.
- Immich (1.2.0, per user, `immich_settings`; Mehr → Immich fold-out card,
  day-view strips + lightbox in public/app/immich.js). Matching (pure functions
  in immich.js): span = time_from/time_to (local), else the tracks (UTC); open
  end = start + duration, else end of day; ±15 min. Pictures with a known zone
  are compared by UTC instant, others by localDateTime (hand ↔ track via the
  FIT utc_offset_min, else the browser's `tz`). Place: within radius_km of
  the pin or the tracks' bbox grown by it; a closed span also takes pictures
  without GPS; no span → the whole local day, GPS needed; month-only → none.
  One metadata search per day. Plain http is fine (LAN / tailnet; no scheme →
  http://). **Offline tolerant:** 4 s timeout per call (`IMMICH_TIMEOUT_MS`,
  media 8 s), a per-user breaker (60 s, `IMMICH_BREAKER_MS`) after a network
  error / timeout / 5xx, results fresh 5 min and served `stale: true` for up
  to 14 days while Immich is down (LRU, bounded); nothing cached → 200 `{
  unavailable: true }`, never 401 (Api.req would log out). Saving a URL/key
  checks it first (ping, search = asset.read, thumbnail = asset.view);
  unreachable → 502 `immich_unreachable`, then `test: false` saves it
  unverified; a refused key is always refused. Media go through the server
  with short-lived tickets (`POST /api/immich/ticket`). Tests: a stand-in
  Immich on port 0 with made-up assets (test/immich.test.js).
  1.2.18: **two addresses** – `url` is where this server reaches Immich,
  the lightbox's "In Immich öffnen" (`<base>/photos/<id>`, Immich's web route
  in v4) uses `linkBase`: `web_url` (optional, typed in, never checked from
  the server) › Immich's external domain (`GET /api/server/config`, no key,
  asked at most hourly, also on save/test/ping) › `url`; `link_warn` when
  that is localhost/loopback/a one-word (Docker) host. The media proxy uses
  node:http with keep-alive agents (no fetch + Readable.fromWeb: ~30 % less
  JS CPU per byte, 256 KB highWaterMark), pipeline backpressure, 206 +
  Content-Range passed through, same-host redirects only (the key goes along);
  sw.js leaves /api/immich/* alone (static routing `addRoutes` where
  supported). Video stutter is nearly always Immich serving the original
  (Immich's default transcode policy "Only videos not in an accepted format", config value `required`, keeps 4K H.264; the fix is "Videos higher than target resolution or not in an accepted format" = `optimal` – name the UI labels in docs, not the config values) – documented in the wiki page.
- Dive logs (1.2.5, `dive-import.js`, `parsers/dive-log.js`; Import card "Tauchcomputer / Logbuch",
  `POST /api/dives/import?mode=preview|import`, stateless like Skiline). Formats: UDDF (SI units:
  depth m, temperature **Kelvin**, pressure **Pascal**, volume **m³** – values that clearly are °C /
  bar / litres already are kept), Subsurface XML (`<divelog>`, values with units; ft, F, psi, lbs and
  cuft – water volume from the working pressure – converted; its `visibility` is stars, not metres,
  so left out; `dctype`/`divemode` Freedive → freedive, CCR/PSCR → gas ccr), FIT of a dive computer
  (all records with field 92, with or without GPS), and a ZIP of them (entry by entry via a temp file).
  XML is read 1 MB at a time (`scanDiveXml`: the part before the first `<dive>` = sites, gases,
  buddies, equipment; then one dive at a time), profiles kept as JSON text – a 287 MB made-up UDDF
  (2000 dives × 1000 samples) peaks at ~220 MB RSS. One dive → activity `diving:<scuba|freedive>`
  on the day of its local date (`findDay`, new day source 'divelog'): time_from/time_to, duration,
  location + details.site = site name, lat/lon = site GPS (manual pin), squad = buddies, notes,
  rating (UDDF 1–10 halved, Subsurface stars), details (dive no., max/avg depth, coldest temperature,
  visibility, gas air/nitrox/trimix/ccr + O₂ % for nitrox, cylinder l, start/end bar, weights,
  suit → none/shorty/wet/semidry/dry by keyword, freedive breath-hold = duration); values outside
  a field's range are left out. external_id `dive:<sha1(device | start_local)>` (a FIT's own
  `fit:<serial>:<created>`). The same dive twice: a diving activity of that date starting within ±5
  min (time_from, the stored profile's start, its tracks' start) or with the same dive number gets
  only EMPTY fields (`mergeDive`) and the profile if it has none; an activity used by one dive of a run
  is no candidate for another (freedive sessions). The watch import (`activity-import.js`, bulk + Garmin
  sync) does the same for a FIT dive: details and (without a track) times from all records
  (`diveFromFit` – a Descent has GPS only at the surface, so the track's depth is too shallow), the
  profile, and a twin from a dive log is filled instead of adding a second activity (counted as
  duplicate). Depth profiles: table `dive_profiles` (activity_id PK, ON DELETE CASCADE; start_local,
  start_utc, points JSON `[[sec, m, °C|null]]` ≤ 500 – the deepest sample of each time bucket), never a
  `tracks` row; `mergeActivities` moves it along. Loaded only by the day view
  (`GET /api/dives/profiles?ids=`, ≤ 50; a family copy shows its original's) – never in GET /api/days.
  Day view: `mountDiveProfiles` (divelog.js), depth downwards, minutes along, crosshair + readout,
  `data-tip` for the mouse, "Tabelle". Tests: test/dive-import.test.js (made-up logs).
- Milestones (1.1.21, only with `users.family` on): `milestones` rows (user,
  crew_id – NULL = the user –, key from milestones-data.js or 'custom' + title,
  date, activity_id, note); one row per user + person + key (POST upserts),
  custom ones any number. GET answers `people`: "self" (own rows + what paired
  accounts recorded about this user, read-only) and each crew member (own rows +
  the paired account's own rows and other parents' rows about it, read-only);
  items carry `place` and `activity_from` (the original of a copy, so both
  sides find their activity). Detected in the browser, never stored: first ski
  day, first snowboard day, first ski tour, 10/25/50/100 ski days, first
  ≥ 1000 hm day; a record wins. `users.ms_auto` (1.2.4, default on, the switch on
  the page, `PUT /api/auth/prefs { msAuto }`): off = `msAuto()` finds nothing (page,
  dashboard counts), only records count. Per person Ski | Snowboard | Beides
  (`localStorage.odd_ms_mode_<id>`) filters the catalogue, reached ones
  always show. Deleting a crew member deletes its milestones (cascade; the app
  asks first).
- API keys (1.2.3, `api-keys.js`; guide docs/wiki/API.md): per user `api_keys` (name, prefix = first
  12 characters, sha256 `hash` – the token `odd_` + 32 random bytes base64url is shown once –, `scopes`
  JSON, `include_shared`, `created_by`, ISO `created_at`/`last_used_at`/`expires_at`/`revoked_at`;
  ≤ 50 active per user). Scopes are read-only `<area>:read` (activities, tracks, gear, passes, training,
  family, profile, export; a later `activities:write` fits). Managed with a session: `routes/api-keys.js`
  (GET/POST/DELETE /api/api-keys; admins /api/api-keys/users/:uid – a kid account can't create keys,
  its writes are refused in auth.js, an admin makes one for it). Used only on the read API
  `routes/api-v1.js` (`/api/v1/*`, GET, `Cache-Control: no-store`, no CORS): `apiKeyAuth` takes
  `Authorization: Bearer odd_…` or `X-API-Key`; 401 `no_key` / `invalid_key` (revoked, expired, user
  gone), 403 `{ code: 'scope', needed }`, 429 + Retry-After from a token bucket per key (10/s, burst 30,
  `API_RATE_PER_SEC` / `API_RATE_BURST`; ≤ 1000 buckets; /export costs 10, /training 5, /days 2; two
  exports at a time). The internal /api routes never take keys (`requireAuth` matches 64 hex only) –
  deny by default; /api/v1 never takes sessions. `last_used_at` is written at most once a minute (SD
  card). /activities and /days: SQL page (limit ≤ 1000, offset, from/to, sport/type, updated_since =
  days.updated_at, order; undated last), then the page's days via `dayWithActivities` +
  `attachCompanions` (the app's shape); without `tracks:read` the track summaries lose lat/lon/bbox.
  /activities/:id/track: GeoJSON from the stored points, `?format=gpx|original`. /passes and /training
  call the app's own GET handlers (`appHandler`), /export is `writeExport` (routes/import.js; always the
  full backup, copies included – `include_shared` applies to /activities and /days). Family copies are
  synced (`syncShared`) at most once a minute per user. Tests: test/api-keys.test.js.
- Calendar (Skisaison / overview, `periodCalendar` in charts.js): exact days
  in the grid; month-only days (older Excel logs: "Resort (Jan)") as a month
  strip under it, undated ones as chips below the legend (1.1.19 – before they
  were left out, so such seasons showed only their dated tours).
- Downhill biking: `bike_ticket` ("Lift- / Bike-Ticket", always shown: a
  lift ticket at a bike park or the FTT resorts' bike ticket); the form's
  "FTT-Skigebiet …" picker and the FTT pre-fill of `pass` work for
  ski:resort and bike:downhill.
- `users.south` (1.1.4, Mehr → Ansicht "Südhalbkugel", `PUT /api/auth/prefs
  { south }`, sent as `user.south`): ski seasons are calendar years. The
  server keeps storing `days.season` the northern way; the browser derives
  the shown season with `seasonOfDay(d)` (lib.js: the date's year, else
  `year`) – use it (or `periodOf(d, 'season')`) instead of `d.season`
  wherever a season is shown or grouped. `seasonOf`/`seasonLabel`/
  `shortSeason` ("’26"), `periodWindow` (May–Nov) and `monthBuckets`
  (Jan–Dec, trimmed to Jun–Oct) follow `isSouth()`; the day form hides
  its season select (the year field is the season); training goals per
  season count Jan–Dec (`periodRange(goal, today, south)`). The Excel
  template/import stay northern (FTT/Tirol).
- `training_profile` (one row per user: birth year, sex, max/rest/threshold
  heart rate, weekly load target – all optional, missing ones come from the
  tracks or the age) and `training_goals` (metric, period, target, optional
  sport/type, dates for 'custom'). Nothing derived is stored: GET
  /api/training computes everything from the days (and the points of
  tracks with heart rate) on every call. Only exact dates count for load;
  multi-day entries spread their load over their days. Assisted types and
  flights add no vertical; `TYPE_DEFAULTS` (training.js) holds intensity
  and typical duration per type – add a line for every new type.
- Tables added after 0.1 are created by running SCHEMA again on start (all
  `IF NOT EXISTS`); columns added later (`users.ski_tab`) by an `ALTER
  TABLE` in `migrate()`.
- `tracks`: parsed track (summary JSON, downsampled points
  `[lat, lon, ele, sec, hr, metres]` ≤ 3000, preview ≤ ~160 points, bbox),
  belonging to an activity (`activity_id`, and `day_id` for queries);
  both NULL until the user picks one (leftovers deleted after 24 h). The
  original file is `DATA_DIR/tracks/<id>.<format>`; deleting an activity,
  day, track or user must delete these files too (`deleteTrackFiles`).
- Strava import: the preview suggests a sport/type per Strava type
  (`mapStravaType`); the import takes `map` ({Strava type: "sport:type"}),
  `skip` (Strava types, plus "__flights__") and `remap` (also switch
  activities imported earlier, found by `external_id`, to the new mapping).
  Flights spotted by name win over their type's mapping. The browser keeps
  the user's choices in `localStorage.odd_strava_map`.
- Strava uploads wait in `DATA_DIR/tmp/` between preview and import
  (token, 2 h). Exports can be a gigabyte: the upload is streamed to disk
  (no `express.raw`), the browser sends the File itself, and the ZIP is read
  from disk entry by entry (`openZipFile` in parsers/xlsx.js); the import
  claims the file (renamed `.importing`, so a token is single use) and
  yields to the event loop every 25 activities. Files without positions
  (indoor sessions) throw `code: 'no_gps'`: imported without a track and
  counted as `noGps`, not as an error. Name and description go to the new
  activity's notes; an activity already imported is skipped (never
  overwritten); a Strava activity whose track starts with one already there
  (a watch import) is not added, but its name and description are appended
  to that activity's notes once (and it gets the Strava id if it has none).
  Photos are not imported. Dates in activities.csv are UTC; the browser sends its
  offset (`tz`), so a day can be off by one around DST changes at most.

- Garmin/Suunto bulk import (`routes/files.js`): the browser uploads each
  file (export ZIP, ZIPs, loose tracks, or the files of a chosen folder)
  into one session folder `DATA_DIR/tmp/files-<user>-<token>/`, then
  `scan` (preview grouped by the device's sport label, written to
  scan.json) and `import` ({ label: "sport:type" | "auto" | "" }; the
  browser keeps them in `localStorage.odd_files_map`). Progress: uploads
  report bytes (`Api.upload`, an XHR); while scan or import runs, the
  browser polls `GET :token/progress` (in-memory state in routes/files.js:
  stage unpack/probe/import, done/total, counts; kept a minute after). Neither export
  layout is documented: every ZIP is opened (3 levels, inner ZIPs streamed
  to disk with `extractTo`, ZIP64 read), every .fit/.gpx/.tcx/.igc(.gz) is
  a candidate; the same recording twice (Suunto ships FIT + GPX) keeps the
  FIT. Garmin's `summarizedActivities` JSON is matched by start time (±2
  min) for name, local date and `garmin:<activityId>`.
- Duplicates across sources (`activity-import.js`): external_id
  `garmin:<id>` | `fit:<serial>:<time_created>` (FIT file_id) |
  `file:<sha1>`; a FIT id also matches `tracks.summary.fit_key` of any
  attached track; and a track starting within 2 min of an attached one is
  a duplicate (the same recording via Strava). A FIT file's own UTC
  offset (activity message, `utc_offset_min`) sets the local date
  (`saveTrack(..., { fileTz: true })`); the browser's offset otherwise.
  Days get `source` 'garmin' | 'suunto' (FIT manufacturer 1 / 23) | 'track'.
- Places and summits from tracks (`place-guess.js`, server-side, reads
  public/app/data/places.json once, grid index): only empty fields are
  filled. Summit = highest OSM peak the track passes within 80 m of and at
  most 60 m below its height, for activities with a `summit` field. Place
  = the user's own place of another day within 2 km of the pin (manual or
  track pins), else by the types' `places`: peak → the summit, resort →
  nearest ski area within 3.5 km of the track (FTT short name via
  `resortName`), both (flying) → summit, else ski area / peak near the
  launch. Per activity: `guessDay` answers `locations` and `summits`
  { activityId: name } and `at` (where each guess lies, its source own |
  resort | peak, height, distance from the track). `fillDay` runs after
  each import (activity-import.js, Strava, track attach); older days: Import
  → "Orte und Gipfel ergänzen" (GET/POST /api/days/place-proposals, the user
  ticks what is applied; "Details" opens `openProposalDetails`: map with the
  tracks, one marker per spot (a place that is also the suggested summit is
  one "Ort & Gipfel" marker), each track's highest point as a small dot, the
  activity's values, tick boxes mirrored to the list).
- Garmin sync (`garmin.js`): per user `garmin_sync` (Personal API key,
  since, include_indoor, enabled, synced_until, last run/ok/error/report)
  and `garmin_seen` (every Garmin activityId looked at, with its outcome –
  never downloaded twice). Endpoints as in Garmin's own client
  (github.com/garmin/connect-personal-api-python): token = POST with
  `Authorization: ApiKey <key>`, the answer is the JWT as plain text;
  list `activitylist-service/activities/search/activities` (start, limit,
  startDate, endDate); file `download-service/files/activity/<id>` (ZIP
  with the original). Activity summary fields (`activityId`,
  `activityName`, `activityType.typeKey`, `startTimeLocal`,
  `startTimeGMT`, `distance`, `duration`, `elevationGain`) are not
  documented by Garmin: read defensively. Indoor (by typeKey) and tracks
  starting near an existing one are decided before downloading. Runs every
  `GARMIN_SYNC_HOURS` (default 4, checked every 15 min), one user at a time, 500 ms
  between calls; 429/401 end the run with `last_error`. Tests use a local
  stand-in (`GARMIN_API_BASE`, `GARMIN_PAUSE_MS=0`). The key is never
  sent back to the browser (only its last 4 characters).

- Titles and descriptions (1.1.1): `trackNote(name, description)` in
  days-store.js makes the notes text (no doubles), `appendNote` adds it to
  an existing activity once. Sources: Strava CSV, Garmin sync
  (`activityName`, `description`), Garmin export summaries (`name`,
  `description`, export-scan.js), else the file's own: GPX `<name>` /
  `<desc>` (track, else `<metadata>`, never a waypoint's), TCX activity
  `<Notes>` (not a lap's) – `summary.name` / `summary.desc`. IGC's launch
  site is `summary.site`: the new day's place; a GPX name never fills the
  place (server and the import screen's pre-fill).
- Positions at 0°/0° are no position (`hasFix` in parsers/track.js):
  Sports Tracker (Suunto) writes its GPX of an indoor session with every
  point at 0/0 and no <type>. Such a file (no fix, no sport label) is
  skipped on import – it would only become a guessed "ski tour" beside the
  FIT activity. FIT files whose file_id type is not 4 (activity) throw
  `not_activity` and are skipped too (device, sport profile, workout,
  monitoring files). A FIT track starts at the first fix, often minutes
  after the recording: `summary.rec_start` holds the session start and
  the 2-minute duplicate check compares both.

- Skiline import (1.1.10; `skiline.js`, `POST /api/import/
  skiline?mode=preview|import&opts={places, choices, skip}`, raw body =
  export ZIP or its items.json; stateless – the browser sends the file
  again to import). The season CSV from skiline.cc (1.1.11) was removed
  again in 1.1.13 – the user's call: no usable ski area, no lift km or
  times; don't bring it back. Entries come from `itemEntries`:
  items.json "user-items" type S, start/end UTC →
  local via tz guess, CJK lift names Asia/Tokyo else Europe/Vienna, no
  times when the local date differs; type M = movie, skipped).
  `skilineDays(entries, choices)`: one day per date, `options` = all
  entries of the date (Skiline splits a day by area or repeats a ticket),
  `choice` = index (default most rides, then vertical) or 'sum'. Per date: an existing
  ski resort/snowboard activity gets only EMPTY fields (`mergeFields`:
  times, vertical, distance only if piste AND lift km are known, duration,
  details lift_rides / piste_km / lift_km, place, external_id
  `skiline:<date>` if free); no such activity → one added; no day → new
  day, source 'skiline'; `skip` dates are left out. A re-run finds nothing. Trips (`tripsOf`: same ticket, ≤ 3 days apart).
  Place (1.1.12, `suggestPlaces` + `resort-match.js`): per day `suggest`
  { name, sure, how: 'lifts' } and `candidates`: `byLifts` over the whole trip (a day's own result
  only if it clearly differs): `liftKey` = name without lift-kind words /
  suffixes ("Gaislachkoglbahn" = "Gaislachkogl"), prefix match ≥ 75 %; each lift
  votes for the areas whose OSM bounding box holds it (`src/data/
  lifts.json`, `tools/build-lifts.js`, ODbL); areas > 1000 km² (Ski amadé,
  Dolomiti Superski) never win; most votes, tie → smaller area; a match
  needs ≥ 2 lifts and ≥ 60 % of those found. Any script (`norm`: NFKC,
  marks dropped – also Japanese voicing marks, both sides alike; CJK
  characters count double for the length thresholds; Japanese suffixes
  リフト / フード付 / A線 stripped, "(English)" in OSM names ignored). Lifts
  of AT/CH/DE/IT/FR/JP/CA; each area has a time zone (lifts.json `tz`,
  `tzOf` in build-lifts.js: JP Tokyo, CA by longitude, else Vienna) and
  `plan()` re-times a day (`timesIn` from `start_utc`/`end_utc`) when its
  recognised area's zone differs from the first guess (CJK → Tokyo, else
  Vienna). The preview has a place
  field per day without a place (`data-ac` resort suggestions, candidate
  chips); typing spreads to the trip's untouched days; `opts.places` =
  { date: place } ('' = none, missing date = suggestion); choices remembered
  per lift name (`localStorage.odd_skiline_places`) win over the
  suggestion. Detail fields
  lift_rides, piste_km, lift_km (resort, snowboard); `pisteOf` uses them
  when there is no track split.
- Piste / lift km (1.1.9): `liftShare(eles, cum)` (parsers/track.js) =
  distance on climbing legs ≥ 80 m (25 m turn, like `legs()`) ÷ total;
  every track summary has `lift_m` and `piste_m` (= distance_m − lift_m;
  JSON null without elevation). `repairLiftDistance` (repair.js, on start)
  fills older tracks from their stored points (metres = p[5]). The browser
  shows it only for `LIFT_KM_TYPES` (lib.js: ski:resort, ski:snowboard,
  bike:downhill – "Trails") via `pisteOf(a)` (null unless every track has
  the split): day view stats, list rows (`rowNumbers({ piste })`), and a
  line under the hero bar of the ski view (the ski tiles stay six).
- Map points (1.1.17): field kind `point` in sports.js (river types kayak/canoe/
  whitewater/packraft – `RIVER`: `put_in`, `take_out`, plus `flow_m3s` / `gauge_cm` and
  the whitewater class `ww_grade` I–VI, 1.2.8), stored in
  details as "lat,lon" (6 decimals, `pointOrNull` in days-store.js; 0/0 = none).
  Form: `pointPickHtml` (hidden data-d input, big map via openBigPinMap,
  track start/end from GET /api/tracks/:id); day map: labelled dots
  (`.map-flag`, mountDayMap); not in bulk edit. An activity without a pin
  (or only an approx one) gets its put-in as manual pin (normalizeActivity).
- **Raspberry Pi (the user's rule: it must run well on a Pi, 64-bit, 512 MB–8 GB,
  SD card).** Never load every track's `points` at once – read ids, then one
  track at a time (routes/training.js `streams.load`, `writeExport` in
  routes/import.js copies the stored JSON text, repair.js); no unbounded
  in-memory caches (Immich: `IMMICH_CACHE_ASSETS`, default 20000); big
  answers stream. SQLite: WAL + `synchronous = NORMAL`. /api JSON ≥ 16 KB goes
  out gzipped (level 3, async – index.js). Uploads check free disk space
  (`saveUpload`: 2× the size + 200 MB, 507 `no_space`). Nightly backups are
  skipped when the data's fingerprint (size + mtime of app.db, -wal, tracks/)
  equals the last good one's. Measured on 1000 made-up tracks (1.2.2): peak RSS
  ~180 MB (before: Training 486 MB, export 866 MB). No armv7 image: Node 26
  publishes none. User docs: docs/wiki/Installation.md "On a Raspberry Pi".
- Long tracks: never `Math.min(...)`/`Math.max(...)` over raw points – it
  overflows the call stack at ~120k points (a 1 s recording over 33 h);
  parsers/track.js has `minOf`/`maxOf`.

## Excel import rules

Every row becomes a day with one ski activity (type resort or tour).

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
  UI string needs an `EN` entry (set `localStorage.odd_i18n_debug` to get
  warnings for missing ones). Language = `localStorage.odd_lang`, else the
  browser (de* → German, otherwise English); switch under More and on the
  login card. Numbers/dates use `LOCALE` (de-DE / en-GB), never a fixed
  locale. API errors are English, mapped in `apiMessage()` (lib.js).
- Dark by default, light under `prefers-color-scheme: light`, CSS variables
  only. Each sport has a colour (`--sport-*`), each type one of the
  category colours (ski keeps resort = blue `--resort`, tour = orange
  `--tour`). In the "all sports" view the categories are sports, in a
  sport's view its types (`catsFor()` in lib.js); rows, badges and cards
  take the colour from `--c`.
- Tabs: Übersicht, Wintersaison (= the Skisaison tab, `#/ski`; named so since 1.2.12), Alle Aktivitäten (`#/days`, `viewDays`; "Tage" until
  1.2.15 – the user's call; the phone's bottom bar shows the short "Aktivitäten",
  `.nav-short`; 861–1060 px the tabs drop their icons to stay on one line), Training,
  Karte, Mehr (`navLinks()`). The Wintersaison bar's "Tage" (`#/skidays`) stays: it counts days.
  "+" opens `openForm()` for one new activity (date + one activity card,
  `#join-hint` names the day it joins); the day view has "Bearbeiten" (one
  activity) or a "Bearbeiten" per activity, and "Aktivität hinzufügen" (same
  date). The form's "Aktivität löschen" takes the day along if it was the last.
  Tage (`viewDays`) and the overview's "Zuletzt" list activities
  (`actRows`: a day-like object per activity, `actId` set) via
  `dayGroupsHtml`: a day with one activity is one row; several sit under a
  head with the date, the day's type (`dayGroupType`: "2× Rennrad",
  "Skitour + Hike & Fly"), places and totals; nested rows show the time
  instead of the date. Counts in the list are activities. The general
  dashboard's hero picture is `outdoorSvg()` (sun, hills, lake, glider,
  trails in sport colours – key parts in the right third, all phones show);
  the Skisaison tab keeps `ridgeSvg()`. "Mehrere bearbeiten"
  (state `DS`, activity ids, kept while the app is open; a group head ticks
  all its day's activities): `dayBulkDialog`
  sends only the ticked fields to `POST /api/days/bulk-edit`
  (`bulkEditActivities`: location, weather, squad, rating, notes,
  conditions; `addSquad` adds names without doubles; `details` { field: value }
  = any detail field of sports.js, set on the activities whose (new) type has
  it, the rest skipped, refused if none has it – the dialog's "Felder der
  Aktivität" lists the selected types' fields with "(n/m)" when only some
  have one; `retype` { sport, type }
  – the dialog's "von" narrows the type change to one type of the selection,
  sent as a second request; details the new type lacks are dropped by
  normalizeActivity); "Löschen …" → `POST /api/days/bulk-delete`
  (`bulkDeleteActivities`: a day left empty goes too; then the track files).
  Both refuse everything if one id is not the user's. The Skisaison tab's
  pages share one tab bar (1.2.11, `skiSubnav`, the user's choice: the same bar on
  phone and desktop, no fold-out): Übersicht `#/ski`, Tourenbuch `#/tourbook`,
  Tage `#/skidays` (1.2.12 order); all on `activePeriod('season', 'ski')`; the
  bar shows only while the tab is on. The tab is named "Wintersaison" / "Winter
  season" (1.2.12, the user's call; the code keeps `ski`). 1.2.11's own ski map
  (#/skimap) was removed again (user) – old links open the Karte tab, which has
  "Jahr | Wintersaison" (`mapKind`, `localStorage.odd_map_kind`, default the
  sport's own kind; `periodBar({ kind })`) – hidden in southern mode, where a
  winter season is a calendar year anyway.
  "Alle Tage" opens `#/skidays` = `viewDays(main, { ski: true })`: only
  skiing, the ski season chips (`activePeriod('season', 'ski')`), counted
  in days, own search/type filter (`App.skiFilters`), same bulk edit;
  highlights the Skisaison tab (Tage when that tab is off). The map pins per
  activity position (`placeRows`), the day map too.
  Tourenbuch (`#/tourbook`, `viewTourbook`): ski tours + splitboard
  tours of the chosen season with the tour fields of sports.js (summit,
  outcome/turn_reason/turn_alt_m, aspect_up/down, avy, avy_problems, alarm); linked
  from the Skisaison head and Mehr, highlights Skisaison (Mehr when that
  tab is off). Filters, sort and the selection live in `TB` (kept while
  the app is open); "Mehrere bearbeiten" selects tours, "Werte setzen"
  (`bulkDialog`) sends only the ticked fields to `POST /api/days/
  bulk-details` (`bulkSetDetails`: one transaction, every field must
  belong to each activity's sport/type, empty = clear; only the sent
  fields are validated, so an older stored value that fits no choice
  doesn't block the edit). "Alle angezeigten auswählen" (above the list
  and in the bar, half-ticked for some) selects the filtered tours. `multi` fields render as a dropdown of checkboxes
  (`multiPick`; `placeMultipick` keeps an open list inside the visual
  viewport – opens upwards or scrolls – and closes the on-screen keyboard),
  `showIf` fields are hidden unless the other field matches.
  Ausrüstung (`#/gear`, `viewGear` in gear.js, highlights Mehr; `#/gear/<id>`
  = one item: tiles, lifetime/service bars – normal ones in --accent, amber
  from 85 %, red when due, never the sport colour (running is red) –
  "Service erledigt", details, per year, its activities via
  `dayGroupsHtml`). Add/edit is a drawer (`openGearForm`): "Standard für"
  as chips per sport ("– alle" replaces the single types); a new item of a
  kind not owned yet starts with the kind's sports as defaults; "Auch … bisherige
  Aktivitäten zuordnen" links matching earlier activities (from the
  purchase date) via bulk edit. The activity form's "Ausrüstung" chips
  (`gearPickHtml`): gear in use on the date that fits the sport, the rest
  behind "+ n weitere"; a new activity follows the default gear of its
  type and date until a chip is tapped. Day view: links to the gear; bulk
  dialog: "Ausrüstung" add/remove; CSV: column "Ausrüstung".
  Mehr (`viewSettings`) is grouped under small headings: Daten holen
  (Import, Garmin Connect, Immich, Duplikate), Logbuch (Ausrüstung, Kosten, Tourenbuch,
  Crew, Familie & eigene Konten → Familien-Dashboard), Einstellungen (Ansicht, Sprache, Konto, App installieren), Daten &
  Info (Export, API-Schlüssel – a fold-out, hidden for kid accounts –, Über). "Garmin Connect" is a fold-out card (`details.card.fold`,
  the head is the summary) that always starts folded – the user's rule, never
  remember it open; its head shows the state via `mountGarmin(box,
  onStatus)` (set up with key and start date, status, sync now, polls while
  running). The empty gear page has only its own "Neue Ausrüstung" button
  (the head's appears once there is gear).
  Import and Duplikate are pages of Mehr (`#/import`, `#/duplicates`,
  highlight the Mehr tab). Admins get a second tab inside Mehr
  (`settingsHead`: Einstellungen | Admin → `#/admin`, `viewAdmin`:
  accounts and backups); the logout button sits in that head on both, not
  in the topbar (kept uncluttered). Duplicates are found in the browser
  (`findDuplicates()`: days of one date; one sport twice on a day – if
  both have timed tracks only when the times overlap (`actSpan`); same
  sport + place on consecutive dates with a Strava side; "Kein Duplikat"
  in `localStorage.odd_dup_ignore`; each side shows a small still map of
  its tracks (`mountMiniTrackMap`, from GET /api/tracks/previews, mounted
  when scrolled into view, removed via `App.cleanup`) and its values;
  clicking a pair or "Vergleichen" opens
  `openDupCompare`: map with all sides' tracks, A solid and the others dashed
  on top, and a value table with differing rows highlighted) and merged on the server in one
  transaction (`mergeDays` / `mergeActivities` in days-store.js; the kept
  activity takes over tracks, empty numbers and the `external_id`). The
  Skisaison tab (`#/ski`) is `viewOverview(main, { ski: true })`: fixed to
  skiing and seasons, no sport chips, six fixed ski tiles; it
  is shown per account (`users.ski_tab`, default on, `PUT /api/auth/prefs
  { skiTab }`, sent as `user.skiTab`). Pass the sport/kind explicitly
  (`activePeriod(kind, sport)`, `inPeriod(days, p, kind)`,
  `setPeriod(p, kind)`) – their defaults follow the sport chips.
- List rows show their numbers via `rowNumbers()`: vertical and distance
  wherever there are any (the user's rule), then flight time, runs, pace.
  Pace (`paceOf`, `PACE_TYPES`: road and track runs) = moving time, else
  duration, over distance; also a stat in the day view.
- Activity times: `actSpan(a)` (app.js): hand-entered `time_from`/`time_to`
  (activities columns, 'HH:MM' local, both optional, end after start) win;
  the tracks (`trackSpan`: earliest `rec_start`/`start_time` to latest
  `end_time` or start + duration) fill in what is missing. Without an end
  and duration the end is unknown (`toKnown: false`, shown "ab 09:00" by
  `spanText`); the duplicate check calls two activities apart only when the
  gap is certain. Both times and no duration: the form fills the duration.
  The day view shows it in each activity's title, the CSV has Start/Ende.
  The form fills its time fields with the track's span (`trackFrom`/
  `trackTo`, same day only) when none were typed in, and sends them only
  if changed – unchanged they stay "from the track" (null in the DB).
  The `pass` detail field renders tap chips (`.pick-chips`, `data-pick`:
  FTT, the season passes' names, the most used values) below its input.
- Every view is filtered by the sport chips and the period chips: calendar
  year, or ski season for skiing (`periodKind()`). `project(day, sport)`
  narrows a day to that sport's activities and totals; `computeStats`
  counts a day once per category in `withCat` and by its first activity in
  `byCat` (so stacked bars add up).
- Charts are hand-rolled SVG (charts.js) following data-viz rules: bars
  ≤ 24px with 4px rounded ends, 2px gaps between stacked segments, hairline
  grid, legend for ≥ 2 series, tooltip on every mark (`data-tip`, one
  global handler in lib.js), "Tabelle" toggle on each chart. The category
  colours (`--cat-*`) were checked with the dataviz palette validator in
  both modes – re-run it if they change. The `--sport-*` colours were
  chosen as a set (0.5.3) with `tools/check-palette.js`: neighbours in
  sports.js order ≥ 15 apart for normal vision and ≥ 8 for colour-blind
  vision, ≥ 3:1 against --surface (and --surface-2 in light mode). Change
  them only as a set and re-run it.
- Pin picker (day form, `mountPinPicker` in maps.js): "Große Karte" opens
  `openBigPinMap` (overlay, wheel zoom on) and copies its pin back on
  "Übernehmen". Overlays use `.overlay.center`, which keeps Escape from
  also closing the drawer.
- Several summits (1.2.9, the user's call: "remove place, only keep Summit /
  Goal; merge existing Ort into it"): field kind `list` in sports.js (ski
  `summit`, and skifly's copy) = one string joined by " · " (`LIST_SEP`,
  `splitList` in lib.js and days-store.js – also splits on ";", drops
  doubles in any case; ≤ 400 chars, each ≤ 120). Form and both bulk dialogs:
  `listPickHtml` (chips + input with `data-ac`, hidden `data-d`/`data-b`
  input; pick / Enter / blur adds, × on mousedown so a blur can't redraw first,
  Backspace on empty drops the last; delegated document handlers). Types
  flagged `placeIsSummit` (ski tour, splitboard) have no place of their own:
  `normalizeActivity` sets location = first summit (the column stays for stats,
  day title, search); a location sent without `details.summit` (imports, Excel,
  bulk place, a hike retyped to a tour) joins the summits; all summits removed
  = no place. The form hides the place field for them (kept in the DOM),
  the day view drops their place line, place-guess proposes only the summit
  (applying it sets the place), bulk edits keep both in step. Start-up
  `repairTourPlaces` (repair.js) merged each tour's earlier place into its
  summits once (no touchDay: Excel days must not count as edited). Tourenbuch
  chips and "Verschiedene Ziele" count each summit (`tourGoals`).
  `turn_alt_m` (int, showIf outcome turned): `trackTotals` gives the tracks'
  highest `max_ele` for a turned-back tour; `saveActivity` now calls
  `fillActivityFromTracks` after every save, so marking a tour "turned" later
  fills it (typed values stay – the `before` rule).
- Place/summit suggestions: inputs with `data-ac="location|summit"` (one
  delegated focusin handler, one fixed `.ac-box`; `acMatches` ranks own
  entries, FTT, ski areas, peaks). Data: `public/app/data/places.json`
  (ski areas of AT, CH, DE, IT, FR, JP, CA – JP by `name:en` where set,
  added with `build-places.js --add JP,CA`; peaks only inside OSM's "Alps"
  region; entries carry the country code, shown in the box). The day form
  sets `data-ac-only` on the place field from its activities: the union of
  their types' `places` in sports.js ('resort' → FTT + ski areas, 'peak'
  → peaks; 'both' | 'none' – types without `places` get only own entries;
  `placeFocus`). Peaks of the same name are different peaks (1.2.13: the list
  deduped by name, so the Stubai Kesselspitze hid behind the Tauern one): deduped
  by name + position only; the day form sets `data-ac-near` (the card's pin) and
  peaks then sort nearest first with "{km} km entfernt". Add `places` to a new type only if those suggestions
  help it,
  built by `tools/build-places.js` from Overpass (OpenStreetMap, ODbL –
  keep the attribution line in the box and the data README); loaded on
  first focus; the server sends it gzipped (index.js, compressed once).
  Re-run the tool once a year or so (add a country in `COUNTRIES`). Picking one with a
  position fires `ac-pick`; the day form sets the pin from it unless
  `pinOrigin` is 'user' (placed in this form) or 'track', and a summit
  wins over a place. Credits: README "Credits", Mehr → Über, the box.
- Leaflet: a map needs a view before polylines are added (else
  `_clipPoints` crashes). `.leaflet-container` has `isolation: isolate` (1.2.14): its
  panes (z-index 400+) would otherwise be drawn over sticky drawer heads when scrolled. Tiles load directly from the providers.
- The header's `backdrop-filter` is switched off under 860px: it would make
  the header the containing block of the fixed bottom nav.
- **Phones first-class (the user's rule):** every UI change must work well
  on a phone. Before calling it done, render the changed view at 390×844
  (mobile emulation) and check: no sideways scroll
  (`documentElement.scrollWidth <= innerWidth`), nothing cut off, rows of
  buttons wrap (`flex-wrap`), tables scroll inside their own box, overlays
  fit the screen (full-screen under 600px like `.bigmap-dialog` /
  `.dup-compare`), tap targets stay usable (bigger touch areas live in the
  `@media (pointer: coarse)` block at the end of app.css; grid columns that
  hold text are `minmax(0, 1fr)`, never a bare `1fr`). Check German and
  English (longer words), light and dark. A sweep that visits every view and
  dialog this way caught all of 1.0.13's fixes.
- **iPhone (Safari and the installed app, 1.2.16):** text fields are ≥ 16px on
  touch screens (`pointer: coarse` block after the button/input reset) – smaller
  ones make Safari zoom in on focus and stay zoomed. Full-height things take
  `100vh` then `100dvh` (Safari's toolbar makes 100vh too tall). The app is
  drawn edge to edge (`viewport-fit=cover`, black-translucent status bar): keep
  `env(safe-area-inset-*)` on the topbar/drawer (top), bottom nav, drawer body and
  main (bottom), body/nav/drawer (left/right: landscape notch); `html` carries the
  page background so no white or black strip shows. Chromium can't emulate
  Safari here – the user checks on an iPhone. Full-screen dialogs on phones (Immich
  lightbox, duplicate compare, big map, API key dialog; 1.2.19) take `height: 100%` of
  the overlay (fixed, inset 0 = the real screen), never `100dvh` – in the home-screen app
  the two differ and the centred box slid under the status bar – and pad by the top and
  bottom safe-area insets; the black lightbox adds a `box-shadow` spread so no strip shows.
- **Long words (1.2.17):** browsers don't hyphenate capitalised words (all type
  names), so `hyphens: auto` can't save a narrow card – `overflow-wrap:
  break-word` then cut "Snowboardi|ng". Size the box so the longest word fits
  (the form's `.typepick`: one card per row under ~470px, `minmax(180px, 1fr)`).
