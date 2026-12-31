export const makeBackup = (data, display_name) => ({
  app: 'logline', version: 1, exported_at: new Date().toISOString(), display_name,
  logs: data.logs, episodes: data.episodes.filter((e) => !e.deleted), series: data.series, shows: data.shows,
});

const str = (v, max = 4000) => typeof v === 'string' && v.length > 0 && v.length <= max;
const opt = (v, max) => (str(v, max) ? v : null);
const when = (v) => str(v, 40) && !Number.isNaN(Date.parse(v));

// Only known fields are copied, so a hand-edited file can't break the app or sync.
export function readBackup(text) {
  let b;
  try { b = JSON.parse(text); } catch { throw new Error('That file isn’t valid JSON.'); }
  if (b?.app !== 'logline' || !Array.isArray(b.logs) || !Array.isArray(b.episodes)) throw new Error('That isn’t a Logline backup.');
  const list = (a, ok, pick) => (Array.isArray(a) ? a.filter((r) => r && ok(r)).map(pick) : []);
  const made = (r) => (when(r.created_at) ? r.created_at : new Date().toISOString());
  return {
    display_name: typeof b.display_name === 'string' ? b.display_name.slice(0, 30) : '',
    logs: list(b.logs, (r) => str(r.content, 140) && when(r.logged_at), (r) => ({ content: r.content, logged_at: r.logged_at })),
    episodes: list(b.episodes, (r) => /^\d{4}-\d{2}-\d{2}$/.test(r.date) && str(r.title) && str(r.body),
      (r) => ({ date: r.date, title: r.title, body: r.body, genre_tag: opt(r.genre_tag, 80), tone: opt(r.tone, 20), rating: opt(r.rating, 30), mvp_log: opt(r.mvp_log, 140), teaser: opt(r.teaser, 200), favorite: r.favorite === true, deleted: false, created_at: made(r) })),
    series: list(b.series, (r) => /^\d{4}-\d{2}$/.test(r.month) && str(r.title) && str(r.summary),
      (r) => ({ month: r.month, title: r.title, summary: r.summary, recurring_themes: list(r.recurring_themes, (t) => str(t, 80), String), created_at: made(r) })),
    shows: list(b.shows, (r) => Number.isInteger(r.year) && str(r.title) && str(r.recap),
      (r) => ({ year: r.year, title: r.title, recap: r.recap, created_at: made(r) })),
  };
}
