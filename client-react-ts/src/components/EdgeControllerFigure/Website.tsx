import { ReactorTwin } from "./Plant";
import { CHARTS, PANEL, TWIN_TRANSFORM, WEB, type ChartSpec } from "./layout";

const R = 14;

function Bar({ x, y, w, h = 7, tone = "light" }: { x: number; y: number; w: number; h?: number; tone?: "light" | "dark" | "white" }) {
  return <rect className={`ev-web__bar ev-web__bar--${tone}`} x={x} y={y} width={w} height={h} rx={h / 2} />;
}

/** Point on a knob ring: `deg` measured clockwise from 12 o'clock. */
const ring = (cx: number, cy: number, r: number, deg: number) => {
  const a = (deg * Math.PI) / 180;
  return [cx + r * Math.sin(a), cy - r * Math.cos(a)] as const;
};
/** 270° knob track, open at the bottom (Knob: START −135°, SWEEP 270°). */
const knobArc = (cx: number, cy: number, r: number) => {
  const [x0, y0] = ring(cx, cy, r, -135);
  const [x1, y1] = ring(cx, cy, r, 135);
  return `M${x0} ${y0} A${r} ${r} 0 1 1 ${x1} ${y1}`;
};

/** The web app's knob: arc track (or step dots), white face, accent needle, cap. */
function Knob({ cx, cy, value, stepped = false, name }: { cx: number; cy: number; value: number; stepped?: boolean; name?: string }) {
  const r = 23.5;
  const angle = -135 + 270 * value;
  return (
    <g className="ev-knob">
      {stepped ? (
        Array.from({ length: 12 }, (_, i) => {
          const [x, y] = ring(cx, cy, 25.5, -135 + (270 * i) / 11);
          return <circle key={i} className={`ev-knob__tick${i === 0 ? " is-active" : ""}`} cx={x} cy={y} r={2.5} />;
        })
      ) : (
        <>
          <path className="ev-knob__track" d={knobArc(cx, cy, r)} />
          <path
            className="ev-knob__progress"
            d={knobArc(cx, cy, r)}
            pathLength={100}
            strokeDasharray={`${value * 100} 100`}
            data-ev={name ? `${name}-arc` : undefined}
          />
        </>
      )}
      <circle className="ev-knob__shadow" cx={cx} cy={cy + 1.5} r={19.5} />
      <circle className="ev-knob__face" cx={cx} cy={cy} r={19} />
      <line
        className="ev-knob__needle"
        x1={cx}
        y1={cy}
        x2={cx}
        y2={cy - 13.7}
        transform={`rotate(${angle} ${cx} ${cy})`}
        data-ev={name ? `${name}-needle` : undefined}
      />
      <circle className="ev-knob__cap" cx={cx} cy={cy} r={2.5} />
    </g>
  );
}

function Toggle({ x, y }: { x: number; y: number }) {
  return (
    <g>
      <rect className="ev-toggle" x={x} y={y} width={43} height={28} rx={14} />
      <circle className="ev-toggle__knob" cx={x + 14} cy={y + 14} r={11.5} />
    </g>
  );
}

function Card({ x, y, w, h }: { x: number; y: number; w: number; h: number }) {
  return <rect className="ev-web__card" x={x} y={y} width={w} height={h} rx={10} />;
}

/** Pump card: name, status dot with "Off", switch. */
function PumpCard({ x }: { x: number }) {
  return (
    <g>
      <Card x={x} y={100} w={118} h={63} />
      <Bar x={x + 11} y={110} w={42} h={8} tone="dark" />
      <circle className="ev-web__dot" cx={x + 15} cy={143} r={3.5} />
      <Bar x={x + 22} y={140} w={20} h={6} />
      <Toggle x={x + 64} y={129} />
    </g>
  );
}

/** Setpoint or mixing card: centred name, value and knob. */
function KnobCard({ x, y, value, unit, knob, stepped = false, name }: { x: number; y: number; value: string; unit: string; knob: number; stepped?: boolean; name?: string }) {
  const cx = x + 59;
  return (
    <g>
      <Card x={x} y={y} w={118} h={98} />
      <Bar x={cx - 30} y={y + 8} w={60} h={7} tone="dark" />
      <text className="ev-web__value" x={cx} y={y + 30} textAnchor="middle">
        <tspan data-ev={name ? `${name}-value` : undefined}>{value}</tspan>
        <tspan className="ev-web__unit" dx={2}>
          {unit}
        </tspan>
      </text>
      <Knob cx={cx} cy={y + 62} value={knob} stepped={stepped} name={name} />
    </g>
  );
}

/** Controls box of the bioreactor page, in the app's own pixels (302 × 590). */
function ControlsPanel() {
  return (
    <g transform={PANEL.transform}>
      <rect className="ev-web__panel" x={0} y={0} width={302} height={590} rx={18} />
      <Bar x={25} y={19} w={46} h={6} />
      <text className="ev-web__clock" x={25} y={51}>
        08<tspan className="ev-web__colon">:</tspan>21
      </text>
      <line className="ev-web__rule" x1={20} y1={61} x2={282} y2={61} />

      <rect className="ev-web__group" x={12} y={70} width={278} height={210} rx={14} />
      <Bar x={20} y={81} w={38} h={7} />
      <PumpCard x={33} />
      <PumpCard x={161} />
      <KnobCard x={33} y={173} value="15.0" unit="°C" knob={0.15} />
      <KnobCard x={161} y={173} value="4.00" unit="pH" knob={0.29} />
      <line className="ev-web__rule" x1={20} y1={288} x2={282} y2={288} />

      <rect className="ev-web__group" x={12} y={297} width={278} height={137} rx={14} />
      <Bar x={20} y={308} w={40} h={7} />
      <KnobCard x={33} y={327} value="0" unit="rpm" knob={0} name="mixer" />
      <KnobCard x={161} y={327} value="0" unit="%" knob={0} stepped />
      <line className="ev-web__rule" x1={20} y1={443} x2={282} y2={443} />

      <rect className="ev-web__group" x={12} y={451} width={278} height={129} rx={14} />
      <Bar x={20} y={464} w={78} h={8} />
      <text className="ev-web__level" x={281} y={476} textAnchor="end">
        62.0%
      </text>
      <rect className="ev-web__track" x={33} y={486} width={246} height={5} rx={2.5} />
      <rect className="ev-web__fill" x={33} y={486} width={246 * 0.62} height={5} rx={2.5} />
      <Bar x={33} y={499} w={112} h={8} />
      <Bar x={33} y={521} w={44} h={5} />
      <rect className="ev-web__input" x={33} y={534} width={89} height={34} rx={9} />
      <Bar x={44} y={547} w={10} h={8} />
      <Bar x={104} y={547} w={7} h={8} />
      <rect className="ev-web__btn ev-web__btn--fill" x={129} y={534} width={71} height={34} rx={9} />
      <Bar x={151} y={547} w={26} h={8} tone="white" />
      <rect className="ev-web__btn" x={208} y={534} width={71} height={34} rx={9} />
      <Bar x={226} y={547} w={35} h={8} />
    </g>
  );
}

function Chart({ spec, index }: { spec: ChartSpec; index: number }) {
  const { x0, x1, y } = spec.box;
  return (
    <g>
      {index ? <line className="ev-web__rule" x1={x0 - 6} y1={y - 6} x2={x1 + 2} y2={y - 6} /> : null}
      <Bar x={x0 - 4} y={y} w={30} h={4} tone="dark" />
      <Bar x={x1 - 38} y={y + 0.5} w={8} h={3} />
      <text className="ev-web__chart-value" x={x1 + 1} y={y + 4} textAnchor="end">
        <tspan data-ev={`${spec.id}-value`}>{spec.format(spec.base)}</tspan>
      </text>
      {spec.grid.map((gy, i) => (
        <g key={gy}>
          <Bar x={x0 - 4} y={gy - 1.2} w={9} h={2.4} />
          <line className="ev-web__grid" x1={x0 + 8} y1={gy} x2={x1} y2={gy} />
          {i === 1 && spec.sp != null ? <line className="ev-web__sp" x1={x0 + 8} y1={spec.sp} x2={x1} y2={spec.sp} /> : null}
        </g>
      ))}
      <path className="ev-web__trace" data-ev={`${spec.id}-trace`} d="" />
      <circle className="ev-web__trace-dot" data-ev={`${spec.id}-dot`} cx={x1} cy={spec.box.mid} r={1.6} />
      <Bar x={(x0 + x1) / 2 - 3} y={spec.grid[spec.grid.length - 1] + 5} w={10} h={2.4} />
    </g>
  );
}

/**
 * The bioreactor page in a browser window: the controls box on the left (the
 * visitor turns the mixer knob), the live reactor in the middle and the
 * charts on the right, filled by the readings that arrive.
 */
export function Website({ shadowFilter, clipId }: { shadowFilter: string; clipId: string }) {
  const { x, y, w, h, chrome } = WEB;
  const top = y + chrome;
  const nav = 18;
  return (
    <g className="ev-web">
      <defs>
        <clipPath id={clipId}>
          <rect x={PANEL.center.x} y={top + nav} width={PANEL.center.w} height={y + h - top - nav - 2} />
        </clipPath>
      </defs>
      <rect className="ev-shadow" x={x + 14} y={y + 26} width={w - 28} height={h - 18} rx={16} filter={shadowFilter} />
      <rect className="ev-web__window" x={x} y={y} width={w} height={h} rx={R} />
      <path
        className="ev-web__chrome"
        d={`M${x} ${top} V${y + R} Q${x} ${y} ${x + R} ${y} H${x + w - R} Q${x + w} ${y} ${x + w} ${y + R} V${top} Z`}
      />
      {[0, 1, 2].map((i) => (
        <circle key={i} className="ev-web__light" cx={x + 13 + i * 10} cy={y + chrome / 2} r={3.3} />
      ))}
      <rect className="ev-web__url" x={x + 108} y={y + 5} width={170} height={12} rx={4.5} />
      <rect className="ev-web__lock" x={x + 124} y={y + 10.4} width={4.6} height={3.6} rx={0.9} />
      <path className="ev-web__lock-loop" d={`M${x + 125.2} ${y + 10.6} V${y + 9.5} A1.1 1.1 0 0 1 ${x + 127.4} ${y + 9.5} V${y + 10.6}`} />
      <text className="ev-web__url-text" x={x + 132} y={y + 13.7}>
        bioversee.com/dashboard/bioreactor
      </text>
      <path
        className="ev-web__page"
        d={`M${x} ${top} H${x + w} V${y + h - R} Q${x + w} ${y + h} ${x + w - R} ${y + h} H${x + R} Q${x} ${y + h} ${x} ${y + h - R} Z`}
      />
      <rect className="ev-web__nav" x={x} y={top} width={w} height={nav} />
      <line className="ev-web__rule" x1={x} y1={top} x2={x + w} y2={top} />
      <line className="ev-web__rule" x1={x} y1={top + nav} x2={x + w} y2={top + nav} />
      <Bar x={x + 10} y={top + 6.5} w={34} h={5} tone="dark" />
      <circle className="ev-web__icon" cx={x + w - 42} cy={top + nav / 2} r={5} />
      <circle className="ev-web__icon" cx={x + w - 28} cy={top + nav / 2} r={5} />
      <circle className="ev-web__avatar" cx={x + w - 14} cy={top + nav / 2} r={5.4} />

      <ControlsPanel />

      <g clipPath={`url(#${clipId})`}>
        <g transform={TWIN_TRANSFORM}>
          <ReactorTwin />
        </g>
      </g>

      <rect className="ev-web__card" x={PANEL.charts.x} y={PANEL.charts.y} width={PANEL.charts.w} height={PANEL.charts.h} rx={7} />
      {CHARTS.map((spec, i) => (
        <Chart key={spec.id} spec={spec} index={i} />
      ))}
      <rect className="ev-web__outline" x={x} y={y} width={w} height={h} rx={R} />
    </g>
  );
}
