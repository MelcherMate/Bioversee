# Bioversee

**Process visualization that engineers can feel — and control.**

Bioversee turns industrial bioprocess plants into living, interactive models: design custom vessels, pipe reactors together across valves, pumps, and manifolds, watch liquid transfer through the line in real time, and drive physical hardware from the cloud. Built for labs, classrooms, and facilities that want a clear, affordable HMI grounded in how real equipment behaves.

> *See the plant. Then run it.*

---

## Why it exists

Process systems are hard to learn from static P&IDs alone, and hard to operate from bare numbers. Cognitive science (multimedia learning), process-safety HMI standards (ANSI/ISA-101), and ecological interface design all point the same way: **good visualization is not decoration — it is how operators and students understand a plant.**

Bioversee turns that research into software and edge hardware: a tactile, physics-aware plant HMI for training, education, and real I/O control.

---

## System architecture

```text
┌────────────────────┐      ┌──────────────────────┐      ┌─────────────────────┐
│  Web app (React)   │      │       Supabase       │      │    Raspberry Pi     │
│  Plant Blueprint   │◄────►│  Postgres · Auth     │◄────►│  40-pin GPIO wizard │
│  & iOS (SwiftUI)   │      │  Realtime · Edge Fns │      │  + systemd agent    │
└────────────────────┘      └──────────────────────┘      └──────────┬──────────┘
                                                                     │
                                                           sensors / actuators
                                                                     │
                                                          ┌──────────▼──────────┐
                                                          │  Vessels, pumps,    │
                                                          │  valves & probes    │
                                                          └─────────────────────┘
```

1. **Design & operate** from the browser or native iOS app.
2. **Supabase** stores plants, devices, vessel configurations, piping topologies, actuator states, sensor time-series, and role-based shares.
3. **Edge Functions** (`mint-device-key`, `pi-ingest`, `push-notify`) bridge hardware credentials, sensor ingestion, and mobile push notifications.
4. A **Raspberry Pi** wired to the rig runs `bioversee-agent`, applying actuator states to GPIO and streaming live sensor readings back.

Age of the hardware does not matter — if you can wire it to a Pi, Bioversee can run it.

---

## What's inside

### 1. Plants & Interactive Plant Blueprint
- **Plant workspaces**: organize units into separate plants with an **Overview** dashboard (live telemetry snapshots + team roster) and an interactive **Plant View** blueprint canvas (`@xyflow/react`).
- **Swept stainless piping**: automatic orthogonal routing with circular-arc 90° elbows, coaxial brushed-metal barrels, weld collars, bolted flanges, and bore reducers.
- **Inline process equipment**:
  - **Control valve** — pneumatic globe valve with diaphragm actuator, stem travel indicator, positioner, and live **Open / Close** flow shutoff.
  - **Water pump** — horizontal end-suction centrifugal pump skid with finned motor, animated shaft coupling, and **Start / Stop** control.
  - **Water source & Water sink** — utility supply header and vented drain sump.
- **Pipe junctions**: direction-free **Fork 1→2** and **Fork 1→3** splitters/mergers, non-mixing **Cross**, and **Reducer** (wide ↔ thin bore), with automatic flow-direction inference.
- **Live volumetric transfers**: draining a reactor moves actual liquid volume (in liters) along connected pipes, splitting or merging across fittings, filling downstream vessels, or spraying from open ends.
- **Desktop-style Device Library**: floating Edit Mode palette window that drags freely around the canvas or snaps/docks to the left, right, or bottom edge.

### 2. Custom Bioreactor Studio & Vessel Physics
- **Configurable geometry & equipment**: vessel shape presets (CSTR, tall column, wide tank…), selectable inlet/outlet nozzle directions, Rushton agitator, sparger aeration, dual-wall thermal jacket (warm/cold sweep), acid/base pH dosing, inline flowmeters, and temperature / pH / pressure probes.
- **Fluid-aware motion**: water, buffer, culture broth, and viscous presets adjust wave damping and stirred bubble trajectories from density, viscosity, and surface tension.
- **Dry-run & probe safety**: live warnings when agitators, aerators, or submerged sensor tips are uncovered.
- **Dedicated process views**: **Bioreactor**, **Pressure Vessel**, **Membrane Bioreactor**, and **Water Purifier**, with side-docked controls and live Recharts trends.

### 3. Collaboration, Multi-Account & Localization
- **Role-based access**: `owner`, `admin`, `operator`, and `viewer` permissions across plants and devices.
- **Invite & notification inbox**: share links and in-app invites with accept-to-join flow and Realtime updates.
- **Multi-account vault**: stay signed in to multiple accounts and switch seamlessly (web + iOS Keychain).
- **Personalization**: light/dark appearance, custom accent colors, and full **English · Deutsch · Magyar** localization.

### 4. Raspberry Pi & Native iOS
- **Raspberry Pi app (`v1.6`)**: native CustomTkinter desktop setup wizard with in-app Email/Google sign-in, live **40-pin GPIO** pinout inspector, sensor auto-detection, and background `bioversee-agent` (`systemd`).
- **Native iOS app (SwiftUI)**: companion app (not a web wrapper) with Keychain multi-account sessions, live vessel controls, unified notification inbox, APNs support, and selectable home-screen icons.

---

## Repository layout

```text
Bioversee/
├── client-react-ts/     # React 18 + TypeScript + Vite web application
│   └── src/
│       ├── components/  # Vessel canvases, process equipment, controls, charts
│       ├── pages/       # ControlPanel (Overview + Blueprint), Design, Vessels, Auth
│       ├── lib/         # Supabase client, plant flow solver, pipe network, geometry
│       └── i18n/        # Localization (en, de, hu)
├── supabase/            # Postgres schema, RLS policies, Realtime & Edge Functions
│   └── functions/       # mint-device-key, pi-ingest, push-notify
├── raspberry-pi-app/    # Python GPIO agent + CustomTkinter desktop setup wizard
├── ios/                 # Native SwiftUI iOS app (XcodeGen project)
├── blueprints/          # System architecture & hardware prototype drawings (.drawio / .png)
└── documentation/       # Hardware & software system notes
```

---

## Tech stack

| Layer | Technologies |
|-------|--------------|
| **Web** | React 18 · TypeScript · Vite 5 · `@xyflow/react` · Recharts · Lottie · i18next · pnpm |
| **Backend** | Supabase (PostgreSQL, Row-Level Security, Auth, Realtime, Storage, Deno Edge Functions) |
| **Hosting** | Vercel (SPA routing via `vercel.json`) |
| **Edge hardware** | Raspberry Pi 5 · Python · `gpiozero` · CustomTkinter · `systemd` |
| **Mobile** | SwiftUI (iOS) · Keychain · APNs |
| **Support / Donate** | Stripe Payment Link (`VITE_STRIPE_DONATE_URL`) |

---

## Quick start (Web)

**Prerequisites:** Node.js `>= 22` and `pnpm`.

```bash
pnpm install
cp client-react-ts/.env.example client-react-ts/.env.development
```

Edit `client-react-ts/.env.development`:

```env
VITE_PUBLIC_URL=http://localhost:5173
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
# Optional:
VITE_STRIPE_DONATE_URL=https://buy.stripe.com/your_payment_link
```

Start the dev server:

```bash
pnpm dev
```

Useful workspace scripts:
- `pnpm dev` — start Vite on `http://localhost:5173`
- `pnpm build` — typecheck (`tsc`) and build production bundle into `client-react-ts/dist`
- `pnpm lint` — run ESLint (`--max-warnings 0`)
- `pnpm preview` — preview the production build locally

---

## Supabase setup

1. In the Supabase **SQL Editor**, apply the base schema in [`supabase/schema.sql`](supabase/schema.sql) (see [`supabase/CUTOVER.md`](supabase/CUTOVER.md) if resetting an older instance), followed by the plant & piping migrations:
   - [`supabase/plants.sql`](supabase/plants.sql) & [`supabase/plant_sharing.sql`](supabase/plant_sharing.sql) — plants, node layouts, connections, and plant-level sharing
   - [`supabase/pipe_fittings.sql`](supabase/pipe_fittings.sql) — `pipe_fitting` device type and handle-level `plant_connections`
   - [`supabase/device_config.sql`](supabase/device_config.sql) & [`supabase/user_settings.sql`](supabase/user_settings.sql) — JSON device configs and synced user preferences
   - [`supabase/devices_realtime.sql`](supabase/devices_realtime.sql), [`supabase/actuators_realtime.sql`](supabase/actuators_realtime.sql), [`supabase/notifications_realtime.sql`](supabase/notifications_realtime.sql) — Realtime publications
   - [`supabase/avatars_storage.sql`](supabase/avatars_storage.sql) — profile avatar bucket & policies
2. Enable **Email** and **Google** under **Authentication → Providers**.
3. Add `http://localhost:5173` (plus your production domain and iOS redirect URLs if using iOS) under **Authentication → URL Configuration**.

### Deploy on Vercel
1. Import the repository into Vercel (`vercel.json` configures the build and SPA rewrites).
2. Configure `VITE_PUBLIC_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, and optionally `VITE_STRIPE_DONATE_URL`.
3. Add your Vercel domain to the Supabase Auth redirect allow-list.

---

## Raspberry Pi

On a Raspberry Pi running Raspberry Pi OS, open `/pi-setup` on the Bioversee web app (available from the **About** page; early-access password: `raspberry`) and run the one-line installer, or install manually from [`raspberry-pi-app/`](raspberry-pi-app/):

```bash
# Deploy Pi Edge Functions once in Supabase:
supabase functions deploy mint-device-key
supabase functions deploy pi-ingest --no-verify-jwt
```

Full setup, GPIO probing, and off-Pi simulation instructions: [`raspberry-pi-app/README.md`](raspberry-pi-app/README.md).

---

## iOS companion app

```bash
cd ios
xcodegen generate
open Bioversee.xcodeproj
```

Configure OAuth deep-link redirects (`com.bioversee.app://login-callback` and `/ios-auth`) and optional APNs push notifications as documented in [`ios/README.md`](ios/README.md).

---

## Process & hardware background

A bioreactor (fermenter) sustains a living culture through four coupled loops: aeration for dissolved oxygen, agitation for mixing and mass transfer, acid/base dosing for pH, and a dual-wall thermal jacket circulating warm or cold water for temperature control.

Bioversee models those loops visually so students can *see* how they interact — and wires the same mental model directly to physical sensors and relays on compact teaching rigs or lab vessels.

![Bioreactor](blueprints/basicBioreactor.png)

### Further documentation
- [`documentation/softwareSystem.md`](documentation/softwareSystem.md) — software architecture notes
- [`documentation/hardwareSystem.md`](documentation/hardwareSystem.md) — hardware & prototype notes
- [`blueprints/`](blueprints/) — Draw.io & PNG system and prototype diagrams
- [`supabase/CUTOVER.md`](supabase/CUTOVER.md) — database setup and credential notes

---

## Support the project

If Bioversee helps your lab, classroom, or plant training, you can support ongoing development from the **About** page via Stripe Checkout.

---

**Bioversee** — built by an engineer, for engineers who want the process to make sense before it goes wrong.
