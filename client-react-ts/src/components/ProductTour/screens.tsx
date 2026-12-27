import type { CSSProperties, ReactNode } from "react";

/**
 * Skeletons of three web app screens for the landing tour. They follow the
 * real layouts (plant view, wiring wizard, alarm limits) at 680 × 400 and use
 * bars instead of words, so they read the same in every language.
 */

const w = (px: number) => ({ ["--w" as string]: `${px}px` }) as CSSProperties;

function Bar({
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
// Plant view
// ---------------------------------------------------------------------------

type Pt = [number, number];
const pathOf = (points: Pt[]) =>
  points.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join(" ");

/** A steel pipe with the medium flowing inside it. */
function Pipe({
  points,
  medium,
}: {
  points: Pt[];
  medium: "water" | "air" | "jacket" | "dose";
}) {
  const d = pathOf(points);
  return (
    <g className={`tsk-pipe tsk-pipe--${medium}`}>
      <path className="tsk-pipe__steel" d={d} />
      <path className="tsk-pipe__bore" d={d} />
      <path className="tsk-pipe__flow" d={d} />
    </g>
  );
}

function Plate({ x, y, text }: { x: number; y: number; text: string }) {
  const width = text.length * 5.2 + 10;
  return (
    <g className="tsk-plate" transform={`translate(${x - width / 2} ${y})`}>
      <rect width={width} height={12} rx={2.5} />
      <text x={width / 2} y={8.6}>
        {text}
      </text>
    </g>
  );
}

function Reactor({
  x,
  y,
  wide,
  tall,
  level,
  id,
}: {
  x: number;
  y: number;
  wide: number;
  tall: number;
  level: number;
  id: string;
}) {
  const r = wide / 2;
  const liquidTop = y + tall * (1 - level);
  return (
    <g className="tsk-reactor">
      <clipPath id={`tsk-vessel-${id}`}>
        <rect
          x={x + 4}
          y={y + 4}
          width={wide - 8}
          height={tall - 8}
          rx={r - 4}
        />
      </clipPath>
      <rect
        className="tsk-reactor__shell"
        x={x}
        y={y}
        width={wide}
        height={tall}
        rx={r}
      />
      <rect
        className="tsk-reactor__inside"
        x={x + 4}
        y={y + 4}
        width={wide - 8}
        height={tall - 8}
        rx={r - 4}
      />
      <g clipPath={`url(#tsk-vessel-${id})`}>
        <g className="tsk-reactor__liquid">
          <path
            d={`M${x - 20} ${liquidTop} q ${wide / 4} -5 ${wide / 2} 0 t ${wide / 2} 0 t ${wide / 2} 0 t ${wide / 2} 0 V ${y + tall} H ${x - 20} Z`}
          />
        </g>
        <g className="tsk-reactor__bubbles">
          {[0.3, 0.45, 0.6, 0.7].map((share, i) => (
            <circle
              key={share}
              cx={x + wide * share}
              cy={y + tall - 14}
              r={1.6 + (i % 2) * 0.6}
              style={{ animationDelay: `${i * 0.55}s` }}
            />
          ))}
        </g>
      </g>
      <line
        className="tsk-reactor__shaft"
        x1={x + r}
        y1={y - 12}
        x2={x + r}
        y2={y + tall - 30}
      />
      <rect
        className="tsk-reactor__blade"
        x={x + r - 16}
        y={y + tall - 58}
        width={32}
        height={5}
        rx={1.5}
      />
      <rect
        className="tsk-reactor__blade"
        x={x + r - 16}
        y={y + tall - 36}
        width={32}
        height={5}
        rx={1.5}
      />
      <rect
        className="tsk-reactor__motor"
        x={x + r - 8}
        y={y - 24}
        width={16}
        height={14}
        rx={2.5}
      />
      <rect
        className="tsk-reactor__probe"
        x={x + r - 30}
        y={y - 4}
        width={8}
        height={7}
        rx={1.5}
      />
      <rect
        className="tsk-reactor__probe"
        x={x + r + 22}
        y={y - 2}
        width={8}
        height={7}
        rx={1.5}
      />
      <g
        transform={`translate(${x + r - 15} ${y + tall * 0.42})`}
        className="tsk-reactor__badge"
      >
        <rect width={30} height={13} rx={6.5} />
        <text x={15} y={9.2}>
          {Math.round(level * 100)}%
        </text>
      </g>
    </g>
  );
}

export function PlantScreen() {
  return (
    <div className="tsk tsk-plant">
      <div className="tsk-head">
        <Bar px={74} tone="dark" />
        <span className="tsk-head__tools">
          <span className="tsk-round" />
          <span className="tsk-round" />
          <span className="tsk-round tsk-round--accent" />
        </span>
      </div>
      <div className="tsk-plant__canvas">
        <svg
          viewBox="0 0 656 330"
          className="tsk-plant__svg"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="tsk-liquid" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#4fd8e4" />
              <stop offset="1" stopColor="#3a8fe0" />
            </linearGradient>
          </defs>
          {/* Feed line: water source → pump → valve → BR-101 */}
          <Pipe
            medium="water"
            points={[
              [58, 128],
              [106, 128],
            ]}
          />
          <Pipe
            medium="water"
            points={[
              [148, 128],
              [196, 128],
            ]}
          />
          <Pipe
            medium="water"
            points={[
              [230, 128],
              [262, 128],
              [262, 96],
              [292, 96],
            ]}
          />
          {/* Air from the compressor into the sparger */}
          <Pipe
            medium="air"
            points={[
              [150, 262],
              [262, 262],
              [262, 214],
              [300, 214],
            ]}
          />
          {/* Jacket loop to the skid */}
          <Pipe
            medium="jacket"
            points={[
              [300, 236],
              [282, 236],
              [282, 290],
              [246, 290],
            ]}
          />
          <Pipe
            medium="jacket"
            points={[
              [196, 290],
              [176, 290],
              [176, 306],
              [404, 306],
              [404, 236],
              [392, 236],
            ]}
          />
          {/* Dosing into the lid */}
          <Pipe
            medium="dose"
            points={[
              [360, 40],
              [360, 58],
            ]}
          />
          {/* Transfer BR-101 → FCV-102 → BR-102 */}
          <Pipe
            medium="water"
            points={[
              [346, 250],
              [346, 276],
              [440, 276],
            ]}
          />
          <Pipe
            medium="water"
            points={[
              [470, 276],
              [486, 276],
              [486, 118],
              [512, 118],
            ]}
          />
          {/* Drain */}
          <Pipe
            medium="water"
            points={[
              [560, 230],
              [560, 262],
              [598, 262],
            ]}
          />

          {/* WS-101 */}
          <g className="tsk-unit">
            <rect
              x={30}
              y={106}
              width={28}
              height={40}
              rx={7}
              className="tsk-unit__body"
            />
            <rect
              x={35}
              y={120}
              width={18}
              height={21}
              rx={4}
              className="tsk-unit__water"
            />
            <rect
              x={28}
              y={146}
              width={32}
              height={5}
              rx={2}
              className="tsk-unit__base"
            />
          </g>
          {/* P-101 */}
          <g className="tsk-unit">
            <circle cx={118} cy={128} r={14} className="tsk-unit__body" />
            <circle cx={118} cy={128} r={5.5} className="tsk-unit__hub" />
            <path
              d="M118 123.5v9M113.5 128h9"
              className="tsk-unit__rotor tsk-spin"
            />
            <rect
              x={130}
              y={118}
              width={22}
              height={20}
              rx={3}
              className="tsk-unit__body"
            />
            <path
              d="M136 121v14M141 121v14M146 121v14"
              className="tsk-unit__fins"
            />
            <rect
              x={102}
              y={144}
              width={52}
              height={5}
              rx={2}
              className="tsk-unit__base"
            />
          </g>
          {/* FCV-101 */}
          <g className="tsk-unit">
            <path
              d="M198 118 L213 128 L198 138 Z M228 118 L213 128 L228 138 Z"
              className="tsk-unit__body"
            />
            <line
              x1={213}
              y1={128}
              x2={213}
              y2={110}
              className="tsk-unit__stem"
            />
            <rect
              x={203}
              y={98}
              width={20}
              height={13}
              rx={2.5}
              className="tsk-unit__body"
            />
            <rect
              x={206}
              y={101}
              width={14}
              height={5}
              rx={1}
              className="tsk-unit__screen"
            />
          </g>
          {/* K-101 */}
          <g className="tsk-unit">
            <rect
              x={96}
              y={250}
              width={54}
              height={22}
              rx={10}
              className="tsk-unit__body"
            />
            <rect
              x={104}
              y={236}
              width={20}
              height={14}
              rx={2.5}
              className="tsk-unit__body"
            />
            <circle cx={136} cy={243} r={5} className="tsk-unit__gauge" />
            <rect
              x={92}
              y={272}
              width={62}
              height={5}
              rx={2}
              className="tsk-unit__base"
            />
          </g>
          {/* TCU-101 */}
          <g className="tsk-unit">
            <rect
              x={196}
              y={276}
              width={22}
              height={26}
              rx={4}
              className="tsk-unit__body"
            />
            <rect
              x={220}
              y={272}
              width={26}
              height={30}
              rx={3}
              className="tsk-unit__body"
            />
            <path
              d="M226 277v20M232 277v20M238 277v20"
              className="tsk-unit__fins"
            />
            <rect
              x={192}
              y={302}
              width={58}
              height={5}
              rx={2}
              className="tsk-unit__base"
            />
          </g>
          {/* DP-101 */}
          <g className="tsk-unit">
            <rect
              x={340}
              y={12}
              width={18}
              height={26}
              rx={4}
              className="tsk-unit__body"
            />
            <rect
              x={362}
              y={12}
              width={18}
              height={26}
              rx={4}
              className="tsk-unit__body"
            />
            <rect
              x={343}
              y={22}
              width={12}
              height={13}
              rx={2}
              className="tsk-unit__acid"
            />
            <rect
              x={365}
              y={26}
              width={12}
              height={9}
              rx={2}
              className="tsk-unit__base-liquid"
            />
          </g>
          {/* FCV-102 */}
          <g className="tsk-unit">
            <path
              d="M440 268 L455 276 L440 284 Z M470 268 L455 276 L470 284 Z"
              className="tsk-unit__body"
            />
            <line
              x1={455}
              y1={276}
              x2={455}
              y2={262}
              className="tsk-unit__stem"
            />
            <rect
              x={447}
              y={252}
              width={16}
              height={11}
              rx={2.5}
              className="tsk-unit__body"
            />
          </g>
          {/* DR-101 */}
          <g className="tsk-unit">
            <path
              d="M598 256 h14 a6 6 0 0 1 6 6 v8 h-8 v-6 h-12 Z"
              className="tsk-unit__body"
            />
            <rect
              x={600}
              y={278}
              width={24}
              height={4}
              rx={2}
              className="tsk-unit__base"
            />
          </g>

          <Reactor id="br1" x={292} y={58} wide={112} tall={192} level={0.64} />
          <Reactor id="br2" x={512} y={78} wide={96} tall={152} level={0.38} />

          <Plate x={44} y={158} text="WS-101" />
          <Plate x={128} y={156} text="P-101" />
          <Plate x={213} y={146} text="FCV-101" />
          <Plate x={123} y={284} text="K-101" />
          <Plate x={221} y={314} text="TCU-101" />
          <Plate x={409} y={18} text="DP-101" />
          <Plate x={455} y={290} text="FCV-102" />
          <Plate x={611} y={290} text="DR-101" />
          <Plate x={348} y={268} text="BR-101" />
          <Plate x={560} y={242} text="BR-102" />
        </svg>
        <div className="tsk-plant__legend">
          <span className="tsk-dot tsk-dot--water" />
          <Bar px={30} tone="soft" />
          <span className="tsk-dot tsk-dot--air" />
          <Bar px={18} tone="soft" />
          <span className="tsk-dot tsk-dot--jacket" />
          <Bar px={26} tone="soft" />
          <span className="tsk-dot tsk-dot--dose" />
          <Bar px={28} tone="soft" />
        </div>
      </div>
    </div>
  );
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
    <div className="tsk tsk-wiz">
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

export function AlarmsScreen() {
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
            <span className="tsk-segment">
              <Bar px={58} tone="soft" />
            </span>
            <span className="tsk-segment">
              <Bar px={50} tone="soft" />
            </span>
            <span className="tsk-segment is-active">
              <span className="tsk-bell" />
              <Bar px={48} tone="accent" />
            </span>
          </div>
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
        </div>
      </div>
    </div>
  );
}
