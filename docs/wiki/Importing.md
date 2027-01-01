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
imported without a track. Dives from a dive computer (Garmin Descent …) come with depth, water temperature, times and the depth profile – also without GPS.

For new activities from then on, use the [Garmin Connect sync](Garmin-Connect-sync.md).
Suunto has no API for personal use.

## Skiline

[Skiline](https://www.skiline.cc) records your ski days from the lift gates.
The **Skiline** card imports the data export from the Skiline app – all
your seasons at once:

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
and end time, in the local time of the ski area found) – but no ski area.

**The ski area is found automatically** and shown in a **Place / ski
area** field for each day, with a note on how it was found:

- The lift names are looked up in a list of ~9,600 lifts of Austria,
  Switzerland, Germany, Italy, France, Japan and Canada (OpenStreetMap;
  Japanese lifts by their Japanese names, as Skiline writes them): the
  area most of the day's lifts belong to is the place – *recognised by 9
  of 10 lifts*. Days on one ticket get one name. Umbrella groups (Ski
  amadé, Dolomiti Superski) are never used: you get the area itself.
- **No good match** – lifts outside those countries (USA, Scandinavia
  …), lifts OpenStreetMap has no name for, or a day spread over several
  areas like the Sella Ronda – the field says **"Not sure – pick one or
  type it"**: tap one of the areas the lifts were found in, or type
  (the ski areas are suggested while you type). What you type for one day
  is taken over by the other days of that trip.

The app remembers your choice for those lift names and suggests it again
next time. Leave the field empty for no place.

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
[Overview and statistics](Overview-and-statistics.md#winter-season-tab)). The
total distance is set only when both piste and lift km are known.

**Run it again every season.** Request a new export and drop it on the
card: a day you already have only gets the fields that are still empty –
nothing is overwritten, nothing is added twice, and days imported before
change nothing. Ski movies and tickets are not imported.

The season CSV from the skiline.cc website is not supported: it names no
usable ski area and has no lift km or times – the export has everything.

![The Skiline import: ski areas recognised by the lifts, one day not recognised, one with areas to pick from](images/skiline-import.webp)

## Dive computer / logbook

The **Dive computer / logbook** (*Tauchcomputer / Logbuch*) card imports
dives from your logbook program or dive computer:

- **UDDF** (`.uddf`), the open standard – exported by Subsurface (File →
  Export → UDDF), Shearwater Cloud (select the dives → Export → UDDF),
  Suunto DM5 (File → Export → UDDF), MacDive (File → Export → UDDF) and
  divelogs.de;
- **Subsurface XML** (`.ssrf` or `.xml`; File → Export → Subsurface XML, or
  the logbook file itself);
- a dive computer's **FIT file** (Garmin Descent and others), also without GPS;
- a **ZIP** holding any of these.

You see a preview first: every dive with its date, time, site, depth and
duration, and what happens to it – **new**, **fills in** an activity you
already have (and which fields), or **already there**. Untick a dive to
leave it out, then **Import now**.

Each dive becomes a *Diving* activity (scuba, or freediving when the log
says apnea) on the day of its date, with start and end time, duration, the
dive site as its place and map pin, your buddies as crew, notes, rating and
the dive fields: dive number, max and average depth, water temperature
(the coldest reading), visibility, gas and O₂ %, cylinder, start and end
pressure, weights and suit. Units are converted (UDDF's Kelvin, Pascal and
m³; feet, °F, psi, cuft and lbs). Subsurface's visibility is a star rating,
so it isn't used.

**The same dive twice.** A dive that starts within 5 minutes of a diving
activity you already have on that day – e.g. the same dive from the Garmin
sync – or has the same dive number is not added again: that activity only
gets what it lacks (nothing is overwritten) and the depth profile. It works
the other way round, too: a FIT dive from the Garmin export or sync completes
a dive imported from your logbook. Importing the same file again adds
nothing.

The **depth profile** shows in the day view under the dive (see
[Entering activities](Entering-activities.md)).

## Single track files

Drop `.fit` (Garmin, Coros, Suunto, Wahoo …), `.gpx`, `.tcx` or `.igc` from a vario,
also gzipped, on the GPS tracks card. For each track you choose:
- attach it to an activity of that day,
- add it as another activity to a day, or
- start a new day.

The app works out ascent, descent, distance, time, highest point, speed,
heart rate and airtime, and suggests the sport. A track can also be added in
the day view (**Add track**; you can pick several files at once). A second
track of an activity adds to its totals (vertical, distance, time) – values
you typed in stay. On the GPS tracks card, a track of a day with a Hike & Fly
or Ski tour & Fly is offered to that activity even when it already has one
(the ascent, then the flight).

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
