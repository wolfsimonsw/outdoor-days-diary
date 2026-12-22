// Days with activities on a fresh database (its own temp DATA_DIR).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-store-'));
const { db } = require('../src/db');
const store = require('../src/days-store');

const user = db.prepare("INSERT INTO users (username, password_hash) VALUES ('t', 'x')").run().lastInsertRowid;

test('a day with a ski tour and a paragliding flight', () => {
  const day = store.normalizeDay({ date: '2026-03-14', location: 'Hochfügen', squad: 'Anna, Ben' });
  assert.strictEqual(day.year, 2026);
  assert.strictEqual(day.season, '2025/26');
  const acts = [
    store.normalizeActivity({ sport: 'ski', type: 'tour', vertical_m: 1200, details: { avy: '2', pass: 'FTT' } }),
    store.normalizeActivity({ sport: 'paragliding', type: 'hikefly', details: { airtime_min: '35', xc_km: '4,5', launch: 'Pfaffenbichl' } }),
  ];
  // fields of other types/sports are dropped, numbers parsed
  assert.deepStrictEqual(acts[0].details, { avy: '2' });
  assert.deepStrictEqual(acts[1].details, { launch: 'Pfaffenbichl', airtime_min: 35, xc_km: 4.5 });
  const id = store.createDay(user, day, acts);
  const full = store.dayWithActivities(store.getDay(user, id));
  assert.deepStrictEqual(full.activities.map((a) => `${a.sport}:${a.type}`), ['ski:tour', 'paragliding:hikefly']);
  assert.strictEqual(store.listDays(user).length, 1);
});

test('invalid input is refused', () => {
  assert.throws(() => store.normalizeActivity({ sport: 'golf' }), store.InputError);
  assert.throws(() => store.normalizeActivity({ sport: 'ski', type: 'heli' }), store.InputError);
  assert.throws(() => store.normalizeActivity({ sport: 'ski', type: 'tour', details: { avy: '7' } }), store.InputError);
  assert.throws(() => store.normalizeDay({ location: 'x' }), store.InputError); // no date, year or season
});

test('undated days keep a year or a season', () => {
  assert.deepStrictEqual(
    (({ year, season }) => ({ year, season }))(store.normalizeDay({ date: null, year: 2019 })), { year: 2019, season: null },
  );
  assert.deepStrictEqual(
    (({ year, season }) => ({ year, season }))(store.normalizeDay({ date: null, season: '2018/19' })), { year: null, season: '2018/19' },
  );
});

test('a default type is chosen when none is given', () => {
  assert.strictEqual(store.normalizeActivity({ sport: 'bike' }).type, 'mtb');
});
