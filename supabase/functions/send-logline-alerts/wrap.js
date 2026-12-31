// On the last night of a month, writes the season just after the Episode drop, and in
// December the year's Show after that. One story per run keeps inside Groq's limit.
import { write } from '../_shared/writer.js';
import { local } from './due.js';

const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };
const pad = (n) => String(n).padStart(2, '0');
const DAY = 864e5;

// Today's local date if this subscription should try a wrap-up now, else null.
export function wrapDue(sub, now = new Date()) {
  const { date, minutes } = local(sub.timezone, now);
  const after = minutes - (Number(sub.drop_time.slice(0, 2)) * 60 + Number(sub.drop_time.slice(3, 5)));
  const lastDay = new Date(Date.parse(date) + DAY).getUTCDate() === 1;
  return sub.user_id && lastDay && sub.last_drop_date === date && after >= 2 && after < 30 ? date : null;
}

const sample = (a, n) => (a.length <= n ? a : Array.from({ length: n }, (_, i) => a[Math.round((i * (a.length - 1)) / (n - 1))]));
const newest = (rows) => Math.max(0, ...rows.map((r) => Date.parse(r.created_at) || 0));

async function all(query) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const page = must(await query().range(from, from + 999));
    out.push(...page);
    if (page.length < 1000) return out;
  }
}

// Returns the notification to send, or null if nothing was written.
export async function wrapUp(db, sub, date, key, now = new Date()) {
  if (!key) return null;
  const uid = sub.user_id, month = date.slice(0, 7), year = +date.slice(0, 4), december = month.endsWith('-12');
  const from = december ? `${year}-01` : month;
  const episodes = (await all(() => db.from('episodes').select('date, title, created_at, deleted').eq('user_id', uid).gte('date', `${from}-01`).lte('date', date).order('date')))
    .filter((e) => !e.deleted);
  const monthly = episodes.filter((e) => e.date.startsWith(month));
  if (!monthly.length) return null;
  const series = must(await db.from('series').select('month, title, created_at').eq('user_id', uid).gte('month', from).lte('month', month));
  const current = series.find((s) => s.month === month);
  const needSeason = !current || Date.parse(current.created_at) < newest(monthly);
  if (!needSeason) {
    if (!december) return null;
    const show = must(await db.from('shows').select('created_at').eq('user_id', uid).eq('year', year))[0];
    if (show && Date.parse(show.created_at) >= Math.max(newest(episodes), newest([current]))) return null;
  }

  // A day of margin either side, then keep what falls in the period in their own time zone.
  const start = Date.parse(`${needSeason ? month : from}-01`) - DAY;
  const logs = (await all(() => db.from('logs').select('content, logged_at').eq('user_id', uid)
    .gte('logged_at', new Date(start).toISOString()).lte('logged_at', now.toISOString()).order('logged_at')))
    .map((l) => ({ content: l.content, at: local(sub.timezone, new Date(l.logged_at)) }));
  const lines = (m, max) => sample(logs.filter((l) => l.at.date.startsWith(m)), max)
    .map((l) => ({ content: l.content, time: `${l.at.date.slice(8)} ${pad(Math.floor(l.at.minutes / 60))}:${pad(l.at.minutes % 60)}` }));
  const display_name = sub.display_name || '';
  const stamp = { user_id: uid, created_at: now.toISOString() };
  const save = async (table, row, onConflict) => must(await db.from(table).upsert(row, { onConflict }));

  if (needSeason) {
    const input = lines(month, 120);
    if (!input.length) return null;
    const out = await write('series', { display_name, month, logs: input, episode_titles: monthly.map((e) => e.title.slice(0, 120)) }, key);
    if (!out.result) { console.error('season failed', out.status, out.error); return null; }
    await save('series', { ...stamp, month, ...out.result }, 'user_id,month');
    return { title: 'Season wrap', body: `“${out.result.title}” is ready.`.slice(0, 170), url: '/', tag: 'wrap' };
  }
  const months = [...new Set(logs.map((l) => l.at.date.slice(0, 7)))].filter((m) => m.startsWith(String(year)))
    .map((m) => ({ month: m, title: series.find((s) => s.month === m)?.title.slice(0, 120), logs: lines(m, 10) }));
  if (!months.length) return null;
  const out = await write('show', { display_name, year, months }, key);
  if (!out.result) { console.error('show failed', out.status, out.error); return null; }
  const { seasons, ...show } = out.result;
  for (const s of seasons) await save('series', { ...stamp, ...s }, 'user_id,month');
  await save('shows', { ...stamp, year, ...show }, 'user_id,year');
  return { title: `Your ${year} Show`, body: 'The year-end Show is ready. Open Logline to watch it back.', url: '/', tag: 'wrap' };
}
