-- Additive: per-device JSON config (geometry, etc.).
-- Safe after schema.sql / device_manage.sql. Idempotent.

alter table public.devices
  add column if not exists config jsonb not null default '{}'::jsonb;

comment on column public.devices.config is
  'Type-specific device configuration (e.g. bioreactor geometry).';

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
