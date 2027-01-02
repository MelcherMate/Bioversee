-- Bioversee Supabase schema (complete)
--
-- Run this one file in the Supabase SQL editor on a new project and the
-- database is fully set up: tables, types, functions, RLS policies, grants,
-- triggers, Realtime publication and the avatars storage bucket.
-- It is idempotent, so running it again on the same project is safe.
--
-- Requires the Supabase defaults: auth schema, storage schema, the
-- supabase_realtime publication and pgcrypto in the "extensions" schema.
--
-- The files in supabase/changes/ are the incremental scripts that brought
-- existing projects to this state. A new project does not need them.
-- ===========================================================================
-- Core: profiles, devices, members, credentials, data tables
-- ===========================================================================
-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Profiles
-- ---------------------------------------------------------------------------

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Devices (one process instance; multi-instance ready)
-- ---------------------------------------------------------------------------

do $$
begin
  create type public.device_type as enum (
    'bioreactor',
    'pressure_vessel',
    'membrane_bioreactor',
    'water_purifier',
    'pipe_fitting'
  );
exception
  when duplicate_object then null;
end $$;

do $$
begin
  create type public.device_member_role as enum (
    'owner',
    'admin',
    'operator',
    'viewer'
  );
exception
  when duplicate_object then null;
end $$;

create table if not exists public.devices (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  type public.device_type not null,
  name text not null,
  config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists devices_owner_type_idx
  on public.devices (owner_id, type);

create table if not exists public.device_members (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.devices (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.device_member_role not null default 'viewer',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (device_id, user_id)
);

create index if not exists device_members_user_idx
  on public.device_members (user_id);

create table if not exists public.device_credentials (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.devices (id) on delete cascade,
  key_hash text not null,
  label text,
  last_used_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  unique (device_id, key_hash)
);

-- ---------------------------------------------------------------------------
-- Actuators & sensors (device-scoped)
-- ---------------------------------------------------------------------------

create table if not exists public.actuator_sliders (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.devices (id) on delete cascade,
  name text not null,
  state numeric not null default 0,
  user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists actuator_sliders_device_name_created_idx
  on public.actuator_sliders (device_id, name, created_at desc);

create table if not exists public.actuator_switches (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.devices (id) on delete cascade,
  name text not null,
  state boolean not null default false,
  user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists actuator_switches_device_name_created_idx
  on public.actuator_switches (device_id, name, created_at desc);

create table if not exists public.sensors (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.devices (id) on delete cascade,
  name text not null,
  value numeric not null default 0,
  user_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists sensors_device_name_created_idx
  on public.sensors (device_id, name, created_at desc);

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists devices_set_updated_at on public.devices;
create trigger devices_set_updated_at
  before update on public.devices
  for each row execute function public.set_updated_at();

drop trigger if exists device_members_set_updated_at on public.device_members;
create trigger device_members_set_updated_at
  before update on public.device_members
  for each row execute function public.set_updated_at();

drop trigger if exists actuator_sliders_set_updated_at on public.actuator_sliders;
create trigger actuator_sliders_set_updated_at
  before update on public.actuator_sliders
  for each row execute function public.set_updated_at();

drop trigger if exists actuator_switches_set_updated_at on public.actuator_switches;
create trigger actuator_switches_set_updated_at
  before update on public.actuator_switches
  for each row execute function public.set_updated_at();

drop trigger if exists sensors_set_updated_at on public.sensors;
create trigger sensors_set_updated_at
  before update on public.sensors
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Access helpers (SECURITY DEFINER to avoid RLS recursion)
-- ---------------------------------------------------------------------------

create or replace function public.user_can_access_device(p_device_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.device_members m
    where m.device_id = p_device_id
      and m.user_id = auth.uid()
  );
$$;

create or replace function public.user_can_operate_device(p_device_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.device_members m
    where m.device_id = p_device_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'admin', 'operator')
  );
$$;

create or replace function public.user_can_admin_device(p_device_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.device_members m
    where m.device_id = p_device_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'admin')
  );
$$;
-- Stop auto-provisioning four devices on signup / ensure_my_devices.
-- Users create devices with the header + button (create_my_device).
-- Also allow reading owner profiles for shared-device avatars.

create or replace function public.ensure_user_devices(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Intentionally empty: devices are created manually via create_my_device.
  return;
end;
$$;

create or replace function public.ensure_my_devices()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  return;
end;
$$;

grant execute on function public.ensure_user_devices(uuid) to service_role;

grant execute on function public.ensure_my_devices() to authenticated;

grant execute on function public.user_can_access_device(uuid) to authenticated;

grant execute on function public.user_can_operate_device(uuid) to authenticated;

grant execute on function public.user_can_admin_device(uuid) to authenticated;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, display_name, avatar_url)
  values (
    new.id,
    coalesce(
      nullif(trim(new.raw_user_meta_data->>'username'), ''),
      new.raw_user_meta_data->>'full_name',
      new.raw_user_meta_data->>'name',
      new.email
    ),
    new.raw_user_meta_data->>'avatar_url'
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill devices for accounts that already exist
select public.ensure_user_devices(id) from auth.users;

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;

alter table public.devices enable row level security;

alter table public.device_members enable row level security;

alter table public.device_credentials enable row level security;

alter table public.actuator_sliders enable row level security;

alter table public.actuator_switches enable row level security;

alter table public.sensors enable row level security;

drop policy if exists "Profiles are updatable by owner" on public.profiles;
create policy "Profiles are updatable by owner"
  on public.profiles for update
  using (auth.uid() = id);

drop policy if exists "Devices readable by members" on public.devices;
create policy "Devices readable by members"
  on public.devices for select
  to authenticated
  using (public.user_can_access_device(id));

drop policy if exists "Devices insert by owner self" on public.devices;
create policy "Devices insert by owner self"
  on public.devices for insert
  to authenticated
  with check (auth.uid() = owner_id);

drop policy if exists "Devices update by admins" on public.devices;
create policy "Devices update by admins"
  on public.devices for update
  to authenticated
  using (public.user_can_admin_device(id));

drop policy if exists "Devices delete by owner" on public.devices;
create policy "Devices delete by owner"
  on public.devices for delete
  to authenticated
  using (auth.uid() = owner_id);

drop policy if exists "Members insert by device admins" on public.device_members;
create policy "Members insert by device admins"
  on public.device_members for insert
  to authenticated
  with check (public.user_can_admin_device(device_id));

drop policy if exists "Members update by device admins" on public.device_members;
create policy "Members update by device admins"
  on public.device_members for update
  to authenticated
  using (public.user_can_admin_device(device_id));

drop policy if exists "Members delete by device admins" on public.device_members;
create policy "Members delete by device admins"
  on public.device_members for delete
  to authenticated
  using (public.user_can_admin_device(device_id));

drop policy if exists "Credentials readable by device admins" on public.device_credentials;
create policy "Credentials readable by device admins"
  on public.device_credentials for select
  to authenticated
  using (public.user_can_admin_device(device_id));

drop policy if exists "Credentials insert by device admins" on public.device_credentials;
create policy "Credentials insert by device admins"
  on public.device_credentials for insert
  to authenticated
  with check (public.user_can_admin_device(device_id));

drop policy if exists "Credentials update by device admins" on public.device_credentials;
create policy "Credentials update by device admins"
  on public.device_credentials for update
  to authenticated
  using (public.user_can_admin_device(device_id));

drop policy if exists "Credentials delete by device admins" on public.device_credentials;
create policy "Credentials delete by device admins"
  on public.device_credentials for delete
  to authenticated
  using (public.user_can_admin_device(device_id));

drop policy if exists "Sliders readable by members" on public.actuator_sliders;
create policy "Sliders readable by members"
  on public.actuator_sliders for select
  to authenticated
  using (public.user_can_access_device(device_id));

drop policy if exists "Sliders insert by operators" on public.actuator_sliders;
create policy "Sliders insert by operators"
  on public.actuator_sliders for insert
  to authenticated
  with check (
    public.user_can_operate_device(device_id)
    and (user_id is null or user_id = auth.uid())
  );

drop policy if exists "Switches readable by members" on public.actuator_switches;
create policy "Switches readable by members"
  on public.actuator_switches for select
  to authenticated
  using (public.user_can_access_device(device_id));

drop policy if exists "Switches insert by operators" on public.actuator_switches;
create policy "Switches insert by operators"
  on public.actuator_switches for insert
  to authenticated
  with check (
    public.user_can_operate_device(device_id)
    and (user_id is null or user_id = auth.uid())
  );

drop policy if exists "Sensors readable by members" on public.sensors;
create policy "Sensors readable by members"
  on public.sensors for select
  to authenticated
  using (public.user_can_access_device(device_id));

drop policy if exists "Sensors insert by operators" on public.sensors;
create policy "Sensors insert by operators"
  on public.sensors for insert
  to authenticated
  with check (
    public.user_can_operate_device(device_id)
    and (user_id is null or user_id = auth.uid())
  );

-- Device writers (Pi) can also use the service role key (bypasses RLS).

-- ---------------------------------------------------------------------------
-- Share links
-- ---------------------------------------------------------------------------

create table if not exists public.device_share_links (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.devices (id) on delete cascade,
  token text not null unique,
  role public.device_member_role not null,
  created_by uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz,
  revoked_at timestamptz,
  use_count integer not null default 0,
  max_uses integer,
  created_at timestamptz not null default now(),
  constraint device_share_links_role_check
    check (role in ('admin', 'operator', 'viewer')),
  constraint device_share_links_max_uses_check
    check (max_uses is null or max_uses > 0)
);

create index if not exists device_share_links_device_idx
  on public.device_share_links (device_id);

alter table public.device_share_links enable row level security;

-- ---------------------------------------------------------------------------
-- RPCs
-- ---------------------------------------------------------------------------

create or replace function public.create_device_share_link(
  p_device_id uuid,
  p_role public.device_member_role default 'viewer',
  p_expires_hours integer default 168,
  p_max_uses integer default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token text;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if not public.user_can_admin_device(p_device_id) then
    raise exception 'Not allowed to share this device';
  end if;
  if p_role not in ('admin', 'operator', 'viewer') then
    raise exception 'Invalid share role';
  end if;

  v_token := encode(gen_random_bytes(24), 'hex');

  insert into public.device_share_links (
    device_id, token, role, created_by, expires_at, max_uses
  ) values (
    p_device_id,
    v_token,
    p_role,
    auth.uid(),
    case
      when p_expires_hours is null then null
      else now() + make_interval(hours => p_expires_hours)
    end,
    p_max_uses
  );

  return v_token;
end;
$$;

-- Share link creates a pending invite (device visible only after accept)
create or replace function public.redeem_device_share_link(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_link public.device_share_links%rowtype;
  v_device public.devices%rowtype;
  v_uid uuid := auth.uid();
  v_invite_id uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_link
  from public.device_share_links
  where token = p_token
  for update;

  if not found then
    raise exception 'Invite link not found';
  end if;
  if v_link.revoked_at is not null then
    raise exception 'Invite link revoked';
  end if;
  if v_link.expires_at is not null and v_link.expires_at < now() then
    raise exception 'Invite link expired';
  end if;
  if v_link.max_uses is not null and v_link.use_count >= v_link.max_uses then
    raise exception 'Invite link has no uses left';
  end if;

  select * into v_device from public.devices where id = v_link.device_id;
  if not found then
    raise exception 'Device not found';
  end if;

  if exists (
    select 1 from public.device_members
    where device_id = v_link.device_id and user_id = v_uid
  ) then
    return jsonb_build_object(
      'status', 'already_member',
      'device_id', v_device.id,
      'type', v_device.type,
      'name', v_device.name,
      'role', v_link.role
    );
  end if;

  v_invite_id := public.create_pending_device_invite_as(
    v_link.device_id,
    v_uid,
    v_link.created_by,
    v_link.role,
    v_link.id
  );

  update public.device_share_links
  set use_count = use_count + 1
  where id = v_link.id;

  return jsonb_build_object(
    'status', 'pending',
    'invite_id', v_invite_id,
    'device_id', v_device.id,
    'type', v_device.type,
    'name', v_device.name,
    'role', v_link.role
  );
end;
$$;

create or replace function public.invite_device_member_by_email(
  p_device_id uuid,
  p_email text,
  p_role public.device_member_role default 'viewer'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid;
  v_email text := lower(trim(p_email));
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if not public.user_can_admin_device(p_device_id) then
    raise exception 'Not allowed to invite to this device';
  end if;
  if v_email = '' then
    raise exception 'Email required';
  end if;

  select id into v_uid
  from auth.users
  where lower(email) = v_email
  limit 1;

  if v_uid is null then
    raise exception 'No Bioversee account found for that email';
  end if;

  perform public.create_pending_device_invite_as(
    p_device_id, v_uid, auth.uid(), p_role, null
  );
end;
$$;

create or replace function public.list_device_roster(p_device_id uuid)
returns table (
  member_id uuid,
  user_id uuid,
  role public.device_member_role,
  display_name text,
  avatar_url text,
  email text,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if not public.user_can_access_device(p_device_id) then
    raise exception 'Not allowed';
  end if;

  return query
  select
    m.id,
    m.user_id,
    m.role,
    coalesce(p.display_name, u.email, 'Member')::text,
    p.avatar_url,
    u.email::text,
    m.created_at
  from public.device_members m
  left join public.profiles p on p.id = m.user_id
  left join auth.users u on u.id = m.user_id
  where m.device_id = p_device_id
  order by
    case m.role
      when 'owner' then 0
      when 'admin' then 1
      when 'operator' then 2
      else 3
    end,
    m.created_at;
end;
$$;

create or replace function public.revoke_device_share_link(p_link_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_device_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select device_id into v_device_id
  from public.device_share_links
  where id = p_link_id;

  if v_device_id is null then
    raise exception 'Link not found';
  end if;
  if not public.user_can_admin_device(v_device_id) then
    raise exception 'Not allowed';
  end if;

  update public.device_share_links
  set revoked_at = now()
  where id = p_link_id
    and revoked_at is null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Notifications + pending invites
-- ---------------------------------------------------------------------------

-- Pending device invites + in-app notifications.

create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null,
  title text not null,
  body text,
  data jsonb not null default '{}'::jsonb,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists notifications_user_created_idx
  on public.notifications (user_id, created_at desc);

create table if not exists public.device_invites (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.devices (id) on delete cascade,
  invitee_id uuid not null references auth.users (id) on delete cascade,
  invited_by uuid not null references auth.users (id) on delete cascade,
  role public.device_member_role not null,
  status text not null default 'pending',
  share_link_id uuid references public.device_share_links (id) on delete set null,
  notification_id uuid references public.notifications (id) on delete set null,
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  constraint device_invites_role_check
    check (role in ('admin', 'operator', 'viewer')),
  constraint device_invites_status_check
    check (status in ('pending', 'accepted', 'declined', 'revoked'))
);

create unique index if not exists device_invites_pending_unique
  on public.device_invites (device_id, invitee_id)
  where status = 'pending';

create index if not exists device_invites_invitee_idx
  on public.device_invites (invitee_id, status, created_at desc);

alter table public.notifications enable row level security;

alter table public.device_invites enable row level security;

-- Core: create / refresh a pending invite + notification
create or replace function public.create_pending_device_invite_as(
  p_device_id uuid,
  p_invitee_id uuid,
  p_inviter_id uuid,
  p_role public.device_member_role,
  p_share_link_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_device public.devices%rowtype;
  v_inviter_name text;
  v_invite_id uuid;
  v_notification_id uuid;
begin
  if p_role not in ('admin', 'operator', 'viewer') then
    raise exception 'Invalid invite role';
  end if;
  if p_invitee_id = p_inviter_id then
    raise exception 'You already have access';
  end if;

  select * into v_device from public.devices where id = p_device_id;
  if not found then
    raise exception 'Device not found';
  end if;

  if exists (
    select 1 from public.device_members
    where device_id = p_device_id
      and user_id = p_invitee_id
  ) then
    raise exception 'User already has access to this device';
  end if;

  select id into v_invite_id
  from public.device_invites
  where device_id = p_device_id
    and invitee_id = p_invitee_id
    and status = 'pending'
  limit 1;

  if v_invite_id is not null then
    update public.device_invites
    set role = p_role,
        invited_by = p_inviter_id,
        share_link_id = coalesce(p_share_link_id, share_link_id)
    where id = v_invite_id;
    return v_invite_id;
  end if;

  select coalesce(p.display_name, u.email, 'Someone')
  into v_inviter_name
  from auth.users u
  left join public.profiles p on p.id = u.id
  where u.id = p_inviter_id;

  insert into public.notifications (user_id, kind, title, body, data)
  values (
    p_invitee_id,
    'device_invite',
    'Device share invite',
    coalesce(v_inviter_name, 'Someone')
      || ' invited you to “'
      || v_device.name
      || '” as '
      || p_role
      || '.',
    jsonb_build_object(
      'device_id', v_device.id,
      'device_name', v_device.name,
      'device_type', v_device.type,
      'role', p_role,
      'inviter_id', p_inviter_id,
      'inviter_name', coalesce(v_inviter_name, 'Someone')
    )
  )
  returning id into v_notification_id;

  insert into public.device_invites (
    device_id, invitee_id, invited_by, role, share_link_id, notification_id
  ) values (
    p_device_id, p_invitee_id, p_inviter_id, p_role, p_share_link_id, v_notification_id
  )
  returning id into v_invite_id;

  update public.notifications
  set data = data || jsonb_build_object('invite_id', v_invite_id)
  where id = v_notification_id;

  return v_invite_id;
end;
$$;

create or replace function public.accept_device_invite(p_invite_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invite public.device_invites%rowtype;
  v_device public.devices%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_invite
  from public.device_invites
  where id = p_invite_id
  for update;

  if not found then
    raise exception 'Invite not found';
  end if;
  if v_invite.invitee_id <> auth.uid() then
    raise exception 'Not your invite';
  end if;
  if v_invite.status <> 'pending' then
    raise exception 'Invite is no longer pending';
  end if;

  select * into v_device from public.devices where id = v_invite.device_id;
  if not found then
    raise exception 'Device not found';
  end if;

  insert into public.device_members (device_id, user_id, role)
  values (v_invite.device_id, auth.uid(), v_invite.role)
  on conflict (device_id, user_id) do update
    set role = excluded.role,
        updated_at = now()
  where public.device_members.role <> 'owner';

  update public.device_invites
  set status = 'accepted',
      responded_at = now()
  where id = v_invite.id;

  if v_invite.notification_id is not null then
    update public.notifications
    set read_at = coalesce(read_at, now()),
        data = data || jsonb_build_object('resolved', 'accepted')
    where id = v_invite.notification_id;
  end if;

  return jsonb_build_object(
    'device_id', v_device.id,
    'type', v_device.type,
    'name', v_device.name,
    'role', v_invite.role
  );
end;
$$;

create or replace function public.decline_device_invite(p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invite public.device_invites%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_invite
  from public.device_invites
  where id = p_invite_id
  for update;

  if not found then
    raise exception 'Invite not found';
  end if;
  if v_invite.invitee_id <> auth.uid() then
    raise exception 'Not your invite';
  end if;
  if v_invite.status <> 'pending' then
    return;
  end if;

  update public.device_invites
  set status = 'declined',
      responded_at = now()
  where id = v_invite.id;

  if v_invite.notification_id is not null then
    update public.notifications
    set read_at = coalesce(read_at, now()),
        data = data || jsonb_build_object('resolved', 'declined')
    where id = v_invite.notification_id;
  end if;
end;
$$;

create or replace function public.list_my_notifications(p_limit integer default 40)
returns table (
  id uuid,
  kind text,
  title text,
  body text,
  data jsonb,
  read_at timestamptz,
  created_at timestamptz,
  invite_status text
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
    n.id,
    n.kind,
    n.title,
    n.body,
    n.data,
    n.read_at,
    n.created_at,
    coalesce(pi_by_id.status, pi_by_notif.status, di.status)
  from public.notifications n
  left join public.plant_invites pi_by_id
    on n.kind = 'plant_invite'
   and pi_by_id.id = nullif(n.data->>'invite_id', '')::uuid
  left join public.plant_invites pi_by_notif
    on n.kind = 'plant_invite'
   and pi_by_notif.notification_id = n.id
  left join public.device_invites di
    on n.kind = 'device_invite'
   and di.id = nullif(n.data->>'invite_id', '')::uuid
  where n.user_id = auth.uid()
  order by n.created_at desc
  limit greatest(1, least(coalesce(p_limit, 40), 100));
end;
$$;

create or replace function public.mark_notification_read(p_notification_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  update public.notifications
  set read_at = now()
  where id = p_notification_id
    and user_id = auth.uid()
    and read_at is null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Create named devices from header
-- ---------------------------------------------------------------------------

-- Create a named device owned by the caller, with optional member invites.

create or replace function public.create_my_device(
  p_type public.device_type,
  p_name text,
  p_member_emails text[] default '{}',
  p_member_role public.device_member_role default 'viewer'
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_device_id uuid;
  v_name text := trim(p_name);
  v_email text;
  v_invitee uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  if v_name is null or v_name = '' then
    raise exception 'Device name is required';
  end if;

  if char_length(v_name) > 80 then
    raise exception 'Device name is too long';
  end if;

  if p_member_role not in ('admin', 'operator', 'viewer') then
    raise exception 'Invalid member role';
  end if;

  insert into public.devices (owner_id, type, name)
  values (v_uid, p_type, v_name)
  returning id into v_device_id;

  insert into public.device_members (device_id, user_id, role)
  values (v_device_id, v_uid, 'owner');

  if p_member_emails is not null then
    foreach v_email in array p_member_emails
    loop
      v_email := lower(trim(v_email));
      if v_email = '' then
        continue;
      end if;

      select id into v_invitee
      from auth.users
      where lower(email) = v_email
      limit 1;

      if v_invitee is null then
        raise exception 'No Bioversee account found for %', v_email;
      end if;

      if v_invitee = v_uid then
        continue;
      end if;

      perform public.create_pending_device_invite_as(
        v_device_id,
        v_invitee,
        v_uid,
        p_member_role,
        null
      );
    end loop;
  end if;

  return v_device_id;
end;
$$;
-- Delete / rename owned devices.

create or replace function public.delete_my_device(p_device_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if not exists (
    select 1
    from public.devices d
    where d.id = p_device_id
      and d.owner_id = auth.uid()
  ) then
    raise exception 'Only the owner can delete this device';
  end if;

  delete from public.devices where id = p_device_id;
end;
$$;

create or replace function public.rename_my_device(
  p_device_id uuid,
  p_name text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := trim(p_name);
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if v_name is null or v_name = '' then
    raise exception 'Device name is required';
  end if;

  if char_length(v_name) > 80 then
    raise exception 'Device name is too long';
  end if;

  if not public.user_can_admin_device(p_device_id) then
    raise exception 'Not allowed to rename this device';
  end if;

  update public.devices
  set name = v_name
  where id = p_device_id;
end;
$$;

create or replace function public.leave_device(p_device_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if exists (
    select 1 from public.devices
    where id = p_device_id and owner_id = auth.uid()
  ) then
    raise exception 'Owners cannot leave — delete the device instead';
  end if;

  delete from public.device_members
  where device_id = p_device_id
    and user_id = auth.uid();
end;
$$;

-- ---------------------------------------------------------------------------
-- Per-device JSON config (geometry, etc.)
-- ---------------------------------------------------------------------------

alter table public.devices
  add column if not exists config jsonb not null default '{}'::jsonb;

-- Upgrade client-facing config update to deep-merge atomically.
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

-- ---------------------------------------------------------------------------
-- User appearance settings (theme / accent / language)
-- ---------------------------------------------------------------------------

-- Per-user UI preferences (theme, accent, language). Synced when signed in.

create table if not exists public.user_settings (
  user_id uuid not null references auth.users (id) on delete cascade,
  preferences jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  constraint user_settings_pkey primary key (user_id)
);

comment on table public.user_settings is
  'JSON preferences for Bioversee UI (theme, accent, language); RLS restricts to own row.';

create index if not exists user_settings_updated_at_idx
  on public.user_settings (updated_at desc);

alter table public.user_settings enable row level security;

grant select, insert, update, delete on table public.user_settings to authenticated;
-- Self-service account deletion with optional owned-device cleanup.
-- Default: keep owned devices by transferring ownership to another member
-- when possible; sole-owner devices with no other members are still removed.

create or replace function public.delete_my_account(
  p_delete_owned_devices boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
  rec record;
  new_owner uuid;
begin
  if uid is null then
    raise exception 'Not authenticated';
  end if;

  if p_delete_owned_devices then
    delete from public.devices
    where owner_id = uid;
  else
    for rec in
      select d.id
      from public.devices d
      where d.owner_id = uid
    loop
      select m.user_id
      into new_owner
      from public.device_members m
      where m.device_id = rec.id
        and m.user_id <> uid
      order by
        case m.role
          when 'admin' then 1
          when 'operator' then 2
          when 'viewer' then 3
          else 4
        end,
        m.created_at asc
      limit 1;

      if new_owner is null then
        delete from public.devices where id = rec.id;
      else
        update public.devices
        set owner_id = new_owner
        where id = rec.id;

        update public.device_members
        set role = 'owner'
        where device_id = rec.id
          and user_id = new_owner;
      end if;
    end loop;
  end if;

  -- Remove auth user; profile, memberships, settings, notifications cascade.
  delete from auth.users
  where id = uid;
end;
$$;

-- ===========================================================================
-- Device share links
-- ===========================================================================
drop policy if exists "Share links readable by device admins" on public.device_share_links;
create policy "Share links readable by device admins"
  on public.device_share_links for select
  to authenticated
  using (public.user_can_admin_device(device_id));

drop policy if exists "Share links insert by device admins" on public.device_share_links;
create policy "Share links insert by device admins"
  on public.device_share_links for insert
  to authenticated
  with check (
    public.user_can_admin_device(device_id)
    and created_by = auth.uid()
  );

drop policy if exists "Share links update by device admins" on public.device_share_links;
create policy "Share links update by device admins"
  on public.device_share_links for update
  to authenticated
  using (public.user_can_admin_device(device_id));

drop policy if exists "Share links delete by device admins" on public.device_share_links;
create policy "Share links delete by device admins"
  on public.device_share_links for delete
  to authenticated
  using (public.user_can_admin_device(device_id));

drop policy if exists "Members can leave device" on public.device_members;
create policy "Members can leave device"
  on public.device_members for delete
  to authenticated
  using (user_id = auth.uid() and role <> 'owner');

grant execute on function public.create_device_share_link(uuid, public.device_member_role, integer, integer) to authenticated;

grant execute on function public.list_device_roster(uuid) to authenticated;

grant execute on function public.revoke_device_share_link(uuid) to authenticated;

-- ===========================================================================
-- Device delete / rename / leave
-- ===========================================================================
grant execute on function public.delete_my_device(uuid) to authenticated;

grant execute on function public.rename_my_device(uuid, text) to authenticated;

grant execute on function public.leave_device(uuid) to authenticated;

-- ===========================================================================
-- User settings
-- ===========================================================================
-- Per-user UI preferences (theme, accent, language). Synced when signed in.

drop policy if exists "user_settings_select_own" on public.user_settings;
create policy "user_settings_select_own"
  on public.user_settings for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "user_settings_insert_own" on public.user_settings;
create policy "user_settings_insert_own"
  on public.user_settings for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "user_settings_update_own" on public.user_settings;
create policy "user_settings_update_own"
  on public.user_settings for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "user_settings_delete_own" on public.user_settings;
create policy "user_settings_delete_own"
  on public.user_settings for delete
  to authenticated
  using (auth.uid() = user_id);

-- ===========================================================================
-- Push tokens
-- ===========================================================================
-- iOS / Android push device tokens.
create table if not exists public.push_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  token text not null,
  platform text not null default 'ios',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint push_tokens_user_token_unique unique (user_id, token)
);

create index if not exists push_tokens_user_id_idx on public.push_tokens (user_id);

alter table public.push_tokens enable row level security;

drop policy if exists "push_tokens_select_own" on public.push_tokens;
create policy "push_tokens_select_own"
  on public.push_tokens for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "push_tokens_insert_own" on public.push_tokens;
create policy "push_tokens_insert_own"
  on public.push_tokens for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "push_tokens_update_own" on public.push_tokens;
create policy "push_tokens_update_own"
  on public.push_tokens for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

drop policy if exists "push_tokens_delete_own" on public.push_tokens;
create policy "push_tokens_delete_own"
  on public.push_tokens for delete
  to authenticated
  using (auth.uid() = user_id);

create or replace function public.upsert_my_push_token(
  p_token text,
  p_platform text default 'ios'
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
  if p_token is null or length(trim(p_token)) < 8 then
    raise exception 'Invalid token';
  end if;

  insert into public.push_tokens (user_id, token, platform, updated_at)
  values (auth.uid(), trim(p_token), coalesce(nullif(trim(p_platform), ''), 'ios'), now())
  on conflict (user_id, token)
  do update set
    platform = excluded.platform,
    updated_at = now();
end;
$$;

revoke all on function public.upsert_my_push_token(text, text) from public;

grant execute on function public.upsert_my_push_token(text, text) to authenticated;

-- ===========================================================================
-- Delete notifications
-- ===========================================================================
create or replace function public.delete_my_notification(p_notification_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  delete from public.notifications
  where id = p_notification_id
    and user_id = auth.uid();
end;
$$;

revoke all on function public.delete_my_notification(uuid) from public;

grant execute on function public.delete_my_notification(uuid) to authenticated;

drop policy if exists "Notifications delete by owner" on public.notifications;
create policy "Notifications delete by owner"
  on public.notifications for delete
  to authenticated
  using (user_id = auth.uid());

-- ===========================================================================
-- Realtime: notifications
-- ===========================================================================
-- Enable live inbox sync (web + iOS Realtime).
-- DELETE events need full row for user_id filter.
alter table public.notifications replica identity full;

do $$
begin
  alter publication supabase_realtime add table public.notifications;
exception
  when duplicate_object then
    null;
  when undefined_object then
    raise notice 'supabase_realtime publication missing — enable Realtime in Dashboard';
end $$;

-- ===========================================================================
-- Realtime: device_members read access
-- ===========================================================================
-- Allow users to SELECT their own device_members rows so Realtime can
-- deliver DELETE events when they leave a shared device.
-- (user_can_access_device is false after the membership row is gone.)

drop policy if exists "Members readable by device members" on public.device_members;
create policy "Members readable by device members"
  on public.device_members for select
  to authenticated
  using (
    user_id = auth.uid()
    or public.user_can_access_device(device_id)
  );

-- ===========================================================================
-- Realtime: devices
-- ===========================================================================
-- Live device list sync (web + iOS Realtime).
alter table public.devices replica identity full;

alter table public.device_members replica identity full;

do $$
begin
  alter publication supabase_realtime add table public.devices;
exception
  when duplicate_object then null;
  when undefined_object then
    raise notice 'supabase_realtime publication missing — enable Realtime in Dashboard';
end $$;

do $$
begin
  alter publication supabase_realtime add table public.device_members;
exception
  when duplicate_object then null;
  when undefined_object then
    raise notice 'supabase_realtime publication missing — enable Realtime in Dashboard';
end $$;

-- ===========================================================================
-- Account deletion
-- ===========================================================================
-- Self-service account deletion with optional owned-device cleanup.
-- Default: keep owned devices by transferring ownership to another member
-- when possible; sole-owner devices with no other members are still removed.

revoke all on function public.delete_my_account(boolean) from public;

grant execute on function public.delete_my_account(boolean) to authenticated;

-- ===========================================================================
-- Realtime: actuators
-- ===========================================================================
-- Live actuator sync (web + iOS Realtime) for switches and sliders.
alter table public.actuator_switches replica identity full;

alter table public.actuator_sliders replica identity full;

do $$
begin
  alter publication supabase_realtime add table public.actuator_switches;
exception
  when duplicate_object then null;
  when undefined_object then
    raise notice 'supabase_realtime publication missing — enable Realtime in Dashboard';
end $$;

do $$
begin
  alter publication supabase_realtime add table public.actuator_sliders;
exception
  when duplicate_object then null;
  when undefined_object then
    raise notice 'supabase_realtime publication missing — enable Realtime in Dashboard';
end $$;

-- ===========================================================================
-- Raspberry Pi device credentials
-- ===========================================================================
-- Requires pgcrypto (available by default on Supabase).
create extension if not exists pgcrypto with schema extensions;

-- Hash helper (sha256 hex)
create or replace function public.hash_device_api_key(p_api_key text)
returns text
language sql
immutable
set search_path = public, extensions
as $$
  select encode(extensions.digest(convert_to(p_api_key, 'utf8'), 'sha256'), 'hex');
$$;

-- Mint a one-time plaintext key for an admin of the device.
-- Returns: { credential_id, device_id, api_key, label }
create or replace function public.mint_device_credential(
  p_device_id uuid,
  p_label text default 'Raspberry Pi'
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_secret text;
  v_hash text;
  v_id uuid;
  v_label text;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if not public.user_can_admin_device(p_device_id) then
    raise exception 'Not allowed to mint credentials for this device';
  end if;

  v_label := coalesce(nullif(trim(p_label), ''), 'Raspberry Pi');
  v_secret := 'bvpi_' || encode(gen_random_bytes(24), 'hex');
  v_hash := public.hash_device_api_key(v_secret);

  insert into public.device_credentials (device_id, key_hash, label)
  values (p_device_id, v_hash, v_label)
  returning id into v_id;

  return jsonb_build_object(
    'credential_id', v_id,
    'device_id', p_device_id,
    'api_key', v_secret,
    'label', v_label
  );
end;
$$;

grant execute on function public.mint_device_credential(uuid, text) to authenticated;

grant execute on function public.hash_device_api_key(text) to authenticated;

grant execute on function public.hash_device_api_key(text) to service_role;

-- 3. Throttle last_used_at writes on verify_device_credential to avoid row-lock contention.
create or replace function public.verify_device_credential(p_api_key text)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_hash text;
  v_device_id uuid;
  v_cred_id uuid;
  v_last_used timestamptz;
begin
  if p_api_key is null or length(trim(p_api_key)) < 16 then
    return null;
  end if;

  v_hash := public.hash_device_api_key(trim(p_api_key));

  select c.id, c.device_id, c.last_used_at
    into v_cred_id, v_device_id, v_last_used
  from public.device_credentials c
  where c.key_hash = v_hash
    and c.revoked_at is null
  limit 1;

  if v_device_id is null then
    return null;
  end if;

  if v_last_used is null or v_last_used < now() - interval '15 seconds' then
    update public.device_credentials
    set last_used_at = now()
    where id = v_cred_id;
  end if;

  return v_device_id;
end;
$$;

-- Revoke a credential (admin only)
create or replace function public.revoke_device_credential(p_credential_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_device_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select device_id into v_device_id
  from public.device_credentials
  where id = p_credential_id;

  if v_device_id is null then
    raise exception 'Credential not found';
  end if;

  if not public.user_can_admin_device(v_device_id) then
    raise exception 'Not allowed';
  end if;

  update public.device_credentials
  set revoked_at = now()
  where id = p_credential_id
    and revoked_at is null;

  return found;
end;
$$;

grant execute on function public.revoke_device_credential(uuid) to authenticated;

comment on function public.mint_device_credential(uuid, text) is
  'Mint a one-time Raspberry Pi / agent API key for a device the caller admins.';

comment on function public.verify_device_credential(text) is
  'Service-role helper: map device API key → device_id.';

-- ===========================================================================
-- Signup provisioning (no auto devices)
-- ===========================================================================
-- Stop auto-provisioning four devices on signup / ensure_my_devices.
-- Users create devices with the header + button (create_my_device).
-- Also allow reading owner profiles for shared-device avatars.

drop policy if exists "Profiles readable by self or device peers" on public.profiles;
create policy "Profiles readable by self or device peers"
  on public.profiles for select
  to authenticated
  using (
    auth.uid() = id
    or exists (
      select 1
      from public.devices d
      join public.device_members m on m.device_id = d.id
      where m.user_id = auth.uid()
        and d.owner_id = profiles.id
    )
  );

-- ===========================================================================
-- Storage: avatars bucket
-- ===========================================================================
-- Avatar uploads for account profile pictures.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  true,
  2097152,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Avatar images are publicly readable" on storage.objects;
create policy "Avatar images are publicly readable"
  on storage.objects for select
  using (bucket_id = 'avatars');

drop policy if exists "Users can upload their own avatar" on storage.objects;
create policy "Users can upload their own avatar"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Users can update their own avatar" on storage.objects;
create policy "Users can update their own avatar"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  )
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "Users can delete their own avatar" on storage.objects;
create policy "Users can delete their own avatar"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

-- ===========================================================================
-- Create device
-- ===========================================================================
-- ---------------------------------------------------------------------------
-- create_my_device — require / default plant
-- ---------------------------------------------------------------------------

create or replace function public.create_my_device(
  p_type public.device_type,
  p_name text,
  p_member_emails text[] default '{}',
  p_member_role public.device_member_role default 'viewer',
  p_plant_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_device_id uuid;
  v_name text := trim(p_name);
  v_email text;
  v_invitee uuid;
  v_plant uuid := p_plant_id;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  if v_name is null or v_name = '' then
    raise exception 'Device name is required';
  end if;

  if char_length(v_name) > 80 then
    raise exception 'Device name is too long';
  end if;

  if p_member_role not in ('admin', 'operator', 'viewer') then
    raise exception 'Invalid member role';
  end if;

  if v_plant is null then
    v_plant := public.ensure_my_default_plant();
  elsif not public.user_owns_plant(v_plant) then
    raise exception 'Plant not found';
  end if;

  insert into public.devices (owner_id, type, name, plant_id)
  values (v_uid, p_type, v_name, v_plant)
  returning id into v_device_id;

  insert into public.device_members (device_id, user_id, role)
  values (v_device_id, v_uid, 'owner');

  if p_member_emails is not null then
    foreach v_email in array p_member_emails
    loop
      v_email := lower(trim(v_email));
      if v_email = '' then
        continue;
      end if;

      select id into v_invitee
      from auth.users
      where lower(email) = v_email
      limit 1;

      if v_invitee is null then
        raise exception 'No Bioversee account found for %', v_email;
      end if;

      if v_invitee = v_uid then
        continue;
      end if;

      perform public.create_pending_device_invite_as(
        v_device_id,
        v_invitee,
        v_uid,
        p_member_role,
        null
      );
    end loop;
  end if;

  return v_device_id;
end;
$$;

-- ===========================================================================
-- Plants and the production-line graph
-- ===========================================================================
-- Plants: workspace grouping for devices + production-line graph.
-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.plants (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  name text not null,
  settings jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.plants
  add column if not exists settings jsonb not null default '{}'::jsonb;

create index if not exists plants_owner_idx on public.plants (owner_id);

drop trigger if exists plants_set_updated_at on public.plants;
create trigger plants_set_updated_at
  before update on public.plants
  for each row execute function public.set_updated_at();

-- Nullable first so we can backfill existing rows.
alter table public.devices
  add column if not exists plant_id uuid references public.plants (id) on delete restrict;

create index if not exists devices_plant_idx on public.devices (plant_id);

create table if not exists public.plant_connections (
  id uuid primary key default gen_random_uuid(),
  plant_id uuid not null references public.plants (id) on delete cascade,
  source_device_id uuid not null references public.devices (id) on delete cascade,
  target_device_id uuid not null references public.devices (id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (plant_id, source_device_id, target_device_id),
  check (source_device_id <> target_device_id)
);

create index if not exists plant_connections_plant_idx
  on public.plant_connections (plant_id);

create table if not exists public.plant_node_layouts (
  plant_id uuid not null references public.plants (id) on delete cascade,
  device_id uuid not null references public.devices (id) on delete cascade,
  x double precision not null default 0,
  y double precision not null default 0,
  updated_at timestamptz not null default now(),
  primary key (plant_id, device_id)
);

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.user_owns_plant(p_plant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.plants p
    where p.id = p_plant_id and p.owner_id = auth.uid()
  );
$$;

-- ---------------------------------------------------------------------------
-- Plant CRUD: keep owner in plant_members
-- ---------------------------------------------------------------------------

create or replace function public.ensure_my_default_plant()
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_plant_id uuid;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select id into v_plant_id
  from public.plants
  where owner_id = v_uid
  order by created_at asc
  limit 1;

  if v_plant_id is null then
    insert into public.plants (owner_id, name)
    values (v_uid, 'My plant')
    returning id into v_plant_id;
  end if;

  insert into public.plant_members (plant_id, user_id, role)
  values (v_plant_id, v_uid, 'owner')
  on conflict (plant_id, user_id) do nothing;

  return v_plant_id;
end;
$$;

grant execute on function public.ensure_my_default_plant() to authenticated;

-- Backfill: one default plant per user that owns devices (or any user with none yet when they call ensure).
do $$
declare
  r record;
  v_plant uuid;
begin
  for r in
    select distinct owner_id from public.devices
  loop
    select id into v_plant
    from public.plants
    where owner_id = r.owner_id
    order by created_at asc
    limit 1;

    if v_plant is null then
      insert into public.plants (owner_id, name)
      values (r.owner_id, 'My plant')
      returning id into v_plant;
    end if;

    update public.devices
    set plant_id = v_plant
    where owner_id = r.owner_id
      and plant_id is null;
  end loop;
end;
$$;

-- Enforce NOT NULL after backfill (devices without plant should not remain).
-- Orphans (no owner match) get a plant from ensure path; leftover nulls stay until owned.
update public.devices d
set plant_id = (
  select p.id from public.plants p
  where p.owner_id = d.owner_id
  order by p.created_at asc
  limit 1
)
where d.plant_id is null
  and exists (select 1 from public.plants p where p.owner_id = d.owner_id);

-- Only set NOT NULL if no nulls remain.
do $$
begin
  if not exists (select 1 from public.devices where plant_id is null) then
    alter table public.devices alter column plant_id set not null;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Connection integrity
-- ---------------------------------------------------------------------------

create or replace function public.plant_connection_devices_in_plant()
returns trigger
language plpgsql
as $$
begin
  if not exists (
    select 1 from public.devices d
    where d.id = new.source_device_id and d.plant_id = new.plant_id
  ) then
    raise exception 'Source device is not in this plant';
  end if;
  if not exists (
    select 1 from public.devices d
    where d.id = new.target_device_id and d.plant_id = new.plant_id
  ) then
    raise exception 'Target device is not in this plant';
  end if;
  return new;
end;
$$;

drop trigger if exists plant_connections_check_devices on public.plant_connections;
create trigger plant_connections_check_devices
  before insert or update on public.plant_connections
  for each row execute function public.plant_connection_devices_in_plant();

create or replace function public.plant_layout_device_in_plant()
returns trigger
language plpgsql
as $$
begin
  if not exists (
    select 1 from public.devices d
    where d.id = new.device_id and d.plant_id = new.plant_id
  ) then
    raise exception 'Device is not in this plant';
  end if;
  return new;
end;
$$;

drop trigger if exists plant_node_layouts_check_device on public.plant_node_layouts;
create trigger plant_node_layouts_check_device
  before insert or update on public.plant_node_layouts
  for each row execute function public.plant_layout_device_in_plant();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------

alter table public.plants enable row level security;

alter table public.plant_connections enable row level security;

alter table public.plant_node_layouts enable row level security;

drop policy if exists "Plants insert by owner self" on public.plants;
create policy "Plants insert by owner self"
  on public.plants for insert
  with check (owner_id = auth.uid());

drop policy if exists "Plants update by owner" on public.plants;
create policy "Plants update by owner"
  on public.plants for update
  using (owner_id = auth.uid());

drop policy if exists "Plants delete by owner" on public.plants;
create policy "Plants delete by owner"
  on public.plants for delete
  using (owner_id = auth.uid());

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

create or replace function public.rename_my_plant(p_plant_id uuid, p_name text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := trim(p_name);
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if not public.user_owns_plant(p_plant_id) then
    raise exception 'Plant not found';
  end if;
  if v_name is null or v_name = '' then
    raise exception 'Plant name is required';
  end if;

  update public.plants set name = v_name where id = p_plant_id;
end;
$$;

grant execute on function public.rename_my_plant(uuid, text) to authenticated;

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

grant execute on function public.create_my_device(
  public.device_type,
  text,
  text[],
  public.device_member_role,
  uuid
) to authenticated;

-- Keep 4-arg grant working for older clients (Postgres overloads).
grant execute on function public.create_my_device(
  public.device_type,
  text,
  text[],
  public.device_member_role
) to authenticated;

-- ---------------------------------------------------------------------------
-- Card snapshots (latest sensors per device)
-- ---------------------------------------------------------------------------

create or replace function public.device_card_snapshots(p_device_ids uuid[])
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_result jsonb := '[]'::jsonb;
  v_id uuid;
  v_device record;
  v_metrics jsonb;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  if p_device_ids is null then
    return v_result;
  end if;

  foreach v_id in array p_device_ids
  loop
    if not public.user_can_access_device(v_id) then
      continue;
    end if;

    select d.id, d.name, d.type, d.plant_id, d.updated_at
    into v_device
    from public.devices d
    where d.id = v_id;

    if not found then
      continue;
    end if;

    select coalesce(jsonb_agg(m order by m->>'name'), '[]'::jsonb)
    into v_metrics
    from (
      select distinct on (s.name)
        jsonb_build_object(
          'name', s.name,
          'value', s.value,
          'created_at', s.created_at
        ) as m
      from public.sensors s
      where s.device_id = v_id
      order by s.name, s.created_at desc
      limit 8
    ) q;

    v_result := v_result || jsonb_build_array(
      jsonb_build_object(
        'id', v_device.id,
        'name', v_device.name,
        'type', v_device.type,
        'plant_id', v_device.plant_id,
        'updated_at', v_device.updated_at,
        'metrics', coalesce(v_metrics, '[]'::jsonb)
      )
    );
  end loop;

  return v_result;
end;
$$;

grant execute on function public.device_card_snapshots(uuid[]) to authenticated;

-- ===========================================================================
-- Notifications and device invites
-- ===========================================================================
drop policy if exists "Notifications readable by owner" on public.notifications;
create policy "Notifications readable by owner"
  on public.notifications for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "Notifications update by owner" on public.notifications;
create policy "Notifications update by owner"
  on public.notifications for update
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "Invites readable by parties" on public.device_invites;
create policy "Invites readable by parties"
  on public.device_invites for select
  to authenticated
  using (
    invitee_id = auth.uid()
    or invited_by = auth.uid()
    or public.user_can_admin_device(device_id)
  );

grant execute on function public.create_pending_device_invite_as(uuid, uuid, uuid, public.device_member_role, uuid) to authenticated;

grant execute on function public.accept_device_invite(uuid) to authenticated;

grant execute on function public.decline_device_invite(uuid) to authenticated;

grant execute on function public.mark_notification_read(uuid) to authenticated;

grant execute on function public.invite_device_member_by_email(uuid, text, public.device_member_role) to authenticated;

grant execute on function public.redeem_device_share_link(text) to authenticated;

-- ===========================================================================
-- Pipe fittings
-- ===========================================================================
-- Pipe fittings on the blueprint: new device type + handle-aware connections.
-- ---------------------------------------------------------------------------
-- device_type: pipe_fitting
-- ---------------------------------------------------------------------------

do $$
begin
  alter type public.device_type add value if not exists 'pipe_fitting';
exception
  when duplicate_object then null;
end $$;

-- ---------------------------------------------------------------------------
-- plant_connections: per-handle endpoints
-- ---------------------------------------------------------------------------

alter table public.plant_connections
  add column if not exists source_handle text;

alter table public.plant_connections
  add column if not exists target_handle text;

update public.plant_connections
set source_handle = 'outlet'
where source_handle is null;

update public.plant_connections
set target_handle = 'inlet'
where target_handle is null;

alter table public.plant_connections
  alter column source_handle set default 'outlet';

alter table public.plant_connections
  alter column target_handle set default 'inlet';

alter table public.plant_connections
  alter column source_handle set not null;

alter table public.plant_connections
  alter column target_handle set not null;

alter table public.plant_connections
  drop constraint if exists plant_connections_plant_id_source_device_id_target_device_id_key;

alter table public.plant_connections
  drop constraint if exists plant_connections_unique_pair;

do $$
begin
  alter table public.plant_connections
    add constraint plant_connections_unique_handles
    unique (plant_id, source_device_id, source_handle, target_device_id, target_handle);
exception
  when duplicate_object or duplicate_table then null;
end $$;

-- ===========================================================================
-- Device config
-- ===========================================================================
comment on column public.devices.config is
  'Type-specific device configuration (e.g. bioreactor geometry).';

-- 1. Recursive JSONB object merge so partial patches (e.g. controller.host or terminal_req)
--    never wipe sibling keys inside nested objects.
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

-- ===========================================================================
-- PLC live link (Realtime Broadcast tickets, config merge)
-- ===========================================================================
-- Sub-60ms PLC <-> website live link: Realtime Broadcast auth tickets,
-- recursive JSONB config merge, sensors Realtime publication and the
-- credential lock throttle.

grant execute on function public.jsonb_deep_merge(jsonb, jsonb) to authenticated, service_role;

grant execute on function public.update_my_device_config(uuid, jsonb) to authenticated;

-- Service-role atomic config merge for pi-ingest (prevents read-modify-write races).
create or replace function public.merge_device_config(
  p_device_id uuid,
  p_patch jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_merged jsonb;
begin
  if p_patch is null or jsonb_typeof(p_patch) <> 'object' then
    raise exception 'Patch must be a JSON object';
  end if;

  update public.devices
  set config = public.jsonb_deep_merge(coalesce(config, '{}'::jsonb), p_patch)
  where id = p_device_id
  returning config into v_merged;

  if v_merged is null then
    raise exception 'Device not found';
  end if;

  return v_merged;
end;
$$;

revoke all on function public.merge_device_config(uuid, jsonb) from public, anon, authenticated;

grant execute on function public.merge_device_config(uuid, jsonb) to service_role;

-- 2. Per-device cryptographic secret for HMAC-authenticated Realtime Broadcast & live PTY frames.
create table if not exists public.device_live_secrets (
  device_id uuid primary key references public.devices (id) on delete cascade,
  secret_hex text not null,
  created_at timestamptz not null default now()
);

alter table public.device_live_secrets enable row level security;

-- No RLS policies: direct table access is denied to anon/authenticated clients.

create or replace function public.ensure_device_live_secret(p_device_id uuid)
returns text
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_secret text;
begin
  select secret_hex into v_secret
  from public.device_live_secrets
  where device_id = p_device_id;

  if v_secret is not null then
    return v_secret;
  end if;

  v_secret := encode(extensions.gen_random_bytes(32), 'hex');

  insert into public.device_live_secrets (device_id, secret_hex)
  values (p_device_id, v_secret)
  on conflict (device_id) do update
    set secret_hex = public.device_live_secrets.secret_hex
  returning secret_hex into v_secret;

  return v_secret;
end;
$$;

revoke all on function public.ensure_device_live_secret(uuid) from public, anon, authenticated;

grant execute on function public.ensure_device_live_secret(uuid) to service_role;

-- Mint a short-lived capability ticket + derived per-session signing key for an authorized member.
-- The raw device secret never leaves the server/PLC; the derived client_key is never broadcast.
create or replace function public.get_device_live_ticket(p_device_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_uid uuid := auth.uid();
  v_role public.device_member_role;
  v_secret text;
  v_sid text;
  v_exp bigint;
  v_payload text;
  v_sig text;
  v_ticket text;
  v_client_key text;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select m.role into v_role
  from public.device_members m
  where m.device_id = p_device_id
    and m.user_id = v_uid
  limit 1;

  if v_role is null then
    raise exception 'Not allowed to access this device';
  end if;

  v_secret := public.ensure_device_live_secret(p_device_id);
  v_sid := encode(extensions.gen_random_bytes(12), 'hex');
  v_exp := floor(extract(epoch from (now() + interval '2 hours')))::bigint;

  v_payload := p_device_id::text || ':' || v_uid::text || ':' || v_role::text || ':' || v_sid || ':' || v_exp::text;
  v_sig := encode(
    extensions.hmac(convert_to(v_payload, 'utf8'), decode(v_secret, 'hex'), 'sha256'),
    'hex'
  );
  v_ticket := v_payload || '.' || v_sig;

  v_client_key := encode(
    extensions.hmac(convert_to('client:' || v_ticket, 'utf8'), decode(v_secret, 'hex'), 'sha256'),
    'hex'
  );

  return jsonb_build_object(
    'device_id', p_device_id,
    'role', v_role,
    'sid', v_sid,
    'exp', v_exp,
    'ticket', v_ticket,
    'client_key', v_client_key
  );
end;
$$;

grant execute on function public.get_device_live_ticket(uuid) to authenticated;

revoke all on function public.verify_device_credential(text) from public;

grant execute on function public.verify_device_credential(text) to service_role;

-- 4. Publish public.sensors to Supabase Realtime for durable history sync.
alter table public.sensors replica identity full;

do $$
begin
  alter publication supabase_realtime add table public.sensors;
exception
  when duplicate_object then null;
  when undefined_object then
    raise notice 'supabase_realtime publication missing — enable Realtime in Dashboard';
end $$;

-- ===========================================================================
-- Plant sharing: members, invites, share links
-- ===========================================================================
-- Plant-level membership, invites, and share links.
-- Users belong to a plant (owner / admin / operator / viewer). Device access
-- follows the plant role.
-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.plant_members (
  id uuid primary key default gen_random_uuid(),
  plant_id uuid not null references public.plants (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.device_member_role not null default 'viewer',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (plant_id, user_id)
);

create index if not exists plant_members_user_idx on public.plant_members (user_id);

create index if not exists plant_members_plant_idx on public.plant_members (plant_id);

drop trigger if exists plant_members_set_updated_at on public.plant_members;
create trigger plant_members_set_updated_at
  before update on public.plant_members
  for each row execute function public.set_updated_at();

create table if not exists public.plant_share_links (
  id uuid primary key default gen_random_uuid(),
  plant_id uuid not null references public.plants (id) on delete cascade,
  token text not null unique,
  role public.device_member_role not null,
  created_by uuid not null references auth.users (id) on delete cascade,
  expires_at timestamptz,
  revoked_at timestamptz,
  use_count integer not null default 0,
  max_uses integer,
  created_at timestamptz not null default now(),
  constraint plant_share_links_role_check
    check (role in ('admin', 'operator', 'viewer')),
  constraint plant_share_links_max_uses_check
    check (max_uses is null or max_uses > 0)
);

create index if not exists plant_share_links_plant_idx
  on public.plant_share_links (plant_id);

create table if not exists public.plant_invites (
  id uuid primary key default gen_random_uuid(),
  plant_id uuid not null references public.plants (id) on delete cascade,
  invitee_id uuid not null references auth.users (id) on delete cascade,
  invited_by uuid not null references auth.users (id) on delete cascade,
  role public.device_member_role not null,
  status text not null default 'pending',
  share_link_id uuid references public.plant_share_links (id) on delete set null,
  notification_id uuid references public.notifications (id) on delete set null,
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  constraint plant_invites_role_check
    check (role in ('admin', 'operator', 'viewer')),
  constraint plant_invites_status_check
    check (status in ('pending', 'accepted', 'declined', 'revoked'))
);

create unique index if not exists plant_invites_pending_unique
  on public.plant_invites (plant_id, invitee_id)
  where status = 'pending';

create index if not exists plant_invites_invitee_idx
  on public.plant_invites (invitee_id, status, created_at desc);

alter table public.plant_members enable row level security;

alter table public.plant_share_links enable row level security;

alter table public.plant_invites enable row level security;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

create or replace function public.user_is_plant_member(p_plant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.plant_members m
    where m.plant_id = p_plant_id and m.user_id = auth.uid()
  )
  or exists (
    select 1 from public.plants p
    where p.id = p_plant_id and p.owner_id = auth.uid()
  );
$$;

create or replace function public.user_can_admin_plant(p_plant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.plant_members m
    where m.plant_id = p_plant_id
      and m.user_id = auth.uid()
      and m.role in ('owner', 'admin')
  )
  or exists (
    select 1 from public.plants p
    where p.id = p_plant_id and p.owner_id = auth.uid()
  );
$$;

grant execute on function public.user_is_plant_member(uuid) to authenticated;

grant execute on function public.user_can_admin_plant(uuid) to authenticated;

-- Keep every device in a plant in step with plant_members (never demote a device owner).
create or replace function public.sync_user_to_plant_devices(
  p_plant_id uuid,
  p_user_id uuid,
  p_role public.device_member_role,
  p_remove boolean default false
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_remove then
    delete from public.device_members m
    using public.devices d
    where m.device_id = d.id
      and d.plant_id = p_plant_id
      and m.user_id = p_user_id
      and m.role <> 'owner';
    return;
  end if;

  if p_role = 'owner' then
    return;
  end if;

  insert into public.device_members (device_id, user_id, role)
  select d.id, p_user_id, p_role
  from public.devices d
  where d.plant_id = p_plant_id
    and d.owner_id <> p_user_id
  on conflict (device_id, user_id) do update
    set role = excluded.role,
        updated_at = now()
    where public.device_members.role <> 'owner';
end;
$$;

create or replace function public.plant_members_sync_devices()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    perform public.sync_user_to_plant_devices(
      old.plant_id, old.user_id, old.role, true
    );
    return old;
  end if;

  perform public.sync_user_to_plant_devices(
    new.plant_id, new.user_id, new.role, false
  );
  return new;
end;
$$;

drop trigger if exists plant_members_sync_devices on public.plant_members;
create trigger plant_members_sync_devices
  after insert or update of role on public.plant_members
  for each row execute function public.plant_members_sync_devices();

drop trigger if exists plant_members_sync_devices_del on public.plant_members;
create trigger plant_members_sync_devices_del
  after delete on public.plant_members
  for each row execute function public.plant_members_sync_devices();

-- New machines inherit everyone already on the plant.
create or replace function public.devices_inherit_plant_members()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.device_members (device_id, user_id, role)
  select new.id, m.user_id, m.role
  from public.plant_members m
  where m.plant_id = new.plant_id
    and m.user_id <> new.owner_id
    and m.role <> 'owner'
  on conflict (device_id, user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists devices_inherit_plant_members on public.devices;
create trigger devices_inherit_plant_members
  after insert on public.devices
  for each row execute function public.devices_inherit_plant_members();

drop policy if exists "Plant members readable by members" on public.plant_members;
create policy "Plant members readable by members"
  on public.plant_members for select
  to authenticated
  using (public.user_is_plant_member(plant_id));

drop policy if exists "Plant share links by admins" on public.plant_share_links;
create policy "Plant share links by admins"
  on public.plant_share_links for all
  to authenticated
  using (public.user_can_admin_plant(plant_id))
  with check (public.user_can_admin_plant(plant_id) and created_by = auth.uid());

drop policy if exists "Plant invites readable by parties" on public.plant_invites;
create policy "Plant invites readable by parties"
  on public.plant_invites for select
  to authenticated
  using (
    invitee_id = auth.uid()
    or invited_by = auth.uid()
    or public.user_can_admin_plant(plant_id)
  );

drop policy if exists "Plants readable by owner" on public.plants;
create policy "Plants readable by owner"
  on public.plants for select
  using (
    owner_id = auth.uid()
    or public.user_is_plant_member(id)
  );

drop policy if exists "Plant connections readable by members" on public.plant_connections;
create policy "Plant connections readable by members"
  on public.plant_connections for select
  using (public.user_is_plant_member(plant_id));

drop policy if exists "Plant connections writable by admins" on public.plant_connections;
create policy "Plant connections writable by admins"
  on public.plant_connections for all
  using (public.user_can_admin_plant(plant_id))
  with check (public.user_can_admin_plant(plant_id));

drop policy if exists "Plant layouts readable by members" on public.plant_node_layouts;
create policy "Plant layouts readable by members"
  on public.plant_node_layouts for select
  using (public.user_is_plant_member(plant_id));

drop policy if exists "Plant layouts writable by admins" on public.plant_node_layouts;
create policy "Plant layouts writable by admins"
  on public.plant_node_layouts for all
  using (public.user_can_admin_plant(plant_id))
  with check (public.user_can_admin_plant(plant_id));

-- ---------------------------------------------------------------------------
-- Backfill from existing plants + device memberships
-- ---------------------------------------------------------------------------

insert into public.plant_members (plant_id, user_id, role)
select p.id, p.owner_id, 'owner'::public.device_member_role
from public.plants p
on conflict (plant_id, user_id) do nothing;

insert into public.plant_members (plant_id, user_id, role)
select
  d.plant_id,
  m.user_id,
  case
    when bool_or(m.role = 'admin') then 'admin'::public.device_member_role
    when bool_or(m.role = 'operator') then 'operator'::public.device_member_role
    else 'viewer'::public.device_member_role
  end
from public.device_members m
join public.devices d on d.id = m.device_id
where m.role <> 'owner'
  and d.plant_id is not null
group by d.plant_id, m.user_id
on conflict (plant_id, user_id) do nothing;

-- Push plant roles onto every machine in the plant (skip device owners).
insert into public.device_members (device_id, user_id, role)
select d.id, pm.user_id, pm.role
from public.plant_members pm
join public.devices d on d.plant_id = pm.plant_id
where pm.role <> 'owner'
  and d.owner_id <> pm.user_id
on conflict (device_id, user_id) do update
  set role = excluded.role,
      updated_at = now()
  where public.device_members.role <> 'owner';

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

-- ---------------------------------------------------------------------------
-- Roster / invites / links
-- ---------------------------------------------------------------------------

create or replace function public.list_plant_roster(p_plant_id uuid)
returns table (
  member_id uuid,
  user_id uuid,
  role public.device_member_role,
  display_name text,
  avatar_url text,
  email text,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if not public.user_is_plant_member(p_plant_id) then
    raise exception 'Not allowed';
  end if;

  return query
  select
    m.id,
    m.user_id,
    m.role,
    coalesce(p.display_name, u.email, 'Member')::text,
    p.avatar_url,
    u.email::text,
    m.created_at
  from public.plant_members m
  left join public.profiles p on p.id = m.user_id
  left join auth.users u on u.id = m.user_id
  where m.plant_id = p_plant_id
  order by
    case m.role
      when 'owner' then 0
      when 'admin' then 1
      when 'operator' then 2
      else 3
    end,
    m.created_at;
end;
$$;

create or replace function public.create_pending_plant_invite_as(
  p_plant_id uuid,
  p_invitee_id uuid,
  p_inviter_id uuid,
  p_role public.device_member_role,
  p_share_link_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plant public.plants%rowtype;
  v_inviter_name text;
  v_invite_id uuid;
  v_notification_id uuid;
begin
  if p_role not in ('admin', 'operator', 'viewer') then
    raise exception 'Invalid invite role';
  end if;
  if p_invitee_id = p_inviter_id then
    raise exception 'You already have access';
  end if;

  select * into v_plant from public.plants where id = p_plant_id;
  if not found then
    raise exception 'Plant not found';
  end if;

  if exists (
    select 1 from public.plant_members
    where plant_id = p_plant_id
      and user_id = p_invitee_id
  ) then
    raise exception 'User already has access to this plant';
  end if;

  select id into v_invite_id
  from public.plant_invites
  where plant_id = p_plant_id
    and invitee_id = p_invitee_id
    and status = 'pending'
  limit 1;

  if v_invite_id is not null then
    update public.plant_invites
    set role = p_role,
        invited_by = p_inviter_id,
        share_link_id = coalesce(p_share_link_id, share_link_id)
    where id = v_invite_id;
    return v_invite_id;
  end if;

  select coalesce(p.display_name, u.email, 'Someone')
  into v_inviter_name
  from auth.users u
  left join public.profiles p on p.id = u.id
  where u.id = p_inviter_id;

  insert into public.notifications (user_id, kind, title, body, data)
  values (
    p_invitee_id,
    'plant_invite',
    'Plant share invite',
    coalesce(v_inviter_name, 'Someone')
      || ' invited you to “'
      || v_plant.name
      || '” as '
      || p_role
      || '.',
    jsonb_build_object(
      'plant_id', v_plant.id,
      'plant_name', v_plant.name,
      'role', p_role,
      'inviter_id', p_inviter_id,
      'inviter_name', coalesce(v_inviter_name, 'Someone')
    )
  )
  returning id into v_notification_id;

  insert into public.plant_invites (
    plant_id, invitee_id, invited_by, role, share_link_id, notification_id
  ) values (
    p_plant_id, p_invitee_id, p_inviter_id, p_role, p_share_link_id, v_notification_id
  )
  returning id into v_invite_id;

  update public.notifications
  set data = data || jsonb_build_object('invite_id', v_invite_id)
  where id = v_notification_id;

  return v_invite_id;
end;
$$;

create or replace function public.invite_plant_member_by_email(
  p_plant_id uuid,
  p_email text,
  p_role public.device_member_role default 'viewer'
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid;
  v_email text := lower(trim(p_email));
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if not public.user_can_admin_plant(p_plant_id) then
    raise exception 'Not allowed to invite to this plant';
  end if;
  if p_role not in ('admin', 'operator', 'viewer') then
    raise exception 'Invalid invite role';
  end if;
  if v_email = '' then
    raise exception 'Email required';
  end if;

  select id into v_uid
  from auth.users
  where lower(email) = v_email
  limit 1;

  if v_uid is null then
    raise exception 'No Bioversee account found for that email';
  end if;

  perform public.create_pending_plant_invite_as(
    p_plant_id, v_uid, auth.uid(), p_role, null
  );
end;
$$;

create or replace function public.create_plant_share_link(
  p_plant_id uuid,
  p_role public.device_member_role default 'viewer',
  p_expires_hours integer default 168,
  p_max_uses integer default null
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_token text;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if not public.user_can_admin_plant(p_plant_id) then
    raise exception 'Not allowed to share this plant';
  end if;
  if p_role not in ('admin', 'operator', 'viewer') then
    raise exception 'Invalid share role';
  end if;

  v_token := encode(extensions.gen_random_bytes(24), 'hex');

  insert into public.plant_share_links (
    plant_id, token, role, created_by, expires_at, max_uses
  ) values (
    p_plant_id,
    v_token,
    p_role,
    auth.uid(),
    case
      when p_expires_hours is null then null
      else now() + make_interval(hours => p_expires_hours)
    end,
    p_max_uses
  );

  return v_token;
end;
$$;

create or replace function public.redeem_plant_share_link(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_link public.plant_share_links%rowtype;
  v_plant public.plants%rowtype;
  v_uid uuid := auth.uid();
  v_member_role public.device_member_role;
begin
  if v_uid is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_link
  from public.plant_share_links
  where token = p_token
  for update;

  if not found then
    raise exception 'Invite link not found';
  end if;
  if v_link.revoked_at is not null then
    raise exception 'Invite link revoked';
  end if;
  if v_link.expires_at is not null and v_link.expires_at < now() then
    raise exception 'Invite link expired';
  end if;
  if v_link.max_uses is not null and v_link.use_count >= v_link.max_uses then
    raise exception 'Invite link has no uses left';
  end if;

  select * into v_plant from public.plants where id = v_link.plant_id;
  if not found then
    raise exception 'Plant not found';
  end if;

  if exists (
    select 1 from public.plant_members
    where plant_id = v_link.plant_id and user_id = v_uid
  ) then
    select role into v_member_role
    from public.plant_members
    where plant_id = v_link.plant_id and user_id = v_uid;

    return jsonb_build_object(
      'status', 'already_member',
      'plant_id', v_plant.id,
      'name', v_plant.name,
      'role', coalesce(v_member_role, v_link.role)
    );
  end if;

  -- Opening a share link is consent: join immediately (no bell step).
  insert into public.plant_members (plant_id, user_id, role)
  values (v_link.plant_id, v_uid, v_link.role)
  on conflict (plant_id, user_id) do update
    set role = excluded.role,
        updated_at = now()
    where public.plant_members.role <> 'owner';

  -- Clear any leftover pending invite/notification for this plant.
  update public.plant_invites
  set status = 'accepted',
      responded_at = coalesce(responded_at, now())
  where plant_id = v_link.plant_id
    and invitee_id = v_uid
    and status = 'pending';

  update public.notifications n
  set read_at = coalesce(n.read_at, now()),
      data = n.data || jsonb_build_object('resolved', 'accepted')
  from public.plant_invites i
  where i.notification_id = n.id
    and i.plant_id = v_link.plant_id
    and i.invitee_id = v_uid
    and i.status = 'accepted';

  update public.plant_share_links
  set use_count = use_count + 1
  where id = v_link.id;

  return jsonb_build_object(
    'status', 'joined',
    'plant_id', v_plant.id,
    'name', v_plant.name,
    'role', v_link.role
  );
end;
$$;

create or replace function public.redeem_share_link(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (select 1 from public.plant_share_links where token = p_token) then
    return public.redeem_plant_share_link(p_token);
  end if;
  return public.redeem_device_share_link(p_token);
end;
$$;

create or replace function public.accept_plant_invite(p_invite_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invite public.plant_invites%rowtype;
  v_plant public.plants%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_invite
  from public.plant_invites
  where id = p_invite_id
  for update;

  if not found then
    raise exception 'Invite not found';
  end if;
  if v_invite.invitee_id <> auth.uid() then
    raise exception 'Not your invite';
  end if;
  if v_invite.status <> 'pending' then
    raise exception 'Invite is no longer pending';
  end if;

  select * into v_plant from public.plants where id = v_invite.plant_id;
  if not found then
    raise exception 'Plant not found';
  end if;

  insert into public.plant_members (plant_id, user_id, role)
  values (v_invite.plant_id, auth.uid(), v_invite.role)
  on conflict (plant_id, user_id) do update
    set role = excluded.role,
        updated_at = now()
    where public.plant_members.role <> 'owner';

  update public.plant_invites
  set status = 'accepted',
      responded_at = now()
  where id = v_invite.id;

  if v_invite.notification_id is not null then
    update public.notifications
    set read_at = coalesce(read_at, now()),
        data = data || jsonb_build_object('resolved', 'accepted')
    where id = v_invite.notification_id;
  end if;

  return jsonb_build_object(
    'plant_id', v_plant.id,
    'name', v_plant.name,
    'role', v_invite.role
  );
end;
$$;

create or replace function public.decline_plant_invite(p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invite public.plant_invites%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_invite
  from public.plant_invites
  where id = p_invite_id
  for update;

  if not found then
    raise exception 'Invite not found';
  end if;
  if v_invite.invitee_id <> auth.uid() then
    raise exception 'Not your invite';
  end if;
  if v_invite.status <> 'pending' then
    return;
  end if;

  update public.plant_invites
  set status = 'declined',
      responded_at = now()
  where id = v_invite.id;

  if v_invite.notification_id is not null then
    update public.notifications
    set read_at = coalesce(read_at, now()),
        data = data || jsonb_build_object('resolved', 'declined')
    where id = v_invite.notification_id;
  end if;
end;
$$;

create or replace function public.revoke_plant_share_link(p_link_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_plant_id uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select plant_id into v_plant_id
  from public.plant_share_links
  where id = p_link_id;

  if v_plant_id is null then
    raise exception 'Link not found';
  end if;
  if not public.user_can_admin_plant(v_plant_id) then
    raise exception 'Not allowed';
  end if;

  update public.plant_share_links
  set revoked_at = now()
  where id = p_link_id
    and revoked_at is null;
end;
$$;

create or replace function public.update_plant_member_role(
  p_member_id uuid,
  p_role public.device_member_role
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member public.plant_members%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if p_role not in ('admin', 'operator', 'viewer') then
    raise exception 'Invalid role';
  end if;

  select * into v_member from public.plant_members where id = p_member_id;
  if not found then
    raise exception 'Member not found';
  end if;
  if v_member.role = 'owner' then
    raise exception 'Cannot change the owner';
  end if;
  if not public.user_can_admin_plant(v_member.plant_id) then
    raise exception 'Not allowed';
  end if;

  update public.plant_members
  set role = p_role
  where id = p_member_id;
end;
$$;

create or replace function public.remove_plant_member(p_member_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_member public.plant_members%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  select * into v_member from public.plant_members where id = p_member_id;
  if not found then
    raise exception 'Member not found';
  end if;
  if v_member.role = 'owner' then
    raise exception 'Cannot remove the owner';
  end if;
  if not public.user_can_admin_plant(v_member.plant_id) then
    raise exception 'Not allowed';
  end if;

  delete from public.plant_members where id = p_member_id;
end;
$$;

create or replace function public.leave_plant(p_plant_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;

  if exists (
    select 1 from public.plant_members
    where plant_id = p_plant_id
      and user_id = auth.uid()
      and role = 'owner'
  ) then
    raise exception 'Owners cannot leave their plant';
  end if;

  delete from public.plant_members
  where plant_id = p_plant_id
    and user_id = auth.uid()
    and role <> 'owner';
end;
$$;

grant execute on function public.list_plant_roster(uuid) to authenticated;

grant execute on function public.create_pending_plant_invite_as(uuid, uuid, uuid, public.device_member_role, uuid) to authenticated;

grant execute on function public.invite_plant_member_by_email(uuid, text, public.device_member_role) to authenticated;

grant execute on function public.create_plant_share_link(uuid, public.device_member_role, integer, integer) to authenticated;

grant execute on function public.redeem_plant_share_link(text) to authenticated;

grant execute on function public.redeem_share_link(text) to authenticated;

grant execute on function public.accept_plant_invite(uuid) to authenticated;

grant execute on function public.decline_plant_invite(uuid) to authenticated;

grant execute on function public.revoke_plant_share_link(uuid) to authenticated;

grant execute on function public.update_plant_member_role(uuid, public.device_member_role) to authenticated;

grant execute on function public.remove_plant_member(uuid) to authenticated;

grant execute on function public.leave_plant(uuid) to authenticated;

grant execute on function public.list_my_notifications(integer) to authenticated;

-- ===========================================================================
-- Controller online / offline notifications
-- ===========================================================================
-- Controller online/offline inbox events (debounced per device + status).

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

-- ===========================================================================
-- PLC setup: wiring setups, wiring plan, Pi install tokens
-- ===========================================================================
-- PLC setup: saved wiring setups per plant, the wiring plan on each
-- controller's device, and one-time install tokens that let the Pi installer
-- sign in, list the user's plants / devices and pair.

-- ---------------------------------------------------------------------------
-- Saved wiring setups (many per plant; a PLC runs the one applied to it)
-- ---------------------------------------------------------------------------
create table if not exists public.wiring_setups (
  id uuid primary key default gen_random_uuid(),
  plant_id uuid not null references public.plants (id) on delete cascade,
  name text not null,
  platform text not null,
  setup jsonb not null default '{}'::jsonb,
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists wiring_setups_plant_idx on public.wiring_setups (plant_id);

drop trigger if exists wiring_setups_set_updated_at on public.wiring_setups;
create trigger wiring_setups_set_updated_at
  before update on public.wiring_setups
  for each row execute function public.set_updated_at();

alter table public.wiring_setups enable row level security;

drop policy if exists wiring_setups_select on public.wiring_setups;
create policy wiring_setups_select on public.wiring_setups
  for select to authenticated
  using (public.user_is_plant_member(plant_id));

drop policy if exists wiring_setups_insert on public.wiring_setups;
create policy wiring_setups_insert on public.wiring_setups
  for insert to authenticated
  with check (public.user_can_admin_plant(plant_id));

drop policy if exists wiring_setups_update on public.wiring_setups;
create policy wiring_setups_update on public.wiring_setups
  for update to authenticated
  using (public.user_can_admin_plant(plant_id))
  with check (public.user_can_admin_plant(plant_id));

drop policy if exists wiring_setups_delete on public.wiring_setups;
create policy wiring_setups_delete on public.wiring_setups
  for delete to authenticated
  using (public.user_can_admin_plant(plant_id));

grant select, insert, update, delete on public.wiring_setups to authenticated;

-- ---------------------------------------------------------------------------
-- One-time install tokens (bvinst_…), redeemed by the pi-install function
-- ---------------------------------------------------------------------------
create table if not exists public.pi_install_tokens (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  user_id uuid not null references auth.users (id) on delete cascade,
  plant_id uuid references public.plants (id) on delete cascade,
  -- Controller settings chosen in the website wizard (PLC id, platform, modules…).
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  last_seen_at timestamptz,
  used_at timestamptz,
  -- The device the controller was paired with (set when the token is used).
  device_id uuid references public.devices (id) on delete set null,
  -- The unit the PLC connects to, chosen in the wizard; the Pi can't pick another.
  target_device_id uuid references public.devices (id) on delete set null
);

alter table public.pi_install_tokens
  add column if not exists target_device_id uuid references public.devices (id) on delete set null;

create index if not exists pi_install_tokens_user_idx on public.pi_install_tokens (user_id);

-- No direct table access; everything goes through the functions below.
alter table public.pi_install_tokens enable row level security;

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

-- Progress of a token, for the website wizard ("waiting" → "signed in" → "paired").
create or replace function public.get_pi_install_token_status(p_token_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'token_id', t.id,
    'expires_at', t.expires_at,
    'last_seen_at', t.last_seen_at,
    'used_at', t.used_at,
    'device_id', t.device_id,
    'device_name', d.name,
    'device_plant_id', d.plant_id
  )
  from public.pi_install_tokens t
  left join public.devices d on d.id = t.device_id
  where t.id = p_token_id and t.user_id = auth.uid();
$$;

-- Signed-in users only (Supabase also grants new functions to anon).
revoke all on function public.create_pi_install_token(uuid, jsonb) from public, anon;
grant execute on function public.create_pi_install_token(uuid, jsonb) to authenticated;

revoke all on function public.get_pi_install_token_status(uuid) from public, anon;
grant execute on function public.get_pi_install_token_status(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Wiring plan sent to a controller (config.plc_plan on the device it is paired
-- with). Replaced as a whole so removed pins never linger from a merge.
--
-- Every save raises plc_plan.revision by one and records who made it
-- ("web" or "pi"). A save that names the revision it started from is refused
-- when the plan changed in the meantime (error PLAN_CONFLICT), so the website
-- and the Pi never overwrite each other's wiring unnoticed.
-- ---------------------------------------------------------------------------
create or replace function public._store_device_plc_plan(
  p_device_id uuid,
  p_plan jsonb,
  p_controller jsonb,
  p_expected_revision bigint,
  p_source text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_config jsonb;
  v_current bigint;
  v_plan jsonb;
begin
  if p_plan is not null and jsonb_typeof(p_plan) <> 'object' then
    raise exception 'Wiring plan must be a JSON object';
  end if;
  if p_controller is not null and jsonb_typeof(p_controller) <> 'object' then
    raise exception 'Controller settings must be a JSON object';
  end if;

  select coalesce(config, '{}'::jsonb) into v_config
  from public.devices where id = p_device_id for update;
  if not found then
    raise exception 'Device not found';
  end if;

  v_current := coalesce(
    case when jsonb_typeof(v_config -> 'plc_plan' -> 'revision') = 'number'
         then (v_config -> 'plc_plan' ->> 'revision')::bigint end,
    0
  );
  if p_expected_revision is not null and p_expected_revision <> v_current then
    raise exception 'PLAN_CONFLICT: the wiring changed (revision % instead of %)',
      v_current, p_expected_revision using errcode = 'P0001';
  end if;

  if p_plan is null then
    v_config := v_config - 'plc_plan';
  else
    v_plan := p_plan || jsonb_build_object(
      'revision', v_current + 1,
      'updated_by', case when p_source = 'pi' then 'pi' else 'web' end
    );
    v_config := jsonb_set(v_config, '{plc_plan}', v_plan, true);
  end if;
  if p_controller is not null then
    v_config := v_config || jsonb_build_object(
      'controller',
      public.jsonb_deep_merge(coalesce(v_config -> 'controller', '{}'::jsonb), p_controller)
    );
  end if;

  update public.devices set config = v_config where id = p_device_id;
  return v_config;
end;
$$;

revoke all on function public._store_device_plc_plan(uuid, jsonb, jsonb, bigint, text) from public;

grant execute on function public._store_device_plc_plan(uuid, jsonb, jsonb, bigint, text) to service_role;

-- Website: an owner / admin sends a plan to the controller.
create or replace function public.save_device_plc_plan(
  p_device_id uuid,
  p_plan jsonb,
  p_controller jsonb default null,
  p_expected_revision bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if not public.user_can_admin_device(p_device_id) then
    raise exception 'Not allowed to change this controller';
  end if;
  return public._store_device_plc_plan(
    p_device_id, p_plan, p_controller, p_expected_revision, 'web'
  );
end;
$$;

grant execute on function public.save_device_plc_plan(uuid, jsonb, jsonb, bigint) to authenticated;

-- Kept for website builds from before revisions (saves without a revision check).
create or replace function public.set_device_plc_plan(
  p_device_id uuid,
  p_plan jsonb,
  p_controller jsonb default null
)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select public.save_device_plc_plan(p_device_id, p_plan, p_controller, null);
$$;

grant execute on function public.set_device_plc_plan(uuid, jsonb, jsonb) to authenticated;

-- Pi (pi-ingest, service role): the controller saves wiring edited on the Pi.
create or replace function public.save_device_plc_plan_from_pi(
  p_device_id uuid,
  p_plan jsonb,
  p_expected_revision bigint
)
returns jsonb
language sql
security definer
set search_path = public
as $$
  select public._store_device_plc_plan(p_device_id, p_plan, null, p_expected_revision, 'pi');
$$;

revoke all on function public.save_device_plc_plan_from_pi(uuid, jsonb, bigint) from public;

grant execute on function public.save_device_plc_plan_from_pi(uuid, jsonb, bigint) to service_role;

-- Run switch only: leaves the wiring (and its revision) untouched.
create or replace function public.set_device_plc_active(
  p_device_id uuid,
  p_active boolean
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_config jsonb;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if not public.user_can_admin_device(p_device_id) then
    raise exception 'Not allowed to change this controller';
  end if;
  select coalesce(config, '{}'::jsonb) into v_config
  from public.devices where id = p_device_id for update;
  if not found then
    raise exception 'Device not found';
  end if;
  -- coalesce: a missing plan must stop here (jsonb_set with NULL would wipe the config).
  if coalesce(jsonb_typeof(v_config -> 'plc_plan'), '') <> 'object' then
    raise exception 'No wiring plan on this controller';
  end if;
  v_config := jsonb_set(
    v_config,
    '{plc_plan}',
    (v_config -> 'plc_plan') || jsonb_build_object(
      'active', coalesce(p_active, false),
      'updated_at', to_jsonb(now())
    )
  );
  update public.devices set config = v_config where id = p_device_id;
  return v_config;
end;
$$;

grant execute on function public.set_device_plc_active(uuid, boolean) to authenticated;
-- ===========================================================================
-- Alarms: server-side process alarms, heartbeat watchdog, ACK, outbox
-- ===========================================================================
-- Limits are checked in pi-ingest, a 1-minute cron finds lost heartbeats and
-- sends reminders, operators acknowledge (ACK), and the alarm-dispatch edge
-- function delivers the outbox (push, webhooks, email once set up).
-- The cron job itself needs pg_cron + pg_net: changes/alarms_cron.sql.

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
-- ===========================================================================
-- PLC tag sync: a unit's new tag reaches the controllers by itself
-- ===========================================================================
-- A tag change on a unit updates the tag in every controller plan that has
-- the unit, and notifies the people with access to that controller.
-- Only the display tag changes; the symbol of a channel stays, so running
-- outputs are not interrupted.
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
