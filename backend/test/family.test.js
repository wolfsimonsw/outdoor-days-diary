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
  await new Promise((r) => { server = app.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => server.close());

const addAct = (who, date, activity) => call(who, 'POST', '/api/days/activities', { date, activity });

test('pairing a crew member: earlier tagged days show up, follow changes and go again', async () => {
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
  // the parent changes one and removes the tag from the other: the copies follow
  const orig = (await acts('parent')).filter((a) => a.location === 'Kinderland');
  await call('parent', 'PUT', `/api/days/activities/${orig[0].id}`, { date: '2025-02-01', activity: { ...orig[0], location: 'Zauberteppich' } });
  await call('parent', 'PUT', `/api/days/activities/${orig[1].id}`, { date: '2025-02-02', activity: { ...orig[1], squad: '' } });
  mine = await acts('kid');
  assert.deepStrictEqual(mine.map((a) => [a.date, a.location]), [['2025-02-01', 'Zauberteppich']]);
  assert.strictEqual((await days('kid')).length, 1); // the emptied day went too
  // copies are read-only; deleting one hides it for good
  const copy = mine[0];
  assert.strictEqual((await call('kid', 'PUT', `/api/days/activities/${copy.id}`, { date: '2025-02-01', activity: { ...copy, location: 'X' } })).status, 400);
  assert.strictEqual((await call('kid', 'POST', '/api/days/bulk-edit', { activities: [copy.id], set: { weather: 'Sonne' } })).status, 400);
  await call('kid', 'POST', '/api/days/bulk-delete', { activities: [copy.id] });
  assert.deepStrictEqual(await acts('kid'), []);
  // a new tag comes in on the next load
  await addAct('parent', '2025-02-08', { sport: 'ski', type: 'resort', location: 'Kinderland', squad: 'Leo' });
  assert.deepStrictEqual((await acts('kid')).map((a) => a.date), ['2025-02-08']);
  // ending the pairing takes the copies away
  await call('parent', 'DELETE', `/api/crew/${leo.id}/link`);
  assert.deepStrictEqual(await acts('kid'), []);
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
