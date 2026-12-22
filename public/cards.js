// Shared by the phone and host screens: card drawings, team colours, event wording.
const SHAPE_ART = {
  circle: ['#b3262e', '<circle cx="50" cy="50" r="34"/>'],
  triangle: ['#1f6f8b', '<polygon points="50,12 90,84 10,84"/>'],
  cross: ['#2f7d4f', '<path d="M38 12h24v26h26v24H62v26H38V62H12V38h26z"/>'],
  square: ['#c9791a', '<rect x="16" y="16" width="68" height="68" rx="4"/>'],
  star: ['#6a3fa0', '<polygon points="50,8 61,38 93,38 67,57 77,88 50,69 23,88 33,57 7,38 39,38"/>'],
  heart: ['#d6457f', '<path d="M50 86C20 62 10 46 10 32a20 20 0 0 1 40-6 20 20 0 0 1 40 6c0 14-10 30-40 54z"/>'],
  moon: ['#39415e', '<path d="M62 10a40 40 0 1 0 28 62A34 34 0 0 1 62 10z"/>'],
  diamond: ['#0f8f8a', '<polygon points="50,6 88,50 50,94 12,50"/>'],
  // Eight more for tables of up to sixteen. Each has its own outline, because one look prints every card in one colour.
  ring: ['#8a5a2b', '<path fill-rule="evenodd" d="M50 10a40 40 0 1 0 0 80 40 40 0 0 0 0-80zm0 22a18 18 0 1 1 0 36 18 18 0 0 1 0-36z"/>'],
  arrow: ['#3757c4', '<polygon points="50,6 90,48 66,48 66,94 34,94 34,48 10,48"/>'],
  bolt: ['#c2a200', '<polygon points="58,4 18,56 44,56 36,96 82,40 56,40"/>'],
  house: ['#7a4b8c', '<polygon points="50,8 92,46 80,46 80,92 20,92 20,46 8,46"/>'],
  drop: ['#1c8fc9', '<path d="M50 6C30 36 18 52 18 66a32 32 0 0 0 64 0C82 52 70 36 50 6z"/>'],
  hourglass: ['#a3432f', '<polygon points="14,8 86,8 58,50 86,92 14,92 42,50"/>'],
  tee: ['#4d7a1f', '<polygon points="10,10 90,10 90,36 64,36 64,92 36,92 36,36 10,36"/>'],
  clover: ['#c2477a', '<circle cx="50" cy="26" r="20"/><circle cx="26" cy="54" r="20"/><circle cx="74" cy="54" r="20"/><rect x="44" y="50" width="12" height="44"/>'],
};
const TEAM_COLOURS = { 1: '#d1495b', 2: '#2e86ab', 3: '#e0962b', 4: '#3c9d6b', 5: '#7b5ea7', 6: '#2a9d8f', 7: '#b5651d', 8: '#5a6b7b' };
const LETTERS = 'JACKPOT';

function shapeSvg(shape) {
  const [fill, body] = SHAPE_ART[shape];
  return `<svg viewBox="0 0 100 100" fill="${fill}" aria-label="${shape}">${body}</svg>`;
}

function lettersHtml(score, target) {
  return [...LETTERS.slice(0, target)].map((ch, i) => `<b class="${i < score ? 'lit' : ''}">${ch}</b>`).join('');
}

function esc(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// One plain sentence for each thing that can happen. Returns null for events not worth announcing.
const plural = (shape) => (/(ss|s|x|ch)$/.test(shape) ? shape + 'es' : shape + 's');

function describe(e) {
  switch (e.type) {
    case 'start': return 'The game has started.';
    case 'jackpot': return `JACKPOT! ${e.callerName} called it and ${e.partnerName} had four ${plural(e.shape)}. Team ${e.team} scores.` + (e.win ? ` Team ${e.team} wins the game!` : ' Three of those cards were swapped.');
    case 'jackpot-wrong': return `${e.callerName} called Jackpot, but ${e.partnerName} did not have four of a kind. ` + (e.cost === 'letter' ? `Team ${e.team} loses a letter.`
      : e.cost === 'suspect' ? `Team ${e.team} has no letter to lose, so it loses a suspect (${e.left} left).` : `Team ${e.team} has nothing left to lose.`);
    case 'pass': return e.byHost ? `The host passed a card for ${e.fromName}, who is away.` : null;
    case 'suspect-right': return `Caught! ${e.callerName} suspected ${e.targetName}, who could not show three different cards. Two of their matching cards were swapped away.`;
    case 'suspect-wrong': return `${e.callerName} suspected ${e.targetName}, who showed ${e.callerName} three different cards. Team ${e.team} has ${e.left} suspect${e.left === 1 ? '' : 's'} left.`;
    case 'redeal': return 'The host dealt new hands.';
    case 'reset': return 'Back to the lobby.';
    default: return null;
  }
}

// Online, every game has a five-letter code. On a laptop there is one game and no code.
const ONLINE = !!window.JACKPOT_ONLINE;
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0 or 1: they get misread
const cleanCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
const random = (n) => [...crypto.getRandomValues(new Uint8Array(n))];
let ROOM = cleanCode(new URLSearchParams(location.search).get('room'));

// onLink(true|false) reports the connection to the game coming and going.
function connect(role, onState, onEvent, onError, onLink = () => {}, onAuth = null) {
  const api = { send: () => {}, auth: () => {} };
  let token = null, hostKey = null, passcode = '';
  // Testing aid: /?p=2 makes this tab a separate player on the same device.
  const KEY = 'jackpot-token' + (new URLSearchParams(location.search).get('p') || '');
  try {
    token = localStorage.getItem(KEY);
    if (!token) { token = random(16).map((b) => b.toString(16).padStart(2, '0')).join(''); localStorage.setItem(KEY, token); }
  } catch { token = Math.random().toString(36).slice(2).padEnd(8, 'x'); }
  if (ONLINE && role === 'host') {
    // Opening the host page with no code starts a new game. The key kept in this browser is what makes it the host.
    if (ROOM.length !== 5) {
      ROOM = random(5).map((b) => CODE_LETTERS[b % 32]).join('');
      history.replaceState(null, '', `/host?room=${ROOM}`);
    }
    try {
      hostKey = localStorage.getItem('jackpot-host-' + ROOM);
      if (!hostKey) { hostKey = random(16).map((b) => b.toString(16).padStart(2, '0')).join(''); localStorage.setItem('jackpot-host-' + ROOM, hostKey); }
      passcode = localStorage.getItem('jackpot-host-passcode') || '';
    } catch { hostKey = null; }
  }
  if (ONLINE && ROOM.length !== 5) return api; // the phone page asks for the code first
  let stopped = false;
  function open() {
    const ws = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${ONLINE ? '/ws?room=' + ROOM : ''}`);
    api.send = (m) => { if (ws.readyState !== 1) { onLink(false); return false; } ws.send(JSON.stringify(m)); return true; };
    // A quiet connection gets dropped by the network after a while, so say something every half minute.
    const beat = setInterval(() => { if (ws.readyState === 1) ws.send('{"t":"ping"}'); }, 30000);
    ws.onopen = () => { onLink(true); api.send({ t: 'hello', role, token, hostKey, passcode }); };
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.t === 'state') onState(m.state);
      if (m.t === 'event') onEvent(m.event);
      if (m.t === 'error') onError(m.error);
      if (m.t === 'auth') {
        stopped = true;
        if (m.error) { passcode = ''; try { localStorage.removeItem('jackpot-host-passcode'); } catch {} }
        if (onAuth) onAuth(m.error || '');
      }
      // Nobody is hosting a game with this code: back to the code screen.
      if (m.t === 'noroom') { stopped = true; location.replace('/?nocode=' + ROOM); }
    };
    ws.onclose = () => { clearInterval(beat); if (stopped) return; onLink(false); setTimeout(open, 1000); }; // phones sleep; keep coming back
  }
  api.auth = (code) => {
    passcode = String(code || '').trim();
    try { localStorage.setItem('jackpot-host-passcode', passcode); } catch {}
    stopped = false;
    open();
  };
  open();
  return api;
}
