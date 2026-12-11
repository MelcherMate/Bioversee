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
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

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

create or replace function public.create_my_plant(p_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_name text := trim(p_name);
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

  insert into public.plants (owner_id, name)
  values (v_uid, v_name)
  returning id into v_id;

  insert into public.plant_members (plant_id, user_id, role)
  values (v_id, v_uid, 'owner');

  return v_id;
end;
$$;

grant execute on function public.create_my_plant(text) to authenticated;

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
declare
  v_count int;
  v_other uuid;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if not public.user_owns_plant(p_plant_id) then
    raise exception 'Plant not found';
  end if;

  select count(*) into v_count
  from public.plants
  where owner_id = auth.uid();

  if v_count <= 1 then
    raise exception 'Cannot delete your only plant';
  end if;

  select id into v_other
  from public.plants
  where owner_id = auth.uid() and id <> p_plant_id
  order by created_at asc
  limit 1;

  -- Move devices to another plant so ON DELETE RESTRICT succeeds.
  update public.devices
  set plant_id = v_other
  where plant_id = p_plant_id;

  delete from public.plants where id = p_plant_id;
end;
$$;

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

create or replace function public.list_my_plants()
returns table (
  id uuid,
  owner_id uuid,
  name text,
  created_at timestamptz,
  updated_at timestamptz,
  role public.device_member_role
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
    coalesce(m.role, case when p.owner_id = auth.uid() then 'owner'::public.device_member_role end)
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
  device_id uuid references public.devices (id) on delete set null
);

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
begin
  if auth.uid() is null then
    raise exception 'Not authenticated';
  end if;
  if p_plant_id is null or not public.user_can_admin_plant(p_plant_id) then
    raise exception 'Not allowed to add a controller to this plant';
  end if;
  v_secret := 'bvinst_' || encode(gen_random_bytes(18), 'hex');
  insert into public.pi_install_tokens (token_hash, user_id, plant_id, payload, expires_at)
  values (
    public.hash_device_api_key(v_secret),
    auth.uid(),
    p_plant_id,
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

grant execute on function public.create_pi_install_token(uuid, jsonb) to authenticated;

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
