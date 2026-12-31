import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import webpush from 'npm:web-push@3.6.7';
import { due } from './due.js';
import { dropLine } from './drop.js';
import { wrapDue, wrapUp } from './wrap.js';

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
  const written = new Map<string, Promise<string | null>>(); // one episode per person, however many devices
  const wraps = new Map<string, ReturnType<typeof wrapUp>>();
  for (let from = 0; ; from += 1000) {
    const { data: subs, error } = await db.from('push_subscriptions').select('*').eq('enabled', true).order('endpoint').range(from, from + 999);
    if (error) return Response.json({ error: error.message }, { status: 500 });
    for (const sub of subs) {
      try {
        for (const item of due(sub)) {
          const { kind, column, value, message } = item;
          // Claim it first, so a slow run and the next minute's run can't both send.
          const claim = await db.from('push_subscriptions').update({ [column]: value }).eq('endpoint', sub.endpoint)
            .or(`${column}.is.null,${column}.neq."${value}"`).select('endpoint');
          if (claim.error) throw new Error(claim.error.message);
          if (!claim.data.length) continue;
          if (kind === 'drop') {
            const id = `${sub.user_id ?? sub.endpoint}|${item.date}`;
            if (!written.has(id)) written.set(id, dropLine(db, sub, item.date!, item.late!, env('GROQ_API_KEY')).catch((e) => { console.error('episode failed', e.message); return 'Open Logline to cut tonight’s episode.'; }));
            const body = await written.get(id);
            if (body === null) { await db.from('push_subscriptions').update({ [column]: sub[column] }).eq('endpoint', sub.endpoint); continue; }
            message.body = body!;
          }
          await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(message), { TTL: 1800 });
          sent++;
        }
        const date = wrapDue(sub);
        if (date) {
          if (!wraps.has(sub.user_id)) wraps.set(sub.user_id, wrapUp(db, sub, date, env('GROQ_API_KEY')).catch((e) => { console.error('wrap-up failed', e.message); return null; }));
          const message = await wraps.get(sub.user_id);
          if (message) {
            await webpush.sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, JSON.stringify(message), { TTL: 1800 });
            sent++;
          }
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
