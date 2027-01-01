import {
  memo,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import type {
  BioreactorEquipment,
  BioreactorGeometry,
  BioreactorPiping,
  FluidMotionFactors,
  VesselShapeId,
} from "../../lib/bioreactorGeometry";
import {
  defaultBioreactorGeometry,
  defaultEquipment,
  defaultPiping,
} from "../../lib/bioreactorGeometry";
import {
  AIR_PIPE_OD,
  DOSE_NOZZLE_PATH_LENGTH,
  DOSE_PIPE_OD,
  DOSE_PIPE_SPEED,
  DOSE_PLANT_EDGE_MS,
  DOSE_SKID_LEAD_MS,
  DOSE_VESSEL_ARRIVAL_MS,
  THERMAL_FLOW_CYCLE,
  THERMAL_FLOW_CYCLE_SECONDS,
  THERMAL_FLOW_DASH,
  THERMAL_FLOW_DASH_COLOR,
  THERMAL_FLOW_DASH_WIDTH,
  THERMAL_FLOW_GAP,
  THERMAL_TIP_OVERLAP,
  thermalFlowDashDelayMs,
} from "../../lib/pipeMedia";
import {
  defaultPorts,
  equipmentFlagsFromPorts,
  type ReactorPorts,
} from "../../lib/reactorPorts";
import {
  thermalFieldColorAt,
  thermalFieldColorStops,
  type ThermalLoopField,
} from "../../lib/thermalLoopColor";
import { APPLE_DEPTH_COLORS } from "../pressure-vessel/apple-depth-style";
import { VESSEL_MAX_FILL_UNITS } from "../pressure-vessel/constants";
import { PIPE_FILL, PIPE_METAL, PIPE_OD } from "../pressure-vessel/pipe-style";
import type { DrainVisualState } from "../pressure-vessel/useDrainAnimation";
import type { InletFillVisualState } from "../pressure-vessel/useInletFillAnimation";
import { useSpringFillUnits } from "../pressure-vessel/useSpringFillUnits";
import { VesselWaterBody } from "../pressure-vessel/VesselWaterBody";
import "./Bioreactor.css";
import {
  layoutCssVars,
  layoutFromGeometry,
  LID_PORT_FLANGE_H,
  LID_PORT_FLANGE_W,
  LID_PORT_SLEEVE_W,
  lidPortFlangeY,
  OUTFLOW_WATER_WIDTH,
  type BioreactorLayout,
  type RoundedChamberBox,
  type VesselPipeRun,
} from "./bioreactorLayout";
import LidPorts, { LidPortsSubmerged } from "./LidPorts";
import { StirredBubbleField } from "./StirredBubbleField";

export type JacketMode = "idle" | "warm" | "cold";
export type DoseMode = "idle" | "acid" | "base" | "coagulant" | "polymer";

/** Bioreactor impeller speed range (matches web + iOS controls). */
export const ROTOR_MAX_RPM = 300;

type BioreactorCardProps = {
  rotorVal?: number;
  aeratorVal?: number;
  /** Tank level in vessel fill units (same scale as pressure vessel). */
  fillUnits?: number;
  inletFill?: InletFillVisualState;
  drainAnim?: DrainVisualState;
  jacketMode?: JacketMode;
  doseMode?: DoseMode;
  /**
   * When plant pipes feed the jacket / dose ports, delay the vessel-side
   * slug so liquid appears to arrive from the utility source first.
   */
  jacketAwaitExternal?: boolean;
  doseAwaitExternal?: boolean;
  airAwaitExternal?: boolean;
  /** Shared HX→jacket loop convective temperature field from the plant blueprint. */
  jacketTempField?: ThermalLoopField | null;
  jacketLoopSpan?: { start01: number; end01: number } | null;
  /** Optional fittings; omitted keys default to enabled. */
  equipment?: Partial<BioreactorEquipment>;
  /** Wave + bubble motion scales vs water (from fluid config). */
  fluidMotion?: FluidMotionFactors;
  geometry?: BioreactorGeometry;
  /** Vessel silhouette preset from device config. */
  vesselShape?: VesselShapeId;
  /** Inlet / outlet pipe directions from device config. */
  piping?: BioreactorPiping;
  /** Probe lamps flash red while uncovered. */
  /** Lid ports and what sits in them (defaults to the standard set). */
  ports?: ReactorPorts;
  /** Port highlighted while it is being set up. */
  activePort?: number | null;
  /** Show N1, N2… under the lid nozzles (setup preview). */
  portNumbers?: boolean;
  /** Hover tooltips on the lid sensors (plant view option). */
  portTooltips?: boolean;
  sensorAlarms?: {
    temperature?: boolean;
    ph?: boolean;
  };
  translateX: number;
  translateY: number;
  scale: number;
  onMouseDown: (event: React.MouseEvent) => void;
};

/** Same solid pipe-water stroke as pressure-vessel runs. */
const JACKET_WATER_WIDTH = PIPE_OD - 6;
/** Nominal centerline length for dash mapping (matches pathLength). */
const JACKET_FLOW_PATH_LENGTH = 1280;
/** Warm / cold ends of the jacket temperature color scale. */
const JACKET_WATER_WARM = "#e11d48";
const JACKET_WATER_COLD: string = APPLE_DEPTH_COLORS.cyan;
/** Local vessel-only color travel when no plant HX loop wave is provided. */
const JACKET_COLOR_BLEND_SECONDS = 7.5;

/**
 * Pipe fill/clear speed — finish the vessel U in about one plant-edge beat so
 * jacket liquid does not lag far behind the already-full plant stubs.
 */
const JACKET_PIPE_WATER_SPEED = JACKET_FLOW_PATH_LENGTH / 0.95;

function hexToRgb(hex: string) {
  const h = hex.replace("#", "");
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  };
}

function lerpHex(from: string, to: string, t: number) {
  const a = hexToRgb(from);
  const b = hexToRgb(to);
  const u = Math.min(1, Math.max(0, t));
  const r = Math.round(a.r + (b.r - a.r) * u);
  const g = Math.round(a.g + (b.g - a.g) * u);
  const bl = Math.round(a.b + (b.b - a.b) * u);
  return `#${[r, g, bl].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

type JacketWaterBlend = {
  fromColor: string;
  toColor: string;
  /** 0 → 1 along the jacket path with the flow; 1 = settled on toColor. */
  progress: number;
};

/**
 * Standalone vessel fallback: warm ↔ cold travels along the jacket path
 * (inlet → U → outlet). Plant blueprint prefers the shared HX loop wave.
 */
function useJacketWaterBlend(mode: JacketMode): JacketWaterBlend {
  const [blend, setBlend] = useState<JacketWaterBlend>({
    fromColor: JACKET_WATER_COLD,
    toColor: JACKET_WATER_COLD,
    progress: 1,
  });
  const fromRef = useRef<string>(JACKET_WATER_COLD);
  const toRef = useRef<string>(JACKET_WATER_COLD);
  const progressRef = useRef(1);
  const prevActiveRef = useRef<"warm" | "cold" | null>(null);

  useEffect(() => {
    if (mode !== "warm" && mode !== "cold") return;

    const next = mode === "warm" ? JACKET_WATER_WARM : JACKET_WATER_COLD;
    const prev = prevActiveRef.current;
    prevActiveRef.current = mode;

    if (prev && prev !== mode) {
      const mid =
        progressRef.current < 1
          ? lerpHex(fromRef.current, toRef.current, progressRef.current)
          : toRef.current;
      fromRef.current = mid;
      toRef.current = next;
      progressRef.current = 0;
      setBlend({ fromColor: mid, toColor: next, progress: 0 });
      return;
    }

    if (!prev) {
      fromRef.current = next;
      toRef.current = next;
      progressRef.current = 1;
      setBlend({ fromColor: next, toColor: next, progress: 1 });
    }
  }, [mode]);

  useEffect(() => {
    let frame = 0;
    let lastTime = 0;

    const tick = (now: number) => {
      if (!lastTime) lastTime = now;
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      if (progressRef.current < 1) {
        progressRef.current = Math.min(
          1,
          progressRef.current + dt / JACKET_COLOR_BLEND_SECONDS,
        );
        setBlend({
          fromColor: fromRef.current,
          toColor: toRef.current,
          progress: progressRef.current,
        });
      }

      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  return blend;
}

type VesselBox = BioreactorLayout["vessel"];

function jacketRadii(vessel: VesselBox, jacketThick: number) {
  const inner = {
    left: vessel.left,
    right: vessel.right,
    bottom: vessel.bottom,
    r: vessel.radius,
    leftCx: vessel.left + vessel.radius,
    rightCx: vessel.right - vessel.radius,
    cy: vessel.bottom - vessel.radius,
  };
  const outer = {
    left: vessel.left - jacketThick,
    right: vessel.right + jacketThick,
    bottom: vessel.bottom + jacketThick,
    r: vessel.radius + jacketThick,
    leftCx: inner.leftCx,
    rightCx: inner.rightCx,
    cy: inner.cy,
  };
  return { inner, outer };
}

/**
 * One seamless centerline: left inlet → jacket U → right outlet.
 */
function buildJacketPipePath(
  vessel: VesselBox,
  jacketThick: number,
  pipeY: number,
  pathEndX: number,
  pathStartX: number,
): string {
  const { inner, outer } = jacketRadii(vessel, jacketThick);
  const midLeft = (inner.left + outer.left) / 2;
  const midRight = (inner.right + outer.right) / 2;
  const midR = (inner.r + outer.r) / 2;
  const midBottom = (inner.bottom + outer.bottom) / 2;

  return [
    `M ${pathStartX} ${pipeY}`,
    `L ${midLeft} ${pipeY}`,
    `L ${midLeft} ${inner.cy}`,
    `A ${midR} ${midR} 0 0 0 ${inner.leftCx} ${midBottom}`,
    `L ${inner.rightCx} ${midBottom}`,
    `A ${midR} ${midR} 0 0 0 ${midRight} ${inner.cy}`,
    `L ${midRight} ${pipeY}`,
    `L ${pathEndX} ${pipeY}`,
  ].join(" ");
}

/**
 * Pressure-vessel-style pipe water: solid slug with head advancing on pump-on
 * and tail clearing on pump-off (traveling flush into the vessel).
 *
 * Quick re-triggers finish the current flush before a new fill starts so
 * successive pulses cannot stack corrupt head/tail state.
 */
function usePipeSlug(active: boolean, pathLength: number, speed: number) {
  const [tail, setTail] = useState(0);
  const [head, setHead] = useState(() => (active ? pathLength : 0));
  const phaseRef = useRef<"idle" | "advance" | "steady" | "retreat">(
    active ? "steady" : "idle",
  );
  const tailRef = useRef(0);
  const headRef = useRef(active ? pathLength : 0);
  const activeRef = useRef(active);
  const pathLenRef = useRef(pathLength);
  const speedRef = useRef(speed);
  const pendingOnRef = useRef(false);
  activeRef.current = active;
  pathLenRef.current = pathLength;
  speedRef.current = speed;

  useEffect(() => {
    let frame = 0;
    let lastTime = 0;

    const tick = (now: number) => {
      if (!lastTime) lastTime = now;
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      const on = activeRef.current;
      let phase = phaseRef.current;
      const pathEnd = pathLenRef.current;
      const spd = speedRef.current;

      if (on) pendingOnRef.current = true;
      if (!on && phase !== "retreat" && phase !== "idle") {
        pendingOnRef.current = false;
      }

      if (phase === "idle" && (on || pendingOnRef.current)) {
        pendingOnRef.current = false;
        if (on) {
          phase = "advance";
          tailRef.current = 0;
          headRef.current = 0;
        }
      }

      switch (phase) {
        case "advance": {
          tailRef.current = 0;
          if (on) {
            headRef.current = Math.min(pathEnd, headRef.current + spd * dt);
            if (headRef.current >= pathEnd - 0.5) {
              headRef.current = pathEnd;
              phase = "steady";
            }
          } else {
            phase = "retreat";
          }
          break;
        }
        case "steady": {
          tailRef.current = 0;
          headRef.current = pathEnd;
          if (!on) phase = "retreat";
          break;
        }
        case "retreat": {
          // Always finish ejecting; a new on waits until idle then advances.
          const slug = Math.max(0, headRef.current - tailRef.current);
          if (headRef.current < pathEnd - 0.5) {
            headRef.current = Math.min(pathEnd, headRef.current + spd * dt);
            tailRef.current = Math.max(0, headRef.current - slug);
          } else {
            headRef.current = pathEnd;
            tailRef.current = Math.min(
              headRef.current,
              tailRef.current + spd * dt,
            );
          }
          if (tailRef.current >= headRef.current - 0.5) {
            tailRef.current = 0;
            headRef.current = 0;
            phase = "idle";
            if (on || pendingOnRef.current) {
              pendingOnRef.current = false;
              if (on) {
                phase = "advance";
              }
            }
          }
          break;
        }
        default:
          break;
      }

      phaseRef.current = phase;
      setTail(tailRef.current);
      setHead(headRef.current);
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  return { tail, head };
}

/**
 * Hold vessel utility fill until plant pipes have had time to deliver.
 *
 * Pulse rules (keeps lid nozzle aligned with skid → plant):
 * - Open only after fillDelay from the duty edge that armed it.
 * - A timed pulse never upgrades to “sustained full” just because duty is on
 *   again when it opens (that was desyncing the inlet from an empty skid).
 * - When a pulse window ends while duty is still on, close and re-arm after
 *   one plant-edge delay so the next fill waits for the current plant slug.
 */
function useDelayedActive(
  active: boolean,
  enabled: boolean,
  fillDelayMs: number,
  drainDelayMs = 0,
  deliverPulse = false,
): boolean {
  const [ready, setReady] = useState(() => active && !enabled);
  const activeRef = useRef(active);
  activeRef.current = active;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const fillDelayRef = useRef(fillDelayMs);
  fillDelayRef.current = fillDelayMs;
  const drainDelayRef = useRef(drainDelayMs);
  drainDelayRef.current = drainDelayMs;
  const deliverPulseRef = useRef(deliverPulse);
  deliverPulseRef.current = deliverPulse;

  const readyRef = useRef(ready);
  readyRef.current = ready;
  const prevActiveRef = useRef(active);
  const onAtRef = useRef(0);
  const openAtRef = useRef(0);
  /** >0 ⇒ pulse burst with timed close; 0 ⇒ sustained open. */
  const closeAtRef = useRef(0);
  const drainAtRef = useRef(0);
  /** Duty edge that armed the current openAt (for sustained vs pulse). */
  const armedOnAtRef = useRef(0);

  const pulseFeedMs = (onDurSec: number) =>
    Math.max(
      80,
      Math.min(
        DOSE_NOZZLE_PATH_LENGTH / DOSE_PIPE_SPEED,
        Math.max(onDurSec, 0.05),
      ) * 1000,
    );

  useEffect(() => {
    if (!enabledRef.current) {
      openAtRef.current = 0;
      closeAtRef.current = 0;
      drainAtRef.current = 0;
      armedOnAtRef.current = 0;
      setReady(activeRef.current);
      readyRef.current = activeRef.current;
      prevActiveRef.current = activeRef.current;
      return;
    }

    // Treat enable-with-duty-already-on as a rising edge (mount / awaitExternal).
    prevActiveRef.current = false;

    let frame = 0;
    const tick = (now: number) => {
      const on = activeRef.current;
      const prev = prevActiveRef.current;
      prevActiveRef.current = on;
      const fillDelay = fillDelayRef.current;
      const drainDelay = drainDelayRef.current;
      const pulse = deliverPulseRef.current;

      if (on && !prev) {
        onAtRef.current = now;
        drainAtRef.current = 0;
        if (readyRef.current) {
          // Already delivering — keep closeAt so off can extend a pulse burst.
        } else if (
          openAtRef.current > now &&
          openAtRef.current <= now + fillDelay
        ) {
          // A prior pulse is still in transit in the plant — keep its arrival.
        } else {
          // Fresh cycle: arm arrival from this on edge.
          openAtRef.current = now + fillDelay;
          closeAtRef.current = 0;
          armedOnAtRef.current = now;
        }
      }

      // Duty already on but never armed (no rising edge) — still schedule open.
      if (
        on &&
        !readyRef.current &&
        openAtRef.current <= 0 &&
        closeAtRef.current <= 0 &&
        drainAtRef.current <= 0
      ) {
        onAtRef.current = onAtRef.current || now;
        openAtRef.current = now + fillDelay;
        closeAtRef.current = 0;
        armedOnAtRef.current = now;
      }

      if (!on && prev) {
        const onDurSec = Math.max(
          0.05,
          (now - (onAtRef.current || now)) / 1000,
        );
        const feedMs = pulseFeedMs(onDurSec);
        // Time for the plant slug to finish reaching the lid after this off.
        const plantFilledSec = Math.max(0, onDurSec - DOSE_SKID_LEAD_MS / 1000);
        const plantRemainMs = Math.max(
          0,
          DOSE_PLANT_EDGE_MS - plantFilledSec * 1000,
        );

        if (readyRef.current) {
          if (closeAtRef.current > 0) {
            closeAtRef.current = Math.max(closeAtRef.current, now) + feedMs;
          } else if (drainDelay > 0) {
            drainAtRef.current = now + drainDelay;
          } else {
            readyRef.current = false;
            setReady(false);
          }
        } else if (pulse) {
          // Open when the plant bolus arrives, not after a full skid+edge from on.
          const arrival = now + plantRemainMs;
          if (!openAtRef.current || openAtRef.current > arrival) {
            openAtRef.current = arrival;
          }
          armedOnAtRef.current = onAtRef.current || now - onDurSec * 1000;
          const base = Math.max(closeAtRef.current, openAtRef.current);
          closeAtRef.current = base + feedMs + Math.min(feedMs, plantRemainMs);
        } else {
          openAtRef.current = 0;
          closeAtRef.current = 0;
        }
        onAtRef.current = 0;
      }

      if (
        !readyRef.current &&
        openAtRef.current > 0 &&
        now >= openAtRef.current
      ) {
        openAtRef.current = 0;
        readyRef.current = true;
        setReady(true);
        // Sustained only if duty is still the same continuous on that armed
        // this open and no pulse close was queued.
        if (on && closeAtRef.current <= 0 && armedOnAtRef.current > 0) {
          closeAtRef.current = 0;
        }
      }

      if (
        readyRef.current &&
        drainAtRef.current > 0 &&
        now >= drainAtRef.current
      ) {
        drainAtRef.current = 0;
        closeAtRef.current = 0;
        openAtRef.current = 0;
        readyRef.current = false;
        setReady(false);
      }

      if (
        readyRef.current &&
        closeAtRef.current > 0 &&
        now >= closeAtRef.current
      ) {
        closeAtRef.current = 0;
        if (on) {
          // Pulse finished but duty still on — re-arm after one plant edge so
          // the inlet does not stay full while the skid is still catching up.
          readyRef.current = false;
          setReady(false);
          openAtRef.current = now + DOSE_PLANT_EDGE_MS;
          armedOnAtRef.current = now;
          closeAtRef.current = 0;
        } else {
          openAtRef.current = 0;
          readyRef.current = false;
          setReady(false);
        }
      }

      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) {
      setReady(active);
      readyRef.current = active;
    }
  }, [enabled, active]);

  return ready;
}

type ThermalJacketProps = {
  mode: JacketMode;
  layout: Pick<
    BioreactorLayout,
    "vessel" | "jacketThick" | "jacketPipeY" | "jacketSvg"
  >;
  awaitExternal?: boolean;
  /** Shared plant loop temperature field (HX outlet → around → return). */
  tempField?: ThermalLoopField | null;
  /** This vessel U's station on the shared loop (0→1). */
  loopSpan?: { start01: number; end01: number } | null;
};

/** Yellow industrial TX with green status lamp in a black box — for pipe flowmeters. */
function PipeFlowmeter({
  x,
  y,
  pipeOd,
  lit = true,
  rotate = 0,
}: {
  x: number;
  y: number;
  pipeOd: number;
  lit?: boolean;
  /** Degrees; 90 mounts the meter on a vertical run with the head to the right. */
  rotate?: number;
}) {
  const headY = -pipeOd / 2 - 34;
  // Leave the liquid bore open so the clamp never bisects the stream / dashes.
  const boreHalf = Math.max(3, (pipeOd - 6) / 2 + 0.5);
  const jawOuter = pipeOd / 2 + 2;
  const jawHeight = Math.max(2.5, jawOuter - boreHalf);
  return (
    <g
      className="br-flowmeter"
      transform={`translate(${x}, ${y})${rotate ? ` rotate(${rotate})` : ""}`}
    >
      {/* Top / bottom saddle clamps — gap matches the water stroke. */}
      <rect
        x={-7}
        y={-jawOuter}
        width={14}
        height={jawHeight}
        rx={2}
        fill={PIPE_FILL}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.2}
      />
      <rect
        x={-7}
        y={boreHalf}
        width={14}
        height={jawHeight}
        rx={2}
        fill={PIPE_FILL}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.2}
      />
      <rect
        x={-4}
        y={-pipeOd / 2 - 16}
        width={8}
        height={14}
        rx={1}
        fill="#e8e8e8"
        stroke="#9a9a9a"
        strokeWidth={0.8}
      />
      <rect
        x={-10}
        y={headY}
        width={20}
        height={16}
        rx={3}
        fill="#e8b923"
        stroke="#c99212"
        strokeWidth={0.8}
      />
      {/* Cable boss */}
      <rect x={8} y={headY + 4} width={6} height={8} rx={1} fill="#2a2a2a" />
      {/* Green lamp in black box on the yellow head */}
      <rect
        x={-7}
        y={headY + 3}
        width={11}
        height={10}
        rx={1.5}
        fill="#1a1a1a"
        stroke="#0a0a0a"
        strokeWidth={0.6}
      />
      <circle
        cx={-1.5}
        cy={headY + 8}
        r={2.8}
        fill={lit ? "#3dd68c" : "#4a4a4a"}
        style={
          lit
            ? {
                filter:
                  "drop-shadow(0 0 3px color-mix(in srgb, #3dd68c 70%, transparent))",
              }
            : undefined
        }
      />
    </g>
  );
}

export function ThermalJacket({
  mode,
  layout,
  awaitExternal = false,
  tempField = null,
  loopSpan = null,
}: ThermalJacketProps) {
  const prefix = useId().replace(/:/g, "");
  const dutyOn = mode !== "idle";
  // Wait for plant utility pipes to deliver before the vessel run fills.
  const active = useDelayedActive(dutyOn, awaitExternal, 850);
  // Once charged, liquid stays in the jacket when the pump stops.
  const chargedRef = useRef(false);
  if (active) chargedRef.current = true;
  const holdLiquid = active || chargedRef.current;
  // Standalone fallback when no plant field is wired.
  const localBlend = useJacketWaterBlend(mode);
  const spanStart = loopSpan?.start01 ?? 0;
  const spanEnd = loopSpan?.end01 ?? 1;
  const profileStops = tempField
    ? thermalFieldColorStops(tempField, spanStart, spanEnd, 12)
    : null;
  const fallbackColor =
    localBlend.progress >= 0.999 ? localBlend.toColor : localBlend.fromColor;
  const modeClass =
    mode === "warm"
      ? "thermal-jacket--warm"
      : mode === "cold"
        ? "thermal-jacket--cold"
        : "thermal-jacket--idle";

  // Ports sit at the open ferrules; liquid (and dashes) tuck past into the
  // plant pipe. Metal stops at the port when plant is linked so no butt seam
  // cuts across the join.
  const jacketTipOverlap = THERMAL_TIP_OVERLAP;
  const portInX = layout.jacketSvg.gradX0 + 20;
  const portOutX = layout.jacketSvg.pathEndX;
  const liquidStartX = portInX - jacketTipOverlap;
  const liquidEndX = portOutX + jacketTipOverlap;
  // When plant-linked, stop metal at the ports — plant tips tuck under; round
  // caps hide the butt so liquid/dashes read continuous through the join.
  const metalStartX = awaitExternal ? portInX : liquidStartX;
  const metalEndX = awaitExternal ? portOutX : liquidEndX;
  const metalCap = awaitExternal ? "round" : "butt";
  const liquidPath = buildJacketPipePath(
    layout.vessel,
    layout.jacketThick,
    layout.jacketPipeY,
    liquidEndX,
    liquidStartX,
  );
  const metalPath = buildJacketPipePath(
    layout.vessel,
    layout.jacketThick,
    layout.jacketPipeY,
    metalEndX,
    metalStartX,
  );
  const { tail, head } = usePipeSlug(
    holdLiquid,
    JACKET_FLOW_PATH_LENGTH,
    JACKET_PIPE_WATER_SPEED,
  );
  const segStart = Math.max(0, tail);
  const segEnd = Math.max(segStart, head);
  const segLen = Math.max(
    0,
    Math.min(segEnd, JACKET_FLOW_PATH_LENGTH) - segStart,
  );
  const { viewBox, left, top, width, height } = layout.jacketSvg;
  // Lock phase once on mount so re-renders don't restart the CSS animation.
  const dashPhaseDelayMs = useMemo(() => thermalFlowDashDelayMs(), []);

  // Keep the TX clear of the plant↔port join so it doesn't read as a coupling seam.
  const midLeft =
    (layout.vessel.left + (layout.vessel.left - layout.jacketThick)) / 2;
  const inletMeterX = liquidStartX + (midLeft - liquidStartX) * 0.82;
  const inletMeterY = layout.jacketPipeY;

  return (
    <div
      className={`thermal-jacket ${modeClass}`}
      data-equip-key="thermal_jacket"
    >
      <svg
        className="thermal-jacket__svg"
        viewBox={viewBox}
        style={{ left, top, width, height }}
        aria-hidden
      >
        <defs>
          <filter
            id={`${prefix}-metal`}
            x="-30%"
            y="-30%"
            width="160%"
            height="160%"
          >
            <feDropShadow
              dx="1"
              dy="2"
              stdDeviation="1.2"
              floodColor="#000"
              floodOpacity="0.18"
            />
          </filter>
        </defs>

        {/* Left inlet → jacket U → right outlet (metal ends at ports when piped). */}
        <g filter={`url(#${prefix}-metal)`}>
          <path
            d={metalPath}
            fill="none"
            stroke={PIPE_METAL.stroke}
            strokeWidth={PIPE_OD + 3}
            strokeLinecap={metalCap}
            strokeLinejoin="round"
          />
          <path
            d={metalPath}
            fill="none"
            stroke={PIPE_FILL}
            strokeWidth={PIPE_OD}
            strokeLinecap={metalCap}
            strokeLinejoin="round"
          />
        </g>

        {segLen > 0 ? (
          <g>
            <defs>
              <mask
                id={`${prefix}-water-mask`}
                maskUnits="userSpaceOnUse"
                x={left - jacketTipOverlap - JACKET_WATER_WIDTH}
                y={top - JACKET_WATER_WIDTH}
                width={width + 2 * (jacketTipOverlap + JACKET_WATER_WIDTH)}
                height={height + 2 * JACKET_WATER_WIDTH}
              >
                <path
                  d={liquidPath}
                  pathLength={JACKET_FLOW_PATH_LENGTH}
                  fill="none"
                  stroke="#fff"
                  strokeWidth={JACKET_WATER_WIDTH + 2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={`${segLen} ${JACKET_FLOW_PATH_LENGTH}`}
                  strokeDashoffset={-segStart}
                />
              </mask>
            </defs>
            {profileStops ? (
              profileStops.slice(0, -1).map((stop, idx) => {
                const next = profileStops[idx + 1]!;
                const a = Math.max(
                  segStart,
                  Math.min(segEnd, stop.at01 * JACKET_FLOW_PATH_LENGTH),
                );
                const b = Math.max(
                  segStart,
                  Math.min(segEnd, next.at01 * JACKET_FLOW_PATH_LENGTH),
                );
                const span = b - a;
                if (span < 0.4) return null;
                return (
                  <path
                    key={`jacket-temp-${idx}`}
                    d={liquidPath}
                    pathLength={JACKET_FLOW_PATH_LENGTH}
                    fill="none"
                    stroke={stop.color}
                    strokeWidth={JACKET_WATER_WIDTH}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeDasharray={`${span} ${JACKET_FLOW_PATH_LENGTH}`}
                    strokeDashoffset={-a}
                  />
                );
              })
            ) : (
              <path
                d={liquidPath}
                pathLength={JACKET_FLOW_PATH_LENGTH}
                fill="none"
                stroke={
                  tempField
                    ? thermalFieldColorAt(tempField, (spanStart + spanEnd) / 2)
                    : fallbackColor
                }
                strokeWidth={JACKET_WATER_WIDTH}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray={`${segLen} ${JACKET_FLOW_PATH_LENGTH}`}
                strokeDashoffset={-segStart}
              />
            )}
            {active ? (
              <path
                className="bp-thermal-flow-dash"
                style={
                  {
                    ["--bp-pulse-cycle" as string]: `-${THERMAL_FLOW_CYCLE}px`,
                    ["--bp-thermal-dash-seconds" as string]: `${THERMAL_FLOW_CYCLE_SECONDS}s`,
                    animationDelay: `${dashPhaseDelayMs}ms`,
                  } as CSSProperties
                }
                d={liquidPath}
                fill="none"
                stroke={THERMAL_FLOW_DASH_COLOR}
                strokeWidth={THERMAL_FLOW_DASH_WIDTH}
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeDasharray={`${THERMAL_FLOW_DASH} ${THERMAL_FLOW_GAP}`}
                mask={`url(#${prefix}-water-mask)`}
              />
            ) : null}
          </g>
        ) : null}

        {/* Port ferrules after liquid — open bore so dashes pass through the join. */}
        <JacketPortJunction
          x={portInX}
          y={layout.jacketPipeY}
          pipeOd={PIPE_OD}
        />
        <JacketPortJunction
          x={portOutX}
          y={layout.jacketPipeY}
          pipeOd={PIPE_OD}
        />

        {/* After liquid so open jaws sit on the wall without covering the bore. */}
        <PipeFlowmeter
          x={inletMeterX}
          y={inletMeterY}
          pipeOd={PIPE_OD}
          lit={active}
        />
      </svg>
    </div>
  );
}

/** Litmus-style acid (red) / base (blue) dosing colors. */
const DOSE_ACID = "#e11d48";
const DOSE_BASE = "#2563eb";
const DOSE_TUBE_OD = DOSE_PIPE_OD;
const DOSE_WATER_WIDTH = 2.5;
/** Wait until skid (tubes→rotor) + plant edge reaches the lid injection valve. */
const DOSE_VESSEL_FILL_DELAY_MS = DOSE_VESSEL_ARRIVAL_MS;
/**
 * Hold the nozzle full while dosing skid then plant pipe flush into it; only
 * then start the nozzle retreat so outflow is skid → plant → inlet nozzle.
 */
const DOSE_VESSEL_DRAIN_DELAY_MS = DOSE_VESSEL_ARRIVAL_MS;

/**
 * Drops fall at a fixed speed and are spaced evenly. The animation itself never
 * depends on the water level (changing a running animation's duration makes it
 * jump); the level only moves the line where drops disappear into the water.
 */
const DOSE_DRIP_SPEED = 220;
/** Distance between two falling drops. */
const DOSE_DRIP_SPACING = 77;
const DOSE_DRIP_MAX_COUNT = 10;
/** Handwheel / stem motion while the injection valve is open. */
const DOSE_VALVE_SPIN = `
@keyframes dose-valve-spin { to { transform: rotate(360deg); } }
@keyframes dose-drip-fall {
  0% { transform: translateY(0); opacity: 0; }
  4% { opacity: 1; }
  100% { transform: translateY(var(--dose-drip-fall, 60px)); opacity: 1; }
}
.dose-injection__wheel-spin {
  transform-origin: 0 0;
  animation: dose-valve-spin 1.1s linear infinite;
}
.dose-injection__drip-css {
  animation: dose-drip-fall var(--dose-drip-dur, 1.2s) linear infinite;
}
`;

function doseColor(mode: DoseMode) {
  if (mode === "acid") return DOSE_ACID;
  if (mode === "base") return DOSE_BASE;
  return null;
}

/** Geometry the lid dose valve needs: its own box plus the water column. */
type DoseValveLayout = Pick<BioreactorLayout, "dose"> & {
  waterClip: Pick<BioreactorLayout["waterClip"], "top" | "height"> &
    Partial<Pick<BioreactorLayout["waterClip"], "left" | "width" | "radius">>;
};

/** Longest possible fall: from the tip to the vessel bottom (empty vessel). */
function doseDripMaxFallPx(layout: DoseValveLayout) {
  const tipAbsY = layout.dose.svgTop + layout.dose.tipY;
  const bottomAbsY = layout.waterClip.top + layout.waterClip.height;
  return Math.max(DOSE_DRIP_SPACING, bottomAbsY - tipAbsY);
}

function doseDripFallPx(fillUnits: number, layout: DoseValveLayout) {
  const fillRatio = Math.min(1, Math.max(0, fillUnits / VESSEL_MAX_FILL_UNITS));
  const tipAbsY = layout.dose.svgTop + layout.dose.tipY;
  const surfaceAbsY =
    layout.waterClip.top + layout.waterClip.height * (1 - fillRatio);
  return Math.max(0, surfaceAbsY - tipAbsY);
}

type DoseInjectionValveProps = {
  mode: DoseMode;
  fillUnits: number;
  layout: DoseValveLayout;
  awaitExternal?: boolean;
  /** True when `LidPorts` already renders the standardized sanitary port flange & sleeve. */
  hasPortMount?: boolean;
};

/**
 * Compact lid injection valve — plant pipe joins the inlet nipple; a short
 * tip drips into the headspace. Outflow flushes forward last: after the dosing
 * skid and plant pipe clear, the nozzle slug travels out the tip.
 */
export function DoseInjectionValve({
  mode,
  fillUnits,
  layout,
  awaitExternal = false,
  hasPortMount = false,
}: DoseInjectionValveProps) {
  const prefix = useId().replace(/:/g, "");
  const dutyOn = mode === "acid" || mode === "base";
  /**
   * Species that currently owns the liquid in the nozzle. Locked for the life
   * of a slug so acid→base does not recolor in place — old reagent flushes
   * out, then the new color advances from the plant inlet (matches skid/pipe).
   */
  const slugSpeciesRef = useRef<"acid" | "base">(
    mode === "base" ? "base" : "acid",
  );
  const slugFilledRef = useRef(false);

  const {
    centerX,
    tipY,
    lidY,
    innerLidY,
    flangeTopY,
    flangeBottomY,
    sleeveMaxOuterY,
    valveY,
    inletX,
    inletY,
    svgLeft,
    svgTop,
    svgWidth,
    svgHeight,
    viewBox,
    nipplePath: layoutNipple,
    headTransform,
    flowPath: layoutFlow,
    flowLength,
  } = layout.dose;

  // Plant → inlet nipple → valve → drip tip (fill and forward-flush direction).
  const flowPath = layoutFlow ?? `M${inletX} ${inletY}H${centerX}V${tipY}`;
  const nipplePath = layoutNipple ?? `M${centerX + 8} ${inletY}H${inletX}`;
  const pathLength = flowLength ?? DOSE_NOZZLE_PATH_LENGTH;

  // Fill after skid+plant arrive; stay full while they flush; then retreat.
  const feedReady = useDelayedActive(
    dutyOn,
    awaitExternal,
    DOSE_VESSEL_FILL_DELAY_MS,
    DOSE_VESSEL_DRAIN_DELAY_MS,
    true,
  );
  const { tail, head } = usePipeSlug(feedReady, pathLength, DOSE_PIPE_SPEED);
  const segStart = Math.max(0, tail);
  const segEnd = Math.max(segStart, head);
  const segLen = Math.max(0, Math.min(segEnd, pathLength) - segStart);
  const hasSlug = segLen > 0.5;
  const atTip = head >= pathLength - 1;

  if (!hasSlug) {
    slugFilledRef.current = false;
    // Arm the next fill color while empty so the advance starts on-species.
    if (mode === "acid" || mode === "base") {
      slugSpeciesRef.current = mode;
    }
  } else if (!slugFilledRef.current) {
    // First frame of a new slug — lock to the duty that just started filling.
    if (mode === "acid" || mode === "base") {
      slugSpeciesRef.current = mode;
    }
    slugFilledRef.current = true;
  }

  const paintMode: DoseMode = hasSlug ? slugSpeciesRef.current : "idle";
  const liquidColor = doseColor(paintMode) ?? DOSE_ACID;
  const dripFallPx = doseDripFallPx(fillUnits, layout);
  // Always drip once the slug reaches the tip; use a short plume if the
  // free surface is almost at the tip (high fill).
  const dripTravelPx = Math.max(18, dripFallPx);
  const showDrips = hasSlug && atTip;
  const valveOpen = feedReady || hasSlug;
  // Fixed fall length, speed and period: evenly spaced drops that keep their
  // pace while the level moves (only the clip below follows the surface).
  const dripMaxFallPx = doseDripMaxFallPx(layout);
  const dripPeriodSec = dripMaxFallPx / DOSE_DRIP_SPEED;
  const dripCount = Math.min(
    DOSE_DRIP_MAX_COUNT,
    Math.max(2, Math.round(dripMaxFallPx / DOSE_DRIP_SPACING)),
  );

  return (
    <div className="dose-injection" data-equip-key="dosing" aria-hidden>
      <svg
        className="dose-injection__svg"
        viewBox={viewBox}
        style={{
          left: svgLeft,
          top: svgTop,
          width: svgWidth,
          height: svgHeight,
        }}
        overflow="visible"
      >
        <style>{DOSE_VALVE_SPIN}</style>
        <defs>
          <linearGradient
            id={`${prefix}-plastic`}
            gradientUnits="userSpaceOnUse"
            x1={centerX - DOSE_TUBE_OD}
            y1={lidY}
            x2={centerX + DOSE_TUBE_OD}
            y2={lidY}
          >
            <stop offset="0%" stopColor="#f8fafc" />
            <stop offset="45%" stopColor="#e2e8f0" />
            <stop offset="100%" stopColor="#cbd5e1" />
          </linearGradient>
        </defs>

        {/* Interior PTFE drip tip emerging below the inner boiler ceiling */}
        <g fill="none" strokeLinecap="butt">
          <path
            d={`M${centerX} ${innerLidY - 3}V${tipY}`}
            stroke="#94a3b8"
            strokeWidth={DOSE_TUBE_OD + 1.8}
            opacity={0.7}
            strokeLinecap="round"
          />
          <path
            d={`M${centerX} ${innerLidY - 3}V${tipY}`}
            stroke={`url(#${prefix}-plastic)`}
            strokeWidth={DOSE_TUBE_OD}
            strokeLinecap="round"
          />
        </g>

        {/* Continuous slug: visible inside the inlet tube and translucent drip tip,
            tucked behind the forged valve body, stainless boss, and 20 px vessel wall. */}
        {hasSlug ? (
          <path
            d={flowPath}
            fill="none"
            stroke={liquidColor}
            strokeWidth={DOSE_WATER_WIDTH}
            strokeLinecap="butt"
            strokeLinejoin="miter"
            pathLength={pathLength}
            strokeDasharray={`${segLen} ${pathLength}`}
            strokeDashoffset={-segStart}
          />
        ) : null}

        {!hasPortMount ? (
          <g>
            <rect
              x={centerX - LID_PORT_SLEEVE_W / 2}
              y={flangeBottomY - 0.5}
              width={LID_PORT_SLEEVE_W}
              height={Math.max(2, sleeveMaxOuterY - flangeBottomY + 3.5)}
              fill={PIPE_FILL}
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.2}
            />
            <rect
              x={centerX - LID_PORT_FLANGE_W / 2}
              y={flangeTopY}
              width={LID_PORT_FLANGE_W}
              height={LID_PORT_FLANGE_H}
              rx={1.3}
              fill={PIPE_METAL.flange}
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.1}
            />
          </g>
        ) : null}

        {/* Short stainless boss seating the valve body onto the sanitary port flange */}
        <rect
          x={centerX - 4.5}
          y={valveY + 8}
          width={9}
          height={Math.max(1.5, flangeTopY - (valveY + 8))}
          fill={PIPE_FILL}
          stroke={PIPE_METAL.stroke}
          strokeWidth={1}
        />

        <g transform={headTransform || undefined}>
        {/* Inlet nipple — its open end is the plant dose port */}
        <g fill="none" strokeLinecap="butt">
          <path
            d={nipplePath}
            stroke={PIPE_METAL.stroke}
            strokeWidth={DOSE_TUBE_OD + 2}
          />
          <path
            d={nipplePath}
            stroke={PIPE_FILL}
            strokeWidth={DOSE_TUBE_OD}
          />
        </g>

        {/* Mini forged valve body + rising stem + spinning handwheel */}
        <rect
          x={centerX - 9}
          y={valveY - 8}
          width={18}
          height={16}
          rx={3}
          fill={PIPE_FILL}
          stroke={PIPE_METAL.stroke}
          strokeWidth={1.4}
        />
        <rect
          x={centerX - 6}
          y={valveY - 5}
          width={12}
          height={10}
          rx={2}
          fill={PIPE_METAL.mid}
          stroke="none"
        />
        <rect
          x={centerX - 3}
          y={valveY - 22}
          width={6}
          height={16}
          rx={1}
          fill={PIPE_METAL.flange}
          stroke={PIPE_METAL.stroke}
          strokeWidth={1}
        />
        {/* Fixed stem + handwheel — spins in place while dosing (no rising stem). */}
        <rect
          x={centerX - 1.4}
          y={valveY - 28}
          width={2.8}
          height={14}
          fill={PIPE_METAL.light}
          stroke="none"
        />
        <g transform={`translate(${centerX} ${valveY - 30})`}>
          <g className={valveOpen ? "dose-injection__wheel-spin" : undefined}>
            <circle
              cx={0}
              cy={0}
              r={6}
              fill={PIPE_FILL}
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.3}
            />
            <path
              d="M-5 0H5M0 -5V5"
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.2}
              fill="none"
            />
          </g>
        </g>
        </g>

        {showDrips ? (
          <g
            className="dose-injection__drips"
            style={
              {
                ["--dose-drip-fall" as string]: `${dripMaxFallPx}px`,
                ["--dose-drip-dur" as string]: `${dripPeriodSec}s`,
              } as CSSProperties
            }
          >
            <defs>
              <clipPath id={`${prefix}-drip-clip`}>
                <rect
                  x={centerX - 8}
                  y={tipY - 3}
                  width={16}
                  height={dripTravelPx + 3}
                />
              </clipPath>
            </defs>
            <g clipPath={`url(#${prefix}-drip-clip)`}>
              <g transform={`translate(${centerX} ${tipY})`}>
                {Array.from({ length: dripCount }, (_, i) => (
                  <circle
                    key={i}
                    className="dose-injection__drip dose-injection__drip-css"
                    cx={0}
                    cy={0}
                    r={2.1}
                    fill={liquidColor}
                    style={{
                      animationDelay: `${(-i * dripPeriodSec) / dripCount}s`,
                    }}
                  />
                ))}
              </g>
            </g>
          </g>
        ) : null}
      </svg>
    </div>
  );
}

/**
 * Sparger centered under the impeller; riser left of the blade sweep
 * (agitator left ≈ 124) and clear of the curved dish wall (~x 58 at sparger Y).
 */
const AERATOR_PIPE_OD = AIR_PIPE_OD;
const AERATOR_SPARGER_WIDTH = 200;
const AERATOR_SPARGER_LEFT = 221 - AERATOR_SPARGER_WIDTH / 2;
const AERATOR_SPARGER_HEIGHT = AERATOR_PIPE_OD;
/** Higher in the dish = more wall clearance at the elbow. */
const AERATOR_SPARGER_Y = 358;
const AERATOR_SPARGER_TOP = AERATOR_SPARGER_Y - AERATOR_SPARGER_HEIGHT / 2;
/** Between curved wall and blade sweep. */
const AERATOR_PIPE_DROP_X = 96;
/** Pipe runs into the coupling so the joint reads continuous. */
const AERATOR_PIPE_END_X = AERATOR_SPARGER_LEFT + 10;
const AERATOR_SUPPLY_PATH = [
  `M -100 -42`,
  `L ${AERATOR_PIPE_DROP_X} -42`,
  `L ${AERATOR_PIPE_DROP_X} ${AERATOR_SPARGER_Y}`,
  `L ${AERATOR_PIPE_END_X} ${AERATOR_SPARGER_Y}`,
].join(" ");
const AERATOR_SUPPLY_PATH_LENGTH = 640;
const AERATOR_FLOW_DASH = 12;
const AERATOR_FLOW_GAP = 24;
const AERATOR_FLOW_CYCLE = AERATOR_FLOW_DASH + AERATOR_FLOW_GAP;
/** Air advances ~12× faster than jacket water along a shorter run. */
const AERATOR_AIR_SPEED = (AERATOR_FLOW_CYCLE / 0.55) * 12.8;
const AERATOR_AIR = "#f8fafc";
const AERATOR_AIR_DASH = "rgba(255, 255, 255, 0.92)";
const AERATOR_COUPLING_W = 16;

function aeratorDiffuserLevel(val: number) {
  if (val <= 0) return 0;
  if (val <= 25) return 25;
  if (val <= 50) return 50;
  if (val <= 75) return 75;
  return 100;
}

type AeratorSupplyProps = {
  aeratorVal: number;
  layout: Pick<BioreactorLayout, "aerator"> & {
    chamber?: RoundedChamberBox;
    waterClip?: RoundedChamberBox;
  };
  awaitExternal?: boolean;
  onAirAtSpargerChange?: (ready: boolean) => void;
};

export function AeratorSupply({
  aeratorVal,
  layout,
  awaitExternal = false,
  onAirAtSpargerChange,
}: AeratorSupplyProps) {
  const prefix = useId().replace(/:/g, "");
  const active = useDelayedActive(aeratorVal > 0, awaitExternal, 420);
  const { tail, head } = usePipeSlug(
    active,
    AERATOR_SUPPLY_PATH_LENGTH,
    AERATOR_AIR_SPEED,
  );
  const airAtSparger =
    active &&
    head >= AERATOR_SUPPLY_PATH_LENGTH - 0.5 &&
    tail < AERATOR_SUPPLY_PATH_LENGTH - 1;
  const onReadyRef = useRef(onAirAtSpargerChange);
  onReadyRef.current = onAirAtSpargerChange;
  const wasReadyRef = useRef(false);

  useEffect(() => {
    if (wasReadyRef.current === airAtSparger) return;
    wasReadyRef.current = airAtSparger;
    onReadyRef.current?.(airAtSparger);
  }, [airAtSparger]);

  const level = airAtSparger ? aeratorDiffuserLevel(aeratorVal) : 0;
  const airWidth = Math.max(3, AERATOR_PIPE_OD - 5);
  const glow =
    level === 0
      ? 0
      : level === 25
        ? 0.25
        : level === 50
          ? 0.35
          : level === 75
            ? 0.45
            : 0.55;

  const {
    spargerWidth,
    spargerY,
    spargerLeft,
    dropX,
    pipeEndX,
    topRunY,
    viewBox,
    svgLeft,
    svgTop,
    svgWidth,
    svgHeight,
  } = layout.aerator;
  const spargerTop = spargerY - AERATOR_SPARGER_HEIGHT / 2;
  // Reach past the plant-air ferrule so the inlet seam stays filled.
  const airTipOverlap = 8;
  const supplyPath = [
    `M ${svgLeft + 10 - airTipOverlap} ${topRunY}`,
    `L ${dropX} ${topRunY}`,
    `L ${dropX} ${spargerY}`,
    `L ${pipeEndX} ${spargerY}`,
  ].join(" ");

  const segStart = Math.max(0, tail);
  const segEnd = Math.max(segStart, head);
  const segLen = Math.max(
    0,
    Math.min(segEnd, AERATOR_SUPPLY_PATH_LENGTH) - segStart,
  );

  return (
    <div className="aerator-supply" data-equip-key="aerator">
      <svg
        className="aerator-supply__pipe"
        viewBox={viewBox}
        style={{
          left: svgLeft,
          top: svgTop,
          width: svgWidth,
          height: svgHeight,
        }}
        aria-hidden
        overflow="visible"
      >
        <defs>
          <filter
            id={`${prefix}-metal`}
            x="-20%"
            y="-20%"
            width="140%"
            height="140%"
          >
            <feDropShadow
              dx="1"
              dy="2"
              stdDeviation="1.2"
              floodColor="#000"
              floodOpacity="0.18"
            />
          </filter>
          <pattern
            id={`${prefix}-diffuser`}
            width="10"
            height={AERATOR_SPARGER_HEIGHT}
            patternUnits="userSpaceOnUse"
          >
            <rect
              width="4"
              height={AERATOR_SPARGER_HEIGHT}
              fill={PIPE_METAL.mid}
            />
            <rect
              x="4"
              width="6"
              height={AERATOR_SPARGER_HEIGHT}
              fill={PIPE_FILL}
            />
          </pattern>
        </defs>

        {/* Supply riser */}
        <g filter={`url(#${prefix}-metal)`}>
          <path
            d={supplyPath}
            fill="none"
            stroke={PIPE_METAL.stroke}
            strokeWidth={AERATOR_PIPE_OD + 2}
            strokeLinecap="butt"
            strokeLinejoin="round"
          />
          <path
            d={supplyPath}
            fill="none"
            stroke={PIPE_FILL}
            strokeWidth={AERATOR_PIPE_OD}
            strokeLinecap="butt"
            strokeLinejoin="round"
          />
        </g>

        {segLen > 0 ? (
          <g>
            <defs>
              <mask
                id={`${prefix}-air-mask`}
                maskUnits="userSpaceOnUse"
                x={svgLeft}
                y={svgTop}
                width={svgWidth}
                height={svgHeight}
              >
                <path
                  d={supplyPath}
                  pathLength={AERATOR_SUPPLY_PATH_LENGTH}
                  fill="none"
                  stroke="#fff"
                  strokeWidth={airWidth + 2}
                  strokeLinecap="butt"
                  strokeLinejoin="round"
                  strokeDasharray={`${segLen} ${AERATOR_SUPPLY_PATH_LENGTH}`}
                  strokeDashoffset={-segStart}
                />
              </mask>
            </defs>
            <path
              d={supplyPath}
              pathLength={AERATOR_SUPPLY_PATH_LENGTH}
              fill="none"
              stroke={AERATOR_AIR}
              strokeWidth={airWidth}
              strokeLinecap="butt"
              strokeLinejoin="round"
              strokeDasharray={`${segLen} ${AERATOR_SUPPLY_PATH_LENGTH}`}
              strokeDashoffset={-segStart}
            />
            <path
              className="aerator-supply__flow-dash"
              d={supplyPath}
              pathLength={AERATOR_SUPPLY_PATH_LENGTH}
              fill="none"
              stroke={AERATOR_AIR_DASH}
              strokeWidth={Math.max(2, airWidth - 2)}
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeDasharray={`${AERATOR_FLOW_DASH} ${AERATOR_FLOW_GAP}`}
              mask={`url(#${prefix}-air-mask)`}
            />
          </g>
        ) : null}

        {/* Sanitary bulkhead weld-neck sleeve & flange at lid penetration */}
        {layout.chamber
          ? (() => {
              const sleeveW = AERATOR_PIPE_OD + 4;
              const flangeW = AERATOR_PIPE_OD + 10;
              const flangeH = 4.5;
              const { flangeTopY, flangeBottomY, yLow } = lidPortFlangeY(
                layout.chamber,
                dropX,
                sleeveW,
                flangeW,
                flangeH,
              );
              const skirtH = Math.max(2, yLow + 3.5 - (flangeBottomY - 0.5));
              return (
                <g filter={`url(#${prefix}-metal)`}>
                  <rect
                    x={dropX - sleeveW / 2}
                    y={flangeBottomY - 0.5}
                    width={sleeveW}
                    height={skirtH}
                    fill={PIPE_FILL}
                    stroke={PIPE_METAL.stroke}
                    strokeWidth={1.2}
                  />
                  <rect
                    x={dropX - flangeW / 2}
                    y={flangeTopY}
                    width={flangeW}
                    height={flangeH}
                    rx={1.3}
                    fill={PIPE_METAL.flange}
                    stroke={PIPE_METAL.stroke}
                    strokeWidth={1.15}
                  />
                </g>
              );
            })()
          : null}

        {/* Sparger bar — same OD as pipe for a flush joint */}
        <g filter={`url(#${prefix}-metal)`}>
          <rect
            x={spargerLeft}
            y={spargerTop}
            width={spargerWidth}
            height={AERATOR_SPARGER_HEIGHT}
            rx={3}
            fill={`url(#${prefix}-diffuser)`}
            stroke={PIPE_METAL.stroke}
            strokeWidth={1.5}
            style={
              airAtSparger
                ? {
                    filter: `drop-shadow(0 0 ${4 + level / 20}px rgba(56, 189, 248, ${glow}))`,
                  }
                : undefined
            }
          />
          {/* Coupling sleeve: bridges pipe OD into the perforated bar */}
          <rect
            x={spargerLeft - 3}
            y={spargerY - (AERATOR_PIPE_OD + 2) / 2}
            width={AERATOR_COUPLING_W}
            height={AERATOR_PIPE_OD + 2}
            rx={2}
            fill={PIPE_FILL}
            stroke={PIPE_METAL.stroke}
            strokeWidth={1.5}
          />
        </g>
      </svg>
    </div>
  );
}

/**
 * Sanitary weld-neck sleeve + bolted flange seated on the exterior face of the
 * vessel shell (`side = "top"` for lid nozzles, `"bottom"` for bottom drain)
 * so no flange rectangle overlaps onto the 20 px vessel wall.
 */
function PipeShellJoint({
  cx,
  cy,
  pipeOd,
  side = "top",
}: {
  cx: number;
  cy: number;
  pipeOd: number;
  side?: "top" | "bottom";
}) {
  const sleeveW = pipeOd + 5;
  const sleeveExposed = 5.5;
  const skirtTuck = 3.5;
  const flangeW = pipeOd + 12;
  const flangeH = 5;
  const boltOffset = flangeW / 2 - 3.2;

  if (side === "bottom") {
    const flangeY = cy + sleeveExposed;
    return (
      <g>
        <rect
          x={cx - sleeveW / 2}
          y={cy + 0.5}
          width={sleeveW}
          height={sleeveExposed}
          fill={PIPE_FILL}
          stroke={PIPE_METAL.stroke}
          strokeWidth={1.3}
        />
        <rect
          x={cx - sleeveW * 0.17}
          y={cy + 1.2}
          width={sleeveW * 0.34}
          height={Math.max(1, sleeveExposed - 1.4)}
          fill={PIPE_METAL.core}
          opacity={0.55}
        />
        <rect
          x={cx - flangeW / 2}
          y={flangeY}
          width={flangeW}
          height={flangeH}
          rx={1.4}
          fill={PIPE_METAL.flange}
          stroke={PIPE_METAL.stroke}
          strokeWidth={1.3}
        />
        <circle cx={cx - boltOffset} cy={flangeY + flangeH / 2} r={1.2} fill={PIPE_METAL.bolt} />
        <circle cx={cx + boltOffset} cy={flangeY + flangeH / 2} r={1.2} fill={PIPE_METAL.bolt} />
      </g>
    );
  }

  const flangeY = cy - sleeveExposed - flangeH;
  return (
    <g>
      <rect
        x={cx - sleeveW / 2}
        y={flangeY + flangeH - 0.5}
        width={sleeveW}
        height={sleeveExposed + skirtTuck + 0.5}
        fill={PIPE_FILL}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.3}
      />
      <rect
        x={cx - sleeveW * 0.17}
        y={flangeY + flangeH + 0.4}
        width={sleeveW * 0.34}
        height={sleeveExposed + skirtTuck - 1}
        fill={PIPE_METAL.core}
        opacity={0.55}
      />
      <rect
        x={cx - flangeW / 2}
        y={flangeY}
        width={flangeW}
        height={flangeH}
        rx={1.4}
        fill={PIPE_METAL.flange}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.3}
      />
      <circle cx={cx - boltOffset} cy={flangeY + flangeH / 2} r={1.2} fill={PIPE_METAL.bolt} />
      <circle cx={cx + boltOffset} cy={flangeY + flangeH / 2} r={1.2} fill={PIPE_METAL.bolt} />
    </g>
  );
}

/**
 * Sanitary clamp junction at jacket_in / jacket_out — a solid ring around the
 * pipe that covers liquid/dashes under the clamp (plant ↔ vessel U join).
 */
function JacketPortJunction({
  x,
  y,
  pipeOd,
}: {
  x: number;
  y: number;
  pipeOd: number;
}) {
  const flangeHalf = pipeOd / 2 + 5.5;
  const plateT = 4.5;
  const gap = 1.2;
  const clampT = 3.2;
  const totalW = plateT * 2 + gap + clampT;
  const left = x - totalW / 2;
  const boltR = 1.35;
  const boltY = flangeHalf - 2.2;
  const ringH = flangeHalf * 2;

  const ring = (px: number, width: number, fill: string) => (
    <rect
      x={px}
      y={y - flangeHalf}
      width={width}
      height={ringH}
      rx={1.4}
      fill={fill}
      stroke={PIPE_METAL.stroke}
      strokeWidth={1.2}
    />
  );

  return (
    <g className="br-jacket-junction" aria-hidden>
      {/* Full rings wrap the OD so fluid is hidden under the clamp. */}
      {ring(left, plateT, PIPE_METAL.flange)}
      {ring(left + plateT + gap / 2, clampT, PIPE_METAL.mid)}
      {ring(left + plateT + gap + clampT, plateT, PIPE_METAL.flange)}
      {/* Clamp bolts */}
      {(
        [
          [left + plateT / 2, y - boltY],
          [left + plateT / 2, y + boltY],
          [left + totalW - plateT / 2, y - boltY],
          [left + totalW - plateT / 2, y + boltY],
        ] as const
      ).map(([bx, by], i) => (
        <circle
          key={i}
          cx={bx}
          cy={by}
          r={boltR}
          fill={PIPE_METAL.bolt}
          stroke={PIPE_METAL.stroke}
          strokeWidth={0.6}
        />
      ))}
    </g>
  );
}

/** Match plant process-water wall rim (`PipeShape` wallPad for water). */
const WATER_PIPE_WALL_PAD = 3.4;
/** Match plant water elbow radius (drawing px, pre-scale). */
const WATER_PIPE_ELBOW_RADIUS = 26;
const WATER_COLLAR_THICK = 4;
const WATER_COLLAR_OVERHANG = 2.4;

type LocalPt = { x: number; y: number };

function towardPt(from: LocalPt, to: LocalPt): LocalPt {
  const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  return { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
}

function alongPt(point: LocalPt, dir: LocalPt, distance: number): LocalPt {
  return { x: point.x + dir.x * distance, y: point.y + dir.y * distance };
}

/**
 * Orthogonal polyline → swept elbows (same language as plant `PipeShape`).
 * Seams sit at each bend for weld collars.
 */
function buildVesselSweptPath(
  pts: LocalPt[],
  maxRadius: number,
): { d: string; seams: Array<{ at: LocalPt; dir: LocalPt }> } {
  if (pts.length === 0) return { d: "", seams: [] };
  if (pts.length === 1) {
    return { d: `M ${pts[0]!.x} ${pts[0]!.y}`, seams: [] };
  }
  if (pts.length === 2) {
    return {
      d: `M ${pts[0]!.x} ${pts[0]!.y} L ${pts[1]!.x} ${pts[1]!.y}`,
      seams: [],
    };
  }

  const parts: string[] = [`M ${pts[0]!.x} ${pts[0]!.y}`];
  const seams: Array<{ at: LocalPt; dir: LocalPt }> = [];

  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1]!;
    const corner = pts[i]!;
    const next = pts[i + 1]!;
    const lenIn = Math.hypot(corner.x - prev.x, corner.y - prev.y);
    const lenOut = Math.hypot(next.x - corner.x, next.y - corner.y);
    const dirIn = towardPt(prev, corner);
    const dirOut = towardPt(corner, next);
    const cross = dirIn.x * dirOut.y - dirIn.y * dirOut.x;
    const dot = dirIn.x * dirOut.x + dirIn.y * dirOut.y;

    if (Math.abs(cross) < 0.05 || lenIn < 2 || lenOut < 2) {
      parts.push(`L ${corner.x} ${corner.y}`);
      continue;
    }

    const halfAngle = Math.acos(Math.min(1, Math.max(-1, dot))) / 2;
    const tanHalf = Math.tan(halfAngle) || 1;
    const maxTrim = Math.min(lenIn * 0.44, lenOut * 0.44);
    const r = Math.min(maxRadius, maxTrim / tanHalf);
    const trim = r * tanHalf;

    if (r < 2) {
      parts.push(`L ${corner.x} ${corner.y}`);
      continue;
    }

    const t1 = alongPt(corner, dirIn, -trim);
    const t2 = alongPt(corner, dirOut, trim);
    const sweep = cross > 0 ? 1 : 0;
    parts.push(`L ${t1.x} ${t1.y}`);
    parts.push(`A ${r} ${r} 0 0 ${sweep} ${t2.x} ${t2.y}`);
    if (r >= 5) {
      seams.push({ at: t1, dir: dirIn }, { at: t2, dir: dirOut });
    }
  }

  const end = pts[pts.length - 1]!;
  parts.push(`L ${end.x} ${end.y}`);
  return { d: parts.join(" "), seams };
}

/** Elbow weld/socket collar — matches plant process-water `WeldCollar`. */
function VesselWeldCollar({
  at,
  dir,
  od,
}: {
  at: LocalPt;
  dir: LocalPt;
  od: number;
}) {
  const half = od / 2 + WATER_COLLAR_OVERHANG;
  const thick = WATER_COLLAR_THICK;
  const a = alongPt(at, dir, -thick / 2);
  const b = alongPt(at, dir, thick / 2);
  const rect =
    Math.abs(dir.x) > Math.abs(dir.y)
      ? {
          x: Math.min(a.x, b.x),
          y: at.y - half,
          width: thick,
          height: half * 2,
        }
      : {
          x: at.x - half,
          y: Math.min(a.y, b.y),
          width: half * 2,
          height: thick,
        };
  return (
    <rect
      {...rect}
      rx={0.9}
      fill={PIPE_METAL.flange}
      stroke={PIPE_METAL.stroke}
      strokeWidth={1.1}
    />
  );
}

/**
 * Process-water metal stack (wall + barrel + core highlight + elbow collars)
 * matching plant `PipeShape` water media.
 */
function VesselWaterPipeMetal({
  d,
  od,
  seams,
}: {
  d: string;
  od: number;
  seams: Array<{ at: LocalPt; dir: LocalPt }>;
}) {
  const coreStroke = Math.max(2.2, od * 0.36);
  return (
    <>
      <path
        d={d}
        fill="none"
        stroke={PIPE_METAL.stroke}
        strokeWidth={od + WATER_PIPE_WALL_PAD}
        strokeLinecap="butt"
        strokeLinejoin="round"
      />
      <path
        d={d}
        fill="none"
        stroke={PIPE_FILL}
        strokeWidth={od}
        strokeLinecap="butt"
        strokeLinejoin="round"
      />
      <path
        d={d}
        fill="none"
        stroke={PIPE_METAL.core}
        strokeWidth={coreStroke}
        strokeLinecap="butt"
        strokeLinejoin="round"
        opacity={0.78}
      />
      {seams.map((seam, idx) => (
        <VesselWeldCollar key={idx} at={seam.at} dir={seam.dir} od={od} />
      ))}
    </>
  );
}

const PIPE_WATER_WIDTH = PIPE_OD - 6;

/** True when the water slug covers a point `sensorDist` along the pipe centerline. */
function pipeFlowAtSensor(tail: number, head: number, sensorDist: number) {
  return head > sensorDist + 0.5 && tail < sensorDist - 0.5;
}

/**
 * Vessel water pipe: swept metal with elbow weld collars, a flange where it
 * passes through the shell, an inline flowmeter and the water slug. The
 * bioreactor fill inlet and drain use it, and so do the membrane bioreactor's
 * inlet, drain and permeate line.
 */
export function VesselWaterPipe({
  run,
  className,
  equipKey,
  waterColor,
  waterWidth,
  waterTail = 0,
  waterHead = 0,
  children,
}: {
  run: VesselPipeRun;
  /** Root class; the SVG gets `${className}__svg` (canvas layer + hit-test CSS). */
  className: string;
  /** Optional equipment key for interactive setup preview spotlighting. */
  equipKey?: string;
  waterColor: string;
  waterWidth: number;
  /** Water slug ends along the centerline, measured from where water enters. */
  waterTail?: number;
  waterHead?: number;
  /** Extra instruments in the pipe SVG's local coords, drawn above the water. */
  children?: ReactNode;
}) {
  const prefix = useId().replace(/:/g, "");
  const {
    points,
    pipeOd,
    pipePathLength,
    svgLeft,
    svgTop,
    svgWidth,
    svgHeight,
    joint,
    meter,
  } = run;
  const swept = useMemo(
    () => buildVesselSweptPath(points, WATER_PIPE_ELBOW_RADIUS),
    [points],
  );
  const segStart = Math.max(0, waterTail);
  const segEnd = Math.max(segStart, Math.min(waterHead, pipePathLength));
  const segLen = Math.max(0, segEnd - segStart);
  const flowLit = pipeFlowAtSensor(waterTail, waterHead, meter.distance);

  return (
    <div className={className} data-equip-key={equipKey} aria-hidden>
      <svg
        className={`${className}__svg`}
        viewBox={`0 0 ${svgWidth} ${svgHeight}`}
        style={{
          left: svgLeft,
          top: svgTop,
          width: svgWidth,
          height: svgHeight,
        }}
        overflow="visible"
      >
        <defs>
          <filter
            id={`${prefix}-metal`}
            filterUnits="userSpaceOnUse"
            x={-40}
            y={-40}
            width={svgWidth + 80}
            height={svgHeight + 80}
          >
            <feDropShadow
              dx="1"
              dy="2"
              stdDeviation="1.2"
              floodColor="#000"
              floodOpacity="0.18"
            />
          </filter>
        </defs>
        <g filter={`url(#${prefix}-metal)`}>
          <VesselWaterPipeMetal d={swept.d} od={pipeOd} seams={swept.seams} />
        </g>
        {segLen > 0 ? (
          <path
            d={swept.d}
            pathLength={pipePathLength}
            fill="none"
            stroke={waterColor}
            strokeWidth={waterWidth}
            strokeLinecap="butt"
            strokeLinejoin="round"
            strokeDasharray={`${segLen} ${pipePathLength}`}
            strokeDashoffset={-segStart}
          />
        ) : null}
        {/* Sanitary shell weld-neck & flange wrap the exterior of the pipe. */}
        <g filter={`url(#${prefix}-metal)`}>
          <PipeShellJoint
            cx={joint.x}
            cy={joint.y}
            pipeOd={pipeOd}
            side={
              points.some((pt) => pt.y < joint.y - 4) ? "top" : "bottom"
            }
          />
        </g>
        <PipeFlowmeter
          x={meter.x}
          y={meter.y}
          rotate={meter.rotate}
          pipeOd={pipeOd}
          lit={flowLit}
        />
        {children}
      </svg>
    </div>
  );
}

/**
 * Lid fill nozzle on the flat apex (inner + outer still horizontal),
 * just clear of the agitator shaft — vertical drop, plus a short supply run
 * to the left or right unless the inlet comes straight down.
 */
function FillInletPipe({
  layout,
  waterTail = 0,
  waterHead = 0,
}: {
  layout: BioreactorLayout;
  waterTail?: number;
  waterHead?: number;
}) {
  const tail = Math.max(0, waterTail);
  return (
    <VesselWaterPipe
      run={layout.fillInlet}
      className="br-fill-inlet"
      waterColor={APPLE_DEPTH_COLORS.cyan}
      waterWidth={PIPE_WATER_WIDTH}
      waterTail={tail}
      waterHead={Math.max(tail, waterHead)}
    />
  );
}

/** Bottom drain — metal pipe straight down or elbowed to either side, with a flowmeter. */
function BottomOutflow({
  layout,
  waterTail = 0,
  waterHead = 0,
  riseLength = 0,
}: {
  layout: BioreactorLayout;
  waterTail?: number;
  waterHead?: number;
  riseLength?: number;
}) {
  return (
    <VesselWaterPipe
      run={layout.outflow}
      className="br-outflow"
      equipKey="outflow"
      waterColor={APPLE_DEPTH_COLORS.blue}
      waterWidth={OUTFLOW_WATER_WIDTH}
      waterTail={Math.max(riseLength, waterTail) - riseLength}
      waterHead={waterHead - riseLength}
    />
  );
}

const IMPELLER_BLADES = 6;
const IMPELLER_CX = 100;
const IMPELLER_INNER_R = 24; // discRx(34) - 10
const IMPELLER_OUTER_R = 82;
const IMPELLER_BLADE_H = 50;
const IMPELLER_CY = 32;

type BladeLayout = { x: number; width: number; depth: number };

function layoutImpellerBlades(
  angleRad: number,
  phaseRad: number,
): BladeLayout[] {
  const blades: BladeLayout[] = [];
  for (let i = 0; i < IMPELLER_BLADES; i++) {
    const a = angleRad + phaseRad + (i * Math.PI * 2) / IMPELLER_BLADES;
    const cos = Math.cos(a);
    const span = Math.abs(cos) * (IMPELLER_OUTER_R - IMPELLER_INNER_R);
    const width = Math.max(8, span);
    const mid = IMPELLER_CX + cos * ((IMPELLER_INNER_R + IMPELLER_OUTER_R) / 2);
    blades.push({ x: mid - width / 2, width, depth: Math.sin(a) });
  }
  return blades;
}

/** Apply blade geometry to existing <rect> nodes without React re-render. */
function paintImpellerBlades(
  svg: SVGSVGElement | null,
  angleRad: number,
  phaseRad: number,
) {
  if (!svg) return;
  const blades = layoutImpellerBlades(angleRad, phaseRad).sort(
    (a, b) => a.depth - b.depth,
  );
  const rects = svg.querySelectorAll<SVGRectElement>("[data-blade]");
  for (let k = 0; k < blades.length; k++) {
    const rect = rects[k];
    if (!rect) continue;
    rect.setAttribute("x", String(blades[k].x));
    rect.setAttribute("width", String(blades[k].width));
  }
}

/**
 * Side-view Rushton: thin disc, rectangular blades standing on the rim.
 * Memoized + static JSX so parent slider re-renders never reset blade attrs.
 */
const ImpellerRotorSvg = memo(function ImpellerRotorSvg({
  phaseRad = 0,
}: {
  phaseRad?: number;
}) {
  const svgRef = useRef<SVGSVGElement>(null);
  const initial = layoutImpellerBlades(0.35, phaseRad).sort(
    (a, b) => a.depth - b.depth,
  );

  return (
    <svg
      ref={svgRef}
      className="agitator__rotor"
      viewBox="0 0 200 64"
      width="190"
      height="64"
      aria-hidden
      data-impeller-rotor
      data-phase={phaseRad}
    >
      {initial.map((blade, i) => (
        <rect
          key={i}
          data-blade={i}
          x={blade.x}
          y={IMPELLER_CY - IMPELLER_BLADE_H / 2}
          width={blade.width}
          height={IMPELLER_BLADE_H}
          rx={1.5}
          fill="#2c2c2c"
          stroke="#0a0a0a"
          strokeWidth={1}
        />
      ))}
      <ellipse
        cx={IMPELLER_CX}
        cy={IMPELLER_CY}
        rx={34}
        ry={4.5}
        fill="#1c1c1c"
        stroke="#0a0a0a"
        strokeWidth={1}
      />
      <ellipse
        cx={IMPELLER_CX}
        cy={IMPELLER_CY - 1}
        rx={29}
        ry={1.6}
        fill="#3a3a3a"
        opacity={0.55}
      />
      <circle
        cx={IMPELLER_CX}
        cy={IMPELLER_CY}
        r={7}
        fill="#3a3a3a"
        stroke="#0a0a0a"
        strokeWidth={1}
      />
    </svg>
  );
});

const STIRRER_COUPLING_STRIPES = Array.from(
  { length: 10 },
  (_, i) => `M${-18 + i * 5} -46V-22`,
).join("");

/**
 * Overhead electric stirrer motor, coupling lantern, and sanitary lid seal.
 * Local `(0, 0)` sits at `(shaftCenterX, outerLidY)`.
 */
export function StirrerMotorDrive({
  running,
  style,
}: {
  running: boolean;
  style?: CSSProperties;
}) {
  const prefix = useId().replace(/:/g, "");
  const clipId = `${prefix}-stirrer-hub`;

  return (
    <svg
      className="agitator__motor-svg"
      viewBox="-44 -126 88 134"
      width={88}
      height={134}
      style={style}
      overflow="visible"
      aria-hidden
    >
      <defs>
        <filter
          id={`${prefix}-metal`}
          x="-30%"
          y="-30%"
          width="160%"
          height="160%"
        >
          <feDropShadow
            dx="1"
            dy="2"
            stdDeviation="1.2"
            floodColor="#000"
            floodOpacity="0.18"
          />
        </filter>
        <clipPath id={clipId}>
          <rect x={-6.8} y={-45} width={13.6} height={9.5} rx={1.6} />
          <rect x={-6.8} y={-32.5} width={13.6} height={9.5} rx={1.6} />
        </clipPath>
      </defs>

      <g filter={`url(#${prefix}-metal)`}>
        {/* Sanitary lid mechanical-seal & bolted bearing flange seated flush on y = 0 */}
        <rect
          x={-15}
          y={-6.5}
          width={30}
          height={6.5}
          rx={1.5}
          fill={PIPE_METAL.flange}
          stroke={PIPE_METAL.stroke}
          strokeWidth={1.5}
        />
        <circle cx={-10.5} cy={-3.25} r={1.35} fill={PIPE_METAL.bolt} />
        <circle cx={10.5} cy={-3.25} r={1.35} fill={PIPE_METAL.bolt} />
        <rect
          x={-9}
          y={-15}
          width={18}
          height={8.5}
          rx={1.4}
          fill={PIPE_FILL}
          stroke={PIPE_METAL.stroke}
          strokeWidth={1.5}
        />
        <rect
          x={-6.5}
          y={-13.5}
          width={4}
          height={5.5}
          rx={1}
          fill={PIPE_METAL.core}
          opacity={0.6}
        />

        {/* Open coupling lantern yoke framing the lengthened drive shaft */}
        <rect
          x={-13}
          y={-54}
          width={4.6}
          height={39}
          rx={1}
          fill={PIPE_FILL}
          stroke={PIPE_METAL.stroke}
          strokeWidth={1.4}
        />
        <rect
          x={8.4}
          y={-54}
          width={4.6}
          height={39}
          rx={1}
          fill={PIPE_FILL}
          stroke={PIPE_METAL.stroke}
          strokeWidth={1.4}
        />
        <rect
          x={-16}
          y={-59}
          width={32}
          height={5.2}
          rx={1.5}
          fill={PIPE_METAL.flange}
          stroke={PIPE_METAL.stroke}
          strokeWidth={1.5}
        />

        {/* Split flexible shaft coupling (animates while stirrer is running) */}
        <rect
          x={-6.8}
          y={-45}
          width={13.6}
          height={9.5}
          rx={1.6}
          fill={PIPE_METAL.flange}
          stroke={PIPE_METAL.stroke}
          strokeWidth={1.4}
        />
        <rect
          x={-5.6}
          y={-35.5}
          width={11.2}
          height={3}
          fill="#1e293b"
          stroke={PIPE_METAL.stroke}
          strokeWidth={1}
        />
        <rect
          x={-6.8}
          y={-32.5}
          width={13.6}
          height={9.5}
          rx={1.6}
          fill={PIPE_METAL.flange}
          stroke={PIPE_METAL.stroke}
          strokeWidth={1.4}
        />
        <g clipPath={`url(#${clipId})`}>
          <g className={running ? "agitator__coupling-spin" : undefined}>
            <path
              d={STIRRER_COUPLING_STRIPES}
              stroke={PIPE_METAL.bolt}
              strokeOpacity={0.68}
              strokeWidth={1.6}
            />
          </g>
        </g>

        {/* Side electrical terminal box + cable gland + status LED */}
        <rect
          x={-30}
          y={-98}
          width={9}
          height={22}
          rx={2}
          fill={PIPE_FILL}
          stroke={PIPE_METAL.stroke}
          strokeWidth={1.6}
        />
        <rect
          x={-28}
          y={-76}
          width={5}
          height={4.5}
          rx={1}
          fill="#2a2a2a"
          stroke={PIPE_METAL.stroke}
          strokeWidth={1}
        />

        {/* Vertical finned TEFC electric drive motor + bottom mounting flange */}
        <rect
          x={-23}
          y={-65}
          width={46}
          height={6}
          rx={2}
          fill={PIPE_METAL.flange}
          stroke={PIPE_METAL.stroke}
          strokeWidth={1.6}
        />
        <circle cx={-17.5} cy={-62} r={1.5} fill={PIPE_METAL.bolt} />
        <circle cx={17.5} cy={-62} r={1.5} fill={PIPE_METAL.bolt} />
        <rect
          x={-21}
          y={-107}
          width={42}
          height={42}
          rx={3.5}
          fill={PIPE_FILL}
          stroke={PIPE_METAL.stroke}
          strokeWidth={1.8}
        />
        <rect
          x={-17}
          y={-104}
          width={8}
          height={36}
          rx={2}
          fill={PIPE_METAL.core}
          opacity={0.5}
        />
        <path
          d="M-13 -102V-70M-6.5 -102V-70M0 -102V-70M6.5 -102V-70M13 -102V-70"
          stroke={PIPE_METAL.bolt}
          strokeOpacity={0.55}
          strokeWidth={1.7}
          strokeLinecap="round"
        />

        {/* Tapered top cast fan cowl / cooling shroud */}
        <path
          d="M-21 -107L-18 -116Q-16 -120 -8 -120H8Q16 -120 18 -116L21 -107Z"
          fill={PIPE_METAL.flange}
          stroke={PIPE_METAL.stroke}
          strokeWidth={1.8}
          strokeLinejoin="round"
        />
        <path
          d="M-11 -113H11M-8 -116.5H8"
          stroke={PIPE_METAL.bolt}
          strokeOpacity={0.65}
          strokeWidth={1.5}
          strokeLinecap="round"
        />
      </g>

      {/* Run status LED on terminal box (unfiltered so glow stays crisp) */}
      <circle
        cx={-25.5}
        cy={-87}
        r={2.8}
        fill={running ? "#3dd68c" : "#858b97"}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1}
        style={
          running
            ? {
                filter:
                  "drop-shadow(0 0 3px color-mix(in srgb, #3dd68c 75%, transparent))",
              }
            : undefined
        }
      />
    </svg>
  );
}

/**
 * Owns the impeller rAF loop. Updates SVG attributes directly — no setState.
 */
export function SpinningAgitator({
  rotorNorm,
  cavitationStrength,
  stages = 2,
  style,
}: {
  rotorNorm: number;
  /** 0–1 foam intensity on the discs (≥40% fill & high RPM). */
  cavitationStrength: number;
  /** Compact / single-zone vessels can use a single Rushton disc. */
  stages?: 1 | 2;
  style?: CSSProperties;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const angleRef = useRef(0.35);
  const speedRef = useRef(rotorNorm);
  speedRef.current = rotorNorm;
  const dual = stages === 2;

  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    const root = rootRef.current;
    const svgs = root
      ? Array.from(
          root.querySelectorAll<SVGSVGElement>("[data-impeller-rotor]"),
        )
      : [];

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const speed = speedRef.current;
      if (speed > 0) {
        angleRef.current += (0.7 + speed * 11) * dt;
        for (const svg of svgs) {
          const phase = Number(svg.dataset.phase || 0);
          paintImpellerBlades(svg, angleRef.current, phase);
        }
      }
      frame = requestAnimationFrame(tick);
    };

    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [stages]);

  // Faster boil as tip speed rises — ~0.28s at onset, ~0.08s at 300 rpm
  const cavitationPeriod = `${(0.28 - cavitationStrength * 0.2).toFixed(3)}s`;

  return (
    <div
      className="agitator"
      data-equip-key="stirrer"
      style={style}
      aria-hidden
      ref={rootRef}
    >
      <div className="agitator__shaft" />
      <StirrerMotorDrive running={rotorNorm > 0} />
      {dual ? (
        <div className="agitator__stage agitator__stage--upper">
          <ImpellerRotorSvg />
        </div>
      ) : null}
      <div className="agitator__stage agitator__stage--lower">
        <ImpellerRotorSvg phaseRad={Math.PI / IMPELLER_BLADES} />
      </div>
      {cavitationStrength > 0 ? (
        <>
          {dual ? (
            <div
              className="agitator__cavitation agitator__cavitation--upper is-on"
              style={
                {
                  ["--cavitation-strength" as string]: String(
                    0.55 + cavitationStrength * 0.45,
                  ),
                  ["--cavitation-period" as string]: cavitationPeriod,
                } as CSSProperties
              }
            />
          ) : null}
          <div
            className="agitator__cavitation agitator__cavitation--lower is-on"
            style={
              {
                ["--cavitation-strength" as string]: String(
                  0.6 + cavitationStrength * 0.4,
                ),
                ["--cavitation-period" as string]: cavitationPeriod,
              } as CSSProperties
            }
          />
        </>
      ) : null}
    </div>
  );
}

function BioreactorCard(props: BioreactorCardProps) {
  const rotorVal = props.rotorVal ?? 0;
  const rotorNorm = Math.min(1, Math.max(0, rotorVal / ROTOR_MAX_RPM));
  const aeratorVal = props.aeratorVal ?? 0;
  const jacketMode = props.jacketMode ?? "idle";
  const doseMode = props.doseMode ?? "idle";
  const jacketAwaitExternal = Boolean(props.jacketAwaitExternal);
  const doseAwaitExternal = Boolean(props.doseAwaitExternal);
  const airAwaitExternal = Boolean(props.airAwaitExternal);
  const ports = props.ports ?? defaultPorts();
  // What sits in the ports decides the dose valve and the sensors.
  const equipment = {
    ...defaultEquipment(),
    ...props.equipment,
    ...equipmentFlagsFromPorts(ports),
  };
  const geometry = props.geometry ?? defaultBioreactorGeometry();
  const vesselShape = props.vesselShape ?? "capsule";
  const piping = props.piping ?? defaultPiping();
  const layout = useMemo(
    () =>
      layoutFromGeometry(
        geometry,
        vesselShape,
        piping,
        ports,
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      geometry.height_m,
      geometry.diameter_m,
      vesselShape,
      piping.inlet,
      piping.outlet,
      piping.standard,
      piping.inletSize,
      piping.outletSize,
      JSON.stringify(ports),
    ],
  );
  const airActive = Boolean(equipment.aerator && aeratorVal > 0);
  const [airAtSparger, setAirAtSparger] = useState(airActive);
  useEffect(() => {
    if (!equipment.aerator || aeratorVal <= 0) setAirAtSparger(false);
  }, [equipment.aerator, aeratorVal]);
  const bubbleAeratorVal = airActive && airAtSparger ? aeratorVal : 0;

  const drainAnim = props.drainAnim;
  const inletFill = props.inletFill;
  const rawFillUnits =
    props.fillUnits ?? Math.round(VESSEL_MAX_FILL_UNITS * 0.92);
  const levelFillUnits =
    drainAnim?.isLevelFrozen && drainAnim.frozenFillUnits != null
      ? drainAnim.frozenFillUnits
      : rawFillUnits;

  // While a click-to-dose (or remote) fill/drain owns the level, follow exactly.
  // The old spring chase overshot the target then settled back.
  const levelFollowExact = Boolean(
    inletFill?.isAnimating ||
    (drainAnim?.isAnimating && !drainAnim.isLevelFrozen),
  );

  const { displayFillUnits, fillVelocity: levelVelocity } = useSpringFillUnits(
    levelFillUnits,
    { stiffness: 120, damping: 0.68, followExact: levelFollowExact },
  );

  const waveVelocity =
    levelVelocity + (bubbleAeratorVal / 100) * 28 + rotorNorm * 20;

  const fillRatioRaw = displayFillUnits / VESSEL_MAX_FILL_UNITS;
  const fillRatio = Math.max(0.05, fillRatioRaw);
  const waterPct = Math.max(0, fillRatioRaw) * 100;
  // Sparger sits at a fixed absolute height. The bubble canvas is only as tall as
  // the current water column, so convert that absolute height into a % of the
  // filled column — do not clamp down or the plume slides with the level.
  const spargerSpawnBottomPct = Math.min(
    92,
    Math.max(
      2,
      layout.aerator.spawnBottomPctAtFull / Math.max(0.05, fillRatioRaw),
    ),
  );
  /** Soft foam on the discs — ≥40% fill and rotor above half speed. */
  const cavitationStrength =
    waterPct >= 40 && rotorNorm > 0.5
      ? Math.min(1, (rotorNorm - 0.5) / 0.5)
      : 0;

  const showInletWater = Boolean(inletFill && inletFill.head > inletFill.tail);
  const showDrainWater = Boolean(drainAnim && drainAnim.head > drainAnim.tail);
  const drainRiseLength =
    Math.min(1, Math.max(0, levelFillUnits / VESSEL_MAX_FILL_UNITS)) *
    layout.outflow.columnHeight;
  const inletPipeLen = layout.fillInlet.pipePathLength;
  const columnH = layout.waterClip.height;
  const surfaceYInClip = (1 - fillRatioRaw) * columnH;
  const fillStreamX = layout.fillInlet.centerX - layout.waterClip.left - 5;
  const STREAM_W = 10;

  // Falling fill column — air gap only (never draw through the water body).
  let fillStream: { top: number; height: number } | null = null;
  if (showInletWater && inletFill) {
    const fallTail = Math.max(inletPipeLen, inletFill.tail);
    const streamTop = Math.max(
      0,
      layout.fillInlet.tipY - layout.waterClip.top + (fallTail - inletPipeLen),
    );
    const leadingFall = inletFill.head - fallTail;
    const airGap = surfaceYInClip - streamTop;
    const streamHeight = inletFill.connectedToSurface
      ? Math.max(0, airGap)
      : Math.min(leadingFall, Math.max(0, airGap));
    if (inletFill.head > inletPipeLen && streamHeight >= 2 && airGap > 1) {
      fillStream = { top: streamTop, height: streamHeight };
    }
  }

  // In-vessel drain column omitted — water in the outlet pipe is enough,
  // and a cyan strip through the tank reads as a bug.

  return (
    <div
      style={{
        position: "absolute",
        width: layout.cardWidth,
        height: layout.cardHeight,
        transform: `translate(${props.translateX}px, ${props.translateY}px) scale(${props.scale})`,
        userSelect: "none",
        ...layoutCssVars(layout),
      }}
      onMouseDown={(event) => {
        props.onMouseDown(event);
      }}
    >
      <div className="wrapper" style={layoutCssVars(layout)}>
        <div className="reaction_chamber-backdrop" />

        <FillInletPipe
          layout={layout}
          waterTail={
            showInletWater && inletFill
              ? Math.min(inletFill.tail, inletPipeLen)
              : 0
          }
          waterHead={
            showInletWater && inletFill
              ? Math.min(inletFill.head, inletPipeLen)
              : 0
          }
        />

        {equipment.outflow ? (
          <BottomOutflow
            layout={layout}
            waterTail={showDrainWater && drainAnim ? drainAnim.tail : 0}
            waterHead={showDrainWater && drainAnim ? drainAnim.head : 0}
            riseLength={drainRiseLength}
          />
        ) : null}

        {equipment.aerator ? (
          <AeratorSupply
            aeratorVal={aeratorVal}
            layout={layout}
            awaitExternal={airAwaitExternal}
            onAirAtSpargerChange={setAirAtSparger}
          />
        ) : null}

        {equipment.stirrer ? (
          <SpinningAgitator
            rotorNorm={rotorNorm}
            cavitationStrength={cavitationStrength}
            stages={layout.impeller.stages}
          />
        ) : null}

        {/* Exterior weld-neck skirts & submerged probes (z-index 2, under the
            water clip and behind the 20 px vessel wall). */}
        <LidPortsSubmerged layout={layout} />

        <div className="br-water-clip">
          {fillStream ? (
            <div
              className="br-fill-stream"
              style={{
                left: fillStreamX,
                top: fillStream.top,
                width: STREAM_W,
                height: fillStream.height,
              }}
              aria-hidden
            />
          ) : null}
          <VesselWaterBody
            fillUnits={displayFillUnits}
            fillVelocity={waveVelocity}
            showSurface={displayFillUnits / VESSEL_MAX_FILL_UNITS < 0.98}
            waveDamping={props.fluidMotion?.waveDamping ?? 1}
            waveSpeed={props.fluidMotion?.waveSpeed ?? 1}
            bubbleCount={0}
          />
          {equipment.aerator || equipment.stirrer ? (
            <StirredBubbleField
              aeratorVal={equipment.aerator ? bubbleAeratorVal : 0}
              rotorNorm={equipment.stirrer ? rotorNorm : 0}
              fillRatio={Math.min(1, displayFillUnits / VESSEL_MAX_FILL_UNITS)}
              spawnBottomPct={spargerSpawnBottomPct}
              spawnLeftRange={layout.aerator.spawnLeftRange ?? [26, 74]}
              impellerLowerFromBottom={layout.impeller.lowerFromBottom}
              impellerUpperFromBottom={layout.impeller.upperFromBottom}
              clipHeightPx={layout.impeller.clipHeight}
              bubbleSpeed={props.fluidMotion?.bubbleSpeed ?? 1}
              bubbleWander={props.fluidMotion?.bubbleWander ?? 1}
              bubbleSize={props.fluidMotion?.bubbleSize ?? 1}
              bubbleFollow={props.fluidMotion?.bubbleFollow ?? 1}
            />
          ) : null}
        </div>

        {equipment.dosing ? (
          <DoseInjectionValve
            mode={doseMode}
            fillUnits={displayFillUnits}
            layout={layout}
            awaitExternal={doseAwaitExternal}
            hasPortMount={ports.slots.includes("dose")}
          />
        ) : null}

        {/* Continuous 20 px vessel shell wall (z-index 3): trims exterior weld-neck
            skirts along the outer dome and hides through-wall bores cleanly. */}
        <div className="reaction_chamber" />

        {equipment.thermal_jacket ? (
          <ThermalJacket
            mode={jacketMode}
            layout={layout}
            awaitExternal={jacketAwaitExternal}
            tempField={props.jacketTempField}
            loopSpan={props.jacketLoopSpan}
          />
        ) : null}

        <LidPorts
          layout={layout}
          activePort={props.activePort ?? null}
          showNumbers={props.portNumbers ?? false}
          tooltips={props.portTooltips ?? false}
          alarms={{
            temperature: Boolean(props.sensorAlarms?.temperature),
            ph: Boolean(props.sensorAlarms?.ph),
          }}
        />
      </div>
    </div>
  );
}

BioreactorCard.displayName = "BioreactorCard";
export default BioreactorCard;

/** Size of the default (capsule) card, for previews that fit it into a box. */
const DEFAULT_LAYOUT = layoutFromGeometry();
export const CARD_WIDTH = DEFAULT_LAYOUT.cardWidth;
export const CARD_HEIGHT = DEFAULT_LAYOUT.cardHeight;
