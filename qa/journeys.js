// QA journeys: nothing mocked. Starts its own server on its own port, drives the real
// screens by taps, breaks things on purpose and records the words people are shown.
// Run: node qa/journeys.js [port=3114]     Screenshots go to qa/shots.
const { chromium } = require('playwright-core');
const { spawn } = require('child_process');
const WebSocket = require('ws');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = Number(process.argv[2]) || 3114;
const BASE = `http://localhost:${PORT}`;
const ROOT = path.join(__dirname, '..');
const SHOTS = path.join(__dirname, 'shots');
const notes = [];
const note = (kind, text) => { notes.push([kind, text]); console.log(`${kind}: ${text}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function findBrowser() {
  const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright');
  for (const d of fs.readdirSync(cache).filter((x) => x.startsWith('chromium_headless_shell-')).sort().reverse())
    for (const sub of fs.readdirSync(path.join(cache, d))) {
      const exe = path.join(cache, d, sub, 'chrome-headless-shell');
      if (fs.existsSync(exe)) return exe;
    }
  throw new Error('no cached headless Chromium');
}

let server;
async function startServer() {
  server = spawn('node', ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), HOST_IP: 'localhost' }, stdio: ['ignore', 'pipe', 'pipe'] });
  server.stderr.on('data', (d) => note('SERVER-STDERR', String(d).trim().split('\n')[0]));
  for (let i = 0; i < 50; i++) { try { await fetch(BASE + '/host'); return; } catch { await sleep(100); } }
  throw new Error('server did not start');
}
const stopServer = () => new Promise((r) => { server.once('exit', r); server.kill(); });

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  await startServer();
  const browser = await chromium.launch({ executablePath: findBrowser() });
  const problems = [];
  let expectNetErrors = false;
  const watch = (page, who) => {
    page.on('pageerror', (e) => problems.push(`${who}: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && !expectNetErrors && problems.push(`${who}: ${m.text()}`));
    page.on('dialog', (d) => { note('HOST-DIALOG', d.message()); d.accept(); });
    page.on('request', (r) => { if (!r.url().includes('localhost')) problems.push(`${who}: request to ${r.url()}`); });
  };
  const shot = (page, name) => page.screenshot({ path: path.join(SHOTS, name + '.png') });
  const newPhone = async (who, size = { width: 375, height: 667 }) => {
    const ctx = await browser.newContext({ viewport: size, hasTouch: true, isMobile: true });
    const p = await ctx.newPage(); watch(p, who); await p.goto(BASE); return p;
  };
  const toastText = async (p) => { await p.waitForFunction(() => getComputedStyle(document.getElementById('toast')).display !== 'none', null, { timeout: 3000 }).catch(() => {}); return p.$eval('#toast', (t) => (getComputedStyle(t).display === 'none' ? '(nothing shown)' : t.textContent)); };

  // Messages sent straight to the server, as a forged or broken client would.
  const raw = (msgs, wait = 400, port = PORT) => new Promise((res) => {
    const ws = new WebSocket(`ws://localhost:${port}`), got = [];
    ws.on('open', async () => { for (const m of msgs) { ws.send(typeof m === 'string' ? m : JSON.stringify(m)); await sleep(60); } setTimeout(() => { ws.close(); res(got); }, wait); });
    ws.on('message', (d) => got.push(JSON.parse(d)));
  });

  // ---- Host at a small laptop size ----
  const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const host = await hostCtx.newPage(); watch(host, 'host');
  await host.goto(`${BASE}/host`); await host.waitForSelector('.lobby');
  await shot(host, 'host-lobby-empty-1280');

  // ---- Invalid link ----
  const bad = await fetch(BASE + '/nope');
  note('WORDS', `GET /nope -> ${bad.status} "${await bad.text()}"`);

  // ---- Join failures: read the words ----
  const names = ['Ada', 'Bola', 'Chidi', 'Dayo'];
  const phones = [];
  const first = await newPhone('Ada'); await first.waitForSelector('#name');
  await first.tap('#join');
  await first.waitForFunction(() => document.querySelector('.err').textContent);
  note('WORDS', `join with no name -> "${await first.$eval('.err', (e) => e.textContent)}"`);
  await first.fill('#name', 'Ada'); await first.tap('#join'); // no team yet
  await first.waitForSelector('.status');
  note('WORDS', `joined with no team -> "${await first.$eval('.status', (e) => e.textContent)}"`);
  await first.tap('.team[data-team="1"]');
  phones.push(first);
  // ---- Setup while players join; no start until every pair is complete ----
  const blocker = () => host.$eval('#blocker', (e) => e.textContent);
  const startOff = () => host.$eval('#start', (b) => b.disabled);
  await host.waitForFunction(() => /Ada needs a partner/.test(document.getElementById('blocker').textContent));
  note((await startOff()) ? 'OK' : 'FINDING', `one player on Team 1: Start disabled ${await startOff()} -> "${await blocker()}"`);
  await host.selectOption('[data-setup="target"]', '5');
  await host.selectOption('[data-setup="suspects"]', '1');
  await host.selectOption('[data-setup="teams"]', '3');
  await first.waitForFunction(() => document.querySelectorAll('.team').length === 3 && /JACKP \(5 points\) · 1 suspect per team/.test(document.body.innerText));
  note('OK', `host changed setup while Ada waited; Ada's phone shows -> "${await first.$eval('.status', (e) => e.textContent)}" / "${await first.$eval('.status + h2', (e) => e.textContent)}"`);
  await shot(first, 'phone-lobby-waiting-for-partner-375');
  await shot(host, 'host-lobby-setup-half-pair-1280');
  await host.selectOption('[data-setup="teams"]', '2'); await host.selectOption('[data-setup="suspects"]', '3');
  await first.waitForFunction(() => document.querySelectorAll('.team').length === 2);
  const dup = await newPhone('dup'); await dup.waitForSelector('#name');
  await dup.fill('#name', 'ada'); await dup.tap('#join');
  await dup.waitForFunction(() => document.querySelector('.err').textContent);
  note('WORDS', `duplicate name -> "${await dup.$eval('.err', (e) => e.textContent)}"`);
  await dup.fill('#name', 'Bola'); await dup.tap('.team[data-team="1"]'); await dup.tap('#join');
  await dup.waitForSelector('.status'); phones.push(dup);
  await host.waitForFunction(() => /second pair/.test(document.getElementById('blocker').textContent));
  note((await startOff()) ? 'OK' : 'FINDING', `one complete pair only: Start disabled ${await startOff()} -> "${await blocker()}"`);
  const third = await newPhone('Chidi'); await third.waitForSelector('#name');
  const fullDisabled = await third.$eval('.team[data-team="1"]', (b) => b.disabled);
  note(fullDisabled ? 'OK' : 'FINDING', `full team button disabled for a newcomer: ${fullDisabled}`);
  await shot(third, 'phone-join-full-team-375');
  await third.fill('#name', 'Chidi'); await third.tap('.team[data-team="2"]'); await third.tap('#join'); await third.waitForSelector('.status'); phones.push(third);
  await host.waitForFunction(() => /Chidi needs a partner/.test(document.getElementById('blocker').textContent));
  note((await startOff()) ? 'OK' : 'FINDING', `Team 2 has one player: Start disabled ${await startOff()} -> "${await blocker()}"`);
  { // Start sent anyway, as the host screen would send it: the server must refuse.
    const ws = new WebSocket(`ws://localhost:${PORT}`), errs = [];
    await new Promise((r) => ws.on('open', r));
    ws.on('message', (d) => { const m = JSON.parse(d); if (m.t === 'error') errs.push(m.error); });
    ws.send(JSON.stringify({ t: 'hello', role: 'host', token: 'qa-host-2' })); await sleep(80);
    ws.send(JSON.stringify({ t: 'start' })); await sleep(200); ws.close();
    const stillLobby = await host.$('.lobby') !== null;
    note(stillLobby && errs.length ? 'OK' : 'FINDING', `forced Start with a half pair refused: ${stillLobby} -> "${errs[0]}"`);
  }
  const fourth = await newPhone('Dayo'); await fourth.waitForSelector('#name');
  await fourth.fill('#name', 'Dayo'); await fourth.tap('.team[data-team="2"]'); await fourth.tap('#join'); await fourth.waitForSelector('.status'); phones.push(fourth);
  await shot(phones[0], 'phone-lobby-375');
  await host.waitForFunction(() => !document.getElementById('start').disabled);
  await host.selectOption('#target', '3');
  await host.waitForFunction(() => /Every pair is complete/.test(document.getElementById('blocker').textContent));
  await shot(host, 'host-lobby-full-1280');
  const overlap = await host.evaluate(() => {
    const s = document.getElementById('switch').getBoundingClientRect();
    return [...document.querySelectorAll('#app button, #app select, #app p')].filter((el) => { const r = el.getBoundingClientRect(); return r.bottom > s.top && r.top < s.bottom && r.right > s.left && r.left < s.right; }).map((el) => el.textContent.trim().slice(0, 40));
  });
  note(overlap.length ? 'FINDING' : 'OK', `host lobby 1280x720: look switcher covers: ${JSON.stringify(overlap)}`);
  await host.click('#start'); await host.waitForSelector('#table .seat');
  for (const p of phones) await p.waitForSelector('#app .hand .card');
  await shot(host, 'host-table-1280');

  // ---- Phone fit at 375x667 ----
  for (const [i, p] of phones.entries()) {
    const fit = await p.evaluate(() => ({ wide: document.documentElement.scrollWidth > innerWidth, below: Math.round(document.getElementById('suspect').getBoundingClientRect().bottom - innerHeight) }));
    if (fit.wide || fit.below > 0) note('FINDING', `${names[i]} phone 375x667: sideways scroll ${fit.wide}, buttons ${fit.below}px below the screen`);
  }
  const cardCount = (p) => p.$$eval('#app .hand .card', (c) => c.length);
  const turnIdx = async () => (await Promise.all(phones.map(cardCount))).indexOf(5);
  let t = await turnIdx();
  await shot(phones[t], 'phone-my-turn-375');
  await shot(phones[(t + 1) % 4], 'phone-waiting-375');

  // ---- Out-of-turn taps ----
  const idle = phones[(t + 1) % 4];
  await idle.tap('#app .hand .card:nth-child(1)');
  note('WORDS', `tapping a card when it is not your turn -> selected: ${await idle.$('#app .card.sel') !== null}, message: "${await idle.$eval('#toast', (x) => (getComputedStyle(x).display === 'none' ? '(nothing shown)' : x.textContent))}"`);

  // ---- Jackpot confirm sheet ----
  await idle.tap('#jackpot'); await idle.waitForSelector('#sheet #yes');
  const yes = await idle.$eval('#yes', (b) => { const c = getComputedStyle(b); return { bg: c.backgroundColor, color: c.color }; });
  note(yes.bg === 'rgba(0, 0, 0, 0)' ? 'FINDING' : 'OK', `"Yes, JACKPOT!" button colours: background ${yes.bg}, text ${yes.color}`);
  await shot(idle, 'phone-jackpot-confirm-375');
  note('WORDS', `Jackpot confirm at zero letters -> "${await idle.$eval('#sheet h2', (e) => e.textContent)}"`);
  await idle.tap('#sheet #yes');
  await host.waitForFunction(() => /loses a suspect \(2 left\)/.test(document.body.innerText));
  note('OK', `wrong Jackpot at zero letters -> "${await host.$eval('#log div', (e) => e.textContent)}"`);
  // Suspect, then straight away again: the team must wait two passes.
  await idle.tap('#suspect'); await idle.waitForSelector('#sheet [data-target]');
  note('WORDS', `Suspect sheet -> "${await idle.$eval('#sheet h2', (e) => e.textContent)}"`);
  await idle.tap('#sheet [data-target]');
  await idle.waitForFunction(() => /after 2 more passes/.test(document.getElementById('suspect').textContent));
  if (await idle.$eval('#sheet', (x) => getComputedStyle(x).display !== 'none')) await idle.tap('#sheet #no');
  const sus = await idle.$eval('#suspect', (b) => ({ text: b.textContent, off: b.disabled }));
  note(sus.off ? 'OK' : 'FINDING', `after a Suspect the button is off: ${sus.off} -> "${sus.text}"`);
  { const got = await raw([{ t: 'hello', role: 'player', token: 'qa-not-a-player' }, { t: 'suspect', target: 'p1' }]);
    note('WORDS', `Suspect from someone not at the table -> ${JSON.stringify(got.filter((m) => m.t === 'error').map((m) => m.error))}`); }

  // ---- A player leaves on their turn ----
  t = await turnIdx();
  await phones[t].context().close();
  await host.waitForFunction(() => /\(away\)/.test(document.body.innerText));
  await shot(host, 'host-player-away-on-turn');
  const other = phones[(t + 1) % 4];
  await sleep(300);
  note('WORDS', `${names[t]} left on their turn. ${names[(t + 1) % 4]}'s phone says -> "${await other.$eval('.status', (e) => e.textContent)}" / passline "${await other.$eval('.passline', (e) => e.innerText.replace(/\n/g, ' '))}"`);
  note('WORDS', `host buttons while a player is away on their turn -> ${JSON.stringify(await host.$$eval('aside button', (b) => b.map((x) => x.textContent)))}`);
  await sleep(4600); // let the last banner clear so the table centre shows the waiting message
  note('WORDS', `host table centre -> "${(await host.$eval('.felt', (e) => e.innerText)).replace(/\n+/g, ' | ')}"`);
  await shot(host, 'host-player-away-on-turn');
  await shot(other, 'phone-other-player-away');
  // Rejoin by name on a "new phone".
  const back = await newPhone(names[t]); await back.waitForSelector('#name');
  await shot(back, 'phone-rejoin-375');
  await back.fill('#name', 'Nobody'); await back.tap('#join');
  note('WORDS', `rejoin with an unknown name -> "${await toastText(back)}"`);
  await back.fill('#name', names[(t + 1) % 4]); await back.tap('#join'); await sleep(300);
  note('WORDS', `rejoin as someone still connected -> "${await back.$eval('.err', (e) => e.textContent)}"`);
  // The host moves the game on for them.
  await host.click('#passfor');
  let got5 = -1;
  for (let w = 0; w < 100 && got5 < 0; w++) { await sleep(50); for (const [i, ph] of phones.entries()) if (i !== t && (await cardCount(ph)) === 5) got5 = i; }
  note(got5 >= 0 ? 'OK' : 'FINDING', `host passed a card for ${names[t]}: ${names[got5]} now holds five -> "${await host.$eval('#log div', (e) => e.textContent)}"`);
  note((await host.$('#passfor')) === null ? 'OK' : 'FINDING', 'the pass-for button goes away once the turn is with a connected player');
  { const got = await raw([{ t: 'hello', role: 'host', token: 'qa-host-3' }, { t: 'passfor' }]);
    note('WORDS', `host tries to pass for a player who is at the table -> ${JSON.stringify(got.filter((m) => m.t === 'error').map((m) => m.error))}`); }
  await back.fill('#name', names[t]); await back.tap('#join');
  await back.waitForSelector('#app .hand .card');
  note((await cardCount(back)) === 4 ? 'OK' : 'FINDING', `rejoined by name with ${await cardCount(back)} cards (expected 4 after the host passed one)`);
  phones[t] = back;

  // ---- Play to the end (first to 3). Shoot the holder's phone on the way. ----
  const shapes = (p) => p.$$eval('#app .hand .card > svg', (s) => s.map((x) => x.getAttribute('aria-label')));
  let shotHolder = false, passes = 0;
  for (; passes < 3000; passes++) {
    if (await phones[0].$('.end')) break;
    // Wait until every phone has drawn the latest state: one hand of five, three of four.
    for (let w = 0; w < 100 && (await Promise.all(phones.map(cardCount))).sort().join() !== '4,4,4,5'; w++) await sleep(30);
    const hands = await Promise.all(phones.map(shapes));
    const holds = (h) => h.some((s) => h.filter((x) => x === s).length >= 4);
    const holder = hands.findIndex(holds);
    if (holder >= 0) {
      const hp = phones[holder];
      if (!shotHolder) {
        shotHolder = true;
        const dis = await hp.$eval('#jackpot', (b) => b.disabled);
        note(dis ? 'OK' : 'FINDING', `holder's Jackpot button disabled: ${dis}; status -> "${await hp.$eval('.status', (e) => e.textContent)}"`);
        await shot(hp, 'phone-holding-four-375');
      }
      const partner = phones[holder ^ 1];
      const lit = await host.$$eval('.letters b.lit', (b) => b.length);
      if (await partner.$eval('#jackpot', (b) => b.disabled)) throw new Error('partner cannot press Jackpot: ' + JSON.stringify(hands));
      if (holds(hands[holder ^ 1]) && !notes.some((n) => n[1].startsWith('both partners'))) {
        note('OK', `both partners hold four and the button works -> "${await partner.$eval('.status', (e) => e.textContent)}"`);
        await shot(partner, 'phone-both-hold-four-375');
      }
      await partner.tap('#jackpot'); await partner.tap('#sheet #yes');
      await host.waitForFunction((n) => document.querySelectorAll('.letters b.lit').length > n, lit);
      await sleep(250); // let every phone draw the result before reading hands again
      continue;
    }
    const i = hands.findIndex((h) => h.length === 5);
    const h = hands[i], count = (s) => h.filter((x) => x === s).length;
    const worst = h.map((s, j) => [count(s) + Math.random() * 0.5, j]).sort((a, b) => a[0] - b[0])[0][1];
    await phones[i].tap(`#app .hand .card:nth-child(${worst + 1})`);
    await phones[i].tap('#pass');
    await phones[i].waitForFunction(() => document.querySelectorAll('#app .hand .card').length === 4);
  }
  const over = (await phones[0].$('.end')) !== null;
  await shot(host, 'host-winning-jackpot');
  note(over ? 'OK' : 'FINDING', `game reached a winner after ${passes} passes: ${over}`);
  await sleep(7500); // let the Jackpot banner clear
  await shot(host, 'host-game-over');
  for (const [i, p] of phones.entries()) note('WORDS', `game over, ${names[i]} sees -> "${(await p.$eval('.end', (e) => e.innerText)).replace(/\n+/g, ' | ')}"`);
  note((await host.$eval('#reset', (b) => b.getBoundingClientRect().bottom <= innerHeight)) ? 'OK' : 'FINDING', 'host "Play again" button is fully on screen at 1280x720');
  await shot(phones[0], 'phone-game-over-375');

  // ---- Bad messages straight to the server ----
  let got = await raw(['null', 'not json', '{"t":"pass"}', { t: 'hello', role: 'player', token: 'x1' }, { t: 'suspect' }, { t: 'jackpot' }, { t: 'start' }, { t: 'reset' }, { t: 'kick', id: 'p1' }]);
  note('WORDS', `bad messages -> ${JSON.stringify(got.filter((m) => m.t === 'error').map((m) => m.error))}`);

  // Back to a lobby.
  await host.click('#reset'); await host.waitForSelector('.lobby');
  // A client with no token of its own must not get a seat (it used to share one with every other tokenless client).
  got = await raw([{ t: 'hello', role: 'player' }, { t: 'join', name: 'NoToken' }]);
  const seated = got.filter((m) => m.t === 'state').some((m) => m.state.you);
  note(seated ? 'FINDING' : 'OK', `a client with no token is refused a seat: ${!seated} -> ${JSON.stringify(got.filter((m) => m.t === 'error').map((m) => m.error))}`);

  // A device that is not the computer running the game claiming the host role.
  // A second copy of the server is told to treat every connection as coming from elsewhere.
  const far = spawn('node', ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT + 1), QA_NO_LOCAL_HOST: '1' }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) { try { await fetch(`http://localhost:${PORT + 1}/host`); break; } catch { await sleep(100); } }
  got = await raw([{ t: 'hello', role: 'host', token: 'intruder-token' }, { t: 'start' }, { t: 'kick', id: 'p1' }, { t: 'reset' }, { t: 'setup', target: 3 }], 400, PORT + 1);
  far.kill();
  const errs = got.filter((m) => m.t === 'error').map((m) => m.error);
  note(errs.length === 5 ? 'OK' : 'FINDING', `another device claiming to be the host is refused all four actions: ${errs.length === 5} -> "${errs[0]}" / "${errs[1]}"`);

  // A player who joined but never picked a team: the host can remove them.
  while (await host.$('[data-kick]')) { await host.click('[data-kick]'); await sleep(80); }
  const ghost = await newPhone('Ghost'); await ghost.waitForSelector('#name');
  await ghost.fill('#name', 'Ghost'); await ghost.tap('#join'); await ghost.waitForSelector('.status');
  await host.waitForSelector('[aria-label="Remove Ghost"]');
  note('WORDS', `a player with no team: host says -> "${await host.$eval('#blocker', (e) => e.textContent)}"`);
  await shot(host, 'host-teamless-player');
  await host.click('[aria-label="Remove Ghost"]');
  await ghost.waitForSelector('#name');
  note('OK', `removed player's phone says -> "${await ghost.$eval('.err', (e) => e.textContent)}"`);
  await ghost.context().close();

  // The computer players are a pair: removing one removes both.
  await host.click('[data-bots="1"]'); await host.waitForSelector('[data-kick="bot1"]');
  await host.click('[data-kick="bot1"]');
  await host.waitForSelector('[data-bots="1"]');
  note((await host.$('[data-kick]')) === null ? 'OK' : 'FINDING', 'removing one computer player removes the pair, and they can be added again');

  // ---- The server goes away mid-game ----
  const p1 = await newPhone('Eve'), p2 = await newPhone('Femi');
  for (const [p, n] of [[p1, 'Eve'], [p2, 'Femi']]) { await p.waitForSelector('#name'); await p.fill('#name', n); await p.tap('.team[data-team="1"]'); await p.tap('#join'); await p.waitForSelector('.status'); }
  await host.click('[data-bots="2"]');
  await host.waitForFunction(() => !document.getElementById('start').disabled, null, { timeout: 5000 }).catch(async (e) => { console.log('DEBUG lobby:', (await host.evaluate(() => document.querySelector('.lobby').innerText)).replace(/\n+/g, ' | ')); throw e; });
  await host.click('#start');
  await p1.waitForSelector('#app .hand .card');
  expectNetErrors = true;
  await stopServer(); await sleep(2500);
  await shot(p1, 'phone-server-down');
  await shot(host, 'host-server-down');
  const vis = (page, id) => page.$eval(id, (e) => (getComputedStyle(e).display === 'none' ? '' : e.textContent));
  note((await vis(p1, '#link')) ? 'OK' : 'FINDING', `server down, phone says -> "${await vis(p1, '#link')}"`);
  note((await vis(host, '#offline')) ? 'OK' : 'FINDING', `server down, host says -> "${await vis(host, '#offline')}"`);
  await startServer(); await sleep(2500);
  await shot(p1, 'phone-after-server-restart');
  const told = await p1.$eval('.err', (e) => e.textContent).catch(() => '');
  note(told ? 'OK' : 'FINDING', `after the server restarts, the phone is back on the join form and says -> "${told}"`);
  note((await vis(p1, '#link')) ? 'FINDING' : 'OK', 'the connection notice clears once the game is back');
  expectNetErrors = false;

  note(problems.length ? 'FINDING' : 'OK', `browser errors and outside requests: ${problems.length ? problems.join(' ; ') : 'none'}`);
  await browser.close(); await stopServer();
  fs.writeFileSync(path.join(__dirname, 'last-run.json'), JSON.stringify(notes, null, 1));
  console.log(`\nDONE: ${notes.filter((n) => n[0] === 'FINDING').length} findings, ${notes.filter((n) => n[0] === 'OK').length} ok`);
})().catch(async (e) => { console.error('JOURNEY CRASHED:', e.stack); try { server.kill(); } catch {} process.exit(1); });
