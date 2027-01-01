# API for other tools

Other programs can read your diary through a small, read-only **API** – a
dashboard in Home Assistant or Grafana, a script that backs up your tracks to
your NAS, a spreadsheet that pulls your ski days. Each program gets its own
**API key**, and each key may read only the areas you tick.

- Read-only: nothing can be changed through the API.
- Per account: a key reads the data of the account it belongs to, nothing else.
- Granular: activities, GPS tracks, gear, season passes, training, family,
  profile and the full export are separate permissions (*scopes*).
- Made for programs on a server or your computer (`curl`, Python, Node-RED …),
  not for web pages in a browser: there are no CORS headers.

## Create a key

**More → API keys** (*Mehr → API-Schlüssel*, a fold-out card under *Data &
info*, next to the export).

1. **New key** (*Neuer Schlüssel*): a name so you know which program uses it
   ("Home Assistant", "NAS backup").
2. Tick what it may read (see [Scopes](#scopes)). *GPS tracks* and *Full export*
   are marked **sensitive**: they show exactly where you were.
3. *Include activities shared by the family* (on by default): the copies a
   paired account shares with you (see [Family](Family.md)) are part of the
   answers, like in your own log.
4. Expiry: no expiry, 30 days, 90 days, 1 year or a date of your choice.
5. **Create key** – the key (`odd_…`, 47 characters) is shown **once**. Copy it
   right away; it is never shown again. The app stores only a fingerprint
   (hash) of it.

The card lists your keys with their name, first characters, scopes, when
they were created, last used and when they expire. **Revoke** (*Widerrufen*)
stops a key at once.

Accounts with the role *Kid (view only)* don't see the card and can't create
keys. An admin can: **Admin → Users → API keys** next to each account lists,
creates and revokes the keys of that account.

## Use a key

Send it in a header – either one:

```sh
curl -H "Authorization: Bearer odd_…" "http://diary.local:3000/api/v1/me"
curl -H "X-API-Key: odd_…"            "http://diary.local:3000/api/v1/me"
```

Replace `http://diary.local:3000` with your app's address (also plain `http://`
in your home network or tailnet). Answers are JSON (UTF-8), never cached
(`Cache-Control: no-store`); bigger ones come gzipped if the program asks for
it (`curl --compressed`).

A key works **only** for `/api/v1/…`. The app's own endpoints (settings, admin,
backups, key management, Immich …) refuse keys, and `/api/v1` refuses the
app's login sessions.

## Scopes

| Scope | What it reads |
| --- | --- |
| `activities:read` | Days and activities with details, gear ids, crew, "also there" companions and track summaries (distance, time, heart rate – **without** positions unless the key also has `tracks:read`) |
| `tracks:read` | GPS points (GeoJSON, GPX) and the original track files; positions in the track summaries. **Sensitive.** |
| `gear:read` | Your gear with its usage |
| `passes:read` | Season passes with prices, family members and validity |
| `training:read` | The training analysis, heart-rate profile and goals |
| `family:read` | Your crew, family pairings, the family dashboard data, milestones |
| `profile:read` | User name, role and preferences – never the password or sessions |
| `export:read` | The complete JSON export, the same as *More → Full export*, with all GPS points. **Sensitive.** |

`/api/v1/me` works with any key. A later version may add write scopes
(`activities:write` …); today there are none.

## Endpoints

All are `GET`. Examples use `$KEY` for your key and `$URL` for the address.

### `/api/v1/me`

The account and the key.

```sh
curl -H "Authorization: Bearer $KEY" "$URL/api/v1/me"
```

```json
{
  "user": { "id": 1, "username": "alex" },
  "key": { "id": 3, "name": "Home Assistant", "prefix": "odd_Ab12Cd34", "scopes": ["activities:read"],
           "include_shared": true, "created_at": "2027-01-01T10:00:00.000Z", "expires_at": null },
  "scopes_known": ["activities:read", "tracks:read", "gear:read", "passes:read", "training:read",
                   "family:read", "profile:read", "export:read"]
}
```

### `/api/v1/activities` – `activities:read`

Your activities, one page at a time.

```sh
curl -H "Authorization: Bearer $KEY" "$URL/api/v1/activities?from=2026-12-01&sport=ski&limit=50"
```

```json
{
  "items": [
    {
      "id": 812, "day_id": 540, "sport": "ski", "type": "tour",
      "date": "2026-12-20", "date_precision": "day", "year": 2026, "season": "2026/27", "day_count": 1,
      "location": "Musterkogel", "squad": "Sam", "weather": "sunny", "rating": 5, "notes": "…",
      "vertical_m": 1100, "distance_m": 9800, "duration_s": 14400, "time_from": "08:30", "time_to": null,
      "lat": 47.1, "lon": 11.2, "coord_source": "track",
      "details": { "summit": "Musterkogel · Nachbarspitze", "avy": "2" },
      "gear": [4, 7],
      "tracks": [ { "id": 77, "format": "fit", "distance_m": 9800, "ascent_m": 1105, "duration_s": 14400, "avg_hr": 138, "…": "…" } ],
      "companions": [], "shared_from": null, "external_id": "garmin:123", "created_at": "2026-12-20 17:02:11"
    }
  ],
  "total": 214, "limit": 50, "offset": 0, "next_offset": 50
}
```

- `date` is `YYYY-MM-DD` (`date_precision` "day"), `YYYY-MM` ("month", older
  logs) or `null` ("none" – then `year` and/or `season` say where it belongs).
  `day_count` > 1 is a multi-day entry.
- `details` holds the sport's own fields (the same keys the app uses). Choice
  fields come as text (`"avy": "2"`); a list field such as a tour's `summit` is one
  string joined by " · ".
- `gear` lists gear ids (see `/api/v1/gear`).
- A copy shared by the family has `shared_from` (the original's id) and
  `shared: { "from": "Sam", "frozen": false }`; `companions` are paired
  accounts' activities of the same date and sport ("also there").

Query parameters:

| Parameter | Meaning |
| --- | --- |
| `limit` | 1–1000, default 100 |
| `offset` | skip this many (use `next_offset` of the last page; `null` = no more) |
| `from`, `to` | date range: `2026-12-01` or `2026-12`. Undated entries are left out when set. |
| `sport`, `type` | e.g. `sport=ski&type=tour` |
| `updated_since` | ISO time or date: only activities whose day changed since then (`2027-01-01T08:00:00Z`) |
| `order` | `asc` (default, oldest first) or `desc`; undated entries always come last |

### `/api/v1/activities/{id}` – `activities:read`

One activity, same shape as an item above. 404 for an id that isn't yours.

### `/api/v1/activities/{id}/track` – `tracks:read`

The activity's GPS track(s) as GeoJSON: one `LineString` feature per track,
coordinates `[lon, lat, elevation]` (the stored points, up to 3000 per track),
with the times and heart rate alongside.

```sh
curl -H "Authorization: Bearer $KEY" "$URL/api/v1/activities/812/track"
```

```json
{
  "type": "FeatureCollection",
  "features": [{
    "type": "Feature",
    "geometry": { "type": "LineString", "coordinates": [[11.2, 47.1, 1000], [11.2004, 47.1005, 1003]] },
    "properties": { "id": 77, "activity_id": 812, "filename": "tour.fit", "format": "fit",
                    "start_time": "2026-12-20T07:31:00.000Z", "distance_m": 9800, "ascent_m": 1105, "bbox": [47.1, 11.2, 47.2, 11.3],
                    "coordTimes": ["2026-12-20T07:31:00.000Z", "2026-12-20T07:31:30.000Z"], "heartRates": [92, 95] }
  }]
}
```

- `?format=gpx`: a GPX file (the original if it was one, else made from the
  stored points).
- `?format=original`: the file as it was imported (FIT, GPX, TCX, IGC),
  streamed; `&track=<id>` picks one when an activity has several.
- 404 `no_track` when the activity has none.

### `/api/v1/days` – `activities:read`

Days with their activities (the same activity shape, inside `activities`),
paginated and filtered like `/activities` (`sport`/`type`: days that have
such an activity). A day is one date; its `location`, `squad` … are a summary
of its activities.

### `/api/v1/gear` – `gear:read`

Your gear, each with `usage` (activities, days, km, hm, hours, first/last)
and `since_service` – the same list the app shows.

### `/api/v1/passes` – `passes:read`

Season passes: `[{ id, season, name, price, family, members: [{ name, price }], day_price, valid_from, valid_to }]`.

### `/api/v1/training` – `training:read`

The training page's analysis: load, fitness/fatigue/form, zones, VO2max,
goals, profile. `?tz=-60` (minutes, like JavaScript's `getTimezoneOffset`) or
`?today=2027-01-01` sets "today".

### `/api/v1/crew`, `/api/v1/family`, `/api/v1/milestones` – `family:read`

- `crew`: your saved crew (and paired accounts): `[{ id, name, family? }]`
- `family`: `{ crew, incoming, members }` – pairings, requests and, per
  paired account, its activities in short (the family dashboard's data)
- `milestones`: `{ people: [{ id, name, items: [...] }] }` as on the
  milestones page

### `/api/v1/profile` – `profile:read`

```json
{ "id": 1, "username": "alex", "role": "user", "created_at": "2026-11-15 09:12:00",
  "prefs": { "ski_tab": true, "south": false, "family": true, "show_shared": true, "family_manage": false } }
```

### `/api/v1/export` – `export:read`

The complete export – the same file as *More → Full export (JSON, with
tracks)*: `{ exportedAt, user, days, tracks, passes }`, every track with all
its stored points. It is streamed track by track, so it works for big diaries
on small machines too. It is the full backup of the account: the family's
shared copies are always in it (the key's *include shared* option applies to
`/activities` and `/days`).

```sh
curl --compressed -H "Authorization: Bearer $KEY" "$URL/api/v1/export" -o diary.json
```

## Errors

Errors are JSON: `{ "error": "text", "code": "…" }`.

| Status | `code` | Meaning |
| --- | --- | --- |
| 400 | `invalid` | a bad query parameter (`limit=5000`, `from=14.02.2026` …) |
| 401 | `no_key` | no key sent |
| 401 | `invalid_key` | unknown, revoked or expired key, or its account was deleted |
| 403 | `scope` | the key lacks a scope; `needed` names it |
| 404 | `not_found`, `no_track` | not yours, or nothing there |
| 405 | `read_only` | anything but GET |
| 429 | `rate_limited`, `busy` | too many requests – wait `Retry-After` seconds |

## Rate limits

Each key may make about **10 requests per second**, with bursts up to 30. The
big answers count more: `/export` 10, `/training` 5, `/days` 2. Above that the
answer is 429 with a `Retry-After` header. At most two exports run at a time on
the whole server.

## On a Raspberry Pi

The API is made for small machines: pages of at most 1000 activities, the
export streamed track by track, no caches that grow, and a key's "last used"
time is written at most once a minute (the SD card). For a regular sync ask
for changes only (`updated_since` = the time of your last run) instead of
everything, and fetch tracks only for the activities you need. Keep the limit
at a few hundred per page.

## Good to know

- Treat a key like a password. Give each program its own key with only the
  scopes it needs, and an expiry if it's for a test.
- A key stays valid when you change your password; revoke it to stop it.
- The keys (their fingerprints) are part of the [backups](Backups-and-restore.md).
- Deleting an activity doesn't show up in `updated_since`; a full sync now and
  then (by ids) catches deletions.
- The app runs behind your LAN or tailnet (see [Tailscale serve](Tailscale-serve.md)) –
  the API is as reachable as the app itself.
