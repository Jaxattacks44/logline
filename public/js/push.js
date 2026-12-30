import { env } from './env.js';
import * as S from './store.js';

const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const fromB64 = (s) => Uint8Array.from(atob((s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

async function save(sub, enabled) {
  const { keys } = sub.toJSON();
  const { error } = await S.sb.rpc('save_push_subscription', {
    p_endpoint: sub.endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth, p_enabled: enabled,
    p_cadence: S.settings.cadence, p_drop_time: S.settings.drop,
    p_timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    p_display_name: S.settings.display_name.trim().slice(0, 30), p_tone: S.settings.tone,
    p_quiet_start: S.settings.quietStart, p_quiet_end: S.settings.quietEnd,
  });
  if (error) throw new Error(`Could not save push settings: ${error.message}`);
}

async function subscribe() {
  await navigator.serviceWorker.register('/sw.js');
  const reg = await navigator.serviceWorker.ready;
  const key = fromB64(env.VITE_VAPID_PUBLIC_KEY);
  let sub = await reg.pushManager.getSubscription();
  // A subscription made with a different key can never be delivered to.
  if (sub && new Uint8Array(sub.options.applicationServerKey || []).join() !== key.join()) { await sub.unsubscribe(); sub = null; }
  return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
}

export async function enablePush() {
  if (!supported()) throw new Error('On iPhone or iPad: Share › Add to Home Screen, then open Logline from that icon.');
  if (!env.VITE_SUPABASE_URL || !env.VITE_SUPABASE_ANON_KEY || !env.VITE_VAPID_PUBLIC_KEY) throw new Error('Push isn’t set up yet: the VITE_ variables are missing from this build.');
  // Must be the first await, so iOS still sees the tap.
  if ((await Notification.requestPermission()) !== 'granted') throw new Error('Notifications are blocked for Logline. Allow them in your device settings.');
  await S.ready;
  if (!S.sb) throw new Error('Could not reach Supabase. Check your connection and try again.');
  await save(await subscribe(), true);
}

export async function disablePush() {
  const sub = await (await navigator.serviceWorker?.getRegistration())?.pushManager.getSubscription();
  if (!sub) return;
  await S.ready;
  if (S.sb) await save(sub, false);
  await sub.unsubscribe();
}

// Keeps the server's copy of cadence, drop time and time zone current.
export async function refreshPush() {
  if (!S.settings.notify || !supported() || Notification.permission !== 'granted' || !env.VITE_VAPID_PUBLIC_KEY) return;
  await S.ready;
  if (S.sb) await save(await subscribe(), true);
}
