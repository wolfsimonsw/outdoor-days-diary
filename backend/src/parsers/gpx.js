// GPX 1.0/1.1 reader without an XML library: GPX from watches and apps is
// flat and regular (trk > trkseg > trkpt with ele/time and an optional
// Garmin TrackPointExtension heart rate). Route points (rtept) are used
// when a file has no track.

function unescapeXml(s) {
  return s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');
}

function tag(body, name) {
  const m = new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`).exec(body);
  return m ? unescapeXml(m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).trim() : null;
}

function parseGpx(buf) {
  const xml = buf.toString('utf8');
  if (!/<gpx\b/i.test(xml)) throw new Error('Keine GPX-Datei (<gpx> fehlt)');
  const trk = /<trk\b[\s\S]*?<\/trk>/.exec(xml);
  const name = trk ? tag(trk[0].replace(/<trkseg[\s\S]*$/, ''), 'name') : tag(xml.replace(/<trk[\s\S]*$/, ''), 'name');
  const typ = trk ? tag(trk[0].replace(/<trkseg[\s\S]*$/, ''), 'type') : null;
  // the track's description, else the file's (<metadata>; never a waypoint's)
  const meta = /<metadata\b[\s\S]*?<\/metadata>/.exec(xml);
  const desc = (trk && tag(trk[0].replace(/<trkseg[\s\S]*$/, ''), 'desc')) || (meta && tag(meta[0], 'desc')) || null;

  // Prefer the recorded track; fall back to a planned route.
  const which = /<trkpt\b/.test(xml) ? "trkpt" : "rtept";
  const points = [];
  const re = new RegExp(`<${which}\\b([^>]*?)(?:\\/>|>([\\s\\S]*?)<\\/${which}>)`, "g");
  let m;
  while ((m = re.exec(xml))) {
    const lat = Number((/\blat="([^"]+)"/.exec(m[1]) || [])[1]);
    const lon = Number((/\blon="([^"]+)"/.exec(m[1]) || [])[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const body = m[2] || "";
    const ele = Number(tag(body, "ele"));
    const time = tag(body, "time");
    const hr = Number(tag(body, "hr"));
    const t = time ? Date.parse(time) : NaN;
    points.push({
      t: Number.isFinite(t) ? t : null,
      lat, lon,
      ele: tag(body, "ele") !== null && Number.isFinite(ele) ? ele : null,
      hr: Number.isFinite(hr) && hr > 0 ? hr : null,
      dist: null, speed: null, temp: null,
    });
  }
  return { points, summary: { sport: typ || null }, name, desc };
}

module.exports = { parseGpx };
