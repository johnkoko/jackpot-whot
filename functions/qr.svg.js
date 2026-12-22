// The QR code players scan to join a game.
import { handle } from '../online.js';
export const onRequest = ({ request, env }) => handle(request, env);
