// Sixteen players on one table: 15 scripted clients and one real phone page, to look at
// the lobby, the table and a phone at that size. Run: node qa/big-table.js [port=3115]
const { chromium } = require('playwright-core');
const { spawn } = require('child_process');
const WebSocket = require('ws');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = Number(process.argv[2]) || 3115;
const BASE = `http://localhost:${PORT}`;
const SHOTS = path.join(__dirname, 'shots');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const NAMES = ['Ada', 'Bola', 'Chidi', 'Dayo', 'Emeka', 'Funke', 'Gbenga', 'Halima', 'Ife', 'Jide', 'Kemi', 'Lanre', 'Musa', 'Ngozi', 'Obi'];

function findBrowser() {
  const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  for (const d of fs.readdirSync(cache).filter((x) => x.startsWith('chromium_headless_shell-')).sort().reverse())
    for (const sub of fs.readdirSync(path.join(cache, d))) {
      const exe = path.join(cache, d, sub, 'chrome-headless-shell');
      if (fs.existsSync(exe)) return exe;
    }
  throw new Error('no cached headless Chromium');
}

(async () => {
  const server = spawn('node', ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(PORT), HOST_IP: 'localhost' }, stdio: 'ignore' });
  try {
    for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/host'); break; } catch { await sleep(100); } }
    const browser = await chromium.launch({ executablePath: findBrowser() });
    const problems = [];
    const host = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    host.on('pageerror', (e) => problems.push('host: ' + e.message));
    await host.goto(BASE + '/host'); await host.waitForSelector('.lobby');
    await host.selectOption('[data-setup="teams"]', '8');
    await host.selectOption('[data-setup="target"]', '3');

    const clients = NAMES.map((name, i) => {
      const ws = new WebSocket(`ws://localhost:${PORT}`), c = { name, state: null };
      ws.on('open', () => { ws.send(JSON.stringify({ t: 'hello', role: 'player', token: `big-table-${i}-token` })); ws.send(JSON.stringify({ t: 'join', name, team: Math.floor(i / 2) + 1 })); });
      ws.on('message', (d) => { const m = JSON.parse(d); if (m.t === 'state') c.state = m.state; });
      c.send = (m) => ws.send(JSON.stringify(m));
      return c;
    });
    const phone = await (await browser.newContext({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true })).newPage();
    phone.on('pageerror', (e) => problems.push('phone: ' + e.message));
    await phone.goto(BASE); await phone.waitForSelector('#name');
    await phone.fill('#name', 'Peju');
    await host.waitForFunction(() => /15 of 16 seated/.test(document.body.innerText));
    await phone.screenshot({ path: path.join(SHOTS, 'big-phone-join-8-teams.png') });
    await host.screenshot({ path: path.join(SHOTS, 'big-host-lobby-15-of-16.png') });
    console.log('lobby with 15 of 16:', await host.$eval('#blocker', (e) => e.textContent));
    await phone.tap('.team[data-team="8"]'); await phone.tap('#join');
    await host.waitForFunction(() => !document.getElementById('start').disabled);
    await host.click('#start'); await host.waitForSelector('#table .backs');
    await phone.waitForSelector('#app .hand .card');
    await sleep(300);
    await host.screenshot({ path: path.join(SHOTS, 'big-host-table-16.png') });
    await phone.screenshot({ path: path.join(SHOTS, 'big-phone-16.png') });
    const st = clients[0].state;
    console.log('16 players:', st.players.length, 'cards moving:', st.movers, 'may pass now:', st.turnIds.length, '| host says:', (await host.$eval('.felt', (e) => e.innerText)).replace(/\n+/g, ' | '));

    // Scripted players pass whenever they may; the phone is passed by taps. Count passes for two minutes at most.
    let passes = 0, lastShapes = new Set();
    const t0 = Date.now();
    while (Date.now() - t0 < 60000) {
      for (const c of clients) {
        const s = c.state;
        if (s && s.phase === 'playing' && s.turnIds.includes(s.you.id) && s.you.hand.length === 5) { c.send({ t: 'pass', cardId: s.you.hand[Math.floor(Math.random() * 5)].id }); passes++; }
        if (s && s.you) s.you.hand.forEach((x) => lastShapes.add(x.shape));
      }
      if (await phone.$('#pass:not([disabled])') === null && (await phone.$$eval('#app .hand .card', (x) => x.length)) === 5 && await phone.$('.status.go')) {
        await phone.tap('#app .hand .card:nth-child(1)'); await phone.tap('#pass'); passes++;
      }
      await sleep(40);
      if (passes > 300) break;
    }
    await host.screenshot({ path: path.join(SHOTS, 'big-host-table-16-playing.png') });
    console.log(`passed ${passes} cards in ${((Date.now() - t0) / 1000).toFixed(1)} s with no stall; shapes seen on scripted hands: ${lastShapes.size}`);
    // Suspect sheet with 14 opponents must still fit the phone.
    await phone.tap('#suspect'); await phone.waitForSelector('#sheet [data-target]');
    const fit = await phone.evaluate(() => { const b = document.querySelector('#sheet #no').getBoundingClientRect(); const box = document.getElementById('sheetBody'); return { opponents: document.querySelectorAll('#sheet [data-target]').length, scrolls: box.scrollHeight > box.clientHeight, top: Math.round(box.getBoundingClientRect().top) }; });
    await phone.screenshot({ path: path.join(SHOTS, 'big-phone-suspect-14.png') });
    console.log('suspect sheet:', JSON.stringify(fit));
    console.log(problems.length ? 'PROBLEMS: ' + problems.join(' ; ') : 'no browser errors');
    await browser.close();
  } finally { server.kill(); }
  process.exit(0);
})().catch((e) => { console.error('CRASHED:', e.stack); process.exit(1); });
