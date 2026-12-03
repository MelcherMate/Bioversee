/**
 * Industrial process-equipment drawings in Bioversee's brushed pipe-metal language.
 *
 *  - <ControlValveGlyph open pipeOd />       pneumatic globe control valve
 *  - <CentrifugalPumpGlyph running pipeOd /> horizontal end-suction pump skid
 *  - <WaterSourceGlyph pipeOd />             pressurized supply header
 *  - <WaterSinkGlyph pipeOd />               industrial drain receiver / sump
 *  - <AirCompressorGlyph running pipeOd />   skid-mounted air compressor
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
  AIR_PIPE_OD,
  DOSE_PIPE_OD,
  THERMAL_PIPE_OD,
} from "../../lib/pipeMedia";
import { PIPE_METAL } from "../pressure-vessel/pipe-style";
import {
  EQUIPMENT_HALF,
  PUMP_DISCHARGE_DX,
  PUMP_VIEWBOX,
  VALVE_VIEWBOX,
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
  water: "#2563eb",
  air: "#94a3b8",
  /** Match vessel jacket warm / cold liquid. */
  hot: "#e11d48",
  cold: "#41E0E0",
  acid: "#e11d48",
  base: "#2563eb",
};

const SPIN_STYLE = `
@keyframes bv-hubspin { to { transform: translateY(6px); } }
.bv-spin { animation: bv-hubspin .2s linear infinite; }
`;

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
  const half = od / 2;
  const coreH = Math.max(3, od * 0.36);
  return (
    <g>
      <rect x={x} y={y - half} width={w} height={od} fill={C.metal} stroke="none" />
      <rect
        x={x}
        y={y - coreH / 2}
        width={w}
        height={coreH}
        fill={C.core}
        opacity={0.75}
        stroke="none"
      />
      <path
        d={`M${x} ${y - half}H${x + w}M${x} ${y + half}H${x + w}`}
        fill="none"
        stroke={C.line}
        strokeWidth={2}
      />
    </g>
  );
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
  const half = od / 2;
  const coreW = Math.max(3, od * 0.36);
  return (
    <g>
      <rect x={x - half} y={y} width={od} height={h} fill={C.metal} stroke="none" />
      <rect
        x={x - coreW / 2}
        y={y}
        width={coreW}
        height={h}
        fill={C.core}
        opacity={0.75}
        stroke="none"
      />
      <path
        d={`M${x - half} ${y}V${y + h}M${x + half} ${y}V${y + h}`}
        fill="none"
        stroke={C.line}
        strokeWidth={2}
      />
    </g>
  );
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
/* Pneumatic globe control valve                                       */
/* ------------------------------------------------------------------ */

export function ControlValveGlyph({
  open,
  pipeOd = OUTFLOW_PIPE_OD,
}: {
  open: boolean;
  pipeOd?: number;
}) {
  const travel = open ? -12 : 12;
  const flangeH = Math.max(52, pipeOd + 24);
  const fh = flangeH / 2;
  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      {/* Left & right line stubs from ±120 in to the body flanges */}
      <CoaxialStubH x={-EQUIPMENT_HALF} y={0} w={62} od={pipeOd} />
      <CoaxialStubH x={58} y={0} w={62} od={pipeOd} />

      {/* Forged globe body + coaxial specular band */}
      <path
        d="M-50 -16C-35 -16 -34 -33 0 -33S35 -16 50 -16V16C35 16 34 33 0 33S-35 16 -50 16Z"
        fill={C.metal}
      />
      <path
        d="M-46 -6C-32 -6 -28 -14 0 -14S32 -6 46 -6V6C32 6 28 14 0 14S-32 6 -46 6Z"
        fill={C.core}
        opacity={0.55}
        stroke="none"
      />
      {/* Internal seat bridge hint */}
      <path
        d="M-12 -18L0 -3L12 -18"
        fill="none"
        stroke={C.deep}
        strokeOpacity={0.35}
        strokeWidth={1.8}
      />

      {/* Bolted end flanges */}
      <rect x={-61} y={-fh} width={11} height={flangeH} rx={2} fill={C.dark} />
      <rect x={50} y={-fh} width={11} height={flangeH} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [-55.5, -fh + 6],
          [-55.5, 0],
          [-55.5, fh - 6],
          [55.5, -fh + 6],
          [55.5, 0],
          [55.5, fh - 6],
        ]}
        r={1.9}
      />

      {/* Bonnet + packing gland */}
      <rect x={-12} y={-56} width={24} height={21} fill={C.metal} />
      <rect x={-22} y={-38} width={44} height={8} rx={1.5} fill={C.dark} />
      <Bolts
        pts={[
          [-16, -34],
          [16, -34],
        ]}
        r={1.6}
      />

      {/* Open yoke frame */}
      <rect x={-20} y={-62} width={40} height={6} rx={1.5} fill={C.dark} />
      <rect x={-19} y={-108} width={6} height={46} fill={C.metal} />
      <rect x={13} y={-108} width={6} height={46} fill={C.metal} />
      <rect x={-23} y={-114} width={46} height={6} rx={1.5} fill={C.dark} />

      {/* Polished valve stem + travel scale ticks */}
      <rect x={-2.6} y={-108} width={5.2} height={46} fill={C.steel} />
      <path d="M-27 -98H-21M-27 -85H-21M-27 -72H-21" stroke={C.deep} strokeWidth={1.8} />

      {/* Positioner mounting bracket */}
      <rect x={19} y={-88} width={8} height={6} fill={C.dark} />

      {/* Moving stem clamp + feedback linkage */}
      <g style={{ transform: `translateY(${travel}px)`, transition: "transform .38s ease" }}>
        <rect x={-9} y={-90} width={18} height={10} rx={1.5} fill={C.dark} />
        <path d="M9 -85H30" stroke={C.deep} strokeWidth={2.5} strokeLinecap="round" />
      </g>

      {/* Electro-pneumatic side positioner + gauge + state LED */}
      <rect x={26} y={-102} width={27} height={32} rx={3} fill={C.metal} />
      <circle cx={39.5} cy={-92} r={5.2} fill={C.steel} />
      <path d="M39.5 -92L42.5 -95" stroke={C.deep} strokeWidth={1.5} strokeLinecap="round" />
      <circle cx={39.5} cy={-78.5} r={3.4} fill={open ? C.on : C.off} />

      {/* Instrument air tubing from positioner into top diaphragm casing */}
      <path
        d="M53 -86H64Q70 -86 70 -92V-152Q70 -160 62 -160H6Q0 -160 0 -154"
        fill="none"
        stroke={C.deep}
        strokeWidth={2.4}
      />

      {/* Spring-diaphragm "mushroom" actuator */}
      <path d="M-20 -114Q-44 -116 -52 -127H52Q44 -116 20 -114Z" fill={C.metal} />
      <rect x={-58} y={-133} width={116} height={6} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [-48, -130],
          [-24, -130],
          [0, -130],
          [24, -130],
          [48, -130],
        ]}
        r={1.6}
      />
      <path d="M-52 -133C-52 -160 52 -160 52 -133Z" fill={C.metal} />
      <path
        d="M-38 -136C-34 -150 34 -150 38 -136"
        fill="none"
        stroke={C.core}
        strokeWidth={3}
        opacity={0.65}
      />
      <rect x={-4.5} y={-160} width={9} height={8} rx={1.5} fill={C.dark} />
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
/* Pressurized water supply header & industrial drain sump             */
/* ------------------------------------------------------------------ */

/** Pressurized water supply header; outlet port sits on (+120, 0). */
export function WaterSourceGlyph({
  pipeOd = OUTFLOW_PIPE_OD,
}: {
  pipeOd?: number;
}) {
  const fh = Math.max(24, pipeOd / 2 + 12);
  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      {/* Baseplate */}
      <rect x={-64} y={64} width={96} height={10} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [-52, 69],
          [20, 69],
        ]}
        r={2}
      />

      {/* Vertical pressurized supply column */}
      <rect x={-44} y={-52} width={56} height={116} rx={16} fill={C.metal} />
      <rect
        x={-26}
        y={-46}
        width={16}
        height={104}
        rx={6}
        fill={C.core}
        opacity={0.5}
        stroke="none"
      />
      {/* Water sight window */}
      <rect x={-22} y={-24} width={12} height={52} rx={5} fill={C.water} opacity={0.85} />

      {/* Top Bourdon pressure gauge */}
      <rect x={-20} y={-68} width={8} height={16} fill={C.dark} />
      <circle cx={-16} cy={-84} r={17} fill={C.steel} />
      <circle cx={-16} cy={-84} r={13} fill="#f8fafc" strokeWidth={1.4} />
      <path d="M-16 -84L-8 -91" stroke={C.on} strokeWidth={2.2} strokeLinecap="round" />
      <circle cx={-16} cy={-84} r={2.4} fill={C.deep} stroke="none" />

      {/* Outlet pipe stub to (+120, 0) + bolted flange */}
      <CoaxialStubH x={20} y={0} w={EQUIPMENT_HALF - 20} od={pipeOd} />
      <rect x={12} y={-fh} width={10} height={fh * 2} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [17, -fh + 5],
          [17, fh - 5],
        ]}
        r={1.8}
      />
    </g>
  );
}

/** Industrial drain receiver / sump; inlet port sits on (-120, 0). */
export function WaterSinkGlyph({
  pipeOd = OUTFLOW_PIPE_OD,
}: {
  pipeOd?: number;
}) {
  const fh = Math.max(24, pipeOd / 2 + 12);
  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      {/* Inlet stub from (-120, 0) + bolted flange */}
      <CoaxialStubH x={-EQUIPMENT_HALF} y={0} w={EQUIPMENT_HALF - 20} od={pipeOd} />
      <rect x={-22} y={-fh} width={10} height={fh * 2} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [-17, -fh + 5],
          [-17, fh - 5],
        ]}
        r={1.8}
      />

      {/* Tundish receiver / sump vessel */}
      <rect x={-16} y={64} width={96} height={10} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [-4, 69],
          [68, 69],
        ]}
        r={2}
      />
      <path d="M-12 -32H76L68 64H-4Z" fill={C.metal} />
      <path d="M8 -28H30L26 60H6Z" fill={C.core} opacity={0.45} stroke="none" />
      <rect x={-18} y={-40} width={100} height={9} rx={2} fill={C.dark} />
      {/* Vent stack */}
      <rect x={44} y={-62} width={12} height={22} fill={C.metal} />
      <path d="M40 -62H60" stroke={C.dark} strokeWidth={4} strokeLinecap="round" />
      {/* Sump water level band */}
      <rect x={12} y={24} width={40} height={24} rx={4} fill={C.water} opacity={0.75} />
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* Skid-mounted reciprocating air compressor                           */
/* ------------------------------------------------------------------ */

/** Air compressor; discharge port sits on (+120, 0). */
export function AirCompressorGlyph({
  running = true,
  pipeOd = AIR_PIPE_OD,
}: {
  running?: boolean;
  pipeOd?: number;
}) {
  // Layout grid: tank −90…30, cylinders/motor on tank axis, flange flush on tankR.
  const tankL = -90;
  const tankR = 30;
  const tankW = tankR - tankL;
  const tankCx = (tankL + tankR) / 2;
  const tankT = -26;
  const tankB = 26;
  const tankH = tankB - tankT;
  const flangeX = tankR;
  const fh = Math.max(20, pipeOd / 2 + 10);
  const footW = 18;
  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      {/* Skid + feet centered under tank */}
      <rect x={tankL - 8} y={64} width={tankW + 16} height={10} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [tankL + 4, 69],
          [tankCx, 69],
          [tankR - 4, 69],
        ]}
        r={2}
      />
      <path
        d={`M${tankCx - 36} 40H${tankCx - 36 + footW}L${tankCx - 36 + footW + 3} 64H${tankCx - 36 - 3}Z`}
        fill={C.dark}
      />
      <path
        d={`M${tankCx + 18} 40H${tankCx + 18 + footW}L${tankCx + 18 + footW + 3} 64H${tankCx + 18 - 3}Z`}
        fill={C.dark}
      />

      {/* Horizontal receiver */}
      <rect x={tankL} y={tankT} width={tankW} height={tankH} rx={tankH / 2} fill={C.metal} />
      <rect
        x={tankL + 16}
        y={-8}
        width={tankW - 32}
        height={12}
        rx={5}
        fill={C.core}
        opacity={0.5}
        stroke="none"
      />
      <path
        d={`M${tankL} 0C${tankL} ${tankT} ${tankL + 16} ${tankT} ${tankL + 16} ${tankT}V${tankB}C${tankL + 16} ${tankB} ${tankL} ${tankB} ${tankL} 0Z`}
        fill={C.dark}
      />
      <path
        d={`M${tankR} 0C${tankR} ${tankT} ${tankR - 16} ${tankT} ${tankR - 16} ${tankT}V${tankB}C${tankR - 16} ${tankB} ${tankR} ${tankB} ${tankR} 0Z`}
        fill={C.dark}
      />
      {/* Cooling fins clipped to tank interior */}
      <path
        d={`M${tankCx - 40} ${tankT + 2}V${tankB - 2}M${tankCx - 24} ${tankT + 2}V${tankB - 2}M${tankCx - 8} ${tankT + 2}V${tankB - 2}M${tankCx + 8} ${tankT + 2}V${tankB - 2}`}
        stroke={C.deep}
        strokeOpacity={0.35}
        strokeWidth={1.6}
      />

      {/* Dual cylinders centered on tank */}
      <rect x={tankCx - 28} y={-56} width={56} height={26} rx={4} fill={C.metal} />
      <rect x={tankCx - 22} y={-72} width={16} height={16} rx={2} fill={C.dark} />
      <rect x={tankCx + 6} y={-72} width={16} height={16} rx={2} fill={C.dark} />
      <path
        d={`M${tankCx - 20} -76H${tankCx - 8}M${tankCx + 8} -76H${tankCx + 20}`}
        stroke={C.deep}
        strokeWidth={3}
        strokeLinecap="round"
      />

      {/* Motor on tank top-center, left of discharge flange */}
      <rect x={tankCx - 28} y={tankT + 4} width={36} height={32} rx={4} fill={C.metal} />
      <path
        d={`M${tankCx - 22} ${tankT + 12}H${tankCx}M${tankCx - 22} ${tankT + 20}H${tankCx}M${tankCx - 22} ${tankT + 28}H${tankCx}`}
        stroke={C.deep}
        strokeOpacity={0.55}
        strokeWidth={1.8}
      />
      <rect x={tankCx - 22} y={tankT - 10} width={18} height={10} rx={2} fill={C.metal} />
      <circle cx={tankCx - 13} cy={tankT - 5} r={2.8} fill={running ? C.on : C.idle} />

      {/* Gauge on tank left dome */}
      <rect x={tankL + 18} y={-42} width={6} height={14} fill={C.dark} />
      <circle cx={tankL + 21} cy={-54} r={11} fill={C.steel} />
      <circle cx={tankL + 21} cy={-54} r={8} fill="#f8fafc" strokeWidth={1.2} />
      <path
        d={`M${tankL + 21} -54L${tankL + 26} -59`}
        stroke={C.on}
        strokeWidth={1.8}
        strokeLinecap="round"
      />

      {/* Discharge flange flush on tank right, stub to +120 */}
      <rect x={flangeX} y={-fh} width={9} height={fh * 2} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [flangeX + 4.5, -fh + 4],
          [flangeX + 4.5, fh - 4],
        ]}
        r={1.6}
      />
      <CoaxialStubH x={flangeX + 9} y={0} w={EQUIPMENT_HALF - (flangeX + 9)} od={pipeOd} />
      <path
        d={`M${flangeX + 18} -5H${flangeX + 34}M${flangeX + 22} 0H${flangeX + 38}M${flangeX + 18} 5H${flangeX + 34}`}
        stroke={C.air}
        strokeWidth={2}
        strokeLinecap="round"
        opacity={running ? 0.9 : 0.35}
      />
    </g>
  );
}

/* ------------------------------------------------------------------ */
/* Jacket utility — small tank + plate heat exchanger                  */
/* ------------------------------------------------------------------ */

export type JacketUtilityMode = "idle" | "warm" | "cold";

/** Tank + HX utility; outlet on (+120, 0). Colors follow heat/cool duty. */
export function JacketUtilityGlyph({
  mode = "idle",
  pipeOd = THERMAL_PIPE_OD,
}: {
  mode?: JacketUtilityMode;
  pipeOd?: number;
}) {
  const fluid = mode === "warm" ? C.hot : mode === "cold" ? C.cold : C.idle;
  const active = mode !== "idle";
  // Tank left, HX pack center-right, flange on HX face.
  const tankCx = -52;
  const tankW = 56;
  const tankL = tankCx - tankW / 2;
  const tankR = tankCx + tankW / 2;
  const tankT = -48;
  const tankB = 52;
  const hxL = tankR + 4;
  const hxR = 48;
  const hxCx = (hxL + hxR) / 2;
  const flangeX = hxR;
  const fh = Math.max(22, pipeOd / 2 + 11);
  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      <rect x={tankL - 10} y={64} width={hxR - tankL + 20} height={10} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [tankL, 69],
          [hxCx, 69],
        ]}
        r={2}
      />

      {/* Utility tank */}
      <rect x={tankL} y={tankT} width={tankW} height={tankB - tankT} rx={12} fill={C.metal} />
      <rect
        x={tankCx - 8}
        y={tankT + 10}
        width={16}
        height={tankB - tankT - 20}
        rx={6}
        fill={C.core}
        opacity={0.45}
        stroke="none"
      />
      <rect
        x={tankCx - 6}
        y={-8}
        width={12}
        height={44}
        rx={4}
        fill={fluid}
        opacity={active ? 0.9 : 0.45}
      />
      <rect x={tankCx - 8} y={-62} width={16} height={14} fill={C.metal} />
      <rect x={tankCx - 12} y={-70} width={24} height={8} rx={2} fill={C.dark} />

      {/* Bridge stub tank → HX */}
      <CoaxialStubH x={tankR - 2} y={0} w={hxL - tankR + 4} od={pipeOd} />

      {/* Plate heat exchanger pack */}
      <rect x={hxL} y={-40} width={hxR - hxL} height={80} rx={4} fill={C.metal} />
      {[-28, -16, -4, 8, 20].map((y) => (
        <path
          key={y}
          d={`M${hxL + 4} ${y}H${hxR - 4}`}
          stroke={active ? fluid : C.deep}
          strokeOpacity={active ? 0.85 : 0.4}
          strokeWidth={2.2}
        />
      ))}
      <rect x={hxCx - 8} y={-52} width={16} height={10} rx={2} fill={C.dark} />
      <circle cx={hxCx} cy={-47} r={3} fill={active ? fluid : C.idle} stroke="none" />

      <rect x={flangeX} y={-fh} width={10} height={fh * 2} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [flangeX + 5, -fh + 5],
          [flangeX + 5, fh - 5],
        ]}
        r={1.7}
      />
      <CoaxialStubH x={flangeX + 10} y={0} w={EQUIPMENT_HALF - (flangeX + 10)} od={pipeOd} />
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
/* Dual-tank dosing skid — acid + base above, one metering outlet      */
/* ------------------------------------------------------------------ */

export type DoseUtilityMode = "idle" | "acid" | "base";

function DoseCarboy({
  cx,
  label,
  fluid,
  active,
}: {
  cx: number;
  label: string;
  fluid: string;
  active: boolean;
}) {
  const topW = 44;
  const botW = 38;
  const topL = cx - topW / 2;
  const topR = cx + topW / 2;
  const botL = cx - botW / 2;
  const botR = cx + botW / 2;
  const bodyT = -78;
  const bodyB = -8;
  return (
    <g stroke={C.line} strokeWidth={1.8} strokeLinejoin="round">
      <path
        d={`M${topL} ${bodyT}H${topR}L${botR} ${bodyB}H${botL}Z`}
        fill={C.metal}
      />
      <path
        d={`M${cx - 10} ${bodyT + 6}H${cx + 6}L${cx + 3} ${bodyB - 6}H${cx - 9}Z`}
        fill={C.core}
        opacity={0.4}
        stroke="none"
      />
      <rect x={topL - 3} y={bodyT - 8} width={topW + 6} height={8} rx={2} fill={C.dark} />
      <rect x={cx - 7} y={bodyT - 22} width={14} height={14} fill={C.metal} />
      <rect x={cx - 10} y={bodyT - 28} width={20} height={6} rx={1.5} fill={C.dark} />
      <rect
        x={cx - 12}
        y={-48}
        width={24}
        height={28}
        rx={3}
        fill={fluid}
        opacity={active ? 0.9 : 0.4}
      />
      <text
        x={cx}
        y={-58}
        fill={active ? fluid : C.idle}
        stroke="none"
        fontSize={13}
        fontWeight={700}
        fontFamily="ui-sans-serif, system-ui, sans-serif"
        textAnchor="middle"
        dominantBaseline="middle"
      >
        {label}
      </text>
    </g>
  );
}

/** Dual reagent tanks + shared dosing head; outlet on (+120, 0). */
export function DoseUtilityGlyph({
  mode = "idle",
  pipeOd = DOSE_PIPE_OD,
}: {
  mode?: DoseUtilityMode;
  pipeOd?: number;
}) {
  const active = mode !== "idle";
  const discharge = mode === "acid" ? C.acid : mode === "base" ? C.base : C.idle;
  const acidCx = -48;
  const baseCx = 2;
  const bodyL = -72;
  const bodyR = 48;
  const flangeX = bodyR;
  const fh = Math.max(16, pipeOd / 2 + 8);
  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      <rect x={bodyL - 8} y={48} width={bodyR - bodyL + 24} height={12} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [acidCx, 54],
          [baseCx, 54],
          [30, 54],
        ]}
        r={2}
      />

      <DoseCarboy
        cx={acidCx}
        label="A"
        fluid={C.acid}
        active={mode === "acid"}
      />
      <DoseCarboy
        cx={baseCx}
        label="B"
        fluid={C.base}
        active={mode === "base"}
      />

      {/* Drop legs into the shared dosing body */}
      <path
        d={`M${acidCx} -8V6`}
        fill="none"
        stroke={mode === "acid" ? C.acid : C.deep}
        strokeOpacity={mode === "acid" ? 0.95 : 0.4}
        strokeWidth={2.2}
      />
      <path
        d={`M${baseCx} -8V6`}
        fill="none"
        stroke={mode === "base" ? C.base : C.deep}
        strokeOpacity={mode === "base" ? 0.95 : 0.4}
        strokeWidth={2.2}
      />

      {/* Metering / dosing machine on the outlet centerline */}
      <rect x={bodyL} y={-18} width={bodyR - bodyL} height={36} rx={6} fill={C.metal} />
      <rect
        x={bodyL + 8}
        y={-10}
        width={28}
        height={20}
        rx={3}
        fill={active ? discharge : C.dark}
        opacity={active ? 0.85 : 1}
      />
      <circle cx={18} cy={0} r={9} fill={C.dark} />
      <circle cx={18} cy={0} r={4.5} fill={active ? discharge : C.steel} stroke="none" />
      <path
        d="M18 0L24 -6"
        stroke={C.deep}
        strokeWidth={1.6}
        strokeLinecap="round"
      />

      <rect x={flangeX} y={-fh} width={8} height={fh * 2} rx={1.8} fill={C.dark} />
      <Bolts
        pts={[
          [flangeX + 4, -fh + 4],
          [flangeX + 4, fh - 4],
        ]}
        r={1.4}
      />
      <CoaxialStubH
        x={flangeX + 8}
        y={0}
        w={EQUIPMENT_HALF - (flangeX + 8)}
        od={pipeOd}
      />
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
      <svg width={height} height={height} viewBox="-126 -170 252 222" aria-hidden="true">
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
      <svg width={height} height={height} viewBox="-96 -112 224 198" aria-hidden="true">
        <WaterSourceGlyph pipeOd={28} />
      </svg>
    );
  }
  if (kind === "water_sink") {
    return (
      <svg width={height} height={height} viewBox="-128 -84 224 172" aria-hidden="true">
        <WaterSinkGlyph pipeOd={28} />
      </svg>
    );
  }
  if (kind === "air_compressor") {
    return (
      <svg width={height} height={height} viewBox="-110 -90 240 180" aria-hidden="true">
        <AirCompressorGlyph running={false} pipeOd={AIR_PIPE_OD} />
      </svg>
    );
  }
  if (
    kind === "jacket_utility" ||
    kind === "hot_water_source" ||
    kind === "cold_water_source"
  ) {
    return (
      <svg width={height} height={height} viewBox="-110 -90 250 180" aria-hidden="true">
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
      <svg width={height} height={height} viewBox="-110 -110 250 200" aria-hidden="true">
        <DoseUtilityGlyph mode="acid" pipeOd={DOSE_PIPE_OD} />
      </svg>
    );
  }
  return null;
}
