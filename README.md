<div align="center">

<br />

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="client-react-ts/src/public/assets/logo/g-wordmark-dark.svg" />
  <source media="(prefers-color-scheme: light)" srcset="client-react-ts/src/public/assets/logo/g-wordmark-light.svg" />
  <img alt="Bioversee" src="client-react-ts/src/public/assets/logo/g-wordmark-light.svg" height="56" />
</picture>

### **Breathe life into steel, glass, and silicon.**

*The living digital twin and edge-control platform that turns bioprocess plants from dead schematics into something you can see, feel, wire, and command.*

<p>
  <img alt="Web: React 18 + TypeScript" src="https://img.shields.io/badge/Web-React_18_%C2%B7_TypeScript-0d9488?style=flat-square" />
  <img alt="Edge: Raspberry Pi & RevPi" src="https://img.shields.io/badge/Edge-Raspberry_Pi_%C2%B7_KUNBUS_RevPi-1f2937?style=flat-square" />
  <img alt="Mobile: Native SwiftUI iOS" src="https://img.shields.io/badge/iOS-Native_SwiftUI-2563eb?style=flat-square" />
  <img alt="Backend: Supabase Realtime" src="https://img.shields.io/badge/Cloud-Supabase_Realtime-059669?style=flat-square" />
  <img alt="Languages: EN · DE · HU" src="https://img.shields.io/badge/i18n-EN_%C2%B7_DE_%C2%B7_HU-4b5563?style=flat-square" />
</p>

[**The Pitch**](#the-pitch) · [**Who It's For**](#built-for-three-worlds) · [**Current Capabilities**](#what-runs-today) · [**Architecture**](#how-it-all-connects) · [**Future Roadmap**](#future-plans) · [**Quick Start**](#quick-start)

<br />

</div>

---

<a id="the-pitch"></a>
## ⚡ The Pitch

Walk into almost any university bioprocess lab, pilot hall, or water-treatment facility and you will meet the same paradox: **gleaming stainless-steel vessels driven by blind, air-gapped control boxes from twenty years ago** — or locked behind enterprise SCADA suites that look like grey spreadsheets with blinking red numbers.

A static P&ID tells you where the pipes go, **not what the living culture inside is experiencing**. A wall of raw digits tells you the pH is `6.81`, **not** that an acid dosing skid is pulsing into a draining tank whose probe tip just broke the liquid surface.

**Bioversee bridges the gap between physical steel and human intuition:**

- **A plant with a pulse.** Liquid sloshes with real fluid viscosity and surface tension. Air bubbles shear off rotating Rushton impellers. Thermal jackets shift from cool blue to warm amber. Open a bottom valve to drain 50 liters, and an actual volumetric slug of liquid travels down swept stainless pipes, splits across manifolds, respects closed valves and uphill gravity head, and pours into downstream tanks drop by drop.
- **Any rig, any decade — online in minutes.** The age of the machinery does not matter. Wire relays, 4–20 mA transmitters, Pt100 RTDs, or a DIN-rail **KUNBUS Revolution Pi** to `bioversee-agent`, and a legacy benchtop fermenter becomes a cloud-connected, mobile-monitored smart unit at a fraction of traditional automation costs.
- **From blueprint to screwdriver in one click.** Design your plant visually on the canvas, assign conflict-checked PLC or GPIO channels, run live 5-second hardware loop checks, and download an **auto-generated isometric PDF assembly manual** custom-drawn for your exact modules, shunts, and pinouts.
- **Grounded in cognitive & safety science.** Built on Mayer's *Multimedia Learning*, Vicente & Rasmussen's *Ecological Interface Design*, and *ANSI/ISA-101* HMI principles — in Bioversee, visualization isn't decoration. It is how engineers spot trouble before an alarm ever rings.

> *"See the plant. Feel the physics. Then run the steel."*

---

<a id="built-for-three-worlds"></a>
## 🎯 Built for Three Worlds

| 🔬 Research & Pilot Labs | 🎓 Universities & Classrooms | 🛠️ Process & Automation Engineers |
| :--- | :--- | :--- |
| **Retrofit legacy reactors** without enterprise licensing lock-in. Monitor overnight fermentations and membrane filtration runs from a browser or native iPhone app. | **Replace passive textbook P&IDs** with living, physics-aware plants that students can assemble, pipe together, and operate safely without risking expensive lab glass. | **Go from P&ID tag to terminal block** with ISA-style tagging, live I/O conflict detection, remote browser shells, `systemd` service management, and printable 3D/2D wiring guides. |

---

<a id="what-runs-today"></a>
## 🚀 What Runs Today

Bioversee is a complete, end-to-end ecosystem across **Web**, **Cloud**, **Edge PLC / Raspberry Pi**, and **Native iOS**.

### 1. Living Plant Blueprint & Volumetric Hydraulics
- **Multi-Plant Command Center:** Organize facilities into distinct Plant workspaces featuring an **Overview Cockpit**, a high-density **SCADA Matrix** table, **Multi-Unit Telemetry Charts** (with 2-second time-bucketing and one-click **CSV export**), and a four-tier **Plant Diagnostic Engine** (`Danger` · `Warning` · `Caution` · `Notice`).
- **Swept Stainless Piping Engine:** Interactive `@xyflow/react` blueprint canvas with automatic orthogonal routing, circular-arc 90° elbows, coaxial brushed-metal barrels, weld collars, bolted flanges, and AutoCAD Plant 3D-style concentric & eccentric bore **Reducers**.
- **Inline Process & Utility Skids:**
  - **Modulating Control Valve** — pneumatic diaphragm globe valve with continuous `0–100%` stem positioner and flow shutoff.
  - **Centrifugal Water Pump** — horizontal end-suction skid with animated shaft coupling and `Start / Stop` control.
  - **Twin-Cylinder Air Compressor** — demand-coupled sparger air supply header.
  - **Plate Heat Exchanger** — closed-loop jacket circulation skid driving heating and cooling demand across piped reactors.
  - **Peristaltic Dosing Skid** — dual acid & base reagent carboys with metering head tied to reactor pH loops.
  - **Cross-Flow Membrane Cell, Water Source & Vented Drain Sink** — plus direction-free **Fork 1→2**, **Fork 1→3**, and non-mixing **Cross** junctions.
- **Conservation-of-Volume Flow Solver:** Transfers move real liters across the network — calculating bore bottlenecks, splitting across forks, halting against closed valves or insufficient uphill gravity head (with smart prompts to start inline pumps), or spraying to atmosphere from uncapped pipe ends.
- **CAD-Grade Canvas Workflow:** Free-floating or edge-snapping **Device Library**, **ISA/P&ID Tag Builder** (`Area-Class-Number-Suffix` with duplicate guards), one-click upstream pipe alignment, utility layer filters (`Water` · `Air` · `Thermal`), and full **Undo / Redo** history.

### 2. Custom Vessel Studio, PMR/MBR & Fluid Physics
- **Configurable Bioreactor Studio:** Choose vessel geometries (`Standard Capsule`, `Cylinder`), set physical dimensions and working volume, toggle Rushton & overhead motor drives, bottom spargers, and dual-wall thermal jackets, and populate **4 to 8 Configurable Lid Nozzles** from a catalog of **14 industrial instruments**:
  - *Liquid & analytical probes:* Temperature (`TT`), pH, Dissolved Oxygen (`DO`), Redox (`ORP`), Conductivity (`EC`), Turbidity (`NTU`), Ammonia (`NH₄-N`), Nitrate (`NO₃-N`), Residual Chlorine (`Cl`), and `COD / UV254`.
  - *Headspace, level & dosing:* Headspace Pressure (`PT`), Ultrasonic Level, Hydrostatic Level, Float Switch (`LS`), and Acid/Base Dose Valve.
- **Photocatalytic & Membrane Bioreactor (PMR / MBR):** Dedicated architectures for **Submerged Hollow-Fiber**, **Submerged Flat-Sheet**, and **Photocatalytic Slurry** (`TiO₂` suspended or immobilized) systems — complete with switchable/PWM **UV-A/UV-C quartz lamps**, optical shield baffles, membrane air scouring, permeate suction, automated backwash valve interlocks, and live **Transmembrane Pressure (TMP)**, **UV Irradiance**, and **Turbidity** trends.
- **Additional Process Units:** Interactive **Pressure Vessel** (hold-to-fill/drain hydraulics) and multi-tank **Water Purifier** (`Puffer → Additive → Active → Clean`).
- **Fluid-Aware Motion & Hardware Interlocks:** Media presets (*Water*, *Buffer*, *Culture Broth*, *Viscous*, or custom density/viscosity/surface tension) physically tune wave damping and bubble rise paths. Built-in safety logic warns and cuts power when liquid drops below impellers, spargers, probe tips, or safe TMP/temperature ceilings.

### 3. PLC & GPIO Wiring Wizard + Isometric PDF Assembly Guides
- **Industrial & Maker Hardware Catalog:** First-class support for **KUNBUS Revolution Pi** (`RevPi Connect`, `RevPi Core`, `RevPi Compact` with `DIO`, `DI`, `DO`, `AIO`, and `MIO` modules via `piControl`) alongside **Raspberry Pi 40-Pin GPIO** expanded with `MCP23017` digital I/O, `ADS1115` 4–20 mA current-loop ADCs (`150 Ω` shunt + `< 3 mA` wire-break detection), `MCP4728` 0–10 V DACs, and `1-Wire` `DS18B20` buses — plus gateway scaffolding for external **Modbus TCP/RTU** and **OPC UA** PLCs.
- **Visual Pinout & Conflict Checker:** Interactive terminal-block and 40-pin board view auto-assigns every plant signal and blocks unsafe plans (pin collisions, signal-class mismatches, I²C address exhaustion, or signals already claimed by another PLC).
- **Three-Way Cloud Wiring Sync:** Edit the same named wiring setup from the **Web Wizard**, the **Pi Desktop GUI**, or the **CLI (`bioversee-wiring`)** with revision numbers, change diffs, and conflict-merge prompts.
- **Custom Isometric PDF Assembly Manual:** A built-in zero-dependency vector PDF engine renders a printable, step-by-step **3D/2D illustrated wiring manual** tailored to your exact hardware — complete with DIN-rail PiBridge callouts, relay & shunt diagrams, I²C address jumpers, and a bill of materials.
- **Live Loop Check:** Inspect live channel readbacks and trigger safe **5-second output test pulses** directly from the browser before activating full plant control.

### 4. Edge Agent, Browser Terminal & `systemd` Studio (`v2.6`)
- **Autonomous Plant Control Loop:** `bioversee-agent` continuously reads field probes, resolves plant-wide utility demand across your actual pipe graph (driving shared compressors, heat exchangers, and dosing skids whenever a piped reactor calls for them), enforces hard safety interlocks (`TMP ≥ 55 kPa`, `Temp ≥ 60 °C`, dry-tank shutoff), and drops all outputs to fail-safe on stale command timeouts.
- **Hot-Swappable Live Rewiring:** Reassign a pin mid-run without stopping the batch — only moved channels briefly de-energize while untouched loops keep running seamlessly.
- **Encrypted Web Remote Shell & OTA Updates:** Full `xterm.js` terminal inside the dashboard with one-click health checks, I²C/RevPi diagnostics, `.log` export, headless one-line SSH token pairing (`bvinst_…`), and background `systemd`-isolated self-updates straight from GitHub.
- **Visual `.service` Configurator:** Tune Linux user, restart policy, network-wait, boot delay, CPU `Nice` priority, and environment variables in a clean web form (or raw unit editor) and deploy/activate remotely on the controller.
- **Native Raspberry Pi Desktop Wizard:** CustomTkinter GUI on Raspberry Pi OS with embedded Google & Email sign-in, live 40-pin GPIO state probing, and sensor auto-detection.

### 5. Native SwiftUI iOS App
- **Built Natively for iPhone (Zero WebViews):** Fast, tactile SwiftUI interface with plant filter strips, P&ID unit badges, controller health chips, live actuator switches/sliders, and real-time sensor trend cards.
- **Gmail-Style Multi-Account Keychain Vault:** Stay signed into multiple personal, lab, or client accounts forever (no 7-day forced logouts) with instant switching, a **merged cross-account notification inbox**, **APNs push notifications**, cloud-synced accent colors, and selectable home-screen icons.

### 6. Team Collaboration, Security & Localization
- **End-to-End Role-Based Access Control:** `Owner`, `Admin`, `Operator`, and read-only `Viewer` permissions enforced at the database layer via PostgreSQL **Row-Level Security (RLS)**.
- **Instant Onboarding & Sharing:** Share expiring invite links or email invites with live in-app accept/decline flows, plus a guided first-run wizard that can seed realistic sample telemetry in one click.
- **Multilingual & Personalizable:** Complete **English · Deutsch · Magyar** localization, Light / Dark / System appearance, and synced custom accent themes.

---

<a id="how-it-all-connects"></a>
## 🧩 How It All Connects

```mermaid
flowchart LR
  subgraph Clients["Operator Interfaces"]
    Web["Web HMI & Blueprint<br/>(React 18 · TypeScript · XYFlow)"]
    iOS["Native iOS App<br/>(SwiftUI · Keychain · APNs)"]
  end

  subgraph Cloud["Supabase Cloud"]
    DB[("PostgreSQL + RLS<br/>Plants · Piping · Telemetry")]
    RT["Supabase Realtime<br/>Live State & Shell Bridge"]
    Fn["Deno Edge Functions<br/>mint-device-key · pi-install<br/>pi-ingest · push-notify"]
  end

  subgraph Edge["Edge Hardware (v2.6)"]
    Agent["bioversee-agent (systemd)<br/>Plant Control & Safety Loop"]
    Wizard["Pi Desktop & CLI<br/>CustomTkinter · bioversee-wiring"]
  end

  subgraph Field["Physical Process Rig"]
    IO["40-Pin GPIO · I²C ADC/DAC<br/>1-Wire · KUNBUS RevPi DIO/AIO"]
    Rig["Bioreactors · MBRs · Valves<br/>Pumps · HX · Dosing · Probes"]
  end

  Web <-->|"HTTPS & WebSocket"| DB
  Web <--> RT
  iOS <-->|"HTTPS & APNs"| DB
  iOS <--> RT
  DB <--> Fn
  Fn <-->|"Device Key Auth"| Agent
  RT <-->|"Live I/O & Remote Shell"| Agent
  Wizard <--> Agent
  Agent <--> IO
  IO <-->|"24V / 4-20mA / 0-10V / RTD"| Rig
```

<div align="center">
  <img src="blueprints/basicBioreactor.png" alt="Bioversee Bioreactor Coupled Control Loops" width="720" />
  <p><em>Four coupled bioprocess loops — agitation, sparger aeration, acid/base pH dosing, and dual-wall thermal jacket control — modeled visually and wired directly to physical I/O.</em></p>
</div>

### Tech Stack at a Glance

| Layer | Technologies |
| :--- | :--- |
| **Web HMI** | React 18 · TypeScript 5 · Vite 5 · `@xyflow/react` · Recharts · `xterm.js` · Lottie · i18next · custom vector PDF/isometric engine |
| **Cloud & Auth** | Supabase (PostgreSQL, Row-Level Security, Auth, Realtime WebSockets, Storage, Deno Edge Functions) · Vercel |
| **Edge & PLC** | Python 3 · `gpiozero` · `smbus2` (MCP23017 / ADS1115 / MCP4728) · KUNBUS `revpimodio2` / `piControl` · CustomTkinter · `systemd` |
| **Mobile** | Native SwiftUI (iOS) · Keychain Services · Apple Push Notification service (APNs) · XcodeGen |

---

<a id="future-plans"></a>
## 🔭 The Horizon — Future Plans

Bioversee's foundation is built; the next chapters take it from a **live cloud HMI** to an **autonomous, batch-intelligent bioprocess and training powerhouse**:

- [ ] **🛡️ Offline-First Edge Autonomy & Store-and-Forward Historian**
  Configurable per-plant fail-safe policies (*"Hold last setpoints autonomously"* vs. *"Fail-safe shutdown"*) so multi-day fermentations survive lab Wi-Fi outages without dropping aeration or temperature — backed by a local SQLite ring buffer on the Pi that backfills Supabase automatically on reconnect.
- [ ] **🚨 24/7 Server-Side Alarm Engine, Escalations & Operator Audit Log**
  Server-evaluated `Hi-Hi / Hi / Lo / Lo-Lo` process thresholds inside `pi-ingest` paired with scheduled heartbeat watchdogs, delivering round-the-clock APNs push, email, and webhook alerts (even with all browsers closed), formal **Alarm Acknowledge (`ACK`)** workflows, and a full *"Who changed what, and when"* audit trail.
- [ ] **🎛️ PID Modulation, Pulsed Dosing, DO-Cascade & Calibration Wizard**
  Upgrading deadband loops to auto-tuned **PID** thermal/valve control, anti-overshoot **pulsed peristaltic pH dosing**, **Dissolved Oxygen cascade control** (`DO setpoint → agitator RPM + airflow %`), and a guided **2-point pH buffer & 4–20 mA span calibration wizard**.
- [ ] **🔌 Native Modbus TCP/RTU & OPC UA Fieldbus Drivers**
  Activating full `pymodbus` and `asyncua` runtimes inside `PlantIO` so Bioversee drives off-the-shelf Siemens, Beckhoff, WAGO, and industrial VFD skids straight over Ethernet or RS-485.
- [ ] **🧪 Batch Lifecycle, "Golden Batch" Overlays & ISA-88 Recipe Sequencer**
  Start/stop named fermentation batches with strain & media metadata, log timestamped offline lab samples (`OD600`, cell dry weight, metabolites), explore multi-day downsampled trends, overlay historical **"Golden Batches"**, automate multi-phase recipes (*Preheat → Inoculate → Fed-Batch Ramp → Harvest Transfer → CIP*), and export one-click **PDF Batch Reports**.
- [ ] **🎓 Closed-Loop Biological Digital Twin & Classroom Fault-Injection**
  Coupled thermal mass, oxygen mass-transfer (`kLa`), Monod microbial growth kinetics, and membrane-fouling physics in hardware-free simulation mode — paired with an **Instructor Console** to distribute plant templates to students and inject realistic faults (*stuck control valve, drifting pH electrode, cooling-water failure*) for live troubleshooting exams.
- [ ] **📱 Field-Operator Mobile Upgrades & Predictive Soft Sensors**
  iOS Lock Screen & Dynamic Island **Live Activities** for active batches, printable **QR Equipment Labels** (scan a vessel or cabinet to open its live controls or Loop Check instantly), an interactive iPadOS Plant Blueprint mini-map, and predictive soft sensors (*time-to-tank-full/empty*, *TMP fouling rate*, and *probe sluggishness warnings*).

---

<a id="quick-start"></a>
## 🛠️ Quick Start

### 1. Web Application

**Prerequisites:** Node.js `>= 22` and `pnpm`.

```bash
pnpm install
cp client-react-ts/.env.example client-react-ts/.env.development
```

Configure `client-react-ts/.env.development`:

```env
VITE_PUBLIC_URL=http://localhost:5173
VITE_SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
# Optional:
VITE_STRIPE_DONATE_URL=https://buy.stripe.com/your_payment_link
```

Run locally:

```bash
pnpm dev       # Start Vite dev server at http://localhost:5173
pnpm build     # Typecheck (tsc) + build production bundle
pnpm lint      # ESLint (--max-warnings 0)
```

### 2. Supabase Cloud & Edge Functions

1. Open the Supabase **SQL Editor** and run [`supabase/schema.sql`](supabase/schema.sql) — a single idempotent script that provisions all tables, views, RPCs, Row-Level Security policies, Realtime publications, and storage buckets.
2. Enable **Email** and **Google** under **Authentication → Providers**, and add your local/production URLs (plus `com.bioversee.app://login-callback` and `/ios-auth` for iOS) under **URL Configuration**.
3. Deploy the Edge Functions:

```bash
supabase functions deploy mint-device-key
supabase functions deploy pi-ingest --no-verify-jwt
supabase functions deploy pi-install --no-verify-jwt
supabase functions deploy push-notify --no-verify-jwt
supabase functions deploy alarm-dispatch --no-verify-jwt
```
4. Server-side alarms (24/7 push and webhooks, ACK): pick a random secret, set it with `supabase secrets set ALARM_DISPATCH_SECRET=<secret>`, put it and your project URL into [`supabase/changes/alarms_cron.sql`](supabase/changes/alarms_cron.sql) and run that file once. It enables `pg_cron` + `pg_net` and runs the heartbeat watchdog every minute. Push also needs the APNs secrets of `push-notify`. Email stays off until `alarm_config.email_enabled` is switched on and `ALARM_EMAIL_PROVIDER=resend`, `RESEND_API_KEY` and `ALARM_EMAIL_FROM` are set.

### 3. Raspberry Pi & KUNBUS Revolution Pi

- **Guided PLC Wizard (Recommended):** In the web app, open **Dashboard → PLC Controllers → Add new PLC**, configure your hardware and wiring plan, and paste the generated one-time token installer command (`bvinst_…`) into your Pi or RevPi terminal over SSH.
- **Desktop / Standalone Setup:** Open `/pi-setup` on the web app from your Raspberry Pi, or follow [`raspberry-pi-app/README.md`](raspberry-pi-app/README.md) for manual installation, `bioversee-wiring` CLI usage, and off-Pi simulation mode on macOS/Linux.

### 4. Native iOS Companion App

```bash
cd ios
xcodegen generate
open Bioversee.xcodeproj
```

Select your development team under **Signing & Capabilities** and run on iPhone. Full OAuth deep-link and APNs setup instructions live in [`ios/README.md`](ios/README.md).

---

## 📂 Repository Layout

```text
Bioversee/
├── client-react-ts/        # React 18 + TypeScript + Vite web HMI & Plant Blueprint
│   └── src/
│       ├── components/     # Vessel canvases, inline process skids, controls, charts
│       ├── pages/          # Dashboard (Cockpit, SCADA, Blueprint, PLC Wizard), Vessels
│       ├── lib/            # Flow solver, pipe standards, wiring planner, isometric PDF engine
│       └── i18n/           # Full localization (English, Deutsch, Magyar)
├── raspberry-pi-app/       # Python systemd edge agent, RevPi/GPIO/I2C drivers & desktop wizard
├── ios/                    # Native SwiftUI iOS companion app (XcodeGen)
├── supabase/               # Complete Postgres/RLS schema, migrations & Deno Edge Functions
├── blueprints/             # System architecture & bioreactor loop diagrams (.drawio / .png)
└── documentation/          # Early hardware & software design notes
```

---

## 📚 Research Foundations & Support

Bioversee stands on decades of human-factors and chemical-engineering education research — including **Richard E. Mayer** (*Multimedia Learning*), **Kim J. Vicente & Jens Rasmussen** (*Ecological Interface Design*), **ANSI/ISA-101.01** (*HMI for Process Automation Systems*), and pedagogical simulator frameworks in *Computers & Chemical Engineering*.

If Bioversee helps your laboratory, classroom, or engineering team, you can support ongoing open development via the **Donate** link on the **About** page.

---

<div align="center">
  <strong>Bioversee</strong> — built by an engineer, for engineers who want the process to make sense before it goes wrong.
</div>
