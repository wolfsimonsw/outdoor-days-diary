/* The sports an activity can be, their types and their own fields.
   One list for the browser (form, labels, colours) and the server
   (validation: require('../public/app/sports')). Keys are stored in the
   database: never rename one, only add (moving one needs a migration in
   db.js, like hiking:trail_run -> running:trail).
   The list covers what Garmin/Suunto (FIT sport + sub_sport) and Strava
   (sport types) record; src/sport-map.js maps their names onto it.

   A day holds one or more activities; each has a sport and a type within
   it (ski: resort | tour). The activity's shared fields (conditions,
   vertical, distance, duration) are columns; a sport's own fields live in
   its `details` JSON. A field with `types` only applies to those types.
   Field kinds: text (max length), int (min..max), num (min..max, one
   decimal), select (options), multi (several of options, stored as
   "a,b" in options order), point (a spot on the map, stored as "lat,lon"
   with 6 decimals; picked on the big map or taken from the track, drawn on
   the day map with its label). optionLabels: { option: { de, en } } for the
   shown text; list (1.2.9) = several free texts (the ski tour's summits),
   stored as one string joined by " · " (LIST_SEP), picked as chips in the
   form; showIf: { field: value } hides a field in the form unless
   the other field has that value. Labels are { de, en }.
   Type flags: assisted = its ascent is not climbed on your own (lifts,
   thermals), so it does not count as vertical; placeIsSummit = the
   activity has no place of its own: its place is its first summit (ski and
   splitboard tours, 1.2.9 – the form hides the place field); summit = the day's pin goes
   on the track's highest point; legs = usually recorded in several tracks
   (walk or skin up, then the flight): the day view takes several files at
   once, the import offers the activity for every track of the day, and the
   totals keep the flight's thermals out of the vertical; places = which suggestions from
   OpenStreetMap the place field offers while typing ('resort' = ski areas
   and FTT resorts, 'peak' = peaks of the Alps) – types without it only get
   the user's own places (a pool, a gym or a road ride gains nothing from
   42,000 peaks).
   Colours are CSS variables (checked with the dataviz palette validator,
   see app.css). */
(function (root, factory) {
  const SPORTS = factory();
  if (typeof module === 'object' && module.exports) module.exports = SPORTS;
  else root.SPORTS = SPORTS;
}(typeof self !== 'undefined' ? self : this, () => {
  const TOURS = ['tour', 'splitboard'];
  // paddling on rivers: flow, gauge, put-in and take-out
  const RIVER = ['kayak', 'canoe', 'whitewater', 'packraft'];
  // surfing on the sea: swell, wind and tide matter; river waves have flow and gauge
  const SEA_SURF = ['surf', 'bodyboard', 'foil'];
  // ski touring up to the launch, flying down (1.2.6): a paragliding type with the tour's safety fields
  const SKI_FLY = ['skifly'];
  const ASPECTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const ASPECT_LABELS = { N: { de: 'N', en: 'N' }, NE: { de: 'NO', en: 'NE' }, E: { de: 'O', en: 'E' }, SE: { de: 'SO', en: 'SE' }, S: { de: 'S', en: 'S' }, SW: { de: 'SW', en: 'SW' }, W: { de: 'W', en: 'W' }, NW: { de: 'NW', en: 'NW' } };
  const list = [
  {
    key: 'ski',
    label: { de: 'Ski & Snowboard', en: 'Skiing & snowboarding' },
    short: { de: 'Ski', en: 'Skiing' },
    color: '--sport-ski',
    icon: 'skier',
    seasons: true, // statistics also by ski season (Aug 1 – Jul 31)
    types: [
      { key: 'resort', label: { de: 'Skifahren', en: 'Skiing' }, short: { de: 'Piste', en: 'Resort' }, hint: { de: 'Skigebiet, Lift', en: 'Ski resort, lifts' }, color: '--resort', icon: 'lift', assisted: true, places: ['resort'] },
      { key: 'tour', label: { de: 'Skitour', en: 'Ski tour' }, short: { de: 'Skitour', en: 'Ski tour' }, hint: { de: 'Aufstieg aus eigener Kraft', en: 'Climbing on skins' }, color: '--tour', icon: 'peak', summit: true, placeIsSummit: true, places: ['peak'] },
      { key: 'snowboard', label: { de: 'Snowboard', en: 'Snowboarding' }, hint: { de: 'Skigebiet, Lift', en: 'Ski resort, lifts' }, color: '--cat-yellow', icon: 'lift', assisted: true, places: ['resort'] },
      { key: 'splitboard', label: { de: 'Splitboard', en: 'Splitboarding' }, hint: { de: 'Tour mit dem Board', en: 'Touring on a board' }, color: '--cat-violet', icon: 'peak', summit: true, placeIsSummit: true, places: ['peak'] },
      { key: 'nordic', label: { de: 'Langlauf klassisch', en: 'Cross-country (classic)' }, short: { de: 'Langlauf', en: 'XC ski' }, color: '--cat-aqua', icon: 'skier', places: ['resort'] },
      { key: 'skate', label: { de: 'Langlauf Skating', en: 'Cross-country (skate)' }, short: { de: 'Skating', en: 'Skate ski' }, color: '--cat-magenta', icon: 'skier', places: ['resort'] },
      { key: 'rollerski', label: { de: 'Rollski', en: 'Roller skiing' }, color: '--sport-other', icon: 'skier' },
    ],
    fields: [
      // Tourenbuch (tours and splitboard tours; #/tourbook lists them)
      // several summits per tour (1.2.9); the first is the tour's place
      { key: 'summit', kind: 'list', max: 400, types: TOURS, label: { de: 'Gipfel / Ziel', en: 'Summit / goal' } },
      { key: 'outcome', kind: 'select', options: ['summit', 'turned'], types: TOURS, label: { de: 'Ziel erreicht?', en: 'Goal reached?' },
        optionLabels: { summit: { de: 'Ziel erreicht', en: 'Reached' }, turned: { de: 'Umgekehrt', en: 'Turned back' } } },
      { key: 'turn_reason', kind: 'text', max: 200, types: TOURS, showIf: { outcome: 'turned' }, label: { de: 'Umkehrgrund', en: 'Why turned back' }, placeholder: { de: 'Lawinengefahr, Wetter, Zeit …', en: 'Avalanche danger, weather, time …' } },
      // how far up a turned-back tour got: the track's highest point fills it (1.2.9)
      { key: 'turn_alt_m', kind: 'int', min: 0, max: 9000, types: TOURS, showIf: { outcome: 'turned' }, label: { de: 'Umkehrpunkt (m)', en: 'Turned back at (m)' } },
      { key: 'aspect_up', kind: 'select', options: ASPECTS, optionLabels: ASPECT_LABELS, types: TOURS, label: { de: 'Exposition Aufstieg', en: 'Aspect (ascent)' } },
      { key: 'aspect_down', kind: 'select', options: ASPECTS, optionLabels: ASPECT_LABELS, types: TOURS, label: { de: 'Exposition Abfahrt', en: 'Aspect (descent)' } },
      { key: 'avy', kind: 'select', options: ['1', '2', '3', '4', '5'], types: ['tour', 'splitboard'], label: { de: 'Lawinenwarnstufe', en: 'Avalanche danger level' } },
      { key: 'avy_problems', kind: 'multi', options: ['new_snow', 'wind_slab', 'persistent', 'wet', 'gliding'], types: TOURS, label: { de: 'Lawinenprobleme', en: 'Avalanche problems' },
        optionLabels: { new_snow: { de: 'Neuschnee', en: 'New snow' }, wind_slab: { de: 'Triebschnee', en: 'Wind slab' }, persistent: { de: 'Altschnee', en: 'Persistent weak layers' }, wet: { de: 'Nassschnee', en: 'Wet snow' }, gliding: { de: 'Gleitschnee', en: 'Gliding snow' } } },
      { key: 'alarm', kind: 'multi', options: ['none', 'whumpf', 'cracks', 'avalanches', 'drifting', 'warming'], types: TOURS, label: { de: 'Alarmzeichen', en: 'Warning signs' },
        optionLabels: { none: { de: 'Keine bemerkt', en: 'None noticed' }, whumpf: { de: 'Wumm-Geräusche', en: 'Whumpfing' }, cracks: { de: 'Risse', en: 'Shooting cracks' }, avalanches: { de: 'Frische Lawinen', en: 'Recent avalanches' }, drifting: { de: 'Starke Verfrachtung', en: 'Heavy wind loading' }, warming: { de: 'Starke Erwärmung', en: 'Rapid warming' } } },
      { key: 'pass', kind: 'text', max: 200, types: ['resort', 'snowboard'], label: { de: 'Liftkarte / Pass', en: 'Lift pass' }, placeholder: { de: 'FTT, Tageskarte …', en: 'FTT, day ticket …' } },
      { key: 'ticket_price', kind: 'text', max: 100, types: ['resort', 'snowboard'], label: { de: 'Preis', en: 'Price' }, placeholder: { de: 'z. B. 62€', en: 'e.g. 62€' } },
      // lift data (Skiline import, 1.1.10, or typed in): rides and km on piste / lift – a track's own split wins
      { key: 'lift_rides', kind: 'int', min: 0, max: 500, types: ['resort', 'snowboard'], label: { de: 'Liftfahrten', en: 'Lift rides' } },
      { key: 'piste_km', kind: 'num', min: 0, max: 1000, types: ['resort', 'snowboard'], label: { de: 'Pisten-km', en: 'Piste km' } },
      { key: 'lift_km', kind: 'num', min: 0, max: 1000, types: ['resort', 'snowboard'], label: { de: 'Lift-km', en: 'Lift km' } },
    ],
    placeholders: { conditions: 'Powder, Groomers, Icy …', weather: 'Bluebird, Overcast, Nightskiing …' },
  },
  {
    key: 'paragliding',
    label: { de: 'Paragleiten & Fliegen', en: 'Paragliding & flying' },
    short: { de: 'Paragleiten', en: 'Paragliding' },
    color: '--sport-paragliding',
    icon: 'glider',
    types: [
      { key: 'flight', label: { de: 'Flugtag', en: 'Flying day' }, short: { de: 'Flug', en: 'Flight' }, hint: { de: 'Mit Bahn oder Auto zum Start', en: 'Lift or car to launch' }, color: '--cat-violet', icon: 'glider', assisted: true, places: ['peak', 'resort'] },
      { key: 'hikefly', label: { de: 'Hike & Fly', en: 'Hike & fly' }, short: { de: 'Hike & Fly', en: 'Hike & fly' }, hint: { de: 'Zu Fuß zum Startplatz', en: 'Walk up to launch' }, color: '--cat-aqua', icon: 'peak', summit: true, legs: true, places: ['peak', 'resort'] },
      { key: 'skifly', label: { de: 'Skitour & Fly', en: 'Ski tour & fly' }, short: { de: 'Ski & Fly', en: 'Ski & fly' }, hint: { de: 'Mit Tourenski zum Startplatz', en: 'Ski touring up to launch' }, color: '--tour', icon: 'skier', summit: true, legs: true, places: ['peak', 'resort'] },
      { key: 'speedfly', label: { de: 'Speedflying', en: 'Speed flying' }, hint: { de: 'auch Speedriding', en: 'also speed riding' }, color: '--cat-magenta', icon: 'glider', assisted: true, places: ['peak', 'resort'] },
      { key: 'hanggliding', label: { de: 'Drachenfliegen', en: 'Hang gliding' }, color: '--cat-yellow', icon: 'glider', assisted: true, places: ['peak', 'resort'] },
      { key: 'paramotor', label: { de: 'Motorschirm', en: 'Paramotor' }, color: '--cat-blue', icon: 'glider', assisted: true },
      { key: 'skydive', label: { de: 'Fallschirm & Wingsuit', en: 'Skydiving & wingsuit' }, short: { de: 'Fallschirm', en: 'Skydive' }, color: '--sport-other', icon: 'glider', assisted: true },
    ],
    fields: [
      { key: 'launch', kind: 'text', max: 200, label: { de: 'Startplatz', en: 'Launch' } },
      { key: 'landing', kind: 'text', max: 200, label: { de: 'Landeplatz', en: 'Landing' } },
      { key: 'glider', kind: 'text', max: 200, label: { de: 'Schirm', en: 'Glider' } },
      { key: 'flights', kind: 'int', min: 1, max: 50, label: { de: 'Flüge', en: 'Flights' } },
      { key: 'airtime_min', kind: 'int', min: 0, max: 1440, label: { de: 'Flugzeit (min)', en: 'Airtime (min)' } },
      { key: 'max_alt_m', kind: 'int', min: 0, max: 9000, label: { de: 'Max. Höhe (m)', en: 'Max altitude (m)' } },
      { key: 'xc_km', kind: 'num', min: 0, max: 1000, label: { de: 'Strecke XC (km)', en: 'XC distance (km)' } },
      { key: 'pass', kind: 'text', max: 200, label: { de: 'Liftkarte / Pass', en: 'Lift pass' }, placeholder: { de: 'FTT, Bergbahn-Ticket …', en: 'FTT, lift ticket …' } },
    ],
    placeholders: { conditions: 'Thermik, Wind, ruhig …', weather: 'Sonne, Basis 2800 m …' },
  },
  {
    key: 'hiking',
    label: { de: 'Wandern & Bergsteigen', en: 'Hiking & mountaineering' },
    short: { de: 'Wandern', en: 'Hiking' },
    color: '--sport-hiking',
    icon: 'boot',
    types: [
      { key: 'hike', label: { de: 'Wanderung', en: 'Hike' }, color: '--cat-aqua', icon: 'boot', summit: true, places: ['peak'] },
      { key: 'walk', label: { de: 'Spaziergang', en: 'Walk' }, color: '--sport-other', icon: 'boot' },
      { key: 'mountaineering', label: { de: 'Hochtour', en: 'Alpine tour' }, color: '--cat-blue', icon: 'peak', summit: true, places: ['peak'] },
      { key: 'via_ferrata', label: { de: 'Klettersteig', en: 'Via ferrata' }, color: '--cat-violet', icon: 'climb', summit: true, places: ['peak'] },
      { key: 'snowshoe', label: { de: 'Schneeschuh', en: 'Snowshoe' }, color: '--cat-yellow', icon: 'snow', summit: true, places: ['peak'] },
    ],
    fields: [
      { key: 'summit', kind: 'text', max: 200, label: { de: 'Gipfel', en: 'Summit' } },
      { key: 'grade', kind: 'text', max: 40, label: { de: 'Schwierigkeit', en: 'Grade' }, placeholder: { de: 'T3, C, PD …', en: 'T3, C, PD …' } },
      { key: 'pass', kind: 'text', max: 200, label: { de: 'Liftkarte / Pass', en: 'Lift pass' }, placeholder: { de: 'FTT, Bergbahn-Ticket …', en: 'FTT, lift ticket …' } },
    ],
  },
  {
    key: 'running',
    label: { de: 'Laufen', en: 'Running' },
    color: '--sport-running',
    icon: 'run',
    types: [
      { key: 'trail', label: { de: 'Trailrun', en: 'Trail run' }, color: '--cat-magenta', icon: 'run', summit: true, places: ['peak'] },
      { key: 'road', label: { de: 'Straßenlauf', en: 'Road run' }, short: { de: 'Lauf', en: 'Run' }, color: '--cat-blue', icon: 'run' },
      { key: 'track', label: { de: 'Bahn', en: 'Track' }, color: '--cat-yellow', icon: 'run' },
    ],
    fields: [
      { key: 'event', kind: 'text', max: 200, label: { de: 'Wettkampf', en: 'Race' }, placeholder: { de: 'z. B. Zugspitz Ultratrail', en: 'e.g. Zugspitz Ultratrail' } },
    ],
  },
  {
    key: 'bike',
    label: { de: 'Radfahren', en: 'Cycling' },
    color: '--sport-bike',
    icon: 'bike',
    types: [
      { key: 'mtb', label: { de: 'Mountainbike', en: 'Mountain bike' }, short: { de: 'MTB', en: 'MTB' }, color: '--cat-yellow', icon: 'bike', places: ['peak'] },
      { key: 'road', label: { de: 'Rennrad', en: 'Road bike' }, color: '--cat-blue', icon: 'bike' },
      { key: 'gravel', label: { de: 'Gravel', en: 'Gravel' }, color: '--cat-aqua', icon: 'bike' },
      { key: 'ebike', label: { de: 'E-Bike', en: 'E-bike' }, color: '--cat-violet', icon: 'bike' },
      { key: 'emtb', label: { de: 'E-Mountainbike', en: 'E-mountain bike' }, short: { de: 'E-MTB', en: 'E-MTB' }, color: '--cat-magenta', icon: 'bike', places: ['peak'] },
      { key: 'downhill', label: { de: 'Bikepark & Downhill', en: 'Bike park & downhill' }, short: { de: 'Downhill', en: 'Downhill' }, hint: { de: 'mit Lift oder Shuttle', en: 'lift or shuttle' }, color: '--tour', icon: 'lift', assisted: true, places: ['resort'] },
      { key: 'cyclocross', label: { de: 'Cyclocross', en: 'Cyclocross' }, color: '--resort', icon: 'bike' },
      { key: 'commute', label: { de: 'Alltag & Pendeln', en: 'Commute' }, short: { de: 'Pendeln', en: 'Commute' }, color: '--sport-other', icon: 'bike' },
      { key: 'handcycle', label: { de: 'Handbike', en: 'Handcycle' }, color: '--cat-aqua', icon: 'bike' },
      { key: 'bikepacking', label: { de: 'Bikepacking', en: 'Bikepacking' }, hint: { de: 'Mehrtägig mit Gepäck am Rad', en: 'Multi-day, bags on the bike' }, color: '--tour', icon: 'bike', places: ['peak'] },
    ],
    fields: [
      { key: 'pass', kind: 'text', max: 200, types: ['downhill'], label: { de: 'Liftkarte / Pass', en: 'Lift pass' }, placeholder: { de: 'FTT, Bikepark-Karte …', en: 'FTT, bike park pass …' } },
      // what was paid on the day: a lift ticket at a bike park, or the bike
      // ticket an FTT resort charges for the bike on top of the pass
      // bikepacking (1.2.7): one activity per day of the trip
      { key: 'route', kind: 'text', max: 200, types: ['bikepacking'], label: { de: 'Route / Trip', en: 'Route / trip' }, placeholder: { de: 'z. B. Tuscany Trail', en: 'e.g. Tuscany Trail' } },
      { key: 'stage', kind: 'int', min: 1, max: 365, types: ['bikepacking'], label: { de: 'Etappe / Tag Nr.', en: 'Stage / day no.' } },
      { key: 'overnight', kind: 'select', options: ['tent', 'bivvy', 'hut', 'hotel', 'home'], types: ['bikepacking'], label: { de: 'Übernachtung', en: 'Overnight' },
        optionLabels: { tent: { de: 'Zelt', en: 'Tent' }, bivvy: { de: 'Biwak', en: 'Bivvy' }, hut: { de: 'Hütte', en: 'Hut' }, hotel: { de: 'Pension / Hotel', en: 'B&B / hotel' }, home: { de: 'Zuhause / Ende', en: 'Home / end' } } },
      { key: 'load_kg', kind: 'num', min: 0, max: 100, types: ['bikepacking'], label: { de: 'Gepäck (kg)', en: 'Luggage (kg)' } },
      { key: 'bike_ticket', kind: 'text', max: 100, types: ['downhill'], label: { de: 'Lift- / Bike-Ticket', en: 'Lift / bike ticket' }, placeholder: { de: 'z. B. 39€ Tageskarte, 25€ Bike-Ticket', en: 'e.g. 39€ day ticket, 25€ bike ticket' } },
    ],
  },
  {
    key: 'climbing',
    label: { de: 'Klettern', en: 'Climbing' },
    color: '--sport-climbing',
    icon: 'climb',
    types: [
      { key: 'sport', label: { de: 'Sportklettern', en: 'Sport climbing' }, color: '--cat-magenta', icon: 'climb' },
      { key: 'alpine', label: { de: 'Alpinklettern', en: 'Alpine climbing' }, color: '--cat-blue', icon: 'peak', summit: true, places: ['peak'] },
      { key: 'boulder', label: { de: 'Bouldern', en: 'Bouldering' }, color: '--cat-yellow', icon: 'climb' },
      { key: 'ice', label: { de: 'Eisklettern', en: 'Ice climbing' }, color: '--cat-aqua', icon: 'snow' },
      { key: 'trad', label: { de: 'Clean / Trad', en: 'Trad climbing' }, color: '--cat-violet', icon: 'climb' },
      { key: 'indoor', label: { de: 'Kletterhalle', en: 'Climbing gym' }, color: '--sport-other', icon: 'climb' },
    ],
    fields: [
      { key: 'route', kind: 'text', max: 200, label: { de: 'Route', en: 'Route' } },
      { key: 'grade', kind: 'text', max: 40, label: { de: 'Grad', en: 'Grade' }, placeholder: { de: '6a, VII-, WI4 …', en: '6a, 5.11a, WI4 …' } },
    ],
  },
  {
    key: 'water',
    label: { de: 'Wassersport', en: 'Water sports' },
    color: '--sport-water',
    icon: 'wave',
    types: [
      { key: 'swim', label: { de: 'Schwimmen (See, Meer)', en: 'Open-water swim' }, short: { de: 'Schwimmen', en: 'Swim' }, color: '--cat-blue', icon: 'wave' },
      { key: 'pool', label: { de: 'Schwimmbad', en: 'Pool swim' }, color: '--sport-other', icon: 'wave' },
      { key: 'sup', label: { de: 'Stand-up-Paddling', en: 'Stand-up paddling' }, short: { de: 'SUP', en: 'SUP' }, color: '--cat-aqua', icon: 'wave' },
      { key: 'kayak', label: { de: 'Kajak', en: 'Kayak' }, color: '--cat-yellow', icon: 'wave' },
      { key: 'canoe', label: { de: 'Kanu', en: 'Canoe' }, color: '--tour', icon: 'wave' },
      { key: 'whitewater', label: { de: 'Wildwasser & Rafting', en: 'Whitewater & rafting' }, short: { de: 'Wildwasser', en: 'Whitewater' }, color: '--cat-magenta', icon: 'wave' },
      { key: 'packraft', label: { de: 'Packrafting', en: 'Packrafting' }, hint: { de: 'Zu Fuß oder mit dem Rad zum Fluss, das Boot im Rucksack', en: 'Walk or ride in, the boat in the pack' }, color: '--cat-blue', icon: 'wave' },
      { key: 'rowing', label: { de: 'Rudern', en: 'Rowing' }, color: '--cat-violet', icon: 'wave' },
      { key: 'sail', label: { de: 'Segeln', en: 'Sailing' }, color: '--resort', icon: 'wave' },
      { key: 'windsurf', label: { de: 'Windsurfen', en: 'Windsurfing' }, color: '--cat-aqua', icon: 'wave' },
      { key: 'kitesurf', label: { de: 'Kitesurfen', en: 'Kitesurfing' }, color: '--cat-magenta', icon: 'wave' },
      { key: 'wingfoil', label: { de: 'Wingfoilen', en: 'Wing foiling' }, color: '--cat-violet', icon: 'wave' },
      { key: 'wakeboard', label: { de: 'Wakeboard & Wasserski', en: 'Wakeboard & water ski' }, short: { de: 'Wakeboard', en: 'Wakeboard' }, color: '--cat-yellow', icon: 'wave', assisted: true },
    ],
    fields: [
      { key: 'spot', kind: 'text', max: 200, label: { de: 'Spot / Gewässer', en: 'Spot / water' } },
      // river trips: how much water there was (either or both), and where in and out
      { key: 'flow_m3s', kind: 'num', min: 0, max: 50000, types: RIVER, label: { de: 'Durchfluss (m³/s)', en: 'Flow (m³/s)' } },
      { key: 'gauge_cm', kind: 'int', min: -1000, max: 5000, types: RIVER, label: { de: 'Pegel (cm)', en: 'Gauge (cm)' } },
      { key: 'put_in', kind: 'point', types: RIVER, label: { de: 'Einstieg', en: 'Put-in' } },
      { key: 'take_out', kind: 'point', types: RIVER, label: { de: 'Ausstieg', en: 'Take-out' } },
      // the river's difficulty (all river types since 1.2.8); packrafting (1.2.7) also the way in
      { key: 'ww_grade', kind: 'select', options: ['I', 'II', 'III', 'IV', 'V', 'VI'], types: RIVER, label: { de: 'Wildwasser (WW)', en: 'Whitewater class' } },
      { key: 'approach', kind: 'select', options: ['foot', 'bike', 'car', 'none'], types: ['packraft'], label: { de: 'Zustieg', en: 'Approach' },
        optionLabels: { foot: { de: 'Zu Fuß', en: 'On foot' }, bike: { de: 'Mit dem Rad', en: 'By bike' }, car: { de: 'Mit dem Auto', en: 'By car' }, none: { de: 'Keiner', en: 'None' } } },
      { key: 'approach_km', kind: 'num', min: 0, max: 500, types: ['packraft'], label: { de: 'Zustieg (km)', en: 'Approach (km)' } },
      { key: 'boat', kind: 'text', max: 100, types: ['packraft'], label: { de: 'Boot', en: 'Boat' }, placeholder: { de: 'z. B. Alpacka Gnarwhal', en: 'e.g. Alpacka Gnarwhal' } },
    ],
  },
  {
    // 1.2.1: a sport of its own (was water:surf)
    key: 'surfing',
    label: { de: 'Surfen', en: 'Surfing' },
    color: '--sport-surfing',
    icon: 'surf',
    types: [
      { key: 'surf', label: { de: 'Wellenreiten', en: 'Wave surfing' }, hint: { de: 'Shortboard, Longboard, Softtop', en: 'Shortboard, longboard, soft-top' }, color: '--cat-blue', icon: 'surf' },
      { key: 'bodyboard', label: { de: 'Bodyboard & Bodysurf', en: 'Bodyboard & bodysurf' }, short: { de: 'Bodyboard', en: 'Bodyboard' }, color: '--cat-yellow', icon: 'surf' },
      { key: 'foil', label: { de: 'Foilen', en: 'Foiling' }, hint: { de: 'Prone, Pump, SUP-Foil, E-Foil', en: 'Prone, pump, SUP foil, e-foil' }, color: '--cat-violet', icon: 'surf' },
      { key: 'river', label: { de: 'Flusswelle', en: 'River surfing' }, hint: { de: 'z. B. Eisbach', en: 'e.g. a standing river wave' }, color: '--cat-aqua', icon: 'surf' },
      { key: 'wavepool', label: { de: 'Surfpark & Wellenbecken', en: 'Surf park & wave pool' }, short: { de: 'Surfpark', en: 'Surf park' }, color: '--cat-magenta', icon: 'surf' },
    ],
    fields: [
      { key: 'spot', kind: 'text', max: 200, label: { de: 'Spot / Break', en: 'Spot / break' } },
      { key: 'break', kind: 'select', options: ['beach', 'reef', 'point', 'rivermouth'], types: SEA_SURF, label: { de: 'Brandung', en: 'Break' },
        optionLabels: { beach: { de: 'Beachbreak', en: 'Beach break' }, reef: { de: 'Riffbreak', en: 'Reef break' }, point: { de: 'Pointbreak', en: 'Point break' }, rivermouth: { de: 'Flussmündung', en: 'River mouth' } } },
      { key: 'wave_m', kind: 'num', min: 0, max: 30, label: { de: 'Wellenhöhe (m)', en: 'Wave height (m)' } },
      { key: 'period_s', kind: 'int', min: 1, max: 30, types: SEA_SURF, label: { de: 'Periode (s)', en: 'Swell period (s)' } },
      { key: 'wind', kind: 'select', options: ['glassy', 'offshore', 'cross', 'onshore'], types: SEA_SURF, label: { de: 'Wind', en: 'Wind' },
        optionLabels: { glassy: { de: 'Glassy / kein Wind', en: 'Glassy / no wind' }, offshore: { de: 'Ablandig (offshore)', en: 'Offshore' }, cross: { de: 'Sideshore', en: 'Cross-shore' }, onshore: { de: 'Auflandig (onshore)', en: 'Onshore' } } },
      { key: 'tide', kind: 'select', options: ['low', 'rising', 'high', 'falling'], types: SEA_SURF, label: { de: 'Gezeiten', en: 'Tide' },
        optionLabels: { low: { de: 'Niedrigwasser', en: 'Low' }, rising: { de: 'Auflaufend', en: 'Rising' }, high: { de: 'Hochwasser', en: 'High' }, falling: { de: 'Ablaufend', en: 'Falling' } } },
      // a river wave works at a certain flow / gauge
      { key: 'flow_m3s', kind: 'num', min: 0, max: 50000, types: ['river'], label: { de: 'Durchfluss (m³/s)', en: 'Flow (m³/s)' } },
      { key: 'gauge_cm', kind: 'int', min: -1000, max: 5000, types: ['river'], label: { de: 'Pegel (cm)', en: 'Gauge (cm)' } },
      { key: 'waves', kind: 'int', min: 0, max: 500, label: { de: 'Wellen gesurft', en: 'Waves ridden' } },
      { key: 'board', kind: 'text', max: 100, label: { de: 'Board', en: 'Board' }, placeholder: { de: 'z. B. 6\'2 Shortboard, 9\'0 Longboard', en: 'e.g. 6\'2 shortboard, 9\'0 longboard' } },
      { key: 'water_temp_c', kind: 'num', min: -2, max: 40, label: { de: 'Wassertemperatur (°C)', en: 'Water temperature (°C)' } },
      { key: 'wetsuit', kind: 'text', max: 60, label: { de: 'Neopren', en: 'Wetsuit' }, placeholder: { de: 'z. B. 4/3, Shorty, Boardshorts', en: 'e.g. 4/3, shorty, boardshorts' } },
    ],
  },
  {
    // 1.2.1: a sport of its own (was water:dive, now diving:scuba)
    key: 'diving',
    label: { de: 'Tauchen', en: 'Diving' },
    color: '--sport-diving',
    icon: 'mask',
    types: [
      { key: 'scuba', label: { de: 'Gerätetauchen', en: 'Scuba diving' }, short: { de: 'Tauchen', en: 'Scuba' }, color: '--cat-blue', icon: 'mask' },
      { key: 'freedive', label: { de: 'Apnoetauchen', en: 'Freediving' }, short: { de: 'Apnoe', en: 'Freedive' }, color: '--cat-aqua', icon: 'mask' },
      { key: 'snorkel', label: { de: 'Schnorcheln', en: 'Snorkelling' }, color: '--cat-yellow', icon: 'mask' },
    ],
    fields: [
      { key: 'site', kind: 'text', max: 200, label: { de: 'Tauchplatz', en: 'Dive site' } },
      { key: 'dive_no', kind: 'int', min: 1, max: 100000, types: ['scuba'], label: { de: 'Tauchgang Nr.', en: 'Dive no.' } },
      { key: 'max_depth_m', kind: 'num', min: 0, max: 350, types: ['scuba', 'freedive'], label: { de: 'Max. Tiefe (m)', en: 'Max depth (m)' } },
      { key: 'avg_depth_m', kind: 'num', min: 0, max: 350, types: ['scuba'], label: { de: 'Ø Tiefe (m)', en: 'Avg depth (m)' } },
      { key: 'discipline', kind: 'select', options: ['CWT', 'CWTB', 'CNF', 'FIM', 'VWT', 'STA', 'DYN', 'DYNB', 'DNF'], types: ['freedive'], label: { de: 'Disziplin', en: 'Discipline' } },
      { key: 'breath_hold_s', kind: 'int', min: 0, max: 1200, types: ['freedive'], label: { de: 'Längste Apnoe (s)', en: 'Longest breath-hold (s)' } },
      { key: 'water_temp_c', kind: 'num', min: -2, max: 40, label: { de: 'Wassertemperatur (°C)', en: 'Water temperature (°C)' } },
      { key: 'visibility_m', kind: 'int', min: 0, max: 100, label: { de: 'Sicht (m)', en: 'Visibility (m)' } },
      { key: 'entry', kind: 'select', options: ['shore', 'boat'], label: { de: 'Einstieg', en: 'Entry' },
        optionLabels: { shore: { de: 'Vom Ufer', en: 'Shore' }, boat: { de: 'Vom Boot', en: 'Boat' } } },
      { key: 'dive_kind', kind: 'multi', options: ['reef', 'wall', 'wreck', 'cave', 'lake', 'drift', 'night', 'ice', 'deep', 'training'], types: ['scuba', 'freedive'], label: { de: 'Art', en: 'Kind' },
        optionLabels: { reef: { de: 'Riff', en: 'Reef' }, wall: { de: 'Steilwand', en: 'Wall' }, wreck: { de: 'Wrack', en: 'Wreck' }, cave: { de: 'Höhle', en: 'Cave' }, lake: { de: 'See', en: 'Lake' }, drift: { de: 'Strömung', en: 'Drift' }, night: { de: 'Nacht', en: 'Night' }, ice: { de: 'Eis', en: 'Ice' }, deep: { de: 'Tief', en: 'Deep' }, training: { de: 'Ausbildung', en: 'Training' } } },
      { key: 'gas', kind: 'select', options: ['air', 'nitrox', 'trimix', 'ccr'], types: ['scuba'], label: { de: 'Gas', en: 'Gas' },
        optionLabels: { air: { de: 'Luft', en: 'Air' }, nitrox: { de: 'Nitrox', en: 'Nitrox' }, trimix: { de: 'Trimix', en: 'Trimix' }, ccr: { de: 'Rebreather (CCR)', en: 'Rebreather (CCR)' } } },
      { key: 'o2_pct', kind: 'int', min: 21, max: 100, types: ['scuba'], showIf: { gas: 'nitrox' }, label: { de: 'O₂-Anteil (%)', en: 'O₂ (%)' } },
      { key: 'tank_l', kind: 'num', min: 0, max: 50, types: ['scuba'], label: { de: 'Flasche (l)', en: 'Cylinder (l)' } },
      { key: 'bar_start', kind: 'int', min: 0, max: 350, types: ['scuba'], label: { de: 'Druck Beginn (bar)', en: 'Start pressure (bar)' } },
      { key: 'bar_end', kind: 'int', min: 0, max: 350, types: ['scuba'], label: { de: 'Druck Ende (bar)', en: 'End pressure (bar)' } },
      { key: 'weight_kg', kind: 'num', min: 0, max: 40, types: ['scuba', 'freedive'], label: { de: 'Blei (kg)', en: 'Weights (kg)' } },
      { key: 'suit', kind: 'select', options: ['none', 'shorty', 'wet', 'semidry', 'dry'], label: { de: 'Anzug', en: 'Suit' },
        optionLabels: { none: { de: 'Keiner', en: 'None' }, shorty: { de: 'Shorty', en: 'Shorty' }, wet: { de: 'Nassanzug', en: 'Wetsuit' }, semidry: { de: 'Halbtrocken', en: 'Semi-dry' }, dry: { de: 'Trockenanzug', en: 'Drysuit' } } },
      { key: 'center', kind: 'text', max: 200, types: ['scuba', 'freedive'], label: { de: 'Basis / Center', en: 'Dive centre' } },
    ],
  },
  {
    key: 'fitness',
    label: { de: 'Fitness & Indoor', en: 'Fitness & indoor' },
    short: { de: 'Fitness', en: 'Fitness' },
    color: '--sport-fitness',
    icon: 'dumbbell',
    indoor: true, // Strava imports of these start as "don't import"
    types: [
      { key: 'workout', label: { de: 'Training', en: 'Workout' }, color: '--cat-blue', icon: 'dumbbell' },
      { key: 'strength', label: { de: 'Krafttraining', en: 'Strength training' }, short: { de: 'Kraft', en: 'Strength' }, color: '--cat-violet', icon: 'dumbbell' },
      { key: 'hiit', label: { de: 'HIIT & Crossfit', en: 'HIIT & CrossFit' }, short: { de: 'HIIT', en: 'HIIT' }, color: '--cat-magenta', icon: 'flame' },
      { key: 'cardio', label: { de: 'Cardio-Geräte', en: 'Cardio machines' }, hint: { de: 'Crosstrainer, Stepper …', en: 'Elliptical, stair stepper …' }, color: '--cat-yellow', icon: 'heart' },
      { key: 'indoor_bike', label: { de: 'Indoor-Rad', en: 'Indoor cycling' }, hint: { de: 'Rolle, Spinning, Zwift', en: 'Trainer, spinning, Zwift' }, color: '--cat-aqua', icon: 'bike' },
      { key: 'treadmill', label: { de: 'Laufband', en: 'Treadmill' }, color: '--tour', icon: 'run' },
      { key: 'indoor_row', label: { de: 'Rudergerät', en: 'Indoor rowing' }, color: '--resort', icon: 'wave' },
      { key: 'yoga', label: { de: 'Yoga & Mobility', en: 'Yoga & mobility' }, short: { de: 'Yoga', en: 'Yoga' }, hint: { de: 'auch Pilates, Dehnen', en: 'also Pilates, stretching' }, color: '--cat-aqua', icon: 'heart' },
      { key: 'dance', label: { de: 'Tanzen', en: 'Dance' }, color: '--cat-magenta', icon: 'heart' },
    ],
    fields: [],
  },
  {
    key: 'other',
    label: { de: 'Sonstiges', en: 'Other' },
    color: '--sport-other',
    icon: 'mountain',
    types: [
      { key: 'other', label: { de: 'Sonstiges', en: 'Other' }, color: '--sport-other', icon: 'mountain' },
      { key: 'skate', label: { de: 'Inline & Skateboard', en: 'Inline & skateboard' }, short: { de: 'Skaten', en: 'Skating' }, color: '--cat-yellow', icon: 'speed' },
      { key: 'ice_skate', label: { de: 'Eislaufen', en: 'Ice skating' }, color: '--cat-aqua', icon: 'snow' },
      { key: 'sled', label: { de: 'Rodeln & Wintersport', en: 'Sledding & winter sports' }, short: { de: 'Rodeln', en: 'Sledding' }, color: '--cat-blue', icon: 'snow', places: ['resort'] },
      { key: 'horse', label: { de: 'Reiten', en: 'Horse riding' }, color: '--tour', icon: 'mountain' },
      { key: 'golf', label: { de: 'Golf', en: 'Golf' }, hint: { de: 'auch Discgolf', en: 'also disc golf' }, color: '--cat-aqua', icon: 'pin' },
      { key: 'racket', label: { de: 'Rückschlagsport', en: 'Racket sports' }, hint: { de: 'Tennis, Padel, Badminton …', en: 'Tennis, padel, badminton …' }, color: '--cat-magenta', icon: 'speed' },
      { key: 'team', label: { de: 'Teamsport', en: 'Team sports' }, hint: { de: 'Fußball, Volleyball, Hockey …', en: 'Football, volleyball, hockey …' }, color: '--cat-violet', icon: 'users' },
      { key: 'motor', label: { de: 'Motorsport & Boot', en: 'Motor sports & boating' }, short: { de: 'Motor', en: 'Motor' }, hint: { de: 'Motorrad, Quad, Skidoo, Motorboot', en: 'Motorbike, ATV, snowmobile, boat' }, color: '--sport-other', icon: 'route', assisted: true },
      { key: 'hunt_fish', label: { de: 'Jagen & Angeln', en: 'Hunting & fishing' }, color: '--sport-other', icon: 'mountain' },
      { key: 'wheelchair', label: { de: 'Rollstuhl', en: 'Wheelchair' }, color: '--cat-blue', icon: 'route' },
      { key: 'multisport', label: { de: 'Triathlon & Multisport', en: 'Triathlon & multisport' }, short: { de: 'Multisport', en: 'Multisport' }, color: '--cat-yellow', icon: 'route' },
    ],
    fields: [],
  },
];
  // Skitour & Fly gets the ski tour's summit, ascent aspect and avalanche
  // fields (copied, so the long option lists live in one place)
  const ski = list.find((s) => s.key === 'ski');
  const fly = list.find((s) => s.key === 'paragliding');
  for (const key of ['summit', 'aspect_up', 'avy', 'avy_problems', 'alarm']) {
    fly.fields.push({ ...ski.fields.find((f) => f.key === key), types: SKI_FLY });
  }
  return list;
}));
