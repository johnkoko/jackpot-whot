// Run with: node --test
const test = require('node:test');
const assert = require('node:assert');
const G = require('./game');

// Seeded random so failures can be replayed.
function seeded(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

function lobby(nPlayers, seed = 1) {
  const g = G.createGame(seeded(seed));
  for (let i = 0; i < nPlayers; i++) {
    assert.ok(G.addPlayer(g, `p${i}`, `Player ${i}`).ok);
    assert.ok(G.setTeam(g, `p${i}`, Math.floor(i / 2) + 1).ok);
  }
  return g;
}

// Force a player's hand to hold four of one shape by swapping cards around.
function rig(g, id) {
  const all = [...g.aside, ...g.seats.flatMap((p) => g.hands[p])];
  const shape = g.hands[id][0].shape;
  const hand = g.hands[id];
  while (hand.filter((c) => c.shape === shape).length < 4) {
    const mineIdx = hand.findIndex((c) => c.shape !== shape);
    for (const pile of [g.aside, ...g.seats.filter((p) => p !== id).map((p) => g.hands[p])]) {
      const j = pile.findIndex((c) => c.shape === shape);
      if (j >= 0) { [hand[mineIdx], pile[j]] = [pile[j], hand[mineIdx]]; break; }
    }
  }
  assert.strictEqual(all.length, g.seats.length * 6);
  return shape;
}

test('lobby: names, teams and start rules', () => {
  const g = G.createGame(seeded(3));
  assert.ok(!G.addPlayer(g, 'a', '  ').ok, 'empty name refused');
  G.addPlayer(g, 'a', 'Ada');
  assert.ok(!G.addPlayer(g, 'b', 'ada').ok, 'duplicate name refused');
  G.addPlayer(g, 'b', 'Ben'); G.addPlayer(g, 'c', 'Chi'); G.addPlayer(g, 'd', 'Dan');
  G.setTeam(g, 'a', 1); G.setTeam(g, 'b', 1);
  assert.ok(!G.setTeam(g, 'c', 1).ok, 'third player on a team refused');
  assert.ok(!G.startGame(g).ok, 'cannot start with players unassigned');
  G.setTeam(g, 'c', 2);
  assert.ok(!G.startGame(g).ok, 'cannot start with a half team');
  G.setTeam(g, 'd', 2);
  assert.ok(G.startGame(g).ok);
  G.checkInvariants(g);
});

for (const n of [4, 6, 8]) {
  test(`${n} players: partners sit opposite, deal is 4 each plus the moving cards`, () => {
    const g = lobby(n, n);
    G.startGame(g);
    G.checkInvariants(g);
    for (const id of g.seats) {
      const partner = G.partnerOf(g, id);
      assert.notStrictEqual(partner, id);
      assert.strictEqual(G.teamOf(g, partner), G.teamOf(g, id));
      const next = g.seats[(G.seatOf(g, id) + 1) % n];
      assert.notStrictEqual(G.teamOf(g, next), G.teamOf(g, id), 'neighbour is an opponent');
    }
    assert.strictEqual(g.seats.filter((id) => g.hands[id].length === 5).length, G.moversFor(n));
  });
}

test('passing: only the 5-card holder, only their own card, goes to the next seat', () => {
  const g = lobby(4, 7);
  G.startGame(g);
  const holder = g.seats[g.turn];
  const other = g.seats[(g.turn + 2) % 4];
  assert.ok(!G.pass(g, other, g.hands[other][0].id).ok, 'out of turn refused');
  assert.ok(!G.pass(g, holder, g.hands[other][0].id).ok, 'card not held refused');
  const card = g.hands[holder][2];
  const next = g.seats[(g.turn + 1) % 4];
  const r = G.pass(g, holder, card.id);
  assert.ok(r.ok);
  assert.ok(g.hands[next].some((c) => c.id === card.id));
  assert.strictEqual(g.seats[g.turn], next);
  G.checkInvariants(g);
});

test('a card passed straight on by two players in a row is swapped for a fresh one', () => {
  const g = lobby(4, 17);
  G.startGame(g);
  const a = g.seats[g.turn], b = g.seats[(g.turn + 1) % 4], c = g.seats[(g.turn + 2) % 4];
  const card = g.hands[a][0];
  assert.strictEqual(G.pass(g, a, card.id).event.swapped, false);
  const r = G.pass(g, b, card.id);
  assert.strictEqual(r.event.swapped, true);
  assert.ok(!g.hands[c].some((x) => x.id === card.id), 'the unwanted card does not arrive');
  assert.ok(g.aside.some((x) => x.id === card.id), 'it goes to the set-aside pile');
  assert.strictEqual(g.hands[c].length, 5);
  G.checkInvariants(g);
  // Keeping the card you were given and passing a different one does not count.
  const d = g.seats[(g.turn + 1) % 4];
  const older = g.hands[c].find((x) => x.id !== r.event.cardId);
  assert.strictEqual(G.pass(g, c, older.id).event.swapped, false);
  assert.strictEqual(G.pass(g, d, g.hands[d].find((x) => x.shape !== older.shape).id).event.swapped, false);
  G.checkInvariants(g);
});

test('jackpot: partner scores, holder cannot call their own, wrong call costs a letter', () => {
  const g = lobby(4, 11);
  G.startGame(g);
  const holder = g.seats[1];
  const partner = G.partnerOf(g, holder);
  const team = G.teamOf(g, holder);
  rig(g, holder);
  G.checkInvariants(g);
  // The holder cannot call Jackpot on their own set, and is not punished for trying.
  g.scores[team] = 2;
  const own = G.jackpot(g, holder);
  assert.ok(!own.ok, 'holder calling for themself is refused');
  assert.strictEqual(g.scores[team], 2, 'no letter lost');
  assert.ok(G.fourOfAKind(g.hands[holder]), 'their set is untouched');
  g.scores[team] = 0;
  const shape = G.fourOfAKind(g.hands[holder]);
  const others = g.seats.filter((id) => id !== holder);
  const ids = (id) => g.hands[id].map((c) => c.id).join();
  const before = others.map(ids), turn = g.turn, heldBefore = g.hands[holder].map((c) => c.id);
  const r = G.jackpot(g, partner);
  assert.strictEqual(r.event.type, 'jackpot');
  assert.strictEqual(g.scores[team], 1);
  assert.deepStrictEqual(others.map(ids), before, 'nobody else gets new cards');
  assert.strictEqual(g.turn, turn, 'the passing card stays with the same player');
  assert.strictEqual(g.hands[holder].filter((c) => !heldBefore.includes(c.id)).length, 3, 'three cards changed');
  assert.ok(g.hands[holder].filter((c) => c.shape === shape).length <= 2, 'the set is broken up');
  G.checkInvariants(g);
  if (G.fourOfAKind(g.hands[holder])) return; // rare: the three new cards made a new set
  assert.strictEqual(G.jackpot(g, partner).event.type, 'jackpot-wrong');
  assert.strictEqual(g.scores[team], 0, 'wrong call costs one letter');
  assert.strictEqual(g.suspects[team], 3, 'a letter was there to lose, so no suspect lost');
  const z = G.jackpot(g, holder);
  assert.strictEqual(z.event.type, 'jackpot-wrong');
  assert.strictEqual(g.scores[team], 0, 'score does not go below zero');
  assert.strictEqual(g.suspects[team], 2, 'with no letter to lose, a wrong call costs a suspect');
  assert.strictEqual(z.event.cost, 'suspect');
});

test('suspect: three different shapes shown to the caller, otherwise two matching cards swapped', () => {
  const g = lobby(4, 13);
  G.startGame(g);
  const shapes = (id) => new Set(g.hands[id].map((c) => c.shape)).size;
  const target = g.seats.find((id) => shapes(id) >= 3);
  assert.ok(target, 'seed gives someone three different shapes');
  const challenger = g.seats[(G.seatOf(g, target) + 1) % 4];
  const cTeam = G.teamOf(g, challenger);
  assert.ok(!G.suspect(g, challenger, G.partnerOf(g, challenger)).ok, 'cannot suspect your partner');
  const before = g.hands[target].map((c) => c.id).join();
  const w = G.suspect(g, challenger, target);
  assert.strictEqual(w.event.type, 'suspect-wrong');
  assert.strictEqual(w.event.shown.length, 3);
  assert.strictEqual(new Set(w.event.shown.map((c) => c.shape)).size, 3, 'three different shapes');
  assert.ok(w.event.shown.every((c) => g.hands[target].some((x) => x.id === c.id)), 'shown cards are really theirs');
  assert.strictEqual(g.hands[target].map((c) => c.id).join(), before, 'their hand is not changed');
  assert.strictEqual(g.suspects[cTeam], 2, 'it uses up one suspect');
  // Four of a kind: cannot show three shapes, so two matching cards go.
  g.suspectWait = {};
  const shape = rig(g, target);
  const held = g.hands[target].filter((c) => c.shape === shape).length;
  const round = g.round;
  const r = G.suspect(g, challenger, target);
  assert.strictEqual(r.event.type, 'suspect-right');
  assert.strictEqual(r.event.shown, undefined);
  assert.strictEqual(g.suspects[cTeam], 2, 'a right call is free');
  assert.strictEqual(g.hands[target].filter((c) => c.shape === shape).length, held - 2, 'two matching cards swapped');
  assert.strictEqual(G.fourOfAKind(g.hands[target]), null, 'the set is broken up');
  assert.strictEqual(g.round, round, 'no redeal');
  assert.deepStrictEqual(Object.values(g.scores), [0, 0], 'nobody scores');
  G.checkInvariants(g);
  // A hand with only two shapes (for example three and one) is caught as well.
  g.suspectWait = {};
  if (shapes(target) <= 2) assert.strictEqual(G.suspect(g, challenger, target).event.type, 'suspect-right');
  G.checkInvariants(g);
  g.suspects[cTeam] = 0; g.suspectWait = {};
  assert.match(G.suspect(g, challenger, target).error, /no suspects left/);
});

test('random full games: no card is ever lost or duplicated, and a team wins', () => {
  for (const n of [4, 6, 8, 12, 16]) {
    for (let seed = 1; seed <= (n > 8 ? 12 : 40); seed++) {
      const rnd = seeded(seed * 100 + n);
      const g = lobby(n, seed);
      G.startGame(g, 7);
      let steps = 0;
      while (g.phase === 'playing') {
        if (++steps > 200000) assert.fail(`game ${n}/${seed} did not finish`);
        const roll = rnd();
        if (roll < 0.02) {
          const a = g.seats[Math.floor(rnd() * n)], b = g.seats[Math.floor(rnd() * n)];
          G.suspect(g, a, b);
        } else if (roll < 0.021) {
          G.jackpot(g, g.seats[Math.floor(rnd() * n)]);
        } else {
          // Bots: partners call as soon as a set is complete, otherwise pass the least useful card.
          const ready = g.seats.find((id) => G.fourOfAKind(g.hands[id]));
          if (ready) G.jackpot(g, G.partnerOf(g, ready));
          else {
            const id = g.seats[g.turn];
            const hand = g.hands[id];
            const count = {};
            hand.forEach((c) => (count[c.shape] = (count[c.shape] || 0) + 1));
            // One pass in ten is random: purely greedy bots can block each other for ever.
            const worst = rnd() < 0.1
              ? hand[Math.floor(rnd() * hand.length)]
              : hand.slice().sort((x, y) => count[x.shape] - count[y.shape] || rnd() - 0.5)[0];
            assert.ok(G.pass(g, id, worst.id).ok);
          }
        }
        G.checkInvariants(g);
      }
      assert.strictEqual(g.scores[g.winner], 7);
    }
  }
});

test('start is blocked until every pair is complete, and says which pair', () => {
  const g = G.createGame();
  G.addPlayer(g, 'a', 'Ada'); G.setTeam(g, 'a', 1);
  G.addPlayer(g, 'b', 'Bola'); G.setTeam(g, 'b', 1);
  assert.match(G.startBlocker(g), /second pair/i, 'one full team is not a game');
  G.addPlayer(g, 'c', 'Chidi'); G.setTeam(g, 'c', 2);
  assert.match(G.startBlocker(g), /Team 2.*Chidi.*partner/, 'names the incomplete pair');
  assert.ok(!G.startGame(g).ok);
  G.addPlayer(g, 'd', 'Dayo');
  assert.match(G.startBlocker(g), /Team 2.*Chidi.*partner/, 'the half pair comes first');
  G.setTeam(g, 'd', 2);
  G.addPlayer(g, 'e', 'Eve');
  assert.match(G.startBlocker(g), /Eve has not picked a team/, 'names the player with no team');
  G.removePlayer(g, 'e');
  assert.equal(G.startBlocker(g), null);
});

test('the host can set suspects per team before the start', () => {
  const g = G.createGame();
  ['a', 'b', 'c', 'd'].forEach((id, i) => { G.addPlayer(g, id, 'P' + id); G.setTeam(g, id, i < 2 ? 1 : 2); });
  assert.ok(G.startGame(g, 5, 1).ok);
  assert.equal(g.target, 5);
  assert.deepEqual(g.suspects, { 1: 1, 2: 1 });
});

test('after a Suspect, that team waits two passes before suspecting again', () => {
  const g = lobby(4, 13);
  G.startGame(g);
  const a = g.seats[0], opp = g.seats[1], mate = G.partnerOf(g, a);
  assert.ok(G.suspect(g, a, opp).ok);
  assert.match(G.suspect(g, mate, opp).error, /2 more cards/, 'the partner must wait too');
  assert.ok(G.suspect(g, opp, a).ok, 'the other team is not held up');
  const passOne = () => { const id = g.seats[g.turn]; assert.ok(G.pass(g, id, g.hands[id][0].id).ok); };
  passOne();
  assert.match(G.suspect(g, a, opp).error, /1 more card /);
  passOne();
  assert.ok(G.suspect(g, a, opp).ok, 'free again after two passes');
  G.checkInvariants(g);
});

test('the host can pass a card for the player whose turn it is', () => {
  const g = lobby(4, 5);
  G.startGame(g);
  const id = g.seats[g.turn], shape = rig(g, id);
  const r = G.passFor(g);
  assert.ok(r.ok);
  assert.strictEqual(r.event.from, id);
  assert.strictEqual(G.fourOfAKind(g.hands[id]), shape, 'it never breaks up a set they hold');
  G.checkInvariants(g);
});

test('seats follow team and joining order, so the lobby can show them before the start', () => {
  const g = G.createGame(seeded(2));
  [['a', 'Ada', 1], ['c', 'Chidi', 2], ['b', 'Bola', 1]].forEach(([id, n, t]) => { G.addPlayer(g, id, n); G.setTeam(g, id, t); });
  assert.deepStrictEqual(G.seating(g, 2), ['a', 'c', 'b', null], 'open seat shown opposite Chidi');
  G.addPlayer(g, 'd', 'Dayo'); G.setTeam(g, 'd', 2);
  G.startGame(g);
  assert.deepStrictEqual(g.seats, ['a', 'c', 'b', 'd'], 'the game seats people where the lobby showed them');
});

test('both partners holding four: either may call', () => {
  const g = lobby(4, 11);
  G.startGame(g);
  const a = g.seats[0], b = G.partnerOf(g, a);
  rig(g, a);
  // give the partner four of another shape by hand
  const all = [...g.aside, ...g.seats.flatMap((p) => g.hands[p])];
  const shapeA = G.fourOfAKind(g.hands[a]);
  const other = G.SHAPES.find((s) => s !== shapeA && all.filter((c) => c.shape === s).length >= 4);
  const piles = [g.aside, ...g.seats.filter((p) => p !== a && p !== b).map((p) => g.hands[p])];
  const hb = g.hands[b];
  for (let guard = 0; hb.filter((c) => c.shape === other).length < 4 && guard < 20; guard++) {
    const i = hb.findIndex((c) => c.shape !== other);
    for (const pile of piles) { const j = pile.findIndex((c) => c.shape === other); if (j >= 0) { [hb[i], pile[j]] = [pile[j], hb[i]]; break; } }
  }
  assert.ok(G.fourOfAKind(hb) && G.fourOfAKind(g.hands[a]));
  assert.strictEqual(G.jackpot(g, a).event.type, 'jackpot');
});

test('only the machine running the game counts as the host screen', () => {
  const { isThisMachine } = require('./hostcheck');
  const nics = { en0: [{ address: '192.168.1.20' }] };
  assert.ok(isThisMachine('127.0.0.1', nics));
  assert.ok(isThisMachine('::1', nics));
  assert.ok(isThisMachine('::ffff:192.168.1.20', nics), 'the laptop opening its own Wi-Fi address');
  assert.ok(!isThisMachine('192.168.1.77', nics), 'a phone on the Wi-Fi');
  assert.ok(!isThisMachine(undefined, nics));
});

test('big tables: one moving card at a time, one shape per player', () => {
  for (const n of [4, 6, 8, 12, 16]) {
    const g = lobby(n, 21);
    assert.ok(G.startGame(g).ok, `${n} players can start`);
    const five = g.seats.map((id, i) => (g.hands[id].length === 5 ? i : -1)).filter((i) => i >= 0);
    assert.strictEqual(five.length, 1, `${n} players: exactly 1 holds five`);
    assert.strictEqual(new Set(Object.values(g.hands).flat().concat(g.aside).map((c) => c.shape)).size, n, 'one shape per player');
    for (const id of g.seats) assert.strictEqual(G.partnerOf(g, G.partnerOf(g, id)), id);
    G.checkInvariants(g);
  }
});

test('passed-twice swap never hands back the same shape and handles another card of the same shape', () => {
  const g = lobby(4, 19);
  G.startGame(g);
  const s0 = g.seats[g.turn], s1 = g.seats[(g.turn + 1) % 4], s2 = g.seats[(g.turn + 2) % 4];
  // Give s0 a circle and s1 a different circle so we can test passing the same shape (even a different card id).
  const all = [...g.aside, ...g.seats.flatMap((id) => g.hands[id])];
  const circles = all.filter((c) => c.shape === 'circle');
  const others = all.filter((c) => c.shape !== 'circle');
  // Arrange hands cleanly with valid card counts (24 total: 5, 4, 4, 4, and 7 aside with circles at the front).
  g.hands[s0] = [circles[0], others[0], others[1], others[2], others[3]];
  g.hands[s1] = [circles[1], others[4], others[5], others[6]];
  g.hands[s2] = [others[7], others[8], others[9], others[10]];
  g.hands[g.seats[(g.turn + 3) % 4]] = [others[11], others[12], others[13], others[14]];
  // Put two circles at the front of g.aside to prove the swap skips them for a different shape.
  g.aside = [circles[2], circles[3], circles[4], circles[5], others[15], others[16], others[17]];
  g.lastIn = {}; g.chain = {};
  G.checkInvariants(g);

  // s0 passes circle[0] to s1
  const p1 = G.pass(g, s0, circles[0].id);
  assert.ok(p1.ok && !p1.event.swapped);
  // s1 passes their OTHER circle (circle[1]) straight on to s2 -> still counts as passing circle twice!
  const p2 = G.pass(g, s1, circles[1].id);
  assert.ok(p2.ok && p2.event.swapped, 'passing another card of the same shape still swaps');
  const received = g.hands[s2].find((c) => c.id === p2.event.cardId);
  assert.notStrictEqual(received.shape, 'circle', 'fresh card from aside must not be another circle');
  assert.strictEqual(g.aside[g.aside.length - 1].id, circles[1].id, 'discarded circle goes to the back of aside');
  G.checkInvariants(g);
});
