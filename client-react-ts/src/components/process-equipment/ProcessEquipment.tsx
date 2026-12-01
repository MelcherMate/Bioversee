/**
 * Flat "pipe-metal" equipment drawings for the Bioversee canvas.
 *
 *  - <ControlValve open />    pneumatic globe control valve (flanged body, bonnet,
 *                             yoke, diaphragm actuator, side positioner). The stem
 *                             coupling travels up when open, down when closed.
 *  - <CentrifugalPump running /> horizontal end-suction pump on a baseplate
 *                             (volute casing, bearing frame, coupling, finned motor,
 *                             fan cowl). Coupling hubs animate while running.
 *
 * Drawing units: pipe outer diameter = 20. Render at any `scale` (default 0.55).
 * Port coordinates (for React Flow handles etc.) live in `./geometry` (`portPx`).
 */
import { useId } from "react";
import { PUMP_VIEWBOX, VALVE_VIEWBOX } from "./geometry";

const C = {
  metal: "#a6a5ad",
  dark: "#8c8b93",
  deep: "#62616a",
  line: "#6e6d75",
  steel: "#d0cfd5",
  on: "#2f9e5f",
  off: "#c4553f",
  idle: "#8a8991",
};

const STYLE = `
@keyframes bv-hubspin { to { transform: translateY(4px); } }
.bv-spin { animation: bv-hubspin .22s linear infinite; }
`;

/** Horizontal pipe stub: fill + top/bottom outline only, so it joins canvas pipes seamlessly. */
const StubH = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => (
  <>
    <rect x={x} y={y} width={w} height={h} fill={C.metal} stroke="none" />
    <path d={`M${x} ${y}H${x + w}M${x} ${y + h}H${x + w}`} fill="none" />
  </>
);
const StubV = ({ x, y, w, h }: { x: number; y: number; w: number; h: number }) => (
  <>
    <rect x={x} y={y} width={w} height={h} fill={C.metal} stroke="none" />
    <path d={`M${x} ${y}V${y + h}M${x + w} ${y}V${y + h}`} fill="none" />
  </>
);
const Bolts = ({ pts, r = 1.4 }: { pts: [number, number][]; r?: number }) => (
  <>
    {pts.map(([x, y]) => (
      <circle key={`${x},${y}`} cx={x} cy={y} r={r} fill={C.deep} stroke="none" />
    ))}
  </>
);

/* ------------------------------------------------------------------ */
/* Control valve                                                       */
/* ------------------------------------------------------------------ */

export function ControlValveGlyph({ open }: { open: boolean }) {
  const travel = open ? -9 : 9;
  return (
    <g stroke={C.line} strokeWidth={1.5} strokeLinejoin="round">
      <StubH x={-72} y={-10} w={34} h={20} />
      <StubH x={38} y={-10} w={34} h={20} />
      {/* globe body */}
      <path
        d="M-34 -11C-24 -11 -24 -22 0 -22S24 -11 34 -11V11C24 11 24 22 0 22S-24 11 -34 11Z"
        fill={C.metal}
      />
      {/* end flanges */}
      <rect x={-42} y={-19} width={8} height={38} rx={1.5} fill={C.dark} />
      <rect x={34} y={-19} width={8} height={38} rx={1.5} fill={C.dark} />
      <Bolts
        pts={[
          [-38, -15],
          [-38, 15],
          [38, -15],
          [38, 15],
        ]}
      />
      {/* bonnet */}
      <rect x={-8} y={-40} width={16} height={14} fill={C.metal} />
      <rect x={-15} y={-27} width={30} height={6} rx={1} fill={C.dark} />
      {/* yoke */}
      <rect x={-14} y={-44} width={28} height={4} rx={1} fill={C.dark} />
      <rect x={-13} y={-76} width={4} height={32} fill={C.metal} />
      <rect x={9} y={-76} width={4} height={32} fill={C.metal} />
      <rect x={-16} y={-80} width={32} height={4} rx={1} fill={C.dark} />
      {/* stem + travel ticks (top = open, bottom = closed) */}
      <rect x={-1.8} y={-76} width={3.6} height={32} fill={C.steel} />
      <path d="M-19 -69H-15M-19 -51H-15" stroke={C.deep} />
      {/* positioner bracket */}
      <rect x={13} y={-62} width={5} height={4} fill={C.dark} />
      {/* moving stem coupling + feedback arm */}
      <g style={{ transform: `translateY(${travel}px)`, transition: "transform .45s ease" }}>
        <rect x={-6} y={-63.5} width={12} height={7} rx={1} fill={C.dark} />
        <path d="M6 -60H22" stroke={C.deep} strokeWidth={2} strokeLinecap="round" />
      </g>
      {/* positioner */}
      <rect x={18} y={-72} width={18} height={22} rx={2} fill={C.metal} />
      <circle cx={27} cy={-65} r={3.5} fill={C.steel} />
      <circle cx={27} cy={-56} r={2.2} fill={open ? C.on : C.off} />
      {/* instrument air tubing to actuator */}
      <path
        d="M36 -61H44Q48 -61 48 -65V-108Q48 -114 42 -114H4Q0 -114 0 -110"
        fill="none"
        stroke={C.deep}
        strokeWidth={2}
      />
      {/* diaphragm actuator */}
      <path d="M-14 -80Q-30 -81 -36 -89H36Q30 -81 14 -80Z" fill={C.metal} />
      <rect x={-40} y={-93} width={80} height={4} rx={1.5} fill={C.dark} />
      <Bolts
        pts={[
          [-32, -91],
          [-16, -91],
          [0, -91],
          [16, -91],
          [32, -91],
        ]}
        r={1.1}
      />
      <path d="M-36 -93C-36 -112 36 -112 36 -93Z" fill={C.metal} />
      <rect x={-3} y={-112} width={6} height={6} rx={1} fill={C.dark} />
    </g>
  );
}

export function ControlValve({
  open,
  scale = 0.55,
  className,
}: {
  open: boolean;
  scale?: number;
  className?: string;
}) {
  const vb = VALVE_VIEWBOX;
  return (
    <svg
      className={className}
      width={vb.w * scale}
      height={vb.h * scale}
      viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
      style={{ overflow: "visible", display: "block" }}
    >
      <ControlValveGlyph open={open} />
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Centrifugal pump                                                    */
/* ------------------------------------------------------------------ */

const STRIPES = Array.from({ length: 10 }, (_, i) => `M-10 ${-18 + i * 4}H6`).join("");

export function CentrifugalPumpGlyph({
  running,
  discharge = "top",
}: {
  running: boolean;
  discharge?: "top" | "right";
}) {
  const clipId = `bv-hub-${useId().replace(/:/g, "")}`;
  return (
    <g stroke={C.line} strokeWidth={1.5} strokeLinejoin="round">
      <style>{STYLE}</style>
      <defs>
        <clipPath id={clipId}>
          <rect x={-10} y={-10} width={7} height={20} rx={1.5} />
          <rect x={-1} y={-10} width={7} height={20} rx={1.5} />
        </clipPath>
      </defs>
      {/* baseplate + feet */}
      <rect x={-92} y={44} width={180} height={8} rx={1.5} fill={C.dark} />
      <Bolts
        pts={[
          [-84, 48],
          [80, 48],
        ]}
        r={1.6}
      />
      <path d="M-66 30L-54 30L-52 44L-68 44Z" fill={C.dark} />
      <path d="M-30 11L-18 11L-16 44L-32 44Z" fill={C.dark} />
      <path d="M16 26L30 26L32 44L14 44Z" fill={C.dark} />
      <path d="M48 26L62 26L64 44L46 44Z" fill={C.dark} />
      {/* suction nozzle (axial, end suction) */}
      <StubH x={-104} y={-10} w={22} h={20} />
      <rect x={-84} y={-17} width={6} height={34} rx={1} fill={C.dark} />
      {/* discharge nozzle (top) */}
      {discharge === "top" ? (
        <StubV x={-70} y={-84} w={20} h={23} />
      ) : (
        <path d="M-70 -61V-74A20 20 0 0 1 -50 -94H94V-74H-50V-61Z" fill={C.metal} />
      )}
      <rect x={-69} y={-56} width={18} height={24} fill={C.metal} />
      <rect x={-73} y={-61} width={26} height={6} rx={1} fill={C.dark} />
      <Bolts
        pts={[
          [-70, -58],
          [-50, -58],
        ]}
        r={1.2}
      />
      {/* volute casing + back cover */}
      <path
        d="M-78 -13C-74 -13 -74 -32 -62 -34L-54 -34C-46 -34 -42 -28 -42 -18L-42 20C-42 30 -48 33 -58 33C-70 33 -76 24 -78 13Z"
        fill={C.metal}
      />
      <rect x={-46} y={-26} width={5} height={52} rx={1} fill={C.dark} />
      {/* bearing frame */}
      <path d="M-41 -16L-28 -11L-14 -11L-14 11L-28 11L-41 16Z" fill={C.metal} />
      {/* shaft + coupling */}
      <rect x={-14} y={-3} width={22} height={6} fill={C.steel} />
      <rect x={-10} y={-10} width={7} height={20} rx={1.5} fill={C.dark} />
      <rect x={-1} y={-10} width={7} height={20} rx={1.5} fill={C.dark} />
      <g clipPath={`url(#${clipId})`}>
        <g className={running ? "bv-spin" : undefined}>
          <path d={STRIPES} stroke={C.deep} strokeOpacity={0.55} strokeWidth={1.2} />
        </g>
      </g>
      {/* motor */}
      <rect x={6} y={-22} width={6} height={44} rx={2} fill={C.dark} />
      <rect x={11} y={-26} width={56} height={52} rx={4} fill={C.metal} />
      <path
        d="M17 -18H61M17 -12H61M17 -6H61M17 0H61M17 6H61M17 12H61M17 18H61"
        stroke={C.deep}
        strokeOpacity={0.5}
      />
      <rect x={26} y={-37} width={22} height={11} rx={2} fill={C.metal} />
      <circle cx={37} cy={-31.5} r={2.4} fill={running ? C.on : C.idle} />
      {/* fan cowl */}
      <path d="M67 -23L74 -21Q80 -19 80 -11L80 11Q80 19 74 21L67 23Z" fill={C.dark} />
      <path d="M72 -15V15M76 -13V13" stroke={C.deep} strokeOpacity={0.6} />
    </g>
  );
}

export function CentrifugalPump({
  running,
  discharge = "top",
  scale = 0.55,
  className,
}: {
  running: boolean;
  discharge?: "top" | "right";
  scale?: number;
  className?: string;
}) {
  const vb = PUMP_VIEWBOX;
  return (
    <svg
      className={className}
      width={vb.w * scale}
      height={vb.h * scale}
      viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
      style={{ overflow: "visible", display: "block" }}
    >
      <CentrifugalPumpGlyph running={running} discharge={discharge} />
    </svg>
  );
}
