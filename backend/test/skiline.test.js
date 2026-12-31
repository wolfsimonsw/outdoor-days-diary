// Skiline import (1.1.10): ski days from the export's items.json, one per
// date (or the user's choice),
// merged into existing days without overwriting; a second run changes
// nothing. All data here is made up.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-skiline-'));
const { db } = require('../src/db');
const store = require('../src/days-store');
const skiline = require('../src/skiline');
const { makeZip } = require('../src/xlsx-template');

const item = (date, start, end, d, extra = {}) => ({
  'item_user_item.deleted': false, 'item_item.type': 'S', 'item_item.date': date, 'item_item.disqualified': false,
  'item_item.start_time': start, 'item_item.end_time': end, 'item_item.created_at': start,
  'item_item.details': { liftTime: 1000, altimeters: 0, lifts: [], ...d },
  'item_item.external_ids': [{ type: 'SKIDATA', number: 'T-1' }], ...extra,
});
const items = [
  item('2024-01-08', '2024-01-08T08:10:00', '2024-01-08T15:20:00', { liftRides: 18, liftDistance: 21000, slopeDistance: 30000, altimeters: 7000, lifts: [{ time: '00:50', name: 'Talbahn' }] }),
  item('2024-01-09', '2024-01-09T08:30:00', '2024-01-09T15:00:00', { liftRides: 15, liftDistance: 18000, slopeDistance: 25000, altimeters: 6000, lifts: [{ time: '00:50', name: 'Talbahn' }] }),
  // the same date twice: the one with more rides wins
  item('2025-02-01', '2025-02-01T08:30:00', '2025-02-01T10:00:00', { liftRides: 4, liftDistance: 4000, slopeDistance: 2000 }, { 'item_item.external_ids': [{ type: 'DOLOMITI', number: 'T-2' }] }),
  item('2025-02-01', '2025-02-01T08:30:00', '2025-02-01T15:40:00', { liftRides: 25, liftDistance: 30000, slopeDistance: 22000, altimeters: 9000 }, { 'item_item.external_ids': [{ type: 'DOLOMITI', number: 'T-2' }] }),
  // Japan: UTC start the evening before (local 08:50 on the 15th)
  item('2023-02-15', '2023-02-14T23:50:00', '2023-02-15T10:30:00', { liftRides: 16, liftDistance: 20000, slopeDistance: 24000, lifts: [{ time: '00:50', name: 'ゴンドラ' }] }, { 'item_item.external_ids': [{ type: 'SKIDATA', number: 'T-3' }] }),
  { ...item('2024-01-10', '2024-01-10T13:00:00', '2024-01-10T13:00:00', {}), 'item_item.type': 'M' }, // a ski movie
];
const exportSrc = { kind: 'export', entries: skiline.itemEntries(items), movies: 1 };

test('export: one day per date, local times, Japan in Asia/Tokyo, movies skipped', () => {
  const days = skiline.skilineDays(exportSrc.entries);
  assert.deepStrictEqual(days.map((d) => d.date), ['2023-02-15', '2024-01-08', '2024-01-09', '2025-02-01']);
  const two = days.find((d) => d.date === '2025-02-01');
  assert.strictEqual(two.rides, 25);
  assert.strictEqual(two.options.length, 2);
  assert.strictEqual(two.choice, 1); // most rides
  assert.deepStrictEqual([two.from, two.to], ['09:30', '16:40']); // CET
  assert.strictEqual(skiline.skilineDays(exportSrc.entries, { '2025-02-01': 0 }).find((d) => d.date === '2025-02-01').rides, 4);
  assert.strictEqual(skiline.skilineDays(exportSrc.entries, { '2025-02-01': 'sum' }).find((d) => d.date === '2025-02-01').rides, 29);
  const jp = days[0];
  assert.strictEqual(jp.tz, 'Asia/Tokyo');
  assert.deepStrictEqual([jp.from, jp.to], ['08:50', '19:30']);
  assert.strictEqual(skiline.tripsOf(days).length, 3); // Japan, the two January days, February
});

test('import: new days, merge into an existing one without overwriting, a second run changes nothing', () => {
  const user = db.prepare("INSERT INTO users (username, password_hash) VALUES ('s', 'x')").run().lastInsertRowid;
  // already in the log: 8 Jan 2024 with a place and own vertical
  store.createDay(user, store.normalizeDay({ date: '2024-01-08' }), [store.normalizeActivity({ sport: 'ski', type: 'resort', location: 'Bergdorf', vertical_m: 6500 })]);
  // 1 Feb 2025 has only a ski tour: a resort activity is added
  store.createDay(user, store.normalizeDay({ date: '2025-02-01' }), [store.normalizeActivity({ sport: 'ski', type: 'tour', location: 'Hohe Spitze' })]);
  const p = skiline.preview(user, exportSrc);
  assert.deepStrictEqual(p.counts, { days: 4, new: 2, add: 1, merge: 1, nothing: 0, several: 1, ask: 2, movies: 1 }); // made-up lifts, no place yet: 2 days ask
  const jan = p.trips.find((t) => t.days.some((d) => d.date === '2024-01-08'));
  assert.strictEqual(jan.days[0].existing, 'Bergdorf');

  const done = skiline.importSkiline(user, exportSrc, { places: { '2024-01-08': 'Talgebiet', '2024-01-09': 'Talgebiet' } });
  assert.deepStrictEqual(done, { created: 2, added: 1, merged: 1, unchanged: 0, skipped: 0 });
  const days = store.listDays(user);
  assert.strictEqual(days.length, 4);
  const d8 = days.find((d) => d.date === '2024-01-08').activities[0];
  assert.strictEqual(d8.location, 'Bergdorf'); // kept
  assert.strictEqual(d8.vertical_m, 6500); // kept
  assert.deepStrictEqual([d8.time_from, d8.time_to], ['09:10', '16:20']); // filled
  assert.deepStrictEqual(d8.details, { lift_rides: 18, piste_km: 30, lift_km: 21 });
  const d9 = days.find((d) => d.date === '2024-01-09');
  assert.strictEqual(d9.source, 'skiline');
  assert.strictEqual(d9.activities[0].location, 'Talgebiet');
  assert.strictEqual(d9.activities[0].external_id, 'skiline:2024-01-09');
  assert.deepStrictEqual(days.find((d) => d.date === '2025-02-01').activities.map((a) => a.type), ['tour', 'resort']);

  // next season, the same export again: nothing doubles
  assert.deepStrictEqual(skiline.importSkiline(user, exportSrc), { created: 0, added: 0, merged: 0, unchanged: 4, skipped: 0 });
  assert.strictEqual(store.listDays(user).reduce((n, d) => n + d.activities.length, 0), 5);
  assert.strictEqual(skiline.preview(user, exportSrc).counts.nothing, 4);
});

test('the export ZIP is read (items.json in the user folder); other files are refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-skl-'));
  const zip = path.join(dir, 'export.zip');
  fs.writeFileSync(zip, makeZip([{ name: 'abc/items.json', data: Buffer.from(JSON.stringify({ 'user-items': items })) }, { name: 'abc/README.txt', data: Buffer.from('x') }]));
  const src = skiline.readSkilineFile(zip);
  assert.strictEqual(src.kind, 'export');
  assert.strictEqual(src.entries.length, 5); // the ski days, not the movie
  assert.strictEqual(src.movies, 1);
  const bad = path.join(dir, 'x.json');
  fs.writeFileSync(bad, '{"foo": 1}');
  assert.throws(() => skiline.readSkilineFile(bad), /Skiline/);
});

test('a doubled date: the chosen entry or all added up; days can be left out', () => {
  const user = db.prepare("INSERT INTO users (username, password_hash) VALUES ('c', 'x')").run().lastInsertRowid;
  assert.deepStrictEqual(skiline.importSkiline(user, exportSrc, { choices: { '2025-02-01': 'sum' }, skip: ['2023-02-15', '2024-01-09'] }), { created: 2, added: 0, merged: 0, unchanged: 0, skipped: 2 });
  const a = store.listDays(user).find((d) => d.date === '2025-02-01').activities[0];
  assert.deepStrictEqual([a.details.lift_rides, a.details.piste_km, a.details.lift_km, a.distance_m], [29, 24, 34, 24000 + 34000]);
  // the left-out days come when wanted, nothing doubles
  assert.deepStrictEqual(skiline.importSkiline(user, exportSrc), { created: 2, added: 0, merged: 0, unchanged: 2, skipped: 0 });
  assert.strictEqual(store.listDays(user).length, 4);
});

test('the ski area is suggested from the lifts, one name per trip', () => {
  const user = db.prepare("INSERT INTO users (username, password_hash) VALUES ('m', 'x')").run().lastInsertRowid;
  const lifts = (names) => names.map((name) => ({ time: '00:30', name }));
  const trip = [
    item('2024-03-04', '2024-03-04T08:00:00', '2024-03-04T15:00:00', { liftRides: 12, lifts: lifts(['Giggijochbahn', 'Silberbrunnbahn', 'Langeggbahn']) }, { 'item_item.external_ids': [{ type: 'X', number: 'T-9' }] }),
    item('2024-03-05', '2024-03-05T08:00:00', '2024-03-05T15:00:00', { liftRides: 9, lifts: lifts(['Gaislachkoglbahn I', 'Heidebahn']) }, { 'item_item.external_ids': [{ type: 'X', number: 'T-9' }] }),
  ];
  const src = { kind: 'export', entries: skiline.itemEntries(trip), movies: 0 };
  const days = skiline.preview(user, src).trips[0].days;
  assert.deepStrictEqual(days.map((d) => [d.suggest?.name, d.suggest?.sure]), [['Sölden', true], ['Sölden', true]]);
  // left out of places: the suggestion is used
  skiline.importSkiline(user, src);
  assert.deepStrictEqual(store.listDays(user).map((d) => d.activities[0].location), ['Sölden', 'Sölden']);

});

test('a day in Canada gets its times in the area\'s time zone, not the first guess', () => {
  const user = db.prepare("INSERT INTO users (username, password_hash) VALUES ('w', 'x')").run().lastInsertRowid;
  const lifts = ['Peak Express', 'Creekside Gondola', 'Big Red Express'].map((name) => ({ time: '00:30', name }));
  // 09:05–15:40 in Vancouver (PST = UTC−8)
  const src = { kind: 'export', entries: skiline.itemEntries([item('2024-02-10', '2024-02-10T17:05:00', '2024-02-10T23:40:00', { liftRides: 20, lifts })]), movies: 0 };
  assert.deepStrictEqual([src.entries[0].from, src.entries[0].to], [null, null]); // Vienna: already the next day
  const d = skiline.preview(user, src).trips[0].days[0];
  assert.deepStrictEqual([d.suggest.name, d.from, d.to, d.duration_s], ['Whistler Blackcomb', '09:05', '15:40', (6 * 60 + 35) * 60]);
  skiline.importSkiline(user, src);
  const a = store.listDays(user)[0].activities[0];
  assert.deepStrictEqual([a.location, a.time_from, a.time_to], ['Whistler Blackcomb', '09:05', '15:40']);
});
