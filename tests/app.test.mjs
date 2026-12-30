import test from 'node:test';
import assert from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';
import { due, quiet } from '../supabase/functions/send-logline-alerts/due.js';
import { dropLine } from '../supabase/functions/send-logline-alerts/drop.js';
import { nextCheckin, hhmm } from '../public/js/dates.js';

const sub = { timezone: 'Australia/Sydney', cadence: '2h', drop_time: '19:00' };
const at = (utc) => due(sub, new Date(utc)).map((d) => d.message.tag);

test('alerts follow the device time zone and are not repeated', () => {
  assert.deepEqual(at('2026-12-30T03:01:00Z'), ['checkin']); // 14:01 Sydney
  assert.deepEqual(at('2026-12-30T03:15:00Z'), []);
  assert.deepEqual(at('2026-12-30T08:00:00Z'), ['drop']); // 19:00
  const [first] = due(sub, new Date('2026-12-30T03:01:00Z'));
  assert.deepEqual(due({ ...sub, [first.column]: first.value }, new Date('2026-12-30T03:02:00Z')), []);
});
test('every file the service worker caches exists', () => {
  const list = /const SHELL = \[(.*?)\]/.exec(readFileSync('public/sw.js', 'utf8'))[1];
  for (const [, f] of list.matchAll(/'([^']+)'/g)) assert.ok(f === './' || existsSync(`public/${f}`), f);
});
test('the service worker shows a push and opens only this site', async () => {
  const on = {}, shown = [], opened = [];
  const self = {
    addEventListener: (n, f) => { on[n] = f; }, location: { origin: 'https://app.test' },
    registration: { showNotification: async (title, o) => shown.push([title, o]) },
    clients: { matchAll: async () => [], openWindow: async (u) => opened.push(u) },
  };
  new Function('self', readFileSync('public/sw.js', 'utf8'))(self);
  const run = async (name, event) => { let p; on[name]({ ...event, waitUntil: (x) => { p = x; } }); await p; };
  await run('push', { data: { json: () => ({ title: 'T', body: 'B', url: '/' }) } });
  assert.equal(shown[0][0], 'T');
  assert.equal(shown[0][1].body, 'B');
  await run('notificationclick', { notification: { close() {}, data: { url: 'https://evil.test/x' } } });
  assert.deepEqual(opened, ['https://app.test/']);
});
test('quiet hours pause check-ins, including past midnight, but not the drop', () => {
  const q = { ...sub, quiet_start: '13:00', quiet_end: '15:00' };
  assert.deepEqual(due(q, new Date('2026-12-30T03:01:00Z')), []);
  assert.equal(quiet(23 * 60, '22:00', '07:00'), true);
  assert.equal(quiet(8 * 60, '22:00', '07:00'), false);
  assert.equal(due({ ...q, quiet_start: '18:00', quiet_end: '20:00' }, new Date('2026-12-30T08:00:00Z'))[0].kind, 'drop');
  assert.equal(hhmm(nextCheckin('2h', new Date(2026, 0, 1, 12, 30), '13:00', '15:00')), '16:00');
});

// A tiny stand-in for the Supabase client.
const fakeDb = (tables, saved) => ({ from: (name) => {
  const q = { select: () => q, eq: () => q, lte: () => q, gte: () => q, order: () => q, limit: async () => ({ data: tables[name], error: null }),
    upsert: async (row) => { saved.push(row); return { error: null }; } };
  return q;
} });
const now = new Date('2026-12-30T08:00:00Z');
const who = { ...sub, user_id: 'u', display_name: 'Sam', tone: 'captain' };
const past = { date: '2026-12-29', title: 'THE SOCK', body: 'Sam lost a sock.', created_at: '2026-12-29T08:00:00Z' };
const log = { content: 'found the sock', logged_at: '2026-12-30T03:00:00Z' };

test('the drop writes the episode, with what happened previously, before notifying', async () => {
  const saved = [], real = globalThis.fetch; let sent;
  globalThis.fetch = async (u, o) => { sent = JSON.parse(o.body); return Response.json({ choices: [{ message: { content: JSON.stringify({ title: 'SOCK RETURNS', genre_tag: 'G', body: 'B', teaser: 'But where is the other one?' }) } }] }); };
  const line = await dropLine(fakeDb({ episodes: [past], logs: [log] }, saved), who, '2026-12-30', 0, 'k', now);
  globalThis.fetch = real;
  assert.equal(line, '“SOCK RETURNS” · But where is the other one?');
  assert.equal(saved[0].date, '2026-12-30');
  assert.match(sent.messages[1].content, /Previously on[\s\S]*THE SOCK[\s\S]*14:00 {2}found the sock/);
});
test('an up-to-date episode is not rewritten, and a busy Groq is retried', async () => {
  const saved = [], real = globalThis.fetch;
  const today = { date: '2026-12-30', title: 'DONE', body: 'B', teaser: 'T', created_at: '2026-12-30T05:00:00Z' };
  assert.equal(await dropLine(fakeDb({ episodes: [today], logs: [log] }, saved), who, '2026-12-30', 0, 'k', now), '“DONE” · T');
  globalThis.fetch = async () => Response.json({}, { status: 429 });
  assert.equal(await dropLine(fakeDb({ episodes: [], logs: [log] }, saved), who, '2026-12-30', 0, 'k', now), null);
  assert.match(await dropLine(fakeDb({ episodes: [], logs: [log] }, saved), who, '2026-12-30', 6, 'k', now), /Open Logline/);
  globalThis.fetch = real;
  assert.equal(saved.length, 0);
});
