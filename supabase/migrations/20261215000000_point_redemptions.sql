create table if not exists public.reward_redemptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  reward_id text not null,
  reward_name text not null,
  cost_points integer not null check (cost_points > 0),
  created_at timestamptz not null default now()
);

create index if not exists reward_redemptions_user_id_created_at_idx
  on public.reward_redemptions (user_id, created_at desc);

alter table public.reward_redemptions enable row level security;

drop policy if exists "Users can read their redemptions" on public.reward_redemptions;
create policy "Users can read their redemptions"
  on public.reward_redemptions for select
  using ((select auth.uid()) = user_id);

create or replace function public.redeem_points(p_user_id uuid, p_reward_id text)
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
  selected_name text;
  selected_cost integer;
  new_redemption_id uuid;
  new_total integer;
begin
  if p_user_id is null or p_user_id <> auth.uid() then
    raise exception 'Unauthorized';
  end if;

  selected_name := case lower(trim(coalesce(p_reward_id, '')))
    when 'badge' then 'Badge Pemula'
    when 'theme' then 'Tema Eksklusif'
    when 'voucher' then 'Voucher Hadiah'
    else null
  end;
  selected_cost := case lower(trim(coalesce(p_reward_id, '')))
    when 'badge' then 50
    when 'theme' then 100
    when 'voucher' then 250
    else null
  end;

  if selected_name is null then
    raise exception 'Reward not found';
  end if;

  update public.profiles
  set points = points - selected_cost, updated_at = now()
  where id = p_user_id and points >= selected_cost
  returning points into new_total;

  if new_total is null then
    raise exception 'Insufficient points';
  end if;

  insert into public.reward_redemptions (
    user_id, reward_id, reward_name, cost_points
  )
  values (
    p_user_id, lower(trim(p_reward_id)), selected_name, selected_cost
  )
  returning id into new_redemption_id;

  return query
    select
      new_redemption_id,
      lower(trim(p_reward_id)),
      selected_name,
      selected_cost,
      new_total;
end;
$$;

revoke all on function public.redeem_points(uuid, text) from public;
revoke all on function public.redeem_points(uuid, text) from authenticated;
grant execute on function public.redeem_points(uuid, text) to authenticated;
