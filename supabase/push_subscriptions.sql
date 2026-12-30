-- Web Push subscriptions. Safe to run more than once.
create table if not exists public.push_subscriptions (
  endpoint text primary key,
  p256dh text not null,
  auth text not null,
  enabled boolean not null default true
);
alter table public.push_subscriptions add column if not exists user_id uuid references auth.users(id) on delete set null;
alter table public.push_subscriptions add column if not exists cadence text not null default '2h';
alter table public.push_subscriptions add column if not exists drop_time text not null default '19:00';
alter table public.push_subscriptions add column if not exists timezone text not null default 'UTC';
alter table public.push_subscriptions add column if not exists last_checkin_slot text;
alter table public.push_subscriptions add column if not exists last_drop_date text;
alter table public.push_subscriptions add column if not exists updated_at timestamptz not null default now();

alter table public.push_subscriptions add column if not exists display_name text not null default '';
alter table public.push_subscriptions add column if not exists tone text not null default 'deadpan';
alter table public.push_subscriptions add column if not exists quiet_start text not null default '';
alter table public.push_subscriptions add column if not exists quiet_end text not null default '';

-- Only real browser push services, so the sender can't be pointed anywhere else.
alter table public.push_subscriptions drop constraint if exists push_endpoint_host;
alter table public.push_subscriptions add constraint push_endpoint_host check (
  char_length(endpoint) < 1000 and
  endpoint ~ '^https://(web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)/'
);

-- No policies: nobody can read or edit the table directly from the app.
alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from anon, authenticated;

-- The app upserts through this. Knowing a device's endpoint is what allows changing its row.
-- The new settings have defaults, so an app that hasn't updated yet can still call it.
drop function if exists public.save_push_subscription(text,text,text,boolean,text,text,text);
create or replace function public.save_push_subscription(
  p_endpoint text, p_p256dh text, p_auth text, p_enabled boolean,
  p_cadence text, p_drop_time text, p_timezone text,
  p_display_name text default '', p_tone text default 'deadpan', p_quiet_start text default '', p_quiet_end text default ''
) returns void language plpgsql security definer set search_path = '' as $$
declare hhmm constant text := '^(([01]\d|2[0-3]):[0-5]\d)?$';
begin
  if p_cadence not in ('1h','2h','3x','off') or p_drop_time = '' or p_drop_time !~ hhmm
     or p_quiet_start !~ hhmm or p_quiet_end !~ hhmm or p_tone not in ('deadpan','trailer','musical','captain')
     or char_length(p_display_name) > 30
     or char_length(p_p256dh) > 200 or char_length(p_auth) > 100 or char_length(p_timezone) > 60 then
    raise exception 'invalid subscription settings';
  end if;
  insert into public.push_subscriptions (endpoint, p256dh, auth, enabled, user_id, cadence, drop_time, timezone, display_name, tone, quiet_start, quiet_end)
  values (p_endpoint, p_p256dh, p_auth, p_enabled, auth.uid(), p_cadence, p_drop_time, p_timezone, p_display_name, p_tone, p_quiet_start, p_quiet_end)
  on conflict (endpoint) do update set
    p256dh = excluded.p256dh, auth = excluded.auth, enabled = excluded.enabled, user_id = excluded.user_id,
    cadence = excluded.cadence, drop_time = excluded.drop_time, timezone = excluded.timezone,
    display_name = excluded.display_name, tone = excluded.tone, quiet_start = excluded.quiet_start, quiet_end = excluded.quiet_end,
    updated_at = now();
end $$;
revoke all on function public.save_push_subscription(text,text,text,boolean,text,text,text,text,text,text,text) from public;
grant execute on function public.save_push_subscription(text,text,text,boolean,text,text,text,text,text,text,text) to anon, authenticated;
