-- PLC setup: saved wiring setups per plant, the wiring plan on each
-- controller's device, and one-time install tokens that let the Pi installer
-- sign in, list the user's plants / devices and pair.
-- Additive / idempotent. Run in the Supabase SQL editor after schema.sql,
-- device_credentials_pi.sql, plants.sql and plant_sharing.sql.

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------------
-- Saved wiring setups (many per plant; a PLC runs the one applied to it)
-- ---------------------------------------------------------------------------
create table if not exists public.wiring_setups (
  id uuid primary key default gen_random_uuid(),
  plant_id uuid not null references public.plants (id) on delete cascade,
  name text not null,
  platform text not null,
  setup jsonb not null default '{}'::jsonb,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists wiring_setups_plant_idx on public.wiring_setups (plant_id);

drop trigger if exists wiring_setups_set_updated_at on public.wiring_setups;
create trigger wiring_setups_set_updated_at
  before update on public.wiring_setups
  for each row execute function public.set_updated_at();

alter table public.wiring_setups enable row level security;

drop policy if exists wiring_setups_select on public.wiring_setups;
create policy wiring_setups_select on public.wiring_setups
  for select to authenticated
  using (public.user_is_plant_member(plant_id));

drop policy if exists wiring_setups_insert on public.wiring_setups;
create policy wiring_setups_insert on public.wiring_setups
  for insert to authenticated
  with check (public.user_can_admin_plant(plant_id));

drop policy if exists wiring_setups_update on public.wiring_setups;
create policy wiring_setups_update on public.wiring_setups
  for update to authenticated
  using (public.user_can_admin_plant(plant_id))
  with check (public.user_can_admin_plant(plant_id));

drop policy if exists wiring_setups_delete on public.wiring_setups;
create policy wiring_setups_delete on public.wiring_setups
  for delete to authenticated
  using (public.user_can_admin_plant(plant_id));

grant select, insert, update, delete on public.wiring_setups to authenticated;

-- ---------------------------------------------------------------------------
-- One-time install tokens (bvinst_…), redeemed by the pi-install function
-- ---------------------------------------------------------------------------
create table if not exists public.pi_install_tokens (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  user_id uuid not null references auth.users (id) on delete cascade,
  plant_id uuid references public.plants (id) on delete cascade,
  -- Controller settings chosen in the website wizard (PLC id, platform, modules…).
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_seen_at timestamptz,
  used_at timestamptz,
  device_id uuid references public.devices (id) on delete set null
);

create index if not exists pi_install_tokens_user_idx on public.pi_install_tokens (user_id);

-- No direct table access; everything goes through the functions below.
alter table public.pi_install_tokens enable row level security;

create or replace function public.create_pi_install_token(
  p_plant_id uuid,
  p_payload jsonb default '{}'::jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_secret text;
  v_id uuid;
  v_expires timestamptz := now() + interval '2 hours';
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if p_plant_id is null or not public.user_can_admin_plant(p_plant_id) then
    raise exception 'Not allowed to add a controller to this plant';
  end if;
  v_secret := 'bvinst_' || encode(gen_random_bytes(18), 'hex');
  insert into public.pi_install_tokens (token_hash, user_id, plant_id, payload, expires_at)
  values (
    public.hash_device_api_key(v_secret),
    auth.uid(),
    p_plant_id,
    coalesce(p_payload, '{}'::jsonb),
    v_expires
  )
  returning id into v_id;
  return jsonb_build_object(
    'token', v_secret,
    'token_id', v_id,
    'expires_at', v_expires
  );
end;
$$;

-- Progress of a token, for the website wizard ("waiting" → "signed in" → "paired").
create or replace function public.get_pi_install_token_status(p_token_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'token_id', t.id,
    'expires_at', t.expires_at,
    'last_seen_at', t.last_seen_at,
    'used_at', t.used_at,
    'device_id', t.device_id,
    'device_name', d.name,
    'device_plant_id', d.plant_id
  )
  from public.pi_install_tokens t
  left join public.devices d on d.id = t.device_id
  where t.id = p_token_id and t.user_id = auth.uid();
$$;

grant execute on function public.create_pi_install_token(uuid, jsonb) to authenticated;
grant execute on function public.get_pi_install_token_status(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Wiring plan sent to a controller (config.plc_plan on the device it is paired
-- with). Replaced as a whole so removed pins never linger from a merge.
-- ---------------------------------------------------------------------------
create or replace function public.set_device_plc_plan(
  p_device_id uuid,
  p_plan jsonb,
  p_controller jsonb default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_config jsonb;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if not public.user_can_admin_device(p_device_id) then
    raise exception 'Not allowed to change this controller';
  end if;
  if p_plan is not null and jsonb_typeof(p_plan) <> 'object' then
    raise exception 'Wiring plan must be a JSON object';
  end if;
  if p_controller is not null and jsonb_typeof(p_controller) <> 'object' then
    raise exception 'Controller settings must be a JSON object';
  end if;
  update public.devices
  set config = (
      case
        when p_plan is null then coalesce(config, '{}'::jsonb) - 'plc_plan'
        else jsonb_set(coalesce(config, '{}'::jsonb), '{plc_plan}', p_plan, true)
      end
    ) || (
      case
        when p_controller is null then '{}'::jsonb
        else jsonb_build_object(
          'controller',
          public.jsonb_deep_merge(coalesce(config -> 'controller', '{}'::jsonb), p_controller)
        )
      end
    )
  where id = p_device_id
  returning config into v_config;
  if v_config is null then
    raise exception 'Device not found';
  end if;
  return v_config;
end;
$$;

grant execute on function public.set_device_plc_plan(uuid, jsonb, jsonb) to authenticated;
