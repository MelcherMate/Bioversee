-- Additive: Sub-60ms PLC <-> Website live link (Realtime Broadcast auth tickets,
-- recursive JSONB config merge, sensors Realtime publication, and credential lock throttle).
-- Safe to run in Supabase SQL Editor after schema.sql & device_credentials_pi.sql. Idempotent.

create extension if not exists pgcrypto with schema extensions;

-- 1. Recursive JSONB object merge so partial patches (e.g. controller.host or terminal_req)
--    never wipe sibling keys inside nested objects.
create or replace function public.jsonb_deep_merge(p_base jsonb, p_patch jsonb)
returns jsonb
language sql
immutable
set search_path = public
as $$
  select case
    when p_base is null then coalesce(p_patch, '{}'::jsonb)
    when p_patch is null then p_base
    when jsonb_typeof(p_base) = 'object' and jsonb_typeof(p_patch) = 'object' then (
      select coalesce(
        jsonb_object_agg(
          key,
          case
            when p_base ? key
              and p_patch ? key
              and jsonb_typeof(p_base -> key) = 'object'
              and jsonb_typeof(p_patch -> key) = 'object'
            then public.jsonb_deep_merge(p_base -> key, p_patch -> key)
            when p_patch ? key then p_patch -> key
            else p_base -> key
          end
        ),
        '{}'::jsonb
      )
      from (
        select key from jsonb_object_keys(p_base) as t1(key)
        union
        select key from jsonb_object_keys(p_patch) as t2(key)
      ) keys
    )
    else p_patch
  end;
$$;

grant execute on function public.jsonb_deep_merge(jsonb, jsonb) to authenticated, service_role;

-- Upgrade client-facing config update to deep-merge atomically.
create or replace function public.update_my_device_config(
  p_device_id uuid,
  p_config jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_merged jsonb;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if p_config is null or jsonb_typeof(p_config) <> 'object' then
    raise exception 'Config must be a JSON object';
  end if;

  if not public.user_can_admin_device(p_device_id) then
    raise exception 'Not allowed to update this device config';
  end if;

  update public.devices
  set config = public.jsonb_deep_merge(coalesce(config, '{}'::jsonb), p_config)
  where id = p_device_id
  returning config into v_merged;

  if v_merged is null then
    raise exception 'Device not found';
  end if;

  return v_merged;
end;
$$;

grant execute on function public.update_my_device_config(uuid, jsonb) to authenticated;

-- Service-role atomic config merge for pi-ingest (prevents read-modify-write races).
create or replace function public.merge_device_config(
  p_device_id uuid,
  p_patch jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_merged jsonb;
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'Patch must be a JSON object';
  end if;

  update public.devices
  set config = public.jsonb_deep_merge(coalesce(config, '{}'::jsonb), p_patch)
  where id = p_device_id
  returning config into v_merged;

  if v_merged is null then
    raise exception 'Device not found';
  end if;

  return v_merged;
end;
$$;

revoke all on function public.merge_device_config(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.merge_device_config(uuid, jsonb) to service_role;

-- 2. Per-device cryptographic secret for HMAC-authenticated Realtime Broadcast & live PTY frames.
create table if not exists public.device_live_secrets (
  device_id uuid primary key references public.devices (id) on delete cascade,
  secret_hex text not null,
  created_at timestamptz not null default now()
);

alter table public.device_live_secrets enable row level security;
-- No RLS policies: direct table access is denied to anon/authenticated clients.

create or replace function public.ensure_device_live_secret(p_device_id uuid)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_secret text;
begin
  select secret_hex into v_secret
  from public.device_live_secrets
  where device_id = p_device_id;

  if v_secret is not null then
    return v_secret;
  end if;

  v_secret := encode(extensions.gen_random_bytes(32), 'hex');

  insert into public.device_live_secrets (device_id, secret_hex)
  values (p_device_id, v_secret)
  on conflict (device_id) do update
    set secret_hex = public.device_live_secrets.secret_hex
  returning secret_hex into v_secret;

  return v_secret;
end;
$$;

revoke all on function public.ensure_device_live_secret(uuid) from public, anon, authenticated;
grant execute on function public.ensure_device_live_secret(uuid) to service_role;

-- Mint a short-lived capability ticket + derived per-session signing key for an authorized member.
-- The raw device secret never leaves the server/PLC; the derived client_key is never broadcast.
create or replace function public.get_device_live_ticket(p_device_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_role public.device_member_role;
  v_secret text;
  v_sid text;
  v_exp bigint;
  v_payload text;
  v_sig text;
  v_ticket text;
  v_client_key text;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select m.role into v_role
  from public.device_members m
  where m.device_id = p_device_id
    and m.user_id = v_uid
  limit 1;

  if v_role is null then
    raise exception 'Not allowed to access this device';
  end if;

  v_secret := public.ensure_device_live_secret(p_device_id);
  v_sid := encode(extensions.gen_random_bytes(12), 'hex');
  v_exp := floor(extract(epoch from (now() + interval '2 hours')))::bigint;

  v_payload := p_device_id::text || ':' || v_uid::text || ':' || v_role::text || ':' || v_sid || ':' || v_exp::text;
  v_sig := encode(
    extensions.hmac(convert_to(v_payload, 'utf8'), decode(v_secret, 'hex'), 'sha256'),
    'hex'
  );
  v_ticket := v_payload || '.' || v_sig;

  v_client_key := encode(
    extensions.hmac(convert_to('client:' || v_ticket, 'utf8'), decode(v_secret, 'hex'), 'sha256'),
    'hex'
  );

  return jsonb_build_object(
    'device_id', p_device_id,
    'role', v_role,
    'sid', v_sid,
    'exp', v_exp,
    'ticket', v_ticket,
    'client_key', v_client_key
  );
end;
$$;

grant execute on function public.get_device_live_ticket(uuid) to authenticated;

-- 3. Throttle last_used_at writes on verify_device_credential to avoid row-lock contention.
create or replace function public.verify_device_credential(p_api_key text)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_hash text;
  v_device_id uuid;
  v_cred_id uuid;
  v_last_used timestamptz;
begin
  if p_api_key is null or length(trim(p_api_key)) < 16 then
    return null;
  end if;

  v_hash := public.hash_device_api_key(trim(p_api_key));

  select c.id, c.device_id, c.last_used_at
    into v_cred_id, v_device_id, v_last_used
  from public.device_credentials c
  where c.key_hash = v_hash
    and c.revoked_at is null
  limit 1;

  if v_device_id is null then
    return null;
  end if;

  if v_last_used is null or v_last_used < now() - interval '15 seconds' then
    update public.device_credentials
    set last_used_at = now()
    where id = v_cred_id;
  end if;

  return v_device_id;
end;
$$;

revoke all on function public.verify_device_credential(text) from public;
grant execute on function public.verify_device_credential(text) to service_role;

-- 4. Publish public.sensors to Supabase Realtime for durable history sync.
alter table public.sensors replica identity full;

do $$
begin
  alter publication supabase_realtime add table public.sensors;
exception
  when duplicate_object then null;
  when undefined_object then
    raise notice 'supabase_realtime publication missing — enable Realtime in Dashboard';
end $$;
