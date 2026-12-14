create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null check (char_length(username) between 3 and 30),
  points integer not null default 0 check (points >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.game_moves (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  word text not null check (word ~ '^[a-z]{2,15}$'),
  points integer not null check (points > 0),
  created_at timestamptz not null default now()
);

create index if not exists game_moves_user_id_created_at_idx
  on public.game_moves (user_id, created_at desc);

alter table public.profiles enable row level security;
alter table public.game_moves enable row level security;

drop policy if exists "Users can read their profile" on public.profiles;
create policy "Users can read their profile"
  on public.profiles for select
  using ((select auth.uid()) = id);

drop policy if exists "Users can read their moves" on public.game_moves;
create policy "Users can read their moves"
  on public.game_moves for select
  using ((select auth.uid()) = user_id);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, username)
  values (
    new.id,
    coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'username'), ''),
      split_part(new.email, '@', 1),
      'Player'
    )
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

create or replace function public.submit_word(p_user_id uuid, p_word text)
returns table (word text, points integer, total_points integer)
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_word text;
  letter text;
  letter_index integer;
  added_points integer := 0;
  new_total integer;
begin
  if p_user_id is null or p_user_id <> auth.uid() then
    raise exception 'Unauthorized';
  end if;

  normalized_word := lower(trim(coalesce(p_word, '')));
  if normalized_word !~ '^[a-z]{2,15}$' then
    raise exception 'Word must contain 2-15 letters';
  end if;

  for letter_index in 1..length(normalized_word) loop
    letter := substr(normalized_word, letter_index, 1);
    added_points := added_points + case letter
      when 'a' then 1 when 'e' then 1 when 'i' then 1
      when 'l' then 1 when 'n' then 1 when 'o' then 1
      when 'r' then 1 when 's' then 1 when 't' then 1
      when 'u' then 1
      when 'd' then 2 when 'g' then 2
      when 'b' then 3 when 'c' then 3 when 'm' then 3 when 'p' then 3
      when 'f' then 4 when 'h' then 4 when 'v' then 4 when 'w' then 4
      when 'y' then 4
      when 'k' then 5
      when 'j' then 8 when 'x' then 8
      when 'q' then 10 when 'z' then 10
      else 0
    end;
  end loop;

  insert into public.game_moves (user_id, word, points)
  values (p_user_id, normalized_word, added_points);

  update public.profiles
  set points = points + added_points, updated_at = now()
  where id = p_user_id
  returning points into new_total;

  if new_total is null then
    raise exception 'Profile not found';
  end;

  return query
    select normalized_word, added_points, new_total;
end;
$$;

revoke all on function public.submit_word(uuid, text) from public;
revoke all on function public.submit_word(uuid, text) from authenticated;
grant execute on function public.submit_word(uuid, text) to authenticated;

do $$
begin
  if to_regclass('public."ProfileScores"') is not null then
    insert into public.profiles (id, username, points, created_at)
    select
      id,
      coalesce(nullif(trim(username), ''), 'Player'),
      coalesce(points, 0),
      now()
    from public."ProfileScores"
    on conflict (id) do update
      set username = excluded.username,
          points = greatest(public.profiles.points, excluded.points);
  end;
end;
$$;
