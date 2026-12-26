// TCX reader (Garmin Training Center XML, used by Strava's export for
// older and some third-party activities) without an XML library:
// Activity Sport="…" > Lap > Track > Trackpoint with Time, Position,
// AltitudeMeters, DistanceMeters and HeartRateBpm/Value.

function tag(body, name) {
  const m = new RegExp(`<(?:\\w+:)?${name}\\b[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`).exec(body);
  return m ? m[1].trim() : null;
}

function parseTcx(buf) {
  // Strava's TCX files may start with whitespace before the XML declaration.
  const xml = buf.toString('utf8').replace(/^\s+/, '');
  if (!/<TrainingCenterDatabase\b/i.test(xml)) throw new Error('Keine TCX-Datei (<TrainingCenterDatabase> fehlt)');
  const sport = (/<Activity\b[^>]*\bSport="([^"]*)"/.exec(xml) || [])[1] || null;
  const points = [];
  const re = /<Trackpoint\b[^>]*>([\s\S]*?)<\/Trackpoint>/g;
  let m;
  while ((m = re.exec(xml))) {
    const body = m[1];
    const lat = Number(tag(body, 'LatitudeDegrees'));
    const lon = Number(tag(body, 'LongitudeDegrees'));
    if (!tag(body, 'LatitudeDegrees') || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const time = tag(body, 'Time');
    const t = time ? Date.parse(time) : NaN;
    const eleS = tag(body, 'AltitudeMeters');
    const distS = tag(body, 'DistanceMeters');
    const hrBody = tag(body, 'HeartRateBpm');
    const hr = hrBody ? Number(tag(hrBody, 'Value')) : NaN;
    points.push({
      t: Number.isFinite(t) ? t : null,
      lat, lon,
      ele: eleS !== null && Number.isFinite(Number(eleS)) ? Number(eleS) : null,
      hr: Number.isFinite(hr) && hr > 0 ? hr : null,
      dist: distS !== null && Number.isFinite(Number(distS)) ? Number(distS) : null,
      speed: null, temp: null,
    });
  }
  // the activity's own notes (Garmin Connect writes the description there)
  const raw = tag(xml.replace(/<Lap\b[\s\S]*<\/Lap>/, ''), 'Notes');
  const notes = raw ? raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim() || null : null;
  return { points, summary: { sport: sport && sport !== 'Other' ? sport.toLowerCase() : null }, name: null, desc: notes };
}

module.exports = { parseTcx };
