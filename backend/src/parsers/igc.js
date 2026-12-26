// IGC reader (FAI flight recorder format, written by every paragliding
// vario and app: XCTrack, Flyskyhy, SeeYou Navigator …). Plain text: H
// records for the header (date, glider), one B record per fix:
//   B HHMMSS DDMMmmmN DDDMMmmmE V PPPPP GGGGG
// times are UTC; GNSS altitude is used, pressure altitude when it is 0.

function coord(deg, min, hemi) {
  const v = Number(deg) + Number(min) / 60000;
  return hemi === 'S' || hemi === 'W' ? -v : v;
}

function parseIgc(buf) {
  const text = buf.toString('latin1');
  const lines = text.split(/\r?\n/);
  if (!lines.some((l) => /^B\d{6}\d{7}[NS]\d{8}[EW]/.test(l))) throw new Error('Keine IGC-Datei (keine B-Datensätze)');
  let date = null;
  let glider = null;
  let site = null;
  for (const l of lines) {
    const d = /^HFDTE(?:DATE:)?(\d{2})(\d{2})(\d{2})/.exec(l);
    if (d) date = Date.UTC(2000 + Number(d[3]) - (Number(d[3]) > 79 ? 100 : 0), Number(d[2]) - 1, Number(d[1]));
    const g = /^HFGTYGLIDERTYPE:(.*)$/i.exec(l);
    if (g && g[1].trim()) glider = g[1].trim();
    const s = /^HFSITSITE:(.*)$/i.exec(l);
    if (s && s[1].trim()) site = s[1].trim();
  }
  const points = [];
  let dayOffset = 0;
  let lastSec = null;
  for (const l of lines) {
    const m = /^B(\d{2})(\d{2})(\d{2})(\d{2})(\d{5})([NS])(\d{3})(\d{5})([EW])([AV])(-?\d{4,5})(-?\d{4,5})/.exec(l);
    if (!m) continue;
    const sec = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
    if (lastSec !== null && sec < lastSec - 3600) dayOffset += 86400; // past midnight UTC
    lastSec = sec;
    const gnss = Number(m[12]);
    const press = Number(m[11]);
    const ele = gnss !== 0 ? gnss : press !== 0 ? press : null;
    points.push({
      t: date !== null ? date + (sec + dayOffset) * 1000 : null,
      lat: coord(m[4], m[5], m[6]),
      lon: coord(m[7], m[8], m[9]),
      ele, hr: null, dist: null, speed: null, temp: null,
    });
  }
  // the launch site is a place, not a title (the new day's place)
  return { points, summary: { sport: 'paragliding', glider }, name: null, site };
}

module.exports = { parseIgc };
