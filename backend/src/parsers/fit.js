// Hand-written reader for Garmin's FIT activity format (also written by
// Coros, Suunto, Wahoo, Polar exports …). Only what a ski track needs is
// decoded: record messages (position, altitude, heart rate, speed,
// distance, temperature) and the session summary (sport, totals). Everything
// else is skipped by its definition's sizes, so unknown messages and
// developer fields are harmless.
//
// FIT basics: a 12/14-byte header, then records. A record header byte is
// either a normal header (bit 6 = definition message, bit 5 = has developer
// fields, bits 0-3 = local message type) or a compressed-timestamp header
// (bit 7 set; bits 5-6 local type, bits 0-4 a time offset). A definition
// fixes, for its local type, the global message number, the byte order and
// each field's number/size/base type. Files can be chained (several FIT
// files back to back), so we loop until the buffer is used up.

const FIT_EPOCH = 631065600; // 1989-12-31T00:00:00Z in unix seconds
const SEMI = 180 / 2 ** 31;

const BASE = {
  0x00: { size: 1, read: 'u8', invalid: 0xff },   // enum
  0x01: { size: 1, read: 'i8', invalid: 0x7f },
  0x02: { size: 1, read: 'u8', invalid: 0xff },
  0x83: { size: 2, read: 'i16', invalid: 0x7fff },
  0x84: { size: 2, read: 'u16', invalid: 0xffff },
  0x85: { size: 4, read: 'i32', invalid: 0x7fffffff },
  0x86: { size: 4, read: 'u32', invalid: 0xffffffff },
  0x07: { size: 1, read: 'str' },
  0x88: { size: 4, read: 'f32' },
  0x89: { size: 8, read: 'f64' },
  0x0a: { size: 1, read: 'u8', invalid: 0x00 },   // uint8z
  0x8b: { size: 2, read: 'u16', invalid: 0x0000 }, // uint16z
  0x8c: { size: 4, read: 'u32', invalid: 0x00000000 }, // uint32z
  0x0d: { size: 1, read: 'u8', invalid: 0xff },   // byte
};

function readValue(buf, pos, base, little) {
  switch (base.read) {
    case 'u8': return buf.readUInt8(pos);
    case 'i8': return buf.readInt8(pos);
    case 'u16': return little ? buf.readUInt16LE(pos) : buf.readUInt16BE(pos);
    case 'i16': return little ? buf.readInt16LE(pos) : buf.readInt16BE(pos);
    case 'u32': return little ? buf.readUInt32LE(pos) : buf.readUInt32BE(pos);
    case 'i32': return little ? buf.readInt32LE(pos) : buf.readInt32BE(pos);
    case 'f32': return little ? buf.readFloatLE(pos) : buf.readFloatBE(pos);
    case 'f64': return little ? buf.readDoubleLE(pos) : buf.readDoubleBE(pos);
    default: return null;
  }
}

// sport and sub_sport from the FIT profile 21.223.0 (Garmin FIT SDK). Suunto,
// Coros and Wahoo write the same codes. Names are mapped to our sports in
// src/sport-map.js. sub_sport 0 (generic) adds nothing.
const SPORTS = {
  0: 'generic', 1: 'running', 2: 'cycling', 3: 'transition', 4: 'fitness_equipment',
  5: 'swimming', 6: 'basketball', 7: 'soccer', 8: 'tennis', 9: 'american_football',
  10: 'training', 11: 'walking', 12: 'cross_country_skiing', 13: 'alpine_skiing',
  14: 'snowboarding', 15: 'rowing', 16: 'mountaineering', 17: 'hiking', 18: 'multisport',
  19: 'paddling', 20: 'flying', 21: 'e_biking', 22: 'motorcycling', 23: 'boating', 24: 'driving',
  25: 'golf', 26: 'hang_gliding', 27: 'horseback_riding', 28: 'hunting', 29: 'fishing',
  30: 'inline_skating', 31: 'rock_climbing', 32: 'sailing', 33: 'ice_skating', 34: 'sky_diving',
  35: 'snowshoeing', 36: 'snowmobiling', 37: 'stand_up_paddleboarding', 38: 'surfing',
  39: 'wakeboarding', 40: 'water_skiing', 41: 'kayaking', 42: 'rafting', 43: 'windsurfing',
  44: 'kitesurfing', 45: 'tactical', 46: 'jumpmaster', 47: 'boxing', 48: 'floor_climbing',
  49: 'baseball', 53: 'diving', 56: 'shooting', 58: 'winter_sport', 59: 'grinding', 62: 'hiit',
  63: 'video_gaming', 64: 'racket', 65: 'wheelchair_push_walk', 66: 'wheelchair_push_run',
  67: 'meditation', 68: 'para_sport', 69: 'disc_golf', 70: 'team_sport', 71: 'cricket',
  72: 'rugby', 73: 'hockey', 74: 'lacrosse', 75: 'volleyball', 76: 'water_tubing',
  77: 'wakesurfing', 78: 'water_sport', 79: 'archery', 80: 'mixed_martial_arts',
  81: 'motor_sports', 82: 'snorkeling', 83: 'dance', 84: 'jump_rope', 85: 'pool_apnea',
  86: 'mobility', 87: 'geocaching', 88: 'canoeing',
};
const SUB_SPORTS = {
  0: null,
  1: 'treadmill', 2: 'street', 3: 'trail', 4: 'track', 5: 'spin',
  6: 'indoor_cycling', 7: 'road', 8: 'mountain', 9: 'downhill', 10: 'recumbent',
  11: 'cyclocross', 12: 'hand_cycling', 13: 'track_cycling', 14: 'indoor_rowing',
  15: 'elliptical', 16: 'stair_climbing', 17: 'lap_swimming', 18: 'open_water',
  19: 'flexibility_training', 20: 'strength_training', 21: 'warm_up', 22: 'match',
  23: 'exercise', 24: 'challenge', 25: 'indoor_skiing', 26: 'cardio_training',
  27: 'indoor_walking', 28: 'e_bike_fitness', 29: 'bmx', 30: 'casual_walking',
  31: 'speed_walking', 32: 'bike_to_run_transition', 33: 'run_to_bike_transition',
  34: 'swim_to_bike_transition', 35: 'atv', 36: 'motocross', 37: 'backcountry', 38: 'resort',
  39: 'rc_drone', 40: 'wingsuit', 41: 'whitewater', 42: 'skate_skiing', 43: 'yoga',
  44: 'pilates', 45: 'indoor_running', 46: 'gravel_cycling', 47: 'e_bike_mountain',
  48: 'commuting', 49: 'mixed_surface', 50: 'navigate', 51: 'track_me', 52: 'map',
  53: 'single_gas_diving', 54: 'multi_gas_diving', 55: 'gauge_diving', 56: 'apnea_diving',
  57: 'apnea_hunting', 58: 'virtual_activity', 59: 'obstacle', 62: 'breathing', 63: 'ccr_diving',
  65: 'sail_race', 66: 'expedition', 67: 'ultra', 68: 'indoor_climbing', 69: 'bouldering',
  70: 'hiit', 71: 'indoor_grinding', 72: 'hunting_with_dogs', 73: 'amrap', 74: 'emom',
  75: 'tabata', 77: 'esport', 78: 'triathlon', 79: 'duathlon', 80: 'brick', 81: 'swim_run',
  82: 'adventure_race', 83: 'trucker_workout', 84: 'pickleball', 85: 'padel',
  86: 'indoor_wheelchair_walk', 87: 'indoor_wheelchair_run', 88: 'indoor_hand_cycling',
  90: 'field', 91: 'ice', 92: 'ultimate', 93: 'platform', 94: 'squash', 95: 'badminton',
  96: 'racquetball', 97: 'table_tennis', 98: 'overland', 99: 'trolling_motor', 110: 'fly_canopy',
  111: 'fly_paraglide', 112: 'fly_paramotor', 113: 'fly_pressurized', 114: 'fly_navigate',
  115: 'fly_timer', 116: 'fly_altimeter', 117: 'fly_wx', 118: 'fly_vfr', 119: 'fly_ifr',
  121: 'dynamic_apnea', 123: 'enduro', 124: 'rucking', 125: 'rally', 126: 'pool_triathlon',
  127: 'e_bike_enduro', 147: 'station',
};

function parseFit(buf) {
  if (buf.length < 12) throw new Error('Datei zu kurz für FIT');
  const records = [];
  const sessions = [];
  let fileSport = null;
  let fileId = null;
  let activityMsg = null;
  let pos = 0;
  let chained = 0;
  while (pos + 12 <= buf.length) {
    const headerSize = buf.readUInt8(pos);
    if ((headerSize !== 12 && headerSize !== 14) || buf.toString('ascii', pos + 8, pos + 12) !== '.FIT') {
      if (chained === 0) throw new Error('Keine FIT-Datei (Kennung ".FIT" fehlt)');
      break;
    }
    const dataSize = buf.readUInt32LE(pos + 4);
    const start = pos + headerSize;
    const end = Math.min(start + dataSize, buf.length);
    const defs = new Map();
    let lastTs = null;
    let p = start;
    while (p < end) {
      const h = buf.readUInt8(p++);
      let local;
      let compressedTs = null;
      if (h & 0x80) {
        local = (h >> 5) & 0x03;
        const offset = h & 0x1f;
        if (lastTs !== null) {
          let ts = (lastTs & ~0x1f) + offset;
          if (offset < (lastTs & 0x1f)) ts += 0x20;
          compressedTs = ts;
        }
      } else if (h & 0x40) {
        // definition message
        local = h & 0x0f;
        const little = buf.readUInt8(p + 1) === 0;
        const global = little ? buf.readUInt16LE(p + 2) : buf.readUInt16BE(p + 2);
        const n = buf.readUInt8(p + 4);
        p += 5;
        const fields = [];
        for (let i = 0; i < n; i++) {
          fields.push({ num: buf.readUInt8(p), size: buf.readUInt8(p + 1), base: buf.readUInt8(p + 2) });
          p += 3;
        }
        let devSize = 0;
        if (h & 0x20) {
          const nd = buf.readUInt8(p++);
          for (let i = 0; i < nd; i++) { devSize += buf.readUInt8(p + 1); p += 3; }
        }
        defs.set(local, { global, little, fields, devSize });
        continue;
      } else {
        local = h & 0x0f;
      }
      const def = defs.get(local);
      if (!def) throw new Error(`FIT: Datensatz ohne Definition (lokaler Typ ${local}) bei Byte ${p - 1}`);
      const msg = {};
      for (const f of def.fields) {
        const base = BASE[f.base] || BASE[f.base & 0x1f];
        if (base && base.read !== 'str' && f.size === base.size) {
          const v = readValue(buf, p, base, def.little);
          if (base.invalid === undefined ? Number.isFinite(v) : v !== base.invalid) msg[f.num] = v;
        }
        p += f.size;
      }
      p += def.devSize;
      if (msg[253] !== undefined) lastTs = msg[253];
      else if (compressedTs !== null) { msg[253] = compressedTs; lastTs = compressedTs; }

      if (def.global === 20) records.push(msg);
      else if (def.global === 18) sessions.push(msg);
      else if (def.global === 12 && msg[0] !== undefined) fileSport = { sport: msg[0], sub: msg[1] };
      else if (def.global === 0 && !fileId) fileId = msg;
      else if (def.global === 34 && !activityMsg) activityMsg = msg;
    }
    pos = end + 2; // skip the file CRC
    chained++;
  }

  const points = [];
  for (const r of records) {
    if (r[253] === undefined) continue;
    const lat = r[0] !== undefined ? r[0] * SEMI : null;
    const lon = r[1] !== undefined ? r[1] * SEMI : null;
    const eleRaw = r[78] !== undefined ? r[78] : r[2];
    const ele = eleRaw !== undefined ? eleRaw / 5 - 500 : null;
    const speedRaw = r[73] !== undefined ? r[73] : r[6];
    points.push({
      t: (r[253] + FIT_EPOCH) * 1000,
      lat: lat !== null && Math.abs(lat) <= 90 ? lat : null,
      lon: lon !== null && Math.abs(lon) <= 180 ? lon : null,
      ele: ele !== null && ele > -500 && ele < 9000 ? ele : null,
      hr: r[3] !== undefined && r[3] > 0 ? r[3] : null,
      dist: r[5] !== undefined ? r[5] / 100 : null,
      speed: speedRaw !== undefined ? speedRaw / 1000 : null,
      temp: r[13] !== undefined ? r[13] : null,
      depth: r[92] !== undefined ? r[92] / 1000 : null, // dive computers (m)
    });
  }

  // A multi-sport file has several sessions; add them up.
  let summary = null;
  if (sessions.length) {
    const sum = (k, scale = 1) => {
      const vals = sessions.map((s) => s[k]).filter((v) => v !== undefined);
      return vals.length ? vals.reduce((a, b) => a + b, 0) / scale : null;
    };
    const max = (k, scale = 1) => {
      const vals = sessions.map((s) => s[k]).filter((v) => v !== undefined);
      return vals.length ? Math.max(...vals) / scale : null;
    };
    const s0 = sessions[0];
    summary = {
      sport: SPORTS[s0[5]] || (s0[5] !== undefined ? `sport_${s0[5]}` : null),
      subSport: SUB_SPORTS[s0[6]] !== undefined ? SUB_SPORTS[s0[6]] : (s0[6] ? `sub_${s0[6]}` : null),
      start: s0[2] !== undefined ? (s0[2] + FIT_EPOCH) * 1000 : null,
      elapsed: sum(7, 1000),
      timer: sum(8, 1000),
      distance: sum(9, 100),
      ascent: sum(22),
      descent: sum(23),
      calories: sum(11),
      avgHr: s0[16] ?? null,
      maxHr: max(17),
      maxSpeed: max(125, 1000) ?? max(15, 1000),
    };
  }
  if (!summary && fileSport) {
    summary = { sport: SPORTS[fileSport.sport] || null, subSport: SUB_SPORTS[fileSport.sub] ?? null };
  }
  // file_id: manufacturer (1 = Garmin, 23 = Suunto …), serial number and
  // creation time identify a recording across exports and services.
  const id = fileId && fileId[3] !== undefined && fileId[4] !== undefined
    ? { manufacturer: fileId[1] ?? null, serial: fileId[3], created: fileId[4] }
    : (fileId && fileId[1] !== undefined ? { manufacturer: fileId[1], serial: null, created: null } : null);
  // activity: local_timestamp - timestamp is the watch's UTC offset that day
  // (rounded to a quarter of an hour; sanity-checked to ±14 h).
  let utcOffsetMin = null;
  if (activityMsg && activityMsg[5] !== undefined && activityMsg[253] !== undefined) {
    const off = Math.round((activityMsg[5] - activityMsg[253]) / 900) * 15;
    if (Math.abs(off) <= 14 * 60) utcOffsetMin = off;
  }
  // file_id.type: 4 = activity; device, settings, sport profile, workout,
  // course and monitoring files also end in .fit (Garmin exports hold many)
  const fileType = fileId && fileId[0] !== undefined ? fileId[0] : null;
  return { points, summary: summary || {}, name: null, fileId: id, utcOffsetMin, fileType };
}

module.exports = { parseFit, FIT_EPOCH };
