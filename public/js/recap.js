// Summaries of the last few episodes before `date`, so stories carry over.
export const recap = (episodes, date) => episodes.filter((e) => e.date < date && !e.deleted).sort((a, b) => a.date.localeCompare(b.date)).slice(-3)
  .map((e) => ({ title: String(e.title).slice(0, 120), summary: String(e.body).slice(0, 280) }));
