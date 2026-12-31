// Which season or Show is due to be written: finished months and years that have
// none, or whose episodes are newer than the story. `closing` is true once
// tonight's drop has passed, which lets the current month or year wrap on its last day.
const lastDay = (d) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7), 0)).getUTCDate() === +d.slice(8);

export function pendingWrap(data, { today, closing, tried = new Set(), owner = '' }) {
  const episodes = data.episodes.filter((e) => !e.deleted);
  const done = (prefix) => today.slice(0, prefix.length) > prefix;
  const ends = closing && lastDay(today);
  const look = (length, ready, made) => [...new Set(episodes.map((e) => e.date.slice(0, length)))].sort().reverse()
    .filter(ready).slice(0, 3).map((period) => {
      const newest = Math.max(...episodes.filter((e) => e.date.startsWith(period)).map((e) => Date.parse(e.created_at) || 0));
      const story = made(period);
      const key = `${owner}:${period}:${newest}`;
      return !tried.has(key) && (!story || Date.parse(story.created_at) < newest) ? { period, key } : null;
    }).find(Boolean);
  const month = look(7, (m) => done(m) || (ends && today.startsWith(m)), (m) => data.series.find((s) => s.month === m));
  if (month) return { kind: 'series', month: month.period, key: month.key };
  const year = look(4, (y) => done(y) || (ends && today.slice(5, 7) === '12' && today.startsWith(y)), (y) => data.shows.find((s) => s.year === +y));
  return year ? { kind: 'show', year: +year.period, key: year.key } : null;
}
