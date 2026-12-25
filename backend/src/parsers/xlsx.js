// Minimal .xlsx reader, no dependency: walks the zip's central directory,
// inflates the parts we need with zlib, and pulls cells out of the sheet XML.
// It reads what Excel/Numbers write for plain tables: shared strings, inline
// strings, numbers, booleans, cached formula results and merged ranges.
// Styles (and so number formats) are not interpreted: a date is returned as
// its serial number and the caller decides what a column means.
const zlib = require('zlib');

const fs = require('fs');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

/**
 * Zip archive over a byte source { size, read(pos, len) -> Buffer }: only the
 * central directory and the entries asked for are read, so an archive on
 * disk (a Strava or Garmin export can be gigabytes) is never loaded as a
 * whole. ZIP64 (archives over 4 GB or with more than 65535 entries) is read
 * too.
 */
function zipFrom(src) {
  // End of central directory: signature 0x06054b50, within the last 64 KiB + 22.
  const tailLen = Math.min(src.size, 65557);
  const tailPos = src.size - tailLen;
  const tail = src.read(tailPos, tailLen);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a zip file (no end of central directory)');
  let count = tail.readUInt16LE(eocd + 10);
  let dirSize = tail.readUInt32LE(eocd + 12);
  let dirPos = tail.readUInt32LE(eocd + 16);
  // ZIP64: a locator right before the end record points at the ZIP64 end record.
  if (eocd >= 20 && tail.readUInt32LE(eocd - 20) === 0x07064b50) {
    const recPos = Number(tail.readBigUInt64LE(eocd - 20 + 8));
    const rec = src.read(recPos, 56);
    if (rec.length < 56 || rec.readUInt32LE(0) !== 0x06064b50) throw new Error('Broken zip64 end of central directory');
    count = Number(rec.readBigUInt64LE(32));
    dirSize = Number(rec.readBigUInt64LE(40));
    dirPos = Number(rec.readBigUInt64LE(48));
  }
  if (dirPos + dirSize > src.size) throw new Error('Broken zip central directory');
  const dir = src.read(dirPos, dirSize);
  const files = new Map();
  let p = 0;
  for (let n = 0; n < count; n++) {
    if (p + 46 > dir.length || dir.readUInt32LE(p) !== 0x02014b50) throw new Error('Broken zip central directory');
    const method = dir.readUInt16LE(p + 10);
    let compSize = dir.readUInt32LE(p + 20);
    let size = dir.readUInt32LE(p + 24);
    const nameLen = dir.readUInt16LE(p + 28);
    const extraLen = dir.readUInt16LE(p + 30);
    const commentLen = dir.readUInt16LE(p + 32);
    let localOffset = dir.readUInt32LE(p + 42);
    const name = dir.toString('utf8', p + 46, p + 46 + nameLen);
    // ZIP64 extra field (0x0001): the 64-bit values of the fields set to 0xFFFFFFFF, in this order
    if (size === 0xffffffff || compSize === 0xffffffff || localOffset === 0xffffffff) {
      let e = p + 46 + nameLen;
      const eEnd = e + extraLen;
      while (e + 4 <= eEnd) {
        const id = dir.readUInt16LE(e);
        const len = dir.readUInt16LE(e + 2);
        if (id === 0x0001) {
          let q = e + 4;
          if (size === 0xffffffff) { size = Number(dir.readBigUInt64LE(q)); q += 8; }
          if (compSize === 0xffffffff) { compSize = Number(dir.readBigUInt64LE(q)); q += 8; }
          if (localOffset === 0xffffffff) { localOffset = Number(dir.readBigUInt64LE(q)); }
          break;
        }
        e += 4 + len;
      }
    }
    if (!name.endsWith('/')) files.set(name, { method, compSize, size, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  /** Where an entry's compressed bytes start. */
  const dataPos = (name, f) => {
    const head = src.read(f.localOffset, 30);
    if (head.length < 30 || head.readUInt32LE(0) !== 0x04034b50) throw new Error(`Broken zip entry ${name}`);
    if (f.method !== 0 && f.method !== 8) throw new Error(`Unsupported zip compression ${f.method}`);
    return f.localOffset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
  };
  const raw = (name) => {
    const f = files.get(name);
    if (!f) return null;
    const pos = dataPos(name, f);
    if (f.size > 512 * 1024 * 1024) throw new Error(`Zip entry too large to read at once: ${name}`);
    const data = src.read(pos, f.compSize);
    if (data.length < f.compSize) throw new Error(`Broken zip entry ${name}`);
    return f.method === 0 ? data : zlib.inflateRawSync(data);
  };
  return {
    has: (name) => files.has(name),
    names: () => [...files.keys()],
    /** Uncompressed size of an entry, or null. */
    sizeOf: (name) => files.get(name)?.size ?? null,
    /** The entry's bytes (Buffer), or null. */
    readBuffer: raw,
    read(name) {
      const b = raw(name);
      return b === null ? null : b.toString('utf8');
    },
    /** Writes an entry to a file, streamed (for a zip inside the zip); resolves when done. */
    async extractTo(name, file) {
      const f = files.get(name);
      if (!f) throw new Error(`No zip entry ${name}`);
      const pos = dataPos(name, f);
      const CHUNK = 1024 * 1024;
      async function* chunks() {
        for (let off = 0; off < f.compSize; off += CHUNK) {
          const b = src.read(pos + off, Math.min(CHUNK, f.compSize - off));
          if (!b.length) throw new Error(`Broken zip entry ${name}`);
          yield b;
          if ((off / CHUNK) % 16 === 15) await new Promise((r) => setImmediate(r));
        }
      }
      const steps = [Readable.from(chunks())];
      if (f.method === 8) steps.push(zlib.createInflateRaw());
      steps.push(fs.createWriteStream(file));
      await pipeline(steps);
    },
    close: src.close || (() => {}),
  };
}

/** A zip held in memory. */
function readZip(buf) {
  return zipFrom({ size: buf.length, read: (pos, len) => buf.subarray(pos, pos + len) });
}

/** A zip file on disk, read piece by piece; call close() when done. */
function openZipFile(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const { size } = fs.fstatSync(fd);
    return zipFrom({
      size,
      read(pos, len) {
        const out = Buffer.allocUnsafe(Math.max(0, Math.min(len, size - pos)));
        let got = 0;
        while (got < out.length) {
          const n = fs.readSync(fd, out, got, out.length - got, pos + got);
          if (!n) break;
          got += n;
        }
        return out.subarray(0, got);
      },
      close: () => fs.closeSync(fd),
    });
  } catch (e) {
    fs.closeSync(fd);
    throw e;
  }
}

function unescapeXml(s) {
  return s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&amp;/g, '&');
}

function attr(tag, name) {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? unescapeXml(m[1]) : undefined;
}

function textOf(xml) {
  let out = '';
  const re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
  let m;
  while ((m = re.exec(xml))) out += m[1];
  return unescapeXml(out);
}

// "AB12" -> { col: 27, row: 11 } (both 0-based)
function cellRef(ref) {
  const m = /^([A-Z]+)(\d+)$/.exec(ref);
  let col = 0;
  for (const ch of m[1]) col = col * 26 + (ch.charCodeAt(0) - 64);
  return { col: col - 1, row: Number(m[2]) - 1 };
}

function resolvePath(target) {
  const t = target.replace(/^\/+/, '');
  return t.startsWith('xl/') ? t : `xl/${t}`;
}

/** Returns [{ name, rows: [[value|null, ...]], merges: [{r1,c1,r2,c2}] }] */
function readWorkbook(buf) {
  const zip = readZip(buf);
  const shared = [];
  const ssXml = zip.read('xl/sharedStrings.xml');
  if (ssXml) {
    const re = /<si>([\s\S]*?)<\/si>/g;
    let m;
    while ((m = re.exec(ssXml))) shared.push(textOf(m[1]));
  }
  const rels = new Map();
  const relXml = zip.read('xl/_rels/workbook.xml.rels') || '';
  for (const m of relXml.matchAll(/<Relationship\b[^>]*>/g)) {
    rels.set(attr(m[0], 'Id'), attr(m[0], 'Target'));
  }
  const wbXml = zip.read('xl/workbook.xml');
  if (!wbXml) throw new Error('Not an .xlsx workbook');
  const sheets = [];
  for (const m of wbXml.matchAll(/<sheet\b[^>]*>/g)) {
    const name = attr(m[0], 'name');
    const target = rels.get(attr(m[0], 'r:id'));
    if (!target) continue;
    const xml = zip.read(resolvePath(target));
    if (!xml) continue;
    const rows = [];
    for (const c of xml.matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = ` ${c[1]}`;
      const body = c[2] || '';
      const ref = attr(attrs, 'r');
      if (!ref) continue;
      const type = attr(attrs, 't');
      const v = /<v>([\s\S]*?)<\/v>/.exec(body);
      let value = null;
      if (type === 's' && v) value = shared[Number(v[1])] ?? null;
      else if (type === 'inlineStr') value = textOf(body);
      else if (type === 'str' && v) value = unescapeXml(v[1]);
      else if (type === 'b' && v) value = v[1] === '1';
      else if (type === 'e') value = null;
      else if (v) {
        const num = Number(v[1]);
        value = Number.isFinite(num) ? num : unescapeXml(v[1]);
      }
      if (value === null || value === '') continue;
      const { row, col } = cellRef(ref);
      (rows[row] ||= [])[col] = value;
    }
    const merges = [];
    for (const mm of xml.matchAll(/<mergeCell\b[^>]*ref="([A-Z]+\d+):([A-Z]+\d+)"/g)) {
      const a = cellRef(mm[1]);
      const b = cellRef(mm[2]);
      merges.push({ r1: a.row, c1: a.col, r2: b.row, c2: b.col });
    }
    sheets.push({ name, rows, merges });
  }
  return sheets;
}

module.exports = { readWorkbook, readZip, openZipFile };
