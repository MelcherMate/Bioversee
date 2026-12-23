-- ===========================================================================
-- PLC install commands name the unit the PLC connects to
-- ===========================================================================
-- The PLC wizard on the website picks the unit (payload.device_id). The token
-- stores it, the pi-install edge function pairs the controller with that unit
-- only, and the Pi no longer asks for a plant or device.
-- Tokens made before this change have no unit and are refused by pi-install
-- (they expire after 2 hours anyway).
--
-- Run once in the Supabase SQL editor, after plc_setup.sql. Safe to run again.
-- Then deploy the function: supabase functions deploy pi-install --no-verify-jwt

-- The unit the PLC connects to. `device_id` stays "the device it was paired with".
alter table public.pi_install_tokens
  add column if not exists target_device_id uuid references public.devices (id) on delete set null;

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
  v_target_text text := btrim(coalesce(p_payload ->> 'device_id', ''));
  v_target uuid;
  v_target_plant uuid;
  v_target_type text;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if p_plant_id is null or not public.user_can_admin_plant(p_plant_id) then
    raise exception 'Not allowed to add a controller to this plant';
  end if;
  -- The unit the PLC connects to; the Pi can't pick another one.
  if v_target_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    raise exception 'Choose the unit this PLC connects to';
  end if;
  v_target := v_target_text::uuid;
  select d.plant_id, d.type into v_target_plant, v_target_type
  from public.devices d
  where d.id = v_target;
  if not found or v_target_plant is distinct from p_plant_id then
    raise exception 'That unit is not in this plant';
  end if;
  if v_target_type = 'pipe_fitting' then
    raise exception 'A PLC connects to a process unit, not to a pipe fitting';
  end if;
  if not public.user_can_admin_device(v_target) then
    raise exception 'Not allowed to connect a controller to this unit';
  end if;
  v_secret := 'bvinst_' || encode(gen_random_bytes(18), 'hex');
  insert into public.pi_install_tokens (
    token_hash, user_id, plant_id, target_device_id, payload, expires_at
  )
  values (
    public.hash_device_api_key(v_secret),
    auth.uid(),
    p_plant_id,
    v_target,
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

-- Signed-in users only (Supabase also grants new functions to anon).
revoke all on function public.create_pi_install_token(uuid, jsonb) from public, anon;
grant execute on function public.create_pi_install_token(uuid, jsonb) to authenticated;

revoke all on function public.get_pi_install_token_status(uuid) from public, anon;
grant execute on function public.get_pi_install_token_status(uuid) to authenticated;
