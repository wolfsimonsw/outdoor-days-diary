# Importing

Everything is under **More → Import**. Imports never overwrite anything you
entered, and importing the same file again adds nothing: recordings are
recognised by their id, their FIT file id (device + time) and their start
time.

![The Import page](images/import.webp)

What every import does:
- **Joins days:** an imported activity lands on the day of its date, next to
  activities already there.
- **Titles and descriptions** go to the activity's notes. They come from
  Strava, the Garmin export and sync, a GPX file's name and description, or a
  TCX file's notes. FIT files carry no title. A GPX name like "Morning Ride"
  is never used as a place; an IGC file's launch site is.
- **Places and summits** are filled in from the track where the fields are
  empty (see [Places and summits](Places-and-summits.md)).
- **Default gear** is added to new activities (see [Gear tracker](Gear-tracker.md)).

## Strava export

1. On strava.com (in a browser): profile picture → **Settings** → **My
   Account** → "Download or Delete Your Account" → **Get Started** → **Request
   Your Archive**. Strava emails a link, sometimes after a few hours.
2. Drop the ZIP on the Strava card. If it is very large (photos), unpack it
   and zip only `activities.csv` and the `activities/` folder.
3. The preview lists each Strava type with its count. Choose what each becomes
   (any sport and type, or "don't import"), e.g. "Workout" as climbing. The
   choices are remembered. Tick **switch the … already imported activities to this mapping** to
   re-map earlier imports in bulk (the checkbox appears when some were imported before).

Notes:
- Flights are recognised by name, since Strava has no paragliding type.
- When a Strava activity is the same recording as one already imported from
  your watch, it isn't added again; its name and description go to the
  existing activity instead.
- The gear picked on Strava is linked by name. A new name becomes a gear
  item. This also works for activities imported before.
- Photos are not imported.

## Garmin and Suunto export

- **Garmin:** at www.garmin.com/en-US/account/datamanagement/ → **Export Your
  Data**. The emailed link can take days for a large account.
- **Suunto:** in the Suunto app, Profile → **Settings** → **Account settings**
  → **Export data**. The link works for 7 days.

You can drop the ZIP as it is, several ZIPs, loose `.fit`/`.gpx`/`.tcx`/`.igc`
files, or choose an unpacked folder. A progress bar shows the upload, the scan
and the import. The app looks into every ZIP inside (even exports over 4 GB).
It takes Garmin's activity names and descriptions from the export. When a
workout comes as both FIT and GPX (Suunto), it keeps only the FIT. Empty files
are skipped.

The preview groups the activities by the sport the watch recorded; you choose
what each group becomes, or "automatic". Indoor sessions without GPS are
imported without a track.

For new activities from then on, use the [Garmin Connect sync](Garmin-Connect-sync.md).
Suunto has no API for personal use.

## Skiline

[Skiline](https://www.skiline.cc) records your ski days from the lift gates
(lift rides, piste and lift km, vertical, first and last lift). To get your
data:

1. In the **Skiline app**: **Settings** → tap your name at the top →
   **Request user data** (see the
   [Skiline help](https://help.skiline.cc/en/support/solutions/articles/29000051689-how-do-i-request-my-data-stored-with-skiline-);
   the website has no full export, only a CSV per season).
2. Skiline emails the data to your account's address – this can take a
   while. The email has **two download links**:
   - **skiline-cc-data** (`skiline-cc-data.zip`, the big one): **use this
     one.** It holds `items.json` with your ski days, your tickets and your
     ski movies.
   - **app data** (`skiline.cc-app-data.zip`, a few KB): not needed – only
     your profile as Skiline's newsletter tool keeps it, no ski days. The
     Skiline card refuses it ("not a Skiline export").
3. Drop `skiline-cc-data.zip` on the **Skiline** card (just the
   `items.json` from it works too).

The preview groups the days into **trips** (days close together on the same
ticket) and shows what happens to each day: **new**, **completes a day**
(that date already has a resort day) or **already there**. Skiline doesn't
know where you skied, so enter a **place / ski area** per trip; the app
remembers it for the lift names of that trip and suggests it again in your
next export. Days that already have a place keep it.

What an imported day gets: *Skiing*, first and last lift as start and end
time (local time; Japanese lift names count as Japan time), duration,
vertical, distance (piste + lift), and the new fields **Lift rides**
(*Liftfahrten*), **Piste km** and **Lift km** – shown in the day view and
counted in the season's piste km (see
[Overview and statistics](Overview-and-statistics.md#ski-season-tab)).

**Run it again every season.** A day you already have only gets the fields
that are still empty – nothing is overwritten, nothing is added twice, and
a second run of the same export changes nothing. If Skiline has a date more
than once (the same ticket registered again), the entry with the most lift
rides counts. Ski movies and tickets in the export are not imported.

![The Skiline import: trips with a place each, and what happens to every day](images/skiline-import.webp)

## Single track files

Drop `.fit` (Garmin, Coros, Suunto, Wahoo …), `.gpx`, `.tcx` or `.igc` from a vario,
also gzipped, on the GPS tracks card. For each track you choose:
- attach it to an activity of that day,
- add it as another activity to a day, or
- start a new day.

The app works out ascent, descent, distance, time, highest point, speed,
heart rate and airtime, and suggests the sport. A track can also be added in
the day view (**Add track**).

## Excel ski log

An Excel workbook with one sheet per season (e.g. `2025-2026`) becomes days with
one ski activity each. Columns are found by their header. The preview checks
the counts against the sheet's own totals. Dates in the wrong year are moved
into the sheet's season, and the report says so. The card offers an empty
**template** with dropdowns, your crew included.

## Places and summits for older days

**Fill in places and summits** (*Orte und Gipfel ergänzen*) suggests a place and summit for older activities
with a track and empty fields. Tick what to apply. **Details** shows a proposal
on a map with the track, the suggested spot and the track's highest point.
