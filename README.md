<p align="center">
  <img src="branding/icon.svg" width="96" height="96" alt="Ski Season Stats logo">
</p>

<h1 align="center">Ski Season Stats</h1>

<p align="center">
  A self-hosted ski diary: every resort day and ski tour, season statistics,<br>
  GPS tracks from your watch on a topo map, and your old Excel log imported.
</p>

<p align="center">
  <a href="https://github.com/wolfsimonsw/ski-season-statistics/actions/workflows/image.yml"><img src="https://github.com/wolfsimonsw/ski-season-statistics/actions/workflows/image.yml/badge.svg" alt="Image build"></a>
  <img src="https://img.shields.io/badge/docker-amd64%20%7C%20arm64-2496ed?logo=docker&logoColor=white" alt="Docker amd64 | arm64">
  <img src="https://img.shields.io/badge/node-22-5fa04e?logo=nodedotjs&logoColor=white" alt="Node 22">
  <img src="https://img.shields.io/badge/UI-English%20%7C%20Deutsch-e8622c" alt="UI in English and German">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT licence"></a>
</p>

<p align="center">
  <img src="docs/screenshots/overview.png" alt="Season overview: ski days, tour vertical, powder and bluebird days, charts per season and month" width="900">
</p>

<p align="center"><sub>Screenshots use made-up demo data.</sub></p>

## Features

- **Season overview** for one season or all of them: ski days split into
  resort days and tours, tour vertical, powder and bluebird days, places,
  your most frequent crew, the longest streak, and a comparison with the
  same date last season. Charts show days per season, month and weekday,
  cumulative days through the season next to earlier seasons, and a
  calendar. Every chart has a hover tooltip and a table view.
- **Tours on the map.** Import `.fit` (Garmin, Coros, Suunto, Wahoo …) or
  `.gpx` files. The app works out ascent, descent, distance, time, highest
  point, speed, heart rate and climb rate, and recognises from the climbing
  pattern whether it was a tour or a resort day. Each tour gets a topo map
  with an elevation profile linked to it: hover over the profile, or press
  play to replay the tour.
- **One map for everything:** a pin per place sized by number of days, all
  GPS tracks, and a choice of base layers (OpenTopoMap, basemap.at,
  orthophoto, satellite, OSM) with an optional OpenSnowMap piste overlay.
- **Quick manual entry:** resort day or tour, date (or only the month),
  place, conditions, weather, crew, avalanche danger level, vertical, pass
  and price, rating, notes and a pin on the map. The Freizeitticket Tirol
  resorts are a dropdown, and your saved family and friends are one tap
  away.
- **Excel import and template.** Imports a "Ski Season Stats" workbook (one
  sheet per season) with a preview that checks the result against the
  sheet's own totals. An empty template with date checks and dropdowns is
  one click away.
- **Accounts** (each with its own diary), CSV and JSON export, and
  **built-in nightly backups** to a separate volume or USB drive.
- **English and German.** The language follows the browser and can be
  switched under More (Mehr). Dark and light mode follow the system, and
  the layout works on phones.
- One small Docker image (Node + SQLite, no build step, no external
  services), for amd64 and arm64, so it runs on a Raspberry Pi too.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/tour.png" alt="Tour detail with topo map, elevation profile and track statistics"></td>
    <td width="50%"><img src="docs/screenshots/map.png" alt="Map of all places and GPS tracks of a season"></td>
  </tr>
  <tr>
    <td align="center"><sub>Tour with map, elevation profile and stats</sub></td>
    <td align="center"><sub>All places and tracks of a season</sub></td>
  </tr>
</table>

<p align="center">
  <img src="docs/screenshots/mobile-overview.png" alt="Overview on a phone, dark mode" width="260">
  &nbsp;&nbsp;
  <img src="docs/screenshots/mobile-tour.png" alt="Tour on a phone, light mode" width="260">
</p>

## Quick start

With Docker:

```sh
git clone https://github.com/wolfsimonsw/ski-season-statistics.git
cd ski-season-statistics
docker compose up -d --build        # → http://localhost:3000
```

Or from source (Node 18+):

```sh
cd backend
npm install
npm start                           # → http://localhost:3000
npm test
```

The first visit asks you to create the admin account. Then add your first
day with **+ Skitag**, drop `.fit` / `.gpx` files on **Import**, or import an
Excel log. The empty template is under Import → *Leere Vorlage*.

## Deployment

CI builds `ghcr.io/wolfsimonsw/ski-season-statistics` on every push to
`main` (`:latest`, `:sha-…`, and `:X.Y.Z` for `vX.Y.Z` tags).
`deploy/compose.yml` is a ready-made Portainer stack. The app has no HTTPS
or rate limiting of its own and is meant for a private network such as a
Tailscale tailnet or a LAN.

[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) covers the setup, updates,
rollback, backups and restore.

| Setting | Default | |
|---|---|---|
| `HOST_PORT` | `3010` | port on the host (stack) |
| `TZ` | `Europe/Vienna` | time zone, also for the nightly backup |
| `BACKUP_TIME` | `03:30` | nightly backup, or `off` |
| `BACKUP_KEEP_DAYS` | `14` | how long archives are kept |
| `BACKUP_HOST_DIR` | volume | host folder for backups, e.g. a USB drive |

All data lives in one volume: `app.db` (SQLite) plus the original track
files.

## How it's built

- **Backend:** Node, Express, better-sqlite3. The `.fit`, `.gpx` and
  `.xlsx` readers and the template writer are written by hand, with no
  parser dependencies.
- **Frontend:** plain HTML, CSS and JavaScript with no build step.
  Hand-drawn SVG charts and [Leaflet](https://leafletjs.com/) maps.
- **Maps:** tiles load straight from the providers in the browser:
  [OpenTopoMap](https://opentopomap.org/), [basemap.at](https://basemap.at/),
  Esri World Imagery, [OpenStreetMap](https://www.openstreetmap.org/) and
  [OpenSnowMap](https://www.opensnowmap.org/).

Notes for working on the code are in [CLAUDE.md](CLAUDE.md).

## License

[MIT](LICENSE). Leaflet, vendored under `backend/public/vendor/leaflet`,
is BSD-2-Clause (its licence file is included). Map tiles come from their
providers under their own terms.
