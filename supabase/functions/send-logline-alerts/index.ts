import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import webpush from 'npm:web-push@3.6.7';
import { due } from './due.js';

Deno.serve(async (req) => {
  const env = (n: string) => Deno.env.get(n) ?? '';
  const serviceKey = env('SUPABASE_SERVICE_ROLE_KEY') || JSON.parse(env('SUPABASE_SECRET_KEYS') || '{}').default;
  const db = createClient(env('SUPABASE_URL'), serviceKey, { auth: { persistSession: false } });

  const { data: allowed, error: authError } = await db.rpc('check_logline_cron', { p_secret: req.headers.get('x-cron-secret') ?? '' });
  if (authError) return Response.json({ error: authError.message }, { status: 500 });
  if (!allowed) return new Response('Not allowed', { status: 401 });

  const missing = ['VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'].filter((n) => !env(n));
  if (missing.length) return Response.json({ error: `Missing secrets: ${missing.join(', ')}` }, { status: 500 });
  webpush.setVapidDetails(env('VAPID_SUBJECT'), env('VAPID_PUBLIC_KEY'), env('VAPID_PRIVATE_KEY'));

  let sent = 0, failed = 0, removed = 0;
  for (let from = 0; ; from += 1000) {
    const { data: subs, error } = await db.from('push_subscriptions').select('*').eq('enabled', true).order('endpoint').range(from, from + 999);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    for (const sub of subs) {
      try {
        for (const { message, patch } of due(sub)) {
          await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(message), { TTL: 1800 });
          await db.from('push_subscriptions').update(patch).eq('endpoint', sub.endpoint);
          sent++;
        }
      } catch (e) {
        const status = (e as { statusCode?: number }).statusCode;
        // 404 and 410 mean the device has unsubscribed for good.
        if (status === 404 || status === 410) { await db.from('push_subscriptions').delete().eq('endpoint', sub.endpoint); removed++; }
        else { console.error('push failed', status, (e as Error).message); failed++; }
      }
    }
    if (subs.length < 1000) break;
  }
  return Response.json({ sent, failed, removed });
});
