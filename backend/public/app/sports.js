/* The sports an activity can be, their types and their own fields.
   One list for the browser (form, labels, colours) and the server
   (validation: require('../public/app/sports')). Keys are stored in the
   database: never rename one, only add.

   A day holds one or more activities; each has a sport and a type within
   it (ski: resort | tour). The activity's shared fields (conditions,
   vertical, distance, duration) are columns; a sport's own fields live in
   its `details` JSON. A field with `types` only applies to those types.
   Field kinds: text (max length), int (min..max), num (min..max, one
   decimal), select (options). Labels are { de, en }.
   Type flags: assisted = its ascent is not climbed on your own (lifts,
   thermals), so it does not count as vertical; summit = the day's pin goes
   on the track's highest point.
   Colours are CSS variables (checked with the dataviz palette validator,
   see app.css). */
(function (root, factory) {
  const SPORTS = factory();
  if (typeof module === 'object' && module.exports) module.exports = SPORTS;
  else root.SPORTS = SPORTS;
}(typeof self !== 'undefined' ? self : this, () => [
  {
    key: 'ski',
    label: { de: 'Ski', en: 'Skiing' },
    color: '--sport-ski',
    icon: 'skier',
    seasons: true, // statistics also by ski season (Aug 1 – Jul 31)
    types: [
      { key: 'resort', label: { de: 'Pistentag', en: 'Resort day' }, short: { de: 'Piste', en: 'Resort' }, hint: { de: 'Skigebiet, Lift', en: 'Ski resort, lifts' }, color: '--resort', icon: 'lift', assisted: true },
      { key: 'tour', label: { de: 'Skitour', en: 'Ski tour' }, short: { de: 'Skitour', en: 'Ski tour' }, hint: { de: 'Aufstieg aus eigener Kraft', en: 'Climbing on skins' }, color: '--tour', icon: 'peak', summit: true },
    ],
    fields: [
      { key: 'avy', kind: 'select', options: ['1', '2', '3', '4', '5'], types: ['tour'], label: { de: 'Lawinenwarnstufe', en: 'Avalanche danger level' } },
      { key: 'pass', kind: 'text', max: 200, types: ['resort'], label: { de: 'Liftkarte / Pass', en: 'Lift pass' }, placeholder: { de: 'FTT, Tageskarte …', en: 'FTT, day ticket …' } },
      { key: 'ticket_price', kind: 'text', max: 100, types: ['resort'], label: { de: 'Preis', en: 'Price' }, placeholder: { de: 'z. B. 62€', en: 'e.g. 62€' } },
    ],
    placeholders: { conditions: 'Powder, Groomers, Icy …', weather: 'Bluebird, Overcast, Nightskiing …' },
  },
  {
    key: 'paragliding',
    label: { de: 'Paragleiten', en: 'Paragliding' },
    color: '--sport-paragliding',
    icon: 'glider',
    types: [
      { key: 'flight', label: { de: 'Flugtag', en: 'Flying day' }, short: { de: 'Flug', en: 'Flight' }, hint: { de: 'Mit Bahn oder Auto zum Start', en: 'Lift or car to launch' }, color: '--cat-violet', icon: 'glider', assisted: true },
      { key: 'hikefly', label: { de: 'Hike & Fly', en: 'Hike & fly' }, short: { de: 'Hike & Fly', en: 'Hike & fly' }, hint: { de: 'Zu Fuß zum Startplatz', en: 'Walk up to launch' }, color: '--cat-aqua', icon: 'peak', summit: true },
    ],
    fields: [
      { key: 'launch', kind: 'text', max: 200, label: { de: 'Startplatz', en: 'Launch' } },
      { key: 'landing', kind: 'text', max: 200, label: { de: 'Landeplatz', en: 'Landing' } },
      { key: 'glider', kind: 'text', max: 200, label: { de: 'Schirm', en: 'Glider' } },
      { key: 'flights', kind: 'int', min: 1, max: 50, label: { de: 'Flüge', en: 'Flights' } },
      { key: 'airtime_min', kind: 'int', min: 0, max: 1440, label: { de: 'Flugzeit (min)', en: 'Airtime (min)' } },
      { key: 'max_alt_m', kind: 'int', min: 0, max: 9000, label: { de: 'Max. Höhe (m)', en: 'Max altitude (m)' } },
      { key: 'xc_km', kind: 'num', min: 0, max: 1000, label: { de: 'Strecke XC (km)', en: 'XC distance (km)' } },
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
      { key: 'hike', label: { de: 'Wanderung', en: 'Hike' }, color: '--cat-aqua', icon: 'boot', summit: true },
      { key: 'mountaineering', label: { de: 'Hochtour', en: 'Alpine tour' }, color: '--cat-blue', icon: 'peak', summit: true },
      { key: 'via_ferrata', label: { de: 'Klettersteig', en: 'Via ferrata' }, color: '--cat-violet', icon: 'climb', summit: true },
      { key: 'snowshoe', label: { de: 'Schneeschuh', en: 'Snowshoe' }, color: '--cat-yellow', icon: 'snow', summit: true },
      { key: 'trail_run', label: { de: 'Trailrun', en: 'Trail run' }, color: '--cat-magenta', icon: 'speed' },
    ],
    fields: [
      { key: 'summit', kind: 'text', max: 200, label: { de: 'Gipfel', en: 'Summit' } },
      { key: 'grade', kind: 'text', max: 40, label: { de: 'Schwierigkeit', en: 'Grade' }, placeholder: { de: 'T3, C, PD …', en: 'T3, C, PD …' } },
    ],
  },
  {
    key: 'bike',
    label: { de: 'Radfahren', en: 'Cycling' },
    color: '--sport-bike',
    icon: 'bike',
    types: [
      { key: 'mtb', label: { de: 'Mountainbike', en: 'Mountain bike' }, short: { de: 'MTB', en: 'MTB' }, color: '--cat-yellow', icon: 'bike' },
      { key: 'road', label: { de: 'Rennrad', en: 'Road bike' }, color: '--cat-blue', icon: 'bike' },
      { key: 'gravel', label: { de: 'Gravel', en: 'Gravel' }, color: '--cat-aqua', icon: 'bike' },
      { key: 'ebike', label: { de: 'E-Bike', en: 'E-bike' }, color: '--cat-violet', icon: 'bike' },
    ],
    fields: [],
  },
  {
    key: 'climbing',
    label: { de: 'Klettern', en: 'Climbing' },
    color: '--sport-climbing',
    icon: 'climb',
    types: [
      { key: 'sport', label: { de: 'Sportklettern', en: 'Sport climbing' }, color: '--cat-magenta', icon: 'climb' },
      { key: 'alpine', label: { de: 'Alpinklettern', en: 'Alpine climbing' }, color: '--cat-blue', icon: 'peak', summit: true },
      { key: 'boulder', label: { de: 'Bouldern', en: 'Bouldering' }, color: '--cat-yellow', icon: 'climb' },
      { key: 'ice', label: { de: 'Eisklettern', en: 'Ice climbing' }, color: '--cat-aqua', icon: 'snow' },
    ],
    fields: [
      { key: 'route', kind: 'text', max: 200, label: { de: 'Route', en: 'Route' } },
      { key: 'grade', kind: 'text', max: 40, label: { de: 'Grad', en: 'Grade' }, placeholder: { de: '6a, VII-, WI4 …', en: '6a, 5.11a, WI4 …' } },
    ],
  },
  {
    key: 'other',
    label: { de: 'Sonstiges', en: 'Other' },
    color: '--sport-other',
    icon: 'mountain',
    types: [
      { key: 'other', label: { de: 'Sonstiges', en: 'Other' }, color: '--sport-other', icon: 'mountain' },
    ],
    fields: [],
  },
]));
