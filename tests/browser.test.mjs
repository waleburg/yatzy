// Two people play in a real browser, each on their own "iPhone". Skipped unless BROWSER is set
// (webkit is what Safari is built on). It needs the local server and Playwright:
//   npm --prefix server run dev                                   (in one terminal)
//   npm --prefix tests ci && npx --prefix tests playwright install webkit
//   BROWSER=webkit node --test tests/browser.test.mjs
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';

const name = process.env.BROWSER, opts = {skip: !name && 'BROWSER not set', timeout: 180000};
const SERVER = 'http://localhost:8787', PAGE = 'http://localhost:8771/';   // the only address the server accepts besides the real one
const TYPES = {'.html': 'text/html', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/json'};
let site, browser, devices;

before(async () => {
  if (!name) return;
  site = createServer(async (req, res) => {
    const path = new URL(req.url, PAGE).pathname.replace(/^\/$/, '/index.html');
    try {
      const body = await readFile(new URL('..' + path, import.meta.url));
      res.writeHead(200, {'content-type': TYPES[extname(path)] || 'text/plain'}).end(body);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(ok => site.listen(8771, ok));
  const pw = createRequire(import.meta.url)('playwright');
  devices = pw.devices;
  browser = await pw[name].launch();
});
after(async () => { if (browser) await browser.close(); if (site){ site.closeAllConnections(); site.close(); } });

// One phone at a table. sheet: which score sheet, 'new' or 'old'.
async function phone(room, sheet){
  const context = await browser.newContext({...devices['iPhone 15'], locale: 'de-CH', timezoneId: 'Europe/Zurich', reducedMotion: 'reduce', serviceWorkers: 'block'});
  await context.addInitScript(([server, sheet]) => {
    localStorage.setItem('yatzy-dev-server', server);
    localStorage.setItem('yatzy-sheet', sheet);
    localStorage.setItem('yatzy-sheet-known', 'true');
  }, [SERVER, sheet]);
  const page = await context.newPage(), errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(PAGE + '#' + room);
  return {page, errors,
    sit: async nick => { await page.fill('#nick', nick); await page.click('#joinBtn'); await page.locator('#join').waitFor({state: 'hidden'}); },
    // rolls once and writes into the first free box
    turn: async () => {
      await page.waitForFunction(() => { const b = document.querySelector('#primary'); return !b.disabled && b.textContent === 'Würfeln'; });
      await page.click('#primary');
      const box = page.locator(sheet === 'new' ? '#cards:not(.wait) .fld:not(:disabled)' : '#rows:not(.wait) .opt').first();
      await box.click();
      await page.waitForFunction(() => /eintragen|streichen/.test(document.querySelector('#primary').textContent));
      await page.click('#primary');
      await page.waitForTimeout(650);   // against double taps the buttons sleep for a moment after an entry
    }};
}
const table = room => fetch(`${SERVER}/tables/${room}`).then(r => r.json()).then(r => r.data);
const newRoom = () => 'raum-browser-' + Math.random().toString(36).slice(2, 10);

test('two people play a whole game, one on each score sheet', opts, async () => {
  const room = newRoom(), a = await phone(room, 'new'), b = await phone(room, 'old');
  await a.sit('Anna');
  await b.page.getByRole('heading', {name: 'Anna lädt dich ein'}).waitFor();
  await b.sit('Ben');
  // still empty, and the new sheet already says whose side is whose
  await a.page.locator('.cards .who.opp', {hasText: 'Ben'}).first().waitFor();
  assert.deepEqual(await a.page.locator('.cards .who > span').allTextContents(), ['Anna', 'Ben', 'Anna', 'Ben']);
  for (let i = 0; i < 15; i++){ await a.turn(); await b.turn(); }
  for (const p of [a, b]) await p.page.locator('#overCard').waitFor();
  const st = await table(room);
  assert.equal(st.status, 'over');
  assert.equal(st.history.length, 1);
  await b.page.waitForFunction(() => { const r = document.querySelector('#overCard').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; });   // he had scrolled down to the last box
  await b.page.click('#primary');
  await a.page.locator('#overCard').waitFor({state: 'hidden'});
  assert.equal((await table(room)).status, 'playing');
  assert.deepEqual([...a.errors, ...b.errors], []);
});

test('an emptied table comes back, and a table leaves the list', opts, async () => {
  const room = newRoom(), a = await phone(room, 'new'), b = await phone(room, 'new');
  await a.sit('Anna'); await b.sit('Ben');
  await a.turn();
  const menu = async (p, page) => { await p.page.click('#menuBtn'); await p.page.click(page); };
  await menu(a, '#goTables');
  await a.page.click('#menuClear'); await a.page.click('#confirmYes');
  await b.page.getByRole('button', {name: 'Alles zurückholen'}).click();
  await a.page.locator('#join').waitFor({state: 'hidden'});
  assert.equal((await table(room)).seats.p2.nick, 'Ben');

  await menu(a, '#goTables');
  await a.page.click('#tablesNew');                       // another table, so the first one can go
  await a.page.getByRole('heading', {name: 'Neuer Tisch'}).waitFor();
  await a.sit('Anna');
  await menu(a, '#goTables');
  await a.page.click('#tablesEdit');
  await a.page.getByRole('button', {name: 'Tisch entfernen: Anna gegen Ben'}).click();
  await a.page.getByRole('button', {name: 'Entfernen', exact: true}).click();
  await a.page.getByText('Tisch mit Ben entfernt.').waitFor();
  assert.equal(await a.page.locator('#tablesList li').count(), 1);
  assert.equal((await table(room)).seats.p1.nick, 'Anna');   // nothing changes for Ben
  assert.deepEqual([...a.errors, ...b.errors], []);
});
