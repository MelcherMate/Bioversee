-- When a unit's tag changes on the website, every controller that has the
-- unit in its wiring plan gets the new tag by itself, and the people with
-- access to that controller get a notification. No resend from the wizard.
--
-- Only the plan's display tag changes. The `symbol` of each row (the name the
-- controller keys its running channels by) stays: renaming it would make the
-- Pi treat every output of the unit as moved and switch it off for a moment.
--
-- Run in the Supabase SQL Editor after alarms.sql (it uses its tag and name
-- helpers). Idempotent.

-- Text of the notification (en / de / hu, the website's languages).
create or replace function public.tag_change_message(
  p_lang text,
  p_old text,
  p_new text,
  p_plc text
)
returns jsonb
language sql
immutable
as $$
  select case p_lang
    when 'de' then jsonb_build_object(
      'title', p_old || ' heißt jetzt ' || p_new,
      'body', p_plc || ' hat das neue Tag erhalten.')
    when 'hu' then jsonb_build_object(
      'title', p_old || ' új Tagje: ' || p_new,
      'body', p_plc || ' megkapta az új Tag-et.')
    else jsonb_build_object(
      'title', p_old || ' is now ' || p_new,
      'body', p_plc || ' received the new tag.')
  end;
$$;

-- Writes `p_tag` into the plan rows (and not-wired signals) of one unit.
-- Returns the plan, or null when nothing in it changes.
create or replace function public.plan_with_unit_tag(
  p_plan jsonb,
  p_device_id uuid,
  p_tag text
)
returns jsonb
language plpgsql
immutable
as $$
declare
  v_rows jsonb;
  v_skipped jsonb;
  v_next jsonb := p_plan;
begin
  if jsonb_typeof(p_plan -> 'rows') = 'array' then
    select coalesce(jsonb_agg(
             case when e ->> 'device_id' = p_device_id::text
                  then e || jsonb_build_object('tag', p_tag)
                  else e end
             order by ord), '[]'::jsonb)
    into v_rows
    from jsonb_array_elements(p_plan -> 'rows') with ordinality as t (e, ord);
    v_next := v_next || jsonb_build_object('rows', v_rows);
  end if;
  if jsonb_typeof(p_plan -> 'skipped') = 'array' then
    select coalesce(jsonb_agg(
             case when e ->> 'device_id' = p_device_id::text
                  then e || jsonb_build_object('tag', p_tag)
                  else e end
             order by ord), '[]'::jsonb)
    into v_skipped
    from jsonb_array_elements(p_plan -> 'skipped') with ordinality as t (e, ord);
    v_next := v_next || jsonb_build_object('skipped', v_skipped);
  end if;
  if v_next is not distinct from p_plan then
    return null;
  end if;
  return v_next;
end;
$$;

create or replace function public.devices_sync_plan_tags()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_old text := public.alarm_unit_tag(old.config, old.name);
  v_new text := public.alarm_unit_tag(new.config, new.name);
  v_ctl record;
  v_plan jsonb;
  v_member record;
  v_msg jsonb;
  v_plc text;
begin
  if v_old = v_new or new.plant_id is null then
    return new;
  end if;

  -- Controllers of the plant with this unit in their plan. FOR UPDATE: a plan
  -- saved at the same moment (wizard, Pi) finishes first, so it is not lost.
  for v_ctl in
    select c.id, c.name, c.plant_id, c.config
    from public.devices c
    where c.plant_id = new.plant_id
      and jsonb_typeof(c.config -> 'plc_plan') = 'object'
      and (
        jsonb_path_exists(
          c.config, '$.plc_plan.rows[*] ? (@.device_id == $id)',
          jsonb_build_object('id', new.id::text))
        or jsonb_path_exists(
          c.config, '$.plc_plan.skipped[*] ? (@.device_id == $id)',
          jsonb_build_object('id', new.id::text))
      )
    order by c.id
    for update of c
  loop
    v_plan := public.plan_with_unit_tag(v_ctl.config -> 'plc_plan', new.id, v_new);
    continue when v_plan is null;
    v_plan := v_plan || jsonb_build_object('updated_at', to_jsonb(now()));
    perform public._store_device_plc_plan(v_ctl.id, v_plan, null, null, 'web');

    v_plc := public.alarm_plc_tag(v_ctl.config, v_ctl.name);
    for v_member in
      select m.user_id,
             coalesce(nullif(s.preferences ->> 'language', ''), 'en') as lang
      from public.device_members m
      left join public.user_settings s on s.user_id = m.user_id
      where m.device_id = v_ctl.id
        and m.user_id is distinct from auth.uid()
    loop
      v_msg := public.tag_change_message(v_member.lang, v_old, v_new, v_plc);
      insert into public.notifications (user_id, kind, title, body, data)
      values (
        v_member.user_id,
        'plc_tag_updated',
        v_msg ->> 'title',
        v_msg ->> 'body',
        jsonb_build_object(
          'device_id', v_ctl.id,
          'device_name', v_ctl.name,
          'plant_id', v_ctl.plant_id,
          'unit_id', new.id,
          'old_tag', v_old,
          'new_tag', v_new,
          'plc_id', v_plc
        )
      );
    end loop;
  end loop;
  return new;
end;
$$;

-- Only when the tag or the name changes (the Pi updates a unit's config every
-- few seconds; the WHEN clause keeps those updates free of any extra work).
drop trigger if exists devices_sync_plan_tags on public.devices;
create trigger devices_sync_plan_tags
  after update of config, name on public.devices
  for each row
  when (
    old.name is distinct from new.name
    or (old.config -> 'tag') is distinct from (new.config -> 'tag')
  )
  execute function public.devices_sync_plan_tags();

revoke all on function public.tag_change_message(text, text, text, text) from public, anon, authenticated;
revoke all on function public.plan_with_unit_tag(jsonb, uuid, text) from public, anon, authenticated;
revoke all on function public.devices_sync_plan_tags() from public, anon, authenticated;
