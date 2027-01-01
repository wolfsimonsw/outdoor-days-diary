# Overview and statistics

## Overview (dashboard)

The **Overview** tab follows the chips at the top: **all sports** or one sport,
and a **calendar year** (or the ski season for skiing). It counts
**activities**. You'll find:

![Overview of all sports for one year](images/overview.webp)

- **tiles:** activities, days outdoors, self-powered vertical (lifts and
  thermals don't count), distance, airtime, places, crew, the longest streak, and
  a comparison with the same date last year;
- **charts** per year or season, month and weekday, cumulative progress next to
  earlier years, a calendar, activities per place and category, and records;
- **Recent** (*Zuletzt*): the latest activities, grouped by day.

Every chart has a tooltip and a **Table** toggle.

## Winter season tab

The **Winter season** tab (*Wintersaison*) is the overview just for skiing, by ski season
(Aug 1 – Jul 31, written "2025/26"). It counts **ski days**: resort days, ski tours and
cross-country, tour vertical, powder and bluebird days.

A bar at the top of the tab (on phones and computers alike) switches between its
three pages, which all show the same chosen season:

- **Overview** (*Übersicht*): the numbers and charts of the season.
- **Tour log** (*Tourenbuch*): see [Tour log](Tour-log.md).
- **Days** (*Tage*): the **Ski days** list (*Skitage*) – only skiing, counted in
  ski days, with its own search, type filter and
  [bulk edit](Days-list-and-bulk-edit.md#editing-several-at-once).

For a map of a winter season: the **Map** tab (*Karte*) has **Year | Winter
season** (*Jahr | Wintersaison*) above its period chips – pick the sport chip
*Skiing* too for the ski days only. With the southern hemisphere switched on a
winter season is a calendar year, so the switch isn't shown there.
Each account can hide the tab under
*More → View → Show the "Winter season" tab* (*Tab „Wintersaison“ zeigen*).

**Piste km:** for resort and snowboard days with a GPS track, the distance
is split into **piste** and **lift**: every climb of at least 80 m in the
track's elevation counts as a lift ride, the rest (runs, cat tracks, queues)
as piste. Under the ski days bar the tab shows the season's
"x km piste · y km lift · z km total"; the day view shows *Distance piste*
and *Distance lift* next to the total distance, and the activity lists show
"km piste" beside the total. Bike park days (*Bike park & downhill*) get the
same split as "km trails". Days without a track use the *Piste km* and *Lift
km* fields instead (filled by the [Skiline import](Importing.md#skiline), or
typed in); days with neither keep their distance as entered. Tracks imported before 1.1.9 got the split from
their stored points when the app was updated.

![The Winter season tab: ski days by type, tour vertical, powder and bluebird days](images/ski-season.webp)

### Season passes: what a day cost

A **season pass card** of the Winter season tab shows what a day cost you with a
season pass such as the Freizeitticket Tirol (FTT), the Snow Card Tirol or the
Gravity Card – one card per pass, as many as you have. Click **+ Season pass**
(or **+** next to the last card) and enter:

- the **season** and a **preset** (*Vorlage*): *Freizeitticket Tirol (FTT)*,
  *Snow Card Tirol*, *Gravity Card* or *Other pass*. A preset fills in the
  **pass** name and when it is **valid** (*Gültig*); every date can be changed:
  - FTT: 1 October – 30 September of the next year (winter *and* summer),
  - Snow Card Tirol: 1 October – 15 May,
  - Gravity Card: the summer after the season start – 4 April – 8 November in
    2026, about April – November in other years (check your card).

  Changed dates stay when you switch the season; the form then shows the usual
  dates below. Without dates a pass covers its whole season;
- the **pass** name – written as in the *Lift pass* field (*Liftkarte / Pass*) of
  your activities, e.g. `FTT` (the form fills that in for FTT resorts;
  "Freizeitticket …" counts as FTT too);
- **your price**, or tick **Family pass** (*Familienkarte*) for one price
  shared evenly by everyone on it;
- **family members** – names from your crew – each with their own price
  unless it's a family pass;
- optionally a **day ticket** price for comparison.

A day counts when it lies in the pass's validity and one of its activities has
that pass – for a family member when they are also in that activity's crew.
Besides skiing, **hiking**, **paragliding** and **downhill biking** have the
*Lift pass* field too, so summer days with the FTT (a lift up for a hike or a
flight, a bike park day) lower the cost per day; the card then says "€ per day"
and how many of them were ski days. Downhill rides also have a **Lift / bike
ticket** field (*Lift- / Bike-Ticket*) for what you paid on the day – a lift
ticket at a bike park, or the bike ticket an FTT resort charges on top of the
pass – and the *FTT resort …* picker next to the place (which fills in `FTT`).

Each card shows its validity, **€ per day**, your price or share, what the pass
**saved** compared with day tickets (or from which day it **pays off**), and a
table per person with days, price and € per day, plus the family total. The
Winter season tab shows the passes saved for the chosen season (an FTT, valid 1 Oct –
30 Sep, is not shown again in the next season even though its validity reaches
into that season's August and September); the Overview with
the *Hiking*, *Paragliding* or *Bike* chip shows the passes used for that sport
in the chosen year (the Gravity Card under Bike). With **All seasons** (or all
years) chosen, a table lists every pass with its cost per day. Days on a day
ticket keep their own price in the *Price* field and show up under *Records*.

![The season pass card: a family FTT with cost per day for each person](images/season-pass.webp)

### Costs page

**More → Costs** (*Mehr → Kosten*) adds up what your days outdoors cost, per
calendar **year** or **winter season** (**Year | Winter season**, top right), or over everything
(**All**):

- **Season passes**: what each pass cost – a family pass at its family
  price, otherwise your price plus the members' own – in the year its
  validity starts (season view: its season), each with its card as in the
  Winter season tab (cost per day for you and every family member);
- **Day tickets**: the € amounts in the *Price* field of ski days and the
  *Lift / bike ticket* field of downhill rides ("39€ day ticket, 25€ bike
  ticket" counts 64 €), listed by date – click one to open the day;
- **Gear**: the purchase price from the [gear tracker](Gear-tracker.md), in
  the year of the purchase date (gear without one only counts under *All*),
  with the days it has been used and what a day with it has cost.

The tiles show the total and what it comes to per day outdoors (all sports,
each day once), and a chart compares the years or seasons.

![The Costs page: totals, a chart per year, season passes, day tickets and gear](images/costs.webp)

### Southern hemisphere

Under *More → View*, **Southern hemisphere** (*Südhalbkugel*) makes a ski season a
calendar year: "Season 2026", the progress chart and the calendar run from May
to November, and season goals in Training count January to December. Season
passes with dates are counted by those dates either way; one without dates
belongs to its season as it is shown, so a pass saved for "2025/26" without
dates shows up again only when you switch back.

## Map

The **Map** tab shows a pin per place and all GPS tracks of the chosen sport and
period – by calendar year or winter season (**Year | Winter season**, not in
southern-hemisphere mode, where both are the same). You can choose between topo, satellite and street maps, with an optional
OpenSnowMap piste overlay. Each day's view has its own topo map with an
elevation profile.
![The map with places and GPS tracks of one year](images/map.webp)

