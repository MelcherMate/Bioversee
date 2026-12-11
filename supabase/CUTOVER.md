# Per-user device isolation — cutover

Destructive. Wipes shared actuator/sensor history and rebuilds around private devices.

A new project only needs [`schema.sql`](./schema.sql). The scripts in
[`changes/`](./changes) are the incremental steps for projects set up before
the schema was merged; skip any you have already run.

## 1. Wipe old tables

In Supabase → **SQL Editor**, run:

[`wipe_and_migrate.sql`](./changes/wipe_and_migrate.sql)

## 2. Apply new schema

Run the full contents of:

[`schema.sql`](./schema.sql)

This creates:

- `devices`, `device_members`, `device_credentials`
- device-scoped `actuator_sliders`, `actuator_switches`, `sensors`
- RLS helpers (`user_can_access_device`, `user_can_operate_device`, …)
- no auto-provisioning — users add devices via **+** (`create_my_device`)
- share invites, notifications, rename/delete/leave
- plants, plant sharing, pipe fittings, PLC setup, Realtime and the avatars bucket

After `schema.sql` the per-feature sections below are not needed.

## 3. App

Redeploy or refresh the Vite app. New accounts start with **no** devices; use **+** in the header to create one.

## 4. Verify isolation

1. Sign in as **User A** → change rotor / vessel level / seed via **L+B**.
2. Sign out → sign in as **User B** → confirm A’s values do not appear.
3. Seed as B → confirm only B’s pages update.

## Share links (if you already ran schema before share landed)

Run [`share_links.sql`](./changes/share_links.sql) once.

## Notifications + accept-to-join (if share already applied)

Run [`notifications.sql`](./changes/notifications.sql) once. Invites become pending until the recipient accepts from the bell.

## Create device from header

Run [`create_device.sql`](./changes/create_device.sql) once so the **+** button can create named devices.

## Device settings / delete

Run [`device_manage.sql`](./changes/device_manage.sql) once for rename, delete, and leave.

## No auto devices

Run [`no_auto_devices.sql`](./changes/no_auto_devices.sql) so new accounts start with **zero** devices (users add via **+**). Also enables reading owner avatars on shared device icons.

## User appearance settings

Run [`user_settings.sql`](./changes/user_settings.sql) once so theme / accent / language sync to the signed-in account.

## Notes

- Share UI: right-click device → Share.
- Recipients get a notification and must **Accept** before the device appears.
- Header: **+** adds a device; circular icons open each instance (hover shows name).
- Shared devices show the **owner’s avatar** on the icon.
- Right-click a device icon → **Settings** / **Share** / **Delete** / **Leave**.
- Header gear → Appearance (theme, accent, language) — stored in `user_settings`.
- Pi API keys: run [`device_credentials_pi.sql`](./changes/device_credentials_pi.sql), then deploy Edge Functions `mint-device-key` and `pi-ingest` (`pi-ingest` with `--no-verify-jwt`).
- Pi agent authenticates with `X-Device-Key: bvpi_…` against `pi-ingest`.
