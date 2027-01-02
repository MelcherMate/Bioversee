/**
 * Industrial process-equipment drawings in Bioversee's brushed pipe-metal language.
 *
 *  - <ControlValveGlyph open pipeOd />       smart digital linear control valve
 *  - <CentrifugalPumpGlyph running pipeOd /> horizontal end-suction pump skid
 *  - <WaterSourceGlyph open flowing pipeOd /> compact feed-water reservoir
 *  - <WaterSinkGlyph flowing pipeOd />       simple air-break drain funnel
 *  - <AirCompressorGlyph running />          skid-mounted air compressor
 *  - <JacketUtilityGlyph mode pipeOd />      tank + HX jacket utility
 *  - <DoseUtilityGlyph mode pipeOd />        dual-tank dosing skid (A/B)
 *  - <EquipmentLibraryPreview kind />        compact 72×72 tile preview
 *
 * Glyphs use centered authoring coordinates (-120..120 on X and Y; pipe ports
 * sit on the ±120 box edges so blueprint pipes join flush without gaps).
 */
import { useId } from "react";
import { OUTFLOW_PIPE_OD } from "../Canvas/bioreactorLayout";
import type { ProcessEquipmentKind } from "../../lib/pipeFittings";
import {
  DOSE_FLOW_WIDTH,
  DOSE_PIPE_OD,
  THERMAL_PIPE_OD,
} from "../../lib/pipeMedia";
import { PIPE_METAL } from "../pressure-vessel/pipe-style";
import {
  AIR_COMPRESSOR_OUTLET_DX,
  EQUIPMENT_HALF,
  PUMP_DISCHARGE_DX,
  PUMP_VIEWBOX,
  VALVE_VIEWBOX,
  WATER_SINK_BEND_R,
  WATER_SINK_BEND_START_X,
  WATER_SINK_FLANGE_X,
  WATER_SINK_FUNNEL_Y,
  WATER_SINK_SPOUT_TIP_Y,
  WATER_SINK_SPOUT_X,
  WATER_SOURCE_OUTLET_DX,
  WATER_SOURCE_STUB_X,
} from "./geometry";

const C = {
  metal: PIPE_METAL.base,
  core: PIPE_METAL.core,
  dark: PIPE_METAL.flange,
  deep: PIPE_METAL.bolt,
  line: PIPE_METAL.stroke,
  steel: PIPE_METAL.light,
  on: "#22a05b",
  off: "#c94f38",
  idle: "#858b97",
  /** Process water — matches plant pipe and vessel outlet water. */
  water: "#279ED5",
  waterDeep: "#1F84B4",
  waterCrest: "#41E0E0",
  air: "#94a3b8",
  /** Match vessel jacket warm / cold liquid. */
  hot: "#e11d48",
  cold: "#41E0E0",
  acid: "#e11d48",
  base: "#2563eb",
};

const SPIN_STYLE = `
@keyframes bv-hubspin { to { transform: translateY(6px); } }
@keyframes bv-rotorspin { to { transform: rotate(360deg); } }
@keyframes bv-piston {
  0%, 100% { transform: translateY(0); }
  50% { transform: translateY(7px); }
}
@keyframes bv-bubble-rise {
  0% { transform: translateY(6px); opacity: 0; }
  20% { opacity: 0.78; }
  85% { opacity: 0.62; }
  100% { transform: translateY(-38px); opacity: 0; }
}
@keyframes bv-meniscus-slide {
  from { transform: translateX(0); }
  to { transform: translateX(28px); }
}
@keyframes bv-sump-ripple {
  0%, 100% { transform: scaleX(0.84); opacity: 0.94; }
  50% { transform: scaleX(1.16); opacity: 0.52; }
}
.bv-spin { animation: bv-hubspin .2s linear infinite; }
/* Hub must sit at local (0,0) via an SVG translate parent — origin 0 0. */
.bv-rotor-spin {
  transform-origin: 0 0;
  animation: bv-rotorspin 0.75s linear infinite;
}
.bv-piston {
  transform-origin: 0 0;
  animation: bv-piston 0.28s ease-in-out infinite;
}
.bv-piston-delay {
  animation-delay: -0.14s;
}
.bv-bubble {
  animation: bv-bubble-rise 1.4s ease-in infinite;
}
.bv-bubble-2 {
  animation: bv-bubble-rise 1.4s ease-in -0.47s infinite;
}
.bv-bubble-3 {
  animation: bv-bubble-rise 1.4s ease-in -0.94s infinite;
}
.bv-meniscus-wave {
  animation: bv-meniscus-slide 0.85s linear infinite;
}
.bv-sump-ripple {
  transform-origin: 0 0;
  animation: bv-sump-ripple 0.52s ease-in-out infinite;
}
`;

/**
 * Vessel-matched flat brushed-stainless pipe stub (matches `ThermalJacket`
 * with `wallPad = 3` and `AeratorSupply` with `wallPad = 2` on `BioreactorCard`).
 */
function VesselPipeStubH({
  x,
  y,
  w,
  od,
  wallPad,
}: {
  x: number;
  y: number;
  w: number;
  od: number;
  wallPad: number;
}) {
  return (
    <g fill="none" strokeLinecap="butt">
      <path
        d={`M${x} ${y}H${x + w}`}
        stroke={C.line}
        strokeWidth={od + wallPad}
      />
      <path
        d={`M${x} ${y}H${x + w}`}
        stroke={C.metal}
        strokeWidth={od}
      />
    </g>
  );
}

/**
 * Coaxial 3-layer pipe run matching `PipeShape.tsx` (`od + 3.4` outer wall,
 * `od` metal barrel, `0.36 * od` core at `0.78` opacity) to the exact subpixel
 * so plant pipes and equipment stubs join without any thickness step.
 */
function CoaxialCurve({ d, od }: { d: string; od: number }) {
  return (
    <g fill="none" stroke="none" strokeLinecap="butt" strokeLinejoin="round">
      <path d={d} stroke={C.line} strokeWidth={od + 3.4} />
      <path d={d} stroke={C.metal} strokeWidth={od} />
      <path
        d={d}
        stroke={C.core}
        strokeWidth={Math.max(2.6, od * 0.36)}
        opacity={0.78}
      />
    </g>
  );
}

/** Coaxial horizontal pipe stub whose open end sits flush on the node boundary. */
function CoaxialStubH({
  x,
  y,
  w,
  od,
}: {
  x: number;
  y: number;
  w: number;
  od: number;
}) {
  return <CoaxialCurve d={`M${x} ${y}H${x + w}`} od={od} />;
}

/** Coaxial vertical pipe stub whose open end sits flush on the node boundary. */
function CoaxialStubV({
  x,
  y,
  h,
  od,
}: {
  x: number;
  y: number;
  h: number;
  od: number;
}) {
  return <CoaxialCurve d={`M${x} ${y}V${y + h}`} od={od} />;
}

function Bolts({ pts, r = 2 }: { pts: [number, number][]; r?: number }) {
  return (
    <>
      {pts.map(([x, y]) => (
        <circle key={`${x},${y}`} cx={x} cy={y} r={r} fill={C.deep} stroke="none" />
      ))}
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Smart digital linear control valve                                  */
/* ------------------------------------------------------------------ */

/** Foremost forged body & bolted flanges of `ControlValveGlyph` (occludes pipe water). */
export function ControlValveBodyCover({
  pipeOd = OUTFLOW_PIPE_OD,
}: {
  pipeOd?: number;
}) {
  const flangeH = Math.max(50, pipeOd + 22);
  const fh = flangeH / 2;
  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      {/* Machined stainless high-Cv contoured body + coaxial brushed highlight */}
      <path
        d="M-50 -15H-34C-26 -15 -22 -27 0 -27C22 -27 26 -15 34 -15H50V15H34C26 15 22 25 0 25C-22 25 -26 15 -34 15H-50Z"
        fill={C.metal}
      />
      <path
        d="M-46 -5.5H-32C-24 -5.5 -20 -11 0 -11C20 -11 24 -5.5 32 -5.5H46V5.5H32C24 5.5 20 10.5 0 10.5C-20 10.5 -24 5.5 -32 5.5H-46Z"
        fill={C.core}
        opacity={0.56}
        stroke="none"
      />
      {/* Internal angle-seat trim contour hint */}
      <path
        d="M-16 8C-6 8 6 -8 16 -8"
        fill="none"
        stroke={C.deep}
        strokeOpacity={0.34}
        strokeWidth={1.8}
        strokeLinecap="round"
      />

      {/* Bolted end flanges */}
      <rect x={-60} y={-fh} width={10} height={flangeH} rx={2} fill={C.dark} />
      <rect x={50} y={-fh} width={10} height={flangeH} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [-55, -fh + 6],
          [-55, 0],
          [-55, fh - 6],
          [55, -fh + 6],
          [55, 0],
          [55, fh - 6],
        ]}
        r={1.85}
      />
    </g>
  );
}

export function ControlValveGlyph({
  open,
  position,
  pipeOd = OUTFLOW_PIPE_OD,
}: {
  open: boolean;
  /** Opening 0–100 %; overrides `open` for the stem travel & digital readout. */
  position?: number;
  pipeOd?: number;
}) {
  const pos01 =
    position !== undefined
      ? Math.min(1, Math.max(0, position / 100))
      : open
        ? 1
        : 0;
  const isOpen = pos01 > 0;
  const pct = Math.round(pos01 * 100);
  const shuttleShift = 7 - 14 * pos01;
  const barWidth = isOpen ? Math.max(3.5, 34 * pos01) : 2.5;
  const statusColor = isOpen ? "#3dd68c" : C.off;

  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      {/* Left & right line stubs from ±120 in to the body flanges */}
      <CoaxialStubH x={-EQUIPMENT_HALF} y={0} w={62} od={pipeOd} />
      <CoaxialStubH x={58} y={0} w={62} od={pipeOd} />

      {/* Sealed stainless neck + optical stem-travel slot */}
      <rect x={-14} y={-62} width={28} height={30} fill={C.metal} />
      <rect
        x={-11.5}
        y={-60}
        width={6}
        height={26}
        fill={C.core}
        opacity={0.48}
        stroke="none"
      />
      <rect x={-21} y={-33} width={42} height={7} rx={1.6} fill={C.dark} />
      <Bolts
        pts={[
          [-15.5, -29.5],
          [15.5, -29.5],
        ]}
        r={1.55}
      />

      {/* Recessed optical stem-position window + moving shuttle */}
      <rect
        x={-4.8}
        y={-59}
        width={9.6}
        height={23}
        rx={3}
        fill="#0f172a"
        strokeWidth={1.4}
      />
      <rect x={-1.7} y={-57.5} width={3.4} height={20} fill={C.steel} stroke="none" />
      <g
        style={{
          transform: `translateY(${shuttleShift}px)`,
          transition: "transform .32s cubic-bezier(0.22, 1, 0.36, 1)",
        }}
      >
        <rect
          x={-3.9}
          y={-49.5}
          width={7.8}
          height={4}
          rx={1.2}
          fill={statusColor}
          stroke="none"
        />
      </g>
      <path
        d="M7.5 -55H11M7.5 -47.5H11M7.5 -40H11"
        stroke={C.deep}
        strokeWidth={1.5}
        strokeLinecap="round"
      />

      {/* Sanitary neck-to-head coupling collar */}
      <rect x={-20} y={-67.5} width={40} height={5.5} rx={1.8} fill={C.dark} />

      {/* Dual M12 IO-Link / fieldbus connectors on side of smart head */}
      <rect x={35} y={-102} width={6} height={8} rx={1.2} fill={C.dark} />
      <rect x={41} y={-100.5} width={4} height={5} rx={1} fill={C.deep} stroke="none" />
      <rect x={35} y={-87} width={6} height={8} rx={1.2} fill={C.dark} />
      <rect x={41} y={-85.5} width={4} height={5} rx={1} fill={C.deep} stroke="none" />

      {/* Integrated brushed-stainless smart digital actuator head */}
      <rect x={-35} y={-111} width={70} height={43.5} rx={7} fill={C.metal} />
      <rect
        x={-31}
        y={-107}
        width={9}
        height={35.5}
        rx={3}
        fill={C.core}
        opacity={0.46}
        stroke="none"
      />

      {/* Top 360° optical LED status beacon cap */}
      <rect x={-26} y={-117.5} width={52} height={6.5} rx={3.2} fill={C.dark} />
      <rect
        x={-18}
        y={-115.8}
        width={36}
        height={3.1}
        rx={1.55}
        fill={statusColor}
        stroke="none"
      />

      {/* Recessed dark digital HMI faceplate + OLED screen */}
      <rect
        x={-26}
        y={-105}
        width={52}
        height={31.5}
        rx={4.2}
        fill="#1e2530"
        strokeWidth={1.6}
      />
      <rect
        x={-22}
        y={-101}
        width={44}
        height={19.5}
        rx={2.2}
        fill="#0b1220"
        stroke="none"
      />

      {/* Live digital percentage readout + status dot + modulating bargraph */}
      <text
        x={-17.5}
        y={-91.5}
        fill={isOpen ? "#e0f2fe" : "#fca5a5"}
        stroke="none"
        fontSize={9.5}
        fontWeight={800}
        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
        dominantBaseline="middle"
      >
        {pct}%
      </text>
      <circle cx={15.5} cy={-92} r={2.2} fill={statusColor} stroke="none" />
      <rect
        x={-17}
        y={-86.2}
        width={34}
        height={3.2}
        rx={1.6}
        fill="#1e293b"
        stroke="none"
      />
      <rect
        x={-17}
        y={-86.2}
        width={barWidth}
        height={3.2}
        rx={1.6}
        fill={isOpen ? "#38bdf8" : C.off}
        stroke="none"
        style={{ transition: "width .32s cubic-bezier(0.22, 1, 0.36, 1)" }}
      />

      {/* Local capacitive interface buttons */}
      <circle cx={-11} cy={-77.2} r={2} fill={C.steel} stroke="none" />
      <circle cx={0} cy={-77.2} r={2} fill={C.steel} stroke="none" />
      <circle cx={11} cy={-77.2} r={2} fill={C.steel} stroke="none" />

      {/* Forged body & end flanges */}
      <ControlValveBodyCover pipeOd={pipeOd} />
    </g>
  );
}

export function ControlValve({
  open,
  pipeOd = OUTFLOW_PIPE_OD,
  scale = 0.6,
  className,
}: {
  open: boolean;
  pipeOd?: number;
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
      <ControlValveGlyph open={open} pipeOd={pipeOd} />
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Horizontal end-suction centrifugal pump skid                        */
/* ------------------------------------------------------------------ */

const COUPLING_STRIPES = Array.from(
  { length: 12 },
  (_, i) => `M-14 ${-26 + i * 6}H10`
).join("");

export function CentrifugalPumpGlyph({
  running,
  discharge = "top",
  pipeOd = OUTFLOW_PIPE_OD,
}: {
  running: boolean;
  discharge?: "top" | "right";
  pipeOd?: number;
}) {
  const clipId = `bv-hub-${useId().replace(/:/g, "")}`;
  const suctionFlangeH = Math.max(46, pipeOd + 20);
  const sfh = suctionFlangeH / 2;
  const disFlangeW = Math.max(44, pipeOd + 18);
  const dfw = disFlangeW / 2;

  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      <style>{SPIN_STYLE}</style>
      <defs>
        <clipPath id={clipId}>
          <rect x={-13} y={-14} width={9.5} height={28} rx={2} />
          <rect x={-1} y={-14} width={9.5} height={28} rx={2} />
        </clipPath>
      </defs>

      {/* Heavy steel skid baseplate + anchor bolts + support feet */}
      <rect x={-106} y={62} width={214} height={11} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [-96, 67.5],
          [-2, 67.5],
          [96, 67.5],
        ]}
        r={2.1}
      />
      <path d="M-54 42L-38 42L-35 62L-57 62Z" fill={C.dark} />
      <path d="M-26 16L-12 16L-9 62L-29 62Z" fill={C.dark} />
      <path d="M24 36L42 36L45 62L21 62Z" fill={C.dark} />
      <path d="M68 36L86 36L89 62L65 62Z" fill={C.dark} />

      {/* Axial end-suction stub on left (-120, 0) + bolted suction flange */}
      <CoaxialStubH x={-EQUIPMENT_HALF} y={0} w={42} od={pipeOd} />
      <rect x={-80} y={-sfh} width={9} height={suctionFlangeH} rx={1.8} fill={C.dark} />
      <Bolts
        pts={[
          [-75.5, -sfh + 5],
          [-75.5, sfh - 5],
        ]}
        r={1.7}
      />

      {/* Top centerline discharge riser at x = PUMP_DISCHARGE_DX (-42) */}
      {discharge === "top" ? (
        <CoaxialStubV x={PUMP_DISCHARGE_DX} y={-EQUIPMENT_HALF} h={42} od={pipeOd} />
      ) : (
        <path
          d={`M${PUMP_DISCHARGE_DX - pipeOd / 2} -78V-90A20 20 0 0 1 ${PUMP_DISCHARGE_DX + 20} -110H${EQUIPMENT_HALF}V${-110 + pipeOd}H${PUMP_DISCHARGE_DX + 20}V-78Z`}
          fill={C.metal}
        />
      )}
      <rect x={PUMP_DISCHARGE_DX - 13} y={-72} width={26} height={30} fill={C.metal} />
      <rect
        x={PUMP_DISCHARGE_DX - dfw}
        y={-80}
        width={disFlangeW}
        height={8}
        rx={1.8}
        fill={C.dark}
      />
      <Bolts
        pts={[
          [PUMP_DISCHARGE_DX - dfw + 5, -76],
          [PUMP_DISCHARGE_DX + dfw - 5, -76],
        ]}
        r={1.7}
      />

      {/* Cast volute casing + specular scroll highlight + rear stuffing box */}
      <path
        d="M-71 -18C-66 -18 -65 -44 -50 -47L-36 -47C-25 -47 -19 -38 -19 -24L-19 28C-19 41 -27 46 -41 46C-58 46 -68 34 -71 18Z"
        fill={C.metal}
      />
      <path
        d="M-58 -12C-54 -28 -44 -34 -34 -34C-29 -34 -28 -26 -28 -8L-28 18C-28 28 -34 33 -43 33C-53 33 -58 22 -58 6Z"
        fill={C.core}
        opacity={0.48}
        stroke="none"
      />
      <circle cx={-45} cy={2} r={8} fill={C.dark} />
      <circle cx={-45} cy={2} r={3.2} fill={C.steel} stroke="none" />
      <rect x={-23} y={-36} width={7} height={72} rx={1.5} fill={C.dark} />

      {/* Bearing frame / lantern */}
      <path d="M-16 -22L-2 -15L14 -15L14 15L-2 15L-16 22Z" fill={C.metal} />

      {/* Exposed drive shaft + split flexible coupling (animates while running) */}
      <rect x={-18} y={-4.2} width={36} height={8.4} fill={C.steel} />
      <g transform="translate(4 0)">
        <rect x={-13} y={-14} width={9.5} height={28} rx={2} fill={C.dark} />
        <rect x={-1} y={-14} width={9.5} height={28} rx={2} fill={C.dark} />
        <g clipPath={`url(#${clipId})`}>
          <g className={running ? "bv-spin" : undefined}>
            <path
              d={COUPLING_STRIPES}
              stroke={C.deep}
              strokeOpacity={0.65}
              strokeWidth={1.8}
            />
          </g>
        </g>
      </g>

      {/* Finned TEFC electric motor + top terminal box + fan cowl */}
      <rect x={14} y={-30} width={8} height={60} rx={2.5} fill={C.dark} />
      <rect x={21} y={-36} width={74} height={72} rx={5} fill={C.metal} />
      <rect
        x={23}
        y={-32}
        width={70}
        height={10}
        rx={2}
        fill={C.core}
        opacity={0.45}
        stroke="none"
      />
      <path
        d="M29 -25H87M29 -17H87M29 -9H87M29 -1H87M29 7H87M29 15H87M29 23H87"
        stroke={C.deep}
        strokeOpacity={0.55}
        strokeWidth={1.8}
      />
      <rect x={41} y={-51} width={30} height={15} rx={2.5} fill={C.metal} />
      <circle cx={56} cy={-43.5} r={3.5} fill={running ? C.on : C.idle} />
      <path d="M95 -32L104 -29Q112 -26 112 -15L112 15Q112 26 104 29L95 32Z" fill={C.dark} />
      <path
        d="M101 -21V21M106 -18V18"
        stroke={C.deep}
        strokeOpacity={0.65}
        strokeWidth={1.8}
      />
    </g>
  );
}

export function CentrifugalPump({
  running,
  discharge = "top",
  pipeOd = OUTFLOW_PIPE_OD,
  scale = 0.6,
  className,
}: {
  running: boolean;
  discharge?: "top" | "right";
  pipeOd?: number;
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
      <CentrifugalPumpGlyph running={running} discharge={discharge} pipeOd={pipeOd} />
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Simple feed-water supply reservoir & conical air-break drain funnel */
/* ------------------------------------------------------------------ */

/** Periodic wave path (period = 28 px) for smooth horizontal meniscus sliding. */
function meniscusWavePath(x0: number, y: number, repeats: number): string {
  const segs: string[] = [`M${x0} ${y}`];
  for (let i = 0; i < repeats; i++) {
    const sx = x0 + i * 28;
    segs.push(`Q${sx + 7} ${y - 2} ${sx + 14} ${y}T${sx + 28} ${y}`);
  }
  segs.push(`V${y + 4}H${x0}Z`);
  return segs.join("");
}

const SOURCE_WAVE_D = meniscusWavePath(-62, -11.5, 4);

/** Bolted outlet flange of `WaterSourceGlyph` — plant pipe joins directly here. */
export function WaterSourceFlangeCover({
  pipeOd = OUTFLOW_PIPE_OD,
}: {
  pipeOd?: number;
}) {
  const fh = Math.max(24, pipeOd / 2 + 11);
  const fx = WATER_SOURCE_OUTLET_DX - 10;
  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      <rect x={fx} y={-fh} width={10} height={fh * 2} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [fx + 5, -fh + 5.5],
          [fx + 5, 0],
          [fx + 5, fh - 5.5],
        ]}
        r={1.8}
      />
    </g>
  );
}

/**
 * Clean, simple water supply reservoir:
 * rounded stainless feed drum on a flat baseplate with a vertical water sight
 * window, open/closed status LED, and bolted outlet flange at `WATER_SOURCE_OUTLET_DX`.
 */
export function WaterSourceGlyph({
  open = true,
  flowing = false,
  pipeOd = OUTFLOW_PIPE_OD,
}: {
  open?: boolean;
  flowing?: boolean;
  pipeOd?: number;
}) {
  const sightClipId = `bv-ws-sight-${useId().replace(/:/g, "")}`;

  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      <style>{SPIN_STYLE}</style>
      <defs>
        <clipPath id={sightClipId}>
          <rect x={-26} y={-25} width={32} height={54} rx={4} />
        </clipPath>
      </defs>

      {/* Simple flat floor baseplate */}
      <rect x={-56} y={56} width={92} height={9} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [-44, 60.5],
          [24, 60.5],
        ]}
        r={1.9}
      />

      {/* Short coaxial discharge throat behind tank wall & outlet flange */}
      <CoaxialStubH
        x={WATER_SOURCE_STUB_X}
        y={0}
        w={WATER_SOURCE_OUTLET_DX - WATER_SOURCE_STUB_X - 4}
        od={pipeOd}
      />

      {/* Rounded cylindrical stainless water reservoir + simple top cap */}
      <rect x={-48} y={-56} width={76} height={112} rx={20} fill={C.metal} />
      <rect
        x={-41}
        y={-48}
        width={13}
        height={96}
        rx={6}
        fill={C.core}
        opacity={0.48}
        stroke="none"
      />
      <rect x={-22} y={-62} width={24} height={6} rx={2.5} fill={C.dark} />

      {/* Vertical water sight window */}
      <rect x={-29.5} y={-28.5} width={39} height={61} rx={6} fill={C.dark} />
      <rect x={-26} y={-25} width={32} height={54} rx={4} fill="#0f172a" />
      <g
        clipPath={`url(#${sightClipId})`}
        stroke="none"
        style={{ opacity: open ? 1 : 0.42, transition: "opacity .25s ease" }}
      >
        <rect x={-28} y={-11} width={36} height={42} fill={C.water} />
        <rect
          x={-28}
          y={13}
          width={36}
          height={18}
          fill={C.waterDeep}
          opacity={0.5}
        />
        {flowing && open ? (
          <path
            className="bv-meniscus-wave"
            d={SOURCE_WAVE_D}
            fill={C.waterCrest}
            opacity={0.94}
          />
        ) : (
          <rect
            x={-28}
            y={-12}
            width={36}
            height={2.4}
            fill={C.waterCrest}
            opacity={0.92}
          />
        )}
        <rect
          x={-23}
          y={-22}
          width={5}
          height={48}
          rx={2.5}
          fill="#ffffff"
          opacity={0.2}
        />
      </g>

      {/* Open / closed status LED */}
      <circle
        cx={-10}
        cy={-41}
        r={3.8}
        fill={open ? "#3dd68c" : C.off}
        strokeWidth={1.5}
      />

      {/* Bolted outlet flange — plant pipe joins flush here */}
      <WaterSourceFlangeCover pipeOd={pipeOd} />
    </g>
  );
}

/**
 * Foremost elements of `WaterSinkGlyph` repainted over the live water path in
 * `PipeFittingNode`: bolted inlet flange, 90° downturned spout, subtle ripple,
 * and the front conical shell of the drain funnel.
 */
export function WaterSinkForegroundCover({
  pipeOd = OUTFLOW_PIPE_OD,
  flowing = false,
  rippleColor,
}: {
  pipeOd?: number;
  flowing?: boolean;
  rippleColor?: string;
}) {
  const fh = Math.max(24, pipeOd / 2 + 11);
  const nw = pipeOd + 6;
  const elbowD = `M${WATER_SINK_FLANGE_X + 10} 0H${WATER_SINK_BEND_START_X}A${WATER_SINK_BEND_R} ${WATER_SINK_BEND_R} 0 0 1 ${WATER_SINK_SPOUT_X} ${WATER_SINK_BEND_R}`;
  const funnelRx = 36;

  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      {/* 90° downturned drain spout */}
      <CoaxialCurve d={elbowD} od={pipeOd} />

      {/* Bolted inlet flange — incoming plant pipe bolts directly here */}
      <rect
        x={WATER_SINK_FLANGE_X}
        y={-fh}
        width={10}
        height={fh * 2}
        rx={2}
        fill={C.dark}
      />
      <Bolts
        pts={[
          [WATER_SINK_FLANGE_X + 5, -fh + 5.5],
          [WATER_SINK_FLANGE_X + 5, 0],
          [WATER_SINK_FLANGE_X + 5, fh - 5.5],
        ]}
        r={1.8}
      />

      {/* Simple clean spout tip cuff */}
      <rect
        x={WATER_SINK_SPOUT_X - nw / 2}
        y={WATER_SINK_SPOUT_TIP_Y - 4.5}
        width={nw}
        height={4.8}
        rx={1.5}
        fill={C.dark}
      />

      {/* Subtle ripple inside the funnel mouth when water is falling */}
      {flowing ? (
        <g
          transform={`translate(${WATER_SINK_SPOUT_X} ${WATER_SINK_FUNNEL_Y + 0.8})`}
          stroke="none"
        >
          <ellipse
            className="bv-sump-ripple"
            cx={0}
            cy={0}
            rx={11}
            ry={2}
            fill={rippleColor ?? C.waterCrest}
          />
        </g>
      ) : null}

      {/* Front conical stainless shell of the drain funnel */}
      <path
        d={`M${WATER_SINK_SPOUT_X - funnelRx} ${WATER_SINK_FUNNEL_Y}A${funnelRx} 5.8 0 0 0 ${WATER_SINK_SPOUT_X + funnelRx} ${WATER_SINK_FUNNEL_Y}L${WATER_SINK_SPOUT_X + 11} 53.5H${WATER_SINK_SPOUT_X - 11}Z`}
        fill={C.metal}
      />
      <path
        d={`M${WATER_SINK_SPOUT_X - 26} ${WATER_SINK_FUNNEL_Y + 3.2}Q${WATER_SINK_SPOUT_X - 16} ${WATER_SINK_FUNNEL_Y + 4.8} ${WATER_SINK_SPOUT_X - 6} ${WATER_SINK_FUNNEL_Y + 5.2}L${WATER_SINK_SPOUT_X - 2} 52.5H${WATER_SINK_SPOUT_X - 9}Z`}
        fill={C.core}
        opacity={0.52}
        stroke="none"
      />
      <path
        d={`M${WATER_SINK_SPOUT_X - funnelRx} ${WATER_SINK_FUNNEL_Y}A${funnelRx} 5.8 0 0 0 ${WATER_SINK_SPOUT_X + funnelRx} ${WATER_SINK_FUNNEL_Y}`}
        fill="none"
        stroke={C.dark}
        strokeWidth={2.8}
      />
      <path
        d={`M${WATER_SINK_SPOUT_X - funnelRx} ${WATER_SINK_FUNNEL_Y}A${funnelRx} 5.8 0 0 0 ${WATER_SINK_SPOUT_X + funnelRx} ${WATER_SINK_FUNNEL_Y}`}
        fill="none"
        stroke={C.line}
        strokeWidth={1.4}
      />
      <rect
        x={WATER_SINK_SPOUT_X - 13}
        y={52}
        width={26}
        height={4.5}
        rx={1.4}
        fill={C.dark}
      />
    </g>
  );
}

/**
 * Simple air-break conical drain sink:
 * bolted inlet flange at `WATER_SINK_INLET_DX` → 90° downturned spout → open
 * air-break drop → conical stainless drain funnel on a flat floor flange.
 */
export function WaterSinkGlyph({
  pipeOd = OUTFLOW_PIPE_OD,
  flowing = false,
  previewFlow = false,
  rippleColor,
}: {
  pipeOd?: number;
  flowing?: boolean;
  /** Static jet shown in compact Device Library preview tiles. */
  previewFlow?: boolean;
  rippleColor?: string;
}) {
  const active = flowing || previewFlow;
  const previewJetW = Math.max(8, pipeOd * 0.44);

  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      <style>{SPIN_STYLE}</style>

      {/* Short vertical drain stem + simple flat floor flange */}
      <CoaxialStubV x={WATER_SINK_SPOUT_X} y={53} h={13} od={20} />
      <rect x={-26} y={65} width={60} height={9} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [-16, 69.5],
          [24, 69.5],
        ]}
        r={1.8}
      />

      {/* Rear rim & dark open mouth of the conical drain funnel */}
      <ellipse
        cx={WATER_SINK_SPOUT_X}
        cy={WATER_SINK_FUNNEL_Y}
        rx={36}
        ry={5.8}
        fill={C.dark}
      />
      <ellipse
        cx={WATER_SINK_SPOUT_X}
        cy={WATER_SINK_FUNNEL_Y + 0.4}
        rx={32}
        ry={4}
        fill="#0f172a"
        stroke="none"
      />

      {/* Library-tile preview jet plunging into the open funnel mouth */}
      {previewFlow ? (
        <rect
          x={WATER_SINK_SPOUT_X - previewJetW / 2}
          y={WATER_SINK_SPOUT_TIP_Y - 1}
          width={previewJetW}
          height={WATER_SINK_FUNNEL_Y - WATER_SINK_SPOUT_TIP_Y + 7}
          fill={C.water}
          stroke="none"
        />
      ) : null}

      {/* Foremost elbow, inlet flange, spout cuff, ripple & front funnel cone */}
      <WaterSinkForegroundCover
        pipeOd={pipeOd}
        flowing={active}
        rippleColor={rippleColor}
      />
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* Skid-mounted twin-cylinder reciprocating air compressor             */
/* ------------------------------------------------------------------ */

/**
 * Air compressor. The plant air pipe joins the discharge collar face at
 * (AIR_COMPRESSOR_OUTLET_DX, 0); there is no pipe stub.
 */
export function AirCompressorGlyph({ running = false }: { running?: boolean }) {
  const collarX = AIR_COMPRESSOR_OUTLET_DX - 8;
  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      <style>{SPIN_STYLE}</style>

      {/* Heavy steel skid baseplate + anchor bolts */}
      <rect x={-102} y={58} width={160} height={10} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [-90, 63],
          [-22, 63],
          [46, 63],
        ]}
        r={2}
      />

      {/* Welded saddle supports joining receiver tank to skid (no floating gap) */}
      <path d="M-76 42H-56L-52 58H-80Z" fill={C.dark} />
      <path d="M2 42H22L26 58H-2Z" fill={C.dark} />

      {/* Discharge regulator manifold block connecting receiver up to y = 0 */}
      <rect x={34} y={-12} width={18} height={28} rx={3} fill={C.metal} />

      {/* Horizontal pressurized air receiver tank */}
      <rect x={-96} y={6} width={136} height={40} rx={20} fill={C.metal} />
      <rect
        x={-76}
        y={13}
        width={96}
        height={10}
        rx={5}
        fill={C.core}
        opacity={0.5}
        stroke="none"
      />
      {/* Dished-head weld seams + condensate drain boss + nameplate */}
      <path
        d="M-76 7V45M20 7V45"
        stroke={C.deep}
        strokeOpacity={0.42}
        strokeWidth={1.6}
      />
      <rect x={-31} y={46} width={6} height={5} rx={1} fill={C.dark} />
      <rect x={-40} y={22} width={24} height={10} rx={1.5} fill={C.dark} />

      {/* Welded top mounting deck plate */}
      <rect x={-84} y={1} width={104} height={6} rx={1.5} fill={C.dark} />

      {/* Left on deck: finned TEFC electric drive motor + fan cowl + LED */}
      <path
        d="M-82 -31L-90 -28Q-95 -25 -95 -17Q-95 -9 -90 -6L-82 -3Z"
        fill={C.dark}
      />
      <rect x={-82} y={-35} width={46} height={36} rx={4} fill={C.metal} />
      <rect
        x={-79}
        y={-32}
        width={40}
        height={7}
        rx={2}
        fill={C.core}
        opacity={0.45}
        stroke="none"
      />
      <path
        d="M-76 -24H-42M-76 -17H-42M-76 -10H-42M-76 -3H-42"
        stroke={C.deep}
        strokeOpacity={0.55}
        strokeWidth={1.7}
      />
      <rect x={-69} y={-47} width={20} height={12} rx={2} fill={C.metal} />
      <circle cx={-59} cy={-41} r={3.2} fill={running ? C.on : C.idle} />

      {/* Belt guard coupling motor to compressor crankcase */}
      <path
        d="M-38 -23H-16A7 7 0 0 1 -16 -9H-38A7 7 0 0 1 -38 -23Z"
        fill={C.dark}
      />
      {/* Hub at origin so CSS rotate spins in place (not around skid center). */}
      <g transform="translate(-20 -16)">
        <g className={running ? "bv-rotor-spin" : undefined}>
          <circle cx={0} cy={0} r={4} fill={C.steel} />
          <path d="M-3 0H3M0 -3V3" stroke={C.deep} strokeWidth={1.4} />
        </g>
      </g>

      {/* Right on deck: twin-cylinder finned reciprocating compressor block */}
      <rect x={-18} y={-27} width={38} height={28} rx={3} fill={C.metal} />
      <circle cx={1} cy={-13} r={5.5} fill={C.dark} />
      <circle cx={1} cy={-13} r={2.6} fill="#d97706" stroke="none" />

      {/* Left & right finned cylinder barrels + cast heads */}
      <rect x={-17} y={-51} width={16} height={24} fill={C.metal} />
      <rect x={3} y={-51} width={16} height={24} fill={C.metal} />
      {/* Reciprocating pistons — phase-offset while the machine is on. */}
      <g transform="translate(-9 -48)">
        <g className={running ? "bv-piston" : undefined}>
          <rect
            x={-5}
            y={0}
            width={10}
            height={7}
            rx={1}
            fill={C.steel}
            stroke="none"
          />
          <rect
            x={-3.5}
            y={7}
            width={7}
            height={8}
            rx={0.5}
            fill={C.core}
            stroke="none"
            opacity={0.85}
          />
        </g>
      </g>
      <g transform="translate(11 -48)">
        <g className={running ? "bv-piston bv-piston-delay" : undefined}>
          <rect
            x={-5}
            y={0}
            width={10}
            height={7}
            rx={1}
            fill={C.steel}
            stroke="none"
          />
          <rect
            x={-3.5}
            y={7}
            width={7}
            height={8}
            rx={0.5}
            fill={C.core}
            stroke="none"
            opacity={0.85}
          />
        </g>
      </g>
      <path
        d="M-19 -46H1M-19 -40H1M-19 -34H1M1 -46H21M1 -40H21M1 -34H21"
        stroke={C.deep}
        strokeWidth={1.7}
      />
      <rect x={-19} y={-60} width={19} height={9} rx={2} fill={C.dark} />
      <rect x={2} y={-60} width={19} height={9} rx={2} fill={C.dark} />

      {/* Intake air filter canister on left cylinder head */}
      <rect x={-15} y={-70} width={11} height={10} rx={2.5} fill={C.steel} />
      <rect x={-17} y={-74} width={15} height={4.5} rx={1.5} fill={C.dark} />

      {/* Interstage discharge tube from right head down into receiver */}
      <path
        d="M21 -55H27Q33 -55 33 -47V9"
        fill="none"
        stroke={C.line}
        strokeWidth={5.5}
        strokeLinecap="round"
      />
      <path
        d="M21 -55H27Q33 -55 33 -47V9"
        fill="none"
        stroke={C.steel}
        strokeWidth={2.4}
        strokeLinecap="round"
      />

      {/* Bourdon pressure gauge on discharge manifold */}
      <rect x={40} y={-22} width={6} height={10} fill={C.dark} />
      <circle cx={43} cy={-34} r={12.5} fill={C.steel} />
      <circle cx={43} cy={-34} r={9.2} fill="#f8fafc" strokeWidth={1.3} />
      <path
        d={running ? "M43 -34L48.5 -39.5" : "M43 -34L38 -29.5"}
        stroke={running ? C.on : C.idle}
        strokeWidth={2}
        strokeLinecap="round"
      />
      <circle cx={43} cy={-34} r={1.8} fill={C.deep} stroke="none" />

      {/* Machined discharge collar; the plant air pipe joins its outer face */}
      <rect x={collarX} y={-14} width={8} height={28} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [collarX + 4, -9],
          [collarX + 4, 9],
        ]}
        r={1.5}
      />
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* Heat exchanger: plate HX + jacket circulation pump on one skid       */
/* ------------------------------------------------------------------ */

export type JacketUtilityMode = "idle" | "warm" | "cold";

/**
 * Heat exchanger skid: plate HX with a jacket circulation pump. Plant jacket
 * pipes join straight onto its flanges — supply outlet on the left flange face
 * (HEAT_EXCHANGER_OUTLET_DX = -62), return inlet on the right flange face
 * (HEAT_EXCHANGER_INLET_DX = +68).
 */
export function JacketUtilityGlyph({
  mode = "idle",
  pipeOd = THERMAL_PIPE_OD,
  fluidColor,
}: {
  mode?: JacketUtilityMode;
  pipeOd?: number;
  /** Live temperature color from the circulating jacket loop wave. */
  fluidColor?: string;
}) {
  const fluid =
    fluidColor ??
    (mode === "warm" ? C.hot : mode === "cold" ? C.cold : C.idle);
  const active = mode !== "idle" || Boolean(fluidColor);
  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      <style>{SPIN_STYLE}</style>

      {/* Heavy steel skid baseplate + anchor bolts */}
      <rect x={-64} y={56} width={128} height={10} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [-52, 61],
          [0, 61],
          [52, 61],
        ]}
        r={2}
      />

      {/* Welded support feet for circulation pump (left) and HX frame (right) */}
      <path d="M-40 20H-20L-16 56H-44Z" fill={C.dark} />
      <rect x={0} y={42} width={9} height={14} fill={C.dark} />
      <rect x={49} y={42} width={9} height={14} fill={C.dark} />

      {/* Internal suction bridge HX → pump volute */}
      <VesselPipeStubH x={-10} y={0} w={10} od={pipeOd} wallPad={3} />

      {/* Right-center: Plate-and-frame heat exchanger */}
      <rect x={8} y={-38} width={43} height={76} fill={C.metal} />
      <rect
        x={10}
        y={-34}
        width={39}
        height={9}
        fill={C.core}
        opacity={0.44}
        stroke="none"
      />
      <path
        d="M15 -37V37M22 -37V37M36 -37V37M43 -37V37"
        stroke={C.deep}
        strokeOpacity={0.45}
        strokeWidth={1.6}
      />
      {/* Thermal fluid sight channel glowing warm crimson / cold cyan */}
      <rect
        x={25.5}
        y={-25}
        width={7}
        height={50}
        rx={3.5}
        fill={fluid}
        opacity={active ? 0.95 : 0.42}
        stroke="none"
      />
      {/* Inner & outer HX compression plates */}
      <rect x={0} y={-42} width={8} height={86} rx={2} fill={C.dark} />
      <rect x={51} y={-42} width={8} height={86} rx={2} fill={C.dark} />

      {/* Top TCU digital temperature controller head */}
      <rect x={12} y={-58} width={34} height={16} rx={3} fill={C.metal} />
      <rect
        x={16}
        y={-54}
        width={17}
        height={8}
        rx={1.5}
        fill="#0f172a"
        stroke="none"
      />
      <circle cx={40} cy={-50} r={3.2} fill={active ? fluid : C.idle} stroke="none" />

      {/* Left-center: Finned vertical motor + centrifugal jacket circulation pump */}
      <rect x={-43} y={-60} width={26} height={6} rx={2} fill={C.dark} />
      <rect x={-46} y={-54} width={32} height={30} rx={4} fill={C.metal} />
      <path
        d="M-41 -47H-19M-41 -40H-19M-41 -33H-19"
        stroke={C.deep}
        strokeOpacity={0.55}
        strokeWidth={1.7}
      />
      <rect x={-37} y={-24} width={14} height={8} fill={C.dark} />

      {/* Cast centrifugal volute casing discharging left on y = 0 centerline */}
      <path
        d="M-30 -23C-43 -23 -52 -14 -53 -9H-54V9H-53C-52 14 -43 23 -30 23C-17 23 -7 13 -7 0C-7 -13 -17 -23 -30 -23Z"
        fill={C.metal}
      />
      <circle
        cx={-30}
        cy={0}
        r={15.5}
        fill="none"
        stroke={C.core}
        strokeWidth={3}
        opacity={0.48}
      />
      <circle cx={-30} cy={0} r={9.5} fill={C.dark} />
      <g transform="translate(-30 0)">
        <g className={active ? "bv-rotor-spin" : undefined}>
          <path
            d="M-6.5 0H6.5M0 -6.5V6.5"
            stroke={C.steel}
            strokeWidth={1.8}
            strokeLinecap="round"
          />
          <circle cx={0} cy={0} r={3.8} fill={active ? fluid : C.steel} stroke="none" />
        </g>
      </g>

      {/* Bolted left supply (OUT) & right return (IN) flanges */}
      <rect x={-62} y={-19} width={9} height={38} rx={2} fill={C.dark} />
      <rect x={59} y={-19} width={9} height={38} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [-57.5, -13],
          [-57.5, 13],
          [63.5, -13],
          [63.5, 13],
        ]}
        r={1.6}
      />
    </g>
  );
}

/** @deprecated Use JacketUtilityGlyph — kept for any leftover hot/cold previews. */
export function ThermalUtilityGlyph({
  mode,
  pipeOd = THERMAL_PIPE_OD,
}: {
  mode: "hot" | "cold";
  pipeOd?: number;
}) {
  return (
    <JacketUtilityGlyph
      mode={mode === "hot" ? "warm" : "cold"}
      pipeOd={pipeOd}
    />
  );
}

/* ------------------------------------------------------------------ */
/* Dual-reagent acid/base peristaltic metering dosing pump skid        */
/* ------------------------------------------------------------------ */

export type DoseUtilityMode =
  | "idle"
  | "acid"
  | "base"
  | "coagulant"
  | "polymer";

function DoseReagentBottle({
  cx,
  label,
  fluid,
}: {
  cx: number;
  label: string;
  fluid: string;
}) {
  return (
    <g stroke={C.line} strokeWidth={1.8} strokeLinejoin="round">
      {/* Molded translucent reagent bottle */}
      <rect
        x={cx - 17}
        y={-54}
        width={34}
        height={64}
        rx={5}
        fill="#eef2f7"
      />
      <rect
        x={cx - 13.5}
        y={-28}
        width={27}
        height={34}
        rx={3}
        fill={fluid}
        opacity={0.85}
        stroke="none"
      />
      {/* Bottle vertical sheen + volume graduation ticks */}
      <rect
        x={cx - 13}
        y={-48}
        width={5}
        height={50}
        rx={2.5}
        fill="#ffffff"
        opacity={0.65}
        stroke="none"
      />
      <path
        d={`M${cx + 8} -38H${cx + 13}M${cx + 8} -26H${cx + 13}M${cx + 8} -14H${cx + 13}M${cx + 8} -2H${cx + 13}`}
        stroke={C.deep}
        strokeOpacity={0.45}
        strokeWidth={1.3}
      />
      {/* Neck + color-coded reagent screw cap */}
      <rect x={cx - 6} y={-62} width={12} height={8} fill={C.metal} />
      <rect x={cx - 9} y={-68} width={18} height={6} rx={1.8} fill={fluid} />
      <text
        x={cx}
        y={-40}
        fill={fluid}
        stroke="none"
        fontSize={12}
        fontWeight={800}
        fontFamily="ui-sans-serif, system-ui, sans-serif"
        textAnchor="middle"
        dominantBaseline="middle"
      >
        {label}
      </text>
    </g>
  );
}

/** Optional staged liquid slugs for bottle tubes / rotor track (0→1). */
export type DoseUtilityFlow = {
  paint: "acid" | "base" | "coagulant" | "polymer" | null;
  tubeHead: number;
  tubeTail: number;
  rotorHead: number;
  rotorTail: number;
  spinning: boolean;
};

function doseSlugDash(head: number, tail: number): {
  dasharray: string;
  dashoffset: number;
} | null {
  const span = Math.max(0, head - tail);
  if (span < 0.01) return null;
  return {
    dasharray: `${span} ${1}`,
    dashoffset: -tail,
  };
}

/**
 * Dual-reagent (A/B) peristaltic dosing pump skid; compression ferrule on the
 * cabinet face — plant pipe joins at the ferrule (handle seat at DOSE_OUTLET_DX).
 *
 * Pass `flow` from `useDoseSkidSequence` for staged bottles→tubes→rotor fill/drain.
 * Without `flow`, library tiles show a static full slug when mode is on.
 */
export function DoseUtilityGlyph({
  mode = "idle",
  flow,
}: {
  mode?: DoseUtilityMode;
  pipeOd?: number;
  flow?: DoseUtilityFlow;
}) {
  const active = mode !== "idle";
  const paint =
    flow?.paint ??
    (mode === "acid" ||
    mode === "base" ||
    mode === "coagulant" ||
    mode === "polymer"
      ? mode
      : null);
  const discharge =
    paint === "acid"
      ? C.acid
      : paint === "base"
        ? C.base
        : paint === "coagulant"
          ? "#d97706"
          : paint === "polymer"
            ? "#0ea5e9"
            : C.idle;
  const spinning = flow?.spinning ?? active;
  const tubeHead = flow ? flow.tubeHead : paint ? 1 : 0;
  const tubeTail = flow ? flow.tubeTail : 0;
  const rotorHead = flow ? flow.rotorHead : paint ? 1 : 0;
  const rotorTail = flow ? flow.rotorTail : 0;
  const tubeDash = doseSlugDash(tubeHead, tubeTail);
  /** 0→1 liquid level on the white rotor track (rises from the bottom). */
  const rotorLevel = Math.max(0, Math.min(1, rotorHead - rotorTail));
  const rotorClipId = `bv-dose-rotor-${useId().replace(/:/g, "")}`;
  const rotorCx = 27;
  const rotorCy = -4;
  const rotorDiskR = 14;
  const rotorTrackR = 11;
  const rotorTrackW = 3.6;
  const rotorClipPad = rotorTrackR + rotorTrackW;
  const rotorFillH = rotorClipPad * 2 * rotorLevel;
  const rotorFillY = rotorCy + rotorClipPad - rotorFillH;
  const acidCx = -66;
  const baseCx = -24;
  // Inlet stubs on the cabinet roof sit at (18, -40) and (28, -40).
  const acidPortX = 18;
  const basePortX = 28;
  const portTopY = -40;
  const acidTube = `M${acidCx} -68V-76Q${acidCx} -80 ${acidCx + 6} -80H${acidPortX - 6}Q${acidPortX} -80 ${acidPortX} -74V${portTopY}`;
  const baseTube = `M${baseCx} -68V-72Q${baseCx} -75 ${baseCx + 6} -75H${basePortX - 6}Q${basePortX} -75 ${basePortX} -69V${portTopY}`;
  const activeTube =
    paint === "acid" || paint === "coagulant"
      ? acidTube
      : paint === "base" || paint === "polymer"
        ? baseTube
        : null;

  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      <style>{SPIN_STYLE}</style>
      <defs>
        <clipPath id={rotorClipId}>
          <rect
            x={rotorCx - rotorClipPad}
            y={rotorFillY}
            width={rotorClipPad * 2}
            height={Math.max(0, rotorFillH)}
          />
        </clipPath>
      </defs>

      {/* Containment skid baseplate + anchor bolts */}
      <rect x={-92} y={56} width={152} height={10} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [-78, 61],
          [-18, 61],
          [44, 61],
        ]}
        r={2}
      />

      {/* Raised reagent bottle shelf + welded legs */}
      <rect x={-82} y={16} width={8} height={40} fill={C.dark} />
      <rect x={-14} y={16} width={8} height={40} fill={C.dark} />
      <rect x={-88} y={10} width={86} height={6} rx={1.5} fill={C.dark} />

      {/* Acid (A) and Base (B) graduated reagent carboys */}
      <DoseReagentBottle cx={acidCx} label="A" fluid={C.acid} />
      <DoseReagentBottle cx={baseCx} label="B" fluid={C.base} />

      {/* Peristaltic metering dosing pump cabinet + roof inlet stubs */}
      <rect x={0} y={-36} width={54} height={92} rx={6} fill={C.metal} />
      <rect
        x={acidPortX - 4}
        y={portTopY}
        width={8}
        height={4}
        rx={1}
        fill={C.dark}
      />
      <rect
        x={basePortX - 4}
        y={portTopY}
        width={8}
        height={4}
        rx={1}
        fill={C.dark}
      />

      {/* Capillary tubes seat into the roof stubs (drawn after so ends meet ports). */}
      <g fill="none" strokeLinecap="butt">
        <path d={acidTube} stroke="#94a3b8" strokeWidth={4.6} opacity={0.6} />
        <path d={acidTube} stroke="#e2e8f0" strokeWidth={3} />
        <path d={baseTube} stroke="#94a3b8" strokeWidth={4.6} opacity={0.6} />
        <path d={baseTube} stroke="#e2e8f0" strokeWidth={3} />
        {activeTube && tubeDash ? (
          <path
            d={activeTube}
            stroke={discharge}
            strokeWidth={DOSE_FLOW_WIDTH}
            pathLength={1}
            strokeDasharray={tubeDash.dasharray}
            strokeDashoffset={tubeDash.dashoffset}
          />
        ) : null}
      </g>
      <rect
        x={4}
        y={-32}
        width={46}
        height={7}
        rx={2}
        fill={C.core}
        opacity={0.45}
        stroke="none"
      />

      {/* Circular peristaltic roller pump head — white track fills bottom→top */}
      <circle cx={rotorCx} cy={rotorCy} r={19} fill={C.dark} />
      <circle cx={rotorCx} cy={rotorCy} r={rotorDiskR} fill="#dde3ec" strokeWidth={1.4} />
      <circle
        cx={rotorCx}
        cy={rotorCy}
        r={rotorTrackR}
        fill="none"
        stroke="#f8fafc"
        strokeWidth={rotorTrackW}
      />
      {rotorLevel > 0.01 ? (
        <circle
          cx={rotorCx}
          cy={rotorCy}
          r={rotorTrackR}
          fill="none"
          stroke={discharge}
          strokeWidth={rotorTrackW}
          clipPath={`url(#${rotorClipId})`}
        />
      ) : null}
      {/* Hub at origin so CSS rotate spins in place (no fill-box wobble). */}
      <g transform={`translate(${rotorCx} ${rotorCy})`}>
        <g className={spinning ? "bv-rotor-spin" : undefined}>
          <circle cx={0} cy={0} r={7.5} fill={C.metal} strokeWidth={1.5} />
          <circle cx={0} cy={-8.5} r={2.6} fill={C.dark} stroke="none" />
          <circle cx={-7.4} cy={4.3} r={2.6} fill={C.dark} stroke="none" />
          <circle cx={7.4} cy={4.3} r={2.6} fill={C.dark} stroke="none" />
          <circle
            cx={0}
            cy={0}
            r={2.8}
            fill={paint ? discharge : C.deep}
            stroke="none"
          />
        </g>
      </g>

      {/* Lower digital stroke controller faceplate */}
      <rect x={8} y={22} width={38} height={24} rx={3} fill={C.dark} />
      <rect
        x={12}
        y={26}
        width={20}
        height={9}
        rx={1.5}
        fill="#0f172a"
        stroke="none"
      />
      <circle
        cx={39}
        cy={30.5}
        r={3.2}
        fill={spinning ? discharge : C.idle}
        stroke="none"
      />
      <circle cx={18} cy={40} r={2.8} fill={C.steel} strokeWidth={1.2} />
      <circle cx={28} cy={40} r={2.8} fill={C.steel} strokeWidth={1.2} />

      {/* Stainless bulkhead union + compression ferrule fitting at y = 0 */}
      <rect x={54} y={-6.5} width={5.5} height={13} rx={1.5} fill={C.dark} />
      <rect x={59.5} y={-4.5} width={5.5} height={9} rx={1.2} fill={C.steel} />
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* Coagulant & Polymer Make-Down Tank + Diaphragm Metering Skid        */
/* ------------------------------------------------------------------ */

/**
 * Industrial coagulant / flocculant make-down & positive-displacement diaphragm
 * metering skid for clarifiers. Features an agitated chemical day-tank with
 * reagent sight glass, bottom suction manifold, vertical ball-check diaphragm
 * pump head, pulsation dampener with pressure gauge, stroke controller, and
 * compression ferrule outlet at `(DOSE_OUTLET_DX, 0)`.
 */
export function CoagulantDosingGlyph({
  mode = "idle",
  pipeOd: _pipeOd = DOSE_PIPE_OD,
  flow,
}: {
  mode?: DoseUtilityMode;
  pipeOd?: number;
  flow?: DoseUtilityFlow;
}) {
  void _pipeOd;
  const active = mode !== "idle";
  const paint =
    flow?.paint ??
    (mode === "coagulant" ||
    mode === "polymer" ||
    mode === "acid" ||
    mode === "base"
      ? mode
      : null);
  const reagentColor =
    paint === "polymer" || paint === "base" ? "#0ea5e9" : "#d97706";
  const spinning = flow?.spinning ?? active;
  const tubeHead = flow ? flow.tubeHead : paint ? 1 : 0;
  const tubeTail = flow ? flow.tubeTail : 0;
  const rotorHead = flow ? flow.rotorHead : paint ? 1 : 0;
  const rotorTail = flow ? flow.rotorTail : 0;
  const suctionDash = doseSlugDash(tubeHead, tubeTail);
  /** 0→1 liquid level on the peristaltic hose track (fills bottom→top). */
  const rotorLevel = Math.max(0, Math.min(1, rotorHead - rotorTail));
  const uid = useId().replace(/:/g, "");
  const sightClipId = `bv-coag-sight-${uid}`;
  const rotorClipId = `bv-coag-rotor-${uid}`;
  const rotorCx = 30;
  const rotorCy = -5;
  const rotorDiskR = 13.5;
  const rotorTrackR = 10.6;
  const rotorTrackW = 3.6;
  const rotorClipPad = rotorTrackR + rotorTrackW;
  const rotorFillH = rotorClipPad * 2 * rotorLevel;
  const rotorFillY = rotorCy + rotorClipPad - rotorFillH;
  const suctionTube =
    "M -17.5 36 H -14 A 6 6 0 0 0 -8 30 V 1 A 6 6 0 0 1 -2 -5 H 1.5";

  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      <style>{SPIN_STYLE}</style>
      <defs>
        <clipPath id={sightClipId}>
          <rect x={-75} y={-24} width={40} height={64} rx={5} />
        </clipPath>
        <clipPath id={rotorClipId}>
          <rect
            x={rotorCx - rotorClipPad}
            y={rotorFillY}
            width={rotorClipPad * 2}
            height={Math.max(0, rotorFillH)}
          />
        </clipPath>
      </defs>

      {/* Heavy spill-containment steel skid baseplate + anchor bolts */}
      <rect x={-92} y={56} width={152} height={10} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [-78, 61],
          [-18, 61],
          [44, 61],
        ]}
        r={2}
      />

      {/* Left: Cylindrical Coagulant / Polymer Make-Down Day-Tank */}
      <rect x={-88} y={-40} width={66} height={96} rx={9} fill={C.metal} />
      <rect
        x={-83}
        y={-34}
        width={11}
        height={84}
        rx={5}
        fill={C.core}
        opacity={0.48}
        stroke="none"
      />
      {/* Top tank flange + slanted dry-polymer / chemical charging hopper */}
      <rect x={-91} y={-45} width={72} height={6} rx={2} fill={C.dark} />
      <polygon
        points="-84,-45 -71,-45 -74,-57 -87,-57"
        fill={C.steel}
        strokeWidth={1.6}
      />
      <rect x={-89} y={-60} width={17} height={3.5} rx={1.2} fill={reagentColor} />

      {/* Top-mounted vertical chemical make-down mixer motor */}
      <rect x={-64} y={-50} width={18} height={5} rx={1.5} fill={C.dark} />
      <rect x={-66} y={-72} width={22} height={22} rx={3.5} fill={C.metal} />
      <path
        d="M-62 -67V-54M-55 -67V-54M-48 -67V-54"
        stroke={C.deep}
        strokeOpacity={0.55}
        strokeWidth={1.5}
      />

      {/* Wide frosted sight window + single-color reagent + submerged mixer impeller */}
      <rect x={-77.5} y={-26.5} width={45} height={69} rx={6.5} fill={C.dark} />
      <rect x={-75} y={-24} width={40} height={64} rx={5} fill="#eef2f7" />
      <g clipPath={`url(#${sightClipId})`} stroke="none">
        {/* Submerged stainless mixer shaft & hydrofoil paddle */}
        <rect x={-56.2} y={-26} width={2.4} height={52} fill={C.dark} opacity={0.65} />
        <rect
          x={-76}
          y={-8}
          width={42}
          height={50}
          fill={reagentColor}
          opacity={0.86}
        />
        <ellipse
          cx={-55}
          cy={24}
          rx={spinning ? 12.5 : 10}
          ry={3.2}
          fill="#f8fafc"
          opacity={0.92}
        />
        <rect
          x={-71.5}
          y={-21}
          width={4.5}
          height={56}
          rx={2.2}
          fill="#ffffff"
          opacity={0.6}
        />
      </g>
      {/* Level graduation ticks */}
      <path
        d="M-41 -14H-36.5M-41 -2H-36.5M-41 10H-36.5M-41 22H-36.5"
        stroke={C.deep}
        strokeOpacity={0.48}
        strokeWidth={1.3}
      />

      {/* Swept translucent suction dosing tube seated between tank & pump bulkhead collars */}
      <g fill="none" strokeLinecap="butt">
        <path d={suctionTube} stroke="#94a3b8" strokeWidth={5.2} opacity={0.65} />
        <path d={suctionTube} stroke="#e2e8f0" strokeWidth={3.6} />
        {paint && suctionDash ? (
          <path
            d={suctionTube}
            stroke={reagentColor}
            strokeWidth={DOSE_FLOW_WIDTH}
            pathLength={1}
            strokeDasharray={suctionDash.dasharray}
            strokeDashoffset={suctionDash.dashoffset}
          />
        ) : null}
      </g>
      {/* Tank bottom-right bulkhead outlet collar & pump left suction inlet collar */}
      <rect x={-22} y={31.5} width={4.5} height={9} rx={1.2} fill={C.dark} />
      <rect x={1.5} y={-9.5} width={4.5} height={9} rx={1.2} fill={C.dark} />

      {/* Right: Heavy-Duty Peristaltic Hose-Pump Cabinet + Pressure Gauge + Controller */}
      {/* Roof-mounted pulsation dampener & Bourdon discharge pressure gauge */}
      <rect x={25} y={-38} width={10} height={4} rx={1.2} fill={C.dark} />
      <rect x={24} y={-46} width={12} height={8.5} rx={3} fill={C.steel} />
      <circle cx={30} cy={-55} r={8.5} fill={C.metal} strokeWidth={1.6} />
      <circle cx={30} cy={-55} r={5.8} fill="#f8fafc" stroke="none" />
      <line
        x1={30}
        y1={-55}
        x2={spinning ? 33.5 : 27.2}
        y2={spinning ? -58 : -52.5}
        stroke={spinning ? reagentColor : C.idle}
        strokeWidth={1.6}
        strokeLinecap="round"
      />

      {/* Peristaltic pump cabinet body */}
      <rect x={6} y={-34} width={48} height={90} rx={5.5} fill={C.metal} />
      <rect
        x={9.5}
        y={-30}
        width={41}
        height={7}
        rx={2}
        fill={C.core}
        opacity={0.45}
        stroke="none"
      />

      {/* Circular peristaltic roller pump head — hose track fills bottom→top */}
      <circle cx={rotorCx} cy={rotorCy} r={18.2} fill={C.dark} />
      <circle
        cx={rotorCx}
        cy={rotorCy}
        r={rotorDiskR}
        fill="#dde3ec"
        strokeWidth={1.4}
      />
      <circle
        cx={rotorCx}
        cy={rotorCy}
        r={rotorTrackR}
        fill="none"
        stroke="#f8fafc"
        strokeWidth={rotorTrackW}
      />
      {rotorLevel > 0.01 ? (
        <circle
          cx={rotorCx}
          cy={rotorCy}
          r={rotorTrackR}
          fill="none"
          stroke={reagentColor}
          strokeWidth={rotorTrackW}
          clipPath={`url(#${rotorClipId})`}
        />
      ) : null}
      {/* 3-roller peristaltic rotor spider at origin so CSS rotate spins cleanly in place */}
      <g transform={`translate(${rotorCx} ${rotorCy})`}>
        <g className={spinning ? "bv-rotor-spin" : undefined}>
          <circle cx={0} cy={0} r={7.2} fill={C.metal} strokeWidth={1.5} />
          <circle cx={0} cy={-8.2} r={2.5} fill={C.dark} stroke="none" />
          <circle cx={-7.1} cy={4.1} r={2.5} fill={C.dark} stroke="none" />
          <circle cx={7.1} cy={4.1} r={2.5} fill={C.dark} stroke="none" />
          <circle
            cx={0}
            cy={0}
            r={2.7}
            fill={paint ? reagentColor : C.deep}
            stroke="none"
          />
        </g>
      </g>

      {/* Lower digital flow-pacing controller faceplate */}
      <rect x={12} y={22} width={36} height={24} rx={3} fill={C.dark} />
      <rect
        x={15.5}
        y={26}
        width={19}
        height={9}
        rx={1.5}
        fill="#0f172a"
        stroke="none"
      />
      <circle
        cx={41.5}
        cy={30.5}
        r={3}
        fill={spinning ? reagentColor : C.idle}
        stroke="none"
      />
      <circle cx={21.5} cy={40} r={2.6} fill={C.steel} strokeWidth={1.2} />
      <circle cx={31} cy={40} r={2.6} fill={C.steel} strokeWidth={1.2} />

      {/* Stainless bulkhead union + compression ferrule at (DOSE_OUTLET_DX, 0) */}
      <rect x={54} y={-6.5} width={5.5} height={13} rx={1.5} fill={C.dark} />
      <rect x={59.5} y={-4.5} width={5.5} height={9} rx={1.2} fill={C.steel} />
    </g>
  );
}

/** @deprecated Use DoseUtilityGlyph — kept for any leftover single-species previews. */
export function DoseSourceGlyph({
  species,
  pipeOd = DOSE_PIPE_OD,
}: {
  species: "acid" | "base";
  pipeOd?: number;
}) {
  return (
    <DoseUtilityGlyph
      mode={species}
      pipeOd={pipeOd}
    />
  );
}

/* ------------------------------------------------------------------ */
/* External cross-flow membrane cell                                   */
/* ------------------------------------------------------------------ */

export function MembraneCellCover({
  open = true,
  pipeOd = OUTFLOW_PIPE_OD,
  catalyzed = false,
  fouled = false,
}: {
  open?: boolean;
  pipeOd?: number;
  catalyzed?: boolean;
  fouled?: boolean;
}) {
  const flangeH = Math.max(42, pipeOd + 16);
  const fh = flangeH / 2;
  const flangeW = Math.max(42, pipeOd + 16);
  const fw = flangeW / 2;
  const membraneFill = fouled ? "#eab308" : "#f8fafc";
  const statusColor = fouled ? "#f04438" : open ? "#3dd68c" : C.idle;

  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      {/* Bolted port flanges */}
      <rect x={-70} y={-fh} width={10} height={flangeH} rx={2} fill={C.dark} />
      <rect x={60} y={-fh} width={10} height={flangeH} rx={2} fill={C.dark} />
      <rect x={-fw} y={-74} width={flangeW} height={10} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [-65, -fh + 5.5],
          [-65, fh - 5.5],
          [65, -fh + 5.5],
          [65, fh - 5.5],
          [-fw + 5.5, -69],
          [fw - 5.5, -69],
        ]}
        r={1.7}
      />

      {/* Bioreactor-matched cross-flow housing + `#c8ccd2` chamber backdrop */}
      <rect x={-60} y={-64} width={120} height={128} rx={18} fill="#a1a1aa" />
      <rect
        x={-48}
        y={-52}
        width={96}
        height={104}
        rx={10}
        fill="#c8ccd2"
        stroke="#71717a"
        strokeWidth={1.3}
      />

      {/* Retentate feed channel (left) & clean permeate channel (right) */}
      <rect
        x={-46}
        y={-50}
        width={39}
        height={100}
        rx={7}
        fill={C.water}
        opacity={0.88}
        stroke="none"
      />
      <rect
        x={7}
        y={-50}
        width={39}
        height={100}
        rx={7}
        fill={C.waterCrest}
        opacity={open ? 0.72 : 0.22}
        stroke="none"
      />

      {/* Multi-fiber / sheet membrane barrier + stainless potting caps */}
      <rect
        x={-6}
        y={-48}
        width={12}
        height={96}
        rx={2}
        fill={membraneFill}
        strokeWidth={1.5}
      />
      <line
        x1={0}
        y1={-46}
        x2={0}
        y2={46}
        stroke={open ? C.water : "#94a3b8"}
        strokeWidth={1.4}
        strokeDasharray="4 3"
      />
      {catalyzed ? (
        <rect
          x={-6}
          y={-48}
          width={4}
          height={96}
          fill="#a855f7"
          opacity={0.72}
          stroke="none"
        />
      ) : null}
      <rect x={-9} y={-51} width={18} height={6} rx={1.5} fill={C.dark} strokeWidth={1.4} />
      <rect x={-9} y={45} width={18} height={6} rx={1.5} fill={C.dark} strokeWidth={1.4} />

      {/* Permeation direction chevrons across membrane */}
      {open ? (
        <g fill="none" stroke="#f8fafc" strokeWidth={1.8} strokeLinecap="round">
          <path d="M-17 -22H16M11.5 -25.5L16.5 -22L11.5 -18.5" />
          <path d="M-17 0H16M11.5 -3.5L16.5 0L11.5 3.5" />
          <path d="M-17 22H16M11.5 18.5L16.5 22L11.5 25.5" />
        </g>
      ) : null}

      {/* Base skid plate + corner clamping bolts */}
      <rect x={-46} y={64} width={92} height={9} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [-52, -55],
          [52, -55],
          [-52, 55],
          [52, 55],
        ]}
        r={2}
      />

      {/* Yellow industrial TMP transmitter badge on top-right shoulder */}
      <rect
        x={27}
        y={-76}
        width={22}
        height={14}
        rx={3}
        fill="#e8b923"
        stroke="#c99212"
        strokeWidth={1.4}
      />
      <rect x={31} y={-73} width={14} height={8} rx={1.5} fill="#1a1a1a" stroke="none" />
      <circle cx={38} cy={-69} r={2.4} fill={statusColor} stroke="none" />
    </g>
  );
}

export function MembraneCellGlyph({
  open = true,
  pipeOd = OUTFLOW_PIPE_OD,
  catalyzed = false,
  fouled = false,
}: {
  open?: boolean;
  pipeOd?: number;
  catalyzed?: boolean;
  fouled?: boolean;
}) {
  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      {/* Feed (left), Permeate (right), Retentate recirculation (top) */}
      <CoaxialStubH x={-EQUIPMENT_HALF} y={0} w={56} od={pipeOd} />
      <CoaxialStubH x={64} y={0} w={56} od={pipeOd} />
      <CoaxialStubV x={0} y={-EQUIPMENT_HALF} h={52} od={pipeOd} />
      <MembraneCellCover
        open={open}
        pipeOd={pipeOd}
        catalyzed={catalyzed}
        fouled={fouled}
      />
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* 8. Storage / Buffer Tank (vertical atmospheric stainless vessel)    */
/* ------------------------------------------------------------------ */

export function StorageTankCover({
  open = true,
}: {
  open?: boolean;
  pipeOd?: number;
}) {
  const uid = useId();
  const statusColor = open ? C.on : C.off;
  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      <defs>
        <linearGradient id={`st-shell-${uid}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor={C.dark} />
          <stop offset="0.35" stopColor={C.steel} />
          <stop offset="0.65" stopColor={C.core} />
          <stop offset="1" stopColor={C.dark} />
        </linearGradient>
      </defs>
      {/* Skid legs & base ring */}
      <rect x={-52} y={76} width={12} height={20} rx={2} fill={C.dark} />
      <rect x={40} y={76} width={12} height={20} rx={2} fill={C.dark} />
      <rect x={-60} y={94} width={120} height={8} rx={2} fill={C.dark} />

      {/* Cylindrical shell + dish top/bottom */}
      <path
        d="M -56 -58 Q -56 -82 0 -82 Q 56 -82 56 -58 V 58 Q 56 80 0 80 Q -56 80 -56 58 Z"
        fill={`url(#st-shell-${uid})`}
      />
      {/* Weld seams */}
      <line x1={-55} y1={-54} x2={55} y2={-54} stroke={C.dark} strokeWidth={1.5} />
      <line x1={-55} y1={54} x2={55} y2={54} stroke={C.dark} strokeWidth={1.5} />

      {/* Top sterile breather filter + gold LT transmitter */}
      <rect x={-8} y={-98} width={16} height={16} rx={3} fill={C.steel} />
      <rect x={-11} y={-102} width={22} height={5} rx={2} fill={C.dark} />
      <rect x={20} y={-95} width={20} height={13} rx={3} fill="#e8b923" stroke="#c99212" strokeWidth={1.4} />
      <circle cx={30} cy={-88.5} r={2.5} fill={statusColor} stroke="none" />

      {/* Vertical sight-glass level gauge */}
      <rect x={-14} y={-44} width={28} height={90} rx={6} fill="#1e293b" />
      <rect x={-10} y={-14} width={20} height={56} rx={3} fill={open ? C.water : C.waterDeep} stroke="none" />
      <rect x={-10} y={-16} width={20} height={4} rx={1.5} fill={C.waterCrest} stroke="none" />
      {[-30, -15, 0, 15, 30].map((ty) => (
        <line key={ty} x1={15} y1={ty} x2={22} y2={ty} stroke={C.deep} strokeWidth={1.4} />
      ))}
      <Bolts
        pts={[
          [-44, -44],
          [44, -44],
          [-44, 44],
          [44, 44],
        ]}
        r={2}
      />
    </g>
  );
}

export function StorageTankGlyph({
  open = true,
  pipeOd = OUTFLOW_PIPE_OD,
}: {
  open?: boolean;
  pipeOd?: number;
}) {
  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      <CoaxialStubH x={-EQUIPMENT_HALF} y={0} w={66} od={pipeOd} />
      <CoaxialStubH x={54} y={0} w={66} od={pipeOd} />
      <StorageTankCover open={open} pipeOd={pipeOd} />
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* 9. Inline UV Disinfection / Sterilization Reactor                   */
/* ------------------------------------------------------------------ */

export function UvReactorCover({
  running = true,
}: {
  running?: boolean;
  pipeOd?: number;
}) {
  const uid = useId();
  const statusColor = running ? "#38bdf8" : C.idle;
  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      <defs>
        <linearGradient id={`uv-body-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={C.dark} />
          <stop offset="0.38" stopColor={C.steel} />
          <stop offset="0.7" stopColor={C.core} />
          <stop offset="1" stopColor={C.dark} />
        </linearGradient>
        <linearGradient id={`uv-lamp-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#a855f7" />
          <stop offset="0.5" stopColor="#e0f2fe" />
          <stop offset="1" stopColor="#0284c7" />
        </linearGradient>
      </defs>

      {/* Mounting saddles */}
      <rect x={-56} y={32} width={16} height={22} rx={2} fill={C.dark} />
      <rect x={40} y={32} width={16} height={22} rx={2} fill={C.dark} />
      <rect x={-68} y={52} width={136} height={8} rx={2} fill={C.dark} />

      {/* Tubular stainless UV reaction chamber + bolted end-flanges */}
      <rect x={-72} y={-34} width={144} height={68} rx={12} fill={`url(#uv-body-${uid})`} />
      <rect x={-78} y={-39} width={10} height={78} rx={3} fill={C.dark} />
      <rect x={68} y={-39} width={10} height={78} rx={3} fill={C.dark} />

      {/* Top UV ballast / controller box */}
      <rect x={-30} y={-62} width={60} height={24} rx={4} fill={C.metal} />
      <rect x={-22} y={-56} width={32} height={12} rx={2} fill="#0f172a" stroke="none" />
      <text
        x={-6}
        y={-47.5}
        textAnchor="middle"
        fontSize={8.5}
        fontWeight={800}
        fill={running ? "#38bdf8" : "#64748b"}
        stroke="none"
        fontFamily="system-ui, sans-serif"
      >
        UV-C
      </text>
      <circle cx={20} cy={-50} r={3.4} fill={statusColor} stroke="none" />

      {/* Quartz sleeve viewport window */}
      <rect x={-54} y={-15} width={108} height={30} rx={8} fill="#0f172a" />
      {running ? (
        <>
          <rect
            x={-50}
            y={-11}
            width={100}
            height={22}
            rx={6}
            fill="#38bdf8"
            opacity={0.32}
            stroke="none"
          />
          <rect
            x={-48}
            y={-5.5}
            width={96}
            height={11}
            rx={5.5}
            fill={`url(#uv-lamp-${uid})`}
            stroke="none"
          />
        </>
      ) : (
        <rect x={-48} y={-4.5} width={96} height={9} rx={4.5} fill="#475569" stroke="none" />
      )}
    </g>
  );
}

export function UvReactorGlyph({
  running = true,
  pipeOd = OUTFLOW_PIPE_OD,
}: {
  running?: boolean;
  pipeOd?: number;
}) {
  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      <CoaxialStubH x={-EQUIPMENT_HALF} y={0} w={46} od={pipeOd} />
      <CoaxialStubH x={74} y={0} w={46} od={pipeOd} />
      <UvReactorCover running={running} pipeOd={pipeOd} />
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* 10. Sedimentation Clarifier / Settling Separator (3-port)           */
/* ------------------------------------------------------------------ */

export function ClarifierCover({
  open = true,
}: {
  open?: boolean;
  pipeOd?: number;
}) {
  const uid = useId();
  const statusColor = open ? C.on : C.off;
  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      <defs>
        <linearGradient id={`cl-wall-${uid}`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor={C.dark} />
          <stop offset="0.38" stopColor={C.steel} />
          <stop offset="0.68" stopColor={C.core} />
          <stop offset="1" stopColor={C.dark} />
        </linearGradient>
        <linearGradient id={`cl-zone-${uid}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={C.waterCrest} />
          <stop offset="0.52" stopColor={C.water} />
          <stop offset="0.78" stopColor="#64748b" />
          <stop offset="1" stopColor="#57534e" />
        </linearGradient>
      </defs>

      {/* Upper cylindrical settling basin + conical sludge hopper */}
      <path
        d="M -64 -44 H 64 V 14 L 18 72 H -18 L -64 14 Z"
        fill={`url(#cl-wall-${uid})`}
      />
      {/* Top bridge walkway & central scraper drive motor */}
      <rect x={-70} y={-54} width={140} height={10} rx={3} fill={C.dark} />
      <rect x={-14} y={-76} width={28} height={22} rx={4} fill={C.metal} />
      <circle cx={0} cy={-65} r={3.5} fill={statusColor} stroke="none" />

      {/* Settling cutout window showing clarified top -> sludge cone */}
      <path
        d="M -48 -30 H 48 V 10 L 12 58 H -12 L -48 10 Z"
        fill={`url(#cl-zone-${uid})`}
      />
      {/* Central feedwell baffle & rake shaft */}
      <rect x={-12} y={-30} width={24} height={22} fill={C.dark} opacity={0.82} />
      <line x1={0} y1={-8} x2={0} y2={54} stroke="#1e293b" strokeWidth={2.2} />
      <path d="M -30 16 L 0 48 L 30 16" fill="none" stroke="#1e293b" strokeWidth={2} />

      {/* V-notch overflow weir teeth along the top */}
      <path
        d="M -46 -24 L -38 -18 L -30 -24 L -22 -18 L 22 -18 L 30 -24 L 38 -18 L 46 -24"
        fill="none"
        stroke="#e2e8f0"
        strokeWidth={1.5}
      />
    </g>
  );
}

export function ClarifierGlyph({
  open = true,
  pipeOd = OUTFLOW_PIPE_OD,
}: {
  open?: boolean;
  pipeOd?: number;
}) {
  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      {/* Influent (left), Clarified effluent (right), Thickened sludge underflow (bottom) */}
      <CoaxialStubH x={-EQUIPMENT_HALF} y={0} w={58} od={pipeOd} />
      <CoaxialStubH x={62} y={0} w={58} od={pipeOd} />
      <CoaxialStubV x={0} y={70} h={50} od={pipeOd} />
      <ClarifierCover open={open} pipeOd={pipeOd} />
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* Compact 72×72 previews for the Device Library                       */
/* ------------------------------------------------------------------ */

export function EquipmentLibraryPreview({
  kind,
  height = 72,
}: {
  kind: ProcessEquipmentKind;
  height?: number;
}) {
  if (kind === "valve") {
    return (
      <svg width={height} height={height} viewBox="-126 -128 252 176" aria-hidden="true">
        <ControlValveGlyph open={true} pipeOd={28} />
      </svg>
    );
  }
  if (kind === "pump") {
    return (
      <svg width={height} height={height} viewBox="-126 -124 252 212" aria-hidden="true">
        <CentrifugalPumpGlyph running={false} discharge="top" pipeOd={28} />
      </svg>
    );
  }
  if (kind === "water_source") {
    return (
      <svg width={height} height={height} viewBox="-68 -70 136 144" aria-hidden="true">
        <WaterSourceGlyph open={true} pipeOd={28} />
      </svg>
    );
  }
  if (kind === "water_sink") {
    return (
      <svg width={height} height={height} viewBox="-66 -34 118 116" aria-hidden="true">
        <WaterSinkGlyph previewFlow={true} pipeOd={28} />
      </svg>
    );
  }
  if (kind === "air_compressor") {
    return (
      <svg width={height} height={height} viewBox="-138 -84 234 162" aria-hidden="true">
        <AirCompressorGlyph running={false} />
      </svg>
    );
  }
  if (
    kind === "jacket_utility" ||
    kind === "hot_water_source" ||
    kind === "cold_water_source"
  ) {
    return (
      <svg width={height} height={height} viewBox="-124 -70 248 148" aria-hidden="true">
        <JacketUtilityGlyph mode="warm" pipeOd={THERMAL_PIPE_OD} />
      </svg>
    );
  }
  if (
    kind === "dose_utility" ||
    kind === "acid_source" ||
    kind === "base_source"
  ) {
    return (
      <svg width={height} height={height} viewBox="-100 -88 226 164" aria-hidden="true">
        <DoseUtilityGlyph mode="acid" pipeOd={DOSE_PIPE_OD} />
      </svg>
    );
  }
  if (kind === "coagulant_utility") {
    return (
      <svg width={height} height={height} viewBox="-102 -88 226 164" aria-hidden="true">
        <CoagulantDosingGlyph mode="coagulant" pipeOd={DOSE_PIPE_OD} />
      </svg>
    );
  }
  if (kind === "membrane_cell") {
    return (
      <svg width={height} height={height} viewBox="-126 -126 252 252" aria-hidden="true">
        <MembraneCellGlyph open={true} pipeOd={28} />
      </svg>
    );
  }
  if (kind === "storage_tank") {
    return (
      <svg width={height} height={height} viewBox="-126 -112 252 224" aria-hidden="true">
        <StorageTankGlyph open={true} pipeOd={28} />
      </svg>
    );
  }
  if (kind === "uv_reactor") {
    return (
      <svg width={height} height={height} viewBox="-126 -88 252 176" aria-hidden="true">
        <UvReactorGlyph running={true} pipeOd={28} />
      </svg>
    );
  }
  if (kind === "clarifier") {
    return (
      <svg width={height} height={height} viewBox="-126 -96 252 224" aria-hidden="true">
        <ClarifierGlyph open={true} pipeOd={28} />
      </svg>
    );
  }
  return null;
}
