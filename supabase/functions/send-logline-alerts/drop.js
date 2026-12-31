// Writes tonight's episode if needed and returns the line for the notification.
// Returns null to try again next minute.
import { write, recap } from '../_shared/writer.js';
import { local } from './due.js';

const OPEN = 'Open Logline to cut tonight’s episode.';
const line = (e) => `“${e.title}” · ${e.teaser || e.body.split(/(?<=[.!?…])\s/)[0]}`.slice(0, 170);
const must = ({ data, error }) => { if (error) throw new Error(error.message); return data; };

export async function dropLine(db, sub, date, late, key, now = new Date()) {
  if (!sub.user_id) return OPEN;
  const episodes = must(await db.from('episodes').select('date, title, body, teaser, created_at, deleted').eq('user_id', sub.user_id).lte('date', date).order('date', { ascending: false }).limit(8));
  const existing = episodes.find((e) => e.date === date);
  if (existing?.deleted) return 'You deleted today’s episode. Open Logline to cut a new one.';
  const rows = must(await db.from('logs').select('content, logged_at').eq('user_id', sub.user_id).gte('logged_at', new Date(now - 48 * 36e5).toISOString()).order('logged_at').limit(500));
  const logs = rows.map((r) => ({ ...r, at: local(sub.timezone, new Date(r.logged_at)) })).filter((r) => r.at.date === date).slice(-100);

  if (!logs.length) return existing ? line(existing) : 'Nothing on tape yet today. Log a moment and cut the episode.';
  // Leave an episode alone unless something was logged after it was written.
  if (existing && !logs.some((l) => Date.parse(l.logged_at) > Date.parse(existing.created_at))) return line(existing);
  if (!key) { console.error('GROQ_API_KEY is not set'); return existing ? line(existing) : OPEN; }

  const out = await write('episode', {
    display_name: sub.display_name || '', tone: sub.tone, previous: recap(episodes, date),
    logs: logs.map((l) => ({ content: l.content, time: `${String(Math.floor(l.at.minutes / 60)).padStart(2, '0')}:${String(l.at.minutes % 60).padStart(2, '0')}` })),
  }, key);
  if (!out.result) {
    console.error('write failed', out.status, out.error);
    if (existing) return line(existing);
    return late < 5 ? null : OPEN;
  }
  must(await db.from('episodes').upsert({ user_id: sub.user_id, date, ...out.result, created_at: now.toISOString() }, { onConflict: 'user_id,date' }));
  return line(out.result);
}
