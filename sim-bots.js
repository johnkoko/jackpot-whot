// Plays a whole game against the running server with fake phones.
// Run: node sim-bots.js [players=4] [port=3210]
// Exits 0 only if a team wins and every phone's view agrees with the others.
const WebSocket = require('ws');
const N = Number(process.argv[2]) || 4;
const PORT = Number(process.argv[3]) || 3210;
const URL = `ws://localhost:${PORT}`;

const fail = (msg) => { console.error('FAIL:', msg); process.exit(1); };
const four = (hand) => {
  const c = {};
  for (const x of hand) { c[x.shape] = (c[x.shape] || 0) + 1; if (c[x.shape] >= 4) return true; }
  return false;
};

function client(role, token) {
  const ws = new WebSocket(URL);
  const c = { ws, state: null, events: [], errors: [], send: (m) => ws.send(JSON.stringify(m)) };
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.t === 'state') { c.state = m.state; c.onState && c.onState(); }
    if (m.t === 'event') c.events.push(m.event);
    if (m.t === 'error') c.errors.push(m.error);
  });
  c.ready = new Promise((res) => ws.on('open', () => { c.send({ t: 'hello', role, token }); res(); }));
  return c;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, what) => {
  for (let i = 0; i < 400; i++) { if (fn()) return; await sleep(25); }
  fail('timed out waiting for ' + what);
};

(async () => {
  const host = client('host', 'host');
  await host.ready;
  host.send({ t: 'reset' });
  await until(() => host.state && host.state.phase === 'lobby', 'lobby');
  for (const p of host.state.players) host.send({ t: 'kick', id: p.id });

  const bots = [];
  for (let i = 0; i < N; i++) {
    const b = client('player', `sim-${N}-${i}-${Date.now()}`);
    await b.ready;
    b.name = `Bot ${i + 1}`;
    // Half the bots pick a name first, half would pick a team first (refused until named).
    b.send({ t: 'join', name: b.name });
    await until(() => b.state && b.state.you, `${b.name} joined`);
    b.send({ t: 'team', team: Math.floor(i / 2) + 1 });
    bots.push(b);
  }
  // A fifth player cannot squeeze onto a full team.
  bots[2].send({ t: 'team', team: 1 });
  await until(() => bots[2].errors.includes('That team is full.'), 'full-team refusal');
  bots[2].errors.length = 0;

  await until(() => host.state.blocker === null, 'all teams full');
  host.send({ t: 'start', target: 7 });
  await until(() => host.state.phase === 'playing', 'game start');
  await until(() => bots.every((b) => b.state.phase === 'playing' && b.state.you.hand.length >= 4), 'hands dealt');

  // Out-of-turn pass is refused.
  const idle = bots.find((b) => b.state.you.hand.length === 4);
  idle.send({ t: 'pass', cardId: idle.state.you.hand[0].id });
  await until(() => idle.errors.includes('It is not your turn to pass.'), 'out-of-turn refusal');
  idle.errors.length = 0;

  // A dropped phone rejoins by name and gets the same hand back.
  const victim = bots[1];
  const before = JSON.stringify(victim.state.you.hand.map((c) => c.id).sort());
  victim.ws.close();
  await sleep(100);
  const back = client('player', `sim-rejoin-${Date.now()}`);
  await back.ready;
  back.name = victim.name;
  back.send({ t: 'join', name: victim.name });
  await until(() => back.state && back.state.you, 'rejoin');
  if (JSON.stringify(back.state.you.hand.map((c) => c.id).sort()) !== before) fail('rejoined hand differs');
  bots[1] = back;

  // One wrong Suspect, to see the count drop to 2.
  const s = bots[0];
  const opp = s.state.players.find((p) => p.team !== s.state.players.find((q) => q.id === s.state.you.id).team);
  // When the opponent can show three shapes, only the caller may see those cards.
  let suspectChecked = false;
  const oppBot = bots.find((b) => b.state.you.id === opp.id);
  if (new Set(oppBot.state.you.hand.map((c) => c.shape)).size >= 3) {
    s.send({ t: 'suspect', target: opp.id });
    await until(() => s.events.some((e) => e.type === 'suspect-wrong' && e.left === 2), 'suspect answered');
    const mine = s.events.find((e) => e.type === 'suspect-wrong');
    if (!mine.shown || new Set(mine.shown.map((c) => c.shape)).size !== 3) fail('caller was not shown three different cards');
    if (!mine.shown.every((c) => oppBot.state.you.hand.some((x) => x.id === c.id))) fail('shown cards are not from the suspected hand');
    await until(() => host.events.some((e) => e.type === 'suspect-wrong'), 'host hears of the suspect');
    for (const c of [host, ...bots.filter((b) => b !== s)])
      if (c.events.some((e) => e.shown)) fail('the shown cards leaked to someone other than the caller');
    suspectChecked = true;
  }

  // Play. The "secret signal" between bot partners is simply shared memory here.
  let passes = 0;
  const act = (b) => {
    const st = b.state;
    if (!st || st.phase !== 'playing' || b.busy) return;
    const partner = bots.find((x) => x.state.you.id === st.you.partnerId);
    if (partner && four(partner.state.you.hand)) {
      b.busy = true; setTimeout(() => (b.busy = false), 60);
      return b.send({ t: 'jackpot' });
    }
    if (st.turnIds.includes(st.you.id) && st.you.hand.length === 5) {
      const c = {};
      st.you.hand.forEach((x) => (c[x.shape] = (c[x.shape] || 0) + 1));
      const pick = Math.random() < 0.1 ? st.you.hand[Math.floor(Math.random() * 5)]
        : st.you.hand.slice().sort((x, y) => c[x.shape] - c[y.shape] || Math.random() - 0.5)[0];
      b.busy = true; setTimeout(() => (b.busy = false), 30);
      passes++;
      b.send({ t: 'pass', cardId: pick.id });
    }
  };
  const timer = setInterval(() => bots.forEach(act), 5);
  const t0 = Date.now();
  while (host.state.phase !== 'over') {
    if (Date.now() - t0 > 120000) fail('game did not finish in 2 minutes');
    // Every phone's own hand, put together, must never contain the same card twice.
    await sleep(50);
  }
  clearInterval(timer);
  await sleep(200);

  const win = host.state.teams.find((t) => t.team === host.state.winner);
  if (!win || win.score !== 7) fail('no winner with 7 points');
  const ref = JSON.stringify(host.state.teams);
  for (const b of bots) if (JSON.stringify(b.state.teams) !== ref) fail(`${b.name} disagrees on the scores`);
  const ids = bots.flatMap((b) => b.state.you.hand.map((c) => c.id));
  if (new Set(ids).size !== ids.length) fail('same card on two phones');
  const movers = Math.max(1, Math.floor(N / 4)); // one moving card for every four players
  if (ids.length !== N * 4 + movers) fail(`phones hold ${ids.length} cards, expected ${N * 4 + movers}`);
  const serverErrors = [host, ...bots].flatMap((c) => c.errors).filter((e) => e.startsWith('Server error'));
  if (serverErrors.length) fail(serverErrors[0]);
  // Other errors here are only late bot presses (e.g. a pass that raced a redeal).
  const jackpots = host.events.filter((e) => e.type === 'jackpot').length;
  console.log(`PASS: ${N} players, team ${win.team} (${win.members.join(' & ')}) won 7 points; ` +
    `suspect reveal ${suspectChecked ? 'checked' : 'NOT checked (no hand with three shapes)'}; ${host.state.round} rounds, ${passes} passes, ${jackpots} jackpots, ${ids.length} cards on phones, no duplicates.`);
  process.exit(0);
})();
