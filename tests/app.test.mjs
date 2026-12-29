import test from 'node:test';
import assert from 'node:assert';
import { existsSync, readFileSync } from 'node:fs';
import { due } from '../supabase/functions/send-logline-alerts/due.js';

const sub = { timezone: 'Australia/Sydney', cadence: '2h', drop_time: '19:00' };
const at = (utc) => due(sub, new Date(utc)).map((d) => d.message.tag);

test('alerts follow the device time zone and are not repeated', () => {
  assert.deepEqual(at('2026-12-30T03:01:00Z'), ['checkin']); // 14:01 Sydney
  assert.deepEqual(at('2026-12-30T03:15:00Z'), []);
  assert.deepEqual(at('2026-12-30T08:00:00Z'), ['drop']); // 19:00
  const [first] = due(sub, new Date('2026-12-30T03:01:00Z'));
  assert.deepEqual(due({ ...sub, ...first.patch }, new Date('2026-12-30T03:02:00Z')), []);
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
