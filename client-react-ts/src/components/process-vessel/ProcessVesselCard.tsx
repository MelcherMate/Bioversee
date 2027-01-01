import {
  memo,
  useEffect,
  useId,
  useMemo,
  useRef,
  type CSSProperties,
} from "react";
import type { FluidMotionFactors } from "../../lib/bioreactorGeometry";
import {
  CLARIFIER_COAGULANT_OPTIONS,
  type ClarifierFeedwellStyle,
  type ProcessVesselConfig,
} from "../../lib/processVesselConfig";
import { PORT_ITEM_BY_KIND, type PortItemKind } from "../../lib/reactorPorts";
import {
  ROTOR_MAX_RPM,
  SpinningAgitator,
  VesselWaterPipe,
  type DoseMode,
  type JacketMode,
} from "../Canvas/BioreactorCard";
import "../Canvas/Bioreactor.css";
import {
  LID_PORT_FLANGE_H,
  LID_PORT_FLANGE_W,
  LID_PORT_SLEEVE_W,
  waterWidthForOd,
  type PipePort,
} from "../Canvas/bioreactorLayout";
import { APPLE_DEPTH_COLORS } from "../pressure-vessel/apple-depth-style";
import { VESSEL_MAX_FILL_UNITS } from "../pressure-vessel/constants";
import { PIPE_METAL } from "../pressure-vessel/pipe-style";
import type { DrainVisualState } from "../pressure-vessel/useDrainAnimation";
import type { InletFillVisualState } from "../pressure-vessel/useInletFillAnimation";
import { useSpringFillUnits } from "../pressure-vessel/useSpringFillUnits";
import { VesselWaterBody } from "../pressure-vessel/VesselWaterBody";
import { WAVE_SURFACE_Y, WAVE_VIEW_HEIGHT } from "../pressure-vessel/wave-path";
import { WaterSurfaceWave } from "../pressure-vessel/WaterSurfaceWave";
import {
  layoutProcessVessel,
  PV_DOSE_FERRULE_END,
  PV_DOSE_FERRULE_START,
  PV_DOSE_FERRULE_Y,
  type ProcessVesselPort,
} from "./processVesselLayout";
import "./ProcessVessel.css";

export type ProcessVesselCardProps = {
  config: ProcessVesselConfig;
  fillUnits?: number;
  /** Water running in through the inlet pipe (a reactor's Fill animation). */
  inletFill?: InletFillVisualState;
  /** Water leaving through the bottom pipe (a reactor's Drain animation). */
  drainAnim?: DrainVisualState;
  rotorVal?: number;
  cipOn?: boolean;
  outletOpen?: boolean;
  rakeRpm?: number;
  rakeOn?: boolean;
  flocRpm?: number;
  sludgeValveOpen?: boolean;
  sludgeBlanketPct?: number;
  jacketMode?: JacketMode;
  doseMode?: DoseMode;
  coagDoseOn?: boolean;
  /** Setup preview demo flag for spotlighting weir overflow & side launder flow. */
  demoOverflow?: boolean;
  activePort?: number | null;
  portNumbers?: boolean;
  /** Settings preview: a click on a nozzle selects it in the ports editor. */
  onPortClick?: (index: number) => void;
  fluidMotion?: FluidMotionFactors;
  translateX: number;
  translateY: number;
  scale: number;
  onMouseDown?: (event: React.MouseEvent) => void;
};

/** Radial floc particles emerging beneath the stilling feedwell / flared bell skirt. */
const RADIAL_FLOC_SEEDS = Array.from({ length: 18 }, (_, i) => {
  const side = i % 2 === 0 ? -1 : 1;
  const band = Math.floor(i / 2);
  const spread01 = ((band * 37) % 100) / 100;
  return {
    side,
    spread01,
    yJitter: (i * 11) % 28,
    driftX: side * (16 + ((i * 13) % 34)),
    driftY: 96 + ((i * 17) % 44),
    r: 1.9 + (i % 3) * 0.72,
    delay: `${((i * 0.29) % 3.8).toFixed(2)}s`,
  };
});

/** Inclined-channel floc particles sliding down 60-degree lamella plate packs. */
const LAMELLA_FLOC_SEEDS = Array.from({ length: 12 }, (_, i) => {
  const side = i < 6 ? -1 : 1;
  const plateIdx = i % 6;
  return {
    side,
    plateIdx,
    yOffset: (i * 13) % 26,
    r: 2.0 + (i % 2) * 0.65,
    delay: `${((i * 0.34) % 3.2).toFixed(2)}s`,
  };
});

/** Thickened solids granules creeping down the 60-deg hopper slope toward the apex. */
const CONE_SLUDGE_SEEDS = Array.from({ length: 8 }, (_, i) => {
  const side = i % 2 === 0 ? -1 : 1;
  const frac = 0.28 + ((i * 19) % 55) / 100;
  return {
    side,
    frac,
    r: 2.4 + (i % 3) * 0.7,
    delay: `${((i * 0.55) % 4.4).toFixed(2)}s`,
  };
});

function lerpChannel(a: number, b: number, t: number): number {
  return Math.round(a + (b - a) * t);
}

/** Smooth steel shading from deep back (0) -> outer turnaround (0.5) -> bright front (1). */
function steelShade(depth01: number): string {
  const u = Math.min(1, Math.max(0, depth01));
  // #5b6474 -> #9aa3b2 -> #e2e8f0
  if (u < 0.5) {
    const t = u * 2;
    return `rgb(${lerpChannel(91, 154, t)}, ${lerpChannel(100, 163, t)}, ${lerpChannel(116, 178, t)})`;
  }
  const t = (u - 0.5) * 2;
  return `rgb(${lerpChannel(154, 226, t)}, ${lerpChannel(163, 232, t)}, ${lerpChannel(178, 240, t)})`;
}

/** Smooth squeegee blade fill from back (#334155) -> turnaround (#4b5563) -> front (#64748b). */
function bladeShade(depth01: number): string {
  const u = Math.min(1, Math.max(0, depth01));
  return `rgb(${lerpChannel(45, 100, u)}, ${lerpChannel(55, 116, u)}, ${lerpChannel(72, 139, u)})`;
}

/** Smooth anodized hydrofoil paddle fill from back (#0369a1) -> turnaround (#0ea5e9) -> front (#38bdf8). */
function paddleShade(depth01: number): string {
  const u = Math.min(1, Math.max(0, depth01));
  if (u < 0.5) {
    const t = u * 2;
    return `rgb(${lerpChannel(3, 14, t)}, ${lerpChannel(105, 165, t)}, ${lerpChannel(161, 233, t)})`;
  }
  const t = (u - 0.5) * 2;
  return `rgb(${lerpChannel(14, 56, t)}, ${lerpChannel(165, 189, t)}, ${lerpChannel(233, 248, t)})`;
}

function ModularPortRow({
  ports,
  activePort = null,
  showNumbers = false,
  doseEquipKey,
  doseColor,
  doseActive,
  doseJetLen = 96,
  txGradId,
  onPortClick,
}: {
  onPortClick?: (index: number) => void;
  ports: ProcessVesselPort[];
  activePort?: number | null;
  showNumbers?: boolean;
  doseEquipKey: string;
  doseColor: string;
  doseActive: boolean;
  doseJetLen?: number;
  txGradId: string;
}) {
  return (
    <g>
      {ports.map((p) => {
        const item: PortItemKind | null = p.item;
        const meta = item ? PORT_ITEM_BY_KIND[item] : null;
        const isActive = activePort === p.index;
        const sleeveHalf = LID_PORT_SLEEVE_W / 2;
        const flangeHalf = LID_PORT_FLANGE_W / 2;
        const flangeTopY = p.flangeTopY;

        return (
          <g
            key={p.index}
            data-port={p.index}
            data-equip-key={item === "dose" ? doseEquipKey : undefined}
            style={{
              cursor: onPortClick ? "pointer" : undefined,
              pointerEvents: onPortClick ? "auto" : undefined,
            }}
            onClick={onPortClick ? () => onPortClick(p.index) : undefined}
          >
            {/* Click hit target */}
            <rect
              x={p.x - 18}
              y={flangeTopY - 28}
              width={36}
              height={48}
              fill="transparent"
            />
            {isActive ? (
              <circle
                cx={p.x}
                cy={flangeTopY - 11}
                r={19}
                fill="rgba(14, 165, 233, 0.2)"
                stroke="#0ea5e9"
                strokeWidth={2}
              />
            ) : null}

            {/* Submerged probe stem below the bridge/lid */}
            {meta && item !== "dose" && meta.mount !== "headspace" ? (
              <g pointerEvents="none">
                <rect
                  x={p.x - 2.3}
                  y={p.lidY + 2}
                  width={4.6}
                  height={
                    meta.mount === "ultrasonic"
                      ? 24
                      : meta.mount === "hydrostatic"
                        ? Math.round(p.stemLen * 1.15)
                        : p.stemLen
                  }
                  rx={2}
                  fill="#d4d8e0"
                  stroke="#475569"
                  strokeWidth={1.1}
                />
                <rect
                  x={p.x - 4.2}
                  y={
                    p.lidY +
                    (meta.mount === "ultrasonic"
                      ? 18
                      : meta.mount === "hydrostatic"
                        ? Math.round(p.stemLen * 1.15) - 10
                        : p.stemLen - 10)
                  }
                  width={8.4}
                  height={12}
                  rx={2.5}
                  fill={meta.accent}
                  stroke="#1e293b"
                  strokeWidth={1}
                />
              </g>
            ) : null}

            {/* Coagulant / chemical dose valve + animated injection stream */}
            {item === "dose" ? (
              <g pointerEvents="none">
                <rect
                  x={p.x + PV_DOSE_FERRULE_START}
                  y={flangeTopY + PV_DOSE_FERRULE_Y - 4}
                  width={PV_DOSE_FERRULE_END - PV_DOSE_FERRULE_START}
                  height={8}
                  rx={2}
                  fill={PIPE_METAL.flange}
                  stroke={PIPE_METAL.stroke}
                  strokeWidth={1.4}
                />
                <rect
                  x={p.x - 8.5}
                  y={flangeTopY - 19}
                  width={17}
                  height={19}
                  rx={3.2}
                  fill="#d4d8e0"
                  stroke={PIPE_METAL.stroke}
                  strokeWidth={1.5}
                />
                <rect
                  x={p.x - 7}
                  y={flangeTopY - 26}
                  width={14}
                  height={5.5}
                  rx={2}
                  fill={doseColor}
                  stroke="#1e293b"
                  strokeWidth={1.2}
                />
                <circle
                  cx={p.x}
                  cy={flangeTopY - 9.5}
                  r={2.4}
                  fill={doseActive ? "#22c55e" : "#64748b"}
                />
                {/* Stainless internal lance tube */}
                <rect
                  x={p.x - 1.8}
                  y={p.lidY + 2}
                  width={3.6}
                  height={22}
                  rx={1.4}
                  fill="#cbd5e1"
                  stroke="#475569"
                  strokeWidth={0.9}
                />
                {doseActive ? (
                  <g>
                    <line
                      className="pv-dose-stream"
                      x1={p.x}
                      y1={p.lidY + 24}
                      x2={p.x}
                      y2={p.lidY + doseJetLen}
                      stroke={doseColor}
                      strokeWidth={3.2}
                      strokeLinecap="round"
                    />
                    <ellipse
                      cx={p.x}
                      cy={p.lidY + doseJetLen}
                      rx={7}
                      ry={2.6}
                      fill={doseColor}
                      opacity={0.55}
                    />
                  </g>
                ) : null}
              </g>
            ) : null}

            {/* Sanitary weld-neck sleeve & port flange */}
            <rect
              x={p.x - sleeveHalf}
              y={p.flangeBottomY - 0.5}
              width={LID_PORT_SLEEVE_W}
              height={Math.max(2, p.sleeveMaxOuterY - p.flangeBottomY + 3.5)}
              fill={PIPE_METAL.core}
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.2}
            />
            <rect
              x={p.x - flangeHalf}
              y={flangeTopY}
              width={LID_PORT_FLANGE_W}
              height={LID_PORT_FLANGE_H}
              rx={1.4}
              fill={PIPE_METAL.flange}
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.2}
            />

            {/* Gold industrial transmitter housing or blind sanitary cap */}
            {meta && item !== "dose" ? (
              <g transform={`translate(${p.x} ${flangeTopY})`}>
                <rect
                  x={-13.5}
                  y={-22}
                  width={27}
                  height={21}
                  rx={4.5}
                  fill={`url(#${txGradId})`}
                  stroke="#92600a"
                  strokeWidth={1.4}
                />
                <rect
                  x={-10}
                  y={-18.2}
                  width={20}
                  height={11}
                  rx={2}
                  fill="#0f172a"
                />
                <text
                  x={0}
                  y={-10.3}
                  textAnchor="middle"
                  fontSize={meta.short.length > 2 ? 6.2 : 7.4}
                  fontWeight={800}
                  fill="#f8fafc"
                  fontFamily="system-ui, sans-serif"
                >
                  {meta.short}
                </text>
                <circle cx={8.4} cy={-3.8} r={2.1} fill="#22c55e" />
              </g>
            ) : !meta ? (
              <rect
                x={p.x - flangeHalf + 1}
                y={flangeTopY - 3.5}
                width={LID_PORT_FLANGE_W - 2}
                height={3.5}
                rx={1.2}
                fill={PIPE_METAL.base}
                stroke={PIPE_METAL.stroke}
                strokeWidth={1.1}
              />
            ) : null}

            {/* Setup preview nozzle badge N1..N8 */}
            {showNumbers ? (
              <g transform={`translate(${p.x} ${p.lidY + 15})`} pointerEvents="none">
                <rect
                  x={-10.5}
                  y={-7}
                  width={21}
                  height={14}
                  rx={4}
                  fill={isActive ? "#0ea5e9" : "rgba(15, 23, 42, 0.82)"}
                />
                <text
                  x={0}
                  y={3}
                  textAnchor="middle"
                  fontSize={8.5}
                  fontWeight={700}
                  fill="#ffffff"
                  fontFamily="system-ui, sans-serif"
                >
                  N{p.index + 1}
                </text>
              </g>
            ) : null}
          </g>
        );
      })}
    </g>
  );
}

function VesselJacketOverlay({
  vessel,
  nozzles,
  mode,
}: {
  vessel: { left: number; top: number; right: number; bottom: number; radius: number };
  /** Supply and return stubs, each from the jacket wall out to its pipe port. */
  nozzles: PipePort[];
  mode: JacketMode;
}) {
  const active = mode === "warm" || mode === "cold";
  const liquidColor =
    mode === "warm"
      ? "#e11d48"
      : mode === "cold"
        ? APPLE_DEPTH_COLORS.cyan
        : "#94a3b8";
  const chamberFill =
    mode === "warm"
      ? "rgba(225, 29, 72, 0.28)"
      : mode === "cold"
        ? "rgba(56, 189, 248, 0.34)"
        : "rgba(159, 165, 178, 0.28)";
  const jTop = vessel.top + 48;
  const jH = Math.max(76, vessel.bottom - jTop - 10);
  return (
    <g data-equip-key="thermal_jacket">
      {/* Left & right annular jacket shells */}
      {[-1, 1].map((side) => {
        const x = side < 0 ? vessel.left - 18 : vessel.right;
        const midX = x + 9;
        return (
          <g key={side}>
            <rect
              x={x}
              y={jTop}
              width={18}
              height={jH}
              rx={5}
              fill={PIPE_METAL.core}
              stroke={PIPE_METAL.stroke}
              strokeWidth={2}
            />
            <rect
              x={x + 2.5}
              y={jTop + 3}
              width={13}
              height={Math.max(8, jH - 6)}
              rx={3}
              fill={chamberFill}
            />
            {active ? (
              <line
                className="pv-pipe-flow-dash"
                x1={midX}
                y1={side < 0 ? jTop + jH - 8 : jTop + 8}
                x2={midX}
                y2={side < 0 ? jTop + 8 : jTop + jH - 8}
                stroke={liquidColor}
                strokeWidth={3.2}
                strokeLinecap="round"
              />
            ) : null}
          </g>
        );
      })}
      {/* Supply & return side nozzles */}
      {nozzles.map((port, idx) => {
        const left = port.side === "left";
        const wallX = left ? vessel.left - 18 : vessel.right + 18;
        const x0 = Math.min(wallX, port.x);
        const x1 = Math.max(wallX, port.x);
        return (
          <g key={`${port.side}-${port.y}-${idx}`}>
            <rect
              x={x0}
              y={port.y - 8}
              width={x1 - x0}
              height={16}
              fill={PIPE_METAL.base}
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.8}
            />
            {active ? (
              <line
                className="pv-pipe-flow-dash"
                x1={idx === 0 ? port.x : wallX}
                y1={port.y}
                x2={idx === 0 ? wallX : port.x}
                y2={port.y}
                stroke={liquidColor}
                strokeWidth={4}
              />
            ) : null}
            <rect
              x={left ? port.x : port.x - 7}
              y={port.y - 12}
              width={7}
              height={24}
              rx={2}
              fill={PIPE_METAL.flange}
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.5}
            />
          </g>
        );
      })}
    </g>
  );
}

/**
 * The falling fill column between the inlet tip and the water surface, in card
 * coordinates. Same rules as a reactor's: it only spans the air gap, and its tail
 * leaves the tip once the inlet pipe has run empty.
 */
function fillStreamBox(
  inletFill: InletFillVisualState | undefined,
  pipeLen: number,
  tipY: number,
  surfaceY: number
): { top: number; height: number } | null {
  if (!inletFill || inletFill.head <= inletFill.tail) return null;
  const fallTail = Math.max(pipeLen, inletFill.tail);
  const top = tipY + (fallTail - pipeLen);
  const leadingFall = inletFill.head - fallTail;
  const airGap = surfaceY - top;
  const height = inletFill.connectedToSurface
    ? Math.max(0, airGap)
    : Math.min(leadingFall, Math.max(0, airGap));
  if (inletFill.head > pipeLen && height >= 2 && airGap > 1) return { top, height };
  return null;
}

const TAU = Math.PI * 2;
const RAKE_BLADE_FRACS = [0.24, 0.46, 0.68, 0.88] as const;

type RakeArmDom = {
  group: SVGGElement | null;
  topChord: SVGLineElement | null;
  slopeChord: SVGLineElement | null;
  strutA: SVGLineElement | null;
  strutB: SVGLineElement | null;
  diagWeb: SVGLineElement | null;
  blades: (SVGRectElement | null)[];
};

type FlocWingDom = {
  group: SVGGElement | null;
  topArm: SVGLineElement | null;
  botArm: SVGLineElement | null;
  midSlat: SVGLineElement | null;
  outerBlade: SVGPathElement | null;
};

type SkimmerDom = {
  group: SVGGElement | null;
  boom: SVGLineElement | null;
  counterBoom: SVGLineElement | null;
  wiper: SVGRectElement | null;
};

function createEmptyRakeArmDom(): RakeArmDom {
  return {
    group: null,
    topChord: null,
    slopeChord: null,
    strutA: null,
    strutB: null,
    diagWeb: null,
    blades: [null, null, null, null],
  };
}

function createEmptyFlocWingDom(): FlocWingDom {
  return {
    group: null,
    topArm: null,
    botArm: null,
    midSlat: null,
    outerBlade: null,
  };
}

function createEmptySkimmerDom(): SkimmerDom {
  return {
    group: null,
    boom: null,
    counterBoom: null,
    wiper: null,
  };
}

function slopeYAtFrac(frac: number, coneTopY: number, coneApexY: number): number {
  return coneApexY + frac * (coneTopY - coneApexY);
}

function applyRakeArmPose(
  dom: RakeArmDom,
  u: number,
  z: number,
  cx: number,
  rakeReach: number,
  coneTopY: number,
  coneApexY: number
) {
  const depth01 = (1 + z) / 2;
  const opacity = (0.62 + 0.38 * depth01).toFixed(3);
  const stroke = steelShade(depth01);
  const bFill = bladeShade(depth01);
  const tipX = cx + u * rakeReach;
  const xA = cx + u * rakeReach * 0.36;
  const yA = slopeYAtFrac(0.36, coneTopY, coneApexY);
  const xB = cx + u * rakeReach * 0.68;
  const yB = slopeYAtFrac(0.68, coneTopY, coneApexY);
  const bladeW = 4.2 + 6.4 * Math.abs(z);

  if (dom.group) dom.group.setAttribute("opacity", opacity);
  if (dom.topChord) {
    dom.topChord.setAttribute("x1", cx.toFixed(1));
    dom.topChord.setAttribute("y1", (coneTopY - 4).toFixed(1));
    dom.topChord.setAttribute("x2", tipX.toFixed(1));
    dom.topChord.setAttribute("y2", coneTopY.toFixed(1));
    dom.topChord.setAttribute("stroke", stroke);
  }
  if (dom.slopeChord) {
    dom.slopeChord.setAttribute("x1", cx.toFixed(1));
    dom.slopeChord.setAttribute("y1", coneApexY.toFixed(1));
    dom.slopeChord.setAttribute("x2", tipX.toFixed(1));
    dom.slopeChord.setAttribute("y2", coneTopY.toFixed(1));
    dom.slopeChord.setAttribute("stroke", stroke);
  }
  if (dom.strutA) {
    dom.strutA.setAttribute("x1", xA.toFixed(1));
    dom.strutA.setAttribute("y1", (coneTopY - 2.5).toFixed(1));
    dom.strutA.setAttribute("x2", xA.toFixed(1));
    dom.strutA.setAttribute("y2", yA.toFixed(1));
    dom.strutA.setAttribute("stroke", stroke);
  }
  if (dom.strutB) {
    dom.strutB.setAttribute("x1", xB.toFixed(1));
    dom.strutB.setAttribute("y1", (coneTopY - 1).toFixed(1));
    dom.strutB.setAttribute("x2", xB.toFixed(1));
    dom.strutB.setAttribute("y2", yB.toFixed(1));
    dom.strutB.setAttribute("stroke", stroke);
  }
  if (dom.diagWeb) {
    dom.diagWeb.setAttribute("x1", xA.toFixed(1));
    dom.diagWeb.setAttribute("y1", (coneTopY - 2.5).toFixed(1));
    dom.diagWeb.setAttribute("x2", xB.toFixed(1));
    dom.diagWeb.setAttribute("y2", yB.toFixed(1));
    dom.diagWeb.setAttribute("stroke", stroke);
  }
  RAKE_BLADE_FRACS.forEach((frac, idx) => {
    const el = dom.blades[idx];
    if (!el) return;
    const bx = cx + u * rakeReach * frac - bladeW / 2;
    const by = slopeYAtFrac(frac, coneTopY, coneApexY) - 1;
    el.setAttribute("x", bx.toFixed(1));
    el.setAttribute("y", by.toFixed(1));
    el.setAttribute("width", bladeW.toFixed(1));
    el.setAttribute("fill", bFill);
  });
}

function applySkimmerPose(
  backDom: SkimmerDom,
  frontDom: SkimmerDom,
  angle: number,
  cx: number,
  skimReach: number,
  skimY: number
) {
  const u = Math.cos(angle);
  const z = Math.sin(angle);
  const isFront = z >= 0;
  const activeDom = isFront ? frontDom : backDom;
  const hiddenDom = isFront ? backDom : frontDom;
  if (hiddenDom.group) hiddenDom.group.setAttribute("visibility", "hidden");
  if (!activeDom.group) return;

  const depth01 = (1 + z) / 2;
  const opacity = (0.64 + 0.36 * depth01).toFixed(3);
  const stroke = steelShade(depth01);
  const tipX = cx + u * skimReach;
  const counterX = cx - u * 42;
  const wiperW = 5 + 9 * Math.abs(z);

  activeDom.group.setAttribute("visibility", "visible");
  activeDom.group.setAttribute("opacity", opacity);
  if (activeDom.boom) {
    activeDom.boom.setAttribute("x1", cx.toFixed(1));
    activeDom.boom.setAttribute("y1", (skimY - 3).toFixed(1));
    activeDom.boom.setAttribute("x2", tipX.toFixed(1));
    activeDom.boom.setAttribute("y2", skimY.toFixed(1));
    activeDom.boom.setAttribute("stroke", stroke);
  }
  if (activeDom.counterBoom) {
    activeDom.counterBoom.setAttribute("x1", cx.toFixed(1));
    activeDom.counterBoom.setAttribute("y1", (skimY - 3).toFixed(1));
    activeDom.counterBoom.setAttribute("x2", counterX.toFixed(1));
    activeDom.counterBoom.setAttribute("y2", (skimY - 1).toFixed(1));
    activeDom.counterBoom.setAttribute("stroke", stroke);
  }
  if (activeDom.wiper) {
    activeDom.wiper.setAttribute("x", (tipX - wiperW / 2).toFixed(1));
    activeDom.wiper.setAttribute("y", (skimY - 4).toFixed(1));
    activeDom.wiper.setAttribute("width", wiperW.toFixed(1));
  }
}

function flocBladePolygonPath(
  cx: number,
  u: number,
  z: number,
  topReach: number,
  botReach: number,
  yTop: number,
  yBot: number
): string {
  const halfThick = 1.9 + 3.1 * Math.abs(z);
  const xTop = cx + u * topReach;
  const xBot = cx + u * botReach;
  return `M ${(xTop - halfThick).toFixed(1)} ${yTop} L ${(xTop + halfThick).toFixed(1)} ${yTop} L ${(xBot + halfThick).toFixed(1)} ${yBot} L ${(xBot - halfThick).toFixed(1)} ${yBot} Z`;
}

function applyFlocWingPose(
  dom: FlocWingDom,
  u: number,
  z: number,
  cx: number,
  topReach: number,
  botReach: number,
  yTop: number,
  yBot: number
) {
  const depth01 = (1 + z) / 2;
  const opacity = (0.58 + 0.42 * depth01).toFixed(3);
  const armStroke = steelShade(depth01);
  const bladeFill = paddleShade(depth01);
  const xTop = cx + u * topReach;
  const xBot = cx + u * botReach;
  const xMidTop = cx + u * topReach * 0.54;
  const xMidBot = cx + u * botReach * 0.54;

  if (dom.group) dom.group.setAttribute("opacity", opacity);
  if (dom.topArm) {
    dom.topArm.setAttribute("x1", cx.toFixed(1));
    dom.topArm.setAttribute("y1", (yTop + 8).toFixed(1));
    dom.topArm.setAttribute("x2", xTop.toFixed(1));
    dom.topArm.setAttribute("y2", (yTop + 8).toFixed(1));
    dom.topArm.setAttribute("stroke", armStroke);
  }
  if (dom.botArm) {
    dom.botArm.setAttribute("x1", cx.toFixed(1));
    dom.botArm.setAttribute("y1", (yBot - 8).toFixed(1));
    dom.botArm.setAttribute("x2", xBot.toFixed(1));
    dom.botArm.setAttribute("y2", (yBot - 8).toFixed(1));
    dom.botArm.setAttribute("stroke", armStroke);
  }
  if (dom.midSlat) {
    dom.midSlat.setAttribute("x1", xMidTop.toFixed(1));
    dom.midSlat.setAttribute("y1", (yTop + 4).toFixed(1));
    dom.midSlat.setAttribute("x2", xMidBot.toFixed(1));
    dom.midSlat.setAttribute("y2", (yBot - 4).toFixed(1));
    dom.midSlat.setAttribute("stroke", bladeFill);
  }
  if (dom.outerBlade) {
    dom.outerBlade.setAttribute(
      "d",
      flocBladePolygonPath(cx, u, z, topReach, botReach, yTop, yBot)
    );
    dom.outerBlade.setAttribute("fill", bladeFill);
  }
}

/**
 * True 3D-projected rotary clarifier internals:
 * 1. Opposing two-arm conical Warren-truss scraper rake (back arm behind central
 *    torque column, front arm in front, continuous cosine projection with zero bounce).
 * 2. Architecture-specific cutaway feedwell / underflow plenum / flared solids-contact
 *    reaction bell, with 4-wing 3D orthogonal gate-paddle flocculator inside.
 * 3. Revolving surface scum skimmer arm & floating wiper blade.
 */
function ClarifierMechanism({
  uid,
  cx,
  innerTop,
  splitY,
  inBotY,
  weirY,
  rakeReach,
  skimReach,
  feedwellTopW,
  feedwellBotW,
  feedwellH,
  feedwellStyle,
  inletX,
  inletTipY,
  coagColor,
  hasCoagulant,
  coagActive,
  hasWater,
  lamellaPack,
  lamellaLeftOuterX,
  lamellaRightOuterX,
  skimmer,
  scraper,
  flocMixer,
  rakeSpeed,
  flocSpeed,
}: {
  uid: string;
  cx: number;
  innerTop: number;
  splitY: number;
  inBotY: number;
  weirY: number;
  rakeReach: number;
  skimReach: number;
  feedwellTopW: number;
  feedwellBotW: number;
  feedwellH: number;
  feedwellStyle: ClarifierFeedwellStyle;
  inletX: number;
  inletTipY: number;
  coagColor: string;
  hasCoagulant: boolean;
  coagActive: boolean;
  hasWater: boolean;
  lamellaPack: boolean;
  lamellaLeftOuterX: number;
  lamellaRightOuterX: number;
  skimmer: boolean;
  scraper: boolean;
  flocMixer: boolean;
  rakeSpeed: number;
  flocSpeed: number;
}) {
  const rakeAngleRef = useRef(0.54);
  const flocAngleRef = useRef(0.68);

  const backRakeRef = useRef<RakeArmDom>(createEmptyRakeArmDom());
  const frontRakeRef = useRef<RakeArmDom>(createEmptyRakeArmDom());
  const backSkimRef = useRef<SkimmerDom>(createEmptySkimmerDom());
  const frontSkimRef = useRef<SkimmerDom>(createEmptySkimmerDom());
  const backFlocRefs = useRef<[FlocWingDom, FlocWingDom]>([
    createEmptyFlocWingDom(),
    createEmptyFlocWingDom(),
  ]);
  const frontFlocRefs = useRef<[FlocWingDom, FlocWingDom]>([
    createEmptyFlocWingDom(),
    createEmptyFlocWingDom(),
  ]);

  const coneTopY = splitY + 8;
  const coneApexY = inBotY - 14;
  const skimY = weirY + 7;
  const flocTopY = innerTop + 34;
  const flocBotY = innerTop + Math.min(feedwellH - 18, feedwellStyle === "reaction_bell" ? 142 : 104);
  const flocTopReach = Math.max(20, feedwellTopW / 2 - 16);
  const flocBotReach =
    feedwellStyle === "reaction_bell"
      ? Math.max(32, feedwellBotW / 2 - 30)
      : flocTopReach;

  const geomRef = useRef({
    cx,
    rakeReach,
    skimReach,
    coneTopY,
    coneApexY,
    skimY,
    flocTopReach,
    flocBotReach,
    flocTopY,
    flocBotY,
  });
  geomRef.current = {
    cx,
    rakeReach,
    skimReach,
    coneTopY,
    coneApexY,
    skimY,
    flocTopReach,
    flocBotReach,
    flocTopY,
    flocBotY,
  };

  const syncAllPoses = () => {
    const g = geomRef.current;
    const theta = rakeAngleRef.current;
    const uA = Math.cos(theta);
    const zA = Math.sin(theta);
    const backU = zA < 0 ? uA : -uA;
    const backZ = zA < 0 ? zA : -zA;
    const frontU = -backU;
    const frontZ = -backZ;

    applyRakeArmPose(
      backRakeRef.current,
      backU,
      backZ,
      g.cx,
      g.rakeReach,
      g.coneTopY,
      g.coneApexY
    );
    applyRakeArmPose(
      frontRakeRef.current,
      frontU,
      frontZ,
      g.cx,
      g.rakeReach,
      g.coneTopY,
      g.coneApexY
    );
    applySkimmerPose(
      backSkimRef.current,
      frontSkimRef.current,
      theta + 0.48,
      g.cx,
      g.skimReach,
      g.skimY
    );

    const phi = flocAngleRef.current;
    const backWings: { u: number; z: number }[] = [];
    const frontWings: { u: number; z: number }[] = [];
    for (let k = 0; k < 4; k++) {
      const ang = phi + k * (Math.PI / 2);
      const u = Math.cos(ang);
      const z = Math.sin(ang);
      if (z < 0) backWings.push({ u, z });
      else frontWings.push({ u, z });
    }
    backWings.sort((a, b) => a.z - b.z);
    frontWings.sort((a, b) => a.z - b.z);
    for (let i = 0; i < 2; i++) {
      const bw = backWings[i] ?? { u: i === 0 ? -0.7 : 0.7, z: -0.5 };
      const fw = frontWings[i] ?? { u: i === 0 ? -0.7 : 0.7, z: 0.5 };
      applyFlocWingPose(
        backFlocRefs.current[i]!,
        bw.u,
        bw.z,
        g.cx,
        g.flocTopReach,
        g.flocBotReach,
        g.flocTopY,
        g.flocBotY
      );
      applyFlocWingPose(
        frontFlocRefs.current[i]!,
        fw.u,
        fw.z,
        g.cx,
        g.flocTopReach,
        g.flocBotReach,
        g.flocTopY,
        g.flocBotY
      );
    }
  };

  useEffect(() => {
    syncAllPoses();
  });

  useEffect(() => {
    syncAllPoses();
    if (rakeSpeed <= 0 && flocSpeed <= 0) return;
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (rakeSpeed > 0) {
        rakeAngleRef.current = (rakeAngleRef.current + dt * rakeSpeed) % TAU;
      }
      if (flocSpeed > 0) {
        flocAngleRef.current = (flocAngleRef.current + dt * flocSpeed) % TAU;
      }
      syncAllPoses();
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [rakeSpeed, flocSpeed]);

  const renderRakeArm = (slotRef: React.MutableRefObject<RakeArmDom>, strokeW: number) => (
    <g
      ref={(el) => {
        slotRef.current.group = el;
      }}
    >
      <line
        ref={(el) => {
          slotRef.current.topChord = el;
        }}
        strokeWidth={strokeW * 0.78}
        strokeLinecap="round"
      />
      <line
        ref={(el) => {
          slotRef.current.strutA = el;
        }}
        strokeWidth={2}
        strokeLinecap="round"
      />
      <line
        ref={(el) => {
          slotRef.current.strutB = el;
        }}
        strokeWidth={2}
        strokeLinecap="round"
      />
      <line
        ref={(el) => {
          slotRef.current.diagWeb = el;
        }}
        strokeWidth={1.8}
        strokeLinecap="round"
      />
      <line
        ref={(el) => {
          slotRef.current.slopeChord = el;
        }}
        strokeWidth={strokeW}
        strokeLinecap="round"
      />
      {RAKE_BLADE_FRACS.map((frac, idx) => (
        <rect
          key={frac}
          ref={(el) => {
            slotRef.current.blades[idx] = el;
          }}
          height={10}
          rx={1.6}
          stroke="#1e293b"
          strokeWidth={1.1}
        />
      ))}
    </g>
  );

  const renderSkimmerHalf = (slotRef: React.MutableRefObject<SkimmerDom>) => (
    <g
      data-equip-key="surface_skimmer"
      ref={(el) => {
        slotRef.current.group = el;
      }}
    >
      <line
        ref={(el) => {
          slotRef.current.counterBoom = el;
        }}
        strokeWidth={2.6}
        strokeLinecap="round"
      />
      <line
        ref={(el) => {
          slotRef.current.boom = el;
        }}
        strokeWidth={3.2}
        strokeLinecap="round"
      />
      <rect
        ref={(el) => {
          slotRef.current.wiper = el;
        }}
        height={11}
        rx={2}
        fill="#f59e0b"
        stroke="#78350f"
        strokeWidth={1.2}
      />
    </g>
  );

  const renderFlocWing = (
    wingsRef: React.MutableRefObject<[FlocWingDom, FlocWingDom]>,
    idx: 0 | 1
  ) => (
    <g
      key={idx}
      ref={(el) => {
        wingsRef.current[idx].group = el;
      }}
    >
      <line
        ref={(el) => {
          wingsRef.current[idx].topArm = el;
        }}
        strokeWidth={2.8}
        strokeLinecap="round"
      />
      <line
        ref={(el) => {
          wingsRef.current[idx].botArm = el;
        }}
        strokeWidth={2.8}
        strokeLinecap="round"
      />
      <line
        ref={(el) => {
          wingsRef.current[idx].midSlat = el;
        }}
        strokeWidth={2.2}
        strokeLinecap="round"
      />
      <path
        ref={(el) => {
          wingsRef.current[idx].outerBlade = el;
        }}
        stroke="#0f172a"
        strokeWidth={1.2}
      />
    </g>
  );

  // Feedwell / Bell geometry
  const topHalf = feedwellTopW / 2;
  const botHalf = feedwellBotW / 2;
  const fwBotY = innerTop + feedwellH;
  const neckY = innerTop + 34;
  const feedwellOuterPath =
    feedwellStyle === "reaction_bell"
      ? `M ${cx - topHalf} ${innerTop} H ${cx + topHalf} V ${neckY} L ${cx + botHalf} ${fwBotY} H ${cx - botHalf} L ${cx - topHalf} ${neckY} Z`
      : `M ${cx - topHalf} ${innerTop} H ${cx + topHalf} V ${fwBotY} H ${cx - topHalf} Z`;

  // Lamella cassette packs (left & right 60-degree inclined louver frames)
  const lamTopY = innerTop + 62;
  const lamBotY = splitY - 10;
  const lamTiltDx = Math.round((lamBotY - lamTopY) * 0.34);
  const lamLeftInnerX = cx - topHalf - 12;
  const lamRightInnerX = cx + topHalf + 12;

  return (
    <>
      {/* 1. BACK HALF OF 3D CONICAL RAKE & SURFACE SKIMMER (behind center shaft) */}
      {scraper ? (
        <g data-equip-key="scraper_drive">{renderRakeArm(backRakeRef, 3.4)}</g>
      ) : null}
      {skimmer ? renderSkimmerHalf(backSkimRef) : null}

      {/* 2. 3D STAINLESS 60° INCLINED LAMELLA CASSETTE MODULES */}
      {lamellaPack ? (
        <g data-equip-key="lamella_pack">
          {([-1, 1] as const).map((side) => {
            const innerAnchor = side < 0 ? lamLeftInnerX : lamRightInnerX;
            const outerAnchor = side < 0 ? lamellaLeftOuterX : lamellaRightOuterX;
            const packSpan = Math.max(46, Math.abs(innerAnchor - outerAnchor) - lamTiltDx);
            const plateCount = 6;
            const step = packSpan / plateCount;
            // Plates lean outward toward the hopper wall at the bottom so settled solids slide down into the cone
            const xTopStart = side < 0 ? innerAnchor - packSpan : innerAnchor;
            const xTopEnd = side < 0 ? innerAnchor : innerAnchor + packSpan;
            const xBotStart = xTopStart + side * lamTiltDx;
            const xBotEnd = xTopEnd + side * lamTiltDx;
            const framePoly = `M ${xTopStart - 4} ${lamTopY} H ${xTopEnd + 4} L ${xBotEnd + 4} ${lamBotY} H ${xBotStart - 4} Z`;

            return (
              <g key={side}>
                {/* Translucent cassette housing backdrop */}
                <path
                  d={framePoly}
                  fill="rgba(15, 23, 42, 0.16)"
                  stroke="#475569"
                  strokeWidth={1.8}
                />
                {/* Parallel 3D shaded 60-degree stainless louver plates */}
                {Array.from({ length: plateCount + 1 }, (_, i) => {
                  const xt = xTopStart + i * step;
                  const xb = xt + side * lamTiltDx;
                  return (
                    <g key={i}>
                      <line
                        x1={xt}
                        y1={lamTopY + 3}
                        x2={xb}
                        y2={lamBotY - 3}
                        stroke="#334155"
                        strokeWidth={3.6}
                        strokeLinecap="round"
                      />
                      <line
                        x1={xt - side * 0.7}
                        y1={lamTopY + 3}
                        x2={xb - side * 0.7}
                        y2={lamBotY - 3}
                        stroke="#e2e8f0"
                        strokeWidth={1.7}
                        strokeLinecap="round"
                      />
                    </g>
                  );
                })}
                {/* Top clarified-water orifice collection header bar */}
                <rect
                  x={Math.min(xTopStart, xTopEnd) - 4}
                  y={lamTopY - 6}
                  width={Math.abs(xTopEnd - xTopStart) + 8}
                  height={8}
                  rx={2.5}
                  fill={PIPE_METAL.core}
                  stroke={PIPE_METAL.stroke}
                  strokeWidth={1.4}
                />
                {Array.from({ length: 5 }, (_, oi) => {
                  const ox =
                    Math.min(xTopStart, xTopEnd) +
                    8 +
                    oi * ((Math.abs(xTopEnd - xTopStart) - 16) / 4);
                  return (
                    <circle
                      key={oi}
                      cx={ox}
                      cy={lamTopY - 2}
                      r={1.8}
                      fill="#38bdf8"
                    />
                  );
                })}
                {/* Lower structural cassette tie-bar */}
                <line
                  x1={xBotStart - 3}
                  y1={lamBotY}
                  x2={xBotEnd + 3}
                  y2={lamBotY}
                  stroke={PIPE_METAL.flange}
                  strokeWidth={3}
                />
              </g>
            );
          })}
        </g>
      ) : null}

      {/* 3. CENTRAL TORQUE COLUMN & LOWER HUB BEARING */}
      {scraper || flocMixer ? (
        <g data-equip-key={scraper ? "scraper_drive" : "floc_mixer"}>
          <rect
            x={cx - 6}
            y={innerTop}
            width={12}
            height={scraper ? coneApexY - innerTop + 4 : fwBotY - innerTop - 6}
            fill={`url(#cl-shaft-${uid})`}
            stroke="#334155"
            strokeWidth={1.5}
          />
          {scraper ? (
            <>
              {/* Upper rake truss drive spider collar */}
              <rect
                x={cx - 12}
                y={coneTopY - 9}
                width={24}
                height={10}
                rx={2.5}
                fill={PIPE_METAL.flange}
                stroke={PIPE_METAL.stroke}
                strokeWidth={1.4}
              />
              {/* Bottom apex steady-bearing hub */}
              <rect
                x={cx - 11}
                y={coneApexY - 5}
                width={22}
                height={10}
                rx={3}
                fill={PIPE_METAL.flange}
                stroke={PIPE_METAL.stroke}
                strokeWidth={1.5}
              />
            </>
          ) : null}
        </g>
      ) : null}

      {/* 4. FRONT HALF OF 3D CONICAL RAKE (sweeping in front of center shaft) */}
      {scraper ? (
        <g data-equip-key="scraper_drive">{renderRakeArm(frontRakeRef, 4.0)}</g>
      ) : null}

      {/* 5. ARCHITECTURE-SPECIFIC CUTAWAY STILLING FEEDWELL / REACTION BELL */}
      <g>
        {/* Cutaway chamber backdrop so internal diffuser, chemical plume & 3D paddles stay visible */}
        <path
          d={feedwellOuterPath}
          fill="rgba(15, 23, 42, 0.22)"
          stroke={PIPE_METAL.stroke}
          strokeWidth={2.2}
        />

        {/* Chemical conditioning dispersion plume inside the mixing zone */}
        {hasWater && (hasCoagulant || coagActive) ? (
          <ellipse
            className="pv-coag-plume"
            cx={cx}
            cy={innerTop + Math.round(feedwellH * 0.56)}
            rx={Math.round((topHalf + botHalf) * 0.38)}
            ry={Math.round(feedwellH * 0.34)}
            fill={coagColor}
            opacity={coagActive ? 0.44 : 0.26}
          />
        ) : null}

        {/* Submerged feed inlet diffuser tee inside cutaway feedwell */}
        <g pointerEvents="none">
          <rect
            x={inletX - 11}
            y={inletTipY - 5}
            width={22}
            height={10}
            rx={2.5}
            fill={PIPE_METAL.core}
            stroke={PIPE_METAL.stroke}
            strokeWidth={1.3}
          />
          <circle cx={inletX - 7} cy={inletTipY} r={1.8} fill="#334155" />
          <circle cx={inletX + 7} cy={inletTipY} r={1.8} fill="#334155" />
        </g>

        {/* 3D 4-Wing Orthogonal Gate-Paddle Flocculator (2 back wings -> central sleeve -> 2 front wings) */}
        {flocMixer ? (
          <g data-equip-key="floc_mixer">
            {renderFlocWing(backFlocRefs, 0)}
            {renderFlocWing(backFlocRefs, 1)}
            {/* Concentric hollow flocculator drive sleeve */}
            <rect
              x={cx - 7.5}
              y={innerTop + 2}
              width={15}
              height={flocBotY - innerTop}
              rx={2}
              fill={`url(#cl-shaft-${uid})`}
              stroke="#1e293b"
              strokeWidth={1.3}
            />
            {renderFlocWing(frontFlocRefs, 0)}
            {renderFlocWing(frontFlocRefs, 1)}
          </g>
        ) : null}

        {/* Variant-specific structural detailing on the feedwell / reaction bell */}
        {feedwellStyle === "cylindrical_edi" ? (
          <g pointerEvents="none">
            {/* Left & right thick cutaway stainless walls */}
            <rect
              x={cx - topHalf}
              y={innerTop}
              width={8}
              height={feedwellH}
              fill={PIPE_METAL.core}
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.4}
            />
            <rect
              x={cx + topHalf - 8}
              y={innerTop}
              width={8}
              height={feedwellH}
              fill={PIPE_METAL.core}
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.4}
            />
            {/* Lower EDI momentum-diffuser slots & bottom stiffener lip */}
            {[-32, -14, 14, 32].map((dx) => (
              <rect
                key={dx}
                x={cx + dx - 5}
                y={fwBotY - 16}
                width={10}
                height={9}
                rx={2}
                fill="rgba(56, 189, 248, 0.32)"
                stroke="#475569"
                strokeWidth={1.1}
              />
            ))}
            <rect
              x={cx - topHalf - 4}
              y={fwBotY - 4}
              width={feedwellTopW + 8}
              height={6}
              rx={2}
              fill={PIPE_METAL.flange}
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.3}
            />
          </g>
        ) : feedwellStyle === "underflow_plenum" ? (
          <g pointerEvents="none">
            {/* Deep central downcomer walls + lower flared under-pack distribution wings */}
            <rect
              x={cx - topHalf}
              y={innerTop}
              width={7}
              height={feedwellH}
              fill={PIPE_METAL.core}
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.4}
            />
            <rect
              x={cx + topHalf - 7}
              y={innerTop}
              width={7}
              height={feedwellH}
              fill={PIPE_METAL.core}
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.4}
            />
            <path
              d={`M ${cx - topHalf} ${fwBotY - 12} L ${cx - topHalf - 34} ${fwBotY + 18} M ${cx + topHalf} ${fwBotY - 12} L ${cx + topHalf + 34} ${fwBotY + 18}`}
              fill="none"
              stroke={PIPE_METAL.core}
              strokeWidth={5}
              strokeLinecap="round"
            />
            <path
              d={`M ${cx - topHalf} ${fwBotY - 12} L ${cx - topHalf - 34} ${fwBotY + 18} M ${cx + topHalf} ${fwBotY - 12} L ${cx + topHalf + 34} ${fwBotY + 18}`}
              fill="none"
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.6}
              strokeLinecap="round"
            />
          </g>
        ) : (
          <g pointerEvents="none">
            {/* Solids-contact flared conical reaction bell walls, neck collar & lower draft-tube deflector */}
            <path
              d={`M ${cx - topHalf} ${innerTop} V ${neckY} L ${cx - botHalf} ${fwBotY}`}
              fill="none"
              stroke={PIPE_METAL.core}
              strokeWidth={7}
              strokeLinejoin="round"
            />
            <path
              d={`M ${cx - topHalf} ${innerTop} V ${neckY} L ${cx - botHalf} ${fwBotY}`}
              fill="none"
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.8}
              strokeLinejoin="round"
            />
            <path
              d={`M ${cx + topHalf} ${innerTop} V ${neckY} L ${cx + botHalf} ${fwBotY}`}
              fill="none"
              stroke={PIPE_METAL.core}
              strokeWidth={7}
              strokeLinejoin="round"
            />
            <path
              d={`M ${cx + topHalf} ${innerTop} V ${neckY} L ${cx + botHalf} ${fwBotY}`}
              fill="none"
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.8}
              strokeLinejoin="round"
            />
            {/* Bolted bell transition neck flange & lower skirt stiffening ring */}
            <rect
              x={cx - topHalf - 5}
              y={neckY - 3}
              width={feedwellTopW + 10}
              height={7}
              rx={2}
              fill={PIPE_METAL.flange}
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.3}
            />
            <rect
              x={cx - botHalf - 4}
              y={fwBotY - 4}
              width={feedwellBotW + 8}
              height={7}
              rx={2.5}
              fill={PIPE_METAL.flange}
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.4}
            />
            {/* Lower solids-recirculation draft deflector baffle */}
            <path
              d={`M ${cx - 56} ${fwBotY + 24} L ${cx - 24} ${fwBotY + 10} H ${cx + 24} L ${cx + 56} ${fwBotY + 24}`}
              fill="none"
              stroke={PIPE_METAL.flange}
              strokeWidth={3.2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        )}
      </g>

      {/* 6. FRONT HALF OF 3D SURFACE SCUM SKIMMER (sweeping in front of feedwell) */}
      {skimmer ? renderSkimmerHalf(frontSkimRef) : null}
    </>
  );
}

function ProcessVesselCardInner({
  config,
  fillUnits = Math.round(VESSEL_MAX_FILL_UNITS * (config.kind === "clarifier" ? 0.88 : 0.72)),
  inletFill,
  drainAnim,
  rotorVal = 0,
  cipOn = false,
  outletOpen,
  rakeRpm = 4,
  rakeOn = true,
  flocRpm = 24,
  sludgeValveOpen = false,
  sludgeBlanketPct = 24,
  jacketMode = "idle",
  doseMode = "idle",
  coagDoseOn = false,
  demoOverflow = false,
  activePort = null,
  portNumbers = false,
  onPortClick,
  fluidMotion,
  translateX,
  translateY,
  scale,
  onMouseDown,
}: ProcessVesselCardProps) {
  const uid = useId().replace(/:/g, "");
  const layout = useMemo(() => layoutProcessVessel(config), [config]);

  const levelFillUnits =
    drainAnim?.isLevelFrozen && drainAnim.frozenFillUnits != null
      ? drainAnim.frozenFillUnits
      : fillUnits;
  const levelFollowExact = Boolean(
    inletFill?.isAnimating || (drainAnim?.isAnimating && !drainAnim.isLevelFrozen)
  );
  const { displayFillUnits, fillVelocity } = useSpringFillUnits(levelFillUnits, {
    stiffness: 118,
    damping: 0.7,
    followExact: levelFollowExact,
  });
  const fill01 = Math.min(1, Math.max(0, displayFillUnits / VESSEL_MAX_FILL_UNITS));

  const inletPipeLen = layout.fillInlet.pipePathLength;
  const inletWater =
    inletFill && inletFill.head > inletFill.tail
      ? {
          tail: Math.min(inletFill.tail, inletPipeLen),
          head: Math.min(inletFill.head, inletPipeLen),
        }
      : { tail: 0, head: 0 };
  const drainRise =
    Math.min(1, Math.max(0, levelFillUnits / VESSEL_MAX_FILL_UNITS)) *
    layout.outflow.columnHeight;
  const drainWater =
    drainAnim && drainAnim.head > drainAnim.tail
      ? {
          tail: Math.max(drainRise, drainAnim.tail) - drainRise,
          head: drainAnim.head - drainRise,
        }
      : { tail: 0, head: 0 };
  const streamW = waterWidthForOd(layout.fillInlet.pipeOd);

  const { chamber, inner } = layout;
  const cx = chamber.left + chamber.width / 2;

  // ---------------------------------------------------------------------------
  // MODULAR ATMOSPHERIC STORAGE TANK (buffer_capsule & harvest_silo)
  // ---------------------------------------------------------------------------
  if (config.kind === "storage_tank") {
    const eq = config.storage_equipment;
    const rotorNorm = eq.agitator
      ? Math.min(1, Math.max(0, rotorVal / ROTOR_MAX_RPM))
      : 0;
    const cavitation = fill01 >= 0.35 ? rotorNorm * 0.65 : 0;

    // Matches Bioreactor.css custom properties so SpinningAgitator renders & spins accurately.
    const agitatorStyle: CSSProperties = {
      "--br-agitator-left": `${layout.agitator.left}px`,
      "--br-agitator-top": `${layout.agitator.top}px`,
      "--br-agitator-w": `${layout.agitator.width}px`,
      "--br-agitator-h": `${layout.agitator.height}px`,
      "--br-agitator-lid-y": `${layout.agitator.lidOffsetPx}px`,
      "--br-shaft-h": `${layout.agitator.shaftHeight}px`,
      "--br-stage-w": `${layout.agitator.stageWidth}px`,
      "--br-stage-h": `${layout.agitator.stageHeight}px`,
      "--br-stage-upper-top": `${layout.agitator.upperTop}px`,
      "--br-stage-lower-top": `${layout.agitator.lowerTop}px`,
      "--br-cavitation-w": `${layout.agitator.cavitationWidth}px`,
    } as CSSProperties;

    const sightTop = inner.top + 38;
    const sightBottom = inner.top + inner.height - 38;
    const sightH = sightBottom - sightTop;
    const sightFillH = Math.round(sightH * fill01);
    const sightX = chamber.left + chamber.width + (eq.thermal_jacket ? 36 : 18);
    const tankSurfaceY = inner.top + inner.height * (1 - fill01);
    const tankStream = fillStreamBox(
      inletFill,
      inletPipeLen,
      layout.fillInlet.tipY,
      tankSurfaceY
    );
    const tankDoseActive = doseMode !== "idle" || coagDoseOn;

    return (
      <div
        className="pv-card reactor-drag-handle"
        style={{
          width: layout.cardWidth,
          height: layout.cardHeight,
          transform: `translate(${translateX}px, ${translateY}px) scale(${scale})`,
          transformOrigin: "center center",
        }}
        onMouseDown={onMouseDown}
      >
        <svg
          width={layout.cardWidth}
          height={layout.cardHeight}
          style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 1 }}
        >
          {eq.thermal_jacket ? (
            <VesselJacketOverlay
              vessel={layout.vessel}
              nozzles={[layout.ports.jacket_in, layout.ports.jacket_out]}
              mode={jacketMode}
            />
          ) : null}
        </svg>

        <div
          className="pv-inner"
          style={{
            left: inner.left,
            top: inner.top,
            width: inner.width,
            height: inner.height,
            borderRadius: inner.radius,
            zIndex: 2,
          }}
        >
          {tankStream ? (
            <div
              className="br-fill-stream"
              style={{
                left: layout.fillInlet.centerX - inner.left - streamW / 2,
                top: tankStream.top - inner.top,
                width: streamW,
                height: tankStream.height,
              }}
              aria-hidden
            />
          ) : null}
          <VesselWaterBody
            fillUnits={displayFillUnits}
            fillVelocity={fillVelocity + rotorNorm * 20}
            showSurface={displayFillUnits > 1 && fill01 < 0.98}
            waveDamping={fluidMotion?.waveDamping ?? 1}
            waveSpeed={fluidMotion?.waveSpeed ?? 1}
            bubbleCount={0}
          />

          <svg
            width={inner.width}
            height={inner.height}
            style={{ position: "absolute", inset: 0, zIndex: 4 }}
          >
            {eq.cip_spray ? (
              <g
                data-equip-key="cip_spray"
                transform={`translate(${Math.round(inner.width / 2 + 52)} 0)`}
              >
                <rect
                  x={-4}
                  y={0}
                  width={8}
                  height={24}
                  fill={PIPE_METAL.core}
                  stroke={PIPE_METAL.stroke}
                  strokeWidth={1.4}
                />
                <circle
                  cx={0}
                  cy={30}
                  r={11}
                  fill={PIPE_METAL.light}
                  stroke={PIPE_METAL.stroke}
                  strokeWidth={1.6}
                />
                {[-5, 0, 5].map((dx) => (
                  <circle key={dx} cx={dx} cy={31} r={1.4} fill="#334155" />
                ))}
                {cipOn
                  ? [-62, -42, -22, 0, 22, 42, 62].map((deg) => {
                      const rad = (deg * Math.PI) / 180;
                      const len = 142;
                      return (
                        <line
                          key={deg}
                          className="pv-cip-jet"
                          x1={Math.sin(rad) * 12}
                          y1={30 + Math.cos(rad) * 12}
                          x2={Math.sin(rad) * len}
                          y2={30 + Math.cos(rad) * len}
                          stroke="#38bdf8"
                          strokeWidth={2.5}
                          strokeLinecap="round"
                        />
                      );
                    })
                  : null}
              </g>
            ) : null}

            {/* Sanitary oval access manway */}
            <g
              transform={`translate(${Math.round(inner.width * 0.34)} ${Math.round(
                inner.height * 0.76
              )})`}
              opacity={0.82}
              pointerEvents="none"
            >
              <ellipse
                cx={0}
                cy={0}
                rx={44}
                ry={30}
                fill="rgba(226, 232, 240, 0.45)"
                stroke="#64748b"
                strokeWidth={2.4}
              />
              <ellipse
                cx={0}
                cy={0}
                rx={35}
                ry={22}
                fill="none"
                stroke="#475569"
                strokeWidth={1.4}
              />
              <rect
                x={-26}
                y={-4}
                width={52}
                height={8}
                rx={3}
                fill={PIPE_METAL.base}
                stroke={PIPE_METAL.stroke}
                strokeWidth={1.3}
              />
              <circle
                cx={0}
                cy={0}
                r={6}
                fill={PIPE_METAL.flange}
                stroke={PIPE_METAL.stroke}
                strokeWidth={1.3}
              />
            </g>
          </svg>
        </div>

        {/* 20 px brushed-stainless bevelled vessel wall above inner chamber */}
        <div
          className="pv-shell"
          style={{
            left: chamber.left,
            top: chamber.top,
            width: chamber.width,
            height: chamber.height,
            borderWidth: chamber.border,
            borderRadius: chamber.radius,
            zIndex: 3,
          }}
        />

        {eq.agitator ? (
          <div
            data-equip-key="agitator"
            style={{ position: "absolute", inset: 0, zIndex: 5, pointerEvents: "none" }}
          >
            <SpinningAgitator
              rotorNorm={rotorNorm}
              cavitationStrength={cavitation}
              stages={layout.agitator.stages}
              style={agitatorStyle}
            />
          </div>
        ) : null}

        <VesselWaterPipe
          run={layout.fillInlet}
          className="br-fill-inlet"
          waterColor={APPLE_DEPTH_COLORS.cyan}
          waterWidth={streamW}
          waterTail={inletWater.tail}
          waterHead={inletWater.head}
        />
        {eq.outflow ? (
          <VesselWaterPipe
            run={layout.outflow}
            className="br-outflow"
            equipKey="outflow"
            waterColor={APPLE_DEPTH_COLORS.blue}
            waterWidth={waterWidthForOd(layout.outflow.pipeOd)}
            waterTail={drainWater.tail}
            waterHead={drainWater.head}
          />
        ) : null}

        <svg
          width={layout.cardWidth}
          height={layout.cardHeight}
          style={{ position: "absolute", inset: 0, zIndex: 7, pointerEvents: "none" }}
        >
          <defs>
            <linearGradient id={`st-tx-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#f5d76e" />
              <stop offset="0.45" stopColor="#e8b923" />
              <stop offset="1" stopColor="#c99212" />
            </linearGradient>
          </defs>

          <ModularPortRow
            ports={layout.lidPorts}
            activePort={activePort}
            showNumbers={portNumbers}
            onPortClick={onPortClick}
            doseEquipKey="dosing"
            doseColor={doseMode === "base" ? "#2563eb" : "#e11d48"}
            doseActive={tankDoseActive}
            doseJetLen={Math.max(54, Math.min(180, Math.round(tankSurfaceY - chamber.top)))}
            txGradId={`st-tx-${uid}`}
          />

          {/* External Borosilicate Sight-Glass Level Column */}
          {eq.sight_glass ? (
            <g data-equip-key="sight_glass">
              <rect
                x={chamber.left + chamber.width - 2}
                y={sightTop + 4}
                width={sightX - (chamber.left + chamber.width) + 8}
                height={8}
                fill={PIPE_METAL.flange}
                stroke={PIPE_METAL.stroke}
                strokeWidth={1.4}
              />
              <rect
                x={chamber.left + chamber.width - 2}
                y={sightBottom - 12}
                width={sightX - (chamber.left + chamber.width) + 8}
                height={8}
                fill={PIPE_METAL.flange}
                stroke={PIPE_METAL.stroke}
                strokeWidth={1.4}
              />
              <rect
                x={sightX}
                y={sightTop}
                width={18}
                height={sightH}
                rx={9}
                fill="rgba(15, 23, 42, 0.76)"
                stroke={PIPE_METAL.stroke}
                strokeWidth={1.8}
              />
              {sightFillH > 2 ? (
                <rect
                  x={sightX + 3}
                  y={sightBottom - sightFillH}
                  width={12}
                  height={Math.max(4, sightFillH - 3)}
                  rx={5}
                  fill="#279ED5"
                />
              ) : null}
              {[0.2, 0.4, 0.6, 0.8].map((frac) => {
                const ty = Math.round(sightBottom - sightH * frac);
                return (
                  <line
                    key={frac}
                    x1={sightX + 19}
                    y1={ty}
                    x2={sightX + 26}
                    y2={ty}
                    stroke="#64748b"
                    strokeWidth={1.5}
                  />
                );
              })}
            </g>
          ) : null}
        </svg>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // MODULAR SEDIMENTATION CLARIFIER (3 distinct architectures, 3 weir designs,
  // 3 coagulant chemistries, 8 modular equipment assemblies, N1..N8 nozzles)
  // ---------------------------------------------------------------------------
  const ceq = config.clarifier_equipment;
  const splitY = chamber.top + (chamber.coneSplitY ?? 224);
  const botY = chamber.top + chamber.height;
  const apexHalf = chamber.coneApexHalfW ?? 42;
  const leftX = chamber.left;
  const rightX = chamber.left + chamber.width;

  const outerPoly = `M ${leftX} ${chamber.top} H ${rightX} V ${splitY} L ${cx + apexHalf} ${botY} H ${cx - apexHalf} L ${leftX} ${splitY} Z`;
  const inPad = chamber.border;
  const inTop = chamber.top + inPad;
  const inSplitY = splitY - 6;
  const inBotY = botY - inPad;
  const inHalfCyl = (chamber.width - inPad * 2) / 2;
  const inApexHalf = Math.max(18, apexHalf - 14);
  const innerPoly = `M ${leftX + inPad} ${inTop} H ${rightX - inPad} V ${inSplitY} L ${cx + inApexHalf} ${inBotY} H ${cx - inApexHalf} L ${leftX + inPad} ${inSplitY} Z`;

  const innerHalfWidthAtY = (y: number): number => {
    if (y <= inSplitY) return inHalfCyl;
    const t = Math.min(1, Math.max(0, (y - inSplitY) / Math.max(1, inBotY - inSplitY)));
    return inHalfCyl + t * (inApexHalf - inHalfCyl);
  };

  const innerTotalH = inBotY - inTop;
  const hasWater = displayFillUnits > 0.8;
  const waterSurfaceY = inBotY - innerTotalH * fill01;
  const waterDepth = Math.max(0, inBotY - waterSurfaceY);
  const weirY = chamber.top + 54;
  const launderY = chamber.top + 66;
  const isOutletPermitted = (outletOpen ?? (config.open !== false)) && ceq.effluent_launder;
  const isOverflowing =
    ceq.effluent_launder &&
    (demoOverflow || (hasWater && waterSurfaceY <= weirY + 14 && isOutletPermitted));

  const clarifierStream = fillStreamBox(
    inletFill,
    inletPipeLen,
    layout.fillInlet.tipY,
    waterSurfaceY
  );

  // Dynamic wall-conforming sludge blanket & compression cone
  const blanketFrac = Math.min(0.68, Math.max(0.05, sludgeBlanketPct / 100));
  const desiredBlanketH = innerTotalH * blanketFrac;
  const actualBlanketH = hasWater
    ? Math.min(desiredBlanketH, Math.max(0, waterDepth - 18) * 0.8)
    : 0;
  const sludgeTopY = inBotY - actualBlanketH;
  const compTopY = inBotY - actualBlanketH * 0.54;
  const isDesludging =
    ceq.sludge_blowdown &&
    ((sludgeValveOpen && hasWater) || (drainAnim != null && drainAnim.head > drainAnim.tail));
  const sludgeSag = isDesludging ? 11 : -5;

  const buildConeFillPath = (yTop: number, sag: number): string => {
    const hw = innerHalfWidthAtY(yTop);
    const xL = (cx - hw).toFixed(1);
    const xR = (cx + hw).toFixed(1);
    const yMid = (yTop + sag).toFixed(1);
    if (yTop < inSplitY) {
      return `M ${xL} ${yTop.toFixed(1)} Q ${cx} ${yMid} ${xR} ${yTop.toFixed(1)} L ${cx + inHalfCyl} ${inSplitY} L ${cx + inApexHalf} ${inBotY} H ${cx - inApexHalf} L ${cx - inHalfCyl} ${inSplitY} Z`;
    }
    return `M ${xL} ${yTop.toFixed(1)} Q ${cx} ${yMid} ${xR} ${yTop.toFixed(1)} L ${cx + inApexHalf} ${inBotY} H ${cx - inApexHalf} Z`;
  };

  // Coagulant chemistry visuals
  const coagColor =
    CLARIFIER_COAGULANT_OPTIONS.find((c) => c.id === config.coagulant_mode)?.color ??
    "#d97706";
  const coagDoseActive =
    ceq.coagulant_dosing && (doseMode !== "idle" || coagDoseOn);
  const flocDurSec =
    config.coagulant_mode === "polyelectrolyte"
      ? "2.65s"
      : config.coagulant_mode === "ferric_alum"
        ? "3.45s"
        : "4.75s";
  const flocColor =
    config.coagulant_mode === "none" ? "#e7e5e4" : coagColor;
  const flocScale =
    config.coagulant_mode === "polyelectrolyte"
      ? 1.42
      : config.coagulant_mode === "ferric_alum"
        ? 1.24
        : 0.94;

  // Underflow & side launder water spans
  const effluentPipeLen = layout.effluentLaunder?.pipePathLength ?? 0;
  const underflowTail =
    drainWater.head > drainWater.tail ? drainWater.tail : 0;
  const underflowHead =
    drainWater.head > drainWater.tail
      ? drainWater.head
      : sludgeValveOpen && hasWater
        ? layout.outflow.pipePathLength
        : 0;

  // Settling zone vertical bounds (strictly below water surface & above sludge blanket)
  const flocZoneTopY = Math.max(waterSurfaceY + 6, inTop + 26);
  const flocZoneBotY = Math.min(inBotY - 12, sludgeTopY + 3);
  const showSettlingFlocs =
    hasWater && fill01 > 0.24 && flocZoneBotY - flocZoneTopY > 24;

  const fw = layout.feedwell;
  const fwBotY = inTop + fw.height;
  const launderOnLeft = layout.launderSide === "left";
  const launderBoxX = launderOnLeft ? leftX - 16 : rightX - 2;
  const scumBoxX = launderOnLeft ? rightX - inPad - 18 : leftX + inPad + 2;

  return (
    <div
      className="pv-card reactor-drag-handle"
      style={{
        width: layout.cardWidth,
        height: layout.cardHeight,
        transform: `translate(${translateX}px, ${translateY}px) scale(${scale})`,
        transformOrigin: "center center",
      }}
      onMouseDown={onMouseDown}
    >
      <VesselWaterPipe
        run={layout.fillInlet}
        className="br-fill-inlet"
        waterColor={APPLE_DEPTH_COLORS.cyan}
        waterWidth={streamW}
        waterTail={inletWater.tail}
        waterHead={inletWater.head}
      />
      {ceq.effluent_launder && layout.effluentLaunder ? (
        <VesselWaterPipe
          run={layout.effluentLaunder}
          className="br-outflow"
          equipKey="effluent_launder"
          waterColor={APPLE_DEPTH_COLORS.cyan}
          waterWidth={waterWidthForOd(layout.effluentLaunder.pipeOd)}
          waterTail={0}
          waterHead={isOverflowing ? effluentPipeLen : 0}
        />
      ) : null}
      {ceq.sludge_blowdown ? (
        <VesselWaterPipe
          run={layout.outflow}
          className="br-outflow"
          equipKey="sludge_blowdown"
          waterColor="#78716c"
          waterWidth={waterWidthForOd(layout.outflow.pipeOd)}
          waterTail={underflowTail}
          waterHead={underflowHead}
        />
      ) : null}

      <svg
        width={layout.cardWidth}
        height={layout.cardHeight}
        style={{ position: "absolute", inset: 0, zIndex: 4, pointerEvents: "none" }}
      >
        <defs>
          {/* Brushed 3D stainless vessel shell matching Bioreactor & MBR */}
          <linearGradient id={`cl-shell-${uid}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#858c99" />
            <stop offset="0.18" stopColor="#c4cad5" />
            <stop offset="0.36" stopColor="#eef2f7" />
            <stop offset="0.62" stopColor="#d4dbe6" />
            <stop offset="0.84" stopColor="#a7afbd" />
            <stop offset="1" stopColor="#7c8391" />
          </linearGradient>
          <linearGradient id={`cl-cavity-${uid}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#b8bfcc" />
            <stop offset="0.35" stopColor="#dde3ed" />
            <stop offset="0.65" stopColor="#e6ebf3" />
            <stop offset="1" stopColor="#bdc5d2" />
          </linearGradient>
          <linearGradient id={`cl-shaft-${uid}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#64748b" />
            <stop offset="0.42" stopColor="#f1f5f9" />
            <stop offset="1" stopColor="#475569" />
          </linearGradient>
          <linearGradient id={`cl-tx-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#f5d76e" />
            <stop offset="0.45" stopColor="#e8b923" />
            <stop offset="1" stopColor="#c99212" />
          </linearGradient>
          <linearGradient id={`cl-water-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#41E0E0" />
            <stop offset="0.38" stopColor="#279ED5" />
            <stop offset="0.78" stopColor="#1c6ea0" />
            <stop offset="1" stopColor="#1e4976" />
          </linearGradient>
          <linearGradient id={`cl-sludge-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop
              offset="0"
              stopColor={
                config.coagulant_mode === "ferric_alum"
                  ? "rgba(146, 114, 88, 0.78)"
                  : config.coagulant_mode === "polyelectrolyte"
                    ? "rgba(105, 118, 132, 0.76)"
                    : "rgba(120, 113, 108, 0.74)"
              }
            />
            <stop offset="0.52" stopColor="rgba(87, 80, 74, 0.9)" />
            <stop offset="1" stopColor="#3b3632" />
          </linearGradient>
          <linearGradient id={`cl-sludge-comp-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="rgba(68, 62, 57, 0.86)" />
            <stop offset="1" stopColor="#262220" />
          </linearGradient>
          <clipPath id={`cl-clip-${uid}`}>
            <path d={innerPoly} />
          </clipPath>
          <clipPath id={`cl-floc-zone-${uid}`}>
            <rect
              x={leftX + inPad}
              y={flocZoneTopY}
              width={chamber.width - inPad * 2}
              height={Math.max(0, flocZoneBotY - flocZoneTopY)}
            />
          </clipPath>
        </defs>

        {/* STRUCTURAL A-FRAME TRESTLE SUPPORT LEGS & TIE BEAM (supporting the 60-deg cone) */}
        <g pointerEvents="none">
          {/* Rear horizontal cross-tie girder behind the hopper */}
          <rect
            x={leftX + 18}
            y={botY - 72}
            width={chamber.width - 36}
            height={10}
            rx={2}
            fill={PIPE_METAL.dark}
            opacity={0.78}
          />
          {([-1, 1] as const).map((side) => {
            const topLegX = side < 0 ? leftX + 22 : rightX - 22;
            const botLegX = side < 0 ? leftX + 8 : rightX - 8;
            const braceY = botY - 67;
            const coneBraceX =
              cx + side * (innerHalfWidthAtY(braceY) + inPad - 4);
            return (
              <g key={side}>
                {/* Welded gusset bracket under transition flange */}
                <polygon
                  points={`${topLegX - side * 8},${splitY + 3} ${topLegX + side * 20},${splitY + 3} ${topLegX + side * 4},${splitY + 28}`}
                  fill={PIPE_METAL.flange}
                  stroke={PIPE_METAL.stroke}
                  strokeWidth={1.5}
                />
                {/* Diagonal knee-brace strut into lower cone */}
                <line
                  x1={botLegX + side * 6}
                  y1={braceY}
                  x2={coneBraceX}
                  y2={braceY - 12}
                  stroke={PIPE_METAL.stroke}
                  strokeWidth={8}
                  strokeLinecap="round"
                />
                <line
                  x1={botLegX + side * 6}
                  y1={braceY}
                  x2={coneBraceX}
                  y2={braceY - 12}
                  stroke={PIPE_METAL.base}
                  strokeWidth={4.6}
                  strokeLinecap="round"
                />
                {/* Heavy tubular A-frame support column */}
                <line
                  x1={topLegX}
                  y1={splitY + 4}
                  x2={botLegX}
                  y2={botY - 2}
                  stroke={PIPE_METAL.stroke}
                  strokeWidth={14}
                  strokeLinecap="butt"
                />
                <line
                  x1={topLegX}
                  y1={splitY + 4}
                  x2={botLegX}
                  y2={botY - 2}
                  stroke={PIPE_METAL.core}
                  strokeWidth={9.5}
                  strokeLinecap="butt"
                />
                {/* Bolted floor anchor baseplate */}
                <rect
                  x={botLegX - 18}
                  y={botY - 4}
                  width={36}
                  height={8}
                  rx={2}
                  fill={PIPE_METAL.flange}
                  stroke={PIPE_METAL.stroke}
                  strokeWidth={1.6}
                />
                <circle cx={botLegX - 11} cy={botY} r={1.8} fill={PIPE_METAL.bolt} />
                <circle cx={botLegX + 11} cy={botY} r={1.8} fill={PIPE_METAL.bolt} />
              </g>
            );
          })}
        </g>

        {ceq.thermal_jacket ? (
          <VesselJacketOverlay
            vessel={layout.vessel}
            nozzles={[layout.ports.jacket_in, layout.ports.jacket_out]}
            mode={jacketMode}
          />
        ) : null}

        {/* Exterior welded stainless Effluent Launder Discharge Box on active outlet wall */}
        {ceq.effluent_launder ? (
          <g data-equip-key="effluent_launder">
            <rect
              x={launderBoxX}
              y={launderY - 18}
              width={18}
              height={36}
              rx={3}
              fill={PIPE_METAL.core}
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.8}
            />
            <rect
              x={launderBoxX + 3.5}
              y={launderY - 11}
              width={11}
              height={22}
              rx={2}
              fill={isOverflowing ? APPLE_DEPTH_COLORS.cyan : "rgba(15, 23, 42, 0.45)"}
              stroke="#475569"
              strokeWidth={1}
            />
          </g>
        ) : null}

        {/* 20 px Brushed-Stainless Outer Vessel Shell & Cutaway Inner Chamber */}
        <path
          className="pv-drag-surface"
          d={outerPoly}
          fill={`url(#cl-shell-${uid})`}
          stroke="#52525b"
          strokeWidth={2.2}
        />
        <path
          d={innerPoly}
          fill={`url(#cl-cavity-${uid})`}
          stroke="#71717a"
          strokeWidth={1.6}
        />

        {/* CUTAWAY CHAMBER CONTENTS */}
        <g clipPath={`url(#cl-clip-${uid})`}>
          {clarifierStream ? (
            <rect
              x={layout.fillInlet.centerX - streamW / 2}
              y={clarifierStream.top}
              width={streamW}
              height={clarifierStream.height}
              fill={APPLE_DEPTH_COLORS.cyan}
            />
          ) : null}

          {hasWater ? (
            <>
              <rect
                x={leftX}
                y={waterSurfaceY}
                width={chamber.width}
                height={Math.max(0, inBotY - waterSurfaceY)}
                fill={`url(#cl-water-${uid})`}
              />
              {fill01 < 0.985 ? (
                <WaterSurfaceWave
                  x={leftX - 12}
                  y={waterSurfaceY - WAVE_SURFACE_Y}
                  width={chamber.width + 24}
                  height={WAVE_VIEW_HEIGHT}
                  fillVelocity={fillVelocity}
                  waveDamping={fluidMotion?.waveDamping ?? 1}
                  waveSpeed={fluidMotion?.waveSpeed ?? 1}
                />
              ) : null}

              {/* Stratified Wall-Conforming Conical Sludge Blanket */}
              {actualBlanketH > 4 ? (
                <g>
                  <path
                    d={buildConeFillPath(sludgeTopY, sludgeSag)}
                    fill={`url(#cl-sludge-${uid})`}
                  />
                  {actualBlanketH > 22 ? (
                    <path
                      d={buildConeFillPath(compTopY, sludgeSag * 0.65)}
                      fill={`url(#cl-sludge-comp-${uid})`}
                    />
                  ) : null}
                  {/* Hindered-settling sludge blanket interface highlight */}
                  <path
                    d={`M ${(cx - innerHalfWidthAtY(sludgeTopY)).toFixed(1)} ${sludgeTopY.toFixed(1)} Q ${cx} ${(
                      sludgeTopY + sludgeSag
                    ).toFixed(1)} ${(cx + innerHalfWidthAtY(sludgeTopY)).toFixed(1)} ${sludgeTopY.toFixed(1)}`}
                    fill="none"
                    stroke="rgba(231, 229, 228, 0.58)"
                    strokeWidth={2}
                  />
                  {/* Creeping thickened solids migrating down the 60-deg cone toward apex */}
                  {(rakeOn && rakeRpm > 0 && ceq.scraper_drive) || isDesludging
                    ? CONE_SLUDGE_SEEDS.map((s, idx) => {
                        const startY = Math.max(sludgeTopY + 8, inSplitY + 18);
                        if (inBotY - startY < 26) return null;
                        const y0 = startY + s.frac * (inBotY - startY - 24);
                        const hw0 = innerHalfWidthAtY(y0) * 0.78;
                        const x0 = cx + s.side * hw0;
                        const dx = cx - x0;
                        const dy = inBotY - 10 - y0;
                        return (
                          <circle
                            key={idx}
                            className="pv-sludge-creep"
                            cx={x0}
                            cy={y0}
                            r={s.r}
                            fill="#d6d3d1"
                            style={
                              {
                                animationDelay: s.delay,
                                "--sludge-dx": `${(dx * 0.72).toFixed(1)}px`,
                                "--sludge-dy": `${(dy * 0.72).toFixed(1)}px`,
                              } as CSSProperties
                            }
                          />
                        );
                      })
                    : null}
                </g>
              ) : null}
            </>
          ) : null}

          {/* Physics-Grounded Settling Floc Field (strictly within liquid clarification zone) */}
          {showSettlingFlocs ? (
            <g clipPath={`url(#cl-floc-zone-${uid})`}>
              {/* Radial settling flocs exiting beneath feedwell / flared bell skirt */}
              {RADIAL_FLOC_SEEDS.map((f, idx) => {
                const minR = fw.bottomWidth / 2 * 0.34;
                const maxR = Math.max(minR + 18, inHalfCyl - 22);
                const x0 = cx + f.side * (minR + f.spread01 * (maxR - minR));
                const y0 = Math.max(flocZoneTopY + 4, fwBotY - 8 + f.yJitter);
                const r = f.r * flocScale;
                return (
                  <g
                    key={`rf-${idx}`}
                    className="pv-floc"
                    style={
                      {
                        animationDelay: f.delay,
                        "--floc-dur": flocDurSec,
                        "--floc-dx": `${f.driftX}px`,
                        "--floc-dy": `${f.driftY}px`,
                      } as CSSProperties
                    }
                  >
                    {config.coagulant_mode !== "none" ? (
                      <circle
                        cx={x0 + f.side * 1.6}
                        cy={y0 - 1.2}
                        r={r * 1.35}
                        fill={flocColor}
                        opacity={0.28}
                      />
                    ) : null}
                    <circle cx={x0} cy={y0} r={r} fill={flocColor} />
                  </g>
                );
              })}

              {/* 60-degree inclined lamella plate sliding flocs */}
              {ceq.lamella_pack
                ? LAMELLA_FLOC_SEEDS.map((lf, idx) => {
                    const lamTopY = inTop + 66;
                    const lamBotY = splitY - 12;
                    const tiltDx = Math.round((lamBotY - lamTopY) * 0.34);
                    const innerAnchor =
                      lf.side < 0
                        ? cx - fw.topWidth / 2 - 12
                        : cx + fw.topWidth / 2 + 12;
                    const outerAnchor =
                      lf.side < 0 ? leftX + inPad + 16 : rightX - inPad - 16;
                    const packSpan = Math.max(
                      46,
                      Math.abs(innerAnchor - outerAnchor) - tiltDx
                    );
                    const step = packSpan / 6;
                    const xStart =
                      lf.side < 0 ? innerAnchor - packSpan : innerAnchor;
                    const x0 = xStart + (lf.plateIdx + 0.5) * step;
                    const y0 = lamTopY + 12 + lf.yOffset;
                    const slideDy = Math.max(48, lamBotY - y0 + 18);
                    const slideDx = lf.side * Math.round(slideDy * 0.34);
                    return (
                      <circle
                        key={`lf-${idx}`}
                        className="pv-floc"
                        cx={x0}
                        cy={y0}
                        r={lf.r * flocScale}
                        fill={flocColor}
                        style={
                          {
                            animationDelay: lf.delay,
                            "--floc-dur": flocDurSec,
                            "--floc-dx": `${slideDx}px`,
                            "--floc-dy": `${slideDy}px`,
                          } as CSSProperties
                        }
                      />
                    );
                  })
                : null}
            </g>
          ) : null}

          {/* 3D Rotating Rake, Lamella Cassettes, Cutaway Feedwell/Bell, Flocculator & Skimmer */}
          <ClarifierMechanism
            uid={uid}
            cx={cx}
            innerTop={inTop}
            splitY={splitY}
            inBotY={inBotY}
            weirY={weirY}
            rakeReach={inHalfCyl - 16}
            skimReach={inHalfCyl - 26}
            feedwellTopW={fw.topWidth}
            feedwellBotW={fw.bottomWidth}
            feedwellH={fw.height}
            feedwellStyle={fw.style}
            inletX={layout.fillInlet.centerX}
            inletTipY={layout.fillInlet.tipY}
            coagColor={coagColor}
            hasCoagulant={config.coagulant_mode !== "none"}
            coagActive={coagDoseActive}
            hasWater={hasWater}
            lamellaPack={ceq.lamella_pack}
            lamellaLeftOuterX={leftX + inPad + 16}
            lamellaRightOuterX={rightX - inPad - 16}
            skimmer={ceq.surface_skimmer}
            scraper={ceq.scraper_drive}
            flocMixer={ceq.floc_mixer}
            rakeSpeed={rakeOn && rakeRpm > 0 ? (Math.max(0.8, rakeRpm) / 5) * 1.15 : 0}
            flocSpeed={ceq.floc_mixer && flocRpm > 0 ? (Math.max(4, flocRpm) * TAU) / 75 : 0}
          />

          {/* Peripheral Scum Beach & Collection Box (when surface skimmer is fitted) */}
          {ceq.surface_skimmer ? (
            <g data-equip-key="surface_skimmer">
              <rect
                x={scumBoxX}
                y={weirY - 2}
                width={16}
                height={18}
                rx={2}
                fill={PIPE_METAL.core}
                stroke={PIPE_METAL.stroke}
                strokeWidth={1.4}
              />
              <polygon
                points={
                  launderOnLeft
                    ? `${scumBoxX - 10},${weirY + 8} ${scumBoxX},${weirY + 1} ${scumBoxX},${weirY + 12}`
                    : `${scumBoxX + 26},${weirY + 8} ${scumBoxX + 16},${weirY + 1} ${scumBoxX + 16},${weirY + 12}`
                }
                fill="#f59e0b"
                stroke="#78350f"
                strokeWidth={1}
              />
            </g>
          ) : null}

          {/* 3 DISTINCT MODULAR OVERFLOW WEIR & EFFLUENT LAUNDER CONSTRUCTIONS */}
          {ceq.effluent_launder ? (
            <g data-equip-key="effluent_launder">
              {/* Left & right welded perimeter launder troughs */}
              {([leftX + inPad, rightX - inPad - 22] as const).map((tx, ti) => (
                <g key={ti}>
                  <rect
                    x={tx}
                    y={weirY - 4}
                    width={22}
                    height={28}
                    rx={2}
                    fill={PIPE_METAL.core}
                    stroke={PIPE_METAL.stroke}
                    strokeWidth={1.5}
                  />
                  {isOverflowing ? (
                    <rect
                      x={tx + 2.5}
                      y={weirY + 8}
                      width={17}
                      height={13.5}
                      rx={1}
                      fill={APPLE_DEPTH_COLORS.cyan}
                    />
                  ) : null}
                </g>
              ))}

              {config.weir_style === "peripheral_v_notch" ? (
                <g>
                  {/* Inboard scum retention baffle skirts */}
                  <rect
                    x={leftX + inPad + 25}
                    y={weirY - 12}
                    width={4}
                    height={32}
                    rx={1.5}
                    fill={PIPE_METAL.flange}
                    stroke={PIPE_METAL.stroke}
                    strokeWidth={1}
                  />
                  <rect
                    x={rightX - inPad - 29}
                    y={weirY - 12}
                    width={4}
                    height={32}
                    rx={1.5}
                    fill={PIPE_METAL.flange}
                    stroke={PIPE_METAL.stroke}
                    strokeWidth={1}
                  />
                  {/* Trough backdrop channel */}
                  <rect
                    x={leftX + inPad + 22}
                    y={weirY - 5}
                    width={chamber.width - inPad * 2 - 44}
                    height={24}
                    fill="rgba(15, 23, 42, 0.2)"
                  />
                  {isOverflowing ? (
                    <rect
                      x={leftX + inPad + 22}
                      y={weirY + 11}
                      width={chamber.width - inPad * 2 - 44}
                      height={8}
                      fill={APPLE_DEPTH_COLORS.cyan}
                      opacity={0.85}
                    />
                  ) : null}
                  {/* Continuous precision 90-deg V-notch sawtooth stainless weir plate */}
                  <path
                    d={(() => {
                      const xStart = leftX + inPad + 22;
                      const span = chamber.width - inPad * 2 - 44;
                      const teeth = 22;
                      const stepW = span / teeth;
                      const pts = [`M ${xStart} ${weirY - 6}`];
                      for (let i = 0; i < teeth; i++) {
                        const x0 = xStart + i * stepW;
                        pts.push(
                          `L ${(x0 + stepW / 2).toFixed(1)} ${weirY + 5} L ${(x0 + stepW).toFixed(1)} ${weirY - 6}`
                        );
                      }
                      pts.push(`V ${weirY - 9} H ${xStart} Z`);
                      return pts.join(" ");
                    })()}
                    fill={PIPE_METAL.light}
                    stroke={PIPE_METAL.stroke}
                    strokeWidth={1.3}
                  />
                  {/* Cascading cyan waterfall filaments through every V-notch */}
                  {isOverflowing
                    ? Array.from({ length: 18 }, (_, i) => {
                        const xStart = leftX + inPad + 22;
                        const span = chamber.width - inPad * 2 - 44;
                        const stepW = span / 22;
                        const toothIdx = i < 9 ? i : i + 4;
                        const x = xStart + (toothIdx + 0.5) * stepW;
                        return (
                          <line
                            key={i}
                            className="pv-weir-cascade"
                            x1={x}
                            y1={weirY + 3}
                            x2={x}
                            y2={weirY + 18}
                            stroke="#a5f3fc"
                            strokeWidth={2.1}
                            strokeLinecap="round"
                            style={{ animationDelay: `${((i * 0.07) % 0.42).toFixed(2)}s` }}
                          />
                        );
                      })
                    : null}
                </g>
              ) : config.weir_style === "dual_radial_launder" ? (
                <g>
                  {/* Twin cantilevered radial U-channel launders spanning outer wall -> center feedwell */}
                  {([-1, 1] as const).map((side) => {
                    const outerEdge =
                      side < 0 ? leftX + inPad + 20 : rightX - inPad - 20;
                    const innerEdge = cx + side * (fw.topWidth / 2 + 4);
                    const rx0 = Math.min(outerEdge, innerEdge);
                    const rw = Math.max(40, Math.abs(outerEdge - innerEdge));
                    return (
                      <g key={side}>
                        {/* Cantilever support bracket */}
                        <line
                          x1={side < 0 ? rx0 + 6 : rx0 + rw - 6}
                          y1={weirY + 26}
                          x2={side < 0 ? rx0 + 38 : rx0 + rw - 38}
                          y2={weirY + 14}
                          stroke={PIPE_METAL.flange}
                          strokeWidth={2.4}
                        />
                        {/* U-channel radial launder trough */}
                        <rect
                          x={rx0}
                          y={weirY - 5}
                          width={rw}
                          height={20}
                          rx={2.5}
                          fill={PIPE_METAL.core}
                          stroke={PIPE_METAL.stroke}
                          strokeWidth={1.6}
                        />
                        {/* Sawtooth V-notch top lip along each radial trough */}
                        <path
                          d={(() => {
                            const teeth = 8;
                            const stepW = rw / teeth;
                            const pts = [`M ${rx0} ${weirY - 5}`];
                            for (let i = 0; i < teeth; i++) {
                              const tx = rx0 + i * stepW;
                              pts.push(
                                `L ${(tx + stepW / 2).toFixed(1)} ${weirY + 2} L ${(tx + stepW).toFixed(1)} ${weirY - 5}`
                              );
                            }
                            return pts.join(" ");
                          })()}
                          fill="none"
                          stroke={PIPE_METAL.stroke}
                          strokeWidth={1.3}
                        />
                        {/* Visible clarified water channel flowing inside radial trough */}
                        {isOverflowing ? (
                          <>
                            <rect
                              x={rx0 + 2}
                              y={weirY + 6}
                              width={rw - 4}
                              height={7}
                              rx={1}
                              fill={APPLE_DEPTH_COLORS.cyan}
                            />
                            {Array.from({ length: 6 }, (_, wi) => {
                              const wx = rx0 + 10 + wi * ((rw - 20) / 5);
                              return (
                                <line
                                  key={wi}
                                  className="pv-weir-cascade"
                                  x1={wx}
                                  y1={weirY + 1}
                                  x2={wx}
                                  y2={weirY + 13}
                                  stroke="#cffafe"
                                  strokeWidth={2}
                                />
                              );
                            })}
                          </>
                        ) : null}
                      </g>
                    );
                  })}
                </g>
              ) : (
                <g>
                  {/* Angled Stamford density-current & scum baffle skirts */}
                  <polygon
                    points={`${leftX + inPad},${weirY + 28} ${leftX + inPad + 30},${weirY - 6} ${leftX + inPad + 35},${weirY - 4} ${leftX + inPad},${weirY + 34}`}
                    fill={PIPE_METAL.flange}
                    stroke={PIPE_METAL.stroke}
                    strokeWidth={1.2}
                  />
                  <polygon
                    points={`${rightX - inPad},${weirY + 28} ${rightX - inPad - 30},${weirY - 6} ${rightX - inPad - 35},${weirY - 4} ${rightX - inPad},${weirY + 34}`}
                    fill={PIPE_METAL.flange}
                    stroke={PIPE_METAL.stroke}
                    strokeWidth={1.2}
                  />
                  {/* Submerged perforated stainless orifice collection header pipe */}
                  {([-1, 1] as const).map((side) => {
                    const outerEdge =
                      side < 0 ? leftX + inPad + 20 : rightX - inPad - 20;
                    const innerEdge = cx + side * (fw.topWidth / 2 + 6);
                    const px0 = Math.min(outerEdge, innerEdge);
                    const pw = Math.max(36, Math.abs(outerEdge - innerEdge));
                    return (
                      <g key={side}>
                        <rect
                          x={px0}
                          y={weirY + 6}
                          width={pw}
                          height={13}
                          rx={4}
                          fill={PIPE_METAL.core}
                          stroke={PIPE_METAL.stroke}
                          strokeWidth={1.6}
                        />
                        <line
                          x1={px0 + 3}
                          y1={weirY + 9.5}
                          x2={px0 + pw - 3}
                          y2={weirY + 9.5}
                          stroke={PIPE_METAL.highlight}
                          strokeWidth={1.6}
                        />
                        {Array.from({ length: 5 }, (_, oi) => {
                          const ox = px0 + 12 + oi * ((pw - 24) / 4);
                          return (
                            <g key={oi}>
                              <circle
                                cx={ox}
                                cy={weirY + 12.5}
                                r={3.2}
                                fill={isOverflowing ? "#38bdf8" : "#1e293b"}
                                stroke="#334155"
                                strokeWidth={0.9}
                              />
                              {isOverflowing ? (
                                <line
                                  className="pv-weir-cascade"
                                  x1={ox}
                                  y1={weirY + 23}
                                  x2={ox}
                                  y2={weirY + 13}
                                  stroke="#a5f3fc"
                                  strokeWidth={1.8}
                                />
                              ) : null}
                            </g>
                          );
                        })}
                      </g>
                    );
                  })}
                </g>
              )}
            </g>
          ) : null}
        </g>

        {/* BOLTED CIRCUMFERENTIAL CYLINDER-TO-CONE TRANSITION FLANGE RING */}
        <g pointerEvents="none">
          <rect
            x={leftX - 5}
            y={splitY - 5}
            width={chamber.width + 10}
            height={10}
            rx={2.5}
            fill={PIPE_METAL.flange}
            stroke={PIPE_METAL.stroke}
            strokeWidth={1.6}
          />
          <line
            x1={leftX - 3}
            y1={splitY - 2.5}
            x2={rightX + 3}
            y2={splitY - 2.5}
            stroke={PIPE_METAL.light}
            strokeWidth={1.2}
          />
          {Array.from({ length: 13 }, (_, bi) => {
            const bx = leftX + 8 + bi * ((chamber.width - 16) / 12);
            return (
              <circle
                key={bi}
                cx={bx}
                cy={splitY}
                r={1.7}
                fill={PIPE_METAL.bolt}
              />
            );
          })}
        </g>

        {/* TOP STRUCTURAL WALKWAY BRIDGE, PLANETARY DRIVE & N1..N8 BRIDGE NOZZLES */}
        <g>
          {/* Safety handrail top rail, mid knee-rail, stanchions & toe-kick plate */}
          <line
            x1={leftX - 10}
            y1={chamber.top - 34}
            x2={rightX + 10}
            y2={chamber.top - 34}
            stroke="#475569"
            strokeWidth={2.4}
          />
          <line
            x1={leftX - 10}
            y1={chamber.top - 21}
            x2={rightX + 10}
            y2={chamber.top - 21}
            stroke="#94a3b8"
            strokeWidth={1.6}
          />
          {Array.from({ length: 9 }, (_, i) => {
            const sx = leftX - 8 + i * ((chamber.width + 16) / 8);
            return (
              <line
                key={i}
                x1={sx}
                y1={chamber.top - 35}
                x2={sx}
                y2={chamber.top - 10}
                stroke="#64748b"
                strokeWidth={2}
              />
            );
          })}
          {/* Structural I-beam walkway girder */}
          <rect
            x={leftX - 16}
            y={chamber.top - 11}
            width={chamber.width + 32}
            height={15}
            rx={2.5}
            fill={PIPE_METAL.flange}
            stroke={PIPE_METAL.stroke}
            strokeWidth={2}
          />
          <line
            x1={leftX - 14}
            y1={chamber.top - 8}
            x2={rightX + 14}
            y2={chamber.top - 8}
            stroke={PIPE_METAL.highlight}
            strokeWidth={1.3}
          />

          {/* Concentric Flocculator VFD Drive Collar beneath Bridge Pedestal */}
          {ceq.floc_mixer ? (
            <g
              data-equip-key="floc_mixer"
              transform={`translate(${cx} ${chamber.top + 4})`}
            >
              <rect
                x={-18}
                y={0}
                width={36}
                height={12}
                rx={3}
                fill="#0284c7"
                stroke="#0f172a"
                strokeWidth={1.5}
              />
              <circle
                cx={11}
                cy={6}
                r={2.2}
                fill={flocRpm > 0 ? "#38bdf8" : "#64748b"}
              />
            </g>
          ) : null}

          {/* Central Planetary Rake Turntable & TEFC Finned Gearmotor */}
          {ceq.scraper_drive ? (
            <g
              data-equip-key="scraper_drive"
              transform={`translate(${cx} ${chamber.top - 11})`}
            >
              {/* Bolted turntable slew-ring pedestal */}
              <rect
                x={-25}
                y={-9}
                width={50}
                height={9}
                rx={2}
                fill={PIPE_METAL.core}
                stroke={PIPE_METAL.stroke}
                strokeWidth={1.6}
              />
              <rect
                x={-20}
                y={-23}
                width={40}
                height={14}
                rx={3}
                fill={PIPE_METAL.base}
                stroke={PIPE_METAL.stroke}
                strokeWidth={1.7}
              />
              {/* Finned vertical TEFC electric motor */}
              <rect
                x={-14}
                y={-50}
                width={28}
                height={27}
                rx={5}
                fill="#475569"
                stroke={PIPE_METAL.stroke}
                strokeWidth={1.8}
              />
              {[-8, -3, 2, 7].map((fx) => (
                <line
                  key={fx}
                  x1={fx}
                  y1={-46}
                  x2={fx}
                  y2={-26}
                  stroke="#94a3b8"
                  strokeWidth={1.4}
                />
              ))}
              {/* Analog torque overload dial gauge & status LED */}
              <circle
                cx={-10}
                cy={-16}
                r={4.2}
                fill="#f8fafc"
                stroke="#334155"
                strokeWidth={1.1}
              />
              <line
                x1={-10}
                y1={-16}
                x2={rakeOn && rakeRpm > 0 ? -7.8 : -11.5}
                y2={-18.2}
                stroke="#ef4444"
                strokeWidth={1.1}
              />
              <circle
                cx={10}
                cy={-16}
                r={3.2}
                fill={rakeOn && rakeRpm > 0 ? "#22c55e" : "#64748b"}
              />
            </g>
          ) : null}

          <ModularPortRow
            ports={layout.lidPorts}
            activePort={activePort}
            showNumbers={portNumbers}
            onPortClick={onPortClick}
            doseEquipKey="coagulant_dosing"
            doseColor={coagColor}
            doseActive={coagDoseActive}
            doseJetLen={92}
            txGradId={`cl-tx-${uid}`}
          />

          {/* Active animated flow ripples on side effluent pipe & bottom sludge pipe */}
          {isOverflowing && ceq.effluent_launder && layout.effluentLaunder ? (
            <line
              className="pv-pipe-flow-dash"
              x1={launderOnLeft ? leftX - 4 : rightX + 4}
              y1={launderY}
              x2={layout.ports.outlet.x}
              y2={launderY}
              stroke="#e0f2fe"
              strokeWidth={3}
              strokeLinecap="round"
            />
          ) : null}

          {/* Bottom Cone Apex Flange & Motorized Sludge Blowdown Valve */}
          {ceq.sludge_blowdown ? (
            <g
              data-equip-key="sludge_blowdown"
              transform={`translate(${cx} ${botY})`}
            >
              <rect
                x={-22}
                y={-3}
                width={44}
                height={7}
                rx={2}
                fill={PIPE_METAL.flange}
                stroke={PIPE_METAL.stroke}
                strokeWidth={1.5}
              />
              <rect
                x={-16}
                y={6}
                width={32}
                height={17}
                rx={3}
                fill={PIPE_METAL.core}
                stroke={PIPE_METAL.stroke}
                strokeWidth={1.6}
              />
              <rect
                x={16}
                y={9}
                width={10}
                height={11}
                rx={2}
                fill="#334155"
                stroke="#0f172a"
                strokeWidth={1.2}
              />
              <circle
                cx={0}
                cy={14.5}
                r={4.2}
                fill={isDesludging || sludgeValveOpen ? "#22c55e" : "#ef4444"}
              />
            </g>
          ) : null}
        </g>
      </svg>
    </div>
  );
}

const ProcessVesselCard = memo(ProcessVesselCardInner);
export default ProcessVesselCard;
