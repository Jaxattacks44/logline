-- Logline tables. Safe to run more than once.
create table if not exists public.logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  content text not null check (char_length(content) between 1 and 140),
  logged_at timestamptz not null default now()
);
create index if not exists logs_user_time on public.logs (user_id, logged_at);

create table if not exists public.episodes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  date date not null,
  title text not null, genre_tag text, tone text, body text not null,
  created_at timestamptz not null default now(),
  unique (user_id, date)
);
alter table public.episodes add column if not exists rating text;
alter table public.episodes add column if not exists mvp_log text;

create table if not exists public.series (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  month text not null check (month ~ '^\d{4}-\d{2}$'),
  title text not null, summary text not null,
  recurring_themes text[] not null default '{}',
  created_at timestamptz not null default now(),
  unique (user_id, month)
);

create table if not exists public.shows (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  year int not null, title text not null, recap text not null,
  created_at timestamptz not null default now(),
  unique (user_id, year)
);

alter table public.episodes add column if not exists teaser text;
alter table public.episodes add column if not exists favorite boolean default false;
-- A deleted episode stays as a blank row, so other devices hear about it and it isn't rewritten.
alter table public.episodes add column if not exists deleted boolean default false;
-- The background writer (send-logline-alerts) reads check-ins and saves stories.
grant select on public.logs to service_role;
grant select, insert, update on public.episodes, public.series, public.shows to service_role;

-- Each person sees and changes only their own rows.
do $$
declare t text;
begin
  foreach t in array array['logs','episodes','series','shows'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "own rows" on public.%I', t);
    execute format('create policy "own rows" on public.%I for all to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;
