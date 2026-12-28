import type { CSSProperties, ReactNode } from "react";

/**
 * Skeletons of the wiring wizard and the alarm limits for the landing tour
 * (the plant view is in PlantScreen.tsx). They follow the real layouts at
 * 680 × 400 and use bars instead of words, so they read the same in every
 * language.
 */

const w = (px: number) => ({ ["--w" as string]: `${px}px` }) as CSSProperties;

export function Bar({
  px,
  tone,
  className = "",
}: {
  px: number;
  tone?: "dark" | "soft" | "accent";
  className?: string;
}) {
  return (
    <span
      className={`tsk-bar${tone ? ` tsk-bar--${tone}` : ""}${className ? ` ${className}` : ""}`}
      style={w(px)}
    />
  );
}

function Toggle({ on = true }: { on?: boolean }) {
  return <span className={`tsk-toggle${on ? " is-on" : ""}`} />;
}

function Tag({ children }: { children: ReactNode }) {
  return <span className="tsk-tag">{children}</span>;
}

// ---------------------------------------------------------------------------
// Wiring & hardware wizard
// ---------------------------------------------------------------------------

type Cls = "ao" | "ai" | "rtd" | "do";
const SIGNALS: { label: number; cls: Cls; ch: number }[] = [
  { label: 72, cls: "ao", ch: 1 },
  { label: 52, cls: "ao", ch: 2 },
  { label: 96, cls: "ai", ch: 1 },
  { label: 70, cls: "rtd", ch: 1 },
  { label: 22, cls: "ai", ch: 2 },
];

export function WiringScreen() {
  return (
    <div className="tsk tsk-popup">
      <Dashboard tab="controllers">
        <ControllerList />
      </Dashboard>
      <span className="tsk-popup__veil" />
      <div className="tsk-wiz" role="presentation">
      <div className="tsk-wiz__head">
        <Tag>PLC-101</Tag>
        <span className="tsk-stack">
          <Bar px={38} tone="soft" />
          <Bar px={92} tone="dark" />
        </span>
        <span className="tsk-steps">
          <span className="tsk-step is-done">
            <span className="tsk-step__num" />
            <Bar px={38} tone="soft" />
          </span>
          <span className="tsk-step is-active">
            <span className="tsk-step__num">2</span>
            <Bar px={30} tone="dark" />
          </span>
          <span className="tsk-step">
            <span className="tsk-step__num">3</span>
            <Bar px={28} tone="soft" />
          </span>
          <span className="tsk-step">
            <span className="tsk-step__num">4</span>
            <Bar px={40} tone="soft" />
          </span>
        </span>
        <span className="tsk-round tsk-round--sm" />
      </div>
      <div className="tsk-wiz__setup">
        <Bar px={46} tone="soft" />
        <span className="tsk-select">
          <Bar px={60} />
        </span>
        <span className="tsk-pill tsk-pill--accent" />
        <span className="tsk-pill" />
        <span className="tsk-wiz__setup-end">
          <Bar px={70} />
        </span>
      </div>
      <div className="tsk-wiz__body">
        <div className="tsk-wiz__signals">
          <div className="tsk-row tsk-row--title">
            <Bar px={44} tone="dark" />
            <span className="tsk-counts">
              <span className="tsk-cls tsk-cls--do">0</span>
              <span className="tsk-cls tsk-cls--ao">2</span>
              <span className="tsk-cls tsk-cls--ai">2</span>
              <span className="tsk-cls tsk-cls--rtd">1</span>
            </span>
          </div>
          <div className="tsk-card">
            <div className="tsk-row tsk-row--unit">
              <Tag>BR-101</Tag>
              <Bar px={52} tone="soft" />
              <span className="tsk-row__end">
                <Bar px={36} tone="soft" />
                <Toggle />
              </span>
            </div>
            {SIGNALS.map((s, i) => (
              <div className="tsk-row" key={i}>
                <Toggle />
                <Bar px={s.label} tone="dark" />
                <span className="tsk-row__end">
                  <span className={`tsk-cls tsk-cls--${s.cls}`}>
                    {s.cls.toUpperCase()}
                  </span>
                  <span className="tsk-select tsk-select--sm">
                    <Bar px={30} />
                    <span className="tsk-mono">
                      {s.cls === "rtd" ? "RTD" : s.cls.toUpperCase()} {s.ch}
                    </span>
                  </span>
                </span>
              </div>
            ))}
          </div>
          <div className="tsk-card tsk-card--off">
            <div className="tsk-row tsk-row--unit">
              <Tag>BR-102</Tag>
              <Bar px={60} tone="soft" />
              <span className="tsk-row__end">
                <Bar px={36} tone="soft" />
                <Toggle on={false} />
              </span>
            </div>
            <div className="tsk-row">
              <Toggle on={false} />
              <Bar px={64} tone="soft" />
            </div>
          </div>
        </div>
        <div className="tsk-wiz__hardware">
          <div className="tsk-ok">
            <span className="tsk-ok__check" />
            <Bar px={64} tone="accent" />
          </div>
          <div className="tsk-card tsk-rail-card">
            <div className="tsk-row tsk-row--title">
              <Bar px={40} tone="dark" />
              <span className="tsk-row__end">
                <Bar px={86} tone="soft" />
              </span>
            </div>
            <div className="tsk-rail">
              <span className="tsk-rail__bar" />
              <span className="tsk-mod tsk-mod--io">
                <span className="tsk-mod__label">DIO</span>
              </span>
              <span className="tsk-mod tsk-mod--io">
                <span className="tsk-mod__label">AIO</span>
              </span>
              <span className="tsk-mod tsk-mod--base">
                <span className="tsk-mod__screen" />
                <span className="tsk-mod__ports">
                  <span />
                  <span />
                </span>
              </span>
            </div>
          </div>
          <div className="tsk-card tsk-terminals">
            <div className="tsk-row tsk-row--title">
              <Bar px={54} tone="dark" />
              <span className="tsk-row__end">
                <span className="tsk-mono tsk-mono--soft">2/28</span>
              </span>
            </div>
            <div className="tsk-terminals__body">
              <span className="tsk-terminals__col">
                {Array.from({ length: 5 }, (_, i) => (
                  <span
                    key={i}
                    className={`tsk-screw${i === 1 ? " is-wired" : ""}`}
                  />
                ))}
              </span>
              <span className="tsk-terminals__module">
                <span className="tsk-terminals__plug" />
              </span>
              <span className="tsk-terminals__col">
                {Array.from({ length: 5 }, (_, i) => (
                  <span
                    key={i}
                    className={`tsk-screw${i === 0 ? " is-wired" : ""}`}
                  />
                ))}
              </span>
            </div>
          </div>
        </div>
      </div>
      <div className="tsk-wiz__foot">
        <span className="tsk-pill tsk-pill--guide">
          <span className="tsk-doc" />
          <Bar px={92} tone="accent" />
        </span>
        <span className="tsk-pill tsk-pill--wide" />
        <span className="tsk-pill tsk-pill--wide" />
        <span className="tsk-pill" />
      </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Dashboard with the Alarms & Limits tab open
// ---------------------------------------------------------------------------

const LIMITS: {
  label: number;
  lo: [number, number];
  hi: [number, number] | null;
}[] = [
  { label: 30, lo: [0.06, 0.42], hi: [0.02, 0.58] },
  { label: 38, lo: [0.12, 0.9], hi: null },
  { label: 56, lo: [0.1, 0.46], hi: [0.04, 0.6] },
];

function Range({
  from,
  to,
  tone,
}: {
  from: number;
  to: number;
  tone: "ok" | "danger" | "off";
}) {
  return (
    <span className={`tsk-range tsk-range--${tone}`}>
      <span
        className="tsk-range__fill"
        style={{ left: `${from * 100}%`, right: `${(1 - to) * 100}%` }}
      />
      <span className="tsk-range__knob" style={{ left: `${from * 100}%` }} />
      <span className="tsk-range__knob" style={{ left: `${to * 100}%` }} />
    </span>
  );
}

type DashboardTab = "process" | "controllers" | "alarms";

/** Dashboard page of a plant: top bar, plant list, production line, tabs. */
function Dashboard({ tab, children }: { tab: DashboardTab; children: ReactNode }) {
  return (
    <div className="tsk tsk-alarms">
      <div className="tsk-alarms__top">
        <span className="tsk-brand">
          <span className="tsk-brand__dot" />
          <Bar px={58} tone="dark" />
        </span>
        <span className="tsk-head__tools">
          <span className="tsk-round tsk-round--sm" />
          <span className="tsk-round tsk-round--sm tsk-round--badge" />
          <span className="tsk-avatar" />
        </span>
      </div>
      <div className="tsk-alarms__body">
        <aside className="tsk-alarms__plants">
          <span className="tsk-row tsk-row--title">
            <Bar px={34} tone="dark" />
            <span className="tsk-pill tsk-pill--accent tsk-pill--xs" />
          </span>
          <span className="tsk-plant-item is-active">
            <span className="tsk-brand__dot" />
            <Bar px={46} tone="accent" />
          </span>
          <span className="tsk-plant-item">
            <span className="tsk-brand__dot tsk-brand__dot--idle" />
            <Bar px={38} tone="soft" />
          </span>
        </aside>
        <div className="tsk-alarms__main">
          <div className="tsk-line">
            <div className="tsk-row tsk-row--title">
              <span className="tsk-stack">
                <Bar px={50} tone="accent" />
                <Bar px={64} tone="dark" />
              </span>
              <span className="tsk-row__end">
                <span className="tsk-pill" />
                <span className="tsk-pill tsk-pill--solid" />
              </span>
            </div>
            <div className="tsk-tiles">
              <span className="tsk-tile">
                <Bar px={44} tone="soft" />
                <span className="tsk-big">2/2</span>
              </span>
              <span className="tsk-tile">
                <Bar px={52} tone="soft" />
                <span className="tsk-meter">
                  <span style={{ width: "64%" }} />
                </span>
              </span>
              <span className="tsk-tile tsk-tile--diag">
                <span className="tsk-row tsk-row--flush">
                  <Bar px={40} tone="soft" />
                  <span className="tsk-row__end">
                    <span className="tsk-chip tsk-chip--warn">1</span>
                  </span>
                </span>
                <span className="tsk-alarm">
                  <span className="tsk-alarm__icon" />
                  <span className="tsk-mono tsk-mono--warn">BR-101</span>
                  <Bar px={34} tone="soft" />
                  <span className="tsk-ack">ACK</span>
                </span>
              </span>
            </div>
          </div>
          <div className="tsk-segments">
            <span className={`tsk-segment${tab === "process" ? " is-active" : ""}`}>
              <Bar px={58} tone={tab === "process" ? "accent" : "soft"} />
            </span>
            <span className={`tsk-segment${tab === "controllers" ? " is-active" : ""}`}>
              <span className="tsk-chipset" />
              <Bar px={50} tone={tab === "controllers" ? "accent" : "soft"} />
            </span>
            <span className={`tsk-segment${tab === "alarms" ? " is-active" : ""}`}>
              <span className="tsk-bell" />
              <Bar px={48} tone={tab === "alarms" ? "accent" : "soft"} />
            </span>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

/** PLC Controllers tab, the page the wiring wizard opens from. */
function ControllerList() {
  return (
    <div className="tsk-card tsk-controllers">
      {[
        { tag: "PLC-101", on: true },
        { tag: "PLC-102", on: false },
      ].map((plc) => (
        <div className="tsk-row tsk-row--plc" key={plc.tag}>
          <Tag>{plc.tag}</Tag>
          <span className="tsk-stack">
            <Bar px={64} tone="dark" />
            <Bar px={44} tone="soft" />
          </span>
          <span className="tsk-row__end">
            <span className={`tsk-chip ${plc.on ? "tsk-chip--ok" : "tsk-chip--off"}`} />
            <span className="tsk-pill" />
            <span className="tsk-pill tsk-pill--accent" />
          </span>
        </div>
      ))}
    </div>
  );
}

export function AlarmsScreen() {
  return (
    <Dashboard tab="alarms">
          <div className="tsk-card tsk-limits">
            {LIMITS.map((limit, i) => (
              <div className="tsk-limit" key={i}>
                <span className="tsk-stack">
                  <Bar px={limit.label} tone="dark" />
                  <Bar px={30} tone="soft" />
                </span>
                <span className="tsk-limit__rows">
                  <span className="tsk-limit__row">
                    <Toggle />
                    <span className="tsk-chip tsk-chip--ok" />
                    <span className="tsk-box" />
                    <Range from={limit.lo[0]} to={limit.lo[1]} tone="ok" />
                    <span className="tsk-box" />
                  </span>
                  <span className="tsk-limit__row">
                    <Toggle on={Boolean(limit.hi)} />
                    <span
                      className={`tsk-chip ${limit.hi ? "tsk-chip--danger" : "tsk-chip--off"}`}
                    />
                    <span className="tsk-box" />
                    <Range
                      from={limit.hi?.[0] ?? 0.02}
                      to={limit.hi?.[1] ?? 0.98}
                      tone={limit.hi ? "danger" : "off"}
                    />
                    <span className="tsk-box" />
                  </span>
                </span>
              </div>
            ))}
          </div>
    </Dashboard>
  );
}
