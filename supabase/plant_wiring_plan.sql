-- Plant wiring plan: the channel assignment shown on the PLC setup page,
-- stored per plant so the controller can load it.
-- Additive / idempotent. Run in the Supabase SQL editor after plants.sql and
-- plant_sharing.sql.

alter table public.plants
  add column if not exists wiring_plan jsonb;

-- Read the plan (plant owners / admins only).
create or replace function public.get_plant_wiring_plan(p_plant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if not public.user_can_admin_plant(p_plant_id) then
    raise exception 'Not allowed to read this plant wiring plan';
  end if;
  return (select p.wiring_plan from public.plants p where p.id = p_plant_id);
end;
$$;

-- Store the plan (plant owners / admins only). Pass null to remove it.
create or replace function public.set_plant_wiring_plan(
  p_plant_id uuid,
  p_plan jsonb
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if not public.user_can_admin_plant(p_plant_id) then
    raise exception 'Not allowed to change this plant wiring plan';
  end if;
  if p_plan is not null and jsonb_typeof(p_plan) <> 'object' then
    raise exception 'Wiring plan must be a JSON object';
  end if;
  update public.plants
  set wiring_plan = p_plan
  where id = p_plant_id;
end;
$$;

grant execute on function public.get_plant_wiring_plan(uuid) to authenticated;
grant execute on function public.set_plant_wiring_plan(uuid, jsonb) to authenticated;
