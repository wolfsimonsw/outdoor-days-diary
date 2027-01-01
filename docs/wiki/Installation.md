# Installation

The app is one small Docker image (Node + SQLite) for amd64 and arm64, e.g. a
Raspberry Pi. It has no HTTPS or rate limiting of its own: run it on a private
network such as a Tailscale tailnet or your LAN.

## With Docker Compose (recommended)

You don't need to clone anything: one file is enough, and the image comes from ghcr.io.

```sh
mkdir outdoor-days-diary && cd outdoor-days-diary
curl -O https://raw.githubusercontent.com/wolfsimonsw/outdoor-days-diary/main/docker-compose.yml
docker compose up -d                # → http://localhost:3010
```

The data lands in `data/` and `backups/` next to the file. **Update:** run
`docker compose up -d` again; it pulls the newest build.

**Portainer:** use [`deploy/compose.yml`](../../deploy/compose.yml) as a stack.
See [docs/DEPLOYMENT.md](../DEPLOYMENT.md).

## From source

```sh
git clone https://github.com/wolfsimonsw/outdoor-days-diary.git
cd outdoor-days-diary/backend
npm install
npm start                           # → http://localhost:3000
```

Node 26 (22 works too).

## First start

The first visit asks you to **create the admin account**. Or pick
**Restore backup** to start from a backup of another installation (see
[Backups and restore](Backups-and-restore.md)). The admin can create more accounts under
*More → Admin*; each account has its own diary.

## Settings

| Setting | Default | |
|---|---|---|
| `HOST_PORT` | `3010` | port on the host |
| `TZ` | `Europe/Vienna` | time zone, also for the nightly backup |
| `BACKUP_TIME` | `03:30` | nightly backup, or `off` |
| `BACKUP_KEEP_DAYS` | `14` | how long archives are kept |
| `BACKUP_HOST_DIR` | `./backups` (Portainer stack: the `backups` volume) | host folder for backups, e.g. a USB drive |
| `GARMIN_SYNC_HOURS` | `4` | how often the Garmin sync runs |
| `IMMICH_TIMEOUT_MS` | `4000` | how long to wait for Immich before showing it as offline |
| `IMMICH_CACHE_ASSETS` | `20000` | photos remembered for when Immich is offline (~650 bytes each) |

## On a Raspberry Pi

It runs well on a Raspberry Pi 4 or 5, and on a Pi 3 or Zero 2 W with a small
log. What matters:

- **A 64-bit system** (Raspberry Pi OS 64-bit): the image is built for arm64;
  there is no 32-bit (armv7) image – Node 26 doesn't ship one.
- **Memory:** about 80–100 MB idle and up to ~180 MB with a big log (thousands of
  activities, a thousand tracks). Training page and JSON export read one
  track at a time, so they don't grow with the number of tracks.
- **SSD over SD card** if you can: the data folder on a USB SSD lasts longer
  and is faster. The app already writes little (SQLite in WAL mode with
  `synchronous = NORMAL`; nightly backups are skipped when nothing changed).
- **Backups on another drive:** point `BACKUP_HOST_DIR` at a USB drive, so a
  dead SD card doesn't take the backups along.
- **Big imports:** a Garmin or Strava export is unpacked next to itself on
  the data disk; the app refuses an upload when there isn't about twice its
  size free.
- **Immich on a Pi too?** If its search is slow, raise `IMMICH_TIMEOUT_MS`
  (e.g. `10000`); otherwise the app shows Immich as offline.

## On the phone's home screen

The app can be installed like an app: its own icon, full screen, and an
offline copy of your data. **Android** needs HTTPS for that. With
Tailscale, one command on the Docker host gives you HTTPS:

```sh
sudo tailscale serve --bg 3010
```

Then open `https://<host>.<tailnet>.ts.net/` and install it. Step by step,
including the one-time switch in the Tailscale admin console:
**[HTTPS with Tailscale serve](Tailscale-serve.md)**.
