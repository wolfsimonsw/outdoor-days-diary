// Family (family.js): a crew member paired with another account gets read-only
// copies of the activities it was tagged in, "also there" links the two
// sides' activities of the same date and sport. Made-up accounts and days.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-family-'));
const express = require('express');
const { db } = require('../src/db');
const { createSession } = require('../src/auth');
const store = require('../src/days-store');

const mk = (name) => db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)').run(name, 'x').lastInsertRowid;
const parent = mk('papa');
const kid = mk('leo');
const partner = mk('mia');
const hdr = (u) => ({ Authorization: `Bearer ${createSession(u)}`, 'Content-Type': 'application/json' });
const H = { parent: hdr(parent), kid: hdr(kid), partner: hdr(partner) };
let server;
let base;
const call = (who, method, url, body) => fetch(`${base}${url}`, { method, headers: H[who], body: body ? JSON.stringify(body) : undefined })
  .then(async (r) => ({ status: r.status, body: await r.json() }));
const days = async (who) => (await call(who, 'GET', '/api/days')).body;
const acts = async (who) => (await days(who)).flatMap((d) => d.activities.map((a) => ({ ...a, date: d.date })));

test.before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/days', require('../src/routes/days'));
  app.use('/api/crew', require('../src/routes/crew').router);
  app.use('/api/tracks', require('../src/routes/tracks'));
  app.use((err, req, res, next) => (err.httpStatus ? res.status(err.httpStatus).json({ error: err.message, code: err.code }) : res.status(500).json({ error: err.message }))); // as index.js
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

const addAct = (who, date, activity) => call(who, 'POST', '/api/days/activities', { date, activity });

const allow = (u, allowed) => db.prepare('UPDATE users SET family_manage = ? WHERE id = ?').run(allowed ? 1 : 0, u);

test('pairing a crew member: earlier tagged days show up, follow changes and stay for good', async () => {
  // the parent logged days with the toddler before he had an account
  await addAct('parent', '2025-02-01', { sport: 'ski', type: 'resort', location: 'Kinderland', squad: 'Leo, Mia', notes: 'erster Skitag' });
  await addAct('parent', '2025-02-02', { sport: 'ski', type: 'resort', location: 'Kinderland', squad: 'leo' });
  await addAct('parent', '2025-02-03', { sport: 'ski', type: 'tour', location: 'Allein' });
  const crew = (await call('parent', 'POST', '/api/crew', { name: 'Leo' })).body;
  const leo = crew.find((c) => c.name === 'Leo');
  // unknown account, own account: refused
  assert.strictEqual((await call('parent', 'PUT', `/api/crew/${leo.id}/link`, { username: 'nobody' })).status, 400);
  assert.strictEqual((await call('parent', 'PUT', `/api/crew/${leo.id}/link`, { username: 'papa' })).status, 400);
  const asked = await call('parent', 'PUT', `/api/crew/${leo.id}/link`, { username: 'LEO' });
  assert.deepStrictEqual(asked.body.crew.find((c) => c.id === leo.id).link, { id: asked.body.crew[0].link.id, status: 'pending', username: 'leo' });
  // nothing is shared until the account accepts
  assert.deepStrictEqual(await days('kid'), []);
  const inc = (await call('kid', 'GET', '/api/crew/family')).body.incoming;
  assert.deepStrictEqual(inc.map((l) => [l.owner, l.name, l.status]), [['papa', 'Leo', 'pending']]);
  await call('kid', 'POST', `/api/crew/links/${inc[0].id}`, { accept: true });
  let mine = await acts('kid');
  assert.deepStrictEqual(mine.map((a) => [a.date, a.location, a.squad, a.shared.from]), [
    ['2025-02-01', 'Kinderland', 'papa, Mia', 'papa'], ['2025-02-02', 'Kinderland', 'papa', 'papa']]);
  assert.strictEqual(mine[0].notes, 'erster Skitag');
  assert.strictEqual((await days('kid'))[0].source, 'shared');
  // the parent changes one (the copy follows), untags one and deletes one: those copies stay (permanent)
  await addAct('parent', '2025-02-05', { sport: 'ski', type: 'resort', location: 'Gletscher', squad: 'Leo' });
  const orig = (await acts('parent')).filter((a) => /Kinderland|Gletscher/.test(a.location));
  await call('parent', 'PUT', `/api/days/activities/${orig[0].id}`, { date: '2025-02-01', activity: { ...orig[0], location: 'Zauberteppich' } });
  await call('parent', 'PUT', `/api/days/activities/${orig[1].id}`, { date: '2025-02-02', activity: { ...orig[1], squad: '', location: 'Anderswo' } });
  await call('parent', 'POST', '/api/days/bulk-delete', { activities: [orig[2].id] });
  mine = await acts('kid');
  assert.deepStrictEqual(mine.map((a) => [a.date, a.location, a.shared.frozen]), [
    ['2025-02-01', 'Zauberteppich', false], ['2025-02-02', 'Kinderland', true], ['2025-02-05', 'Gletscher', true]]);
  assert.deepStrictEqual(mine.map((a) => a.shared.from), ['papa', 'papa', 'papa']);
  // copies are read-only; removing one needs the family permission
  const copy = mine[0];
  assert.strictEqual((await call('kid', 'PUT', `/api/days/activities/${copy.id}`, { date: '2025-02-01', activity: { ...copy, location: 'X' } })).status, 400);
  assert.strictEqual((await call('kid', 'POST', '/api/days/bulk-edit', { activities: [copy.id], set: { weather: 'Sonne' } })).status, 400);
  const refused = await call('kid', 'POST', '/api/days/bulk-delete', { activities: [copy.id] });
  assert.deepStrictEqual([refused.status, refused.body.code], [403, 'family_permission']);
  assert.strictEqual((await call('kid', 'DELETE', `/api/days/${copy.day_id}`)).status, 403);
  allow(kid, true);
  await call('kid', 'POST', '/api/days/bulk-delete', { activities: [copy.id] });
  assert.deepStrictEqual((await acts('kid')).map((a) => a.date), ['2025-02-02', '2025-02-05']); // and never copied again
  allow(kid, false);
  // a new tag comes in on the next load
  await addAct('parent', '2025-02-08', { sport: 'ski', type: 'resort', location: 'Kinderland', squad: 'Leo' });
  assert.deepStrictEqual((await acts('kid')).map((a) => a.date), ['2025-02-02', '2025-02-05', '2025-02-08']);
  // the paired account is in the crew lists of both, the crew member is marked
  assert.deepStrictEqual((await call('kid', 'GET', '/api/crew')).body, [{ id: null, name: 'papa', family: true }]);
  assert.deepStrictEqual((await call('parent', 'GET', '/api/crew')).body.find((c) => c.name === 'Leo'), { id: leo.id, name: 'Leo', family: true });
  // both ways: what the kid's account tags "papa" comes to the parent
  await addAct('kid', '2025-02-09', { sport: 'ski', type: 'resort', location: 'Bambini', squad: 'papa' });
  const back = (await acts('parent')).find((a) => a.date === '2025-02-09');
  assert.deepStrictEqual([back.location, back.squad, back.shared.from], ['Bambini', 'Leo', 'Leo']);
  // unpairing and removing the crew member need the permission; the copies stay
  assert.strictEqual((await call('parent', 'DELETE', `/api/crew/${leo.id}/link`)).status, 403);
  assert.strictEqual((await call('parent', 'DELETE', `/api/crew/${leo.id}`)).status, 403);
  allow(parent, true);
  await call('parent', 'DELETE', `/api/crew/${leo.id}/link`);
  assert.deepStrictEqual((await acts('kid')).filter((a) => a.shared_from).map((a) => a.date), ['2025-02-02', '2025-02-05', '2025-02-08']);
  assert.ok((await acts('parent')).some((a) => a.date === '2025-02-09' && a.shared_from));
  assert.deepStrictEqual((await call('kid', 'GET', '/api/crew')).body, []);
  // pair again and unpair taking the copies along (both sides)
  await call('parent', 'PUT', `/api/crew/${leo.id}/link`, { username: 'leo' });
  const again = (await call('kid', 'GET', '/api/crew/family')).body.incoming[0];
  await call('kid', 'POST', `/api/crew/links/${again.id}`, { accept: true });
  assert.strictEqual((await acts('kid')).filter((a) => a.shared_from).length, 3); // no doubles
  await call('parent', 'DELETE', `/api/crew/${leo.id}/link?copies=remove`);
  assert.deepStrictEqual((await acts('kid')).map((a) => [a.date, !!a.shared_from]), [['2025-02-09', false]]);
  assert.ok(!(await acts('parent')).some((a) => a.shared_from));
  allow(parent, false);
});

test('also there: own activities of the same date and sport are linked, not copied', async () => {
  const crew = (await call('partner', 'POST', '/api/crew', { name: 'Papa' })).body;
  const papa = crew.find((c) => c.name === 'Papa');
  await call('partner', 'PUT', `/api/crew/${papa.id}/link`, { username: 'papa' });
  const inc = (await call('parent', 'GET', '/api/crew/family')).body.incoming;
  await call('parent', 'POST', `/api/crew/links/${inc.find((l) => l.owner === 'mia').id}`, { accept: true });
  // both logged the same ski day; Mia tagged Papa
  await addAct('partner', '2025-03-01', { sport: 'ski', type: 'resort', location: 'Stubai', squad: 'Papa', vertical_m: 3000 });
  await addAct('parent', '2025-03-01', { sport: 'ski', type: 'resort', location: 'Stubai' });
  const p = (await acts('parent')).filter((a) => a.date === '2025-03-01');
  assert.strictEqual(p.length, 1); // no copy: the parent has his own
  assert.deepStrictEqual(p[0].companions.map((c) => [c.name, c.sport, c.location, c.vertical_m]), [['mia', 'ski', 'Stubai', 3000]]);
  const m = (await acts('partner')).filter((a) => a.date === '2025-03-01');
  assert.deepStrictEqual(m[0].companions.map((c) => c.name), ['Papa']);
  // a day only Mia logged with Papa tagged: a copy for the parent
  await addAct('partner', '2025-03-02', { sport: 'hiking', type: 'hike', location: 'Nordkette', squad: 'Papa, Anna' });
  const copy = (await acts('parent')).find((a) => a.date === '2025-03-02');
  assert.deepStrictEqual([copy.squad, copy.shared.from], ['mia, Anna', 'mia']);
  // when the parent logs that one himself, the copy goes
  await addAct('parent', '2025-03-02', { sport: 'hiking', type: 'hike', location: 'Nordkette' });
  const both = (await acts('parent')).filter((a) => a.date === '2025-03-02');
  assert.deepStrictEqual(both.map((a) => [!!a.shared_from, a.companions.map((c) => c.name)]), [[false, ['mia']]]);
  assert.ok(store.listDays(parent).every((d) => d.activities.length));
});

test('family dashboard data: the paired accounts with their activities in short', async () => {
  const stats = (await call('parent', 'GET', '/api/crew/family/stats')).body;
  assert.deepStrictEqual(stats.map((m) => m.name), ['mia']);
  assert.ok(stats[0].activities.some((a) => a.date === '2025-03-01' && a.sport === 'ski' && a.vertical_m === 3000));
  assert.deepStrictEqual((await call('kid', 'GET', '/api/crew/family/stats')).body, []); // Leo's pairing was ended
});

test('kid role: only looks – writes refused, accepting a pairing allowed; shared activities can be hidden', async () => {
  const tot = mk('tot');
  H.tot = hdr(tot);
  db.prepare("UPDATE users SET role = 'kid' WHERE id = ?").run(tot);
  const w = await addAct('tot', '2025-04-01', { sport: 'ski', type: 'resort', location: 'X' });
  assert.deepStrictEqual([w.status, w.body.code], [403, 'read_only']);
  assert.strictEqual((await call('tot', 'POST', '/api/crew', { name: 'Papa' })).status, 403);
  assert.strictEqual((await call('tot', 'GET', '/api/days')).status, 200);
  // the parent pairs a crew member with the kid's account; the kid may accept, not decline an accepted one
  const crew = (await call('parent', 'POST', '/api/crew', { name: 'Tot' })).body.find((c) => c.name === 'Tot');
  await addAct('parent', '2025-04-02', { sport: 'ski', type: 'resort', location: 'Bambini', squad: 'Tot' });
  await call('parent', 'PUT', `/api/crew/${crew.id}/link`, { username: 'tot' });
  const inc = (await call('tot', 'GET', '/api/crew/family')).body.incoming[0];
  assert.strictEqual((await call('tot', 'POST', `/api/crew/links/${inc.id}`, { accept: false })).status, 403);
  assert.strictEqual((await call('tot', 'POST', `/api/crew/links/${inc.id}`, { accept: true })).status, 200);
  assert.deepStrictEqual((await acts('tot')).map((a) => [a.date, a.location]), [['2025-04-02', 'Bambini']]);
  // hidden: not in the answer, still stored
  db.prepare('UPDATE users SET show_shared = 0 WHERE id = ?').run(tot);
  assert.deepStrictEqual(await days('tot'), []);
  db.prepare('UPDATE users SET show_shared = 1 WHERE id = ?').run(tot);
  assert.strictEqual((await acts('tot')).length, 1);
});

test('verifier cases: frozen copy survives an own activity, keeps the track, moves along with a new date; PUT day without a copy is 403', async () => {
  const fs2 = require('fs');
  const { TRACK_DIR } = require('../src/db');
  const p2 = mk('p2'); const k2 = mk('k2');
  H.p2 = hdr(p2); H.k2 = hdr(k2);
  const crew = (await call('p2', 'POST', '/api/crew', { name: 'Kim' })).body.find((c) => c.name === 'Kim');
  await call('p2', 'PUT', `/api/crew/${crew.id}/link`, { username: 'k2' });
  await call('k2', 'POST', `/api/crew/links/${(await call('k2', 'GET', '/api/crew/family')).body.incoming[0].id}`, { accept: true });
  const a1 = (await addAct('p2', '2025-05-01', { sport: 'ski', type: 'resort', location: 'A', squad: 'Kim' })).body;
  const orig = a1.activities[0];
  // a made-up track on the original (row + file)
  const tid = db.prepare(`INSERT INTO tracks (user_id, activity_id, day_id, filename, format, summary, points, preview, bbox) VALUES (?, ?, ?, 'x.gpx', 'gpx', '{}', '[]', '[]', '[0,0,0,0]')`).run(p2, orig.id, a1.id).lastInsertRowid;
  fs2.writeFileSync(`${TRACK_DIR}/${tid}.gpx`, '<gpx/>');
  let copy = (await acts('k2'))[0];
  assert.strictEqual(copy.tracks.length, 1);
  // the original moves to another date: the copy moves along and keeps its id
  await call('p2', 'PUT', `/api/days/activities/${orig.id}`, { date: '2025-05-03', activity: { ...orig } });
  const moved = (await acts('k2'))[0];
  assert.deepStrictEqual([moved.id, moved.date], [copy.id, '2025-05-03']);
  // the original is deleted: the copy keeps a track of its own
  await call('p2', 'POST', '/api/days/bulk-delete', { activities: [orig.id] });
  copy = (await acts('k2'))[0];
  assert.strictEqual(copy.tracks.length, 1);
  assert.notStrictEqual(copy.tracks[0].id, tid);
  assert.ok(fs2.existsSync(`${TRACK_DIR}/${copy.tracks[0].id}.gpx`));
  // the kid logs an own ski day on that date: the frozen copy stays
  await addAct('k2', '2025-05-03', { sport: 'ski', type: 'resort', location: 'Own' });
  assert.deepStrictEqual((await acts('k2')).map((a) => [a.location, !!a.shared_from]).sort(), [['A', true], ['Own', false]]);
  // a PUT of the day that leaves the copy out: 403, not 500
  const day = (await days('k2'))[0];
  const r = await call('k2', 'PUT', `/api/days/${day.id}`, { date: day.date, activities: day.activities.filter((a) => !a.shared_from) });
  assert.deepStrictEqual([r.status, r.body.code], [403, 'family_permission']);
});
