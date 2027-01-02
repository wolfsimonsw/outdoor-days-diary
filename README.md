<p align="center">
  <img src="branding/icon.svg" width="96" height="96" alt="Outdoor Days Diary logo">
</p>

<h1 align="center">Outdoor Days Diary</h1>

<p align="center">
  A self-hosted logbook for days outside: skiing, paragliding, hiking,<br>
  biking, climbing. Statistics per year and ski season, GPS tracks on a
  topo map, a gear tracker, training load, and your Strava, Garmin or<br>
  Suunto history imported in one go.
</p>

<p align="center">
  <a href="https://github.com/wolfsimonsw/outdoor-days-diary/actions/workflows/image.yml"><img src="https://github.com/wolfsimonsw/outdoor-days-diary/actions/workflows/image.yml/badge.svg" alt="Image build"></a>
  <img src="https://img.shields.io/badge/docker-amd64%20%7C%20arm64-2496ed?logo=docker&logoColor=white" alt="Docker amd64 | arm64">
  <img src="https://img.shields.io/badge/node-26-5fa04e?logo=nodedotjs&logoColor=white" alt="Node 26">
  <img src="https://img.shields.io/badge/UI-English%20%7C%20Deutsch-e8622c" alt="UI in English and German">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT licence"></a>
</p>

<p align="center">
  <img src="docs/wiki/images/overview.webp" width="760" alt="The overview: a year's activities by sport, tiles and charts">
</p>
<p align="center">
  <img src="docs/wiki/images/phone-days.webp" width="200" alt="The All activities list on a phone">
  <img src="docs/wiki/images/phone-day.webp" width="200" alt="A day with two activities on a phone">
  <img src="docs/wiki/images/phone-gear.webp" width="200" alt="The gear tracker on a phone">
</p>
<table>
  <tr>
    <td width="50%" align="center"><img src="docs/wiki/images/ski-season.webp" alt="The Winter season tab: ski days by type, tour vertical, powder and bluebird days, the season pass"><br><sub>Winter season: ski days, tours and the season pass</sub></td>
    <td width="50%" align="center"><img src="docs/wiki/images/tour-log.webp" alt="The tour log: tours by aspect and danger level, summits"><br><sub>Tour log: aspects, danger levels, summits</sub></td>
  </tr>
  <tr>
    <td width="50%" align="center"><img src="docs/wiki/images/day.webp" alt="A day with a ski tour and a flight on one topo map, with the elevation profile"><br><sub>A day: ski tour and flight on one topo map</sub></td>
    <td width="50%" align="center"><img src="docs/wiki/images/map.webp" alt="The map of a year: places and GPS tracks by sport"><br><sub>Map: a year's places and tracks, by sport</sub></td>
  </tr>
  <tr>
    <td width="50%" align="center"><img src="docs/wiki/images/training.webp" alt="The Training page: status, load ratio, fitness and fatigue"><br><sub>Training: load, fitness, fatigue, form</sub></td>
    <td width="50%" align="center"><img src="docs/wiki/images/family.webp" alt="The family dashboard: everyone's days, ski days, vertical and days together"><br><sub>Family: everyone side by side, days together</sub></td>
  </tr>
</table>
<p align="center"><sub>Screenshots with made-up demo data. More in the <a href="docs/wiki/README.md">user guide</a>.</sub></p>

## Features

- **Activities, grouped by day.** You enter one activity at a time; on a
  date that already has activities it joins that day (so does an
  activity from a Garmin sync or an import). A ski tour in the morning and a
  flight in the afternoon are one day with two activities, listed together
  under the day with its type ("Skitour + Hike & Fly", "2× Mountainbike").
  Each activity has its own place, map pin, weather, crew, rating and
  notes, its sport and type, conditions, vertical, distance and duration,
  the sport's own fields and its own GPS tracks. The dashboard, list and
  map count activities; the Winter season tab counts ski days.
- **Sports and types** – 11 sports, 80 types, covering what Garmin and
  Suunto watches (every FIT sport and sub-sport) and Strava (every sport
  type) record:
  - **Ski & snowboard:** resort, ski tour, snowboard, splitboard, nordic
    classic and skate, roller ski
  - **Paragliding & flying:** flying day, hike & fly, ski tour & fly (with
    the tour's avalanche fields), speed flying, hang gliding, paramotor,
    skydiving & wingsuit. Hike & fly and ski tour & fly take the ascent and
    the flight as separate tracks: vertical from the ascent, airtime from the
    flight
  - **Hiking & mountaineering:** hike, walk, alpine tour, via ferrata,
    snowshoe
  - **Running:** trail, road, track
  - **Cycling:** MTB, road, gravel, e-bike, e-MTB, bike park & downhill,
    cyclocross, commute, handcycle, bikepacking (route / trip, stage, overnight,
    luggage)
  - **Climbing:** sport, alpine, trad, boulder, ice, gym
  - **Water sports:** open-water and pool swimming, SUP, kayak, canoe,
    whitewater, packrafting, rowing, sailing, windsurf, kitesurf, wing foil,
    wakeboard & water ski – river trips (kayak, canoe, whitewater,
    packrafting) with whitewater class (I–VI), flow (m³/s) or gauge (cm)
    and put-in / take-out on the map; packrafting also approach (on foot /
    by bike / by car, km) and boat
  - **Surfing:** waves, bodyboard & bodysurf, foiling, river waves, surf
    parks – break, wave height, swell period, wind, tide, waves ridden,
    board, water temperature, wetsuit (river waves: flow and gauge)
  - **Diving:** scuba, freediving, snorkelling – dive site, dive number, max
    and average depth, freediving discipline and breath-hold, water
    temperature, visibility, shore/boat, kind of dive (reef, wreck, night …),
    gas and O₂ %, cylinder, start/end pressure, weights, suit, dive centre;
    dive logs (UDDF, Subsurface) and dive computers' FIT files fill them, with a depth profile
  - **Fitness & indoor:** workout, strength, HIIT, cardio machines, indoor
    cycling, treadmill, indoor rowing, yoga & mobility, dance
  - **Other:** skating, ice skating, sledding, horse riding, golf, racket
    and team sports, motor sports, hunting & fishing, wheelchair,
    triathlon & multisport

  Sport-specific fields include avalanche level,
  pass and ticket price for skiing; launch, landing, glider, flights,
  airtime, max altitude, XC distance and lift pass for paragliding; summit,
  route and grade for hiking and climbing, and the lift pass for hiking;
  lift pass and lift / bike ticket for bike park days. They are defined in one file
  (`backend/public/app/sports.js`).
- **Overview per sport or for all sports**, by calendar year, or by ski
  season (Aug–Jul) for skiing: activities split by sport or type, days
  outdoors, self-powered
  vertical (lifts and thermals don't count), distance, airtime, places,
  crew, longest streak, a comparison with the same date last year, charts
  per year/season, month and weekday, cumulative progress next to earlier
  years, a calendar, and records. Every chart has a tooltip and a table view.
- **A "Winter season" tab** (*Wintersaison*) for skiing by ski season –
  resort days, ski tours and cross-country, tour vertical, powder and
  bluebird days – with a bar at the top on phone and desktop: overview,
  tour log and ski days, all on the same chosen season. The map filters by
  calendar year or winter season. Each account can hide the tab under
  More → View.
- **Season pass costs** (Freizeitticket Tirol, Snow Card Tirol, Gravity
  Card or any other): enter what each pass cost and when it is valid –
  presets fill in the usual dates (FTT 1 Oct – 30 Sep, winter and summer),
  changeable by hand – and the Winter season tab shows what a day with it
  cost you, counted from the days in its validity whose lift pass field
  names it: skiing, and hikes, flights and bike park days (shown in those
  sports' overviews too). Downhill rides also have a field for the lift or
  bike ticket paid on the day.
  A **family pass** has one price shared by everyone on it, or each person
  has their own price; every family member gets their own days and cost
  per day (they count on days they are in the crew). Optional: a day
  ticket price to see what the pass saved, or from which day it pays off.
  "All seasons" lists the cost per day season by season.
- **Costs page** (More → Costs): season passes, day tickets (ski price and
  downhill lift / bike ticket fields) and the purchase price of your gear,
  per year or ski season, with the cost per day outdoors and per item.
- **Southern hemisphere** (More → View): ski seasons are calendar years
  ("Season 2026", charts from May to November) instead of August to July.
- **Tour log** (Tourenbuch): every ski and splitboard tour with its
  summits (several per tour, picked as chips; the first is the tour's place –
  tours have no separate place field), reached or turned back (and why, and
  at what height – filled in from the track's highest point), aspect of
  ascent and descent, avalanche danger level and problems, and warning
  signs; summit list (each summit counted), search and season filter. Open it from the Winter season tab or under More.
  Filters (reached / turned back, danger level, aspect, incomplete), sort
  by date or vertical, tours by aspect and by danger level, CSV export, and
  **bulk edit**: select tours and set any tour field on all of them at once.
- **Photos from Immich.** Connect your own Immich (per account, http is fine
  on a LAN or tailnet): the day view shows the pictures and videos taken
  during each activity and near it – by time and place, or for days without
  times by place over the whole day – with a full-screen viewer and "Open in
  Immich" links (an optional separate address for the browser, when Immich's
  address only works for the server). Videos are streamed through the server
  with seeking. Keeps working when Immich is offline.
- **API for other tools**: per-account API keys with granular read-only scopes (activities, GPS
  tracks, gear, passes, training, family, profile, full export), optional expiry, revocable; a
  versioned, paginated JSON API under `/api/v1` – for Home Assistant, Grafana, scripts and backups
  ([guide](docs/wiki/API.md))
- **Family.** Tag the kids as crew on your days; when one gets an account of
  their own, pair it and their log starts with every day you had them along –
  the early ones too, kept in step when you edit. Days you both logged link
  to each other ("Also there"). A family dashboard (ski days, vertical, days
  together) under More – set up right there: add a person, with their user
  name if they have an account, and answer requests – and a small family
  card on the Winter season tab.
  Shared activities are permanent – unpairing or removing them needs a
  family permission an admin grants per account. **Milestones** for the kids'
  skiing and snowboarding (first chairlift, first black run, first turns …,
  44 in all, some found automatically – can be switched off). Family can be switched off per account,
  shared activities can be hidden per account, and a **kid role** makes an
  account view-only.
- **Edit several activities at once** in the All activities list: select activities
  (or all shown after a search or filter) and set place, weather, crew
  (replace, or add a person), rating, conditions, notes or the sport/type
  (e.g. all trail runs → road runs) and any field of their type (lift pass,
  ticket price, lift rides, tour and flight fields …) on all of them – or
  delete them. The Winter season tab has its own *Ski days* list by season.
- **Lists show vertical and distance side by side**, road and track runs
  their pace (min/km) too – in the list and in the day view.
- **Suggestions while typing** a place or summit: your own entries, the
  FTT resorts, ~2,000 ski areas of Austria, Switzerland, Germany, Italy,
  France, Japan and Canada and ~42,600 named peaks of the Alps (from OpenStreetMap, with
  heights and the country) – a short list under the field, not a long
  dropdown; accents and case don't matter. The place field suggests only
  what the day's activities benefit from: ski areas for resort skiing,
  snowboarding, cross-country, sledding and bike parks; peaks for hikes, mountaineering, via ferratas, snowshoeing, trail
  runs, mountain bike rides and alpine climbs; both for paragliding and
  hang gliding. Ski and splitboard tours have no place field: their summit
  chips suggest peaks. A swim, a road ride or a gym session gets only your own
  places. Picking a peak or ski area sets
  the map pin (never over a pin you placed yourself or one from a track).
- **Places and summits from the track.** Imported days (Strava, Garmin,
  Suunto, track files) get a place name and the summit reached, where
  those fields are empty: your own name of a place nearby first, else the
  peak the track tops out on (within 80 m, at summit height) or the ski
  area it runs through – what the activity benefits from, as above.
  Older days get the same as proposals to pick from (More → Import →
  Fill in places and summits); "Details" shows a proposal on a map with the
  track, where it comes from and how far from the track it lies.
- **Find duplicates** (More → Duplicates): several days on one date, the
  same sport twice on one day (logged by hand *and* imported from Strava;
  two recorded rides only when their times overlap),
  or a Strava day shifted by one. Click a pair to compare it side by side
  (both tracks on one map, differing values highlighted), then merge with one click – tracks,
  missing numbers and notes are kept, and so is the Strava link, so a
  re-import doesn't bring the duplicate back.
- **Gear tracker** (More → Gear): skis, boots, skins, bikes, running
  shoes, gliders, harness, ropes … with what each has done – activities,
  days, kilometres, vertical and hours, per year too – an optional
  lifetime (e.g. 800 km for running shoes) and service interval (e.g. wax
  every 10 days) with a bar that warns when it is due, and "Service done".
  Pick the gear in an activity's form (the gear that fits the sport comes
  first), several at once in the All activities list, or set gear as the default for
  a sport or type: new activities then get it on their own – Garmin sync
  and imports too, but never gear that was retired or not yet bought on
  that date. A new item can be added to your earlier activities in one go.
  Strava's export brings its own gear (by name).
- **Training feature:** a training load per
  activity (from heart rate where a track has it, else from duration,
  the sport's intensity and self-powered vertical), fitness, fatigue and
  form over time with form zones, training status (productive, peaking,
  maintaining, recovery, overreaching, detraining), load ratio, recovery
  time, a suggested weekly load, load focus (low/high aerobic,
  anaerobic), heart-rate zones, a VO2max estimate with fitness age and
  race-time predictions, the last 4 weeks against the 4 before, and
  **goals** (days, activities, hours, km, vertical, load or airtime per
  week, month, year, ski season or own dates; per sport or type) with
  forecast, "behind plan", what's needed per week and streaks.
- **Strava bulk import.** Drop the ZIP from Strava's "Download your
  account" request: a preview lists each Strava type and how many there
  are, and you choose what each becomes (any sport and type, or "don't
  import") – e.g. "Workout" as climbing or "Hike" as an alpine tour. The
  choices are remembered, and can be applied to activities imported
  earlier too, which re-maps them in bulk. Activities land on their
  day (added to an existing day if there is one), with their GPS tracks.
  Flights are recognised by name, since Strava has no paragliding type.
  Re-importing a newer export adds only what's new – nothing is
  overwritten. Name and description go to the activity's notes; when the
  same recording came from your watch already, they are added to that
  activity instead. The gear picked on Strava is linked (a new name
  becomes a gear item), also for activities imported before. Photos are
  not imported.
- **Skiline import** (More → Import): the Skiline app's data export
  becomes ski days with lift rides, piste and lift km, vertical and
  first/last lift. Days you already have are only completed, never
  overwritten; a date that Skiline has several times is a choice in the
  preview – run it again every season. The ski area is recognised from the
  lift names (~9,600 lifts of the Alpine countries, Japan and Canada, from
  OpenStreetMap; times in the area's time zone); where that isn't certain,
  the preview asks and offers the areas found.
- **Dive logs** (More → Import → "Dive computer / logbook"): UDDF (Shearwater Cloud, Suunto DM5,
  MacDive, divelogs.de, Subsurface), Subsurface XML or a dive computer's FIT file – or a ZIP of them.
  Each dive becomes a diving activity with time, depth, site and its GPS, buddies, gas, cylinder,
  pressures, water temperature, weights and suit, and a depth profile in the day view. A dive you
  already have (e.g. from the Garmin sync) is only completed; importing again adds nothing. FIT dives
  from Garmin Descent & co. now bring depth, temperature and the profile also without GPS.
- **Garmin and Suunto bulk import.** Drop Garmin's account export
  ("Export Your Data") or the Suunto app's data export – or several ZIPs,
  loose `.fit`/`.gpx`/`.tcx`/`.igc` files, or a whole unpacked folder.
  The app looks into every ZIP inside (also ZIP64, for exports over
  4 GB), takes Garmin's activity names and descriptions from the export, and keeps only the
  FIT file when a workout also comes as GPX. A preview groups the
  activities by the sport the watch recorded, and you choose what each
  becomes. Nothing is imported twice: recordings are recognised by their
  FIT file id (device + time) and by start time, so activities that
  already came via Strava are skipped too.
- **Garmin Connect sync.** With a key from Garmin's Personal API (Garmin
  Connect → Settings → Personal API Token; your own data only, read
  only), the app fetches new activities with their original FIT files
  every 4 hours, or on "Sync now", with their names and descriptions.
  Indoor sessions can be left out. The key is stored on the server.
- **GPS tracks:** `.fit` (Garmin, Coros, Suunto, Wahoo …), `.gpx`, `.tcx`
  and `.igc` from a vario, also gzipped. The app works out ascent,
  descent, distance, time, highest point, speed, heart rate and airtime,
  and suggests the sport. Resort and bike park tracks split their
  distance into piste (trails) and lift km. Each day gets a topo map with
  a linked elevation profile.
- **Titles and descriptions come along from every source that has
  them:** Strava, the Garmin export and sync, a GPX file's name and
  description, a TCX file's notes – into the activity's notes (once, also
  when a track is added to an activity that already exists). A GPX name
  such as "Morning Ride" is a title, not a place; an IGC file's launch
  site is used as the place. FIT files (Suunto, most watches) carry no
  title.
- **One map for everything:** a pin per place, all GPS tracks, a choice
  of base layers and an optional OpenSnowMap piste overlay.
- **Excel ski log import and template** (one sheet per season), checked
  against the sheet's own totals.
- **Accounts** (each with its own diary), CSV export (one row per
  activity) and JSON export, and **built-in nightly backups**. On a fresh
  install the first screen can restore a backup instead of starting empty.
- **English and German**, dark and light mode, works on phones.
- **Installable web app** on Android and iPhone (home-screen icon, full
  screen, last data readable offline). Android needs HTTPS for that –
  `tailscale serve` gives you that in one command
  ([HTTPS with Tailscale serve](docs/wiki/Tailscale-serve.md)).
- One small Docker image (Node + SQLite, no build step, no external
  services – only the optional Garmin sync talks to Garmin), for amd64 and arm64.

## Quick start

With Docker (no clone needed: one file, the image comes from ghcr.io):

```sh
mkdir outdoor-days-diary && cd outdoor-days-diary
curl -O https://raw.githubusercontent.com/wolfsimonsw/outdoor-days-diary/main/docker-compose.yml
docker compose up -d                # → http://localhost:3010
```

The data lands in `data/` and `backups/` next to the file. To update, run
`docker compose up -d` again: it pulls the newest build. To build from
source instead: `docker compose -f docker-compose.build.yml up -d --build`
(→ http://localhost:3000).

Or from source (Node 26; 22 works too):

```sh
cd backend
npm install
npm start                           # → http://localhost:3000
npm test
```

The first visit asks you to create the admin account. Then add an
activity with **+ Activity**, or import your Strava, Garmin or Suunto export, track
files or an Excel ski log under **More → Import**.

**User guide:** [docs/wiki](docs/wiki/README.md) – installation, HTTPS with
Tailscale serve, entering activities, imports, Garmin sync, gear tracker,
training, backups and a FAQ, with screenshots.

### Getting your Strava export

On strava.com (in a browser): profile picture → **Settings** → **My
Account** → "Download or Delete Your Account" → **Get Started** →
**Request Your Archive**. Strava emails a download link, sometimes after a
few hours. If the ZIP is very large (photos), unpack it and zip only
`activities.csv` and the `activities/` folder.

### Getting your Garmin or Suunto export

- **Garmin:** sign in with your Garmin account in a browser at
  www.garmin.com/en-US/account/datamanagement/ → **Export Your Data** →
  request the export. Garmin emails
  a download link, which can take days for a large account. Drop the ZIP
  as it is, or unpack it and choose the folder.
- **Suunto:** in the Suunto app, Profile → **Settings** → **Account
  settings** → **Export data**. The emailed link works for 7 days; a new
  export is possible after 30 days.

For new activities from then on, connect Garmin under **More → Garmin
Connect** (Suunto has no API for personal use).

## Deployment

The image is `ghcr.io/wolfsimonsw/outdoor-days-diary` (amd64 and arm64,
public). `docker-compose.yml` runs it with plain Docker Compose (data in
folders next to the file); `deploy/compose.yml` is a ready-made Portainer
stack. The app has no HTTPS or rate limiting of its own and is meant for a
private network such as a Tailscale tailnet or a LAN. For HTTPS – and the
app on a phone's home screen – put it behind `tailscale serve`:

```sh
sudo tailscale serve --bg 3010      # → https://<host>.<tailnet>.ts.net/
```

or, as a Tailscale Service with a name of its own on a tagged host,
`sudo tailscale serve --service=svc:outdoor --https=443 127.0.0.1:3010`
(→ `https://outdoor.<tailnet>.ts.net/`).

Step by step: [HTTPS with Tailscale serve](docs/wiki/Tailscale-serve.md).
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) covers the setup, updates,
backups and restore; releases, image tags and rollback are in
[deploy/](deploy/README.md).

| Setting | Default | |
|---|---|---|
| `HOST_PORT` | `3010` | port on the host |
| `HOST_BIND` | `0.0.0.0` | address it listens on, e.g. `127.0.0.1` behind `tailscale serve` |
| `TZ` | `Europe/Vienna` | time zone, also for the nightly backup |
| `BACKUP_TIME` | `03:30` | nightly backup, or `off` |
| `BACKUP_KEEP_DAYS` | `14` | how long archives are kept |
| `BACKUP_HOST_DIR` | `./backups` (Portainer stack: the `backups` volume) | host folder for backups, e.g. a USB drive |
| `GARMIN_SYNC_HOURS` | `4` | how often the Garmin sync runs |

All data lives in `data/` next to the compose file (a volume in the
Portainer stack): `app.db` (SQLite) plus the original track files.

## How it's built

- **Backend:** Node, Express, better-sqlite3. The `.fit`, `.gpx`, `.tcx`,
  `.igc`, `.xlsx` and ZIP readers and the template writer are written by
  hand, with no parser dependencies.
- **Frontend:** plain HTML, CSS and JavaScript with no build step.
  Hand-drawn SVG charts and [Leaflet](https://leafletjs.com/) maps.
- **Maps:** tiles load straight from the providers in the browser:
  [OpenTopoMap](https://opentopomap.org/), [basemap.at](https://basemap.at/),
  Esri World Imagery, [OpenStreetMap](https://www.openstreetmap.org/) and
  [OpenSnowMap](https://www.opensnowmap.org/).

Notes for working on the code are in [CLAUDE.md](CLAUDE.md).

## Credits

- **Ski areas of Austria, Switzerland, Germany, Italy, France, Japan and Canada, peaks of the Alps**
  (suggestions while typing, automatic
  map pin): data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright),
  available under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/).
  The derived list `backend/public/app/data/places.json` is built with
  `tools/build-places.js` and stays under the ODbL (see its
  [README](backend/public/app/data/README.md)). The app credits it in the
  suggestion list, next to the pin and under More → About.
  The lift list `backend/src/data/lifts.json` (named lifts of the same
  countries with the ski area they lie in, for the Skiline import) is
  built from the same data with `tools/build-lifts.js`, also under the ODbL.
- **Map tiles** – OpenTopoMap, basemap.at, Esri, OpenStreetMap and
  OpenSnowMap – are loaded by the browser straight from their providers,
  under their own terms; each map shows their attribution.
- **[Leaflet](https://leafletjs.com/)** 1.9.4, BSD-2-Clause.
- Freizeitticket Tirol resort list: from
  [freizeitticket.at](https://www.freizeitticket.at/winter/ski-snowboard/).

## License

[MIT](LICENSE). Leaflet, vendored under `backend/public/vendor/leaflet`,
is BSD-2-Clause (its licence file is included). Map tiles come from their
providers under their own terms. The lists of ski areas and peaks
(`backend/public/app/data/places.json`) and of lifts
(`backend/src/data/lifts.json`) are © OpenStreetMap
contributors under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/),
see its [README](backend/public/app/data/README.md).
