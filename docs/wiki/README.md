# Outdoor Days Diary

A self-hosted logbook for days outside: skiing, paragliding, hiking, biking,
climbing, water sports and more. You get statistics per year and ski season,
GPS tracks on a topo map, a gear tracker, training load, and your Strava,
Garmin or Suunto history imported in one go.

![The overview: activities of the year by sport, tiles and charts](images/overview.webp)

The app speaks **English and German** (switch under *More*). These pages use the
English labels, with the German ones in brackets where they help. For the
feature list see the [main README](../../README.md).

## Start here

- [Installation](Installation.md): run it with Docker in two minutes
- [Entering activities](Entering-activities.md): the "+ Activity" button, days with several activities
- [Importing](Importing.md): Strava, Garmin, Suunto, Skiline, track files, the Excel ski log
- [Garmin Connect sync](Garmin-Connect-sync.md): new activities on their own

## Using it

- [All activities and bulk edit](Days-list-and-bulk-edit.md): search, filter, edit or delete many at once
- [Overview and statistics](Overview-and-statistics.md): dashboard, Winter season tab, season pass costs, the Costs page, map
- [Tour log](Tour-log.md): ski tours with summit, aspect, avalanche danger
- [Gear tracker](Gear-tracker.md): skis, shoes, bikes, gliders, lifetime and service
- [Photos from Immich](Photos-from-Immich.md): your pictures and videos under the activity they were taken at
- [API for other tools](API.md): API keys with read-only scopes, `/api/v1` endpoints, pagination, rate limits
- [Family](Family.md): tag your kids, pair them with their own account later, family dashboard, milestones
- [Training](Training.md): load, fitness, form, VO2max, goals
- [Duplicates](Duplicates.md): find and merge what was logged twice
- [Places and summits](Places-and-summits.md): suggestions while typing, places from tracks

## The More tab

**More** (*Mehr*) is sorted by what you come for:

- **Bring in data** (*Daten holen*): Import, Garmin Connect and Immich (both fold out), Duplicates
- **Logbook** (*Logbuch*): Gear, Costs, Tour log, My crew, Family & own accounts
- **Settings** (*Einstellungen*): view (Winter season tab on/off, southern hemisphere), language,
  account (password), install as an app
- **Data & info** (*Daten & Info*): CSV and JSON export, API keys (fold-out), About

Admins also get an **Admin** tab there (accounts, backups); **Sign out** sits at the top.

![The More tab](images/more.webp)

## Running it

- [HTTPS with Tailscale serve](Tailscale-serve.md): HTTPS and the app on the phone's home screen, also as a Tailscale Service with a name of its own
- [Backups and restore](Backups-and-restore.md)
- [FAQ](FAQ.md)

Setup, updates and backups in full detail:
[docs/DEPLOYMENT.md](../DEPLOYMENT.md); releases and rollback:
[deploy/README.md](../../deploy/README.md).

The screenshots use made-up demo data. To try the app with it, start an empty
instance and run `node tools/demo-data.js seed http://localhost:3000` – it
creates the accounts **anna** (admin, password `demo-anna-1`), **lena** and the
kid account **leo** with about three years of invented days, tracks, gear and
family. `node tools/wiki-screenshots.js` re-shoots every picture of this guide
from the same data (it needs Playwright).
