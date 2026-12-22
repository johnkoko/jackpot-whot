// Two phones on Team 1 against the computer team, photographed in each of the three looks.
// Run: node looks-check.js [port]   (server must be running). Screenshots go to ./shots/looks.
const { chromium } = require('playwright-core');
const fs = require('fs'), os = require('os'), path = require('path');
const PORT = Number(process.argv[2]) || 3000, BASE = `http://localhost:${PORT}`;
const OUT = path.join(__dirname, 'shots', 'looks');
const fail = (m) => { console.error('FAIL:', m); process.exit(1); };

function findBrowser() {
  const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  for (const d of fs.readdirSync(cache).filter((x) => x.startsWith('chromium_headless_shell-')).sort().reverse())
    for (const sub of fs.readdirSync(path.join(cache, d))) {
      const exe = path.join(cache, d, sub, 'chrome-headless-shell');
      if (fs.existsSync(exe)) return exe;
    }
  fail('no cached headless Chromium found');
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ executablePath: findBrowser() });
  const problems = [];
  const watch = (pg, who) => { pg.on('pageerror', (e) => problems.push(`${who}: ${e.message}`)); pg.on('dialog', (d) => d.accept()); };
  const host = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage(); watch(host, 'host');
  await host.goto(`${BASE}/host`);
  await host.waitForSelector('.lobby, #table');
  if (await host.$('#reset')) { await host.click('#reset'); await host.waitForSelector('.lobby'); }
  while (await host.$('[data-kick]')) { await host.click('[data-kick]'); await host.waitForTimeout(80); }
  if ((await host.$$('.lobby .seat')).length !== 4) fail('lobby should show exactly two teams (four seats)');
  await host.click('[data-bots="2"]');
  await host.waitForFunction(() => /Robo/.test(document.body.innerText));

  const phones = [];
  for (const name of ['Ada', 'Bola']) {
    const pg = await (await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true })).newPage(); watch(pg, name);
    await pg.goto(BASE); await pg.waitForSelector('#name');
    await pg.fill('#name', name); await pg.tap('.team[data-team="1"]'); await pg.tap('#join');
    await pg.waitForSelector('.status');
    phones.push(pg);
  }
  const setLook = async (k) => {
    for (let i = 0; i < 3 && (await host.evaluate(() => document.body.dataset.design)) !== k; i++) { await host.click('#nextLook'); await host.waitForTimeout(150); }
    for (const pg of phones) await pg.waitForFunction((d) => document.body.dataset.design === d, k);
  };
  for (const k of ['A', 'B', 'C']) {
    await setLook(k);
    await host.screenshot({ path: path.join(OUT, `${k}-host-lobby.png`) });
    await phones[0].screenshot({ path: path.join(OUT, `${k}-phone-lobby.png`) });
  }
  await host.waitForFunction(() => !document.getElementById('start').disabled);
  await host.click('#start');
  for (const pg of phones) await pg.waitForSelector('.hand .card');
  const count = (pg) => pg.$$eval('.hand .card', (c) => c.length);
  // Wait for a human turn (the computer passes by itself), then photograph that phone in each look.
  const humanTurn = async () => {
    for (let i = 0; i < 200; i++) { const c = await Promise.all(phones.map(count)); if (c.includes(5)) return phones[c.indexOf(5)]; await host.waitForTimeout(200); }
    fail('the computer players never passed a card to a human');
  };
  for (const k of ['A', 'B', 'C']) {
    await setLook(k);
    const pg = await humanTurn();
    await pg.tap('.hand .card:nth-child(2)');
    await pg.waitForTimeout(250);
    await pg.screenshot({ path: path.join(OUT, `${k}-phone-turn.png`) });
    await host.screenshot({ path: path.join(OUT, `${k}-host-table.png`) });
    await pg.tap('#pass');
    await pg.waitForFunction(() => document.querySelectorAll('.hand .card').length === 4);
  }
  // Keep playing (humans pass a random card) until the computer team scores by itself.
  const t0 = Date.now();
  while (!(await host.evaluate(() => /Robo \w+ called it/.test(document.body.innerText)))) {
    if (Date.now() - t0 > 240000) fail('computer team did not score in 4 minutes');
    const c = await Promise.all(phones.map(count));
    if (c.includes(5)) { const pg = phones[c.indexOf(5)]; await pg.tap(`.hand .card:nth-child(${1 + Math.floor(Math.random() * 5)})`); await pg.tap('#pass'); }
    await host.waitForTimeout(250);
  }
  await host.screenshot({ path: path.join(OUT, 'C-host-computer-jackpot.png') });
  if (problems.length) fail(problems.join('\n'));
  console.log('PASS: two teams only, computer team added, three looks switch on host and phones, computer team passes and scores by itself.');
  await browser.close();
})().catch((e) => fail(e.stack));
