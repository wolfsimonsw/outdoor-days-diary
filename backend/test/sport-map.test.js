// Every sport Garmin/Suunto (FIT profile) and Strava know should land on a
// sport/type of ours that exists, and the obvious ones on the right one.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const SPORTS = require('../public/app/sports');
const { mapLabel } = require('../src/sport-map');
const { mapStravaType } = require('../src/parsers/strava');

const valid = (m) => m && SPORTS.some((s) => s.key === m.sport && s.types.some((t) => t.key === m.type));
const key = (m) => (m ? `${m.sport}:${m.type}` : null);

// FIT sport and sub_sport tables, read from the parser so they can't drift
const fitSrc = fs.readFileSync(path.join(__dirname, '../src/parsers/fit.js'), 'utf8');
const table = (name) => Object.fromEntries([...fitSrc.slice(fitSrc.indexOf(`const ${name} = {`)).split('};')[0].matchAll(/(\d+): '(\w+)'/g)].map((m) => [m[1], m[2]]));
const FIT_SPORTS = table('SPORTS');

// Strava SportType (API) – 2026
const STRAVA = ['AlpineSki', 'BackcountrySki', 'Badminton', 'Basketball', 'Canoeing', 'Cricket', 'Crossfit', 'Dance', 'EBikeRide',
  'Elliptical', 'EMountainBikeRide', 'Golf', 'GravelRide', 'Handcycle', 'HighIntensityIntervalTraining', 'Hike', 'HybridRacing',
  'IceSkate', 'InlineSkate', 'Kayaking', 'Kitesurf', 'MountainBikeRide', 'NordicSki', 'Padel', 'PhysicalTherapy', 'Pickleball',
  'Pilates', 'Racquetball', 'Ride', 'RockClimbing', 'RollerSki', 'Rowing', 'Run', 'Sail', 'Skateboard', 'Snowboard', 'Snowshoe',
  'Soccer', 'Squash', 'StairStepper', 'StandUpPaddling', 'Surfing', 'Swim', 'TableTennis', 'Tennis', 'TrailRun', 'Velomobile',
  'VirtualRide', 'VirtualRow', 'VirtualRun', 'Volleyball', 'Walk', 'WeightTraining', 'Wheelchair', 'Windsurf', 'Workout', 'Yoga'];

test('every Strava sport type maps to a type of ours', () => {
  const missing = STRAVA.filter((s) => !valid(mapStravaType(s)));
  assert.deepStrictEqual(missing, []);
  const want = {
    AlpineSki: 'ski:resort', BackcountrySki: 'ski:tour', NordicSki: 'ski:nordic', RollerSki: 'ski:rollerski', Snowboard: 'ski:snowboard',
    Hike: 'hiking:hike', Walk: 'hiking:walk', Snowshoe: 'hiking:snowshoe', Run: 'running:road', TrailRun: 'running:trail',
    Ride: 'bike:road', MountainBikeRide: 'bike:mtb', EMountainBikeRide: 'bike:emtb', EBikeRide: 'bike:ebike', GravelRide: 'bike:gravel',
    Handcycle: 'bike:handcycle', Velomobile: 'bike:road', RockClimbing: 'climbing:sport',
    Swim: 'water:swim', StandUpPaddling: 'water:sup', Kayaking: 'water:kayak', Canoeing: 'water:canoe', Rowing: 'water:rowing',
    Sail: 'water:sail', Windsurf: 'water:windsurf', Kitesurf: 'water:kitesurf', Surfing: 'surfing:surf',
    VirtualRide: 'fitness:indoor_bike', VirtualRun: 'fitness:treadmill', VirtualRow: 'fitness:indoor_row', Yoga: 'fitness:yoga',
    Pilates: 'fitness:yoga', WeightTraining: 'fitness:strength', Crossfit: 'fitness:hiit', HighIntensityIntervalTraining: 'fitness:hiit',
    Elliptical: 'fitness:cardio', StairStepper: 'fitness:cardio', Workout: 'fitness:workout', Dance: 'fitness:dance',
    IceSkate: 'other:ice_skate', InlineSkate: 'other:skate', Skateboard: 'other:skate', Golf: 'other:golf', Tennis: 'other:racket',
    Padel: 'other:racket', TableTennis: 'other:racket', Soccer: 'other:team', Volleyball: 'other:team', Wheelchair: 'other:wheelchair',
  };
  for (const [s, k] of Object.entries(want)) assert.strictEqual(key(mapStravaType(s)), k, s);
  // the export writes them with spaces, sometimes in German
  assert.strictEqual(key(mapStravaType('E-Mountain Bike Ride')), 'bike:emtb');
  assert.strictEqual(key(mapStravaType('Stand Up Paddling')), 'water:sup');
  assert.strictEqual(key(mapStravaType('Virtuelle Radfahrt')), 'fitness:indoor_bike');
  assert.strictEqual(key(mapStravaType('Skitour')), 'ski:tour');
  assert.strictEqual(key(mapStravaType('Langlauf')), 'ski:nordic');
  assert.strictEqual(key(mapStravaType('Eislaufen')), 'other:ice_skate');
  assert.strictEqual(key(mapStravaType('Schneeschuhwandern')), 'hiking:snowshoe');
});

test('FIT sports (Garmin, Suunto …) map to a type of ours', () => {
  // these say too little to guess (or are not outdoor activities at all)
  const vague = new Set(['generic', 'transition', 'water_sport', 'para_sport', 'video_gaming', 'grinding', 'shooting', 'archery', 'jumpmaster']);
  const missing = Object.values(FIT_SPORTS).filter((s) => !vague.has(s) && !valid(mapLabel(s)));
  assert.deepStrictEqual(missing, []);
  const g = (sport, sub = '') => key(mapLabel(`${sport} ${sub}`));
  assert.strictEqual(g('alpine_skiing', 'backcountry'), 'ski:tour');
  assert.strictEqual(g('alpine_skiing', 'resort'), 'ski:resort');
  assert.strictEqual(g('cross_country_skiing', 'skate_skiing'), 'ski:skate');
  assert.strictEqual(g('cross_country_skiing'), 'ski:nordic');
  assert.strictEqual(g('snowboarding', 'backcountry'), 'ski:splitboard');
  assert.strictEqual(g('flying', 'fly_paraglide'), 'paragliding:flight');
  assert.strictEqual(g('flying', 'fly_paramotor'), 'paragliding:paramotor');
  assert.strictEqual(g('flying', 'wingsuit'), 'paragliding:skydive');
  assert.strictEqual(g('running', 'trail'), 'running:trail');
  assert.strictEqual(g('running', 'treadmill'), 'fitness:treadmill');
  assert.strictEqual(g('running', 'virtual_activity'), 'fitness:treadmill');
  assert.strictEqual(g('cycling', 'mountain'), 'bike:mtb');
  assert.strictEqual(g('cycling', 'downhill'), 'bike:downhill');
  assert.strictEqual(g('cycling', 'mixed_surface'), 'bike:road');
  assert.strictEqual(g('cycling', 'indoor_cycling'), 'fitness:indoor_bike');
  assert.strictEqual(g('e_biking', 'e_bike_mountain'), 'bike:emtb');
  assert.strictEqual(g('motorcycling'), 'other:motor');
  assert.strictEqual(g('kayaking', 'whitewater'), 'water:whitewater');
  assert.strictEqual(g('swimming', 'lap_swimming'), 'water:pool');
  assert.strictEqual(g('swimming', 'open_water'), 'water:swim');
  assert.strictEqual(g('fitness_equipment', 'stair_climbing'), 'fitness:cardio');
  assert.strictEqual(g('fitness_equipment', 'indoor_walking'), 'fitness:treadmill');
  assert.strictEqual(g('training', 'strength_training'), 'fitness:strength');
  assert.strictEqual(g('rock_climbing', 'bouldering'), 'climbing:boulder');
  assert.strictEqual(g('rock_climbing', 'indoor_climbing'), 'climbing:indoor');
  assert.strictEqual(g('hiking'), 'hiking:hike');
  assert.strictEqual(g('walking', 'casual_walking'), 'hiking:walk');
});
