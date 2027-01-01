// Milestones (1.1.21): firsts in skiing / snowboarding – first chairlift,
// first black run … – for the user (crew_id NULL) or one of the user's crew
// members (a child, usually). Catalogue: public/app/milestones-data.js
// (shared with the browser); 'custom' = own title. Only what the user
// records is stored; what the log shows by itself (first ski day, 10 ski
// days …) is detected in the browser.
//
// Family (family.js): records cross an ACCEPTED pairing read-only –
// - the account paired with a crew member sees what the owner recorded
//   about that crew member as its own ("Du"), by = the owner;
// - the owner sees the paired account's own records (crew_id NULL) on the
//   crew member, and what other owners paired with that account recorded
//   about it (both parents see all of the child's milestones).
const { db } = require('./db');
const MILESTONES = require('../public/app/milestones-data.js');

const KEYS = new Set(MILESTONES.map((m) => m.key));

class MilestoneError extends Error {}

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const username = (id) => db.prepare('SELECT username FROM users WHERE id = ?').get(id)?.username || null;

/** Rows with the activity's place (it may be another account's) and, for a shared copy, its original's id. */
const rowsWhere = (where, ...args) => db.prepare(`SELECT m.id, m.user_id, m.crew_id, m.key, m.title, m.date, m.activity_id, m.note, m.created_at,
    a.location AS place, a.shared_from AS activity_from
  FROM milestones m LEFT JOIN activities a ON a.id = m.activity_id
  WHERE ${where} ORDER BY m.date IS NULL, m.date, m.id`).all(...args);

const item = (r, editable, by = null) => ({
  id: r.id, key: r.key, title: r.title, date: r.date, activity_id: r.activity_id, activity_from: r.activity_from || null,
  note: r.note, place: r.place || null, editable, by,
});

/**
 * Everyone the user records milestones for, with the records:
 * { people: [{ id: 'self' | 'crew:<id>', name, crewId, account, items: [...] }] }.
 * Items of other accounts are read-only (editable false, by = their user name).
 */
function listFor(userId) {
  const me = db.prepare('SELECT id, username FROM users WHERE id = ?').get(userId);
  const self = { id: 'self', name: me?.username || '', crewId: null, account: null, items: [] };
  self.items.push(...rowsWhere('m.user_id = ? AND m.crew_id IS NULL', userId).map((r) => item(r, true)));
  // what owners paired with me recorded about me (as their crew member)
  for (const l of db.prepare("SELECT crew_id, owner_id FROM crew_links WHERE user_id = ? AND status = 'accepted'").all(userId)) {
    const by = username(l.owner_id);
    self.items.push(...rowsWhere('m.user_id = ? AND m.crew_id = ?', l.owner_id, l.crew_id).map((r) => item(r, false, by)));
  }
  const people = [self];
  const crew = db.prepare(`SELECT c.id, c.name, l.user_id AS linked, l.status FROM crew_members c LEFT JOIN crew_links l ON l.crew_id = c.id
    WHERE c.user_id = ? ORDER BY c.name COLLATE NOCASE`).all(userId);
  for (const c of crew) {
    const p = { id: `crew:${c.id}`, name: c.name, crewId: c.id, account: null, items: rowsWhere('m.user_id = ? AND m.crew_id = ?', userId, c.id).map((r) => item(r, true)) };
    if (c.linked && c.status === 'accepted') {
      const acc = username(c.linked);
      p.account = acc;
      // the account's own records about itself …
      p.items.push(...rowsWhere('m.user_id = ? AND m.crew_id IS NULL', c.linked).map((r) => item(r, false, acc)));
      // … and what other owners paired with it recorded (the other parent)
      for (const l of db.prepare("SELECT crew_id, owner_id FROM crew_links WHERE user_id = ? AND status = 'accepted' AND owner_id != ?").all(c.linked, userId)) {
        const by = username(l.owner_id);
        p.items.push(...rowsWhere('m.user_id = ? AND m.crew_id = ?', l.owner_id, l.crew_id).map((r) => item(r, false, by)));
      }
    }
    people.push(p);
  }
  return { people };
}

const dateOrNull = (v) => {
  if (v === undefined || v === null || v === '') return null;
  const s = String(v).trim();
  const ok = /^\d{4}-\d{2}-\d{2}$/.test(s) && (() => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s; // 2025-02-30 is no date
  })();
  if (!ok) throw new MilestoneError('date must be a date YYYY-MM-DD');
  return s;
};
const noteOrNull = (v) => {
  if (v === undefined || v === null) return null;
  const s = String(v).trim();
  if (s.length > 300) throw new MilestoneError('note must be at most 300 characters');
  return s || null;
};
const titleOf = (v) => {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  if (!s) throw new MilestoneError('title is required for a custom milestone');
  if (s.length > 80) throw new MilestoneError('title must be at most 80 characters');
  return s;
};
const crewOf = (userId, v) => {
  if (v === undefined || v === null || v === '' || v === 'self') return null;
  const id = Number(v);
  if (!Number.isInteger(id) || !db.prepare('SELECT 1 FROM crew_members WHERE id = ? AND user_id = ?').get(id, userId)) throw new MilestoneError('Crew member not found');
  return id;
};
const activityOf = (userId, v) => {
  if (v === undefined || v === null || v === '') return null;
  const id = Number(v);
  // own activities and the shared copies in the user's log (copies are permanent)
  if (!Number.isInteger(id) || !db.prepare('SELECT 1 FROM activities WHERE id = ? AND user_id = ?').get(id, userId)) throw new MilestoneError('Activity not found');
  return id;
};

/**
 * Records a milestone: one row per user + person + key (a second POST of the
 * same key updates it); 'custom' always adds a row. Returns the row id.
 */
function save(userId, body) {
  const b = body || {};
  const key = String(b.key ?? '').trim();
  if (key !== 'custom' && !KEYS.has(key)) throw new MilestoneError('Unknown milestone');
  const crewId = crewOf(userId, b.crew_id);
  const row = {
    title: key === 'custom' ? titleOf(b.title) : null,
    date: dateOrNull(b.date),
    activity_id: activityOf(userId, b.activity_id),
    note: noteOrNull(b.note),
  };
  if (key !== 'custom') {
    const old = db.prepare('SELECT id FROM milestones WHERE user_id = ? AND crew_id IS ? AND key = ? ORDER BY id LIMIT 1').get(userId, crewId, key);
    if (old) {
      db.prepare('UPDATE milestones SET date = ?, activity_id = ?, note = ? WHERE id = ?').run(row.date, row.activity_id, row.note, old.id);
      return old.id;
    }
  }
  return Number(db.prepare('INSERT INTO milestones (user_id, crew_id, key, title, date, activity_id, note) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(userId, crewId, key, row.title, row.date, row.activity_id, row.note).lastInsertRowid);
}

/** Changes date, activity, note (and a custom one's title); fields left out stay. false = not the user's. */
function update(userId, id, body) {
  const old = db.prepare('SELECT * FROM milestones WHERE id = ? AND user_id = ?').get(Number(id), userId);
  if (!old) return false;
  const b = body || {};
  const row = {
    title: old.key === 'custom' && has(b, 'title') ? titleOf(b.title) : old.title,
    date: has(b, 'date') ? dateOrNull(b.date) : old.date,
    activity_id: has(b, 'activity_id') ? activityOf(userId, b.activity_id) : old.activity_id,
    note: has(b, 'note') ? noteOrNull(b.note) : old.note,
  };
  db.prepare('UPDATE milestones SET title = ?, date = ?, activity_id = ?, note = ? WHERE id = ?').run(row.title, row.date, row.activity_id, row.note, old.id);
  return true;
}

/** Deletes one of the user's own records. false = not the user's. */
function remove(userId, id) {
  return db.prepare('DELETE FROM milestones WHERE id = ? AND user_id = ?').run(Number(id), userId).changes > 0;
}

module.exports = { MILESTONES, MilestoneError, listFor, save, update, remove };
