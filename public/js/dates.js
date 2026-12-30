import { MONTHS } from './constants.js';
export const pad = (n) => String(n).padStart(2, '0');
export const dayKey = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const fromKey = (k) => new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8, 10) || 1);
export const dayOfYear = (k) => Math.round((Date.UTC(+k.slice(0, 4), +k.slice(5, 7) - 1, +k.slice(8)) - Date.UTC(+k.slice(0, 4), 0, 0)) / 864e5);
export const monthName = (m) => MONTHS[+m.slice(5, 7) - 1];
export const at = (base, time) => { const [h, m] = time.split(':').map(Number); const d = new Date(base); d.setHours(h, m, 0, 0); return d; };

const isQuiet = (t, start, end) => {
  if (!start || !end || start === end) return false;
  return start < end ? t >= start && t < end : t >= start || t < end; // may run past midnight
};

export const PROMPTS = ['What was the plot twist of the last 2 hours?', 'What’s the scene right now?', 'Who stole the last hour?', 'Any drama to report?', 'What did you just get away with?', 'Today’s smallest victory?', 'What’s happening?'];
export const promptFor = (now) => PROMPTS[(Math.floor(now.getTime() / 36e5)) % PROMPTS.length];
// Monday of that date's week, as a day key.
export const weekOf = (k) => { const d = fromKey(k); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return dayKey(d); };

// Next check-in time. Interval cadences run between 08:00 and 22:00.
export function nextCheckin(cadence, now = new Date(), quietStart = '', quietEnd = '') {
  if (cadence === 'off') return null;
  for (let day = 0; day < 2; day++) {
    const base = new Date(now); base.setDate(base.getDate() + day);
    let slots;
    if (cadence === '3x') slots = ['09:00', '13:00', '18:00'];
    else { const step = cadence === '2h' ? 2 : 1; slots = []; for (let h = 8; h <= 22; h += step) slots.push(`${pad(h)}:00`); }
    const hit = slots.filter((s) => !isQuiet(s, quietStart, quietEnd)).map((s) => at(base, s)).find((d) => d > now);
    if (hit) return hit;
  }
}
