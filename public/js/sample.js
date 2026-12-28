import { dayKey, pad } from './dates.js';

const BANK = ['eating leftover pasta','walking home in the wind','third coffee, regrets none','staring into the fridge','meeting that was an email','napping on the couch','laundry mountain growing','dog demands a walk','rain on the window','fixing a tiny bug','burnt the toast again','calling mum about nothing','watching one more episode','bus is late again','dishes can wait','sunset from the balcony','making emergency noodles','lost my keys briefly','finally answering emails','dancing while cooking','groceries, forgot the milk','reading in bed','friend brought snacks','shower with big thoughts','cat sat on laptop','scrolling way too long','gardening with mixed results','homework before the deadline'];
const hash = (s) => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);
const TIMES = [8, 10, 12, 14, 16, 18, 21];

// A deterministic, made-up 2026. Demo data is never saved or synced.
export function sampleYear(now = new Date()) {
  const today = now.getFullYear() === 2026 ? now : new Date(2026, 11, 31, 18, 30);
  const out = { logs: [] };
  for (let d = new Date(2026, 0, 1); d <= today; d.setDate(d.getDate() + 1)) {
    const date = dayKey(d), isToday = date === dayKey(today);
    if (!isToday && hash(date) % 3 === 0) continue;
    const logs = [];
    TIMES.forEach((h, i) => {
      const seed = hash(`${date}:${i}`);
      const when = new Date(d.getFullYear(), d.getMonth(), d.getDate(), h, seed % 55);
      if ((!isToday && seed % 2) || when > today) return;
      logs.push({ id: `demo-${date}-${i}`, content: BANK[(seed >>> 4) % BANK.length], logged_at: when.toISOString(), time: `${pad(h)}:${pad(seed % 55)}` });
    });
    if (isToday && !logs.length) logs.push({ id: `demo-${date}-x`, content: BANK[0], logged_at: today.toISOString(), time: `${pad(today.getHours())}:${pad(today.getMinutes())}` });
    if (!logs.length) continue;
    out.logs.push(...logs.map(({ time, ...l }) => l));

  }
  return out;
}
