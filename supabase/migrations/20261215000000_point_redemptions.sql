create table if not exists public.reward_redemptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  reward_id text not null,
  reward_name text not null,
  cost_points integer not null check (cost_points > 0),
  created_at timestamptz not null default now()
);

do $$
begin
  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'profiles'
      and column_name = 'equipped_emblem'
  ) then
    alter table public.profiles add column equipped_emblem text;
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'game_moves'
      and column_name = 'language'
  ) then
    alter table public.game_moves add column language text;
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'game_moves'
      and column_name = 'mode'
  ) then
    alter table public.game_moves add column mode text;
  end if;

  if not exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'game_moves'
      and column_name = 'room_code'
  ) then
    alter table public.game_moves add column room_code text;
  end if;
end;
$$;

create index if not exists reward_redemptions_user_id_created_at_idx
  on public.reward_redemptions (user_id, created_at desc);

alter table public.reward_redemptions enable row level security;

create unique index if not exists reward_redemptions_user_reward_unique_idx
  on public.reward_redemptions (user_id, reward_id);

drop policy if exists "Users can read their redemptions" on public.reward_redemptions;
create policy "Users can read their redemptions"
  on public.reward_redemptions for select
  using ((select auth.uid()) = user_id);

drop function if exists public.redeem_points(uuid, text);

create function public.redeem_points(p_user_id uuid, p_reward_id text)
returns table (
  redemption_id uuid,
  reward_id text,
  reward_name text,
  cost_points integer,
  remaining_points integer
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reward_id text;
  selected_name text;
  selected_cost integer;
  new_redemption_id uuid;
  new_total integer;
  already_owned integer;
begin
  if p_user_id is null or p_user_id <> auth.uid() then
    raise exception 'Unauthorized';
  end if;

  v_reward_id := lower(trim(coalesce(p_reward_id, '')));

  selected_name := case v_reward_id
    when 'emblem-id-sastrawan' then 'Emblem Sastrawan Nusantara'
    when 'emblem-en-explorer' then 'Emblem English Explorer'
    when 'emblem-su-pangreka' then 'Emblem Pangreka Basa Sunda'
    when 'emblem-trilingual-maestro' then 'Emblem Juara Tiga Bahasa'
    when 'poster-id-majas' then 'Poster Ejaan & Majas Indonesia'
    when 'poster-en-idioms' then 'Poster English Idioms & Roots'
    when 'poster-su-paribasa' then 'Poster Paribasa & Undak-Usuk Sunda'
    when 'poster-peta-kata' then 'Poster Peta Kata Tiga Bahasa'
    when 'star-id' then 'Bintang Kosa Kata Indonesia'
    when 'star-en' then 'Bintang English Vocabulary'
    when 'star-su' then 'Bintang Basa Sunda'
    when 'star-maestro' then 'Bintang Gemilang Belajar'
    when 'fun-quiz-3b' then 'Kuis Tebak Arti 3 Bahasa'
    when 'fun-sisindiran' then 'Kartu Pantun & Sisindiran'
    when 'fun-sound-fanfare' then 'Efek Nada Kemenangan & Klik Papan'
    else null
  end;
  selected_cost := case v_reward_id
    when 'emblem-id-sastrawan' then 25
    when 'emblem-en-explorer' then 25
    when 'emblem-su-pangreka' then 30
    when 'emblem-trilingual-maestro' then 75
    when 'poster-id-majas' then 35
    when 'poster-en-idioms' then 35
    when 'poster-su-paribasa' then 40
    when 'poster-peta-kata' then 60
    when 'star-id' then 15
    when 'star-en' then 15
    when 'star-su' then 15
    when 'star-maestro' then 50
    when 'fun-quiz-3b' then 20
    when 'fun-sisindiran' then 25
    when 'fun-sound-fanfare' then 30
    else null
  end;

  if selected_name is null then
    raise exception 'Reward not found';
  end if;

  perform 1 from public.profiles pr where pr.id = p_user_id for update;

  select count(*) into already_owned
  from public.reward_redemptions rr
  where rr.user_id = p_user_id and rr.reward_id = v_reward_id;
  if already_owned > 0 then
    raise exception 'Reward already owned';
  end if;

  select
    coalesce((select pr.points from public.profiles pr where pr.id = p_user_id), 0)
    - coalesce((select sum(rr.cost_points) from public.reward_redemptions rr where rr.user_id = p_user_id), 0)
  into new_total;
  if new_total < selected_cost then
    raise exception 'Insufficient points';
  end if;

  insert into public.reward_redemptions (user_id, reward_id, reward_name, cost_points)
  values (p_user_id, v_reward_id, selected_name, selected_cost)
  returning id into new_redemption_id;

  new_total := new_total - selected_cost;
  if v_reward_id like 'emblem-%' then
    update public.profiles pr
    set equipped_emblem = coalesce(pr.equipped_emblem, v_reward_id)
    where pr.id = p_user_id;
  end if;

  return query
    select new_redemption_id, v_reward_id, selected_name, selected_cost, new_total;
end;
$$;

revoke all on function public.redeem_points(uuid, text) from public;
revoke all on function public.redeem_points(uuid, text) from authenticated;
grant execute on function public.redeem_points(uuid, text) to authenticated;

drop function if exists public.equip_emblem(uuid, text);

create function public.equip_emblem(p_user_id uuid, p_emblem_id text)
returns table (equipped_emblem text)
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_emblem text;
begin
  if p_user_id is null or p_user_id <> auth.uid() then
    raise exception 'Unauthorized';
  end if;

  selected_emblem := nullif(trim(coalesce(p_emblem_id, '')), '');
  if selected_emblem is not null and (
    selected_emblem !~ '^emblem-[a-z0-9-]+$'
    or not exists (
      select 1
      from public.reward_redemptions rr
      where rr.user_id = p_user_id and rr.reward_id = selected_emblem
    )
  ) then
    raise exception 'Emblem not owned';
  end if;

  update public.profiles pr
  set equipped_emblem = selected_emblem, updated_at = now()
  where pr.id = p_user_id;

  if not found then
    raise exception 'Profile not found';
  end if;

  return query select selected_emblem;
end;
$$;

revoke all on function public.equip_emblem(uuid, text) from public;
revoke all on function public.equip_emblem(uuid, text) from authenticated;
grant execute on function public.equip_emblem(uuid, text) to authenticated;

drop function if exists public.submit_word(uuid, text);
drop function if exists public.submit_word(uuid, text, text);

create function public.submit_word(
  p_user_id uuid,
  p_word text,
  p_language text default 'en'
)
returns table (move_id uuid, word text, points integer, total_points integer)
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
  new_move_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Unauthorized';
  end if;
  if p_user_id is null then
    raise exception 'User id is required';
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

  insert into public.game_moves (user_id, word, points, language, mode)
  values (
    p_user_id,
    normalized_word,
    added_points,
    lower(trim(coalesce(p_language, 'en'))),
    'solo'
  )
  returning id into new_move_id;

  update public.profiles pr
  set points = pr.points + added_points, updated_at = now()
  where pr.id = p_user_id
  returning pr.points into new_total;

  if new_total is null then
    raise exception 'Profile not found';
  end if;

  return query select new_move_id, normalized_word, added_points, new_total;
end;
$$;

revoke all on function public.submit_word(uuid, text, text) from public;
revoke all on function public.submit_word(uuid, text, text) from authenticated;
grant execute on function public.submit_word(uuid, text, text) to service_role;

drop function if exists public.credit_points(uuid, uuid, text, integer, text, text, text);

create function public.credit_points(
  p_user_id uuid,
  p_move_id uuid,
  p_word text,
  p_points integer,
  p_language text default 'id',
  p_mode text default 'multiplayer',
  p_room_code text default null
)
returns table (
  move_id uuid,
  word text,
  points integer,
  total_points integer
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_word text;
  safe_move_id uuid;
  new_total integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Unauthorized';
  end if;
  if p_user_id is null then
    raise exception 'User id is required';
  end if;
  normalized_word := lower(trim(coalesce(p_word, '')));
  if normalized_word !~ '^[a-z]{2,15}$' or p_points is null or p_points <= 0 then
    raise exception 'Invalid move';
  end if;

  safe_move_id := coalesce(p_move_id, gen_random_uuid());

  insert into public.game_moves (
    id, user_id, word, points, language, mode, room_code
  )
  values (
    safe_move_id,
    p_user_id,
    normalized_word,
    p_points,
    lower(trim(coalesce(p_language, 'id'))),
    lower(trim(coalesce(p_mode, 'multiplayer'))),
    nullif(trim(coalesce(p_room_code, '')), '')
  )
  on conflict (id) do nothing;

  if found then
    update public.profiles pr
    set points = pr.points + p_points, updated_at = now()
    where pr.id = p_user_id
    returning pr.points into new_total;
  else
    select pr.points into new_total
    from public.profiles pr
    where pr.id = p_user_id;
  end if;

  if new_total is null then
    raise exception 'Profile not found';
  end if;

  return query
    select safe_move_id, normalized_word, p_points, new_total;
end;
$$;

revoke all on function public.credit_points(uuid, uuid, text, integer, text, text, text) from public;
revoke all on function public.credit_points(uuid, uuid, text, integer, text, text, text) from authenticated;
grant execute on function public.credit_points(uuid, uuid, text, integer, text, text, text) to service_role;
