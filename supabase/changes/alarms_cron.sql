-- Schedules the alarm watchdog. Every minute pg_cron runs alarm_tick()
-- (lost heartbeats, back online, reminders) and, when messages are waiting,
-- calls the alarm-dispatch edge function to send them (push, webhooks).
--
-- Before running this file:
--   1. Run alarms.sql (already part of schema.sql).
--   2. Deploy the function:  supabase functions deploy alarm-dispatch --no-verify-jwt
--   3. Pick a long random secret (e.g. `openssl rand -hex 32`) and give it to
--      the functions:         supabase secrets set ALARM_DISPATCH_SECRET=<secret>
--   4. Put your project URL and the same secret in the two lines marked
--      "replace" below, then run this file in the SQL Editor.
--      Do not commit the file with the real values in it.
--
-- Idempotent: running it again updates the stored values and the job.
-- The secret only lets a caller start a send run of already queued messages.
-- Stop the watchdog:  select cron.unschedule('bioversee-alarm-watchdog');

create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;
create extension if not exists pg_net with schema extensions;

do $$
declare
  v_url text := 'https://YOUR-PROJECT-REF.supabase.co';  -- replace
  v_secret text := 'YOUR-ALARM-DISPATCH-SECRET';          -- replace
  v_id uuid;
begin
  if v_url like '%YOUR-PROJECT-REF%' or v_secret = 'YOUR-ALARM-DISPATCH-SECRET' then
    raise exception 'Put your project URL and the ALARM_DISPATCH_SECRET into alarms_cron.sql first';
  end if;
  v_url := rtrim(trim(v_url), '/');

  select id into v_id from vault.secrets where name = 'bioversee_project_url';
  if v_id is null then
    perform vault.create_secret(v_url, 'bioversee_project_url', 'Project URL for the alarm watchdog');
  else
    perform vault.update_secret(v_id, v_url);
  end if;

  select id into v_id from vault.secrets where name = 'bioversee_alarm_dispatch_secret';
  if v_id is null then
    perform vault.create_secret(
      v_secret, 'bioversee_alarm_dispatch_secret', 'ALARM_DISPATCH_SECRET of the alarm-dispatch function'
    );
  else
    perform vault.update_secret(v_id, v_secret);
  end if;
end $$;

select cron.schedule(
  'bioversee-alarm-watchdog',
  '* * * * *',
  $job$
    select public.alarm_tick();
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'bioversee_project_url')
        || '/functions/v1/alarm-dispatch',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-alarm-secret',
        (select decrypted_secret from vault.decrypted_secrets where name = 'bioversee_alarm_dispatch_secret')
      ),
      body := '{"action": "dispatch"}'::jsonb,
      timeout_milliseconds := 25000
    )
    where exists (
      select 1 from public.alarm_deliveries d
      where d.status = 'pending' and d.next_attempt_at <= now()
    );
  $job$
);
