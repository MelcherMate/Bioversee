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
--
-- Every save raises plc_plan.revision by one and records who made it
-- ("web" or "pi"). A save that names the revision it started from is refused
-- when the plan changed in the meantime (error PLAN_CONFLICT), so the website
-- and the Pi never overwrite each other's wiring unnoticed.
-- ---------------------------------------------------------------------------
create or replace function public._store_device_plc_plan(
  p_device_id uuid,
  p_plan jsonb,
  p_controller jsonb,
  p_expected_revision bigint,
  p_source text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_config jsonb;
  v_current bigint;
  v_plan jsonb;
begin
  if p_plan is not null and jsonb_typeof(p_plan) <> 'object' then
    raise exception 'Wiring plan must be a JSON object';
  end if;
  if p_controller is not null and jsonb_typeof(p_controller) <> 'object' then
    raise exception 'Controller settings must be a JSON object';
  end if;

  select coalesce(config, '{}'::jsonb) into v_config
  from public.devices where id = p_device_id for update;
  if not found then
    raise exception 'Device not found';
  end if;

  v_current := coalesce(
    case when jsonb_typeof(v_config -> 'plc_plan' -> 'revision') = 'number'
         then (v_config -> 'plc_plan' ->> 'revision')::bigint end,
    0
  );
  if p_expected_revision is not null and p_expected_revision <> v_current then
    raise exception 'PLAN_CONFLICT: the wiring changed (revision % instead of %)',
      v_current, p_expected_revision using errcode = 'P0001';
  end if;

  if p_plan is null then
    v_config := v_config - 'plc_plan';
  else
    v_plan := p_plan || jsonb_build_object(
      'revision', v_current + 1,
      'updated_by', case when p_source = 'pi' then 'pi' else 'web' end
    );
    v_config := jsonb_set(v_config, '{plc_plan}', v_plan, true);
  end if;
  if p_controller is not null then
    v_config := v_config || jsonb_build_object(
      'controller',
      public.jsonb_deep_merge(coalesce(v_config -> 'controller', '{}'::jsonb), p_controller)
    );
  end if;

  update public.devices set config = v_config where id = p_device_id;
  return v_config;
end;
$$;

revoke all on function public._store_device_plc_plan(uuid, jsonb, jsonb, bigint, text) from public;
grant execute on function public._store_device_plc_plan(uuid, jsonb, jsonb, bigint, text) to service_role;

-- Website: an owner / admin sends a plan to the controller.
create or replace function public.save_device_plc_plan(
  p_device_id uuid,
  p_plan jsonb,
  p_controller jsonb default null,
  p_expected_revision bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if not public.user_can_admin_device(p_device_id) then
    raise exception 'Not allowed to change this controller';
  end if;
  return public._store_device_plc_plan(
    p_device_id, p_plan, p_controller, p_expected_revision, 'web'
  );
end;
$$;

grant execute on function public.save_device_plc_plan(uuid, jsonb, jsonb, bigint) to authenticated;

-- Kept for website builds from before revisions (saves without a revision check).
create or replace function public.set_device_plc_plan(
  p_device_id uuid,
  p_plan jsonb,
  p_controller jsonb default null
)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select public.save_device_plc_plan(p_device_id, p_plan, p_controller, null);
$$;

grant execute on function public.set_device_plc_plan(uuid, jsonb, jsonb) to authenticated;

-- Pi (pi-ingest, service role): the controller saves wiring edited on the Pi.
create or replace function public.save_device_plc_plan_from_pi(
  p_device_id uuid,
  p_plan jsonb,
  p_expected_revision bigint
)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select public._store_device_plc_plan(p_device_id, p_plan, null, p_expected_revision, 'pi');
$$;

revoke all on function public.save_device_plc_plan_from_pi(uuid, jsonb, bigint) from public;
grant execute on function public.save_device_plc_plan_from_pi(uuid, jsonb, bigint) to service_role;

-- Run switch only: leaves the wiring (and its revision) untouched.
create or replace function public.set_device_plc_active(
  p_device_id uuid,
  p_active boolean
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
  select coalesce(config, '{}'::jsonb) into v_config
  from public.devices where id = p_device_id for update;
  if not found then
    raise exception 'Device not found';
  end if;
  -- coalesce: a missing plan must stop here (jsonb_set with NULL would wipe the config).
  if coalesce(jsonb_typeof(v_config -> 'plc_plan'), '') <> 'object' then
    raise exception 'No wiring plan on this controller';
  end if;
  v_config := jsonb_set(
    v_config,
    '{plc_plan}',
    (v_config -> 'plc_plan') || jsonb_build_object(
      'active', coalesce(p_active, false),
      'updated_at', to_jsonb(now())
    )
  );
  update public.devices set config = v_config where id = p_device_id;
  return v_config;
end;
$$;

grant execute on function public.set_device_plc_active(uuid, boolean) to authenticated;
