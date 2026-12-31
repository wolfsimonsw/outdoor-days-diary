// Season passes: what the FTT (or any other season pass) cost per season,
// for the user and family members. Only the prices are stored; days and
// cost per day are counted in the browser from the activities (lib.js
// passStats): a day counts for a pass when one of its ski activities has
// the pass name in "Liftkarte / Pass", for a member when that activity also
// has the member in its crew.
//   GET    /api/passes        all of the user's passes, newest season first
//   PUT    /api/passes        { id?, season, name, price, family, members: [{ name, price }], day_price,
//                              valid_from, valid_to }
//                            – saves one (with id: that one; else the one of that season and name)
//   DELETE /api/passes/:id
const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../auth');

const router = express.Router();
router.use(requireAuth);

class PassInputError extends Error {}

const rowOut = (r) => ({
  id: r.id, season: r.season, name: r.name, price: r.price, family: r.family === 1,
  members: JSON.parse(r.members || '[]'), day_price: r.day_price, valid_from: r.valid_from, valid_to: r.valid_to,
});
const list = (userId) => db.prepare('SELECT * FROM season_passes WHERE user_id = ? ORDER BY season DESC, valid_from, name COLLATE NOCASE')
  .all(userId).map(rowOut);

/** A price in euros: empty = unknown (null), else 0 … 100,000 with cents. */
function price(v, what) {
  if (v === null || v === undefined || v === '') return null;
  const n = typeof v === 'number' ? v : Number(String(v).replace(/[€\s]/g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < 0 || n > 100000) throw new PassInputError(`${what} must be a price from 0 to 100000`);
  return Math.round(n * 100) / 100;
}
const cleanName = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

function normalize(b) {
  const season = String(b?.season ?? '').trim();
  // as the app shows seasons: '2025/26' (Aug–Jul) or '2026' (southern mode)
  if (!/^\d{4}(\/\d{2})?$/.test(season)) throw new PassInputError('season must look like 2025/26 or 2026');
  const name = cleanName(b.name) || 'FTT';
  if (name.length > 60) throw new PassInputError('Pass name must be at most 60 characters');
  const family = b.family === true;
  const raw = Array.isArray(b.members) ? b.members : [];
  if (raw.length > 12) throw new PassInputError('At most 12 members');
  const seen = new Set();
  const members = [];
  for (const m of raw) {
    const n = cleanName(m?.name);
    if (!n) continue;
    if (n.length > 60) throw new PassInputError('Name must be 1-60 characters');
    if (seen.has(n.toLowerCase())) continue;
    seen.add(n.toLowerCase());
    members.push({ name: n, price: family ? null : price(m.price, 'Member price') });
  }
  if (family && !members.length) throw new PassInputError('A family pass needs at least one member');
  // validity: both dates or none (none = the whole season)
  const date = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const s = String(v);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(`${s}T00:00:00Z`))) throw new PassInputError('Dates must look like 2026-10-01');
    return s;
  };
  const from = date(b.valid_from);
  const to = date(b.valid_to);
  if (!from !== !to) throw new PassInputError('Give both dates of the validity, or none');
  if (from && to < from) throw new PassInputError('The validity must end after it starts');
  if (from && (Date.parse(to) - Date.parse(from)) / 86400000 > 731) throw new PassInputError('A pass is valid for two years at most');
  return { season, name, price: price(b.price, 'Price'), family, members, day_price: price(b.day_price, 'Day ticket price'), valid_from: from, valid_to: to };
}

router.get('/', (req, res) => res.json(list(req.user.id)));

router.put('/', (req, res) => {
  let p;
  try { p = normalize(req.body); } catch (e) {
    if (e instanceof PassInputError) return res.status(400).json({ error: e.message });
    throw e;
  }
  const uid = req.user.id;
  const id = req.body.id != null ? Number(req.body.id) : null;
  const vals = [p.season, p.name, p.price, p.family ? 1 : 0, JSON.stringify(p.members), p.day_price, p.valid_from, p.valid_to];
  try {
    if (id) {
      const n = db.prepare(`UPDATE season_passes SET season = ?, name = ?, price = ?, family = ?, members = ?, day_price = ?,
        valid_from = ?, valid_to = ? WHERE id = ? AND user_id = ?`).run(...vals, id, uid).changes;
      if (!n) return res.status(404).json({ error: 'Not found' });
    } else {
      db.prepare(`INSERT INTO season_passes (season, name, price, family, members, day_price, valid_from, valid_to, user_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (user_id, season, name) DO UPDATE SET price = excluded.price, family = excluded.family,
          members = excluded.members, day_price = excluded.day_price, valid_from = excluded.valid_from, valid_to = excluded.valid_to`).run(...vals, uid);
    }
  } catch (e) {
    if (/UNIQUE/.test(e.message)) return res.status(409).json({ error: 'This season already has a pass with that name' });
    throw e;
  }
  res.json(list(uid));
});

router.delete('/:id', (req, res) => {
  db.prepare('DELETE FROM season_passes WHERE id = ? AND user_id = ?').run(Number(req.params.id), req.user.id);
  res.json(list(req.user.id));
});

module.exports = router;
