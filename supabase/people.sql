-- Finding people by email. Safe to run more than once.
-- Nobody can be found until they switch it on.
create table if not exists public.profiles (
  user_id uuid primary key default auth.uid() references auth.users(id) on delete cascade,
  display_name text not null default '' check (char_length(display_name) <= 30),
  findable boolean not null default false
);
alter table public.profiles enable row level security;
drop policy if exists "own profile" on public.profiles;
create policy "own profile" on public.profiles for all to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
grant select, insert, update on public.profiles to authenticated;

-- Exact email only, so people can't be browsed or guessed from part of an address.
create or replace function public.find_person(p_email text)
returns table (user_id uuid, display_name text)
language sql stable security definer set search_path = '' as $$
  select p.user_id, p.display_name from public.profiles p join auth.users u on u.id = p.user_id
  where p.findable and lower(u.email) = lower(btrim(p_email))
$$;

-- Stories only. Raw check-ins, including the MVP log, are never returned.
create or replace function public.view_person(p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'name', p.display_name,
    'episodes', coalesce((select jsonb_agg(x) from (
      select id, date, title, genre_tag, tone, body, rating from public.episodes
      where user_id = p.user_id and not coalesce(deleted, false) order by date desc limit 60) x), '[]'::jsonb),
    'series', coalesce((select jsonb_agg(x) from (
      select month, title, summary from public.series where user_id = p.user_id order by month desc limit 24) x), '[]'::jsonb),
    'shows', coalesce((select jsonb_agg(x) from (
      select year, title, recap from public.shows where user_id = p.user_id order by year desc limit 5) x), '[]'::jsonb))
  from public.profiles p where p.user_id = p_user and p.findable
$$;

revoke all on function public.find_person(text), public.view_person(uuid) from public, anon;
grant execute on function public.find_person(text), public.view_person(uuid) to authenticated;
