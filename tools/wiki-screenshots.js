#!/usr/bin/env node
// Re-shoots every screenshot of the wiki (docs/wiki/images/*.webp) from the
// made-up demo data of tools/demo-data.js – never from a real diary.
//
//   node tools/wiki-screenshots.js [--only name,name] [--keep]
//
// Starts its own server (temporary data and backup folders, free port),
// seeds it, runs the Immich stand-in, then takes each shot with Playwright:
// English UI, light mode, desktop 1280 px wide, phone 390 px at 2×, saved as
// WebP (quality 0.86). --keep leaves the server running (the URL and the
// demo accounts' passwords are printed) to look around afterwards.
//
// Needs playwright-core (e.g. `npm i --no-save playwright-core` in a scratch
// folder and NODE_PATH pointing there) and a Chromium: CHROME=/path/to/chrome,
// else Playwright's own download.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');
const { chromium } = require('playwright-core');
const { seedAll, immichServer } = require('./demo-data.js');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'docs/wiki/images');
const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const keep = args.includes('--keep');

const freePort = () => new Promise((res) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// [name, device, hash, steps(page, info) – optional, element selector – optional]
// device: 'desk' 1280×860, 'desk900' 1280×900, 'phone' 390×844 @2×, 'desk2x' 1280×860 @2× (element shots)
const SHOTS = [
  ['overview', 'desk', '#/'],
  ['phone-overview', 'phone', '#/'],
  ['ski-season', 'desk', '#/ski', (p, i) => p.click(`[data-period="${i.prevSeason}"]`)],
  ['tour-log', 'desk', '#/tourbook', (p, i) => p.click(`[data-period="${i.prevSeason}"]`)],
  ['season-pass', 'desk2x', '#/ski', (p, i) => p.click(`[data-period="${i.prevSeason}"]`), '.pass-card'],
  ['days', 'desk', '#/days'],
  ['phone-days', 'phone', '#/days'],
  ['days-select', 'desk', '#/days', async (p) => {
    await p.click('#ds-select');
    for (const k of [0, 1, 3, 4]) await p.locator('.dayrow[data-act]').nth(k).click(); // the list redraws after each
  }],
  ['bulk-edit', 'desk', '#/days', async (p) => {
    await p.click('#ds-select');
    for (const k of [0, 1, 3, 4]) await p.locator('.dayrow[data-act]').nth(k).click(); // the list redraws after each
    await p.click('#ds-bulk [data-edit]');
  }],
  ['day', 'desk', (i) => `#/day/${i.twoActivityDay}`, () => sleep(1500)],
  ['phone-day', 'phone', (i) => `#/day/${i.twoActivityDay}`, () => sleep(1500)],
  ['phone-immich', 'phone', (i) => `#/day/${i.twoActivityDay}`, async (p) => {
    await p.waitForSelector('.imm-strip', { timeout: 10000 });
    await sleep(800);
    await p.evaluate(() => { document.querySelector('.imm-strip').scrollIntoView({ block: 'center' }); });
  }],
  ['phone-form', 'phone', '#/days', (p) => p.evaluate(() => openForm())],
  ['phone-form-gear', 'phone', (i) => `#/day/${i.twoActivityDay}`, async (p) => {
    await p.evaluate(() => { const d = App.days.find((x) => x.id === Number(location.hash.split('/')[2])); openForm(d, { act: d.activities[0] }); });
    await sleep(900);
    await p.evaluate(() => document.querySelector('[data-gearpick]').scrollIntoView({ block: 'center' }));
  }],
  ['training', 'desk', '#/training', () => sleep(1000)],
  ['map', 'desk', '#/map', () => sleep(2500)],
  ['more', 'desk', '#/settings'],
  ['garmin-connect', 'desk', '#/settings', async (p) => {
    await p.click('#garmin-card summary');
    await sleep(600);
    await p.evaluate(() => { document.querySelector('#garmin-card').scrollIntoView(); scrollBy(0, -80); });
  }],
  ['admin-backups', 'desk', '#/admin'],
  ['import', 'desk', '#/import'],
  ['skiline-import', 'desk2x', '#/import', async (p, i) => {
    await p.setInputFiles('#skiline-input', i.skilineFile);
    await p.waitForSelector('#skl-go', { timeout: 10000 });
    await p.evaluate(() => { document.querySelector('#skiline-drop').closest('.card').id = 'shot-skiline'; });
  }, '#shot-skiline'],
  ['duplicates', 'desk', '#/duplicates', () => sleep(1500)],
  ['duplicates-compare', 'desk', '#/duplicates', async (p) => { await p.click('[data-compare-btn]'); await sleep(2000); }],
  ['gear', 'desk', '#/gear'],
  ['phone-gear', 'phone', '#/gear'],
  ['gear-item', 'desk', (i) => `#/gear/${i.gear['Road shoes']}`],
  ['gear-form', 'desk', (i) => `#/gear/${i.gear['Road shoes']}`, async (p) => { await p.click('#gear-edit'); await sleep(600); }],
  ['costs', 'desk900', '#/costs'],
  ['family', 'desk900', '#/family', (p, i) => p.click(`[data-fp="${i.prevSeason}"]`)],
  ['phone-family-pairing', 'phone', '#/family', async (p) => { await p.click('#fam-setup summary'); await sleep(400); await p.evaluate(() => scrollTo(0, document.querySelector('#fam-setup').getBoundingClientRect().top + scrollY - 72)); }], // just below the header
  ['phone-family-also-there', 'phone', (i) => `#/day/${i.alsoThereDay}`, async (p) => {
    await p.waitForSelector('.act-companions');
    await p.evaluate(() => document.querySelector('.act-companions').scrollIntoView({ block: 'center' }));
  }],
  ['phone-milestones', 'phone', '#/milestones', null, null, (i) => ({ odd_ms_person: `crew:${i.crew.Leo}` })],
];

const DEVICES = {
  desk: { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 1 },
  desk900: { viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1 },
  desk2x: { viewport: { width: 1280, height: 860 }, deviceScaleFactor: 2 },
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'odd-shots-'));
  for (const d of ['data', 'backups', 'out']) fs.mkdirSync(path.join(tmp, d));
  const port = await freePort();
  const immichPort = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, ['src/index.js'], {
    cwd: path.join(ROOT, 'backend'),
    env: { ...process.env, PORT: String(port), HOST_BIND: '127.0.0.1', DATA_DIR: path.join(tmp, 'data'), BACKUP_DIR: path.join(tmp, 'backups'), TZ: 'Europe/Vienna', GARMIN_SYNC_HOURS: '0' },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  process.on('exit', () => { if (!keep) server.kill(); });
  let up = false;
  for (let k = 0; k < 50 && !up; k++) { await sleep(200); up = await fetch(`${base}/health`).then((r) => r.ok, () => false); }
  if (!up) throw new Error('The server did not start');

  const outDir = path.join(tmp, 'out');
  await seedAll(base, outDir, new Date().toISOString().slice(0, 10), immichPort);
  const immich = immichServer(outDir, immichPort);
  const info = JSON.parse(fs.readFileSync(path.join(outDir, 'info.json'), 'utf8'));
  info.skilineFile = path.join(outDir, 'skiline-demo.json');
  const tokens = JSON.parse(fs.readFileSync(path.join(outDir, 'tokens.json'), 'utf8'));
  // one backup for the Admin page
  const api = (m, p, b) => fetch(base + p, { method: m, headers: { Authorization: `Bearer ${tokens.anna}`, 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined });
  await api('PUT', '/api/backups/settings', { enabled: true });
  await api('POST', '/api/backups');
  await sleep(1500);

  const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
  const encoder = await browser.newPage();
  let done = 0;
  for (const [name, device, hash, steps, element, storage] of SHOTS) {
    if (only && !only.includes(name)) continue;
    const ctx = await browser.newContext({ ...DEVICES[device], colorScheme: 'light', locale: 'en-GB', timezoneId: 'Europe/Vienna' });
    await ctx.addInitScript(([tok, extra]) => {
      localStorage.setItem('odd_token', tok);
      localStorage.setItem('odd_lang', 'en');
      for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, v);
    }, [tokens.anna, storage ? storage(info) : {}]);
    const page = await ctx.newPage();
    page.on('pageerror', (e) => console.error(`${name}: ${e.message}`));
    await page.goto(base + '/' + (typeof hash === 'function' ? hash(info) : hash));
    await page.waitForSelector('main > *', { timeout: 10000 });
    await sleep(1200);
    if (steps) { await steps(page, info); await sleep(700); }
    const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
    if (wide) console.error(`${name}: wider than the screen`);
    // an element shot: the fixed header would cover the element's top
    if (element) await page.addStyleTag({ content: '.topbar { visibility: hidden !important; }' });
    const png = element ? await page.locator(element).first().screenshot() : await page.screenshot();
    const webp = await encoder.evaluate(async (b64) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const c = document.createElement('canvas');
      c.width = img.naturalWidth; c.height = img.naturalHeight;
      c.getContext('2d').drawImage(img, 0, 0);
      return c.toDataURL('image/webp', 0.86).split(',')[1];
    }, png.toString('base64'));
    fs.writeFileSync(path.join(OUT, `${name}.webp`), Buffer.from(webp, 'base64'));
    await ctx.close();
    done++;
    console.log(`${name}.webp`);
  }
  await browser.close();
  console.log(`${done} screenshots in ${path.relative(process.cwd(), OUT)}`);
  if (keep) {
    console.log(`Still running: ${base} (anna / demo-anna-1, lena / demo-lena-1, leo / demo-leo-1) – Ctrl+C to stop`);
    return;
  }
  immich.close();
  server.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
})().catch((e) => { console.error(e.stack || e.message); process.exit(1); });
