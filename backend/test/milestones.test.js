// Milestones (milestones.js): records per person and key, custom ones,
// validation, and the read-only view across an accepted family pairing.
// Made-up accounts, crew and days.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-milestones-'));
const express = require('express');
const { db } = require('../src/db');
const { createSession } = require('../src/auth');
const MILESTONES = require('../public/app/milestones-data.js');

const mk = (name) => db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)').run(name, 'x').lastInsertRowid;
const dad = mk('testdad');
const kid = mk('testkid');
const mum = mk('testmum');
const other = mk('stranger');
const hdr = (u) => ({ Authorization: `Bearer ${createSession(u)}`, 'Content-Type': 'application/json' });
const H = { dad: hdr(dad), kid: hdr(kid), mum: hdr(mum), other: hdr(other) };
let server;
let base;
const call = (who, method, url, body) => fetch(`${base}${url}`, { method, headers: H[who], body: body ? JSON.stringify(body) : undefined })
  .then(async (r) => ({ status: r.status, body: await r.json() }));
const person = (list, id) => list.people.find((p) => p.id === id);

test.before(async () => {
  const app = express();
  app.use(express.json());
  app.use('/api/days', require('../src/routes/days'));
  app.use('/api/crew', require('../src/routes/crew').router);
  app.use('/api/milestones', require('../src/routes/milestones').router);
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

test('the catalogue: unique keys, known groups and sports, auto rules', () => {
  assert.strictEqual(new Set(MILESTONES.map((m) => m.key)).size, MILESTONES.length);
  assert.ok(!MILESTONES.some((m) => m.key === 'custom'));
  for (const m of MILESTONES) {
    assert.ok(m.label && m.group && m.icon, m.key);
    assert.ok(m.sports.length && m.sports.every((s) => ['ski', 'snowboard'].includes(s)), m.key);
    if (m.auto) assert.match(m.auto, /^(first_ski|first_snowboard|first_tour|vert1000|days:\d+)$/, m.key);
  }
});

let crewKid;
let actDad;
test('recording: one per person and key, custom ones, edit and delete', async () => {
  const crew = (await call('dad', 'POST', '/api/crew', { name: 'Kiddo' })).body;
  crewKid = crew.find((c) => c.name === 'Kiddo').id;
  await call('dad', 'POST', '/api/days/activities', { date: '2026-01-10', activity: { sport: 'ski', type: 'resort', location: 'Übungshang', squad: 'Kiddo' } });
  actDad = (await call('dad', 'GET', '/api/days')).body[0].activities[0].id;

  let r = await call('dad', 'POST', '/api/milestones', { crew_id: crewKid, key: 'chairlift', date: '2026-01-10', activity_id: actDad, note: 'mit Papa' });
  assert.strictEqual(r.status, 201);
  // the same key again updates the row
  r = await call('dad', 'POST', '/api/milestones', { crew_id: crewKid, key: 'chairlift', date: '2026-01-11', note: '' });
  let kp = person(r.body, `crew:${crewKid}`);
  assert.deepStrictEqual(kp.items.map((i) => [i.key, i.date, i.activity_id, i.note, i.editable, i.by]), [['chairlift', '2026-01-11', null, null, true, null]]);
  assert.deepStrictEqual([kp.name, kp.crewId, kp.account], ['Kiddo', crewKid, null]);
  // my own (no crew_id), with an activity: its place comes along
  r = await call('dad', 'POST', '/api/milestones', { key: 'first_black', date: '2026-01-10', activity_id: actDad });
  assert.deepStrictEqual(person(r.body, 'self').items.map((i) => [i.key, i.place]), [['first_black', 'Übungshang']]);
  assert.strictEqual(person(r.body, 'self').name, 'testdad');
  // custom ones: always a new row, title required
  await call('dad', 'POST', '/api/milestones', { crew_id: crewKid, key: 'custom', title: 'Erster Kaiserschmarrn', date: '2026-01-12' });
  r = await call('dad', 'POST', '/api/milestones', { crew_id: crewKid, key: 'custom', title: '  Eigene   Ski  ' });
  kp = person(r.body, `crew:${crewKid}`);
  assert.deepStrictEqual(kp.items.filter((i) => i.key === 'custom').map((i) => i.title).sort(), ['Eigene Ski', 'Erster Kaiserschmarrn']);
  // edit: fields left out stay
  const cm = kp.items.find((i) => i.key === 'chairlift');
  r = await call('dad', 'PUT', `/api/milestones/${cm.id}`, { note: 'ganz allein' });
  assert.deepStrictEqual(person(r.body, `crew:${crewKid}`).items.find((i) => i.id === cm.id).note, 'ganz allein');
  assert.strictEqual(person(r.body, `crew:${crewKid}`).items.find((i) => i.id === cm.id).date, '2026-01-11');
  const undated = kp.items.find((i) => i.title === 'Eigene Ski');
  r = await call('dad', 'DELETE', `/api/milestones/${undated.id}`);
  assert.strictEqual(r.status, 200);
  assert.ok(!person(r.body, `crew:${crewKid}`).items.some((i) => i.id === undated.id));
});

test('validation and permissions', async () => {
  const bad = async (who, body, msg) => {
    const r = await call(who, 'POST', '/api/milestones', body);
    assert.strictEqual(r.status, 400, JSON.stringify(body));
    assert.match(r.body.error, msg);
  };
  await bad('dad', { key: 'nope' }, /Unknown milestone/);
  await bad('dad', { key: 'custom', title: ' ' }, /title is required/);
  await bad('dad', { key: 'custom', title: 'x'.repeat(81) }, /at most 80/);
  await bad('dad', { key: 'chairlift', date: '2026-02-30' }, /date must be/);
  await bad('dad', { key: 'chairlift', date: '10.01.2026' }, /date must be/);
  await bad('dad', { key: 'chairlift', note: 'x'.repeat(301) }, /at most 300/);
  await bad('dad', { key: 'chairlift', activity_id: 999999 }, /Activity not found/);
  // someone else's crew member or activity
  await bad('other', { key: 'chairlift', crew_id: crewKid }, /Crew member not found/);
  await bad('other', { key: 'chairlift', activity_id: actDad }, /Activity not found/);
  const mine = person((await call('dad', 'GET', '/api/milestones')).body, 'self').items[0];
  assert.strictEqual((await call('other', 'PUT', `/api/milestones/${mine.id}`, { note: 'x' })).status, 404);
  assert.strictEqual((await call('other', 'DELETE', `/api/milestones/${mine.id}`)).status, 404);
  assert.strictEqual((await call('dad', 'PUT', `/api/milestones/${mine.id}`, { date: 'gestern' })).status, 400);
  // nothing of the dad's shows for a stranger
  assert.deepStrictEqual((await call('other', 'GET', '/api/milestones')).body, { people: [{ id: 'self', name: 'stranger', crewId: null, account: null, items: [] }] });
});

test('family: paired accounts see each other\'s records read-only, in both directions', async () => {
  // before the pairing is accepted, nothing crosses
  await call('dad', 'PUT', `/api/crew/${crewKid}/link`, { username: 'testkid' });
  assert.deepStrictEqual(person((await call('kid', 'GET', '/api/milestones')).body, 'self').items, []);
  const inc = (await call('kid', 'GET', '/api/crew/family')).body.incoming;
  await call('kid', 'POST', `/api/crew/links/${inc[0].id}`, { accept: true });
  // the kid records one himself, on the shared copy of the dad's day
  const copy = (await call('kid', 'GET', '/api/days')).body[0].activities[0];
  assert.strictEqual(copy.shared_from, actDad);
  let r = await call('kid', 'POST', '/api/milestones', { key: 'first_ski_day', date: '2026-01-10', activity_id: copy.id });
  const own = person(r.body, 'self').items.find((i) => i.key === 'first_ski_day');
  assert.deepStrictEqual([own.editable, own.activity_id, own.activity_from], [true, copy.id, actDad]); // the copy, and its original
  // the kid's "Du": his own + the dad's records about Kiddo (read-only, by the dad)
  const self = person(r.body, 'self');
  assert.deepStrictEqual(self.items.map((i) => [i.key, i.editable, i.by]).sort(), [
    ['chairlift', false, 'testdad'], ['custom', false, 'testdad'], ['first_ski_day', true, null]]);
  // the dad's Kiddo: his own + the kid's own (read-only, by the kid), account named
  r = await call('dad', 'GET', '/api/milestones');
  const kp = person(r.body, `crew:${crewKid}`);
  assert.strictEqual(kp.account, 'testkid');
  assert.deepStrictEqual(kp.items.filter((i) => !i.editable).map((i) => [i.key, i.by, i.place, i.activity_from]), [['first_ski_day', 'testkid', 'Übungshang', actDad]]);
  // the dad's own records (crew_id NULL) stay his: the kid doesn't see first_black
  assert.ok(!self.items.some((i) => i.key === 'first_black'));
  // read-only means read-only: the kid can't change the dad's row
  const dads = self.items.find((i) => i.key === 'chairlift');
  assert.strictEqual((await call('kid', 'PUT', `/api/milestones/${dads.id}`, { note: 'x' })).status, 404);
  assert.strictEqual((await call('kid', 'DELETE', `/api/milestones/${dads.id}`)).status, 404);

  // the other parent, paired with the kid too, sees what the dad recorded
  const mc = (await call('mum', 'POST', '/api/crew', { name: 'Kleiner' })).body.find((c) => c.name === 'Kleiner');
  await call('mum', 'PUT', `/api/crew/${mc.id}/link`, { username: 'testkid' });
  const inc2 = (await call('kid', 'GET', '/api/crew/family')).body.incoming.find((l) => l.owner === 'testmum');
  await call('kid', 'POST', `/api/crew/links/${inc2.id}`, { accept: true });
  await call('mum', 'POST', '/api/milestones', { crew_id: mc.id, key: 'gondola', date: '2026-01-20' });
  const mumsView = person((await call('mum', 'GET', '/api/milestones')).body, `crew:${mc.id}`);
  assert.deepStrictEqual(mumsView.items.map((i) => [i.key, i.editable, i.by]).sort(), [
    ['chairlift', false, 'testdad'], ['custom', false, 'testdad'], ['first_ski_day', false, 'testkid'], ['gondola', true, null]]);
  const kidsView = person((await call('kid', 'GET', '/api/milestones')).body, 'self');
  assert.ok(kidsView.items.some((i) => i.key === 'gondola' && i.by === 'testmum'));

  // without the pairing the view ends (unpairing has its own rules: set directly);
  // the crew member's records go with it (ON DELETE CASCADE)
  db.prepare('DELETE FROM crew_links WHERE crew_id = ?').run(crewKid);
  assert.ok(!person((await call('kid', 'GET', '/api/milestones')).body, 'self').items.some((i) => i.by === 'testdad'));
  assert.strictEqual(person((await call('dad', 'GET', '/api/milestones')).body, `crew:${crewKid}`).account, null);
  db.prepare('DELETE FROM crew_members WHERE id = ?').run(crewKid);
  assert.strictEqual(db.prepare('SELECT COUNT(*) AS n FROM milestones WHERE user_id = ? AND crew_id IS NOT NULL').get(dad).n, 0);
});

test('deleting the activity keeps the milestone without it', async () => {
  const d = (await call('dad', 'GET', '/api/days')).body[0];
  await call('dad', 'DELETE', `/api/days/${d.id}`);
  const m = person((await call('dad', 'GET', '/api/milestones')).body, 'self').items.find((i) => i.key === 'first_black');
  assert.deepStrictEqual([m.date, m.activity_id, m.place], ['2026-01-10', null, null]);
});
