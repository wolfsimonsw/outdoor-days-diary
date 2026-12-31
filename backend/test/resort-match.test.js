// Ski areas for Skiline days (1.1.12): from lift names (src/data/lifts.json,
// OpenStreetMap). Public lift names only.
const test = require('node:test');
const assert = require('node:assert');
const m = require('../src/resort-match');

test('lift names are compared by their core', () => {
  assert.strictEqual(m.liftKey('Gaislachkoglbahn I'), 'gaislachkogl');
  assert.strictEqual(m.liftKey('8er Gaislachkogl'), 'gaislachkogl');
  assert.strictEqual(m.liftKey('Giggijoch-Sesselbahn'), 'giggijoch');
});

test('lifts → ski area; unknown lifts (Japan) → no match, the import asks', () => {
  const r = m.byLifts(['Giggijochbahn', 'Gaislachkoglbahn I', 'Silberbrunnbahn', 'Langeggbahn', 'Unbekannter Lift']);
  assert.strictEqual(r.match?.name, 'Sölden');
  assert.strictEqual(r.match.lifts, 4);
  assert.deepStrictEqual(m.byLifts(['ゴンドラ', 'センターフォー']), { match: null, candidates: [] });
  assert.deepStrictEqual(m.byLifts([]), { match: null, candidates: [] });
});
