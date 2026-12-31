import { env } from './env.js';
// Local-first store. Each account (and guest, and demo) has its own namespace.
const DEFAULTS = { display_name: '', cadence: '2h', drop: '19:00', tone: 'deadpan', notify: false, quietStart: '', quietEnd: '' };
const empty = () => ({ logs: [], episodes: [], series: [], shows: [], deleted: [], dirty: {} });
const CONFLICT = { logs: 'id', episodes: 'user_id,date', series: 'user_id,month', shows: 'user_id,year' };
const KEY = { logs: 'id', episodes: 'date', series: 'month', shows: 'year' };

const read = (k, fallback) => { try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };

export const settings = { ...DEFAULTS, ...read('logline:settings', {}) };
if (!settings.display_name && settings.name) settings.display_name = settings.name; // older installs
export const saveSettings = (patch) => { Object.assign(settings, patch); write('logline:settings', settings); };

export let owner = 'guest';
export let data = { ...empty(), ...read('logline:data:guest', {}) };
export let sb = null;
export let user = null;
export let demo = false;
export let syncError = '';
export let storageFull = false;
let onChange = () => {};
let markReady;
export const ready = new Promise((done) => { markReady = done; }); // resolves once init has finished

export const save = () => { if (!demo) storageFull = !write(`logline:data:${owner}`, data); };
function load(id) { owner = id; data = { ...empty(), ...read(`logline:data:${id}`, {}) }; }

export function setDemo(sample) {
  demo = !!sample;
  if (demo) data = { ...empty(), ...sample }; else load(user?.id || 'guest');
  onChange();
}

export function put(table, row) {
  const i = data[table].findIndex((r) => r[KEY[table]] === row[KEY[table]]);
  // A recut keeps the episode's favourite star, and brings a deleted day back.
  const kept = table === 'episodes' && i >= 0 ? { favorite: data[table][i].favorite === true, deleted: false } : {};
  const full = { id: i >= 0 ? data[table][i].id : crypto.randomUUID(), created_at: new Date().toISOString(), ...kept, ...row };
  if (table === 'logs') delete full.created_at;
  if (i >= 0) data[table][i] = full; else data[table].push(full);
  if (!demo) (data.dirty[table] ||= {})[full.id] = 1;
  save(); sync();
  return full;
}

// Merge a validated backup: adds and overwrites, never deletes.
export function importRows(incoming) {
  const logKey = (l) => `${Date.parse(l.logged_at)}|${l.content}`;
  for (const table of Object.keys(KEY)) {
    const keyOf = table === 'logs' ? logKey : (r) => r[KEY[table]];
    const map = new Map(data[table].map((r) => [keyOf(r), r]));
    for (const row of incoming[table] || []) {
      const old = map.get(keyOf(row));
      if (old && table === 'logs') continue;
      const full = { ...row, id: old?.id || crypto.randomUUID() };
      map.set(keyOf(row), full);
      (data.dirty[table] ||= {})[full.id] = 1;
    }
    data[table] = [...map.values()];
  }
  save(); sync();
}

export function removeLog(id) {
  data.logs = data.logs.filter((l) => l.id !== id);
  delete data.dirty.logs?.[id];
  if (!demo) data.deleted.push(id);
  save(); sync();
}

let running = null, again = false;
export function sync() {
  if (!sb || !user || demo || owner !== user.id) return Promise.resolve();
  if (running) { again = true; return running; }
  running = syncOnce().finally(() => { running = null; if (again) { again = false; sync(); } });
  return running;
}

async function syncOnce() {
  const uid = user.id, mine = data;
  try {
    const check = ({ error, data: d }) => { if (error) throw error; if (owner !== uid || data !== mine) throw new Error('account changed'); return d; };
    if (mine.deleted.length) {
      const ids = [...mine.deleted];
      check(await sb.from('logs').delete().in('id', ids));
      mine.deleted = mine.deleted.filter((id) => !ids.includes(id));
    }
    for (const table of Object.keys(KEY)) {
      const ids = Object.keys(mine.dirty[table] || {});
      const rows = mine[table].filter((r) => ids.includes(r.id)).map((r) => ({ ...r, user_id: uid }));
      const sent = new Set(mine[table].filter((r) => ids.includes(r.id)));
      for (let i = 0; i < rows.length; i += 500) {
        const batch = rows.slice(i, i + 500);
        let res = await sb.from(table).upsert(batch, { onConflict: CONFLICT[table] });
        // Projects that haven't added the rating columns still sync everything else.
        if (table === 'episodes' && res.error?.code === 'PGRST204') res = await sb.from(table).upsert(batch.map(({ rating, mvp_log, teaser, favorite, ...r }) => r), { onConflict: CONFLICT[table] });
        check(res);
      }
      // Keep the flag on anything edited while the upload was in flight.
      for (const id of ids) if (sent.has(mine[table].find((r) => r.id === id))) delete mine.dirty[table]?.[id];
      // Pull everything, a page at a time (Supabase caps a response at 1000 rows).
      const remote = [];
      for (let from = 0; ; from += 1000) {
        const page = check(await sb.from(table).select('*').order('id').range(from, from + 999));
        remote.push(...page);
        if (page.length < 1000) break;
      }
      const map = new Map(remote.filter((r) => !mine.deleted.includes(r.id)).map((r) => [r[KEY[table]], r]));
      if (table === 'episodes') for (const r of mine[table]) {
        const x = map.get(r.date); // keep local badges if the server has no columns for them
        if (x && x.rating === undefined && x.body === r.body) map.set(r.date, { ...x, rating: r.rating, mvp_log: r.mvp_log });
      }
      for (const r of mine[table]) if (mine.dirty[table]?.[r.id]) map.set(r[KEY[table]], r); // edited while syncing
      mine[table] = [...map.values()];
    }
    syncError = '';
    save();
  } catch (e) { syncError = e.message; save(); }
  onChange();
}

function adopt(session) {
  const next = session?.user || null;
  if (next?.id === user?.id) return;
  const guest = owner === 'guest' && !demo ? data : { ...empty(), ...read('logline:data:guest', {}) };
  user = next; demo = false;
  load(user?.id || 'guest');
  if (user) {
    // Move anything logged as a guest into this account.
    for (const table of Object.keys(KEY)) for (const r of guest[table]) {
      if (!data[table].some((x) => x[KEY[table]] === r[KEY[table]])) { data[table].push(r); (data.dirty[table] ||= {})[r.id] = 1; }
    }
    save(); write('logline:data:guest', empty()); sync();
  }
  onChange();
}

export async function init(change) {
  onChange = change;
  if (!env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_ANON_KEY) return markReady();
  try {
    const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm');
    sb = createClient(env.VITE_SUPABASE_URL, env.VITE_SUPABASE_ANON_KEY);
    sb.auth.onAuthStateChange((_e, session) => setTimeout(() => adopt(session), 0));
    onChange();
  } catch { syncError = 'Could not reach the account service. Working offline.'; onChange(); }
  markReady();
}
