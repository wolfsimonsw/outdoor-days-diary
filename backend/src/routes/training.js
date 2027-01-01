// Training: GET / gives the whole analysis (training.js), the profile and
// goals are edited here.
const express = require('express');
const { db } = require('../db');
const { requireAuth } = require('../auth');
const store = require('../days-store');
const SPORTS = require('../../public/app/sports');
const { analyse } = require('../training');

const router = express.Router();
router.use(requireAuth);

const METRICS = ['days', 'activities', 'hours', 'km', 'vertical', 'load', 'airtime'];
const PERIODS = ['week', 'month', 'year', 'season', 'custom'];
const YMD = /^\d{4}-\d{2}-\d{2}$/;

const getProfile = (uid) => db.prepare('SELECT birth_year, sex, hr_max, hr_rest, lthr, weekly_load_target FROM training_profile WHERE user_id = ?').get(uid) || null;
const getGoals = (uid) => db.prepare('SELECT id, title, metric, period, target, sport, type, start_date, end_date FROM training_goals WHERE user_id = ? ORDER BY position, id').all(uid);

/** Today in the browser's time zone (tz = minutes, as getTimezoneOffset). */
function todayFor(req) {
  if (YMD.test(req.query.today || '')) return req.query.today;
  const tz = Number(req.query.tz) || 0;
  return new Date(Date.now() - tz * 60000).toISOString().slice(0, 10);
}

router.get('/', (req, res) => {
  const uid = req.user.id;
  const days = store.listDays(uid);
  // points only of tracks with heart rate (others need nothing but their summary)
  const ids = days.flatMap((d) => d.activities.flatMap((a) => (a.tracks || []).filter((t) => t.avg_hr || t.max_hr).map((t) => t.id)));
  // read one track's points at a time (all at once took 100s of MB – too much for a Pi)
  const q = db.prepare('SELECT points FROM tracks WHERE id = ? AND user_id = ?');
  const streams = { ids, load: (id) => { const row = q.get(id, uid); return row ? JSON.parse(row.points) : null; } };
  const out = analyse({ days, streams, profile: getProfile(uid), goals: getGoals(uid), today: todayFor(req), south: req.user.south });
  out.profile.saved = getProfile(uid);
  res.json(out);
});

const int = (v, lo, hi, name) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < lo || n > hi) throw new store.InputError(`${name} must be a whole number from ${lo} to ${hi}`);
  return n;
};

router.put('/profile', (req, res) => {
  const b = req.body || {};
  const p = {
    birth_year: int(b.birth_year, 1900, new Date().getFullYear(), 'birth_year'),
    sex: b.sex === 'm' || b.sex === 'f' ? b.sex : null,
    hr_max: int(b.hr_max, 120, 230, 'hr_max'),
    hr_rest: int(b.hr_rest, 30, 100, 'hr_rest'),
    lthr: int(b.lthr, 100, 220, 'lthr'),
    weekly_load_target: int(b.weekly_load_target, 0, 5000, 'weekly_load_target'),
  };
  if (p.hr_max && p.hr_rest && p.hr_rest >= p.hr_max) throw new store.InputError('hr_rest must be below hr_max');
  if (p.hr_max && p.lthr && p.lthr >= p.hr_max) throw new store.InputError('lthr must be below hr_max');
  db.prepare(`INSERT INTO training_profile (user_id, birth_year, sex, hr_max, hr_rest, lthr, weekly_load_target, updated_at)
    VALUES (@uid, @birth_year, @sex, @hr_max, @hr_rest, @lthr, @weekly_load_target, datetime('now'))
    ON CONFLICT(user_id) DO UPDATE SET birth_year = @birth_year, sex = @sex, hr_max = @hr_max, hr_rest = @hr_rest,
    lthr = @lthr, weekly_load_target = @weekly_load_target, updated_at = datetime('now')`).run({ uid: req.user.id, ...p });
  res.json(getProfile(req.user.id));
});

function normalizeGoal(b) {
  b = b || {};
  if (!METRICS.includes(b.metric)) throw new store.InputError('Unknown metric');
  if (!PERIODS.includes(b.period)) throw new store.InputError('Unknown period');
  const target = Number(b.target);
  if (!(target > 0) || target > 1e7) throw new store.InputError('Target must be above 0');
  let sport = b.sport || null; let type = b.type || null;
  const s = sport && SPORTS.find((x) => x.key === sport);
  if (sport && !s) throw new store.InputError('Unknown sport');
  if (type && !(s && s.types.some((x) => x.key === type))) throw new store.InputError('Unknown type');
  if (!sport) type = null;
  let start = null; let end = null;
  if (b.period === 'custom') {
    if (!YMD.test(b.start_date || '') || !YMD.test(b.end_date || '') || b.end_date < b.start_date) throw new store.InputError('A custom goal needs a start and an end date');
    start = b.start_date; end = b.end_date;
  }
  const title = String(b.title || '').trim().slice(0, 80) || null;
  return { title, metric: b.metric, period: b.period, target, sport, type, start_date: start, end_date: end };
}

router.post('/goals', (req, res) => {
  const g = normalizeGoal(req.body);
  const pos = db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM training_goals WHERE user_id = ?').get(req.user.id).p;
  db.prepare(`INSERT INTO training_goals (user_id, title, metric, period, target, sport, type, start_date, end_date, position)
    VALUES (@uid, @title, @metric, @period, @target, @sport, @type, @start_date, @end_date, @pos)`).run({ uid: req.user.id, pos, ...g });
  res.status(201).json(getGoals(req.user.id));
});

router.put('/goals/:id', (req, res) => {
  const g = normalizeGoal(req.body);
  const n = db.prepare(`UPDATE training_goals SET title = @title, metric = @metric, period = @period, target = @target, sport = @sport,
    type = @type, start_date = @start_date, end_date = @end_date WHERE id = @id AND user_id = @uid`).run({ id: Number(req.params.id), uid: req.user.id, ...g }).changes;
  if (!n) return res.status(404).json({ error: 'Not found' });
  res.json(getGoals(req.user.id));
});

router.delete('/goals/:id', (req, res) => {
  db.prepare('DELETE FROM training_goals WHERE id = ? AND user_id = ?').run(Number(req.params.id), req.user.id);
  res.json(getGoals(req.user.id));
});

module.exports = router;
