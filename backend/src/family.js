// Family (1.1.18): a crew member paired with another account of this app.
//
// Owner O has "Leo" in their crew and pairs him with Leo's account (pending
// until Leo's account accepts – a parent logs in as the child once). Then:
// - Leo's log gets a read-only copy of every activity O tagged "Leo" in,
//   also the ones from before the pairing (activities.shared_from = the
//   original's id, shared_by = O). Both ways (1.1.20): what Leo's account
//   tags with its name for O (O's user name – it sits in Leo's crew list)
//   comes to O likewise. `syncShared` reconciles the copies on every load of
//   the days, so O's changes and new tags follow – no hooks in the import
//   paths. Copies are permanent (1.1.20, the user's rule): deleting or
//   untagging the original, or unpairing, leaves them as they are (frozen);
//   only an account with the family permission (users.family_manage, set by
//   an admin) may unpair, remove copies from its log, or take them along
//   when unpairing. Where Leo has an activity of his own with the same date
//   and sport, no copy is made / the copy goes (that one is his) and the pair
//   shows as "also there"; a copy removed with the permission stays gone
//   (shared_hidden).
// - "Also there" (`attachCompanions`): both sides of an accepted pairing see
//   the other's activities of the same date and sport on their own ones.
// Copies can't be edited; their tracks stay the owner's and are readable
// through the copy (`canReadTrack`).
const fs = require('fs');
const path = require('path');
const { db, TRACK_DIR } = require('./db');
const store = require('./days-store');

class FamilyError extends Error {}
class FamilyPermissionError extends FamilyError {
  constructor(msg) { super(msg); this.httpStatus = 403; this.code = 'family_permission'; }
}

/** May this account unpair and remove shared activities? (users.family_manage, granted by an admin) */
const mayManage = (userId) => db.prepare('SELECT family_manage FROM users WHERE id = ?').get(userId)?.family_manage === 1;
const PERM_MSG = 'Unpairing and removing shared activities needs the family permission (an admin grants it)';
function assertManage(userId) { if (!mayManage(userId)) throw new FamilyPermissionError(PERM_MSG); }

/** Deletes the copies `userId` got from `fromId` (a day left empty goes too); remembered as removed. */
function dropCopies(userId, fromId) {
  const rows = db.prepare('SELECT id, day_id, shared_from FROM activities WHERE user_id = ? AND shared_by = ?').all(userId, fromId);
  for (const c of rows) {
    db.prepare('INSERT OR IGNORE INTO shared_hidden (user_id, activity_id) VALUES (?, ?)').run(userId, c.shared_from);
    db.prepare('DELETE FROM activities WHERE id = ?').run(c.id);
    if (!db.prepare('SELECT 1 FROM activities WHERE day_id = ?').get(c.day_id)) db.prepare('DELETE FROM days WHERE id = ?').run(c.day_id);
    else { store.syncDay(c.day_id); store.touchDay(c.day_id); }
  }
  return rows.length;
}

/** The names in a crew field ("Anna, Leo") in lower case. */
const namesOf = (squad) => String(squad || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);

const userByName = (username) => db.prepare('SELECT id, username FROM users WHERE username = ?').get(String(username || '').trim());

/** The user's crew with each member's pairing, and the pairings others asked of this user. */
function links(userId) {
  const mine = db.prepare(`SELECT c.id, c.name, l.id AS link_id, l.status, u.username
    FROM crew_members c LEFT JOIN crew_links l ON l.crew_id = c.id LEFT JOIN users u ON u.id = l.user_id
    WHERE c.user_id = ? ORDER BY c.name COLLATE NOCASE`).all(userId)
    .map((r) => ({ id: r.id, name: r.name, link: r.link_id ? { id: r.link_id, status: r.status, username: r.username } : null }));
  const incoming = db.prepare(`SELECT l.id, l.status, c.name, u.username AS owner
    FROM crew_links l JOIN crew_members c ON c.id = l.crew_id JOIN users u ON u.id = l.owner_id
    WHERE l.user_id = ? ORDER BY l.status DESC, u.username COLLATE NOCASE`).all(userId);
  return { crew: mine, incoming };
}

/** Pairs the owner's crew member with the account `username` (pending until it accepts). */
function requestLink(ownerId, crewId, username) {
  const crew = db.prepare('SELECT * FROM crew_members WHERE id = ? AND user_id = ?').get(Number(crewId), ownerId);
  if (!crew) throw new FamilyError('Crew member not found');
  const other = userByName(username);
  if (!other) throw new FamilyError('No account with that user name');
  if (other.id === ownerId) throw new FamilyError('That is your own account');
  const taken = db.prepare('SELECT crew_id FROM crew_links WHERE owner_id = ? AND user_id = ? AND crew_id != ?').get(ownerId, other.id, crew.id);
  if (taken) throw new FamilyError('That account is already paired with another crew member');
  const old = db.prepare('SELECT * FROM crew_links WHERE crew_id = ?').get(crew.id);
  if (old && old.user_id === other.id) return;
  if (old?.status === 'accepted') assertManage(ownerId);
  db.transaction(() => {
    db.prepare('DELETE FROM crew_links WHERE crew_id = ?').run(crew.id);
    db.prepare('INSERT INTO crew_links (crew_id, owner_id, user_id) VALUES (?, ?, ?)').run(crew.id, ownerId, other.id);
  })();
  if (old) syncShared(old.user_id); // the one paired before loses the copies
}

/**
 * Ends the pairing of the owner's crew member. A request not answered yet can
 * always be withdrawn; an accepted pairing needs the permission. The copies
 * stay in both logs unless `removeCopies` (then both sides' copies of each
 * other go).
 */
const unlink = db.transaction((ownerId, crewId, { removeCopies = false } = {}) => {
  const l = db.prepare('SELECT * FROM crew_links WHERE crew_id = ? AND owner_id = ?').get(Number(crewId), ownerId);
  if (!l) return;
  if (l.status === 'accepted') assertManage(ownerId);
  db.prepare('DELETE FROM crew_links WHERE id = ?').run(l.id);
  if (l.status === 'accepted' && removeCopies) { dropCopies(l.user_id, ownerId); dropCopies(ownerId, l.user_id); }
});

/**
 * The asked account answers: accept (copies come) or decline. Leaving an
 * accepted pairing needs the permission, like unlink; `removeCopies` as there.
 */
const answer = db.transaction((userId, linkId, accept, { removeCopies = false } = {}) => {
  const l = db.prepare('SELECT * FROM crew_links WHERE id = ? AND user_id = ?').get(Number(linkId), userId);
  if (!l) throw new FamilyError('Pairing not found');
  if (accept) {
    db.prepare("UPDATE crew_links SET status = 'accepted' WHERE id = ?").run(l.id);
    syncShared(userId);
    syncShared(l.owner_id);
    return;
  }
  if (l.status === 'accepted') assertManage(userId);
  db.prepare('DELETE FROM crew_links WHERE id = ?').run(l.id);
  if (l.status === 'accepted' && removeCopies) { dropCopies(userId, l.owner_id); dropCopies(l.owner_id, userId); }
});

/** Deleting a crew member that is paired: like unlink (the permission for an accepted pairing). */
function assertMayRemoveCrew(ownerId, crewId) {
  const l = db.prepare('SELECT status FROM crew_links WHERE crew_id = ? AND owner_id = ?').get(Number(crewId), ownerId);
  if (l?.status === 'accepted') assertManage(ownerId);
}

/** Accepted pairings of the user in either direction: [{ other, name }] – name = how this user calls them. */
function partners(userId) {
  const out = new Map();
  for (const r of db.prepare(`SELECT l.user_id AS other, c.name FROM crew_links l JOIN crew_members c ON c.id = l.crew_id
    WHERE l.owner_id = ? AND l.status = 'accepted'`).all(userId)) out.set(r.other, r.name);
  for (const r of db.prepare(`SELECT l.owner_id AS other, u.username FROM crew_links l JOIN users u ON u.id = l.owner_id
    WHERE l.user_id = ? AND l.status = 'accepted'`).all(userId)) if (!out.has(r.other)) out.set(r.other, r.username);
  return out;
}

const COPY_COLS = ['sport', 'type', 'conditions', 'vertical_m', 'distance_m', 'duration_s', 'time_from', 'time_to',
  'location', 'weather', 'rating', 'notes', 'lat', 'lon', 'coord_source', 'details'];

/**
 * Makes the user's copies match what the paired accounts tagged them in:
 * adds missing ones (joining the user's day of that date, else a new day,
 * source 'shared'), updates changed ones, removes those no longer tagged,
 * unpaired, hidden or now covered by an own activity of the same date and
 * sport. Returns the number of changes.
 */
const syncShared = db.transaction((userId) => {
  const who = partners(userId);
  const wanted = new Map(); // original id -> { a, day, squad }
  const tagged = new Set(); // originals that still tag the user (copies follow them)
  const hidden = new Set(db.prepare('SELECT activity_id FROM shared_hidden WHERE user_id = ?').all(userId).map((r) => r.activity_id));
  const own = new Set(db.prepare(`SELECT d.date, a.sport FROM activities a JOIN days d ON d.id = a.day_id
    WHERE a.user_id = ? AND a.shared_from IS NULL AND d.date_precision = 'day'`).all(userId).map((r) => `${r.date}|${r.sport}`));
  // every paired account, both directions: its activities with the user's name (as it calls the user) in the crew
  for (const other of who.keys()) {
    const name = partners(other).get(userId);
    if (!name) continue;
    const me = name.toLowerCase();
    const rows = db.prepare(`SELECT a.*, d.date, d.date_precision, d.year, d.season, d.day_count FROM activities a JOIN days d ON d.id = a.day_id
      WHERE a.user_id = ? AND a.shared_from IS NULL AND a.squad LIKE ?`).all(other, `%${name.replace(/[%_]/g, '')}%`);
    for (const a of rows) {
      if (!namesOf(a.squad).includes(me) || hidden.has(a.id)) continue;
      tagged.add(a.id);
      if (a.date_precision === 'day' && own.has(`${a.date}|${a.sport}`)) continue;
      // the crew as the user sees it: the other (by the user's name for them) instead of the user
      const squad = [who.get(other) || '', ...String(a.squad).split(',').map((x) => x.trim()).filter((x) => x && x.toLowerCase() !== me)]
        .filter(Boolean).join(', ');
      wanted.set(a.id, { a, squad });
    }
  }
  let changes = 0;
  const copies = db.prepare('SELECT a.*, d.date, d.date_precision, d.year, d.season FROM activities a JOIN days d ON d.id = a.day_id WHERE a.user_id = ? AND a.shared_from IS NOT NULL').all(userId);
  const touched = new Set();
  const drop = (c) => {
    db.prepare('DELETE FROM activities WHERE id = ?').run(c.id);
    const left = db.prepare('SELECT id FROM activities WHERE day_id = ? ORDER BY position, id').all(c.day_id);
    if (!left.length) db.prepare('DELETE FROM days WHERE id = ?').run(c.day_id);
    else { left.forEach((x, i) => db.prepare('UPDATE activities SET position = ? WHERE id = ?').run(i, x.id)); touched.add(c.day_id); }
    changes++;
  };
  const dayFor = (a) => {
    let day = a.date_precision === 'day'
      ? db.prepare("SELECT * FROM days WHERE user_id = ? AND date = ? AND date_precision = 'day' ORDER BY id LIMIT 1").get(userId, a.date) : null;
    if (!day) {
      const when = store.normalizeDay(a.date ? { date: a.date } : { ...(a.year != null ? { year: a.year } : {}), ...(a.season ? { season: a.season } : {}) });
      day = store.getDay(userId, store.insertDay(userId, { ...when, source: 'shared', day_count: a.day_count || 1 }));
    }
    return day;
  };
  const moveCopy = (c, a) => {
    const day = dayFor(a);
    const pos = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM activities WHERE day_id = ?').get(day.id).p;
    db.prepare('UPDATE activities SET day_id = ?, position = ? WHERE id = ?').run(day.id, pos, c.id);
    db.prepare('UPDATE tracks SET day_id = ? WHERE activity_id = ?').run(day.id, c.id);
    const left = db.prepare('SELECT id FROM activities WHERE day_id = ? ORDER BY position, id').all(c.day_id);
    if (!left.length) db.prepare('DELETE FROM days WHERE id = ?').run(c.day_id);
    else { left.forEach((x, i) => db.prepare('UPDATE activities SET position = ? WHERE id = ?').run(i, x.id)); touched.add(c.day_id); }
    c.day_id = day.id;
    touched.add(day.id);
    changes++;
  };
  const have = new Map();
  for (const c of copies) {
    const w = wanted.get(c.shared_from);
    // no longer shared (original deleted or untagged, unpaired): stays as it is – permanent,
    // even when the user logs an own one that day (it would never come back)
    if (!tagged.has(c.shared_from)) continue;
    // still followed, and the user logged that one too: theirs wins, the pair is "also there" (comes back if theirs goes)
    if (!w) { drop(c); continue; }
    // the original moved to another date: the copy moves along (keeps its id – milestones point at it)
    if (w.a.date !== c.date || w.a.date_precision !== c.date_precision || (w.a.date_precision !== 'day' && (w.a.year !== c.year || w.a.season !== c.season))) moveCopy(c, w.a);
    have.set(c.shared_from, c);
  }
  for (const [origId, { a, squad }] of wanted) {
    const row = Object.fromEntries(COPY_COLS.map((k) => [k, k === 'details' ? JSON.parse(a.details || '{}') : a[k]]));
    row.squad = squad || null;
    const c = have.get(origId);
    if (c) {
      const same = COPY_COLS.every((k) => (k === 'details' ? (c.details || '{}') === (a.details || '{}') : (c[k] ?? null) === (a[k] ?? null))) && (c.squad ?? null) === row.squad;
      if (same) continue;
      store.updateActivity(c.id, { ...c, ...row, external_id: null });
      touched.add(c.day_id);
      changes++;
      continue;
    }
    const day = dayFor(a);
    const pos = db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS p FROM activities WHERE day_id = ?').get(day.id).p;
    const id = store.insertActivity(userId, day.id, { ...row, position: pos, external_id: null }, []);
    db.prepare('UPDATE activities SET shared_from = ?, shared_by = ? WHERE id = ?').run(origId, a.user_id, id);
    touched.add(day.id);
    changes++;
  }
  for (const d of touched) { store.syncDay(d); store.touchDay(d); }
  return changes;
});

/**
 * Adds to each activity of the user's days `shared` ({ from, name }: whose
 * copy it is) and `companions`: the paired accounts' activities of the same
 * date and sport ({ name, sport, type, location, vertical_m, distance_m,
 * duration_s }), without the original of a copy. Changes `days` in place.
 */
function attachCompanions(userId, days) {
  // a few queries for all copies together, not three per copy (a Pi felt it on every load)
  const who = partners(userId);
  const copies = days.flatMap((d) => d.activities).filter((a) => a.shared_from);
  const origSquad = new Map();
  if (copies.length) {
    for (const o of db.prepare('SELECT id, squad FROM activities WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify([...new Set(copies.map((a) => a.shared_from))]))) origSquad.set(o.id, o.squad);
  }
  const names = new Map([...who].map(([id, n]) => [id, n]));
  const meThere = new Map(); // partner id -> the name that partner uses for this user
  const myNameAt = (by) => { if (!meThere.has(by)) meThere.set(by, (partners(by).get(userId) || '').toLowerCase()); return meThere.get(by); };
  // a copy still follows its original while that exists, is paired and tags the user
  const live = (a, by) => {
    if (!by || !who.has(by) || !origSquad.has(a.shared_from)) return false;
    return namesOf(origSquad.get(a.shared_from)).includes(myNameAt(by));
  };
  const userQ = db.prepare('SELECT username FROM users WHERE id = ?');
  const nameOf = (uid) => { if (!names.has(uid)) names.set(uid, userQ.get(uid)?.username || '?'); return names.get(uid); };
  const byKey = new Map();
  if (who.size) {
    const dates = [...new Set(days.filter((d) => d.date_precision === 'day').map((d) => d.date))];
    const ids = [...who.keys()];
    if (dates.length) {
      const rows = db.prepare(`SELECT a.id, a.user_id, a.sport, a.type, a.location, a.vertical_m, a.distance_m, a.duration_s, d.date
        FROM activities a JOIN days d ON d.id = a.day_id
        WHERE a.user_id IN (${ids.map(() => '?').join(',')}) AND a.shared_from IS NULL AND d.date_precision = 'day'
          AND d.date IN (SELECT value FROM json_each(?))`).all(...ids, JSON.stringify(dates));
      for (const r of rows) {
        const k = `${r.date}|${r.sport}`;
        if (!byKey.has(k)) byKey.set(k, []);
        byKey.get(k).push(r);
      }
    }
  }
  for (const d of days) {
    for (const a of d.activities) {
      if (a.shared_from) {
        const by = a.shared_by;
        a.shared = { from: by ? nameOf(by) : '?', frozen: !live(a, by) };
      }
      const list = d.date_precision === 'day' ? byKey.get(`${d.date}|${a.sport}`) || [] : [];
      a.companions = list.filter((r) => r.id !== a.shared_from).map((r) => ({
        name: nameOf(r.user_id), sport: r.sport, type: r.type, location: r.location,
        vertical_m: r.vertical_m, distance_m: r.distance_m, duration_s: r.duration_s,
      }));
    }
  }
  return days;
}

/** Tracks of the user's own activities, and of the originals of the user's copies. */
function canReadTrack(userId, track) {
  if (!track) return false;
  if (track.user_id === userId) return true;
  return !!db.prepare('SELECT 1 FROM activities WHERE user_id = ? AND shared_from = ?').get(userId, track.activity_id);
}

/** Throws InputError for a copy (they change only with their original). */
function assertOwn(activity) {
  if (activity && activity.shared_from) throw new store.InputError('Shared activities can only be changed by the person who logged them');
}

/**
 * Before the user deletes activities: copies among them need the permission
 * (throws FamilyPermissionError), and a removed copy is never made again.
 */
function hide(userId, activityIds) {
  const rows = activityIds.map((id) => db.prepare('SELECT shared_from, squad FROM activities WHERE id = ? AND user_id = ?').get(id, userId)).filter(Boolean);
  const copies = rows.filter((a) => a.shared_from);
  if (copies.length) assertManage(userId);
  // originals about to go: the paired accounts get their copies first (they stay – permanent),
  // and every copy of them keeps the tracks as its own
  if (rows.some((a) => !a.shared_from && a.squad)) for (const other of partners(userId).keys()) syncShared(other);
  keepTracks(activityIds.filter((id) => db.prepare('SELECT 1 FROM activities WHERE id = ? AND user_id = ? AND shared_from IS NULL').get(id, userId)));
  for (const a of copies) db.prepare('INSERT OR IGNORE INTO shared_hidden (user_id, activity_id) VALUES (?, ?)').run(userId, a.shared_from);
}

/** Copies of these originals get their own copy of the tracks (rows and files) – before the originals are deleted. */
function keepTracks(origIds) {
  for (const id of origIds) {
    const tracks = db.prepare('SELECT * FROM tracks WHERE activity_id = ?').all(id);
    if (!tracks.length) continue;
    for (const c of db.prepare('SELECT id, user_id, day_id FROM activities WHERE shared_from = ?').all(id)) {
      if (db.prepare('SELECT 1 FROM tracks WHERE activity_id = ?').get(c.id)) continue;
      for (const t of tracks) {
        const { id: tid, created_at: _c, ...rest } = t;
        const row = { ...rest, user_id: c.user_id, activity_id: c.id, day_id: c.day_id };
        const cols = Object.keys(row);
        const nid = db.prepare(`INSERT INTO tracks (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((k) => row[k])).lastInsertRowid;
        try { fs.copyFileSync(path.join(TRACK_DIR, `${tid}.${t.format}`), path.join(TRACK_DIR, `${nid}.${t.format}`)); } catch { /* the file is gone: the parsed points stay */ }
      }
    }
  }
}

/** The names of the user's paired accounts that are not in the crew list yet ("always in the crew"). */
function crewExtras(userId, crewNames) {
  const have = new Set(crewNames.map((n) => n.toLowerCase()));
  return [...partners(userId).values()].filter((n) => !have.has(n.toLowerCase()));
}

/**
 * The family dashboard's data: each account paired with the user (accepted,
 * either direction) with its activities in short – its own and the copies
 * it got – so the browser can count days, ski days, vertical and the days
 * spent together. [{ name, username, activities: [{ date, date_precision,
 * year, season, day_count, sport, type, vertical_m, distance_m, duration_s,
 * location }] }]
 */
function familyStats(userId) {
  const q = db.prepare(`SELECT d.date, d.date_precision, d.year, d.season, d.day_count, a.sport, a.type, a.vertical_m, a.distance_m, a.duration_s, a.location
    FROM activities a JOIN days d ON d.id = a.day_id WHERE a.user_id = ? ORDER BY d.date`);
  return [...partners(userId)].map(([id, name]) => ({
    name, username: db.prepare('SELECT username FROM users WHERE id = ?').get(id)?.username, activities: q.all(id),
  }));
}

module.exports = { FamilyError, FamilyPermissionError, mayManage, assertMayRemoveCrew, crewExtras, familyStats, links, requestLink, unlink, answer, partners, syncShared, attachCompanions, canReadTrack, assertOwn, hide, namesOf };
