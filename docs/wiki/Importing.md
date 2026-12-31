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

[Skiline](https://www.skiline.cc) records your ski days from the lift gates.
The **Skiline** card takes two kinds of files – use the season CSV for a
season, the data export for your whole history:

**A season (recommended): the season CSV from the website**

1. Sign in at skiline.cc and go to your seasons.
2. Download the CSV with the download icon under the season
   (`Skiline-2025-2026.csv`).
3. Drop it on the **Skiline** card.

The CSV names the **ski area** of every day (it becomes the place) and has
lift rides, vertical, piste km and the minutes on the slopes – no clock
times and no lift km.

**Everything at once: the data export from the app**

1. In the **Skiline app**: **Settings** → tap your name at the top →
   **Request user data** (see the
   [Skiline help](https://help.skiline.cc/en/support/solutions/articles/29000051689-how-do-i-request-my-data-stored-with-skiline-)).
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

The export has lift names, lift km and the first and last lift (as start
and end time; local time, Japanese lift names count as Japan time) – but
no ski area. Enter a **place / ski area** per trip in the preview; the app
remembers it for the lift names of that trip and suggests it again next time.

**The preview** groups the days into trips and lists every day with what
happens to it – **new**, **completes the day** (that date already has a
resort day) or **already there** – and a tick box: untick a day to leave it
out. When Skiline has a date **more than once** (it splits a day by ski
area, e.g. on the Sella Ronda, or keeps a ticket that was registered twice),
the preview asks **which entry counts** – the one with the most lift rides
is preselected – or **add them all up** (parts of one day).

What an imported day gets: *Skiing*, vertical, duration, the place, and the
fields **Lift rides** (*Liftfahrten*), **Piste km** and **Lift km** – shown
in the day view and counted in the season's piste km (see
[Overview and statistics](Overview-and-statistics.md#ski-season-tab)). The
total distance is set only when both piste and lift km are known.

**Run it again every season – and use both files if you like.** A day you
already have only gets the fields that are still empty: nothing is
overwritten, nothing is added twice, and a second run of the same file
changes nothing. Importing the CSV and later the export (or the other way
round) just adds what the other one lacked, like the times and lift km.
Ski movies and tickets are not imported.

![The Skiline import: a season CSV with a day that Skiline has three times](images/skiline-import.webp)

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
