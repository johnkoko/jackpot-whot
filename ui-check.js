// Drives the real screens in a headless browser: one host screen and four phones,
// using only taps and typing. Saves screenshots to ./shots.
// Run: node ui-check.js [port=3210]   (server must be running)
const { chromium } = require('playwright-core');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = Number(process.argv[2]) || 3210;
const BASE = `http://localhost:${PORT}`;
const SHOTS = path.join(__dirname, 'shots');
const fail = (m) => { console.error('FAIL:', m); process.exit(1); };

function findBrowser() {
  const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  const dirs = fs.readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell-')).sort().reverse();
  for (const d of dirs) {
    for (const sub of fs.readdirSync(path.join(cache, d))) {
      const exe = path.join(cache, d, sub, 'chrome-headless-shell');
      if (fs.existsSync(exe)) return exe;
    }
  }
  fail('no cached headless Chromium found');
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({ executablePath: findBrowser() });
  const problems = [];
  const watch = (page, who) => {
    page.on('pageerror', (e) => problems.push(`${who}: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && problems.push(`${who}: ${m.text()}`));
    page.on('dialog', (d) => d.accept());
  };

  const hostCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const host = await hostCtx.newPage(); watch(host, 'host');
  await host.goto(`${BASE}/host`);
  await host.waitForSelector('.lobby, #table');
  // Start from a clean lobby whatever the server was doing before.
  if (await host.$('#reset')) { await host.click('#reset'); await host.waitForSelector('.lobby'); }
  while (await host.$('[data-kick]')) { await host.click('[data-kick]'); await host.waitForTimeout(80); }

  const names = ['Ada', 'Bola', 'Chidi', 'Dayo'];
  const phones = [];
  for (let i = 0; i < 4; i++) {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
    const p = await ctx.newPage(); watch(p, names[i]);
    await p.goto(BASE);
    await p.waitForSelector('#name');
    const team = Math.floor(i / 2) + 1;
    if (i % 2) { // team first, then name
      await p.tap(`.team[data-team="${team}"]`);
      await p.fill('#name', names[i]);
    } else { // name first, then team
      await p.fill('#name', names[i]);
      await p.tap(`.team[data-team="${team}"]`);
    }
    if ((await p.inputValue('#name')) !== names[i]) fail(`${names[i]}: name was wiped when picking a team`);
    if (i === 0) await p.screenshot({ path: path.join(SHOTS, '1-phone-join.png') });
    await p.tap('#join');
    await p.waitForSelector('.status');
    phones.push(p);
  }
  await host.waitForFunction(() => !document.getElementById('start').disabled);
  await host.screenshot({ path: path.join(SHOTS, '2-host-lobby.png') });
  await phones[0].screenshot({ path: path.join(SHOTS, '3-phone-lobby.png') });

  await host.click('#start');
  await host.waitForSelector('#table .seat');
  for (const p of phones) await p.waitForSelector('#app .hand .card');
  await host.screenshot({ path: path.join(SHOTS, '4-host-table.png') });

  const cardCount = (p) => p.$$eval('#app .hand .card', (c) => c.length);
  const counts = await Promise.all(phones.map(cardCount));
  if (counts.slice().sort().join() !== '4,4,4,5') fail(`hands are ${counts}`);

  // Pass six cards round the table by tapping.
  for (let k = 0; k < 6; k++) {
    const i = (await Promise.all(phones.map(cardCount))).indexOf(5);
    if (i < 0) fail('nobody holds five cards');
    const p = phones[i];
    if (k === 0) {
      if (!(await p.$eval('#pass', (b) => b.disabled))) fail('Pass is enabled before a card is chosen');
      await p.tap('#app .hand .card:nth-child(2)');
      await p.screenshot({ path: path.join(SHOTS, '5-phone-my-turn.png') });
    } else await p.tap('#app .hand .card:nth-child(2)');
    await p.tap('#pass');
    await p.waitForFunction(() => document.querySelectorAll('#app .hand .card').length === 4);
    await host.waitForTimeout(150);
    if (k === 0) await host.screenshot({ path: path.join(SHOTS, '6-host-card-moving.png') });
  }
  const waiting = phones[(await Promise.all(phones.map(cardCount))).indexOf(4)];
  await waiting.screenshot({ path: path.join(SHOTS, '7-phone-waiting.png') });

  // Suspect sheet, then a wrong Suspect.
  await phones[0].tap('#suspect');
  await phones[0].waitForSelector('#sheet [data-target]');
  await phones[0].screenshot({ path: path.join(SHOTS, '8-phone-suspect.png') });
  await phones[0].tap('#sheet [data-target]');
  await host.waitForFunction(() => /2 suspects left|Caught!/.test(document.body.innerText));
  await phones[0].waitForTimeout(300);
  if (await phones[0].$('#sheet .shown')) { // the caller sees the three cards
    if ((await phones[0].$$('#sheet .shown .card')).length !== 3) fail('caller should see exactly three cards');
    await phones[0].screenshot({ path: path.join(SHOTS, '9b-phone-cards-shown.png') });
    await phones[0].tap('#sheet #no');
  }
  for (const p of phones.slice(1)) if (await p.$('#sheet .shown')) fail('another phone saw the shown cards');
  await host.screenshot({ path: path.join(SHOTS, '9-host-suspect-wrong.png') });

  // A wrong Jackpot call.
  await phones[2].tap('#jackpot');
  await phones[2].waitForSelector('#sheet #yes');
  await phones[2].tap('#yes');
  await host.waitForFunction(() => /loses a (letter|suspect)/.test(document.body.innerText));

  // Reload a phone mid-game: it must come back with the same cards.
  const before = await phones[1].$$eval('#app .hand .card', (c) => c.map((x) => x.dataset.id).sort().join());
  await phones[1].reload();
  await phones[1].waitForSelector('#app .hand .card');
  const after = await phones[1].$$eval('#app .hand .card', (c) => c.map((x) => x.dataset.id).sort().join());
  if (before !== after) fail('hand changed after reloading the phone');

  // Play on with taps until someone can be called, then call a real Jackpot.
  const shapes = (p) => p.$$eval('#app .hand .card > svg', (s) => s.map((x) => x.getAttribute('aria-label')));
  let won = false;
  for (let k = 0; k < 400 && !won; k++) {
    const hands = await Promise.all(phones.map(shapes));
    const holder = hands.findIndex((h) => h.some((s) => h.filter((x) => x === s).length >= 4));
    if (holder >= 0) {
      const partner = phones[(holder + 2) % 4]; // Ada+Bola are team 1, Chidi+Dayo team 2
      const partnerIdx = holder % 2 === 0 ? holder + 1 : holder - 1;
      await phones[partnerIdx].tap('#jackpot');
      await phones[partnerIdx].tap('#sheet #yes');
      await host.waitForFunction(() => /JACKPOT!/.test(document.querySelector('.felt').innerText));
      await host.screenshot({ path: path.join(SHOTS, '10-host-jackpot.png') });
      await phones[partnerIdx].screenshot({ path: path.join(SHOTS, '11-phone-jackpot.png') });
      won = true; break;
    }
    const i = hands.findIndex((h) => h.length === 5);
    const h = hands[i];
    const count = (s) => h.filter((x) => x === s).length;
    const worst = h.map((s, j) => [count(s) + Math.random() * 0.5, j]).sort((a, b) => a[0] - b[0])[0][1];
    await phones[i].tap(`#app .hand .card:nth-child(${worst + 1})`);
    await phones[i].tap('#pass');
    await phones[i].waitForFunction(() => document.querySelectorAll('#app .hand .card').length === 4);
    await host.waitForTimeout(30);
  }
  if (!won) fail('no four of a kind in 400 passes');
  const lit = await host.$$eval('.letters b.lit', (b) => b.length);
  if (lit !== 1) fail(`leaderboard shows ${lit} lit letters, expected 1`);

  if (problems.length) fail('browser errors:\n' + problems.join('\n'));
  console.log('PASS: join (name-first and team-first), start, tap-to-pass, suspect, wrong jackpot, reload, real jackpot. Screenshots in ./shots');
  await browser.close();
})().catch((e) => fail(e.stack));
