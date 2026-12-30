// Shared by the Cloudflare Pages and Netlify functions.
// POST /api/generate  { kind: 'episode'|'series'|'show', input }
// All writing is done by Groq. There is no fallback: failures return { error }.
import { write } from '../../supabase/functions/_shared/writer.js';

const reply = (data, status = 200) => Response.json(data, { status, headers: { 'cache-control': 'no-store' } });
const fail = (status, error) => reply({ error }, status);

const isStr = (v, max) => typeof v === 'string' && v.length <= max;
const isList = (a, max, test) => Array.isArray(a) && a.length <= max && a.every((x) => x && test(x));
const isLog = (l) => isStr(l.content, 140) && isStr(l.time, 16);

function valid(kind, i) {
  if (!i || typeof i !== 'object' || !isStr(i.display_name, 30)) return false;
  if (kind === 'episode') return isList(i.logs, 100, isLog) && i.logs.length > 0 && (i.previous == null || isList(i.previous, 3, (e) => isStr(e.title, 120) && isStr(e.summary, 300)));
  if (kind === 'series') return /^\d{4}-\d{2}$/.test(i.month) && isList(i.logs, 120, isLog) && i.logs.length > 0 && isList(i.episode_titles, 31, (t) => isStr(t, 120));
  if (kind === 'show') return Number.isInteger(i.year) && isList(i.months, 12, (m) => /^\d{4}-\d{2}$/.test(m.month) && isList(m.logs, 12, isLog) && (m.title == null || isStr(m.title, 120))) && i.months.length > 0;
  return false;
}

// Sign-in is required only when Supabase is configured for the function.
async function allowed(req, env) {
  const { SUPABASE_URL: url, SUPABASE_ANON_KEY: key } = env;
  if (!url || !key) return true;
  const authorization = req.headers.get('authorization');
  if (!authorization) return false;
  const r = await fetch(`${url}/auth/v1/user`, { headers: { apikey: key, authorization } });
  return r.ok;
}

export async function handle(req, env) {
  if (req.method !== 'POST') return fail(405, 'POST only.');
  const raw = await req.text();
  if (raw.length > 60_000) return fail(413, 'That is too much text for one request.');
  let kind, input;
  try { ({ kind, input } = JSON.parse(raw)); } catch { return fail(400, 'Bad request.'); }
  if (!valid(kind, input)) return fail(400, 'Bad request. Reload the app to get the latest version.');
  const key = env.GROQ_API_KEY;
  if (!key) return fail(503, 'GROQ_API_KEY is missing. Add it in your host’s environment variables, then redeploy.');

  try {
    if (!(await allowed(req, env))) return fail(401, 'Sign in (Setup tab) to generate.');
  } catch (e) {
    console.error(e);
    return fail(502, 'Could not check your sign-in. Try again.');
  }
  const out = await write(kind, input, key);
  return out.result ? reply({ result: out.result }) : fail(out.status, out.error);
}
