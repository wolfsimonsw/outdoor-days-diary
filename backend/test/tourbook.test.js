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
