// What is due for one subscription right now, in that device's own time zone.
// Check-in slots match public/js/dates.js.
const mins = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const slots = (cadence) => {
  if (cadence === '3x') return [540, 780, 1080];
  if (cadence !== '1h' && cadence !== '2h') return [];
  const out = [];
  for (let h = 8; h <= 22; h += cadence === '2h' ? 2 : 1) out.push(h * 60);
  return out;
};

export function due(sub, now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: sub.timezone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(now).map((x) => [x.type, x.value]));
  const date = `${p.year}-${p.month}-${p.day}`;
  const t = Number(p.hour) * 60 + Number(p.minute);
  const out = [];

  // Short windows cover a late run without sending stale reminders.
  const slot = slots(sub.cadence).find((s) => t >= s && t < s + 10);
  if (slot !== undefined && sub.last_checkin_slot !== `${date} ${slot}`) {
    out.push({ patch: { last_checkin_slot: `${date} ${slot}` }, message: { title: 'What’s happening?', body: 'Log a few words for tonight’s episode.', url: '/', tag: 'checkin' } });
  }
  const drop = mins(sub.drop_time);
  if (t >= drop && t < drop + 30 && sub.last_drop_date !== date) {
    out.push({ patch: { last_drop_date: date }, message: { title: 'Episode drop', body: 'Open Logline to cut tonight’s episode.', url: '/', tag: 'drop' } });
  }
  return out;
}
