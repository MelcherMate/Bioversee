/**
 * Industrial process-equipment drawings in Bioversee's brushed pipe-metal language.
 *
 *  - <ControlValveGlyph open pipeOd />       pneumatic globe control valve
 *  - <CentrifugalPumpGlyph running pipeOd /> horizontal end-suction pump skid
 *  - <WaterSourceGlyph open flowing pipeOd /> pressurized feed-water supply skid
 *  - <WaterSinkGlyph flowing pipeOd />       air-break drain tundish & grated sump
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
/* Pneumatic globe control valve                                       */
/* ------------------------------------------------------------------ */

export function ControlValveGlyph({
  open,
  position,
  pipeOd = OUTFLOW_PIPE_OD,
}: {
  open: boolean;
  /** Opening 0–100 %; overrides `open` for the stem travel. */
  position?: number;
  pipeOd?: number;
}) {
  const pos01 =
    position !== undefined
      ? Math.min(1, Math.max(0, position / 100))
      : open
        ? 1
        : 0;
  const travel = 12 - 24 * pos01;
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
/* Pressurized feed-water supply station & conical tundish drain sump  */
/* ------------------------------------------------------------------ */

/**Periodic wave path (period = 28 px) for smooth horizontal meniscus sliding. */
function meniscusWavePath(x0: number, y: number, repeats: number): string {
  const segs: string[] = [`M${x0} ${y}`];
  for (let i = 0; i < repeats; i++) {
    const sx = x0 + i * 28;
    segs.push(`Q${sx + 7} ${y - 2.2} ${sx + 14} ${y}T${sx + 28} ${y}`);
  }
  segs.push(`V${y + 4}H${x0}Z`);
  return segs.join("");
}

const SOURCE_WAVE_D = meniscusWavePath(-110, -24.5, 5);
const SINK_WAVE_D = meniscusWavePath(-64, 71, 5);

/** Bolted outlet flange of `WaterSourceGlyph` — plant pipe joins directly here. */
export function WaterSourceFlangeCover({
  pipeOd = OUTFLOW_PIPE_OD,
}: {
  pipeOd?: number;
}) {
  const fh = Math.max(24, pipeOd / 2 + 11);
  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      <rect x={68} y={-fh} width={10} height={fh * 2} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [73, -fh + 5.5],
          [73, 0],
          [73, fh - 5.5],
        ]}
        r={1.8}
      />
    </g>
  );
}

/**
 * Pressurized process feed-water supply skid:
 * sub-floor mains riser → dished-head stainless break/feed tank with panoramic
 * water sight window → rising-stem handwheel isolation valve & bullseye flow
 * spinner → Bourdon pressure gauge → bolted outlet flange at `WATER_SOURCE_OUTLET_DX`
 * where the plant pipe bolts directly on without a stick-out stub seam.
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
  const wheelShift = open ? -5 : 4;
  const manifoldOd = Math.max(28, pipeOd);

  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      <style>{SPIN_STYLE}</style>
      <defs>
        <clipPath id={sightClipId}>
          <rect x={-73} y={-37} width={54} height={62} rx={4.5} />
        </clipPath>
      </defs>

      {/* Sub-floor utility mains riser entering upward beneath the feed tank */}
      <CoaxialStubV x={-46} y={70} h={24} od={22} />
      <path
        d="M-46 88V79M-49.5 82.5L-46 78.5L-42.5 82.5"
        fill="none"
        stroke={C.deep}
        strokeWidth={1.8}
        strokeLinecap="round"
      />
      <rect x={-57} y={70} width={22} height={5} fill={C.dark} />
      <rect x={-64} y={92} width={36} height={8} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [-57, 96],
          [-35, 96],
        ]}
        r={1.7}
      />

      {/* Heavy steel skid baseplate + anchor bolts */}
      <rect x={-94} y={60} width={164} height={10} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [-82, 65],
          [-10, 65],
          [58, 65],
        ]}
        r={2}
      />

      {/* Welded vessel support legs & manifold pedestal */}
      <path d="M-80 42H-66L-63 60H-83Z" fill={C.dark} />
      <path d="M-26 42H-12L-9 60H-29Z" fill={C.dark} />
      <rect x={17} y={20} width={10} height={40} fill={C.dark} />

      {/* Pressurized stainless feed-water tank with torispherical dished heads */}
      <path
        d="M-88 -48C-88 -66 -68 -72 -46 -72C-24 -72 -4 -66 -4 -48V36C-4 52 -24 56 -46 56C-68 56 -88 52 -88 36Z"
        fill={C.metal}
      />
      {/* Brushed cylindrical & dome specular highlights */}
      <rect
        x={-82}
        y={-46}
        width={16}
        height={80}
        rx={7}
        fill={C.core}
        opacity={0.48}
        stroke="none"
      />
      <path
        d="M-72 -58C-62 -66 -30 -66 -20 -58"
        fill="none"
        stroke={C.core}
        strokeWidth={3}
        opacity={0.6}
      />
      {/* Circumferential dished-head weld seams */}
      <path
        d="M-87 -48H-5M-87 36H-5"
        stroke={C.deep}
        strokeOpacity={0.42}
        strokeWidth={1.6}
      />
      {/* Top sanitary breather / relief cap */}
      <rect x={-53} y={-79} width={14} height={7} fill={C.dark} />
      <rect x={-57} y={-85} width={22} height={6} rx={2.5} fill={C.steel} />

      {/* Panoramic recessed borosilicate water level sight window */}
      <rect x={-77} y={-41} width={62} height={70} rx={7} fill={C.dark} />
      <rect x={-73} y={-37} width={54} height={62} rx={4.5} fill="#0f172a" />
      <g clipPath={`url(#${sightClipId})`} stroke="none">
        {/* Generous process-water reservoir column */}
        <rect x={-74} y={-24} width={56} height={50} fill={C.water} />
        <rect
          x={-74}
          y={8}
          width={56}
          height={18}
          fill={C.waterDeep}
          opacity={0.55}
        />
        {/* Smoothly rippling or calm cyan liquid meniscus surface */}
        {flowing ? (
          <path
            className="bv-meniscus-wave"
            d={SOURCE_WAVE_D}
            fill={C.waterCrest}
            opacity={0.94}
          />
        ) : (
          <rect
            x={-74}
            y={-25}
            width={56}
            height={2.5}
            fill={C.waterCrest}
            opacity={0.92}
          />
        )}
        {/* Rising mains supply micro-bubbles — fade smoothly instead of popping */}
        <g
          fill="#e0f2fe"
          style={{
            opacity: flowing ? 1 : 0,
            transition: "opacity 0.28s ease",
          }}
        >
          <circle className="bv-bubble" cx={-56} cy={22} r={2.2} />
          <circle className="bv-bubble-2" cx={-41} cy={23} r={1.8} />
          <circle className="bv-bubble-3" cx={-30} cy={21} r={2} />
        </g>
        {/* Vertical glass sheen */}
        <rect
          x={-70}
          y={-34}
          width={7}
          height={56}
          rx={3.5}
          fill="#ffffff"
          opacity={0.22}
        />
      </g>
      {/* Sight glass graduation ticks */}
      <path
        d="M-26 -25H-21M-26 -13H-21M-26 -1H-21M-26 11H-21"
        stroke="#e2e8f0"
        strokeOpacity={0.62}
        strokeWidth={1.4}
      />

      {/* Coaxial discharge header neck — fully masks connected plant-pipe tipOverlap */}
      <CoaxialStubH x={-4} y={0} w={74} od={manifoldOd} />
      <rect x={-6.5} y={-19} width={5} height={38} rx={1.5} fill={C.dark} />

      {/* Forged inline isolation valve body & bullseye sight-flow indicator */}
      <rect x={6} y={-20} width={32} height={40} rx={5} fill={C.metal} />
      <circle cx={22} cy={0} r={12} fill={C.dark} />
      <circle cx={22} cy={0} r={9} fill="#0f172a" strokeWidth={1.5} />
      {open ? (
        <>
          <circle
            cx={22}
            cy={0}
            r={8}
            fill={C.water}
            opacity={0.88}
            stroke="none"
          />
          <g transform="translate(22 0)">
            <g className={flowing ? "bv-rotor-spin" : undefined}>
              <path
                d="M-5.8 0H5.8M0 -5.8V5.8M-4.1 -4.1L4.1 4.1M-4.1 4.1L4.1 -4.1"
                stroke="#f8fafc"
                strokeWidth={1.7}
                strokeLinecap="round"
              />
              <circle cx={0} cy={0} r={2.6} fill={C.steel} strokeWidth={1.2} />
            </g>
          </g>
        </>
      ) : (
        /* Closed wedge gate visibly blocking the supply throat */
        <g>
          <rect
            x={15.5}
            y={-8}
            width={13}
            height={16}
            rx={1.5}
            fill={C.dark}
            strokeWidth={1.5}
          />
          <path d="M18 -4L26 4M26 -4L18 4" stroke={C.off} strokeWidth={1.8} />
        </g>
      )}

      {/* Stationary lower stem anchored deep inside the gland (never detaches!) */}
      <rect x={19.4} y={-50} width={5.2} height={22} fill={C.steel} />
      {/* Valve bonnet, packing gland & stem travel ticks */}
      <rect x={10} y={-27} width={24} height={7} rx={1.5} fill={C.dark} />
      <rect x={15} y={-36} width={14} height={9} fill={C.metal} />
      <path
        d="M10 -54H14M10 -48H14M10 -42H14"
        stroke={C.deep}
        strokeWidth={1.6}
      />
      {/* Rising upper stem + spoked handwheel (single CSS transform — no double shift) */}
      <g
        style={{
          transform: `translateY(${wheelShift}px)`,
          transition: "transform .32s cubic-bezier(0.22, 1, 0.36, 1)",
        }}
      >
        <rect x={19.4} y={-58} width={5.2} height={18} fill={C.steel} />
        <path
          d="M9 -58L22 -52L35 -58"
          fill="none"
          stroke={C.dark}
          strokeWidth={2.4}
        />
        <rect x={5} y={-64} width={34} height={6.5} rx={3.2} fill={C.dark} />
        <rect
          x={17.5}
          y={-68}
          width={9}
          height={4.5}
          rx={1.5}
          fill={open ? C.on : C.off}
        />
      </g>

      {/* Downstream Bourdon supply pressure gauge & status LED */}
      <rect x={51} y={-31} width={6} height={16} fill={C.dark} />
      <circle cx={54} cy={-44} r={13.5} fill={C.steel} />
      <circle cx={54} cy={-44} r={10} fill="#f8fafc" strokeWidth={1.3} />
      <path
        d="M47.5 -48A8 8 0 0 1 60.5 -48"
        fill="none"
        stroke={C.on}
        strokeOpacity={0.38}
        strokeWidth={2}
      />
      <g transform="translate(54 -44)">
        <g
          style={{
            transform: `rotate(${open ? 44 : -48}deg)`,
            transformOrigin: "0 0",
            transition: "transform .36s cubic-bezier(0.22, 1, 0.36, 1)",
          }}
        >
          <path
            d="M0 0V-7.8"
            stroke={open ? C.on : C.off}
            strokeWidth={2.1}
            strokeLinecap="round"
          />
        </g>
      </g>
      <circle cx={54} cy={-44} r={2} fill={C.deep} stroke="none" />
      <circle
        cx={53}
        cy={7.5}
        r={3.2}
        fill={open ? C.on : C.off}
        strokeWidth={1.4}
      />

      {/* Bolted outlet flange — plant pipe joins flush here */}
      <WaterSourceFlangeCover pipeOd={pipeOd} />
    </g>
  );
}

/**
 * Foremost elements of `WaterSinkGlyph` repainted over the live water path in
 * `PipeFittingNode`: bolted inlet flange, 90° brushed-stainless gooseneck elbow,
 * discharge nozzle collar, impact splash inside the funnel mouth, and the front
 * 3D conical stainless shell of the tundish funnel (so the falling water jet
 * visibly plunges *into* the dark oval funnel mouth).
 */
export function WaterSinkForegroundCover({
  pipeOd = OUTFLOW_PIPE_OD,
  flowing = false,
}: {
  pipeOd?: number;
  flowing?: boolean;
}) {
  const fh = Math.max(24, pipeOd / 2 + 11);
  const nw = pipeOd + 10;
  const collarHalf = pipeOd / 2 + 2.8;
  const elbowD = `M${WATER_SINK_FLANGE_X + 10} 0H${WATER_SINK_BEND_START_X}A${WATER_SINK_BEND_R} ${WATER_SINK_BEND_R} 0 0 1 ${WATER_SINK_SPOUT_X} ${WATER_SINK_BEND_R}`;

  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      {/* Forged 90° downturned gooseneck drain elbow + tangent weld collar */}
      <CoaxialCurve d={elbowD} od={pipeOd} />
      <rect
        x={WATER_SINK_BEND_START_X - 3.5}
        y={-collarHalf}
        width={4}
        height={collarHalf * 2}
        rx={1.1}
        fill={C.dark}
        strokeWidth={1.4}
      />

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

      {/* Machined downturned discharge nozzle collar */}
      <rect
        x={WATER_SINK_SPOUT_X - nw / 2}
        y={WATER_SINK_SPOUT_TIP_Y - 6}
        width={nw}
        height={6.5}
        rx={2}
        fill={C.dark}
      />
      <Bolts
        pts={[
          [WATER_SINK_SPOUT_X - nw / 2 + 4, WATER_SINK_SPOUT_TIP_Y - 2.75],
          [WATER_SINK_SPOUT_X + nw / 2 - 4, WATER_SINK_SPOUT_TIP_Y - 2.75],
        ]}
        r={1.5}
      />

      {/* Impact splash ring & droplets inside the open oval funnel mouth */}
      {flowing ? (
        <g stroke="none">
          <g transform={`translate(${WATER_SINK_SPOUT_X} ${WATER_SINK_FUNNEL_Y + 0.8})`}>
            <ellipse
              className="bv-sump-ripple"
              cx={0}
              cy={0}
              rx={13}
              ry={2.2}
              fill={C.waterCrest}
            />
          </g>
          <circle
            cx={WATER_SINK_SPOUT_X - 10}
            cy={WATER_SINK_FUNNEL_Y - 4.5}
            r={1.9}
            fill={C.waterCrest}
          />
          <circle
            cx={WATER_SINK_SPOUT_X + 10.5}
            cy={WATER_SINK_FUNNEL_Y - 4}
            r={1.7}
            fill={C.waterCrest}
          />
        </g>
      ) : null}

      {/* Front 3D conical stainless shell of the tundish funnel (occludes jet below rim) */}
      <path
        d={`M-38 ${WATER_SINK_FUNNEL_Y}A44 6.8 0 0 0 50 ${WATER_SINK_FUNNEL_Y}L22 53.5H-10Z`}
        fill={C.metal}
      />
      <path
        d="M-28 40.6Q-17 42.4 -6 43L-1 52.5H-8.5Z"
        fill={C.core}
        opacity={0.55}
        stroke="none"
      />
      <path
        d={`M-38 ${WATER_SINK_FUNNEL_Y}A44 6.8 0 0 0 50 ${WATER_SINK_FUNNEL_Y}`}
        fill="none"
        stroke={C.dark}
        strokeWidth={3.2}
      />
      <path
        d={`M-38 ${WATER_SINK_FUNNEL_Y}A44 6.8 0 0 0 50 ${WATER_SINK_FUNNEL_Y}`}
        fill="none"
        stroke={C.line}
        strokeWidth={1.5}
      />

      {/* Bolted funnel-to-sump throat collar */}
      <rect x={-14} y={52.5} width={40} height={6} rx={1.8} fill={C.dark} />
      <Bolts
        pts={[
          [-8, 55.5],
          [20, 55.5],
        ]}
        r={1.6}
      />
    </g>
  );
}

/**
 * Sanitary air-break conical drain tundish & grounded effluent sump receiver:
 * bolted inlet flange at `WATER_SINK_INLET_DX` → 90° downturned brushed-stainless
 * gooseneck spout → open air-break water drop → sculpted 3D conical stainless
 * drain funnel → cylindrical stainless sump trap pot with borosilicate sight
 * glass & flow indicator → bolted floor curb & sub-floor sewer drop (`↓`).
 */
export function WaterSinkGlyph({
  pipeOd = OUTFLOW_PIPE_OD,
  flowing = false,
  previewFlow = false,
}: {
  pipeOd?: number;
  flowing?: boolean;
  /** Static jet shown in compact Device Library preview tiles. */
  previewFlow?: boolean;
}) {
  const sumpClipId = `bv-wk-sump-${useId().replace(/:/g, "")}`;
  const active = flowing || previewFlow;
  const previewJetW = Math.max(8, pipeOd * 0.44);

  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      <style>{SPIN_STYLE}</style>
      <defs>
        <clipPath id={sumpClipId}>
          <rect x={-29} y={64.5} width={56} height={19} rx={3.5} />
        </clipPath>
      </defs>

      {/* Sub-floor sewer trap discharge drop pipe & bolted floor flange */}
      <CoaxialStubV x={6} y={97} h={17} od={22} />
      <path
        d="M6 103V110.5M2.8 107.3L6 111L9.2 107.3"
        fill="none"
        stroke={C.deep}
        strokeWidth={1.8}
        strokeLinecap="round"
      />
      <rect x={-5} y={97} width={22} height={4} fill={C.dark} />
      <rect x={-12} y={112.5} width={36} height={6.5} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [-5, 115.75],
          [17, 115.75],
        ]}
        r={1.7}
      />

      {/* Heavy bolted floor curb plate */}
      <rect x={-52} y={89.5} width={116} height={8.5} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [-42, 93.75],
          [54, 93.75],
        ]}
        r={1.9}
      />

      {/* Top-right sump shoulder air-vent breather cap */}
      <rect x={36} y={54} width={10} height={4.5} fill={C.dark} />
      <rect x={34} y={50} width={14} height={4.2} rx={1.8} fill={C.steel} />

      {/* Symmetrical grounded stainless cylindrical sump trap pot */}
      <rect x={-42} y={58} width={96} height={32} rx={8} fill={C.metal} />
      <rect
        x={-37}
        y={61}
        width={11}
        height={26}
        rx={4}
        fill={C.core}
        opacity={0.48}
        stroke="none"
      />

      {/* Integrated flow sensor bezel & status LED on sump face */}
      <circle cx={41.5} cy={74} r={6.5} fill={C.dark} strokeWidth={1.6} />
      <circle
        cx={41.5}
        cy={74}
        r={3.3}
        fill={active ? C.on : C.idle}
        strokeWidth={1.3}
      />

      {/* Borosilicate sump sight window with smooth water rise & meniscus wave */}
      <rect x={-32} y={62} width={62} height={24} rx={5.5} fill={C.dark} />
      <rect x={-29} y={64.5} width={56} height={19} rx={3.5} fill="#0f172a" />
      <g clipPath={`url(#${sumpClipId})`} stroke="none">
        <g
          style={{
            transform: `translateY(${active ? -3.5 : 0}px)`,
            transition: "transform 0.38s ease",
          }}
        >
          <rect x={-31} y={72} width={60} height={18} fill={C.water} />
          <rect
            x={-31}
            y={79}
            width={60}
            height={11}
            fill={C.waterDeep}
            opacity={0.58}
          />
          {flowing ? (
            <path
              className="bv-meniscus-wave"
              d={SINK_WAVE_D}
              fill={C.waterCrest}
              opacity={0.94}
            />
          ) : (
            <rect
              x={-31}
              y={71}
              width={60}
              height={2.2}
              fill={C.waterCrest}
              opacity={0.92}
            />
          )}
        </g>
        <rect
          x={-27}
          y={66}
          width={6}
          height={16}
          rx={2.5}
          fill="#ffffff"
          opacity={0.18}
        />
      </g>
      <path
        d="M20 69H24M20 74.5H24M20 80H24"
        stroke="#e2e8f0"
        strokeOpacity={0.58}
        strokeWidth={1.3}
      />

      {/* Rear rim & dark open mouth of the 3D conical stainless tundish funnel */}
      <ellipse
        cx={WATER_SINK_SPOUT_X}
        cy={WATER_SINK_FUNNEL_Y}
        rx={44}
        ry={6.8}
        fill={C.dark}
      />
      <ellipse
        cx={WATER_SINK_SPOUT_X}
        cy={WATER_SINK_FUNNEL_Y + 0.4}
        rx={39.5}
        ry={4.8}
        fill="#0f172a"
        stroke="none"
      />

      {/* Library-tile preview jet plunging into the open oval funnel mouth */}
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

      {/* Foremost elbow, inlet flange, nozzle collar, splash & front funnel cone */}
      <WaterSinkForegroundCover pipeOd={pipeOd} flowing={active} />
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
 * pipes join straight onto its flanges — return inlet on the left flange face
 * (HEAT_EXCHANGER_INLET_DX), supply outlet on the right (HEAT_EXCHANGER_OUTLET_DX).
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

      {/* Welded support feet for HX frame and circulation pump */}
      <rect x={-58} y={42} width={9} height={14} fill={C.dark} />
      <rect x={-9} y={42} width={9} height={14} fill={C.dark} />
      <path d="M20 20H40L44 56H16Z" fill={C.dark} />

      {/* Internal suction bridge HX → pump volute */}
      <VesselPipeStubH x={0} y={0} w={10} od={pipeOd} wallPad={3} />

      {/* Left-center: Plate-and-frame heat exchanger */}
      <rect x={-51} y={-38} width={43} height={76} fill={C.metal} />
      <rect
        x={-49}
        y={-34}
        width={39}
        height={9}
        fill={C.core}
        opacity={0.44}
        stroke="none"
      />
      <path
        d="M-43 -37V37M-36 -37V37M-22 -37V37M-15 -37V37"
        stroke={C.deep}
        strokeOpacity={0.45}
        strokeWidth={1.6}
      />
      {/* Thermal fluid sight channel glowing warm crimson / cold cyan */}
      <rect
        x={-32.5}
        y={-25}
        width={7}
        height={50}
        rx={3.5}
        fill={fluid}
        opacity={active ? 0.95 : 0.42}
        stroke="none"
      />
      {/* Front & rear HX compression plates */}
      <rect x={-59} y={-42} width={8} height={86} rx={2} fill={C.dark} />
      <rect x={-8} y={-42} width={8} height={86} rx={2} fill={C.dark} />

      {/* Top TCU digital temperature controller head */}
      <rect x={-46} y={-58} width={34} height={16} rx={3} fill={C.metal} />
      <rect
        x={-42}
        y={-54}
        width={17}
        height={8}
        rx={1.5}
        fill="#0f172a"
        stroke="none"
      />
      <circle cx={-18} cy={-50} r={3.2} fill={active ? fluid : C.idle} stroke="none" />

      {/* Right-center: Finned vertical motor + centrifugal jacket circulation pump */}
      <rect x={17} y={-60} width={26} height={6} rx={2} fill={C.dark} />
      <rect x={14} y={-54} width={32} height={30} rx={4} fill={C.metal} />
      <path
        d="M19 -47H41M19 -40H41M19 -33H41"
        stroke={C.deep}
        strokeOpacity={0.55}
        strokeWidth={1.7}
      />
      <rect x={23} y={-24} width={14} height={8} fill={C.dark} />

      {/* Cast centrifugal volute casing on y = 0 centerline */}
      <path
        d="M30 -23C43 -23 52 -14 53 -9H54V9H53C52 14 43 23 30 23C17 23 7 13 7 0C7 -13 17 -23 30 -23Z"
        fill={C.metal}
      />
      <circle
        cx={30}
        cy={0}
        r={15.5}
        fill="none"
        stroke={C.core}
        strokeWidth={3}
        opacity={0.48}
      />
      <circle cx={30} cy={0} r={9.5} fill={C.dark} />
      <g transform="translate(30 0)">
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

      {/* Bolted return & supply flanges */}
      <rect x={-68} y={-19} width={9} height={38} rx={2} fill={C.dark} />
      <rect x={53} y={-19} width={9} height={38} rx={2} fill={C.dark} />
      <Bolts
        pts={[
          [-63.5, -13],
          [-63.5, 13],
          [57.5, -13],
          [57.5, 13],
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

export type DoseUtilityMode = "idle" | "acid" | "base";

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
  paint: "acid" | "base" | null;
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
  pipeOd: _pipeOd = DOSE_PIPE_OD,
  flow,
}: {
  mode?: DoseUtilityMode;
  pipeOd?: number;
  flow?: DoseUtilityFlow;
}) {
  const active = mode !== "idle";
  const paint =
    flow?.paint ?? (mode === "acid" || mode === "base" ? mode : null);
  const discharge =
    paint === "acid" ? C.acid : paint === "base" ? C.base : C.idle;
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
  const activeTube = paint === "acid" ? acidTube : paint === "base" ? baseTube : null;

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
  const flangeH = Math.max(40, pipeOd + 16);
  const fh = flangeH / 2;
  const flangeW = Math.max(40, pipeOd + 16);
  const fw = flangeW / 2;
  const membraneFill = fouled ? "#eab308" : "#f8fafc";

  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      {/* Feed (left), Permeate (right), Retentate recirculation (top) */}
      <CoaxialStubH x={-EQUIPMENT_HALF} y={0} w={56} od={pipeOd} />
      <CoaxialStubH x={64} y={0} w={56} od={pipeOd} />
      <CoaxialStubV x={0} y={-EQUIPMENT_HALF} h={52} od={pipeOd} />

      {/* Port flanges */}
      <rect x={-72} y={-fh} width={10} height={flangeH} rx={2} fill={C.dark} />
      <rect x={62} y={-fh} width={10} height={flangeH} rx={2} fill={C.dark} />
      <rect x={-fw} y={-76} width={flangeW} height={10} rx={2} fill={C.dark} />

      {/* Stainless / acrylic cross-flow module frame */}
      <rect x={-62} y={-66} width={124} height={132} rx={10} fill={C.metal} />
      <rect x={-52} y={-56} width={104} height={112} rx={6} fill="#0f172a" />

      {/* Feed / retentate chamber (left) vs Permeate chamber (right) */}
      <rect
        x={-50}
        y={-54}
        width={44}
        height={108}
        rx={4}
        fill={C.water}
        opacity={0.85}
        stroke="none"
      />
      <rect
        x={6}
        y={-54}
        width={44}
        height={108}
        rx={4}
        fill="#38bdf8"
        opacity={open ? 0.78 : 0.28}
        stroke="none"
      />

      {/* Membrane barrier + optional immobilized photocatalyst layer */}
      <rect
        x={-6}
        y={-54}
        width={12}
        height={108}
        rx={2}
        fill={membraneFill}
        strokeWidth={1.6}
      />
      {catalyzed ? (
        <rect
          x={-6}
          y={-54}
          width={4.5}
          height={108}
          fill="#a855f7"
          opacity={0.78}
          stroke="none"
        />
      ) : null}

      {/* Permeation direction chevrons across membrane */}
      {open ? (
        <g fill="none" stroke="#e0f2fe" strokeWidth={2} strokeLinecap="round">
          <path d="M-16 -24 H16 M11 -28 L17 -24 L11 -20" />
          <path d="M-16 0 H16 M11 -4 L17 0 L11 4" />
          <path d="M-16 24 H16 M11 20 L17 24 L11 28" />
        </g>
      ) : null}

      {/* Glass specular highlight */}
      <rect
        x={-48}
        y={-52}
        width={14}
        height={104}
        rx={3}
        fill="#ffffff"
        opacity={0.14}
        stroke="none"
      />

      {/* Bottom clamping tie-rod & status / TMP indicator */}
      <rect x={-48} y={66} width={96} height={10} rx={2.5} fill={C.dark} />
      <Bolts
        pts={[
          [-55, -58],
          [55, -58],
          [-55, 58],
          [55, 58],
        ]}
        r={2.2}
      />
      <circle
        cx={34}
        cy={-40}
        r={5.5}
        fill={fouled ? C.off : open ? C.on : C.idle}
        strokeWidth={1.4}
      />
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
      <svg width={height} height={height} viewBox="-102 -92 188 200" aria-hidden="true">
        <WaterSourceGlyph open={true} pipeOd={28} />
      </svg>
    );
  }
  if (kind === "water_sink") {
    return (
      <svg width={height} height={height} viewBox="-74 -34 148 160" aria-hidden="true">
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
  if (kind === "membrane_cell") {
    return (
      <svg width={height} height={height} viewBox="-126 -126 252 252" aria-hidden="true">
        <MembraneCellGlyph open={true} pipeOd={28} />
      </svg>
    );
  }
  return null;
}
