// The Cloudflare Worker that owns the game rooms. The website (Cloudflare Pages) reaches the rooms through it.
// On its own it is also the whole game, which is how it is run locally: npm run online
import { GameRoom, handle } from './online.js';
export { GameRoom };
export default {
  async fetch(request, env) {
    return (await handle(request, env)) || env.ASSETS.fetch(request);
  },
};
