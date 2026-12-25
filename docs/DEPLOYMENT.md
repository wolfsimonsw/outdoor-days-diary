# Build & deploy

```
push to main ──► GitHub Actions ──► tests ──► image ──► ghcr.io/wolfsimonsw/outdoor-days-diary:latest
                                                                   │
                                                                   ▼
                          docker compose up -d  or  Portainer: "Pull and redeploy" (manual)

new version in backend/package.json ──► also image tags :1.2.3 and :1.2,
                                         and the workflow creates git tag v1.2.3
```

- **Repository:** `github.com/wolfsimonsw/outdoor-days-diary` (public).
  The clone pushes with its own deploy key from the Bitwarden SSH agent,
  pinned in `core.sshCommand` (GitHub deploy keys work for one repo only).
- **CI:** `.github/workflows/image.yml`. It runs when something under
  `backend/**` (or the workflow itself) changes on `main`, on `v*` tags, or
  manually (Actions → Image → Run workflow). Job `test` runs `npm test`.
  Job `image` then builds `linux/amd64` + `linux/arm64` (the Raspberry Pi
  needs arm64) and pushes to GitHub's container registry with the
  workflow's own `GITHUB_TOKEN`, so no secrets are needed. Docs-only
  commits don't build.
- **Deploying is manual:** run `docker compose up -d` (plain Docker, see
  below) or redeploy the Portainer stack when you want the new version. Nothing on your servers needs to be reachable from GitHub.
- **Version:** `"version"` in `backend/package.json` (and the two entries at
  the top of `package-lock.json`). Bump the patch with every commit that
  changes the app or the image. Docs-only commits keep it.
  `GET /health` returns `{"ok":true,"version":"1.0.2","revision":"<git sha>"}`,
  and the app's footer shows the version, so after a redeploy you can see
  what is live.

| Image tag | Made by | Use |
|---|---|---|
| `:latest` | every build on `main` | the normal stack setting |
| `:sha-1a2b3c4` | every build | pin or roll back to an exact commit |
| `:1.0.1`, `:1.0` | tag `v1.0.1` | releases you want to keep |

The package is public, like the repo, so pulling it needs no login. It
appears under the repo's **Packages** (right sidebar) and under your
profile → Packages.

## Without Portainer: plain Docker Compose

The simplest setup: one folder on the server with `docker-compose.yml` in
it. No clone, no registry login, no Portainer.

```sh
mkdir ~/outdoor-days-diary && cd ~/outdoor-days-diary
curl -O https://raw.githubusercontent.com/wolfsimonsw/outdoor-days-diary/main/docker-compose.yml
docker compose up -d          # → http://<host>:3010
```

- **Data:** `data/` (database + track files) and `backups/` appear next to
  the compose file on the first start; the container gives them to uid
  1000. Back up or move the whole folder and the app comes along.
- **Update:** `docker compose up -d` again. The file has
  `pull_policy: always`, so it fetches the newest `:latest` and recreates
  the container only when the image changed. Check the footer or `/health`.
- **Settings:** a `.env` file next to the compose file, one `NAME=value`
  per line (`HOST_PORT`, `HOST_BIND`, `TZ`, `IMAGE_TAG`, `BACKUP_*`, listed
  at the top of the file), then `docker compose up -d`.
- **Roll back:** `IMAGE_TAG=sha-1a2b3c4` (or a version) in `.env`, then
  `docker compose up -d`; remove the line to follow `:latest` again.
- **Logs / stop:** `docker compose logs -f`, `docker compose down` (keeps
  the data folders).
- **Coming from the Portainer stack:** its data is in the named volume
  `outdoor-days-diary_data`. Stop the stack, copy the volume's content
  into `./data` (e.g. `docker run --rm -v outdoor-days-diary_data:/from
  -v "$PWD/data":/to alpine cp -a /from/. /to/`), then start here. Or
  restore a backup on the fresh start screen.

The Portainer setup below stays available for hosts managed with Portainer.

## One-time setup

### 1. GitHub

- Nothing to configure for CI: GitHub's hosted runners have Docker and
  QEMU, and the workflow's permissions (`packages: write`) let its
  `GITHUB_TOKEN` push to ghcr.io.
- If the first push of the package fails with `denied: permission_denied`
  (this happens when a package of that name existed before), open the
  package → **Package settings** → Manage Actions access → add the repo
  `outdoor-days-diary` with **Write**.

### 2. A GitHub token for Portainer

Only needed if the repo or package is private (both are public now):
Portainer then has to read the repo (for the compose file) and pull the
image. Use a **classic** personal access token with scopes
**`repo`** and **`read:packages`** (GitHub → Settings → Developer settings →
Personal access tokens → Tokens (classic)). An existing one with those
scopes covers every repo of yours, so it can be reused. Fine-grained tokens
can't read GitHub Packages.

### 3. Portainer: registry

Registries → **Custom registry** `ghcr.io`, with your GitHub username and
that token. If Portainer already has a `ghcr.io` entry, nothing to add.

### 4. Portainer: stack

Portainer → **Stacks** → Add stack → **Repository**

- Name: `outdoor-days-diary`
- Repository URL: `https://github.com/wolfsimonsw/outdoor-days-diary`
- Repository reference: `refs/heads/main`
- Compose path: `deploy/compose.yml`
- Authentication: on, with your GitHub username and the token
- Environment variables (all optional):

| Variable | Default | Meaning |
|---|---|---|
| `IMAGE_TAG` | `latest` | which image to run, e.g. `sha-1a2b3c4` or `1.0.1` |
| `HOST_PORT` | `3010` | port on the host |
| `HOST_BIND` | `0.0.0.0` | address to listen on. On a host with a public IP, set its Tailscale address (`100.x.y.z`) |
| `TZ` | `Europe/Vienna` | time zone of the container (also of the nightly backup) |
| `BACKUP_*` | see [backups](#built-in-backups) | built-in backups |

Deploy (the first Actions run must have finished, so the image exists),
then open `http://<host>:3010`. The first visit asks you to create the
admin account. Then add days, import tracks, or import an Excel log under
Mehr → Import.

The app has no HTTPS or rate limiting of its own: keep it on the tailnet or
LAN. For HTTPS, put it behind `tailscale serve` or the reverse proxy you
already use.

### HTTPS and the app on the phone's home screen

Android installs the web app (own icon, full screen, offline copy of the
data) only from an HTTPS address; over plain HTTP it adds a bookmark
shortcut at most. iPhone's "Add to Home Screen" works either way, but the
offline copy needs HTTPS there too. On the Docker host, with MagicDNS and
HTTPS certificates switched on for the tailnet (admin console → DNS):

```sh
sudo tailscale serve --bg 3010
```

The app is then at `https://<host>.<tailnet>.ts.net/` for every device on
the tailnet (with a real certificate). `tailscale serve status` shows it,
`tailscale serve --https=443 off` removes it. Then on the phone:

- **Android (Chrome):** open the address, log in, menu ⋮ → *Install app*
  (or the "Install" button under More).
- **iPhone/iPad (Safari):** Share → *Add to Home Screen* → Add.

## Everyday use

**Ship a change:** commit and push to `main` (with the version bumped).
Then watch repo → **Actions** until both jobs are green, and in Portainer
use the stack's **Pull and redeploy** with **Re-pull image** switched on.
Check the version in the footer or at `/health`.

**Releases are automatic:** the first push to `main` with a new version
in `backend/package.json` publishes the image as `:1.2.3` and `:1.2` too
and creates the git tag `v1.2.3` (job `image`, step "Tag the release";
hence `contents: write`). A later commit that keeps the version gets only
`:latest` and `:sha-…`, so a released version's image is never
overwritten – bump the version for every image change. Pushing a `v*` tag
by hand still works (e.g. for an old commit); the workflow refuses one
that doesn't match package.json.

**Roll back:** set `IMAGE_TAG` in the stack to an older `sha-…` or version
tag and redeploy. The database schema is only ever added to (new tables and
columns), so an older image still runs on newer data, as long as no
migration says otherwise in the commit log.

## Data and backups

Two volumes (Docker names with the stack prefix):

- `outdoor-days-diary_data` at `/app/data`: `app.db` (SQLite: accounts,
  days, activities, crew, track summaries, Garmin sync keys; plus `app.db-wal` / `app.db-shm` while it
  runs), `tracks/<id>.fit|gpx` (the original track files) and `tmp/`
  (uploads of the Strava, Garmin and Suunto imports between preview and
  import, removed after two hours – a Garmin export needs about its own
  size here, plus its inner ZIPs)
- `outdoor-days-diary_backups` at `/app/backups`: the backup archives,
  or a host folder instead (`BACKUP_HOST_DIR`, see below)

### Built-in backups

The app backs itself up: every night at `BACKUP_TIME`, and on demand with
**Mehr → Backups → Jetzt sichern** (admins only). They're **off until an
admin switches them on** there. The same card shows the last run, the next
one, free space and the list of archives, where you can download or delete
them.

**Backup herunterladen** on the same card makes a backup right now and
downloads it straight to your browser – the same archive, but nothing is
stored on the server, so it also works without `BACKUP_DIR` (admins only;
the link is a 5-minute ticket, never your login token).

Each backup is one uncompressed tar, `outdoor-days-diary-YYYY-MM-DD_HHMMSS.tar`:

```
./backup.db      consistent snapshot of app.db (SQLite's backup API; the app keeps running)
./tracks/…       the original .fit/.gpx files
```

`tmp/` (Strava uploads waiting for their import) is left out since 0.5.6.

Archives older than `BACKUP_KEEP_DAYS` are deleted, but the newest always
stays, so a long outage never leaves you with none. A run cut off by a
restart leaves nothing behind: it writes to `*.tmp` and renames at the end.
`last-run.json` in the same folder records the last result.

| Variable | Default | Meaning |
|---|---|---|
| `BACKUP_TIME` | `03:30` | nightly run, `HH:MM` in `TZ`; `off` = only "Jetzt sichern" |
| `BACKUP_KEEP_DAYS` | `14` | delete archives older than this (except the newest) |
| `BACKUP_HOST_DIR` | the `backups` volume | absolute host path instead, e.g. a USB drive |
| `BACKUP_SKIP_CHOWN` | `false` | `true` when `BACKUP_HOST_DIR` is on exFAT/FAT/NTFS |

The backup folder must not be inside the data folder; the app refuses that
and says so on the card and in the log. A volume on the same disk protects
you against mistakes (a deleted day, a broken update), not against a dead
disk. For that, point `BACKUP_HOST_DIR` at a different drive.

**On a Raspberry Pi with a USB drive:** an exFAT/FAT drive has no file
owners, so mount it with `uid=1000,gid=1000` in `/etc/fstab` (uid 1000 is
the app's user in the container). Give the app its own folder on it:

```sh
mkdir -p /mnt/usb/outdoor-diary-backups
```

Then set in the stack: `BACKUP_HOST_DIR=/mnt/usb/outdoor-diary-backups`
and `BACKUP_SKIP_CHOWN=true`, redeploy, and switch backups on under Mehr.
If the card reports `EACCES`, the mount isn't writable for uid 1000. Check
the `uid=1000,gid=1000` options in `/etc/fstab`.

### Restore

**On a fresh install (easiest):** start the stack with an empty data
volume and open the app. The first screen offers **Restore backup** next to
"Create account": pick the `.tar` (downloaded under Mehr → Backups). The app
checks it, restores accounts, days and tracks, and converts an older
version; then you sign in with an account
from the backup. This only works while no account exists, so it can never
overwrite data. Uploads up to 20 GB (`RESTORE_MAX_BYTES` to change).

**Into an existing installation, by hand:**

1. Stop the stack in Portainer.
2. Unpack an archive into the data volume. The snapshot becomes `app.db`,
   and the old WAL files must go:

   ```sh
   # archive in the backups volume:
   docker run --rm -v outdoor-days-diary_data:/data -v outdoor-days-diary_backups:/b:ro alpine sh -c \
     'cd /data && rm -rf app.db app.db-wal app.db-shm tracks && tar xf /b/outdoor-days-diary-2026-12-20_033000.tar && mv backup.db app.db && chown -R 1000:1000 /data'
   ```

   With `BACKUP_HOST_DIR`, mount that folder instead
   (`-v /mnt/usb/outdoor-diary-backups:/b:ro`). For a downloaded
   archive, use the folder it's in.
3. Start the stack. Logins made after the backup are gone, so log in again.

### By hand

Without the built-in backups, the same snapshot can be taken from outside:

```sh
C=$(docker ps -qf name=outdoor-days-diary)
docker exec -u node "$C" node -e "require('better-sqlite3')('/app/data/app.db').backup('/app/data/backup.db').then(()=>console.log('ok'))"
docker cp "$C":/app/data/backup.db ./odd-$(date +%F).db
docker cp "$C":/app/data/tracks ./odd-tracks-$(date +%F)
docker exec "$C" rm /app/data/backup.db
```

Don't copy `app.db` on its own while the container runs: recent changes
may still be in `app.db-wal`.

Inside the app, **Mehr → Deine Daten** offers a CSV export (for Excel) and
a full JSON export, tracks included. Those are good for keeping or looking
at the data, but they are not a restore format.

## Garmin sync

Each account can connect its own Garmin Connect account under Mehr →
Garmin Connect, with a key from Garmin's Personal API (Garmin Connect →
Settings → Personal API Token). The server then needs outgoing HTTPS to
`personal.connectapi.garmin.com`. Every 15 minutes it looks for accounts
whose last run is older than `GARMIN_SYNC_HOURS` (default `6`) and fetches
their new activities, one call at a time. The key sits in `app.db`, so
it is in the backups too; it only gives read access to that person's
Garmin data, and deleting it in Garmin Connect (or "Trennen" in the app)
ends that. Keys expire after the time chosen when creating them (30 days
to a year): the card then says Garmin refused the key, and a new one
can be entered there.

| Variable | Default | Meaning |
|---|---|---|
| `GARMIN_SYNC_HOURS` | `6` | hours between automatic runs per account |

## Troubleshooting

- **`git push` says "Repository not found" or "Permission denied
  (publickey)":** ssh offered another deploy key. This clone pins its own
  key in `core.sshCommand` (`IdentitiesOnly=yes`). The key comes from the
  Bitwarden SSH agent, and the first use may wait for approval in
  Bitwarden, so approve it and retry.
- **Image push fails with `denied: permission_denied`:** give the repo
  write access to the package (One-time setup → 1).
- **arm64 build is slow:** that's QEMU emulation on GitHub's amd64
  runners. The Pi needs arm64, so keep it.
- **Portainer: "pull access denied" / "unauthorized":** the ghcr.io
  registry entry is missing, or its token lacks `read:packages` or has
  expired (classic tokens can expire, so check the date on GitHub).
- **Backup card says "kein Backup-Ordner eingerichtet":** the stack has no
  `BACKUP_DIR` (an old compose file). Redeploy with the current
  `deploy/compose.yml`.
- **Backup fails with `EACCES`:** the backup folder isn't writable for
  uid 1000. Either drop `BACKUP_SKIP_CHOWN` (so the container fixes the
  owner) or, on exFAT/FAT, mount with `uid=1000,gid=1000`.
- **Map tiles don't load:** the browser loads them straight from
  OpenTopoMap / basemap.at / Esri / OSM, so the device needs internet
  access, not the server.

## Building locally (without CI)

```sh
docker compose -f docker-compose.build.yml up -d --build   # http://localhost:3000, volume "data"
# or from source:
cd backend && npm install && npm start
```
