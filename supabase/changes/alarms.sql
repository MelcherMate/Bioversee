-- Server-side process alarms (24/7): limits checked in pi-ingest, a
-- 1-minute cron for lost heartbeats and reminders, acknowledge (ACK), and an
-- outbox that the alarm-dispatch edge function delivers (push, webhooks,
-- email once a provider is set up).
--
-- Run in the Supabase SQL Editor after schema.sql. Idempotent.
-- Scheduling the cron job: see alarms_cron.sql.

-- ---------------------------------------------------------------------------
-- Policy (one row). Change the values here; no deploy needed.
-- ---------------------------------------------------------------------------

create table if not exists public.alarm_config (
  id boolean primary key default true,
  -- A reading must stay outside its limit this long before it alarms.
  on_delay interval not null default interval '10 seconds',
  -- A controller with no contact for this long is offline...
  offline_after interval not null default interval '3 minutes',
  -- ...and back online once it was heard from within this window.
  online_within interval not null default interval '1 minute',
  first_reminder_after interval not null default interval '15 minutes',
  reminder_every interval not null default interval '30 minutes',
  max_reminders integer not null default 3,
  -- A process alarm with no new reading for this long is closed (no data).
  stale_after interval not null default interval '30 minutes',
  -- Email deliveries are only queued once a provider is configured.
  email_enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint alarm_config_singleton check (id),
  constraint alarm_config_reminders_check check (max_reminders between 0 and 20)
);

insert into public.alarm_config (id) values (true) on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Alarms: one row per occurrence. `pending` waits out the on-delay and is
-- never shown or sent; `active` is raised; `cleared` is history.
-- ---------------------------------------------------------------------------

create table if not exists public.alarms (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.devices (id) on delete cascade,
  plant_id uuid references public.plants (id) on delete set null,
  kind text not null,
  -- Sensor stream ("ph", "ph_p3"); '' for the heartbeat alarm.
  signal text not null default '',
  severity text not null,
  state text not null default 'pending',
  value double precision,
  value_label text,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  raised_at timestamptz,
  cleared_at timestamptz,
  clear_reason text,
  acked_at timestamptz,
  acked_by uuid references auth.users (id) on delete set null,
  reminder_count integer not null default 0,
  next_reminder_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint alarms_kind_check check (kind ~ '^[a-z][a-z0-9_]{1,39}$'),
  constraint alarms_state_check check (state in ('pending', 'active', 'cleared')),
  constraint alarms_severity_check check (severity in ('danger', 'warning', 'caution')),
  constraint alarms_clear_reason_check
    check (clear_reason is null or clear_reason in ('normal', 'stale', 'unpaired'))
);

-- One open (pending or active) alarm per unit, kind and stream.
create unique index if not exists alarms_open_unique
  on public.alarms (device_id, kind, signal)
  where state <> 'cleared';
create index if not exists alarms_device_state_idx on public.alarms (device_id, state);
create index if not exists alarms_reminder_due_idx
  on public.alarms (next_reminder_at)
  where state = 'active' and acked_at is null;

drop trigger if exists alarms_set_updated_at on public.alarms;
create trigger alarms_set_updated_at
  before update on public.alarms
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Events: what happened to an alarm (also the ACK record: who and when).
-- ---------------------------------------------------------------------------

create table if not exists public.alarm_events (
  id uuid primary key default gen_random_uuid(),
  alarm_id uuid references public.alarms (id) on delete cascade,
  event text not null,
  severity text,
  value_label text,
  actor_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint alarm_events_event_check
    check (event in ('raised', 'escalated', 'reminder', 'acked', 'cleared', 'test'))
);

create index if not exists alarm_events_alarm_idx on public.alarm_events (alarm_id, created_at);

-- ---------------------------------------------------------------------------
-- Webhooks per plant (added by plant admins in Alarm settings).
-- ---------------------------------------------------------------------------

create table if not exists public.alarm_webhooks (
  id uuid primary key default gen_random_uuid(),
  plant_id uuid not null references public.plants (id) on delete cascade,
  label text not null default '',
  url text not null,
  -- Signs every request (X-Bioversee-Signature), so the receiver can check it.
  secret text not null default encode(extensions.gen_random_bytes(24), 'hex'),
  enabled boolean not null default true,
  created_by uuid references auth.users (id) on delete set null,
  last_status text,
  last_error text,
  last_delivery_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint alarm_webhooks_url_check check (url ~* '^https://[^/\s]+' and length(url) <= 500),
  constraint alarm_webhooks_label_check check (length(label) <= 60),
  constraint alarm_webhooks_status_check check (last_status is null or last_status in ('ok', 'failed'))
);

create index if not exists alarm_webhooks_plant_idx on public.alarm_webhooks (plant_id);

drop trigger if exists alarm_webhooks_set_updated_at on public.alarm_webhooks;
create trigger alarm_webhooks_set_updated_at
  before update on public.alarm_webhooks
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Outbox: one row per message to send. Payloads are complete, so sending
-- never needs a join and survives a deleted notification.
-- ---------------------------------------------------------------------------

create table if not exists public.alarm_deliveries (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.alarm_events (id) on delete cascade,
  channel text not null,
  user_id uuid references auth.users (id) on delete cascade,
  notification_id uuid references public.notifications (id) on delete set null,
  webhook_id uuid references public.alarm_webhooks (id) on delete cascade,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending',
  attempts integer not null default 0,
  next_attempt_at timestamptz not null default now(),
  claimed_at timestamptz,
  sent_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  constraint alarm_deliveries_channel_check check (channel in ('push', 'email', 'webhook')),
  constraint alarm_deliveries_status_check
    check (status in ('pending', 'sending', 'sent', 'failed', 'skipped'))
);

create index if not exists alarm_deliveries_due_idx
  on public.alarm_deliveries (next_attempt_at)
  where status = 'pending';
create index if not exists alarm_deliveries_event_idx on public.alarm_deliveries (event_id);

-- Inbox rows of one alarm (ACK and clear update them together).
create index if not exists notifications_alarm_idx
  on public.notifications ((data ->> 'alarm_id'))
  where kind = 'alarm';

-- ---------------------------------------------------------------------------
-- Row level security. Clients read alarms of their units; everything else
-- goes through the functions below (or the service role).
-- ---------------------------------------------------------------------------

alter table public.alarm_config enable row level security;
alter table public.alarms enable row level security;
alter table public.alarm_events enable row level security;
alter table public.alarm_webhooks enable row level security;
alter table public.alarm_deliveries enable row level security;

drop policy if exists "Alarms readable by unit members" on public.alarms;
create policy "Alarms readable by unit members"
  on public.alarms for select
  to authenticated
  using (public.user_can_access_device(device_id));

drop policy if exists "Alarm events readable by unit members" on public.alarm_events;
create policy "Alarm events readable by unit members"
  on public.alarm_events for select
  to authenticated
  using (
    exists (
      select 1 from public.alarms a
      where a.id = alarm_id and public.user_can_access_device(a.device_id)
    )
  );

revoke all on table public.alarm_config from anon, authenticated;
revoke all on table public.alarm_webhooks from anon, authenticated;
revoke all on table public.alarm_deliveries from anon, authenticated;
revoke insert, update, delete, truncate on table public.alarms from anon, authenticated;
revoke insert, update, delete, truncate on table public.alarm_events from anon, authenticated;
revoke all on table public.alarms from anon;
revoke all on table public.alarm_events from anon;
grant select on table public.alarms to authenticated;
grant select on table public.alarm_events to authenticated;

-- ---------------------------------------------------------------------------
-- Helpers: tags, names, texts (en / de / hu, the website's languages)
-- ---------------------------------------------------------------------------

-- Plant tag of a unit ("BR-101"), as the website shows it.
create or replace function public.alarm_unit_tag(p_config jsonb, p_name text)
returns text
language sql
immutable
as $$
  select coalesce(
    case jsonb_typeof(p_config -> 'tag')
      when 'string' then nullif(upper(trim(p_config ->> 'tag')), '')
      when 'object' then coalesce(
        nullif(upper(trim(p_config #>> '{tag,full}')), ''),
        nullif(upper(concat_ws(
          '-',
          nullif(trim(p_config #>> '{tag,type}'), ''),
          nullif(trim(p_config #>> '{tag,number}'), '')
        )), '')
      )
    end,
    p_name
  );
$$;

-- PLC ID of a controller ("PLC-101"), or the unit tag before one is assigned.
create or replace function public.alarm_plc_tag(p_config jsonb, p_name text)
returns text
language sql
immutable
as $$
  select coalesce(
    nullif(upper(trim(p_config #>> '{controller,unit_id}')), ''),
    public.alarm_unit_tag(p_config, p_name)
  );
$$;

create or replace function public.alarm_severity_rank(p_severity text)
returns integer
language sql
immutable
as $$
  select case p_severity when 'danger' then 3 when 'warning' then 2 when 'caution' then 1 else 0 end;
$$;

create or replace function public.alarm_user_name(p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(nullif(trim(p.display_name), ''), u.email::text)
  from auth.users u
  left join public.profiles p on p.id = u.id
  where u.id = p_user_id;
$$;

-- What the inbox shows: active, acknowledged or cleared.
create or replace function public.alarm_inbox_state(p_state text, p_acked_at timestamptz)
returns text
language sql
immutable
as $$
  select case
    when p_state = 'cleared' then 'cleared'
    when p_acked_at is not null then 'acknowledged'
    else 'active'
  end;
$$;

create or replace function public.alarm_kind_label(p_lang text, p_kind text)
returns text
language sql
immutable
as $$
  select case p_lang
    when 'de' then case p_kind
      when 'tmp_high' then 'Hoher TMP'
      when 'tmp_high_high' then 'Hoch-Hoch TMP'
      when 'level_band' then 'Füllstand außerhalb des Bereichs'
      when 'level_high_high' then 'Kritischer Füllstand (TT / HH)'
      when 'level_low' then 'Niedriger Füllstand'
      when 'level_high' then 'Hoher Füllstand'
      when 'temp_band' then 'Temperatur außerhalb des Bereichs'
      when 'temp_high_high' then 'Hoch-Hoch Temperatur'
      when 'ph_band' then 'pH außerhalb des Bereichs'
      when 'ph_high_high' then 'Kritischer pH-Wert (TT / HH)'
      when 'turbidity_high' then 'Hohe Trübung'
      when 'turbidity_high_high' then 'Hoch-Hoch Trübung'
      when 'plc_offline' then 'SPS offline'
      else p_kind end
    when 'hu' then case p_kind
      when 'tmp_high' then 'Magas TMP'
      when 'tmp_high_high' then 'Magas-Magas TMP'
      when 'level_band' then 'Szint tartományon kívül'
      when 'level_high_high' then 'Kritikus szint (AA / MM)'
      when 'level_low' then 'Alacsony szint'
      when 'level_high' then 'Magas szint'
      when 'temp_band' then 'Hőmérséklet tartományon kívül'
      when 'temp_high_high' then 'Magas-Magas hőmérséklet'
      when 'ph_band' then 'pH tartományon kívül'
      when 'ph_high_high' then 'Kritikus pH (AA / MM)'
      when 'turbidity_high' then 'Magas zavarosság'
      when 'turbidity_high_high' then 'Magas-Magas zavarosság'
      when 'plc_offline' then 'PLC offline'
      else p_kind end
    else case p_kind
      when 'tmp_high' then 'High TMP'
      when 'tmp_high_high' then 'High-High TMP'
      when 'level_band' then 'Level out of range'
      when 'level_high_high' then 'Critical level (LL / HH)'
      when 'level_low' then 'Low level'
      when 'level_high' then 'High level'
      when 'temp_band' then 'Temperature out of range'
      when 'temp_high_high' then 'High-High temperature'
      when 'ph_band' then 'pH out of range'
      when 'ph_high_high' then 'Critical pH (LL / HH)'
      when 'turbidity_high' then 'High turbidity'
      when 'turbidity_high_high' then 'High-High turbidity'
      when 'plc_offline' then 'PLC offline'
      else p_kind end
  end;
$$;

create or replace function public.alarm_severity_label(p_lang text, p_severity text)
returns text
language sql
immutable
as $$
  select case p_lang
    when 'de' then case p_severity when 'danger' then 'Gefahr' when 'warning' then 'Warnung' else 'Vorsicht' end
    when 'hu' then case p_severity when 'danger' then 'Veszély' when 'warning' then 'Figyelmeztetés' else 'Vigyázat' end
    else case p_severity when 'danger' then 'Danger' when 'warning' then 'Warning' else 'Caution' end
  end;
$$;

-- Title and body of an alarm notification (inbox, push, email).
create or replace function public.alarm_message(
  p_lang text,
  p_event text,
  p_kind text,
  p_tag text,
  p_value text,
  p_severity text,
  p_minutes integer,
  p_unit text
)
returns jsonb
language plpgsql
immutable
as $$
declare
  l text := case when p_lang in ('de', 'hu') then p_lang else 'en' end;
  v_label text := public.alarm_kind_label(l, p_kind);
  v_sev text := public.alarm_severity_label(l, p_severity);
  v_min text := greatest(coalesce(p_minutes, 0), 1)::text;
  v_value text := coalesce(nullif(p_value, ''), '–');
  v_reminder text := case l when 'de' then 'Erinnerung · ' when 'hu' then 'Emlékeztető · ' else 'Reminder · ' end;
  v_title text;
  v_body text;
begin
  if p_kind = 'plc_offline' then
    v_title := case p_event
      when 'cleared' then case l
        when 'de' then p_tag || ' ist wieder online'
        when 'hu' then p_tag || ' újra online'
        else p_tag || ' is back online' end
      when 'reminder' then v_reminder || p_tag || ' offline'
      else p_tag || ' offline'
    end;
    v_body := case p_event
      when 'cleared' then case l
        when 'de' then v_min || ' min offline'
        when 'hu' then v_min || ' percig volt offline'
        else 'Offline for ' || v_min || ' min' end
      else case l
        when 'de' then 'Seit ' || v_min || ' min keine Verbindung'
        when 'hu' then v_min || ' perce nincs kapcsolat'
        else 'No contact for ' || v_min || ' min' end
    end;
    if coalesce(p_unit, '') <> '' and p_unit <> p_tag then
      v_body := v_body || ' · ' || p_unit;
    end if;
  else
    v_title := case p_event
      when 'reminder' then v_reminder
      when 'cleared' then case l when 'de' then 'Behoben · ' when 'hu' then 'Megszűnt · ' else 'Cleared · ' end
      else ''
    end || p_tag || ': ' || v_label;
    v_body := case p_event
      when 'reminder' then v_value || ' · ' || case l
        when 'de' then 'seit ' || v_min || ' min nicht quittiert'
        when 'hu' then v_min || ' perce nincs nyugtázva'
        else 'not acknowledged for ' || v_min || ' min' end
      when 'escalated' then v_value || ' · ' || case l when 'de' then 'jetzt ' when 'hu' then 'most: ' else 'now ' end || v_sev
      when 'cleared' then case l when 'de' then 'Jetzt ' when 'hu' then 'Most ' else 'Now ' end || v_value
      else v_value || ' · ' || v_sev
    end;
  end if;
  return jsonb_build_object('title', v_title, 'body', v_body);
end;
$$;

-- Who gets an alarm: the unit's owner, admins and operators (not viewers).
create or replace function public.alarm_recipients(p_device_id uuid)
returns table (user_id uuid, lang text, email text)
language sql
stable
security definer
set search_path = public
as $$
  select
    m.user_id,
    coalesce(nullif(s.preferences ->> 'language', ''), 'en'),
    u.email::text
  from public.device_members m
  join auth.users u on u.id = m.user_id
  left join public.user_settings s on s.user_id = m.user_id
  where m.device_id = p_device_id
    and m.role in ('owner', 'admin', 'operator');
$$;

create or replace function public.alarm_json(p_alarm public.alarms)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'id', p_alarm.id,
    'device_id', p_alarm.device_id,
    'plant_id', p_alarm.plant_id,
    'kind', p_alarm.kind,
    'signal', nullif(p_alarm.signal, ''),
    'severity', p_alarm.severity,
    'state', public.alarm_inbox_state(p_alarm.state, p_alarm.acked_at),
    'value', p_alarm.value,
    'value_label', p_alarm.value_label,
    'raised_at', p_alarm.raised_at,
    'cleared_at', p_alarm.cleared_at,
    'clear_reason', p_alarm.clear_reason,
    'acked_at', p_alarm.acked_at,
    'acked_by_name', public.alarm_user_name(p_alarm.acked_by),
    'reminder_count', p_alarm.reminder_count
  );
$$;

-- Keeps every inbox row of an alarm in step with it (ACK, clear, severity).
create or replace function public.alarm_sync_inbox(p_alarm_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_alarm public.alarms%rowtype;
begin
  select * into v_alarm from public.alarms where id = p_alarm_id;
  if not found then
    return;
  end if;
  update public.notifications n
  set data = n.data || jsonb_build_object(
    'state', public.alarm_inbox_state(v_alarm.state, v_alarm.acked_at),
    'severity', v_alarm.severity,
    'acked_at', v_alarm.acked_at,
    'acked_by_name', public.alarm_user_name(v_alarm.acked_by),
    'cleared_at', v_alarm.cleared_at,
    'clear_reason', v_alarm.clear_reason
  )
  where n.kind = 'alarm'
    and n.data ->> 'alarm_id' = p_alarm_id::text;
end;
$$;

-- ---------------------------------------------------------------------------
-- Fan-out: an event becomes inbox rows plus outbox deliveries.
-- ---------------------------------------------------------------------------

create or replace function public.alarm_fanout(p_event_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_event public.alarm_events%rowtype;
  v_alarm public.alarms%rowtype;
  v_device public.devices%rowtype;
  v_email boolean;
  v_tag text;
  v_unit text;
  v_value text;
  v_severity text;
  v_minutes integer;
  v_state text;
  v_msg jsonb;
  v_text text;
  v_payload jsonb;
  v_notification uuid;
  v_count integer := 0;
  r record;
begin
  select * into v_event from public.alarm_events where id = p_event_id;
  if not found or v_event.alarm_id is null then
    return 0;
  end if;
  select * into v_alarm from public.alarms where id = v_event.alarm_id;
  if not found then
    return 0;
  end if;
  select * into v_device from public.devices where id = v_alarm.device_id;
  if not found then
    return 0;
  end if;
  v_email := coalesce((select c.email_enabled from public.alarm_config c where c.id), false);

  v_unit := public.alarm_unit_tag(v_device.config, v_device.name);
  v_tag := case
    when v_alarm.kind = 'plc_offline' then public.alarm_plc_tag(v_device.config, v_device.name)
    else v_unit
  end;
  v_value := coalesce(v_event.value_label, v_alarm.value_label);
  v_severity := coalesce(v_event.severity, v_alarm.severity);
  v_minutes := case
    when v_alarm.kind = 'plc_offline'
      then floor(extract(epoch from (coalesce(v_alarm.cleared_at, now()) - v_alarm.first_seen_at)) / 60)::integer
    else floor(extract(epoch from (now() - coalesce(v_alarm.raised_at, now()))) / 60)::integer
  end;
  v_state := public.alarm_inbox_state(v_alarm.state, v_alarm.acked_at);

  -- People get raised, worse, reminder and cleared; ACKs only update their rows.
  if v_event.event in ('raised', 'escalated', 'reminder', 'cleared') and v_alarm.raised_at is not null then
    for r in select * from public.alarm_recipients(v_alarm.device_id) loop
      v_msg := public.alarm_message(
        r.lang, v_event.event, v_alarm.kind, v_tag, v_value, v_severity, v_minutes, v_unit
      );
      insert into public.notifications (user_id, kind, title, body, data)
      values (
        r.user_id,
        'alarm',
        v_msg ->> 'title',
        v_msg ->> 'body',
        jsonb_build_object(
          'alarm_id', v_alarm.id,
          'alarm_event_id', v_event.id,
          'event', v_event.event,
          'alarm_kind', v_alarm.kind,
          'signal', nullif(v_alarm.signal, ''),
          'severity', v_alarm.severity,
          'tag', v_tag,
          'value_label', v_value,
          'device_id', v_device.id,
          'device_name', v_device.name,
          'plant_id', v_alarm.plant_id,
          'state', v_state,
          'acked_at', v_alarm.acked_at,
          'acked_by_name', public.alarm_user_name(v_alarm.acked_by),
          'cleared_at', v_alarm.cleared_at,
          'clear_reason', v_alarm.clear_reason
        )
      )
      returning id into v_notification;

      insert into public.alarm_deliveries (event_id, channel, user_id, notification_id, payload)
      values (
        v_event.id,
        'push',
        r.user_id,
        v_notification,
        jsonb_build_object(
          'title', v_msg ->> 'title',
          'body', v_msg ->> 'body',
          'alarm_id', v_alarm.id,
          'notification_id', v_notification,
          'severity', v_alarm.severity,
          'event', v_event.event
        )
      );
      v_count := v_count + 1;

      if v_email and coalesce(r.email, '') <> '' then
        insert into public.alarm_deliveries (event_id, channel, user_id, notification_id, payload)
        values (
          v_event.id,
          'email',
          r.user_id,
          v_notification,
          jsonb_build_object(
            'to', r.email,
            'subject', v_msg ->> 'title',
            'text', v_msg ->> 'body',
            'lang', r.lang,
            'alarm_id', v_alarm.id
          )
        );
        v_count := v_count + 1;
      end if;
    end loop;
  end if;

  -- Webhooks get every event of the plant, in English.
  if v_alarm.plant_id is not null
     and exists (
       select 1 from public.alarm_webhooks w
       where w.plant_id = v_alarm.plant_id and w.enabled
     ) then
    if v_event.event = 'acked' then
      v_text := v_tag || ': ' || public.alarm_kind_label('en', v_alarm.kind)
        || ' · acknowledged by ' || coalesce(public.alarm_user_name(v_event.actor_id), 'someone');
    else
      v_msg := public.alarm_message(
        'en', v_event.event, v_alarm.kind, v_tag, v_value, v_severity, v_minutes, v_unit
      );
      v_text := (v_msg ->> 'title') || ' · ' || (v_msg ->> 'body');
    end if;
    v_payload := jsonb_build_object(
      'type', 'alarm.' || v_event.event,
      'id', v_event.id,
      'created_at', v_event.created_at,
      'text', v_text,
      'alarm', public.alarm_json(v_alarm),
      'device', jsonb_build_object('id', v_device.id, 'name', v_device.name, 'tag', v_tag, 'unit_tag', v_unit),
      'plant', (
        select jsonb_build_object('id', p.id, 'name', p.name)
        from public.plants p
        where p.id = v_alarm.plant_id
      )
    );
    for r in
      select w.id from public.alarm_webhooks w
      where w.plant_id = v_alarm.plant_id and w.enabled
    loop
      insert into public.alarm_deliveries (event_id, channel, webhook_id, payload)
      values (v_event.id, 'webhook', r.id, v_payload);
      v_count := v_count + 1;
    end loop;
  end if;

  return v_count;
end;
$$;

-- Records an event of an alarm and fans it out; returns the deliveries queued.
create or replace function public.alarm_emit(
  p_alarm_id uuid,
  p_event text,
  p_actor uuid default null
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_alarm public.alarms%rowtype;
  v_event uuid;
begin
  select * into v_alarm from public.alarms where id = p_alarm_id;
  if not found then
    return 0;
  end if;
  insert into public.alarm_events (alarm_id, event, severity, value_label, actor_id)
  values (v_alarm.id, p_event, v_alarm.severity, v_alarm.value_label, p_actor)
  returning id into v_event;
  perform public.alarm_sync_inbox(v_alarm.id);
  return public.alarm_fanout(v_event);
end;
$$;

-- ---------------------------------------------------------------------------
-- pi-ingest: limit checks of the newest readings of one unit.
-- p_samples: [{ kind, signal, raise, clear, severity, value, value_label }]
-- (built by supabase/functions/_shared/alarmRules.ts). A sample that neither
-- raises nor clears sits in the deadband and keeps an open alarm as it is.
-- ---------------------------------------------------------------------------

create or replace function public.ingest_alarm_samples(p_device_id uuid, p_samples jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_on_delay interval;
  v_first_reminder interval;
  v_plant uuid;
  v_sample jsonb;
  v_kind text;
  v_signal text;
  v_raise boolean;
  v_clear boolean;
  v_sev text;
  v_value double precision;
  v_label text;
  v_alarm public.alarms%rowtype;
  v_has boolean;
  v_old_sev text;
  v_raised integer := 0;
  v_cleared integer := 0;
  v_deliveries integer := 0;
begin
  select c.on_delay, c.first_reminder_after
  into v_on_delay, v_first_reminder
  from public.alarm_config c
  where c.id;
  v_on_delay := coalesce(v_on_delay, interval '10 seconds');
  v_first_reminder := coalesce(v_first_reminder, interval '15 minutes');

  select d.plant_id into v_plant from public.devices d where d.id = p_device_id;
  if not found or jsonb_typeof(p_samples) is distinct from 'array' then
    return jsonb_build_object('raised', 0, 'cleared', 0, 'deliveries', 0);
  end if;

  for v_sample in select value from jsonb_array_elements(p_samples) loop
    continue when jsonb_typeof(v_sample) is distinct from 'object';
    v_kind := v_sample ->> 'kind';
    -- The heartbeat alarm belongs to the watchdog, not to readings.
    continue when v_kind is null
      or v_kind = 'plc_offline'
      or v_kind !~ '^[a-z][a-z0-9_]{1,39}$';
    v_signal := left(coalesce(v_sample ->> 'signal', ''), 80);
    v_raise := coalesce(v_sample ->> 'raise', '') = 'true';
    v_clear := not v_raise and coalesce(v_sample ->> 'clear', '') = 'true';
    v_sev := case
      when v_sample ->> 'severity' in ('danger', 'warning', 'caution') then v_sample ->> 'severity'
      else 'caution'
    end;
    v_value := case
      when jsonb_typeof(v_sample -> 'value') = 'number' then (v_sample ->> 'value')::double precision
    end;
    v_label := left(v_sample ->> 'value_label', 60);

    select * into v_alarm
    from public.alarms a
    where a.device_id = p_device_id
      and a.kind = v_kind
      and a.signal = v_signal
      and a.state <> 'cleared'
    for update;
    v_has := found;

    if v_raise then
      if v_has then
        v_old_sev := v_alarm.severity;
        -- Severity only goes up while the alarm is open (no flip-flop at the danger limit).
        update public.alarms
        set value = v_value,
            value_label = coalesce(v_label, value_label),
            last_seen_at = now(),
            severity = case
              when public.alarm_severity_rank(v_sev) > public.alarm_severity_rank(severity) then v_sev
              else severity
            end
        where id = v_alarm.id
        returning * into v_alarm;
      else
        v_old_sev := null;
        insert into public.alarms (device_id, plant_id, kind, signal, severity, state, value, value_label)
        values (p_device_id, v_plant, v_kind, v_signal, v_sev, 'pending', v_value, v_label)
        on conflict (device_id, kind, signal) where state <> 'cleared' do nothing
        returning * into v_alarm;
        if not found then
          -- A parallel request opened it a moment ago; it handles this reading.
          continue;
        end if;
      end if;

      if v_alarm.state = 'pending' and now() - v_alarm.first_seen_at >= v_on_delay then
        update public.alarms
        set state = 'active',
            raised_at = now(),
            reminder_count = 0,
            next_reminder_at = now() + v_first_reminder
        where id = v_alarm.id
        returning * into v_alarm;
        v_deliveries := v_deliveries + public.alarm_emit(v_alarm.id, 'raised');
        v_raised := v_raised + 1;
      elsif v_alarm.state = 'active'
        and v_old_sev is not null
        and public.alarm_severity_rank(v_alarm.severity) > public.alarm_severity_rank(v_old_sev) then
        -- Worse than when it was raised: alert again and ask for a new ACK.
        update public.alarms
        set acked_at = null,
            acked_by = null,
            reminder_count = 0,
            next_reminder_at = now() + v_first_reminder
        where id = v_alarm.id;
        v_deliveries := v_deliveries + public.alarm_emit(v_alarm.id, 'escalated');
      end if;

    elsif v_clear then
      if v_has then
        if v_alarm.state = 'pending' then
          delete from public.alarms where id = v_alarm.id;
        else
          update public.alarms
          set state = 'cleared',
              cleared_at = now(),
              clear_reason = 'normal',
              value = v_value,
              value_label = coalesce(v_label, value_label),
              last_seen_at = now(),
              next_reminder_at = null
          where id = v_alarm.id;
          v_deliveries := v_deliveries + public.alarm_emit(v_alarm.id, 'cleared');
          v_cleared := v_cleared + 1;
        end if;
      end if;

    elsif v_has then
      if v_alarm.state = 'pending' then
        -- Back inside the limit before the on-delay ran out: no alarm.
        delete from public.alarms where id = v_alarm.id;
      else
        update public.alarms
        set value = v_value,
            value_label = coalesce(v_label, value_label),
            last_seen_at = now()
        where id = v_alarm.id;
      end if;
    end if;
  end loop;

  return jsonb_build_object('raised', v_raised, 'cleared', v_cleared, 'deliveries', v_deliveries);
end;
$$;

-- ---------------------------------------------------------------------------
-- Watchdog, run every minute by pg_cron (alarms_cron.sql): lost heartbeats,
-- controllers that are back, reminders, and housekeeping.
-- ---------------------------------------------------------------------------

create or replace function public.alarm_tick()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cfg public.alarm_config%rowtype;
  v_device public.devices%rowtype;
  v_alarm public.alarms%rowtype;
  v_last timestamptz;
  v_creds integer;
  v_offline integer := 0;
  v_online integer := 0;
  v_reminders integer := 0;
  v_stale integer := 0;
  v_deliveries integer := 0;
  r record;
begin
  -- One tick at a time.
  if not pg_try_advisory_xact_lock(hashtext('bioversee.alarm_tick')) then
    return jsonb_build_object('skipped', true);
  end if;

  insert into public.alarm_config (id) values (true) on conflict (id) do nothing;
  select * into v_cfg from public.alarm_config where id;

  -- 1. Controllers that stopped calling in. A key that never connected is
  --    still being set up and does not count.
  for r in
    select c.device_id, max(c.last_used_at) as last_seen
    from public.device_credentials c
    where c.revoked_at is null
    group by c.device_id
    having max(c.last_used_at) < now() - v_cfg.offline_after
  loop
    select * into v_device from public.devices where id = r.device_id;
    continue when not found;
    insert into public.alarms (
      device_id, plant_id, kind, signal, severity, state, value_label,
      first_seen_at, last_seen_at, raised_at, next_reminder_at
    )
    values (
      r.device_id, v_device.plant_id, 'plc_offline', '', 'warning', 'active',
      public.alarm_unit_tag(v_device.config, v_device.name),
      r.last_seen, r.last_seen, now(), now() + v_cfg.first_reminder_after
    )
    on conflict (device_id, kind, signal) where state <> 'cleared' do nothing
    returning * into v_alarm;
    if found then
      v_deliveries := v_deliveries + public.alarm_emit(v_alarm.id, 'raised');
      v_offline := v_offline + 1;
    end if;
  end loop;

  -- 2. Controllers that are back, or were unpaired meanwhile.
  for v_alarm in
    select a.* from public.alarms a
    where a.kind = 'plc_offline' and a.state = 'active'
    for update skip locked
  loop
    select max(c.last_used_at), count(*)
    into v_last, v_creds
    from public.device_credentials c
    where c.device_id = v_alarm.device_id and c.revoked_at is null;

    if v_creds = 0 then
      update public.alarms
      set state = 'cleared', cleared_at = now(), clear_reason = 'unpaired', next_reminder_at = null
      where id = v_alarm.id;
      perform public.alarm_sync_inbox(v_alarm.id);
    elsif v_last >= now() - v_cfg.online_within then
      update public.alarms
      set state = 'cleared',
          cleared_at = greatest(v_last, coalesce(raised_at, v_last)),
          clear_reason = 'normal',
          last_seen_at = v_last,
          next_reminder_at = null
      where id = v_alarm.id;
      v_deliveries := v_deliveries + public.alarm_emit(v_alarm.id, 'cleared');
      v_online := v_online + 1;
    end if;
  end loop;

  -- 3. Reminders while nobody acknowledged. A process alarm only reminds
  --    while its readings are fresh (an offline PLC has its own alarm).
  for v_alarm in
    select a.* from public.alarms a
    where a.state = 'active'
      and a.acked_at is null
      and a.next_reminder_at is not null
      and a.next_reminder_at <= now()
      and a.reminder_count < v_cfg.max_reminders
      and (a.kind = 'plc_offline' or a.last_seen_at >= now() - interval '5 minutes')
    for update skip locked
  loop
    update public.alarms
    set reminder_count = reminder_count + 1,
        next_reminder_at = case
          when reminder_count + 1 >= v_cfg.max_reminders then null
          else now() + v_cfg.reminder_every
        end
    where id = v_alarm.id;
    v_deliveries := v_deliveries + public.alarm_emit(v_alarm.id, 'reminder');
    v_reminders := v_reminders + 1;
  end loop;

  -- 4. Housekeeping.
  delete from public.alarms
  where state = 'pending' and last_seen_at < now() - interval '10 minutes';

  for v_alarm in
    update public.alarms
    set state = 'cleared', cleared_at = now(), clear_reason = 'stale', next_reminder_at = null
    where state = 'active'
      and kind <> 'plc_offline'
      and last_seen_at < now() - v_cfg.stale_after
    returning *
  loop
    perform public.alarm_sync_inbox(v_alarm.id);
    v_stale := v_stale + 1;
  end loop;

  -- A sender that died mid-way: try those again.
  update public.alarm_deliveries
  set status = 'pending', claimed_at = null
  where status = 'sending' and claimed_at < now() - interval '5 minutes';

  delete from public.alarm_deliveries
  where status in ('sent', 'skipped', 'failed') and created_at < now() - interval '14 days';

  return jsonb_build_object(
    'offline', v_offline,
    'online', v_online,
    'reminders', v_reminders,
    'stale', v_stale,
    'deliveries', v_deliveries,
    'due', (
      select count(*) from public.alarm_deliveries d
      where d.status = 'pending' and d.next_attempt_at <= now()
    )
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Outbox for the alarm-dispatch edge function.
-- ---------------------------------------------------------------------------

create or replace function public.claim_alarm_deliveries(p_limit integer default 50)
returns table (
  id uuid,
  channel text,
  user_id uuid,
  webhook_id uuid,
  url text,
  secret text,
  payload jsonb,
  attempts integer
)
language plpgsql
security definer
set search_path = public
as $$
begin
  return query
  with due as (
    select d.id
    from public.alarm_deliveries d
    where d.status = 'pending' and d.next_attempt_at <= now()
    order by d.created_at
    limit greatest(1, least(coalesce(p_limit, 50), 200))
    for update skip locked
  ),
  claimed as (
    update public.alarm_deliveries d
    set status = 'sending', claimed_at = now(), attempts = d.attempts + 1
    from due
    where d.id = due.id
    returning d.id, d.channel, d.user_id, d.webhook_id, d.payload, d.attempts
  )
  select c.id, c.channel, c.user_id, c.webhook_id, w.url, w.secret, c.payload, c.attempts
  from claimed c
  left join public.alarm_webhooks w on w.id = c.webhook_id;
end;
$$;

-- p_results: [{ id, status: 'sent' | 'skipped' | 'retry', error? }]
create or replace function public.finish_alarm_deliveries(p_results jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
  v_row public.alarm_deliveries%rowtype;
  v_status text;
  v_error text;
  v_count integer := 0;
begin
  if jsonb_typeof(p_results) is distinct from 'array' then
    return 0;
  end if;
  for v_result in select value from jsonb_array_elements(p_results) loop
    continue when coalesce(v_result ->> 'id', '') !~* '^[0-9a-f-]{36}$';
    select * into v_row
    from public.alarm_deliveries
    where id = (v_result ->> 'id')::uuid
    for update;
    continue when not found or v_row.status <> 'sending';
    v_status := coalesce(v_result ->> 'status', 'retry');
    v_error := left(v_result ->> 'error', 500);

    if v_status = 'sent' then
      update public.alarm_deliveries
      set status = 'sent', sent_at = now(), last_error = null
      where id = v_row.id;
    elsif v_status = 'skipped' then
      update public.alarm_deliveries
      set status = 'skipped', last_error = v_error
      where id = v_row.id;
    else
      -- 1, 5 and 15 minutes, then hourly; given up after 5 tries.
      update public.alarm_deliveries
      set status = case when v_row.attempts >= 5 then 'failed' else 'pending' end,
          next_attempt_at = now() + case v_row.attempts
            when 1 then interval '1 minute'
            when 2 then interval '5 minutes'
            when 3 then interval '15 minutes'
            else interval '1 hour'
          end,
          claimed_at = null,
          last_error = v_error
      where id = v_row.id;
    end if;

    if v_row.webhook_id is not null and v_status <> 'skipped' then
      update public.alarm_webhooks
      set last_status = case when v_status = 'sent' then 'ok' else 'failed' end,
          last_error = case when v_status = 'sent' then null else v_error end,
          last_delivery_at = now()
      where id = v_row.webhook_id;
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- Website: open alarms of a plant, acknowledge, policy.
-- ---------------------------------------------------------------------------

create or replace function public.list_plant_alarms(p_plant_id uuid)
returns table (
  id uuid,
  device_id uuid,
  kind text,
  signal text,
  severity text,
  value_label text,
  raised_at timestamptz,
  acked_at timestamptz,
  acked_by_name text,
  reminder_count integer,
  can_ack boolean
)
language sql
stable
security definer
set search_path = public
as $$
  select
    a.id,
    a.device_id,
    a.kind,
    nullif(a.signal, ''),
    a.severity,
    a.value_label,
    a.raised_at,
    a.acked_at,
    public.alarm_user_name(a.acked_by),
    a.reminder_count,
    m.role in ('owner', 'admin', 'operator')
  from public.alarms a
  join public.devices d on d.id = a.device_id
  join public.device_members m on m.device_id = a.device_id and m.user_id = auth.uid()
  where d.plant_id = p_plant_id
    and a.state = 'active'
  order by a.raised_at desc nulls last;
$$;

-- ACK: operators and above. Stops the reminders; the alarm stays open until
-- its reading is back inside the limit.
create or replace function public.acknowledge_alarm(p_alarm_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_alarm public.alarms%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  select * into v_alarm from public.alarms where id = p_alarm_id for update;
  if not found or v_alarm.state = 'pending' then
    raise exception 'Alarm not found';
  end if;
  if not public.user_can_operate_device(v_alarm.device_id) then
    raise exception 'Only operators and above can acknowledge alarms';
  end if;
  if v_alarm.acked_at is null then
    update public.alarms
    set acked_at = now(), acked_by = auth.uid(), next_reminder_at = null
    where id = p_alarm_id
    returning * into v_alarm;
    perform public.alarm_emit(v_alarm.id, 'acked', auth.uid());
  end if;
  return public.alarm_json(v_alarm);
end;
$$;

create or replace function public.get_alarm_policy()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'on_delay_s', extract(epoch from c.on_delay)::integer,
    'offline_after_s', extract(epoch from c.offline_after)::integer,
    'first_reminder_after_s', extract(epoch from c.first_reminder_after)::integer,
    'reminder_every_s', extract(epoch from c.reminder_every)::integer,
    'max_reminders', c.max_reminders,
    'email_enabled', c.email_enabled
  )
  from public.alarm_config c
  where c.id;
$$;

-- ---------------------------------------------------------------------------
-- Website: webhooks of a plant (plant owners and admins).
-- ---------------------------------------------------------------------------

-- https only, and no local or private addresses.
create or replace function public.alarm_webhook_url_ok(p_url text)
returns boolean
language plpgsql
immutable
as $$
declare
  v_host text;
begin
  if p_url is null or length(p_url) > 500 or p_url !~* '^https://[^/\s]+' or p_url ~ '\s' then
    return false;
  end if;
  v_host := lower(substring(p_url from '^[hH][tT][tT][pP][sS]://(?:[^@/]*@)?([^/:?#]+)'));
  if coalesce(v_host, '') = '' or v_host !~ '^[a-z0-9.-]+$' or v_host !~ '\.' then
    return false;
  end if;
  if v_host = 'localhost'
     or v_host ~ '\.(localhost|local|internal|lan|home|arpa)$'
     or v_host ~ '^(0|10|127)\.'
     or v_host ~ '^169\.254\.'
     or v_host ~ '^192\.168\.'
     or v_host ~ '^172\.(1[6-9]|2[0-9]|3[01])\.'
     or v_host ~ '^100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.' then
    return false;
  end if;
  return true;
end;
$$;

create or replace function public.alarm_webhook_json(p_hook public.alarm_webhooks)
returns jsonb
language sql
stable
as $$
  select jsonb_build_object(
    'id', p_hook.id,
    'plant_id', p_hook.plant_id,
    'label', p_hook.label,
    'url', p_hook.url,
    'secret', p_hook.secret,
    'enabled', p_hook.enabled,
    'last_status', p_hook.last_status,
    'last_error', p_hook.last_error,
    'last_delivery_at', p_hook.last_delivery_at,
    'created_at', p_hook.created_at
  );
$$;

create or replace function public.list_alarm_webhooks(p_plant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or not public.user_can_admin_plant(p_plant_id) then
    raise exception 'Only plant owners and admins can see webhooks';
  end if;
  return coalesce(
    (
      select jsonb_agg(public.alarm_webhook_json(w) order by w.created_at)
      from public.alarm_webhooks w
      where w.plant_id = p_plant_id
    ),
    '[]'::jsonb
  );
end;
$$;

-- Adds a webhook (p_id null) or changes one.
create or replace function public.save_alarm_webhook(
  p_plant_id uuid,
  p_url text,
  p_label text default '',
  p_enabled boolean default true,
  p_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hook public.alarm_webhooks%rowtype;
  v_url text := trim(coalesce(p_url, ''));
  v_label text := left(trim(coalesce(p_label, '')), 60);
begin
  if auth.uid() is null or not public.user_can_admin_plant(p_plant_id) then
    raise exception 'Only plant owners and admins can change webhooks';
  end if;
  if not public.alarm_webhook_url_ok(v_url) then
    raise exception 'Webhook URL must be a public https:// address';
  end if;
  if p_id is null then
    if (select count(*) from public.alarm_webhooks w where w.plant_id = p_plant_id) >= 10 then
      raise exception 'A plant can have at most 10 webhooks';
    end if;
    insert into public.alarm_webhooks (plant_id, label, url, enabled, created_by)
    values (p_plant_id, v_label, v_url, coalesce(p_enabled, true), auth.uid())
    returning * into v_hook;
  else
    update public.alarm_webhooks
    set label = v_label,
        url = v_url,
        enabled = coalesce(p_enabled, enabled)
    where id = p_id and plant_id = p_plant_id
    returning * into v_hook;
    if not found then
      raise exception 'Webhook not found';
    end if;
  end if;
  return public.alarm_webhook_json(v_hook);
end;
$$;

create or replace function public.delete_alarm_webhook(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plant uuid;
begin
  select w.plant_id into v_plant from public.alarm_webhooks w where w.id = p_id;
  if not found then
    return;
  end if;
  if auth.uid() is null or not public.user_can_admin_plant(v_plant) then
    raise exception 'Only plant owners and admins can change webhooks';
  end if;
  delete from public.alarm_webhooks where id = p_id;
end;
$$;

-- Queues a test message to one webhook; returns its delivery id.
create or replace function public.test_alarm_webhook(p_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_hook public.alarm_webhooks%rowtype;
  v_event public.alarm_events%rowtype;
  v_plant_name text;
  v_delivery uuid;
begin
  select * into v_hook from public.alarm_webhooks where id = p_id;
  if not found then
    raise exception 'Webhook not found';
  end if;
  if auth.uid() is null or not public.user_can_admin_plant(v_hook.plant_id) then
    raise exception 'Only plant owners and admins can test webhooks';
  end if;
  select p.name into v_plant_name from public.plants p where p.id = v_hook.plant_id;
  insert into public.alarm_events (alarm_id, event, actor_id)
  values (null, 'test', auth.uid())
  returning * into v_event;
  insert into public.alarm_deliveries (event_id, channel, webhook_id, payload)
  values (
    v_event.id,
    'webhook',
    v_hook.id,
    jsonb_build_object(
      'type', 'alarm.test',
      'id', v_event.id,
      'created_at', v_event.created_at,
      'text', 'Bioversee test message · ' || coalesce(v_plant_name, 'plant'),
      'plant', jsonb_build_object('id', v_hook.plant_id, 'name', v_plant_name)
    )
  )
  returning id into v_delivery;
  return v_delivery;
end;
$$;

-- Per-plant alarm limit overrides (JSON map keyed by alarm rule kind).
alter table public.plants
  add column if not exists alarm_rules jsonb not null default '{}'::jsonb;

drop policy if exists "Plants update by owner" on public.plants;
create policy "Plants update by owner"
  on public.plants for update
  using (
    owner_id = auth.uid()
    or public.user_can_admin_plant(id)
  )
  with check (
    owner_id = auth.uid()
    or public.user_can_admin_plant(id)
  );

create or replace function public.get_plant_alarm_rules(p_plant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_rules jsonb;
begin
  if auth.uid() is null or not (
    exists (
      select 1 from public.plants p
      where p.id = p_plant_id and p.owner_id = auth.uid()
    )
    or public.user_is_plant_member(p_plant_id)
  ) then
    raise exception 'Not authorized to view plant alarm limits';
  end if;
  select coalesce(p.alarm_rules, '{}'::jsonb)
  into v_rules
  from public.plants p
  where p.id = p_plant_id;
  return coalesce(v_rules, '{}'::jsonb);
end;
$$;

create or replace function public.save_plant_alarm_rules(
  p_plant_id uuid,
  p_rules jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_clean jsonb := case
    when p_rules is not null and jsonb_typeof(p_rules) = 'object' then p_rules
    else '{}'::jsonb
  end;
  v_saved jsonb;
begin
  if auth.uid() is null or not (
    exists (
      select 1 from public.plants p
      where p.id = p_plant_id and p.owner_id = auth.uid()
    )
    or public.user_can_admin_plant(p_plant_id)
  ) then
    raise exception 'Only plant owners and admins can change alarm limits';
  end if;
  update public.plants
  set alarm_rules = v_clean
  where id = p_plant_id
  returning alarm_rules into v_saved;
  if not found then
    raise exception 'Plant not found';
  end if;
  return coalesce(v_saved, '{}'::jsonb);
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants. Supabase grants new functions to anon and authenticated by
-- default, so every function is revoked from them first.
-- ---------------------------------------------------------------------------

revoke all on function public.alarm_unit_tag(jsonb, text) from public, anon, authenticated;
revoke all on function public.alarm_plc_tag(jsonb, text) from public, anon, authenticated;
revoke all on function public.alarm_severity_rank(text) from public, anon, authenticated;
revoke all on function public.alarm_user_name(uuid) from public, anon, authenticated;
revoke all on function public.alarm_inbox_state(text, timestamptz) from public, anon, authenticated;
revoke all on function public.alarm_kind_label(text, text) from public, anon, authenticated;
revoke all on function public.alarm_severity_label(text, text) from public, anon, authenticated;
revoke all on function public.alarm_message(text, text, text, text, text, text, integer, text)
  from public, anon, authenticated;
revoke all on function public.alarm_recipients(uuid) from public, anon, authenticated;
revoke all on function public.alarm_json(public.alarms) from public, anon, authenticated;
revoke all on function public.alarm_sync_inbox(uuid) from public, anon, authenticated;
revoke all on function public.alarm_fanout(uuid) from public, anon, authenticated;
revoke all on function public.alarm_emit(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.ingest_alarm_samples(uuid, jsonb) from public, anon, authenticated;
revoke all on function public.alarm_tick() from public, anon, authenticated;
revoke all on function public.claim_alarm_deliveries(integer) from public, anon, authenticated;
revoke all on function public.finish_alarm_deliveries(jsonb) from public, anon, authenticated;
revoke all on function public.alarm_webhook_url_ok(text) from public, anon, authenticated;
revoke all on function public.alarm_webhook_json(public.alarm_webhooks) from public, anon, authenticated;

grant execute on function public.ingest_alarm_samples(uuid, jsonb) to service_role;
grant execute on function public.alarm_tick() to service_role;
grant execute on function public.claim_alarm_deliveries(integer) to service_role;
grant execute on function public.finish_alarm_deliveries(jsonb) to service_role;

revoke all on function public.list_plant_alarms(uuid) from public, anon;
revoke all on function public.acknowledge_alarm(uuid) from public, anon;
revoke all on function public.get_alarm_policy() from public, anon;
revoke all on function public.list_alarm_webhooks(uuid) from public, anon;
revoke all on function public.save_alarm_webhook(uuid, text, text, boolean, uuid) from public, anon;
revoke all on function public.delete_alarm_webhook(uuid) from public, anon;
revoke all on function public.test_alarm_webhook(uuid) from public, anon;
revoke all on function public.get_plant_alarm_rules(uuid) from public, anon;
revoke all on function public.save_plant_alarm_rules(uuid, jsonb) from public, anon;

grant execute on function public.list_plant_alarms(uuid) to authenticated;
grant execute on function public.acknowledge_alarm(uuid) to authenticated;
grant execute on function public.get_alarm_policy() to authenticated;
grant execute on function public.list_alarm_webhooks(uuid) to authenticated;
grant execute on function public.save_alarm_webhook(uuid, text, text, boolean, uuid) to authenticated;
grant execute on function public.delete_alarm_webhook(uuid) to authenticated;
grant execute on function public.test_alarm_webhook(uuid) to authenticated;
grant execute on function public.get_plant_alarm_rules(uuid) to authenticated;
grant execute on function public.save_plant_alarm_rules(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';
