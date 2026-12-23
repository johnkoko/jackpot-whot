// Jackpot on a laptop: one game at a time, state in memory only.
// Run: npm start   then open the host link it prints. (The online version is worker.js.)
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { WebSocketServer } = require('ws');
const QRCode = require('qrcode');
const { Room } = require('./room');
const { isThisMachine } = require('./hostcheck');

const PORT = Number(process.env.PORT) || 3210;

function lanAddress() {
  for (const list of Object.values(os.networkInterfaces()))
    for (const a of list) if (a.family === 'IPv4' && !a.internal) return a.address;
  return 'localhost';
}
const joinUrl = () => `http://${process.env.HOST_IP || lanAddress()}:${PORT}/`;

const room = new Room({
  joinUrl,
  teams: Number(process.env.TEAMS) || 2,
  notHost: 'Only the host screen, on the computer running the game, can do that.',
  hostRefused: 'This is the host screen. It only works on the computer running the game.',
});

const files = {
  '/': ['player.html', 'text/html; charset=utf-8'], '/host': ['host.html', 'text/html; charset=utf-8'], '/rules': ['rules.html', 'text/html; charset=utf-8'],
  '/cards.js': ['cards.js', 'text/javascript'], '/config.js': ['config.js', 'text/javascript'], '/table3d.js': ['table3d.js', 'text/javascript'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'], '/icon-180.png': ['icon-180.png', 'image/png'],
  '/icon-192.png': ['icon-192.png', 'image/png'], '/icon-512.png': ['icon-512.png', 'image/png'],
  '/share.png': ['share.png', 'image/png'], '/site.webmanifest': ['site.webmanifest', 'application/manifest+json'],
  '/table-velvet.jpg': ['table-velvet.jpg', 'image/jpeg'], '/chair.png': ['chair.png', 'image/png'],
};
const threeFiles = {
  '/three.module.js': 'three.module.js',
  '/three.core.js': 'three.core.js',
};
const server = http.createServer(async (req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/qr.svg') {
    res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
    return res.end(await QRCode.toString(joinUrl(), { type: 'svg', margin: 1 }));
  }
  if (threeFiles[url]) {
    res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'public, max-age=86400' });
    return res.end(fs.readFileSync(path.join(__dirname, 'node_modules', 'three', 'build', threeFiles[url])));
  }
  const f = files[url];
  if (!f) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'Content-Type': f[1], 'Cache-Control': 'no-store' });
  res.end(fs.readFileSync(path.join(__dirname, 'public', f[0])));
});

const wss = new WebSocketServer({ server });
wss.on('connection', (ws, req) => {
  const s = {
    role: null, playerId: null, token: null,
    mayHost: process.env.QA_NO_LOCAL_HOST ? false : isThisMachine(req.socket.remoteAddress),
    open: () => ws.readyState === 1,
    send: (msg) => ws.send(JSON.stringify(msg)),
  };
  room.add(s);
  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    room.receive(s, m);
  });
  ws.on('close', () => room.remove(s));
});

server.listen(PORT, () => {
  console.log(`Host screen:  http://localhost:${PORT}/host`);
  console.log(`Players join: ${joinUrl()}`);
});
