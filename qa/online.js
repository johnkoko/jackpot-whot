// Checks the online version end to end in a real browser: a host screen, four phones, a game code.
// Run: node qa/online.js [address]   e.g. node qa/online.js http://localhost:8799  (after: npm run online)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright-core');

const BASE = (process.argv[2] || 'http://localhost:8799').replace(/\/$/, '');
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok }); console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`); };

function findBrowser() {
  const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  if (!fs.existsSync(cache)) return undefined;
  for (const d of fs.readdirSync(cache).filter((d) => d.startsWith('chromium_headless_shell-')).sort().reverse())
    for (const sub of fs.readdirSync(path.join(cache, d))) {
      const exe = path.join(cache, d, sub, 'chrome-headless-shell');
      if (fs.existsSync(exe)) return exe;
    }
}

(async () => {
  const browser = await chromium.launch({ executablePath: findBrowser() });
  const errors = [];
  const watch = (p) => { p.on('pageerror', (e) => errors.push(String(e))); p.on('console', (m) => m.type() === 'error' && errors.push(m.text())); return p; };

  // Pages and files
  for (const f of ['/', '/host', '/rules', '/icon.svg', '/icon-180.png', '/icon-192.png', '/icon-512.png', '/share.png', '/site.webmanifest']) {
    const r = await fetch(BASE + f);
    check(`${f} answers`, r.status === 200, `status ${r.status}`);
  }
  const front = await (await fetch(BASE + '/')).text();
  check('front page has a description, icon and preview picture', /name="description"/.test(front) && /rel="icon"/.test(front) && /og:image/.test(front));

  // Host opens a new game and gets a code (with passcode check when HOST_PASSCODE is set)
  const PASSCODE = process.env.HOST_PASSCODE || '';
  const hostCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const host = watch(await hostCtx.newPage());
  await host.goto(BASE + '/host');
  if (PASSCODE) {
    await host.waitForSelector('#passcode', { timeout: 15000 });
    check('host screen asks for passcode before opening a room', await host.isVisible('#passcode'));
    await host.fill('#passcode', '000000');
    await host.click('#unlock');
    await host.waitForSelector('.err', { timeout: 15000 });
    const badText = await host.textContent('.err');
    check('wrong host passcode is refused', /wrong passcode/i.test(badText), badText);
    await host.fill('#passcode', PASSCODE);
    await host.click('#unlock');
  }
  await host.waitForSelector('.code', { timeout: 15000 });
  const code = (await host.textContent('.code')).trim();
  check('host screen shows a five-character game code', /^[A-Z2-9]{5}$/.test(code), code);
  check('host address carries the code', host.url().endsWith('/host?room=' + code), host.url());
  const qr = await fetch(`${BASE}/qr.svg?room=${code}`);
  check('QR code is drawn', qr.status === 200 && (await qr.text()).startsWith('<svg'));

  // A phone with no code is asked for one; a wrong code is refused in words
  const lost = watch(await (await browser.newContext({ viewport: { width: 390, height: 780 } })).newPage());
  await lost.goto(BASE + '/');
  check('phone with no code is asked for the game code', await lost.isVisible('#code'));
  await lost.fill('#code', 'zzzz9');
  await lost.click('#go');
  await lost.waitForURL(/nocode=ZZZZ9/, { timeout: 15000 }).catch(() => {});
  const errText = await lost.textContent('.err').catch(() => '');
  check('wrong code says so', /no game with the code ZZZZ9/i.test(errText), errText);
  await lost.fill('#code', code.toLowerCase());
  await lost.click('#go');
  await lost.waitForSelector('#name', { timeout: 15000 });
  check('typing the right code (in small letters) reaches the join form', true);

  // Four phones join through the code link
  const phones = [lost];
  for (let i = 1; i < 4; i++) {
    const p = watch(await (await browser.newContext({ viewport: { width: 390, height: 780 } })).newPage());
    await p.goto(`${BASE}/?room=${code}`);
    await p.waitForSelector('#name', { timeout: 15000 });
    phones.push(p);
  }
  const names = ['Ada', 'Bola', 'Chidi', 'Dayo'];
  for (let i = 0; i < 4; i++) {
    await phones[i].fill('#name', names[i]);
    await phones[i].click(`[data-team="${(i % 2) + 1}"]`);
    await phones[i].click('#join');
  }
  await host.waitForFunction(() => !document.getElementById('start').disabled, null, { timeout: 15000 }).catch(() => {});
  check('four players seated, Start is ready', !(await host.isDisabled('#start')), await host.textContent('#blocker'));
  await host.screenshot({ path: path.join(__dirname, 'shots', 'online-lobby.png') }).catch(() => {});

  // Someone else opening the host address for this code is not the host
  const intruder = watch(await (await browser.newContext({ viewport: { width: 1280, height: 800 } })).newPage());
  await intruder.goto(`${BASE}/host?room=${code}`);
  await intruder.waitForSelector('#start', { timeout: 15000 });
  await intruder.evaluate(() => { document.getElementById('start').disabled = false; document.getElementById('start').click(); });
  await intruder.waitForTimeout(1200);
  const stillLobby = await host.isVisible('#start');
  check('another browser on the host address cannot start the game', stillLobby, (await intruder.textContent('#notice')) || '');
  await intruder.close();

  // Play
  await host.click('#start');
  await phones[0].waitForSelector('.card', { timeout: 15000 });
  check('game starts and phones get cards', true);
  let passes = 0;
  for (let round = 0; round < 12; round++) {
    for (const p of phones) {
      const pass = await p.$('#pass:not([disabled])');
      const cards = await p.$$('.hand .card');
      if (cards.length === 5) {
        await cards[0].click();
        const btn = await p.$('#pass:not([disabled])');
        if (btn) { await btn.click(); passes++; await p.waitForTimeout(350); }
      }
      void pass;
    }
  }
  check('cards pass round the table', passes >= 8, `${passes} passes`);

  // A phone that reloads gets its seat back
  await phones[1].reload();
  await phones[1].waitForSelector('.hand .card', { timeout: 15000 }).catch(() => {});
  check('reloading a phone keeps its seat and cards', (await phones[1].$$('.hand .card')).length >= 4);

  // The host reloading is still the host
  await host.reload();
  await host.waitForSelector('#reset', { timeout: 15000 });
  host.on('dialog', (d) => d.accept());
  await host.click('#reset');
  await host.waitForSelector('#start', { timeout: 15000 }).catch(() => {});
  check('host reloads, is still the host, and can end the game', await host.isVisible('#start'));

  check('no errors in any browser', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const bad = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - bad} OK, ${bad} failed (${BASE})`);
  process.exit(bad ? 1 : 0);
})();
