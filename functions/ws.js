// The live connection between a screen and its game room.
import { handle } from '../online.js';
export const onRequest = ({ request, env }) => handle(request, env);
