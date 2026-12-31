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

test('Japanese lift names as Skiline writes them (full-width digits, without "リフト") → the area, Japan time', () => {
  assert.strictEqual(m.liftKey('国際第１ペアリフト (No1 Pair Lift)'), m.liftKey('国際第1ペア'));
  const r = m.byLifts(['アルペンクワッド', 'グラートクワッドリフト', '兎平ペア', '黒菱第３ペア']);
  assert.strictEqual(r.match?.name, 'Hakuba Happo One'); // the smaller area, not "Hakuba Valley"
  assert.strictEqual(r.match.tz, 'Asia/Tokyo');
});

test('Canada: Whistler, in Pacific time', () => {
  const r = m.byLifts(['Peak Express', 'Creekside Gondola', 'Big Red Express', 'Harmony 6 Express']);
  assert.deepStrictEqual([r.match?.name, r.match?.tz], ['Whistler Blackcomb', 'America/Vancouver']);
});
