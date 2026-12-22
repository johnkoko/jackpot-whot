// The online version of the game, for Cloudflare. Each game code gets its own room
// (a Durable Object) that holds the game and every phone's connection to it.
import { DurableObject } from 'cloudflare:workers';
import QRCore from 'qrcode/lib/core/qrcode.js';
import SvgTag from 'qrcode/lib/renderer/svg-tag.js';
import roomLib from './room.js';

const CODE = /^[A-HJ-NP-Z2-9]{5}$/;
const IDLE_MS = 24 * 60 * 60 * 1000; // a room nobody has touched for a day is cleared

function sameSecret(a, b) {
  const x = String(a || ''), y = String(b || '');
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++)
    diff |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0);
  return diff === 0;
}

export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.origin = '';
    this.code = '';
    this.hostKey = null;
    this.room = new roomLib.Room({
      joinUrl: () => `${this.origin}/?room=${this.code}`,
      onChange: () => this.save(),
    });
    ctx.blockConcurrencyWhile(async () => {
      const saved = await ctx.storage.get(['snap', 'hostKey', 'code', 'origin']);
      this.room.restore(saved.get('snap'));
      this.hostKey = saved.get('hostKey') || null;
      this.code = saved.get('code') || '';
      this.origin = saved.get('origin') || '';
      this.room.opts.code = this.code;
    });
  }

  save() {
    this.ctx.storage.put('snap', this.room.snapshot());
    this.ctx.storage.setAlarm(Date.now() + IDLE_MS);
  }

  async alarm() {
    if (this.room.sockets.size) return this.ctx.storage.setAlarm(Date.now() + IDLE_MS);
    await this.ctx.storage.deleteAll();
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    this.origin = url.origin;
    this.code = url.searchParams.get('room');
    this.room.opts.code = this.code;

    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    const s = {
      role: null, playerId: null, token: null, mayHost: false, greeted: false,
      open: () => server.readyState === 1,
      send: (msg) => server.send(JSON.stringify(msg)),
    };
    server.addEventListener('message', (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (!m || typeof m !== 'object') return;
      if (m.t === 'hello') {
        const key = typeof m.hostKey === 'string' && m.hostKey.length >= 16 && m.hostKey.length <= 64 ? m.hostKey : null;
        // The first host screen to open a code owns that game; its key is what proves it later.
        if (m.role === 'host' && key && !this.hostKey) {
          const required = this.env && this.env.HOST_PASSCODE ? String(this.env.HOST_PASSCODE) : '';
          if (required && !sameSecret(m.passcode, required)) {
            s.send({ t: 'auth', error: m.passcode ? 'Wrong passcode. Try again.' : '' });
            return server.close(1000, 'passcode required');
          }
          this.hostKey = key;
          this.ctx.storage.put({ hostKey: key, code: this.code, origin: this.origin });
          this.ctx.storage.setAlarm(Date.now() + IDLE_MS);
        }
        s.mayHost = !!key && key === this.hostKey;
        // A code nobody is hosting is not a game: tell the phone so it can ask for the code again.
        if (!this.hostKey) { s.send({ t: 'noroom' }); return server.close(1000, 'no such game'); }
        if (!s.greeted) { s.greeted = true; this.room.add(s); }
      } else if (!s.greeted) return;
      this.room.receive(s, m);
    });
    const gone = () => { if (s.greeted) { s.greeted = false; this.room.remove(s); } };
    server.addEventListener('close', gone);
    server.addEventListener('error', gone);
    return new Response(null, { status: 101, webSocket: client });
  }
}

// Answers the two addresses that are not plain files. Returns null for everything else.
export async function handle(request, env) {
  const url = new URL(request.url);
  if (url.pathname !== '/ws' && url.pathname !== '/qr.svg') return null;
  const code = url.searchParams.get('room') || '';
  if (!CODE.test(code)) return new Response('No such game', { status: 404 });
  if (url.pathname === '/qr.svg') {
    const svg = SvgTag.render(QRCore.create(`${url.origin}/?room=${code}`, {}), { margin: 1 });
    return new Response(svg, { headers: { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'public, max-age=86400' } });
  }
  return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(request);
}
