// Checks a set of chart colours the way the sport colours (app.css) were
// chosen: OKLab distance ×100 between every pair for normal vision and under
// simulated protanopia, deuteranopia and tritanopia (Machado et al. 2009,
// full severity), and WCAG contrast against the background.
// Targets: neighbours in stacking order (sports.js) ≥ 15 normal and ≥ 8
// colour-blind; every colour ≥ 3:1 against the cards (--surface, and
// --surface-2 in light mode).
//
//   node tools/check-palette.js dark '#151b25' ski=#338ced paragliding=#8c46d3 …
//
// Lists only the pairs below target; "floor 6-8" is acceptable when labels
// carry the meaning too (legends, direct labels).
const [, , mode, surface, ...pairs] = process.argv;
const cols = pairs.map((p) => { const [name, hex] = p.split('='); return { name, hex }; });
const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
const rgb = (hex) => [1, 3, 5].map((i) => lin(parseInt(hex.slice(i, i + 2), 16)));
const M = {
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.011820, 0.042940, 0.968881]],
  tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.303900]],
};
const mul = (m, v) => m.map((r) => Math.min(1, Math.max(0, r[0] * v[0] + r[1] * v[1] + r[2] * v[2])));
function oklab([r, g, b]) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
const dE = (a, b) => 100 * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const Y = (v) => 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2];
const contrast = (a, b) => { const [x, y] = [Y(a), Y(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const S = rgb(surface);
console.log(`== ${mode} mode, surface ${surface}`);
for (const c of cols) {
  const v = rgb(c.hex); const [L, a, b] = oklab(v);
  const ct = contrast(v, S);
  console.log(`${c.name.padEnd(12)} ${c.hex}  L=${L.toFixed(2)} C=${Math.hypot(a, b).toFixed(3)} contrast=${ct.toFixed(2)}${ct < 3 ? '  WARN <3:1' : ''}`);
}
const rows = [];
for (let i = 0; i < cols.length; i++) for (let j = i + 1; j < cols.length; j++) {
  const A = rgb(cols[i].hex); const B = rgb(cols[j].hex);
  const n = dE(oklab(A), oklab(B));
  const cvd = Object.fromEntries(Object.entries(M).map(([k, m]) => [k, dE(oklab(mul(m, A)), oklab(mul(m, B)))]));
  const worst = Math.min(...Object.values(cvd));
  const verdict = n < 15 ? 'FAIL normal<15' : worst < 6 ? 'FAIL cvd<6' : worst < 8 ? 'floor 6-8' : 'ok';
  rows.push({ pair: `${cols[i].name}/${cols[j].name}`, normal: n, ...cvd, worst, verdict });
}
rows.sort((a, b) => a.worst - b.worst);
for (const r of rows.filter((x) => x.verdict !== 'ok')) console.log(`${r.pair.padEnd(26)} normal=${r.normal.toFixed(1)} protan=${r.protan.toFixed(1)} deutan=${r.deutan.toFixed(1)} tritan=${r.tritan.toFixed(1)}  ${r.verdict}`);
console.log(`${rows.filter((x) => x.verdict === 'ok').length}/${rows.length} pairs ok`);
