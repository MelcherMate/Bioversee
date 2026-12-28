-- ===========================================================================
-- AI agent: message budget per user and a log of what the agent did
-- ===========================================================================
-- The edge function `ai-agent` calls these with the signed-in user's JWT, so
-- the budget belongs to the user (auth.uid()) and the function needs no
-- service key. The table has RLS on and no policy: only the functions below
-- can read or write it.
create table if not exists public.ai_agent_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint ai_agent_usage_kind_check check (kind in ('message', 'action'))
);

create index if not exists ai_agent_usage_user_kind_idx
  on public.ai_agent_usage (user_id, kind, created_at desc);

alter table public.ai_agent_usage enable row level security;

-- Counts one message against the hourly budget. Returns
--   { ok: true,  used, limit }                    the message is allowed
--   { ok: false, used, limit, retry_after }       budget spent; seconds until a slot frees up
create or replace function public.ai_agent_take_message(p_limit integer default 30)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_limit integer := greatest(1, least(coalesce(p_limit, 30), 1000));
  v_used integer;
  v_oldest timestamptz;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  -- One message at a time per user, so parallel requests cannot slip past the limit.
  perform pg_advisory_xact_lock(hashtextextended('ai_agent:' || v_uid::text, 0));

  delete from public.ai_agent_usage
  where user_id = v_uid
    and kind = 'message'
    and created_at < now() - interval '1 day';

  select count(*), min(created_at)
  into v_used, v_oldest
  from public.ai_agent_usage
  where user_id = v_uid
    and kind = 'message'
    and created_at > now() - interval '1 hour';

  if v_used >= v_limit then
    return jsonb_build_object(
      'ok', false,
      'used', v_used,
      'limit', v_limit,
      'retry_after', greatest(1, ceil(extract(epoch from (v_oldest + interval '1 hour' - now())))::integer)
    );
  end if;

  insert into public.ai_agent_usage (user_id, kind) values (v_uid, 'message');
  return jsonb_build_object('ok', true, 'used', v_used + 1, 'limit', v_limit);
end;
$$;

-- Notes one thing the agent changed on behalf of the user (switch, setpoint).
create or replace function public.ai_agent_log_action(p_detail jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;
  insert into public.ai_agent_usage (user_id, kind, detail)
  values (v_uid, 'action', coalesce(p_detail, '{}'::jsonb));
end;
$$;

revoke all on function public.ai_agent_take_message(integer) from public, anon, authenticated;
revoke all on function public.ai_agent_log_action(jsonb) from public, anon, authenticated;
grant execute on function public.ai_agent_take_message(integer) to authenticated;
grant execute on function public.ai_agent_log_action(jsonb) to authenticated;
