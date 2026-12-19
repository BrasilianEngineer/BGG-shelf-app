// End-to-end tests: run the real app in headless Chromium against mocked
// BoardGameGeek responses. No BGG account, token or network access needed.
//
//   npm install
//   npx playwright install chromium
//   npm test
//
// Screenshots of each step are written to tests/output/ for a visual check.
const path = require('path');
const fs = require('fs');
const assert = require('assert/strict');
const { chromium } = require('playwright');
const { serve } = require('./server');
const bgg = require('./fixtures/bgg');
const png = require('./fixtures/png');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(__dirname, 'output');
const CSV = path.join(__dirname, 'fixtures', 'collection-sample.csv');
const PORT = 8790;
const ALL = bgg.games.length + bgg.expansions.length;   // stored records
const SHELF = bgg.games.length + 1;                      // grid: base games + the expansion whose base isn't owned
const APP = `http://localhost:${PORT}/`;

const results = [];
async function test(name, fn) {
  try { await fn(); results.push(['ok', name]); console.log(`  ok    ${name}`); }
  catch (e) { results.push(['FAIL', name]); console.log(`  FAIL  ${name}\n        ${e.message.split('\n').join('\n        ')}`); }
}

// Mock BGG: the first collection request answers 202 (queued), like the real API.
async function mockBgg(ctx, calls = { collection: 0, thing: 0, auth: [] }) {
  await ctx.route('https://boardgamegeek.com/xmlapi2/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    calls.auth.push(req.headers().authorization);
    const headers = { 'access-control-allow-origin': '*', 'content-type': 'text/xml' };
    if (url.pathname.endsWith('/collection')) {
      calls.collection++;
      if (calls.collection === 1) return route.fulfill({ status: 202, headers, body: '<message>Your request for this collection has been accepted and will be processed.</message>' });
      return route.fulfill({ status: 200, headers, body: bgg.collectionXml(url.searchParams.get('subtype')) });
    }
    calls.thing++;
    const ids = url.searchParams.get('id').split(',').map(Number);
    return route.fulfill({ status: 200, headers, body: bgg.thingXml(ids) });
  });
  const colours = [[122, 74, 58], [110, 90, 42], [47, 74, 110], [107, 106, 46], [94, 107, 90], [74, 90, 107]];
  let n = 0;
  await ctx.route('https://cf.geekdo-images.com/**', (route) => route.fulfill({
    status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'image/png' }, body: png(600, 800, colours[n++ % colours.length]),
  }));
  return calls;
}

const readStore = (page, store, key) => page.evaluate(([store, key]) => new Promise((resolve, reject) => {
  const open = indexedDB.open('game-shelf');
  open.onerror = () => reject(open.error);
  open.onsuccess = () => {
    const s = open.result.transaction(store).objectStore(store);
    const q = key == null ? s.getAll() : s.get(key);
    q.onsuccess = () => resolve(q.result);
  };
}), [store, key]);

const titles = (page) => page.$$eval('.card .ttl', (els) => els.map((e) => e.textContent));
const shot = (page, name, opts = {}) => page.screenshot({ path: path.join(OUT, name + '.png'), ...opts });

async function syncWith(page, username = 'someuser', token = 'tok-123') {
  await page.goto(APP + '#/sync');
  await page.fill('#username', username);
  await page.fill('#token', token);
  await page.click('[data-sync]');
  await page.waitForFunction(() => document.querySelector('.ok')?.textContent.includes('Sync complete') || document.querySelector('.error'), null, { timeout: 30000 });
  const error = await page.$('.error');
  if (error) throw new Error('Sync failed: ' + await error.textContent());
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const server = await serve(ROOT, PORT);
  const browser = await chromium.launch();
  const newContext = () => browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });

  console.log('API sync');
  {
    const ctx = await newContext();
    const calls = await mockBgg(ctx);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await test('empty shelf points to sync', async () => {
      await page.goto(APP);
      await page.waitForSelector('.empty');
      assert.match(await page.textContent('.empty'), /shelf is empty/i);
      await shot(page, 'api-01-empty');
    });

    await test('sync button enables once username and token are entered', async () => {
      await page.goto(APP + '#/sync');
      assert.equal(await page.isDisabled('[data-sync]'), true);
      await page.fill('#username', 'someuser');
      await page.fill('#token', 'tok-123');
      assert.equal(await page.isDisabled('[data-sync]'), false);
    });

    await test('sync retries the queued (202) collection, asks for expansions, sends the token, fetches details', async () => {
      await syncWith(page);
      await shot(page, 'api-02-synced');
      assert.equal(calls.collection, 3, 'collection requests: 202, base games, expansions');
      assert.equal(calls.thing, 1, 'thing requests');
      assert.ok(calls.auth.every((a) => a === 'Bearer tok-123'), 'Authorization header');
    });

    await test('games are stored with details and downsized box art', async () => {
      const games = await readStore(page, 'games');
      assert.equal(games.length, ALL, 'duplicate collection entry collapsed');
      const w = games.find((g) => g.id === 68448);
      assert.equal(w.rank, 118);
      assert.equal(w.weight, 2.3112);
      assert.deepEqual(w.playerPoll.best, [4, 5]);
      assert.deepEqual(w.playerPoll.notRec, [1, 2]);
      assert.equal(w.categories[0].name, 'Ancient');
      assert.match(w.description, /Ancient World\.\n\nGather resources & develop/);
      assert.deepEqual(w.baseIds, [], 'a base game has no base');
      const leaders = games.find((g) => g.id === 110308);
      assert.equal(leaders.subtype, 'boardgameexpansion');
      assert.deepEqual(leaders.baseIds, [68448]);
      // Blobs can't leave the page, so check their type inside it.
      const types = await page.evaluate(() => new Promise((resolve) => {
        indexedDB.open('game-shelf').onsuccess = (e) => {
          const q = e.target.result.transaction('images').objectStore('images').getAll();
          q.onsuccess = () => resolve(q.result.map((i) => i.blob.type));
        };
      }));
      assert.equal(types.length, ALL);
      assert.ok(types.every((t) => t === 'image/webp'), types.join(', '));
    });

    await test('grid shows a card per game with weight and rank; expansions sit under their base game', async () => {
      await page.click('[data-back]');
      await page.waitForSelector('.card');
      const t = await titles(page);
      assert.equal(t.length, SHELF);
      assert.ok(!t.includes('7 Wonders: Leaders') && !t.includes('7 Wonders: Cities'), 'owned expansions hidden: ' + t.join(', '));
      assert.ok(t.includes('QE: Commodities'), 'an expansion whose base game is not owned stays in the grid');
      assert.match(await page.textContent('a.card[href="#/game/68448"]'), /2\.31[\s\S]*#118[\s\S]*\+2 exp/);
      assert.match(await page.textContent('a.card[href="#/game/360699"]'), /Expansion/);
      assert.match(await page.textContent('#sub'), new RegExp(`^${SHELF} games`));
      await shot(page, 'api-03-grid');
    });

    await test('detail view shows players, ranks and tags; a tag can become primary', async () => {
      await page.click('a.card[href="#/game/68448"]');
      await page.waitForSelector('.hero-title h1');
      assert.equal(await page.textContent('.hero-title h1'), '7 Wonders');
      assert.match(await page.textContent('.stats'), /best 4–5/);
      assert.equal(await page.textContent('.tag.primary[data-primary="theme"]'), 'Ancient · primary');
      await page.click('button.tag[data-value="Economic"]');
      assert.equal(await page.textContent('.tag.primary[data-primary="theme"]'), 'Economic · primary');
      await shot(page, 'api-04-detail', { fullPage: true });
    });

    await test('detail lists the base game’s expansions; an expansion links back to its base', async () => {
      assert.deepEqual(await page.$$eval('.xlist .xn', (els) => els.map((e) => e.textContent)), ['7 Wonders: Leaders', '7 Wonders: Cities']);
      assert.match(await page.textContent('.h2-row'), /2 in collection/);
      await page.click('a.xrow[href="#/game/110308"]');
      await page.waitForFunction(() => document.querySelector('.hero-title h1')?.textContent === '7 Wonders: Leaders');
      assert.match(await page.textContent('.detail'), /Expansion for[\s\S]*7 Wonders/);
      assert.equal(await page.$('.h2-row'), null, 'an expansion lists no expansions');
      await shot(page, 'api-04b-expansion', { fullPage: true });
      await page.click('[data-back]');
      await page.waitForFunction(() => document.querySelector('.hero-title h1')?.textContent === '7 Wonders');
      await page.click('[data-back]');
    });

    await test('filter sheet: sort by weight, best at 2', async () => {
      await page.click('.pill-btn:has-text("Filters")');
      await page.waitForSelector('.sheet');
      await page.click('.seg button[data-value="weight"]');
      await page.click('.players button[data-value="2"]');
      assert.ok(await page.$('.sheet'), 'sheet stays open while choosing');
      assert.equal(await page.textContent('#sheet-cta'), 'Show 2 games');
      await shot(page, 'api-05-sheet');
      await page.click('#sheet-cta');
      await page.waitForSelector('.sheet', { state: 'detached' });
      assert.deepEqual(await titles(page), ['7 Wonders Duel', 'The Castles of Burgundy']);
    });

    await test('primary-theme override is used by the theme filter', async () => {
      await page.click('[aria-label^="Remove filter"]');
      await page.click('.pill-btn:has-text("Filters")');
      await page.click('.chip[data-toggle="themes"][data-value="Economic"]');
      await page.click('#sheet-cta');
      await page.waitForSelector('.sheet', { state: 'detached' });
      try {
        // 7 Wonders via the override; Brass lists Economic first. Agricola lists Animals first.
        assert.deepEqual((await titles(page)).sort(), ['7 Wonders', 'Brass: Birmingham']);
      } finally {
        await page.click('[aria-label^="Remove filter"]');
      }
    });

    await test('search filters by name', async () => {
      await page.fill('#search', 'duel');
      assert.deepEqual(await titles(page), ['7 Wonders Duel']);
      await page.fill('#search', 'leaders');
      assert.deepEqual(await titles(page), ['7 Wonders'], 'an expansion’s name finds its base game');
      await page.fill('#search', '');
    });

    await test('works offline after a reload (service worker + IndexedDB)', async () => {
      await page.reload();
      await page.waitForFunction(() => navigator.serviceWorker.controller);
      await ctx.setOffline(true);
      await page.reload();
      await page.waitForSelector('.card');
      assert.equal((await titles(page)).length, SHELF);
      await shot(page, 'api-06-offline');
      await ctx.setOffline(false);
    });

    await test('a rejected token shows an error', async () => {
      await ctx.unroute('https://boardgamegeek.com/xmlapi2/**');
      await ctx.route('https://boardgamegeek.com/xmlapi2/**', (r) => r.fulfill({ status: 401, body: 'Unauthorized' }));
      await page.goto(APP + '#/sync');
      await page.click('[data-sync]');
      await page.waitForSelector('.error', { timeout: 10000 });
      assert.match(await page.textContent('.error'), /token/i);
      await shot(page, 'api-07-error');
    });

    await test('no uncaught page errors', async () => assert.deepEqual(errors, []));
    await ctx.close();
  }

  console.log('CSV import');
  {
    const ctx = await newContext();
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    await test('CSV parser handles quotes, escaped quotes and commas inside fields', async () => {
      await page.goto(APP);
      const rows = await page.evaluate(async () => {
        const { parseCsv } = await import('/js/csv.js');
        return parseCsv('a,b,c\r\n"x, y","say ""hi""",\n"multi\nline",2,3\n');
      });
      assert.deepEqual(rows, [['a', 'b', 'c'], ['x, y', 'say "hi"', ''], ['multi\nline', '2', '3']]);
    });

    await test('expansions are matched to their base game by name', async () => {
      const links = await page.evaluate(async () => {
        const { linkExpansionsByName } = await import('/js/csv.js');
        const E = 'boardgameexpansion';
        const games = linkExpansionsByName([
          { id: 1, name: '7 Wonders', subtype: 'boardgame' },
          { id: 2, name: '7 Wonders Duel', subtype: 'boardgame' },
          { id: 3, name: '7 Wonders: Leaders', subtype: E },
          { id: 4, name: '7 Wonders Duel: Pantheon', subtype: E },
          { id: 5, name: '7 Wonders Babel', subtype: E },
          { id: 6, name: 'QE: Commodities', subtype: E },
        ]);
        return Object.fromEntries(games.filter((g) => g.subtype === E).map((g) => [g.name, g.baseIds]));
      });
      assert.deepEqual(links, { '7 Wonders: Leaders': [1], '7 Wonders Duel: Pantheon': [2], '7 Wonders Babel': [], 'QE: Commodities': [] });
    });

    await test('import needs no token and skips expansions when switched off', async () => {
      await page.goto(APP + '#/sync');
      assert.equal(await page.getAttribute('[data-setting="includeExpansions"]', 'aria-checked'), 'true', 'expansions on by default');
      await page.click('[data-setting="includeExpansions"]');
      await page.setInputFiles('#csv-file', CSV);
      await page.waitForSelector('[role="status"]');
      assert.match(await page.textContent('[role="status"]'), /^7 games imported · 1 expansion skipped/);
      await shot(page, 'csv-01-imported');
    });

    await test('imported values match the export', async () => {
      const w = await readStore(page, 'games', 68448);
      assert.equal(w.weight, 2.3145);
      assert.equal(w.rank, 119);
      assert.deepEqual([w.minPlayers, w.maxPlayers], [2, 7]);
      assert.deepEqual(w.playerPoll, { votes: 1, best: [4, 5], rec: [3, 6, 7], notRec: [2] });
      assert.equal(w.minAge, 10);
      assert.deepEqual(w.categories, []);

      const everdell = await readStore(page, 'games', 332398);
      assert.equal(everdell.rank, null, 'rank 0 means unranked');
      const container = await readStore(page, 'games', 229892);
      assert.equal(container.myRating, 8);
      assert.equal(container.numPlays, 3);
      const powerGrid = await readStore(page, 'games', 2651);
      assert.equal(powerGrid.name, 'Power Grid (Recharged Version)');
      assert.equal(await readStore(page, 'games', 360699), undefined, 'expansion skipped');
    });

    await test('grid shows imported games with tinted placeholders', async () => {
      await page.click('[data-back]');
      await page.waitForSelector('.card');
      assert.equal((await titles(page)).length, 7);
      assert.match(await page.textContent('#sub'), /imported/);
      await shot(page, 'csv-02-grid');
    });

    await test('rank sort with best-at-2 filter works on imported data', async () => {
      await page.click('.pill-btn:has-text("Filters")');
      await page.click('.seg button[data-value="rank"]');
      await page.click('.players button[data-value="2"]');
      await page.click('#sheet-cta');
      await page.waitForSelector('.sheet', { state: 'detached' });
      assert.deepEqual(await titles(page), ['The Castles of Burgundy', '7 Wonders Duel']);
      await page.click('[aria-label^="Remove filter"]');
    });

    await test('import with expansions on links them to their base game', async () => {
      await page.goto(APP + '#/sync');
      await page.click('[data-setting="includeExpansions"]');
      // The sample export plus an expansion of a game in it.
      const extra = '"7 Wonders: Leaders","110308","0","0","0","1","0","0","0","0","0","0","0","3","","","","","","1","6.9","7.6","2.39","0","1","thing","7 Wonders: Leaders","2","8","40","40","40","2011","","","10+","","","","","","","expansion"\n';
      const csv = fs.readFileSync(CSV, 'utf8').replace(/\n?$/, '\n') + extra;
      await page.setInputFiles('#csv-file', { name: 'collection.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
      await page.waitForFunction(() => /7 games and 2 expansions imported/.test(document.querySelector('[role="status"]')?.textContent));
      assert.deepEqual((await readStore(page, 'games', 110308)).baseIds, [68448]);
      assert.deepEqual((await readStore(page, 'games', 360699)).baseIds, []);
      await page.click('[data-back]');
      await page.waitForSelector('.card');
      const t = await titles(page);
      assert.equal(t.length, 8, 'base games plus the unmatched expansion: ' + t.join(', '));
      assert.ok(!t.includes('7 Wonders: Leaders'));
      assert.match(await page.textContent('a.card[href="#/game/68448"]'), /\+1 exp/);
      await shot(page, 'csv-03-expansions');
    });

    await test('a later API sync upgrades imported games in place', async () => {
      await mockBgg(ctx);
      await syncWith(page);
      const w = await readStore(page, 'games', 68448);
      assert.equal(w.categories[0].name, 'Ancient');
      assert.ok(w.image && w.detailsAt);
    });

    await test('a file that is not a BGG export is rejected', async () => {
      await page.goto(APP + '#/sync');
      await page.setInputFiles('#csv-file', { name: 'other.csv', mimeType: 'text/csv', buffer: Buffer.from('name,price\nfoo,1\n') });
      await page.waitForSelector('.error[role="status"]');
      assert.match(await page.textContent('.error[role="status"]'), /doesn’t look like a BoardGameGeek collection export/);
    });

    await test('no uncaught page errors', async () => assert.deepEqual(errors, []));
    await ctx.close();
  }

  await browser.close();
  server.close();
  const failed = results.filter(([r]) => r === 'FAIL').length;
  console.log(`\n${results.length - failed} passed, ${failed} failed. Screenshots: ${path.relative(process.cwd(), OUT)}`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
