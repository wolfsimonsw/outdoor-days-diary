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
   shown text; showIf: { field: value } hides a field in the form unless
   the other field has that value. Labels are { de, en }.
   Type flags: assisted = its ascent is not climbed on your own (lifts,
   thermals), so it does not count as vertical; summit = the day's pin goes
   on the track's highest point; places = which suggestions from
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
  const RIVER = ['kayak', 'canoe', 'whitewater'];
  const ASPECTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
  const ASPECT_LABELS = { N: { de: 'N', en: 'N' }, NE: { de: 'NO', en: 'NE' }, E: { de: 'O', en: 'E' }, SE: { de: 'SO', en: 'SE' }, S: { de: 'S', en: 'S' }, SW: { de: 'SW', en: 'SW' }, W: { de: 'W', en: 'W' }, NW: { de: 'NW', en: 'NW' } };
  return [
  {
    key: 'ski',
    label: { de: 'Ski & Snowboard', en: 'Skiing & snowboarding' },
    short: { de: 'Ski', en: 'Skiing' },
    color: '--sport-ski',
    icon: 'skier',
    seasons: true, // statistics also by ski season (Aug 1 – Jul 31)
    types: [
      { key: 'resort', label: { de: 'Skifahren', en: 'Skiing' }, short: { de: 'Piste', en: 'Resort' }, hint: { de: 'Skigebiet, Lift', en: 'Ski resort, lifts' }, color: '--resort', icon: 'lift', assisted: true, places: ['resort'] },
      { key: 'tour', label: { de: 'Skitour', en: 'Ski tour' }, short: { de: 'Skitour', en: 'Ski tour' }, hint: { de: 'Aufstieg aus eigener Kraft', en: 'Climbing on skins' }, color: '--tour', icon: 'peak', summit: true, places: ['peak'] },
      { key: 'snowboard', label: { de: 'Snowboard', en: 'Snowboarding' }, hint: { de: 'Skigebiet, Lift', en: 'Ski resort, lifts' }, color: '--cat-yellow', icon: 'lift', assisted: true, places: ['resort'] },
      { key: 'splitboard', label: { de: 'Splitboard', en: 'Splitboarding' }, hint: { de: 'Tour mit dem Board', en: 'Touring on a board' }, color: '--cat-violet', icon: 'peak', summit: true, places: ['peak'] },
      { key: 'nordic', label: { de: 'Langlauf klassisch', en: 'Cross-country (classic)' }, short: { de: 'Langlauf', en: 'XC ski' }, color: '--cat-aqua', icon: 'skier', places: ['resort'] },
      { key: 'skate', label: { de: 'Langlauf Skating', en: 'Cross-country (skate)' }, short: { de: 'Skating', en: 'Skate ski' }, color: '--cat-magenta', icon: 'skier', places: ['resort'] },
      { key: 'rollerski', label: { de: 'Rollski', en: 'Roller skiing' }, color: '--sport-other', icon: 'skier' },
    ],
    fields: [
      // Tourenbuch (tours and splitboard tours; #/tourbook lists them)
      { key: 'summit', kind: 'text', max: 200, types: TOURS, label: { de: 'Gipfel / Ziel', en: 'Summit / goal' } },
      { key: 'outcome', kind: 'select', options: ['summit', 'turned'], types: TOURS, label: { de: 'Ziel erreicht?', en: 'Goal reached?' },
        optionLabels: { summit: { de: 'Ziel erreicht', en: 'Reached' }, turned: { de: 'Umgekehrt', en: 'Turned back' } } },
      { key: 'turn_reason', kind: 'text', max: 200, types: TOURS, showIf: { outcome: 'turned' }, label: { de: 'Umkehrgrund', en: 'Why turned back' }, placeholder: { de: 'Lawinengefahr, Wetter, Zeit …', en: 'Avalanche danger, weather, time …' } },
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
      { key: 'hikefly', label: { de: 'Hike & Fly', en: 'Hike & fly' }, short: { de: 'Hike & Fly', en: 'Hike & fly' }, hint: { de: 'Zu Fuß zum Startplatz', en: 'Walk up to launch' }, color: '--cat-aqua', icon: 'peak', summit: true, places: ['peak', 'resort'] },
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
    ],
    fields: [
      { key: 'pass', kind: 'text', max: 200, types: ['downhill'], label: { de: 'Liftkarte / Pass', en: 'Lift pass' }, placeholder: { de: 'FTT, Bikepark-Karte …', en: 'FTT, bike park pass …' } },
      // what was paid on the day: a lift ticket at a bike park, or the bike
      // ticket an FTT resort charges for the bike on top of the pass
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
      { key: 'rowing', label: { de: 'Rudern', en: 'Rowing' }, color: '--cat-violet', icon: 'wave' },
      { key: 'sail', label: { de: 'Segeln', en: 'Sailing' }, color: '--resort', icon: 'wave' },
      { key: 'windsurf', label: { de: 'Windsurfen', en: 'Windsurfing' }, color: '--cat-aqua', icon: 'wave' },
      { key: 'kitesurf', label: { de: 'Kitesurfen', en: 'Kitesurfing' }, color: '--cat-magenta', icon: 'wave' },
      { key: 'wingfoil', label: { de: 'Wingfoilen', en: 'Wing foiling' }, color: '--cat-violet', icon: 'wave' },
      { key: 'surf', label: { de: 'Wellenreiten', en: 'Surfing' }, color: '--cat-blue', icon: 'wave' },
      { key: 'wakeboard', label: { de: 'Wakeboard & Wasserski', en: 'Wakeboard & water ski' }, short: { de: 'Wakeboard', en: 'Wakeboard' }, color: '--cat-yellow', icon: 'wave', assisted: true },
      { key: 'dive', label: { de: 'Tauchen & Schnorcheln', en: 'Diving & snorkelling' }, short: { de: 'Tauchen', en: 'Diving' }, color: '--sport-other', icon: 'wave' },
    ],
    fields: [
      { key: 'spot', kind: 'text', max: 200, label: { de: 'Spot / Gewässer', en: 'Spot / water' } },
      // river trips: how much water there was (either or both), and where in and out
      { key: 'flow_m3s', kind: 'num', min: 0, max: 50000, types: RIVER, label: { de: 'Durchfluss (m³/s)', en: 'Flow (m³/s)' } },
      { key: 'gauge_cm', kind: 'int', min: -1000, max: 5000, types: RIVER, label: { de: 'Pegel (cm)', en: 'Gauge (cm)' } },
      { key: 'put_in', kind: 'point', types: RIVER, label: { de: 'Einstieg', en: 'Put-in' } },
      { key: 'take_out', kind: 'point', types: RIVER, label: { de: 'Ausstieg', en: 'Take-out' } },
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
}));
