// One game of Jackpot and everyone connected to it. No network code in here:
// the laptop server (server.js) and the Cloudflare room (worker.js) both drive this.
//
// A connection is a plain object: { role, playerId, token, mayHost, send(msg), open() }.
const G = require('./game');

const SETUP_CHOICES = { teams: [2, 3, 4, 5, 6, 7, 8], target: [3, 5, 7], suspects: [0, 1, 2, 3, 5] };
const DESIGNS = ['A', 'B', 'C'];
const BOT_NAMES = ['Robo Ngozi', 'Robo Tunde'];
const MAX_PLAYERS = 24; // sixteen seats plus a few people still choosing a team
const isBot = (id) => String(id).startsWith('bot');

class Room {
  // opts: joinUrl() -> string, notHost: wording, onChange(): called after anything changes, teams: starting team count
  constructor(opts = {}) {
    this.opts = opts;
    this.setup = { teams: Math.min(G.MAX_TEAMS, opts.teams || 2), target: 7, suspects: G.START_SUSPECTS };
    this.design = 'B';
    this.game = G.createGame();
    this.nextId = 1;
    this.tokens = new Map(); // secret browser token -> player id
    this.sockets = new Set();
    this.botPassTimers = {};
    this.botCallTimer = null;
  }

  // ---- saving and loading (used online, where the room can be restarted under us) ----
  snapshot() {
    return { setup: this.setup, design: this.design, game: this.game, nextId: this.nextId, tokens: [...this.tokens] };
  }
  restore(snap) {
    if (!snap) return;
    Object.assign(this.setup, snap.setup);
    this.design = snap.design; this.game = snap.game; this.nextId = snap.nextId; this.tokens = new Map(snap.tokens);
    if (this.game && typeof this.game.rnd !== 'function') this.game.rnd = Math.random;
  }

  connected(id) { return isBot(id) || [...this.sockets].some((s) => s.playerId === id && s.open()); }
  four(id) { return this.game.hands[id] && G.fourOfAKind(this.game.hands[id]); }
  changed() { if (this.opts.onChange) this.opts.onChange(); }

  add(s) { this.sockets.add(s); }
  remove(s) { this.sockets.delete(s); this.broadcastState(); }

  act(r) {
    if (!r.ok) return;
    G.checkInvariants(this.game);
    if (r.event) this.broadcastEvent(r.event);
    this.changed();
    this.broadcastState();
  }

  // ---- Computer players (always a whole team, so the two bots are partners) ----
  botTick() {
    const g = this.game;
    if (g.phase !== 'playing') {
      for (const k of Object.keys(this.botPassTimers)) { clearTimeout(this.botPassTimers[k]); delete this.botPassTimers[k]; }
      clearTimeout(this.botCallTimer); this.botCallTimer = null; return;
    }
    // Every computer player who may pass right now gets its own short think.
    for (const turnId of G.ableSeats(g).map((i) => g.seats[i])) {
      if (!isBot(turnId) || this.botPassTimers[turnId]) continue;
      this.botPassTimers[turnId] = setTimeout(() => {
        delete this.botPassTimers[turnId];
        const game = this.game;
        if (game.phase !== 'playing' || !G.ableSeats(game).map((i) => game.seats[i]).includes(turnId)) return this.botTick();
        const hand = game.hands[turnId], count = {};
        hand.forEach((c) => (count[c.shape] = (count[c.shape] || 0) + 1));
        // Pass the shape it holds least of; now and then something else, so it does not get stuck.
        const pool = this.four(turnId) ? hand.filter((c) => count[c.shape] < 4) : hand;
        const pick = Math.random() < 0.1 ? pool[Math.floor(Math.random() * pool.length)]
          : pool.slice().sort((a, b) => count[a.shape] - count[b.shape] || Math.random() - 0.5)[0];
        this.act(G.pass(game, turnId, pick.id));
      }, 1500 + Math.random() * 1500);
    }
    // A bot holding four of a kind "signals" for a few seconds (shown as a wobble), then its partner calls.
    const holder = g.seats.find((id) => isBot(id) && this.four(id));
    if (holder && !this.botCallTimer) {
      this.botCallTimer = setTimeout(() => {
        this.botCallTimer = null;
        if (this.game.phase === 'playing' && this.four(holder)) this.act(G.jackpot(this.game, G.partnerOf(this.game, holder)));
        this.botTick();
      }, 5000);
    }
  }

  view(playerId) {
    const g = this.game, setup = this.setup;
    const n = g.seats.length;
    const teamIds = g.phase === 'lobby' ? Array.from({ length: setup.teams }, (_, i) => i + 1)
      : Object.keys(g.scores).map(Number);
    const v = {
      phase: g.phase, round: g.round, target: g.phase === 'lobby' ? setup.target : g.target, winner: g.winner, setup,
      joinUrl: this.opts.joinUrl ? this.opts.joinUrl() : '', code: this.opts.code || null, design: this.design,
      blocker: g.phase === 'lobby' ? (g.players.length ? G.startBlocker(g) : 'Waiting for players.') : null,
      turnId: g.turn === null ? null : g.seats[g.turn],
      // Everyone who may pass a card right now (big tables have several cards moving).
      turnIds: g.phase === 'playing' ? G.ableSeats(g).map((i) => g.seats[i]) : [],
      movers: g.phase === 'lobby' ? G.moversFor(g.players.length || 4) : G.moversFor(g.seats.length),
      players: g.players.map((p) => ({
        id: p.id, name: p.name, team: p.team, seat: G.seatOf(g, p.id),
        cards: g.hands[p.id] ? g.hands[p.id].length : 0, connected: this.connected(p.id),
        bot: isBot(p.id), tell: g.phase === 'playing' && isBot(p.id) && !!this.four(p.id),
      })),
      seats: g.phase === 'lobby' ? G.seating(g, setup.teams).map((id, i) => ({ seat: i, team: (i % setup.teams) + 1, id })) : null,
      teams: teamIds.map((t) => ({
        team: t, members: g.players.filter((p) => p.team === t).map((p) => p.name),
        score: g.scores[t] || 0, suspects: g.suspects[t] ?? setup.suspects, wait: (g.suspectWait && g.suspectWait[t]) || 0,
      })),
    };
    if (playerId && g.players.some((p) => p.id === playerId)) {
      const seat = G.seatOf(g, playerId);
      v.you = { id: playerId, hand: g.hands[playerId] || [] };
      if (seat >= 0) {
        v.you.partnerId = G.partnerOf(g, playerId);
        // Told only when both partners hold four: then either of them may call.
        v.you.bothFour = !!(this.four(playerId) && this.four(v.you.partnerId));
        v.you.nextId = g.seats[(seat + 1) % n];
        v.you.prevId = g.seats[(seat - 1 + n) % n];
      }
    }
    return v;
  }

  send(s, msg) { if (s.open()) s.send(msg); }
  broadcastState() { for (const s of this.sockets) this.send(s, { t: 'state', state: this.view(s.playerId) }); this.botTick(); }

  broadcastEvent(ev) {
    const e = { ...ev };
    for (const k of ['from', 'to', 'caller', 'partner', 'target']) if (e[k]) e[k + 'Name'] = G.nameOf(this.game, e[k]);
    for (const s of this.sockets) {
      const mine = { ...e };
      // Only the player receiving a passed card learns which card it was.
      if (e.type === 'pass' && s.playerId !== e.to) delete mine.cardId;
      // Only the player who called Suspect sees the three cards shown.
      if (e.shown && s.playerId !== e.caller) delete mine.shown;
      this.send(s, { t: 'event', event: mine });
    }
  }

  // A message from a browser. Wraps handle() so one bad tap cannot take the game down.
  receive(s, m) {
    try { this.handle(s, m); } catch (e) {
      const ref = Date.now().toString(36).slice(-5).toUpperCase();
      console.error(`[${ref}]`, e);
      this.send(s, { t: 'error', error: `The game hit a problem and that tap did not count. Try again; if it keeps happening, the host can deal new hands. (Ref ${ref})` });
    }
  }

  handle(s, m) {
    const g = this.game, setup = this.setup, send = (msg) => this.send(s, msg);
    let r;
    if (!m || typeof m !== 'object') return;
    if (['start', 'setup', 'redeal', 'design', 'bots', 'kick', 'reset', 'passfor'].includes(m.t) && s.role !== 'host')
      return send({ t: 'error', error: this.opts.notHost || 'Only the host screen can do that.' });
    switch (m.t) {
      case 'hello':
        s.role = m.role === 'host' && s.mayHost ? 'host' : 'player';
        // A seat is tied to the browser's own secret token; without a proper one there is no seat.
        s.token = typeof m.token === 'string' && m.token.length >= 8 && m.token.length <= 64 ? m.token : null;
        if (s.role === 'player' && s.token && this.tokens.has(s.token) && g.players.some((p) => p.id === this.tokens.get(s.token)))
          s.playerId = this.tokens.get(s.token);
        if (m.role === 'host' && !s.mayHost) send({ t: 'error', error: this.opts.hostRefused || 'This is the host screen. It only works for the person who started the game.' });
        return this.broadcastState();
      case 'join': {
        if (!s.token) return send({ t: 'error', error: 'Your phone could not be recognised. Reload the page and join again.' });
        // Mid-game, a player whose phone dropped can take their seat back by name.
        if (g.phase !== 'lobby') {
          const old = g.players.find((p) => p.name.toLowerCase() === String(m.name || '').trim().toLowerCase());
          if (old && !this.connected(old.id)) { s.playerId = old.id; this.tokens.set(s.token, old.id); this.changed(); return this.broadcastState(); }
          return send({ t: 'error', error: old ? 'That player is still connected.' : 'The game has already started.' });
        }
        if (!s.playerId && g.players.length >= MAX_PLAYERS) return send({ t: 'error', error: 'This game is full.' });
        const id = s.playerId || `p${this.nextId++}`;
        r = G.addPlayer(g, id, m.name);
        if (r.ok) {
          s.playerId = id; this.tokens.set(s.token, id);
          // A team tapped before the name was typed arrives with the join.
          if (m.team && m.team <= setup.teams) { const t = G.setTeam(g, id, m.team); if (!t.ok) send({ t: 'error', error: t.error }); }
        }
        break;
      }
      case 'team': r = m.team > setup.teams ? { ok: false, error: 'No such team.' } : s.playerId ? G.setTeam(g, s.playerId, m.team) : { ok: false, error: 'Join first.' }; break;
      case 'pass': r = G.pass(g, s.playerId, m.cardId); break;
      case 'jackpot': r = G.jackpot(g, s.playerId); break;
      case 'suspect': r = G.suspect(g, s.playerId, m.target); break;
      case 'start': r = G.startGame(g, setup.target, setup.suspects); break;
      case 'setup': {
        if (g.phase !== 'lobby') { r = { ok: false, error: 'The setup is fixed once the game has started.' }; break; }
        for (const k of Object.keys(SETUP_CHOICES)) if (SETUP_CHOICES[k].includes(m[k])) setup[k] = m[k];
        // Fewer teams: anyone on a team that no longer exists picks again.
        for (const p of g.players) if (p.team > setup.teams) p.team = null;
        r = { ok: true };
        break;
      }
      case 'redeal': r = G.redeal(g); break;
      case 'design':
        if (DESIGNS.includes(m.design)) this.design = m.design;
        this.changed();
        return this.broadcastState();
      case 'bots': {
        if (!Number.isInteger(m.team) || m.team < 1 || m.team > setup.teams) { r = { ok: false, error: 'No such team.' }; break; }
        if (g.players.some((p) => p.team === m.team)) { r = { ok: false, error: 'Computer players need an empty team.' }; break; }
        if (g.players.some((p) => isBot(p.id))) { r = { ok: false, error: 'The computer team is already in.' }; break; }
        BOT_NAMES.forEach((name, i) => { G.addPlayer(g, `bot${i + 1}`, name); G.setTeam(g, `bot${i + 1}`, m.team); });
        r = { ok: true };
        break;
      }
      case 'kick':
        // The computer players are a pair: removing one removes both.
        r = isBot(m.id) ? (G.removePlayer(g, 'bot1'), G.removePlayer(g, 'bot2')) : G.removePlayer(g, m.id);
        break;
      case 'passfor': {
        if (g.phase !== 'playing') { r = { ok: false, error: 'No round is being played.' }; break; }
        const able = G.ableSeats(g).map((i) => g.seats[i]);
        const id = able.includes(m.id) ? m.id : able.find((x) => !this.connected(x)) || able[0];
        if (this.connected(id)) { r = { ok: false, error: `${G.nameOf(g, id)} is at the table and can pass their own card.` }; break; }
        r = G.passFor(g, id);
        if (r.ok) r.event.byHost = true;
        break;
      }
      case 'reset':
        // Same players and teams, back in the lobby.
        { const old = g.players; this.game = G.createGame(); this.game.players = old.map((p) => ({ ...p })); }
        r = { ok: true, event: { type: 'reset' } };
        break;
      default: return;
    }
    if (!r.ok) return send({ t: 'error', error: r.error });
    G.checkInvariants(this.game);
    if (r.event) this.broadcastEvent(r.event);
    this.changed();
    this.broadcastState();
  }
}

module.exports = { Room, SETUP_CHOICES };
