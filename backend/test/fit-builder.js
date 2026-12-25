// Builds small FIT files for the import tests: file_id (manufacturer,
// serial, creation time), records, a session (sport, totals) and an
// activity message (local_timestamp, for the UTC offset). Little endian.
const FIT_EPOCH = 631065600;
const SEMI = 2 ** 31 / 180;

/**
 * points: [{ t (unix s), lat, lon, ele }] (may be empty: an indoor session)
 * opts: { sport, subSport, manufacturer, serial, created (unix s), offsetMin, start, elapsed }
 */
function buildFit(points, opts = {}) {
  const chunks = [];
  const def = (local, global, fields) => {
    const b = Buffer.alloc(6 + fields.length * 3);
    b[0] = 0x40 | local; b[1] = 0; b[2] = 0; b.writeUInt16LE(global, 3); b[5] = fields.length;
    fields.forEach(([num, size, base], i) => { b[6 + i * 3] = num; b[7 + i * 3] = size; b[8 + i * 3] = base; });
    chunks.push(b);
  };
  const start = opts.start ?? points[0]?.t ?? Date.UTC(2026, 0, 1) / 1000;
  const end = points.length ? points[points.length - 1].t : start + (opts.elapsed || 3600);
  // file_id: type, manufacturer, product, serial_number (uint32z), time_created
  def(0, 0, [[0, 1, 0x00], [1, 2, 0x84], [2, 2, 0x84], [3, 4, 0x8c], [4, 4, 0x86]]);
  const fid = Buffer.alloc(14);
  fid[0] = 0; fid[1] = opts.fileType ?? 4; fid.writeUInt16LE(opts.manufacturer ?? 1, 2); fid.writeUInt16LE(3, 4);
  fid.writeUInt32LE(opts.serial ?? 3999999999, 6); fid.writeUInt32LE((opts.created ?? start) - FIT_EPOCH, 10);
  chunks.push(fid);
  if (points.length) {
    def(1, 20, [[253, 4, 0x86], [0, 4, 0x85], [1, 4, 0x85], [78, 4, 0x86]]);
    for (const p of points) {
      const b = Buffer.alloc(17);
      b[0] = 1;
      b.writeUInt32LE(p.t - FIT_EPOCH, 1);
      b.writeInt32LE(Math.round(p.lat * SEMI), 5);
      b.writeInt32LE(Math.round(p.lon * SEMI), 9);
      b.writeUInt32LE(Math.round((p.ele + 500) * 5), 13);
      chunks.push(b);
    }
  }
  // session: timestamp, start_time, sport, sub_sport, total_elapsed_time
  def(2, 18, [[253, 4, 0x86], [2, 4, 0x86], [5, 1, 0x00], [6, 1, 0x00], [7, 4, 0x86]]);
  const s = Buffer.alloc(15);
  s[0] = 2;
  s.writeUInt32LE(end - FIT_EPOCH, 1); s.writeUInt32LE(start - FIT_EPOCH, 5);
  s[9] = opts.sport ?? 0; s[10] = opts.subSport ?? 0;
  s.writeUInt32LE((end - start) * 1000, 11);
  chunks.push(s);
  if (opts.offsetMin !== undefined) {
    // activity: timestamp, local_timestamp
    def(3, 34, [[253, 4, 0x86], [5, 4, 0x86]]);
    const a = Buffer.alloc(9);
    a[0] = 3;
    a.writeUInt32LE(end - FIT_EPOCH, 1); a.writeUInt32LE(end - FIT_EPOCH + opts.offsetMin * 60, 5);
    chunks.push(a);
  }
  const data = Buffer.concat(chunks);
  const header = Buffer.alloc(14);
  header[0] = 14; header[1] = 0x20; header.writeUInt16LE(2100, 2); header.writeUInt32LE(data.length, 4);
  header.write('.FIT', 8, 'ascii');
  return Buffer.concat([header, data, Buffer.alloc(2)]);
}

/** n points every 30 s from `startIso`, climbing `climb` m per point. */
function line(startIso, n, { lat = 47.2, lon = 11.3, ele = 1600, climb = 4 } = {}) {
  const t0 = Date.parse(startIso) / 1000;
  return Array.from({ length: n }, (_, i) => ({ t: t0 + i * 30, lat: lat + i * 0.0003, lon: lon + i * 0.0002, ele: ele + i * climb }));
}

function gpx(points) {
  const pts = points.map((p) => `<trkpt lat="${p.lat}" lon="${p.lon}"><ele>${p.ele}</ele><time>${new Date(p.t * 1000).toISOString()}</time></trkpt>`).join('');
  return `<?xml version="1.0"?><gpx version="1.1"><trk><name>x</name><trkseg>${pts}</trkseg></trk></gpx>`;
}

module.exports = { buildFit, line, gpx, FIT_EPOCH };
