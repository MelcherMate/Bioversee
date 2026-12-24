-- ===========================================================================
-- Deleting a plant deletes everything in it, and the only plant can go too
-- ===========================================================================
-- Before: delete_my_plant moved the plant's units into another plant of the
-- owner and refused to delete the owner's only plant. Now the units are
-- deleted with the plant, and with them their readings, PLC keys, alarms and
-- wiring (every table that points at a unit or a plant deletes its rows).
-- Before it calls this, the website asks the plant's edge controllers to
-- remove Bioversee, or deletes on the website only, as the owner chooses.
--
-- Run once in the Supabase SQL editor. Safe to run again.

create or replace function public.delete_my_plant(p_plant_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if not public.user_owns_plant(p_plant_id) then
    raise exception 'Plant not found';
  end if;
  -- Units first: devices.plant_id is ON DELETE RESTRICT.
  delete from public.devices where plant_id = p_plant_id;
  delete from public.plants where id = p_plant_id;
end;
$$;

-- Signed-in users only (Supabase also grants new functions to anon).
revoke all on function public.delete_my_plant(uuid) from public, anon;
grant execute on function public.delete_my_plant(uuid) to authenticated;
