-- Calls send-logline-alerts every minute. Safe to run more than once.
-- Run by the GitHub Action, which passes -v project_url=https://<ref>.supabase.co
create extension if not exists pg_cron;
create extension if not exists pg_net;
create extension if not exists supabase_vault;

delete from vault.secrets where name = 'logline_project_url';
select vault.create_secret(:'project_url', 'logline_project_url');

-- A random password shared by the schedule and the function. It never leaves the database.
select vault.create_secret(gen_random_uuid()::text || gen_random_uuid()::text, 'logline_cron_secret')
where not exists (select 1 from vault.secrets where name = 'logline_cron_secret');

create or replace function public.check_logline_cron(p_secret text)
returns boolean language sql security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'logline_cron_secret' and decrypted_secret = p_secret)
$$;
revoke all on function public.check_logline_cron(text) from public, anon, authenticated;
grant execute on function public.check_logline_cron(text) to service_role;
grant select, update, delete on public.push_subscriptions to service_role;

-- Scheduling under the same name replaces the old job.
select cron.schedule('logline-alerts', '* * * * *', $job$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'logline_project_url') || '/functions/v1/send-logline-alerts',
    headers := jsonb_build_object('content-type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'logline_cron_secret')),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000 -- writing an episode takes longer than the 5s default
  )
$job$);
