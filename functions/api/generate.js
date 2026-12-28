import { handle } from '../../lib/generate-core.js';

export const onRequest = ({ request, env }) => handle(request, env);
