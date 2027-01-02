-- Plant setup & engineering settings (scale tier, piping standard, default
-- volume unit, default fluid preset, and optional ISA-5.1 area prefix).
--
-- Run in the Supabase SQL Editor after schema.sql. Idempotent.

alter table public.plants
  add column if not exists settings jsonb not null default '{}'::jsonb;

-- Replace 1-arg create_my_plant with a default-backed 2-arg signature so both
-- legacy callers (p_name) and new callers (p_name, p_settings) succeed cleanly.
drop function if exists public.create_my_plant(text);

create or replace function public.create_my_plant(
  p_name text,
  p_settings jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := trim(p_name);
  v_settings jsonb := case
    when p_settings is not null and jsonb_typeof(p_settings) = 'object' then p_settings
    else '{}'::jsonb
  end;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;
  if v_name is null or v_name = '' then
    raise exception 'Plant name is required';
  end if;
  if char_length(v_name) > 80 then
    raise exception 'Plant name is too long';
  end if;

  insert into public.plants (owner_id, name, settings)
  values (v_uid, v_name, v_settings)
  returning id into v_id;

  insert into public.plant_members (plant_id, user_id, role)
  values (v_id, v_uid, 'owner');

  return v_id;
end;
$$;

grant execute on function public.create_my_plant(text, jsonb) to authenticated;

create or replace function public.update_my_plant_settings(
  p_plant_id uuid,
  p_settings jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_allowed boolean := false;
  v_settings jsonb := case
    when p_settings is not null and jsonb_typeof(p_settings) = 'object' then p_settings
    else '{}'::jsonb
  end;
  v_saved jsonb;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select exists (
    select 1
    from public.plants p
    left join public.plant_members m
      on m.plant_id = p.id and m.user_id = v_uid
    where p.id = p_plant_id
      and (p.owner_id = v_uid or m.role in ('owner', 'admin'))
  ) into v_allowed;

  if not v_allowed then
    raise exception 'Not authorized to update plant settings';
  end if;

  update public.plants
  set settings = v_settings
  where id = p_plant_id
  returning settings into v_saved;

  if v_saved is null then
    raise exception 'Plant not found';
  end if;

  return v_saved;
end;
$$;

grant execute on function public.update_my_plant_settings(uuid, jsonb) to authenticated;

-- Extend list_my_plants() to return settings alongside plant metadata & role.
drop function if exists public.list_my_plants();

create or replace function public.list_my_plants()
returns table (
  id uuid,
  owner_id uuid,
  name text,
  created_at timestamptz,
  updated_at timestamptz,
  role public.device_member_role,
  settings jsonb
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  return query
  select
    p.id,
    p.owner_id,
    p.name,
    p.created_at,
    p.updated_at,
    coalesce(m.role, case when p.owner_id = auth.uid() then 'owner'::public.device_member_role end),
    coalesce(p.settings, '{}'::jsonb)
  from public.plants p
  left join public.plant_members m
    on m.plant_id = p.id and m.user_id = auth.uid()
  where p.owner_id = auth.uid()
     or m.user_id = auth.uid()
  order by p.created_at asc;
end;
$$;

grant execute on function public.list_my_plants() to authenticated;
