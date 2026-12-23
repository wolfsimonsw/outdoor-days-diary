// Tourenbuch fields (sports.js, ski tour + splitboard): summit, outcome,
// aspects, avalanche problems and warning signs (multi-choice, "a,b").
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-tour-'));
const store = require('../src/days-store');

const tour = (details, type = 'tour') => store.normalizeActivity({ sport: 'ski', type, details }).details;

test('tour fields are kept, multi-choice ones in options order', () => {
  assert.deepStrictEqual(tour({
    summit: 'Lampsenspitze', outcome: 'turned', turn_reason: 'Triebschnee', aspect_up: 'NE', aspect_down: 'N',
    avy: '3', avy_problems: 'persistent,wind_slab', alarm: ['cracks', 'whumpf'],
  }), {
    summit: 'Lampsenspitze', outcome: 'turned', turn_reason: 'Triebschnee', aspect_up: 'NE', aspect_down: 'N',
    avy: '3', avy_problems: 'wind_slab,persistent', alarm: 'whumpf,cracks',
  });
  assert.strictEqual(tour({ avy_problems: 'gliding' }, 'splitboard').avy_problems, 'gliding');
  assert.deepStrictEqual(tour({ avy_problems: '', alarm: [] }), {});
});

test('unknown choices are refused, resort days get no tour fields', () => {
  assert.throws(() => tour({ avy_problems: 'wind_slab,yeti' }), /avy_problems must be from/);
  assert.throws(() => tour({ aspect_up: 'NNE' }), /aspect_up must be one of/);
  assert.throws(() => tour({ outcome: 'maybe' }), /outcome must be one of/);
  const resort = store.normalizeActivity({ sport: 'ski', type: 'resort', details: { summit: 'X', avy_problems: 'wet', pass: 'FTT' } }).details;
  assert.deepStrictEqual(resort, { pass: 'FTT' });
});

test('bulk edit: chosen fields on many tours, all or nothing', () => {
  const { db } = require('../src/db');
  const uid = db.prepare("INSERT INTO users (username, password_hash) VALUES ('bulk', 'x')").run().lastInsertRowid;
  const mk = (type, details) => {
    const day = store.createDay(uid, store.normalizeDay({ date: '2026-03-01' }), [store.normalizeActivity({ sport: 'ski', type, details })]);
    return db.prepare('SELECT id FROM activities WHERE day_id = ?').get(day).id;
  };
  const a = mk('tour', { summit: 'Pirchkogel', avy: '3', alarm: 'none' });
  const b = mk('splitboard', { summit: 'Zischgeles' });
  const resort = mk('resort', { pass: 'FTT' });
  const det = (id) => JSON.parse(db.prepare('SELECT details FROM activities WHERE id = ?').get(id).details);

  assert.strictEqual(store.bulkSetDetails(uid, [a, b], { aspect_up: 'NE', avy_problems: ['persistent', 'wind_slab'], alarm: '' }), 2);
  assert.deepStrictEqual(det(a), { summit: 'Pirchkogel', aspect_up: 'NE', avy: '3', avy_problems: 'wind_slab,persistent' });
  assert.deepStrictEqual(det(b), { summit: 'Zischgeles', aspect_up: 'NE', avy_problems: 'wind_slab,persistent' });

  // a resort day has no tour fields, a bad value is refused: nothing changes
  assert.throws(() => store.bulkSetDetails(uid, [a, resort], { aspect_up: 'S' }), /aspect_up is no field of ski\/resort/);
  assert.throws(() => store.bulkSetDetails(uid, [a, b], { aspect_up: 'S', avy: '9' }), /avy must be one of/);
  assert.strictEqual(det(a).aspect_up, 'NE');
  assert.throws(() => store.bulkSetDetails(uid + 1, [a], { avy: '2' }), /not found/);

  // an older stored value that fits no choice doesn't block other fields
  db.prepare('UPDATE activities SET details = ? WHERE id = ?').run(JSON.stringify({ summit: 'Sonnenspitze', avy: 'mäßig', aspect_down: 'Nordost' }), b);
  assert.strictEqual(store.bulkSetDetails(uid, [a, b], { outcome: 'summit' }), 2);
  assert.deepStrictEqual(det(b), { summit: 'Sonnenspitze', avy: 'mäßig', aspect_down: 'Nordost', outcome: 'summit' });
  assert.strictEqual(det(a).outcome, 'summit');
  assert.strictEqual(det(a).aspect_up, 'NE');
});
