// What is due for one subscription right now, in that device's own time zone.
// Check-in slots match public/js/dates.js.
export const CHECKIN_LINES = [
  'What was the plot twist of the last couple of hours?',
  'Quick: what’s the scene right now?',
  'Who or what stole the last hour?',
  'Any drama to report?',
  'Snack update? Mood update? Anything?',
  'Tonight’s writers need material. What happened?',
  'Describe this moment in five words.',
];

const mins = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const slots = (cadence) => {
  if (cadence === '3x') return [540, 780, 1080];
  if (cadence !== '1h' && cadence !== '2h') return [];
  const out = [];
  for (let h = 8; h <= 22; h += cadence === '2h' ? 2 : 1) out.push(h * 60);
  return out;
};

export function local(timezone, when) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(when).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, minutes: Number(p.hour) * 60 + Number(p.minute) };
}

// The window may run past midnight, e.g. 22:00 to 07:00.
export function quiet(t, start, end) {
  if (!start || !end || start === end) return false;
  const s = mins(start), e = mins(end);
  return s < e ? t >= s && t < e : t >= s || t < e;
}

export function due(sub, now = new Date()) {
  const { date, minutes: t } = local(sub.timezone, now);
  const out = [];

  // Short windows cover a late run without sending stale reminders.
  const slot = slots(sub.cadence).find((s) => t >= s && t < s + 10);
  if (slot !== undefined && sub.last_checkin_slot !== `${date} ${slot}` && !quiet(t, sub.quiet_start, sub.quiet_end)) {
    const n = Math.floor(Date.parse(date) / 864e5) * 7 + slot / 60;
    out.push({ kind: 'checkin', column: 'last_checkin_slot', value: `${date} ${slot}`, message: { title: 'Logline', body: CHECKIN_LINES[n % CHECKIN_LINES.length], url: '/', tag: 'checkin' } });
  }
  const drop = mins(sub.drop_time);
  if (t >= drop && t < drop + 30 && sub.last_drop_date !== date) {
    out.push({ kind: 'drop', column: 'last_drop_date', value: date, date, late: t - drop, message: { title: 'Episode drop', body: '', url: '/', tag: 'drop' } });
  }
  return out;
}
