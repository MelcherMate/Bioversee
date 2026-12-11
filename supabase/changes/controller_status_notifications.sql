-- Additive: controller online/offline inbox events (debounced per device + status).

create or replace function public.notify_controller_status(
  p_device_id uuid,
  p_status text,
  p_title text,
  p_body text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_notification_id uuid;
  v_device_name text;
  v_kind text;
  v_default_title text;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;
  if p_device_id is null then
    raise exception 'Device required';
  end if;
  if p_status not in ('offline', 'online') then
    raise exception 'Invalid status';
  end if;
  if not public.user_can_access_device(p_device_id) then
    raise exception 'Not allowed';
  end if;

  v_kind := 'controller_' || p_status;
  v_default_title := case
    when p_status = 'online' then 'Controller is back online'
    else 'Controller went offline'
  end;

  select n.id
  into v_notification_id
  from public.notifications n
  where n.user_id = v_uid
    and n.kind = v_kind
    and nullif(n.data->>'device_id', '')::uuid = p_device_id
    and n.created_at > now() - interval '10 minutes'
  order by n.created_at desc
  limit 1;

  if v_notification_id is not null then
    return v_notification_id;
  end if;

  select d.name into v_device_name
  from public.devices d
  where d.id = p_device_id;

  insert into public.notifications (user_id, kind, title, body, data)
  values (
    v_uid,
    v_kind,
    coalesce(nullif(trim(p_title), ''), v_default_title),
    nullif(trim(coalesce(p_body, '')), ''),
    jsonb_build_object(
      'device_id', p_device_id,
      'device_name', coalesce(v_device_name, 'Controller'),
      'status', p_status
    )
  )
  returning id into v_notification_id;

  return v_notification_id;
end;
$$;

-- Keep the older offline-only helper as a thin wrapper for compatibility.
create or replace function public.notify_controller_offline(
  p_device_id uuid,
  p_title text,
  p_body text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
begin
  return public.notify_controller_status(p_device_id, 'offline', p_title, p_body);
end;
$$;

revoke all on function public.notify_controller_status(uuid, text, text, text) from public;
grant execute on function public.notify_controller_status(uuid, text, text, text) to authenticated;

revoke all on function public.notify_controller_offline(uuid, text, text) from public;
grant execute on function public.notify_controller_offline(uuid, text, text) to authenticated;
