// Jackpot rules engine (prototype). Pure state changes, no network.
// Every action returns { ok, error?, event? } and mutates the game object.

// One shape per player, so sixteen shapes allow a table of sixteen.
const SHAPES = ['circle', 'triangle', 'cross', 'square', 'star', 'heart', 'moon', 'diamond',
  'ring', 'arrow', 'bolt', 'house', 'drop', 'hourglass', 'tee', 'clover'];
const CARDS_PER_SHAPE = 6;
const START_SUSPECTS = 3;
const MAX_TEAMS = 8;

// How many cards travel round the table at once: one for every four players.
// One card moves round the table at a time, at every table size.
const moversFor = () => 1;

// Seats that may pass right now: they hold five cards and the next seat holds four.
function ableSeats(g) {
  const n = g.seats.length;
  return g.seats.map((_, i) => i).filter((i) => g.hands[g.seats[i]].length === 5 && g.hands[g.seats[(i + 1) % n]].length === 4);
}

function shuffle(arr, rnd = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Returns the shape a hand holds four (or more) of, or null.
function fourOfAKind(hand) {
  const count = {};
  for (const c of hand) {
    count[c.shape] = (count[c.shape] || 0) + 1;
    if (count[c.shape] >= 4) return c.shape;
  }
  return null;
}

function createGame(rnd = Math.random) {
  return {
    phase: 'lobby', // lobby | playing | over
    players: [], // { id, name, team (1..MAX_TEAMS or null) }
    seats: [], // player ids in table order, set at start
    hands: {}, // player id -> cards
    aside: [], // cards out of play
    turn: null, // a seat that may pass now (big tables have several: see ableSeats)
    starter: null,
    round: 0,
    target: 7,
    scores: {}, // team -> points
    suspects: {}, // team -> suspect calls left
    winner: null,
    rnd,
  };
}

function addPlayer(g, id, name) {
  if (g.phase !== 'lobby') return { ok: false, error: 'The game has already started.' };
  name = String(name || '').trim().slice(0, 16);
  if (!name) return { ok: false, error: 'Type a name first.' };
  if (g.players.some((p) => p.name.toLowerCase() === name.toLowerCase() && p.id !== id))
    return { ok: false, error: 'That name is taken.' };
  const existing = g.players.find((p) => p.id === id);
  if (existing) existing.name = name;
  else g.players.push({ id, name, team: null });
  return { ok: true };
}

function setTeam(g, id, team) {
  if (g.phase !== 'lobby') return { ok: false, error: 'The game has already started.' };
  const p = g.players.find((x) => x.id === id);
  if (!p) return { ok: false, error: 'Join first.' };
  if (team === null) { p.team = null; return { ok: true }; }
  if (!Number.isInteger(team) || team < 1 || team > MAX_TEAMS) return { ok: false, error: 'No such team.' };
  if (g.players.filter((x) => x.team === team && x.id !== id).length >= 2)
    return { ok: false, error: 'That team is full.' };
  p.team = team;
  return { ok: true };
}

function removePlayer(g, id) {
  if (g.phase !== 'lobby') return { ok: false, error: 'The game has already started.' };
  g.players = g.players.filter((p) => p.id !== id);
  return { ok: true };
}

// Why the game can't start yet, or null if it can.
function startBlocker(g) {
  const teams = {};
  for (const p of g.players) if (p.team !== null) (teams[p.team] = teams[p.team] || []).push(p);
  // An incomplete pair first: it is the thing the room can fix by itself.
  for (const [t, ps] of Object.entries(teams))
    if (ps.length === 1) return `Team ${t} is not a pair yet: ${ps[0].name} needs a partner.`;
  const loose = g.players.filter((p) => p.team === null);
  if (loose.length) return `${loose.map((p) => p.name).join(' and ')} ${loose.length === 1 ? 'has' : 'have'} not picked a team.`;
  const list = Object.values(teams);
  if (list.length === 1) return 'One pair is in. A second pair is needed to play.';
  if (list.length < 2) return 'Two complete pairs are needed to play.';
  return null;
}

// Who sits where. Partners sit opposite: the first member of each team in team order,
// then the second members. Fixed by team and joining order, so the lobby can show the
// table before the game starts. With `teams` given, empty seats come back as null.
function seating(g, teams) {
  const ids = teams ? Array.from({ length: teams }, (_, i) => i + 1)
    : [...new Set(g.players.map((p) => p.team))].sort((a, b) => a - b);
  const of = (t, k) => { const m = g.players.filter((p) => p.team === t)[k]; return m ? m.id : null; };
  return [...ids.map((t) => of(t, 0)), ...ids.map((t) => of(t, 1))];
}

function startGame(g, target = 7, suspects = START_SUSPECTS) {
  if (g.phase !== 'lobby') return { ok: false, error: 'The game has already started.' };
  const blocker = startBlocker(g);
  if (blocker) return { ok: false, error: blocker };
  const teamIds = [...new Set(g.players.map((p) => p.team))].sort((a, b) => a - b);
  g.seats = seating(g);
  g.target = Math.max(1, Math.min(7, Math.floor(target) || 7));
  const each = Math.max(0, Math.min(9, Math.floor(suspects)));
  for (const t of teamIds) { g.scores[t] = 0; g.suspects[t] = Number.isFinite(each) ? each : START_SUSPECTS; }
  g.suspectWait = {};
  g.phase = 'playing';
  g.starter = Math.floor(g.rnd() * g.seats.length);
  g.round = 0;
  deal(g);
  return { ok: true, event: { type: 'start' } };
}

function deal(g) {
  const n = g.seats.length;
  let deck;
  // Reshuffle if anyone would start already holding four of a kind.
  for (;;) {
    deck = [];
    for (let s = 0; s < n; s++)
      for (let i = 0; i < CARDS_PER_SHAPE; i++) deck.push({ id: `${SHAPES[s]}-${i}`, shape: SHAPES[s] });
    deck = shuffle(deck, g.rnd);
    g.hands = {};
    // The extra cards start evenly spaced round the table.
    const m = moversFor(n);
    const five = new Set(Array.from({ length: m }, (_, k) => (g.starter + Math.floor((k * n) / m)) % n));
    g.seats.forEach((id, seat) => {
      g.hands[id] = deck.splice(0, five.has(seat) ? 5 : 4);
    });
    if (!g.seats.some((id) => fourOfAKind(g.hands[id]))) break;
  }
  g.aside = deck;
  g.turn = g.starter;
  g.chain = {}; // player id -> times in a row their last-received shape was passed straight on
  g.lastIn = {}; // player id -> { id, shape } of the card they were last handed
  g.round += 1;
}

function nextRound(g) {
  g.starter = (g.starter + 1) % g.seats.length;
  deal(g);
}

// Host escape hatch for a stuck round: fresh hands, nobody scores.
function redeal(g) {
  if (g.phase !== 'playing') return { ok: false, error: 'No round is being played.' };
  nextRound(g);
  return { ok: true, event: { type: 'redeal' } };
}

const seatOf = (g, id) => g.seats.indexOf(id);
const teamOf = (g, id) => g.players.find((p) => p.id === id)?.team;
const nameOf = (g, id) => g.players.find((p) => p.id === id)?.name;
const partnerOf = (g, id) => g.seats[(seatOf(g, id) + g.seats.length / 2) % g.seats.length];

// Swap up to k cards of one shape out of a hand for cards that were set aside.
// Prefers other shapes and avoids accidentally dealing a new four-of-a-kind straight away.
function swapOut(g, hand, shape, k) {
  const candidates = shuffle(g.aside, g.rnd).sort((a, b) => (a.shape === shape) - (b.shape === shape));
  const kept = hand.slice();
  const outgoing = [];
  for (let n = 0; n < k; n++) {
    const i = kept.findIndex((c) => c.shape === shape);
    if (i < 0) break;
    outgoing.push(kept.splice(i, 1)[0]);
  }
  const incoming = [];
  const remaining = candidates.slice();
  for (let n = 0; n < outgoing.length && remaining.length; n++) {
    // Pick a card that does not immediately give the hand four of a kind if possible.
    let pickIdx = remaining.findIndex((c) => c.shape !== shape && !fourOfAKind([...kept, ...incoming, c]));
    if (pickIdx < 0) pickIdx = remaining.findIndex((c) => c.shape !== shape);
    if (pickIdx < 0) pickIdx = 0;
    incoming.push(remaining.splice(pickIdx, 1)[0]);
  }
  hand.length = 0;
  hand.push(...kept, ...incoming);
  g.aside = [...remaining, ...outgoing];
}

function pass(g, id, cardId) {
  if (g.phase !== 'playing') return { ok: false, error: 'No round is being played.' };
  const seat = seatOf(g, id);
  if (seat < 0) return { ok: false, error: 'You are not at the table.' };
  const hand = g.hands[id];
  if (hand.length !== 5) return { ok: false, error: 'It is not your turn to pass.' };
  const ahead = g.seats[(seat + 1) % g.seats.length];
  if (g.hands[ahead].length !== 4) return { ok: false, error: `${nameOf(g, ahead)} has to pass a card on first.` };
  const i = hand.findIndex((c) => c.id === cardId);
  if (i < 0) return { ok: false, error: 'You do not hold that card.' };
  let [card] = hand.splice(i, 1);
  const toSeat = (seat + 1) % g.seats.length;
  const toId = g.seats[toSeat];
  // A card (or the same shape just handed to you) passed straight on by two players in a row
  // is one nobody wants: it goes to the back of the set-aside pile and the next player gets
  // the oldest card of a different shape instead, so the same shape never bounces right back.
  const prevIn = g.lastIn[id];
  const sameAsReceived = prevIn && (prevIn.id === card.id || prevIn.shape === card.shape);
  const count = (sameAsReceived ? (g.chain[id] || 0) : 0) + 1;
  delete g.lastIn[id];
  delete g.chain[id];
  let swapped = false;
  if (count >= 2) {
    let j = g.aside.findIndex((c) => c.shape !== card.shape);
    if (j < 0) j = 0;
    const fresh = g.aside.splice(j, 1)[0];
    g.aside.push(card);
    card = fresh;
    swapped = true;
  }
  g.hands[toId].push(card);
  g.lastIn[toId] = { id: card.id, shape: card.shape };
  g.chain[toId] = swapped ? 0 : count;
  const able = ableSeats(g);
  g.turn = able.includes(toSeat) ? toSeat : able[0];
  for (const t of Object.keys(g.suspectWait || {})) g.suspectWait[t] = Math.max(0, g.suspectWait[t] - 1);
  return { ok: true, event: { type: 'pass', from: id, to: toId, cardId: card.id, swapped } };
}

// The host moves the game on when the player whose turn it is has walked away:
// a card of the shape they hold least of is passed for them.
function passFor(g, id = g.seats[g.turn]) {
  if (g.phase !== 'playing') return { ok: false, error: 'No round is being played.' };
  if (seatOf(g, id) < 0) return { ok: false, error: 'No such player.' };
  const hand = g.hands[id], count = {};
  for (const c of hand) count[c.shape] = (count[c.shape] || 0) + 1;
  const least = Math.min(...Object.values(count));
  const pool = hand.filter((c) => count[c.shape] === least);
  return pass(g, id, pool[Math.floor(g.rnd() * pool.length)].id);
}

// Only the partner of the player holding four of a kind may call it.
function jackpot(g, id) {
  if (g.phase !== 'playing') return { ok: false, error: 'No round is being played.' };
  if (seatOf(g, id) < 0) return { ok: false, error: 'You are not at the table.' };
  const team = teamOf(g, id);
  const partner = partnerOf(g, id);
  const shape = fourOfAKind(g.hands[partner]);
  // The player holding the set cannot call it for themself: no penalty, just refused.
  if (!shape && fourOfAKind(g.hands[id]))
    return { ok: false, error: 'You hold the four. Only your partner can call Jackpot, so signal them.' };
  if (!shape) {
    // A wrong call costs a letter. With no letter to lose it costs a suspect, so it is never free.
    let cost = 'nothing';
    if (g.scores[team] > 0) { g.scores[team] -= 1; cost = 'letter'; }
    else if (g.suspects[team] > 0) { g.suspects[team] -= 1; cost = 'suspect'; }
    return { ok: true, event: { type: 'jackpot-wrong', caller: id, partner, team, cost, left: g.suspects[team] } };
  }
  g.scores[team] += 1;
  const event = { type: 'jackpot', caller: id, partner, team, shape, hand: g.hands[partner].slice() };
  if (g.scores[team] >= g.target) {
    g.phase = 'over';
    g.winner = team;
    g.turn = null;
    event.win = true;
  } else {
    // Only the winning hand changes: three of its matching cards are swapped for
    // set-aside cards. Everyone else keeps their cards and the turn stays put.
    swapOut(g, g.hands[partner], shape, 3);
    delete g.lastIn[partner];
    delete g.chain[partner];
    g.round += 1;
  }
  return { ok: true, event };
}

// An opponent challenges a player they think is holding four of a kind.
function suspect(g, id, targetId) {
  if (g.phase !== 'playing') return { ok: false, error: 'No round is being played.' };
  if (seatOf(g, id) < 0 || seatOf(g, targetId) < 0) return { ok: false, error: 'No such player.' };
  const team = teamOf(g, id);
  if (teamOf(g, targetId) === team) return { ok: false, error: 'You can only suspect an opponent.' };
  if (g.suspects[team] <= 0) return { ok: false, error: 'Your team has no suspects left.' };
  // No pressing it again and again: after any Suspect the team waits for two passes.
  const wait = (g.suspectWait && g.suspectWait[team]) || 0;
  if (wait > 0) return { ok: false, error: `Your team has just used Suspect. Wait until ${wait} more card${wait === 1 ? ' has' : 's have'} been passed.` };
  g.suspectWait = g.suspectWait || {};
  g.suspectWait[team] = 2;
  const hand = g.hands[targetId];
  // The suspected player must show three cards of three different shapes.
  const byShape = {};
  for (const c of hand) (byShape[c.shape] = byShape[c.shape] || []).push(c);
  const groups = shuffle(Object.values(byShape), g.rnd);
  if (groups.length >= 3) {
    // They can: only the caller gets to see the three cards, and it uses up one suspect.
    g.suspects[team] -= 1;
    const shown = groups.slice(0, 3).map((cards) => ({ ...cards[0] }));
    return { ok: true, event: { type: 'suspect-wrong', caller: id, target: targetId, team, left: g.suspects[team], shown } };
  }
  // They cannot: two of their matching cards are swapped for cards that were set aside.
  const most = Object.values(byShape).sort((a, b) => b.length - a.length)[0][0].shape;
  swapOut(g, hand, most, 2);
  delete g.lastIn[targetId];
  delete g.chain[targetId];
  return { ok: true, event: { type: 'suspect-right', caller: id, target: targetId, team } };
}

// Throws if a card has been lost or duplicated, or hand sizes are wrong.
function checkInvariants(g) {
  if (g.phase === 'lobby') return;
  const n = g.seats.length;
  const all = [...g.aside, ...g.seats.flatMap((id) => g.hands[id])];
  const ids = new Set(all.map((c) => c.id));
  if (all.length !== n * CARDS_PER_SHAPE) throw new Error(`card count ${all.length}, expected ${n * CARDS_PER_SHAPE}`);
  if (ids.size !== all.length) throw new Error('duplicate card');
  const m = moversFor(n);
  const expectedAside = n * (CARDS_PER_SHAPE - 4) - m;
  if (g.aside.length !== expectedAside) throw new Error(`aside has ${g.aside.length}, expected ${expectedAside}`);
  const sizes = g.seats.map((id) => g.hands[id].length);
  if (sizes.some((k) => k !== 4 && k !== 5)) throw new Error(`hand sizes ${sizes}`);
  if (sizes.filter((k) => k === 5).length !== m) throw new Error(`${sizes.filter((k) => k === 5).length} players hold five, expected ${m}`);
  if (g.phase === 'playing' && !ableSeats(g).includes(g.turn)) throw new Error(`seat ${g.turn} is marked to pass but cannot`);
}

module.exports = {
  SHAPES, START_SUSPECTS, MAX_TEAMS, moversFor, ableSeats, fourOfAKind, createGame, addPlayer, setTeam, removePlayer,
  startBlocker, seating, startGame, redeal, pass, passFor, jackpot, suspect, checkInvariants, seatOf, teamOf, nameOf, partnerOf,
};
