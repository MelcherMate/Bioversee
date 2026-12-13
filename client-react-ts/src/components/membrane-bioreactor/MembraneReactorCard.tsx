import {
  memo,
  useEffect,
  useId,
  useMemo,
  useState,
  type CSSProperties,
} from "react";
import type {
  BioreactorPiping,
  FluidMotionFactors,
} from "../../lib/bioreactorGeometry";
import {
  MEMBRANE_ARCHITECTURE_PRESETS,
  type CatalystMode,
  type MembraneArchitecture,
  type MembraneReactorEquipment,
  type UvSourcePlacement,
} from "../../lib/membraneReactorConfig";
import type { ThermalLoopField } from "../../lib/thermalLoopColor";
import {
  AeratorSupply,
  DoseInjectionValve,
  ROTOR_MAX_RPM,
  SpinningAgitator,
  ThermalJacket,
  VesselWaterPipe,
  type DoseMode,
  type JacketMode,
} from "../Canvas/BioreactorCard";
import "../Canvas/Bioreactor.css";
import { waterWidthForOd } from "../Canvas/bioreactorLayout";
import { StirredBubbleField } from "../Canvas/StirredBubbleField";
import { APPLE_DEPTH_COLORS } from "../pressure-vessel/apple-depth-style";
import { VESSEL_MAX_FILL_UNITS } from "../pressure-vessel/constants";
import { PIPE_FILL, PIPE_METAL } from "../pressure-vessel/pipe-style";
import { useSpringFillUnits } from "../pressure-vessel/useSpringFillUnits";
import { VesselWaterBody } from "../pressure-vessel/VesselWaterBody";
import type { InletFillVisualState } from "../pressure-vessel/useInletFillAnimation";
import type { DrainVisualState } from "../pressure-vessel/useDrainAnimation";
import {
  layoutMembraneReactor,
  type MembraneReactorLayout,
} from "./membraneReactorLayout";
import "./MembraneReactor.css";

export type MembraneReactorCardProps = {
  architecture: MembraneArchitecture;
  catalystMode: CatalystMode;
  uvPlacement: UvSourcePlacement;
  equipment: MembraneReactorEquipment;
  piping: BioreactorPiping;
  fillUnits?: number;
  inletFill?: InletFillVisualState;
  drainAnim?: DrainVisualState;
  uvOn?: boolean;
  uvIntensity?: number; // 0..100
  permeateOn?: boolean;
  backwashOn?: boolean;
  aeratorVal?: number; // 0..100
  rotorVal?: number; // 0..300
  tmpKpa?: number;
  jacketMode?: JacketMode;
  doseMode?: DoseMode;
  /**
   * When plant pipes feed the jacket / dose / air ports, delay the vessel-side
   * fill so the utility appears to arrive from the plant first (bioreactor).
   */
  jacketAwaitExternal?: boolean;
  doseAwaitExternal?: boolean;
  airAwaitExternal?: boolean;
  jacketTempField?: ThermalLoopField | null;
  jacketLoopSpan?: { start01: number; end01: number } | null;
  fluidMotion?: FluidMotionFactors;
  sensorAlarms?: {
    temperature?: boolean;
    ph?: boolean;
    tmp?: boolean;
  };
  translateX: number;
  translateY: number;
  scale: number;
  onMouseDown?: (event: React.MouseEvent) => void;
};

const SLURRY_PARTICLES = Array.from({ length: 24 }, (_, i) => ({
  leftPct: 9 + ((i * 37) % 80),
  topPct: 20 + ((i * 53) % 70),
  delaySec: ((i * 0.33) % 3.5).toFixed(2),
}));

const HOLLOW_FIBER_FRACS = [0.16, 0.27, 0.38, 0.5, 0.62, 0.73, 0.84];

/**
 * Transmembrane-pressure transmitter on the permeate suction line — uses the
 * bioreactor's yellow industrial TX housing, open-bore saddle clamp, dark
 * lamp bezel, and cable gland boss.
 */
function TmpTransmitter({
  x,
  y,
  pipeOd,
  alarm,
  active,
}: {
  x: number;
  y: number;
  pipeOd: number;
  alarm: boolean;
  active: boolean;
}) {
  const headY = -pipeOd / 2 - 38;
  const boreHalf = Math.max(3, (pipeOd - 6) / 2 + 0.5);
  const jawOuter = pipeOd / 2 + 2;
  const jawHeight = Math.max(2.5, jawOuter - boreHalf);
  const lampColor = alarm ? "#f04438" : active ? "#3dd68c" : "#64748b";

  return (
    <g
      className="br-flowmeter"
      data-equip-key="sensor_tmp"
      transform={`translate(${x} ${y})`}
    >
      <rect
        x={-16}
        y={headY - 4}
        width={38}
        height={jawOuter - headY + 8}
        fill="transparent"
      />
      {/* Top / bottom saddle clamps — open bore so permeate stream passes cleanly */}
      <rect
        x={-7.5}
        y={-jawOuter}
        width={15}
        height={jawHeight}
        rx={2}
        fill={PIPE_FILL}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.2}
      />
      <rect
        x={-7.5}
        y={boreHalf}
        width={15}
        height={jawHeight}
        rx={2}
        fill={PIPE_FILL}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.2}
      />
      {/* Stainless impulse stem */}
      <rect
        x={-4.5}
        y={-pipeOd / 2 - 18}
        width={9}
        height={16}
        rx={1}
        fill="#e8e8e8"
        stroke="#9a9a9a"
        strokeWidth={0.8}
      />
      {/* Yellow industrial pressure TX housing (matches `.sensor--pressure`) */}
      <rect
        x={-13}
        y={headY}
        width={26}
        height={20}
        rx={4}
        fill={alarm ? "#fef2f2" : "#e8b923"}
        stroke={alarm ? "#dc2626" : "#c99212"}
        strokeWidth={1}
      />
      {/* Right cable gland boss */}
      <rect x={13} y={headY + 6} width={6.5} height={8.5} rx={1.2} fill="#2a2a2a" />
      {/* Dark lamp & pressure bar bezel */}
      <rect
        x={-9.5}
        y={headY + 4}
        width={19}
        height={12}
        rx={2}
        fill="#1a1a1a"
        stroke="#0a0a0a"
        strokeWidth={0.6}
      />
      <circle
        cx={-3.5}
        cy={headY + 10}
        r={3}
        fill={lampColor}
        style={
          alarm || active
            ? {
                filter: `drop-shadow(0 0 3px color-mix(in srgb, ${lampColor} 75%, transparent))`,
              }
            : undefined
        }
      />
      {/* Miniature TMP bar scale inside bezel */}
      <path
        d={`M2.5 ${headY + 7.5}H7M2.5 ${headY + 10}H6.2M2.5 ${headY + 12.5}H7`}
        stroke={alarm ? "#fca5a5" : "#94a3b8"}
        strokeWidth={1.2}
        strokeLinecap="round"
      />
    </g>
  );
}

/**
 * Compact digital backwash solenoid tee on the permeate suction line — open-bore
 * forged stainless saddle + lower backwash stub + dark digital solenoid head.
 */
function BackwashValveUnit({
  x,
  y,
  pipeOd,
  active,
}: {
  x: number;
  y: number;
  pipeOd: number;
  active: boolean;
}) {
  const headY = -pipeOd / 2 - 34;
  const boreHalf = Math.max(3, (pipeOd - 6) / 2 + 0.5);
  const jawOuter = pipeOd / 2 + 2.2;
  const jawHeight = Math.max(2.5, jawOuter - boreHalf);
  const lampColor = active ? "#38bdf8" : "#3dd68c";

  return (
    <g
      className="br-flowmeter"
      data-equip-key="backwash_valve"
      transform={`translate(${x} ${y})`}
    >
      <rect
        x={-15}
        y={headY - 4}
        width={30}
        height={jawOuter + 14 - headY + 6}
        fill="transparent"
      />
      {/* Open-bore forged tee collars so permeate water passes continuously */}
      <rect
        x={-8.5}
        y={-jawOuter}
        width={17}
        height={jawHeight}
        rx={2}
        fill={PIPE_METAL.flange}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.2}
      />
      <rect
        x={-8.5}
        y={boreHalf}
        width={17}
        height={jawHeight}
        rx={2}
        fill={PIPE_METAL.flange}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.2}
      />
      {/* Lower backwash flush check-port stub + sanitary cap */}
      <rect
        x={-4.5}
        y={jawOuter - 0.5}
        width={9}
        height={7}
        rx={1.2}
        fill={PIPE_FILL}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.1}
      />
      <rect
        x={-6.5}
        y={jawOuter + 6}
        width={13}
        height={3.6}
        rx={1.2}
        fill={PIPE_METAL.flange}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.1}
      />
      {/* Stainless actuator bonnet stem */}
      <rect
        x={-4}
        y={-pipeOd / 2 - 16}
        width={8}
        height={14}
        rx={1}
        fill={PIPE_FILL}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1}
      />
      {/* Modern digital solenoid actuator housing */}
      <rect
        x={-11.5}
        y={headY}
        width={23}
        height={18}
        rx={3.5}
        fill="#27272a"
        stroke="#141414"
        strokeWidth={1.2}
      />
      <rect
        x={-9.5}
        y={headY + 2}
        width={19}
        height={3}
        rx={1}
        fill="#52525b"
        opacity={0.45}
      />
      {/* OLED status window + reverse-pulse chevron + LED */}
      <rect
        x={-8.5}
        y={headY + 6}
        width={17}
        height={9}
        rx={1.6}
        fill="#0f172a"
        stroke="#090d16"
        strokeWidth={0.7}
      />
      <circle
        cx={-3.8}
        cy={headY + 10.5}
        r={2.5}
        fill={lampColor}
        style={{
          filter: `drop-shadow(0 0 3px color-mix(in srgb, ${lampColor} 75%, transparent))`,
        }}
      />
      <path
        d={`M4.8 ${headY + 8.3}L2 ${headY + 10.5}L4.8 ${headY + 12.7}M6.4 ${headY + 10.5}H2.4`}
        fill="none"
        stroke={active ? "#7dd3fc" : "#94a3b8"}
        strokeWidth={1.2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </g>
  );
}

/**
 * Side-wall sanitary optical sensor port + dark anodized transmitter housing
 * for UV irradiance (left reaction wall) and turbidity/UV254 (right wall).
 */
function WallOpticalSensor({
  x,
  y,
  wallThickness,
  side,
  kind,
  uvActive,
}: {
  x: number;
  y: number;
  wallThickness: number;
  side: "left" | "right";
  kind: "uv" | "turbidity";
  uvActive: boolean;
}) {
  const equipKey =
    kind === "uv" ? "sensor_uv_irradiance" : "sensor_turbidity";
  const dir = side === "left" ? 1 : -1;
  const lampColor =
    kind === "uv" ? (uvActive ? "#c084fc" : "#3dd68c") : "#3dd68c";
  const lensFill =
    kind === "uv"
      ? uvActive
        ? "#d8b4fe"
        : "#cbd5e1"
      : "#7dd3fc";

  return (
    <g
      data-equip-key={equipKey}
      transform={`translate(${x} ${y}) scale(${dir} 1)`}
    >
      <rect
        x={-30}
        y={-18}
        width={wallThickness + 42}
        height={36}
        fill="transparent"
      />
      {/* Outer sanitary weld ferrule + clamp flange on exterior vessel wall */}
      <rect
        x={-4.5}
        y={-11}
        width={5.5}
        height={22}
        rx={1.5}
        fill={PIPE_METAL.flange}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.3}
      />
      <circle cx={-1.8} cy={-7.5} r={1.2} fill={PIPE_METAL.bolt} />
      <circle cx={-1.8} cy={7.5} r={1.2} fill={PIPE_METAL.bolt} />
      {/* Stainless optical barrel penetrating the 20 px vessel shell */}
      <rect
        x={0}
        y={-5.5}
        width={wallThickness + 2}
        height={11}
        rx={1.2}
        fill={PIPE_FILL}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.2}
      />
      {/* Wetted sapphire/quartz optical window protruding into the chamber */}
      <path
        d={`M${wallThickness + 1.5} -4.5H${wallThickness + 5.5}A3.5 4.5 0 0 1 ${wallThickness + 5.5} 4.5H${wallThickness + 1.5}Z`}
        fill={lensFill}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.1}
        style={
          kind === "uv" && uvActive
            ? {
                filter: "drop-shadow(2px 0 5px rgba(168, 85, 247, 0.8))",
              }
            : undefined
        }
      />
      {/* Dark anodized optical transmitter housing (matches bioreactor `.sensor__port`) */}
      <rect
        x={-23}
        y={-12}
        width={18.5}
        height={24}
        rx={3}
        fill="#262626"
        stroke="#141414"
        strokeWidth={1.3}
      />
      <rect
        x={-21}
        y={-9.5}
        width={4}
        height={19}
        rx={1.2}
        fill="#52525b"
        opacity={0.45}
      />
      {/* Exterior cable gland boss */}
      <rect
        x={-27.5}
        y={-4}
        width={4.5}
        height={8}
        rx={1.1}
        fill="#18181b"
        stroke="#0a0a0a"
        strokeWidth={0.8}
      />
      {/* Status LED */}
      <circle
        cx={-11.5}
        cy={0}
        r={3}
        fill={lampColor}
        stroke="#0a0a0a"
        strokeWidth={0.8}
        style={{
          filter: `drop-shadow(0 0 4px color-mix(in srgb, ${lampColor} 75%, transparent))`,
        }}
      />
    </g>
  );
}

/**
 * Above-lid sanitary mounting flange + dark anodized connector head for the
 * immersed UV quartz lamp (matches `.sensor__port` & `PipeShellJoint`).
 */
function ImmersedUvHead({
  cx,
  lidY,
  active,
}: {
  cx: number;
  lidY: number;
  active: boolean;
}) {
  const lampColor = active ? "#c084fc" : "#64748b";
  return (
    <g data-equip-key="uv_lamp" transform={`translate(${cx} ${lidY})`}>
      <rect x={-20} y={-34} width={40} height={42} fill="transparent" />
      {/* Sanitary lid flange + seal collar */}
      <rect
        x={-17}
        y={-3.5}
        width={34}
        height={7}
        rx={1.6}
        fill={PIPE_METAL.flange}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.5}
      />
      <circle cx={-12} cy={0} r={1.4} fill={PIPE_METAL.bolt} />
      <circle cx={12} cy={0} r={1.4} fill={PIPE_METAL.bolt} />
      <rect
        x={-11}
        y={-10}
        width={22}
        height={6.5}
        rx={1.2}
        fill={PIPE_FILL}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.4}
      />
      {/* Dark anodized power connector cap (matches bioreactor probe ports) */}
      <rect
        x={-12}
        y={-30}
        width={24}
        height={20}
        rx={3}
        fill="#262626"
        stroke="#141414"
        strokeWidth={1.4}
      />
      <rect
        x={-10}
        y={-28}
        width={5}
        height={16}
        rx={1.5}
        fill="#52525b"
        opacity={0.45}
      />
      {/* Power cord boss */}
      <rect
        x={-17.5}
        y={-24}
        width={5.5}
        height={8}
        rx={1.2}
        fill="#1a1a1a"
        stroke="#0a0a0a"
        strokeWidth={0.8}
      />
      {/* UV status lamp */}
      <circle
        cx={1.5}
        cy={-20}
        r={3.4}
        fill={lampColor}
        stroke="#0a0a0a"
        strokeWidth={0.9}
        style={
          active
            ? {
                filter:
                  "drop-shadow(0 0 5px color-mix(in srgb, #a855f7 85%, transparent))",
              }
            : undefined
        }
      />
    </g>
  );
}

/**
 * Submerged quartz immersion thimble + internal UV arc filament (drawn inside
 * the vessel behind the translucent liquid surface).
 */
function ImmersedUvQuartzWell({
  cx,
  top,
  height,
  active,
  strength,
}: {
  cx: number;
  top: number;
  height: number;
  active: boolean;
  strength: number;
}) {
  const gradId = `pmr-uv-arc-${useId().replace(/:/g, "")}`;
  return (
    <g data-equip-key="uv_lamp" transform={`translate(${cx} ${top})`}>
      <rect x={-16} y={-4} width={32} height={height + 6} fill="transparent" />
      <defs>
        <linearGradient id={gradId} x1="-6" y1="0" x2="6" y2="0" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={active ? "#7c3aed" : "#475569"} />
          <stop offset="50%" stopColor={active ? "#f5f3ff" : "#94a3b8"} />
          <stop offset="100%" stopColor={active ? "#7c3aed" : "#475569"} />
        </linearGradient>
      </defs>
      {/* Top inner ceiling ceramic/stainless collar */}
      <rect
        x={-13}
        y={-2}
        width={26}
        height={10}
        rx={2}
        fill={PIPE_METAL.flange}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.4}
      />
      {/* Double-walled quartz immersion sleeve */}
      <rect
        x={-11.5}
        y={6}
        width={23}
        height={height - 14}
        rx={11.5}
        fill="rgba(241, 245, 249, 0.46)"
        stroke="#64748b"
        strokeWidth={1.5}
      />
      {/* UV arc filament tube */}
      <rect
        x={-5}
        y={18}
        width={10}
        height={height - 40}
        rx={5}
        fill={`url(#${gradId})`}
        opacity={active ? 0.65 + strength * 0.35 : 0.55}
        style={
          active
            ? {
                filter: `drop-shadow(0 0 ${8 + strength * 10}px rgba(139, 92, 246, 0.85))`,
              }
            : undefined
        }
      />
      {/* Top & bottom ceramic electrode pinch caps */}
      <rect x={-6.5} y={13} width={13} height={6} rx={1.5} fill={PIPE_METAL.light} stroke={PIPE_METAL.stroke} strokeWidth={1} />
      <rect x={-6.5} y={height - 25} width={13} height={6} rx={1.5} fill={PIPE_METAL.light} stroke={PIPE_METAL.stroke} strokeWidth={1} />
      {/* Quartz glass vertical specular highlight */}
      <rect
        x={-8.2}
        y={14}
        width={3.2}
        height={height - 34}
        rx={1.6}
        fill="#ffffff"
        opacity={0.52}
      />
      {/* Stainless bottom thimble end-cap */}
      <path
        d={`M-11.5 ${height - 14}H11.5V${height - 9}A11.5 9 0 0 1 -11.5 ${height - 9}Z`}
        fill={PIPE_METAL.flange}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.4}
      />
    </g>
  );
}

/**
 * Side-wall external UV-LED heatsink & optical emitter array in `PIPE_METAL`.
 */
function ExternalUvArray({
  uvArray,
  active,
}: {
  uvArray: MembraneReactorLayout["uvArray"];
  active: boolean;
}) {
  const { left, top, width, height } = uvArray;
  const finCount = Math.max(4, Math.floor((height - 28) / 14));
  const fins = Array.from({ length: finCount }, (_, i) => {
    const fy = 16 + i * ((height - 32) / Math.max(1, finCount - 1));
    return `M5 ${fy.toFixed(1)}H${width - 8}`;
  }).join("");

  return (
    <g data-equip-key="uv_lamp" transform={`translate(${left} ${top})`}>
      <rect
        x={-10}
        y={-8}
        width={width + 14}
        height={height + 16}
        fill="transparent"
      />
      {/* Top & bottom bolted shell-mounting brackets */}
      <rect
        x={width - 8}
        y={-6}
        width={10}
        height={8}
        rx={1.5}
        fill={PIPE_METAL.flange}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.4}
      />
      <rect
        x={width - 8}
        y={height - 2}
        width={10}
        height={8}
        rx={1.5}
        fill={PIPE_METAL.flange}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.4}
      />
      {/* Brushed-stainless finned heatsink body */}
      <rect
        x={2}
        y={0}
        width={width - 4}
        height={height}
        rx={4}
        fill={PIPE_FILL}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.8}
      />
      <rect
        x={4.5}
        y={4}
        width={5}
        height={height - 8}
        rx={2}
        fill={PIPE_METAL.core}
        opacity={0.5}
      />
      <path
        d={fins}
        stroke={PIPE_METAL.bolt}
        strokeOpacity={0.55}
        strokeWidth={1.6}
        strokeLinecap="round"
      />
      {/* Side dark anodized LED driver box + status lamp */}
      <rect
        x={-7}
        y={height / 2 - 15}
        width={9}
        height={30}
        rx={2}
        fill="#262626"
        stroke="#141414"
        strokeWidth={1.3}
      />
      <circle
        cx={-2.5}
        cy={height / 2}
        r={2.8}
        fill={active ? "#c084fc" : "#858b97"}
        style={
          active
            ? {
                filter:
                  "drop-shadow(0 0 4px color-mix(in srgb, #a855f7 85%, transparent))",
              }
            : undefined
        }
      />
      {/* Optical quartz emitter strip flush against the vessel wall */}
      <rect
        x={width - 4}
        y={8}
        width={4.5}
        height={height - 16}
        rx={1.5}
        fill={active ? "#a855f7" : "#475569"}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1}
        style={
          active
            ? {
                filter: "drop-shadow(3px 0 8px rgba(168, 85, 247, 0.75))",
              }
            : undefined
        }
      />
    </g>
  );
}

/**
 * Submerged hollow-fiber or flat-sheet membrane cassettes + coaxial stainless
 * permeate collection manifold with individual cassette suction risers.
 */
function SubmergedMembraneAssembly({
  layout,
  isFlatSheet,
  catalyzed,
  uvActive,
  fiberStroke,
  permeateWater,
}: {
  layout: MembraneReactorLayout;
  isFlatSheet: boolean;
  catalyzed: boolean;
  uvActive: boolean;
  fiberStroke: string;
  permeateWater: boolean;
}) {
  const { inner, membraneZone } = layout;
  const headerX = membraneZone.left - inner.left - 4;
  const headerW = membraneZone.right - membraneZone.left + 8;
  const headerCenterY = membraneZone.headerY - inner.top;
  const headerOd = 13;
  const midCx =
    (membraneZone.centersX[Math.floor(membraneZone.centersX.length / 2)] ??
      (membraneZone.left + membraneZone.right) / 2) - inner.left;

  return (
    <svg
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 3,
        pointerEvents: "none",
      }}
      width={inner.width}
      height={inner.height}
      viewBox={`0 0 ${inner.width} ${inner.height}`}
    >
      {/* Individual stainless suction stubs joining each cassette up into the manifold */}
      {membraneZone.centersX.map((cx, i) => {
        const lx = cx - inner.left;
        const modTopY = membraneZone.top - inner.top;
        return (
          <g key={`stub-${i}`}>
            <line
              x1={lx}
              y1={headerCenterY}
              x2={lx}
              y2={modTopY + 3}
              stroke={PIPE_METAL.stroke}
              strokeWidth={11}
            />
            <line
              x1={lx}
              y1={headerCenterY}
              x2={lx}
              y2={modTopY + 3}
              stroke={PIPE_FILL}
              strokeWidth={8}
            />
            {permeateWater ? (
              <line
                x1={lx}
                y1={headerCenterY}
                x2={lx}
                y2={modTopY + 2}
                stroke={APPLE_DEPTH_COLORS.blue}
                strokeWidth={4}
              />
            ) : null}
            <rect
              x={lx - 7}
              y={modTopY - 4.5}
              width={14}
              height={4.5}
              rx={1.2}
              fill={PIPE_METAL.flange}
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.2}
            />
          </g>
        );
      })}

      {/* Coaxial brushed-stainless permeate collection manifold */}
      <rect
        x={headerX}
        y={headerCenterY - (headerOd + 3) / 2}
        width={headerW}
        height={headerOd + 3}
        rx={4}
        fill={PIPE_METAL.stroke}
      />
      <rect
        x={headerX + 1.5}
        y={headerCenterY - headerOd / 2}
        width={headerW - 3}
        height={headerOd}
        rx={3}
        fill={PIPE_FILL}
      />
      <rect
        x={headerX + 4}
        y={headerCenterY - 2.4}
        width={headerW - 8}
        height={4.2}
        rx={2}
        fill={PIPE_METAL.core}
        opacity={0.75}
      />
      {/* End caps + central permeate riser tee collar */}
      <rect
        x={headerX - 1}
        y={headerCenterY - 8.5}
        width={5}
        height={17}
        rx={1.4}
        fill={PIPE_METAL.flange}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.3}
      />
      <rect
        x={headerX + headerW - 4}
        y={headerCenterY - 8.5}
        width={5}
        height={17}
        rx={1.4}
        fill={PIPE_METAL.flange}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.3}
      />
      <rect
        x={midCx - 11}
        y={headerCenterY - 9.5}
        width={22}
        height={19}
        rx={2.5}
        fill={PIPE_METAL.flange}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.4}
      />

      {/* Three submerged membrane cassettes */}
      {membraneZone.centersX.map((cx, i) => {
        const localX = cx - inner.left - membraneZone.moduleWidth / 2;
        const localY = membraneZone.top - inner.top;
        const w = membraneZone.moduleWidth;
        const h = membraneZone.moduleHeight;
        const capH = 13;

        return (
          <g key={`mod-${i}`}>
            {isFlatSheet ? (
              /* Flat-sheet cassette rack: stainless side rails + multi-plate envelope panels */
              <g>
                <rect
                  x={localX + 1.5}
                  y={localY + capH - 1}
                  width={3.5}
                  height={h - capH * 2 + 2}
                  fill={PIPE_METAL.mid}
                  stroke={PIPE_METAL.stroke}
                  strokeWidth={1.1}
                />
                <rect
                  x={localX + w - 5}
                  y={localY + capH - 1}
                  width={3.5}
                  height={h - capH * 2 + 2}
                  fill={PIPE_METAL.mid}
                  stroke={PIPE_METAL.stroke}
                  strokeWidth={1.1}
                />
                {[0, 1, 2].map((plateIdx) => {
                  const plateW = (w - 15) / 3;
                  const px = localX + 6.5 + plateIdx * (plateW + 1);
                  return (
                    <g key={plateIdx}>
                      <rect
                        x={px}
                        y={localY + capH}
                        width={plateW}
                        height={h - capH * 2}
                        rx={1.5}
                        fill={fiberStroke}
                        fillOpacity={0.9}
                        stroke={PIPE_METAL.stroke}
                        strokeWidth={1.1}
                      />
                      {catalyzed ? (
                        <rect
                          x={px}
                          y={localY + capH}
                          width={plateW}
                          height={h - capH * 2}
                          rx={1.5}
                          fill="#a855f7"
                          fillOpacity={uvActive ? 0.34 : 0.15}
                        />
                      ) : null}
                      <line
                        x1={px + plateW / 2}
                        y1={localY + capH + 4}
                        x2={px + plateW / 2}
                        y2={localY + h - capH - 4}
                        stroke={permeateWater ? APPLE_DEPTH_COLORS.blue : "#94a3b8"}
                        strokeOpacity={0.65}
                        strokeWidth={1.1}
                      />
                    </g>
                  );
                })}
              </g>
            ) : (
              /* Hollow-fiber cassette: side tie-rods + dense capillary fiber bundle */
              <g>
                <rect
                  x={localX + 3}
                  y={localY + capH}
                  width={w - 6}
                  height={h - capH * 2}
                  fill="rgba(226, 232, 240, 0.2)"
                />
                <line
                  x1={localX + 2.5}
                  y1={localY + capH}
                  x2={localX + 2.5}
                  y2={localY + h - capH}
                  stroke={PIPE_METAL.stroke}
                  strokeWidth={2}
                />
                <line
                  x1={localX + w - 2.5}
                  y1={localY + capH}
                  x2={localX + w - 2.5}
                  y2={localY + h - capH}
                  stroke={PIPE_METAL.stroke}
                  strokeWidth={2}
                />
                {HOLLOW_FIBER_FRACS.map((frac, fIdx) => {
                  const fx = localX + w * frac;
                  const activeStroke =
                    catalyzed && uvActive ? "#e9d5ff" : fiberStroke;
                  return (
                    <g key={fIdx}>
                      <line
                        x1={fx}
                        y1={localY + capH}
                        x2={fx}
                        y2={localY + h - capH}
                        stroke="rgba(51, 65, 85, 0.42)"
                        strokeWidth={3.1}
                      />
                      <line
                        x1={fx}
                        y1={localY + capH}
                        x2={fx}
                        y2={localY + h - capH}
                        stroke={activeStroke}
                        strokeWidth={2.1}
                      />
                    </g>
                  );
                })}
              </g>
            )}

            {/* Machined stainless top & bottom potting headers */}
            <rect
              x={localX}
              y={localY}
              width={w}
              height={capH}
              rx={2.5}
              fill={PIPE_METAL.flange}
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.5}
            />
            <rect
              x={localX + 3}
              y={localY + 2.5}
              width={w - 6}
              height={3.2}
              rx={1.2}
              fill={PIPE_METAL.core}
              opacity={0.55}
            />
            <circle cx={localX + 5.5} cy={localY + capH / 2} r={1.3} fill={PIPE_METAL.bolt} />
            <circle cx={localX + w - 5.5} cy={localY + capH / 2} r={1.3} fill={PIPE_METAL.bolt} />

            <rect
              x={localX}
              y={localY + h - capH}
              width={w}
              height={capH}
              rx={2.5}
              fill={PIPE_METAL.flange}
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.5}
            />
            <rect
              x={localX + 3}
              y={localY + h - capH + 2.5}
              width={w - 6}
              height={3.2}
              rx={1.2}
              fill={PIPE_METAL.core}
              opacity={0.55}
            />
            <circle cx={localX + 5.5} cy={localY + h - capH / 2} r={1.3} fill={PIPE_METAL.bolt} />
            <circle cx={localX + w - 5.5} cy={localY + h - capH / 2} r={1.3} fill={PIPE_METAL.bolt} />
          </g>
        );
      })}
    </svg>
  );
}

export const MembraneReactorCard = memo(function MembraneReactorCard(
  props: MembraneReactorCardProps
) {
  const layout = useMemo(
    () => layoutMembraneReactor(props.architecture, props.piping),
    [props.architecture, props.piping]
  );

  const hasInternalMembrane =
    MEMBRANE_ARCHITECTURE_PRESETS[props.architecture].hasInternalMembrane;
  const isFlatSheet = props.architecture === "submerged_flat_sheet";

  const drainAnim = props.drainAnim;
  const inletFill = props.inletFill;
  const rawFillUnits =
    props.fillUnits ?? Math.round(VESSEL_MAX_FILL_UNITS * 0.88);
  const levelFillUnits =
    drainAnim?.isLevelFrozen && drainAnim.frozenFillUnits != null
      ? drainAnim.frozenFillUnits
      : rawFillUnits;
  const levelFollowExact = Boolean(
    inletFill?.isAnimating ||
      (drainAnim?.isAnimating && !drainAnim.isLevelFrozen)
  );
  const { displayFillUnits, fillVelocity } = useSpringFillUnits(
    levelFillUnits,
    {
      stiffness: 120,
      damping: 0.68,
      followExact: levelFollowExact,
    }
  );

  const aeratorVal = props.equipment.aerator ? props.aeratorVal ?? 0 : 0;
  const rotorVal = props.equipment.stirrer ? props.rotorVal ?? 0 : 0;
  const rotorNorm = Math.min(1, Math.max(0, rotorVal / ROTOR_MAX_RPM));
  // Bubbles start once the supply riser has carried air to the sparger.
  const airActive = aeratorVal > 0;
  const [airAtSparger, setAirAtSparger] = useState(airActive);
  useEffect(() => {
    if (!airActive) setAirAtSparger(false);
  }, [airActive]);
  const bubbleAeratorVal = airActive && airAtSparger ? aeratorVal : 0;
  const waveVelocity =
    fillVelocity + (bubbleAeratorVal / 100) * 28 + rotorNorm * 18;
  const fillRatioRaw = displayFillUnits / VESSEL_MAX_FILL_UNITS;
  const fillRatio = Math.max(0, Math.min(1, fillRatioRaw));
  const waterPct = fillRatio * 100;
  const cavitationStrength =
    waterPct >= 40 && rotorNorm > 0.5
      ? Math.min(1, (rotorNorm - 0.5) / 0.5)
      : 0;
  // The bubble canvas only spans the filled column: express the fixed sparger
  // height as a share of it (same as the bioreactor).
  const spargerSpawnBottomPct = Math.min(
    92,
    Math.max(2, layout.aerator.spawnBottomPctAtFull / Math.max(0.05, fillRatio))
  );

  // Inlet / drain slugs in pipe px, plus falling headspace stream (bioreactor).
  const inletPipeLen = layout.fillInlet.pipePathLength;
  const showInletWater = Boolean(inletFill && inletFill.head > inletFill.tail);
  const inletTail =
    showInletWater && inletFill ? Math.min(inletFill.tail, inletPipeLen) : 0;
  const inletHead =
    showInletWater && inletFill ? Math.min(inletFill.head, inletPipeLen) : 0;
  const showDrainWater = Boolean(drainAnim && drainAnim.head > drainAnim.tail);
  const drainRiseLength =
    Math.min(1, Math.max(0, levelFillUnits / VESSEL_MAX_FILL_UNITS)) *
    layout.outflow.columnHeight;

  let fillStream: { top: number; height: number } | null = null;
  if (showInletWater && inletFill) {
    const surfaceYInClip = (1 - fillRatioRaw) * layout.inner.height;
    const fallTail = Math.max(inletPipeLen, inletFill.tail);
    const streamTop = Math.max(
      0,
      layout.fillInlet.tipY - layout.inner.top + (fallTail - inletPipeLen)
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

  const uvActive =
    props.equipment.uv_lamp &&
    props.uvPlacement !== "none" &&
    Boolean(props.uvOn) &&
    (props.uvIntensity ?? 0) > 0;
  const uvStrength = uvActive
    ? Math.min(1, Math.max(0.15, (props.uvIntensity ?? 75) / 100))
    : 0;

  const tmpKpa = props.tmpKpa ?? 15;
  const foulRatio = Math.min(1, Math.max(0, (tmpKpa - 5) / 65));
  const tmpAlarm = Boolean(props.sensorAlarms?.tmp) || tmpKpa >= 50;
  const fiberStroke =
    foulRatio > 0.65 ? "#d97706" : foulRatio > 0.35 ? "#eab308" : "#f8fafc";

  const permeateActive =
    hasInternalMembrane &&
    props.equipment.permeate_pump &&
    Boolean(props.permeateOn);
  const backwashActive =
    hasInternalMembrane &&
    props.equipment.backwash_valve &&
    Boolean(props.backwashOn);
  const permeateWater = permeateActive || backwashActive;

  const agitatorStyle = useMemo(
    () =>
      ({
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
      }) as CSSProperties,
    [layout.agitator]
  );

  return (
    <div
      className="pmr-card"
      style={{
        position: "absolute",
        width: layout.cardWidth,
        height: layout.cardHeight,
        transform: `translate(${props.translateX}px, ${props.translateY}px) scale(${props.scale})`,
      }}
      onMouseDown={props.onMouseDown}
    >
      {/* Reaction Chamber — same brushed-grey shell language as Bioreactor */}
      <div
        className="reaction_chamber"
        style={{
          left: layout.chamber.left,
          top: layout.chamber.top,
          width: layout.chamber.width,
          height: layout.chamber.height,
          borderWidth: layout.chamber.border,
          borderRadius: layout.chamber.radius,
        }}
      />

      {props.equipment.thermal_jacket ? (
        <ThermalJacket
          mode={props.jacketMode ?? "idle"}
          layout={layout}
          awaitExternal={Boolean(props.jacketAwaitExternal)}
          tempField={props.jacketTempField}
          loopSpan={props.jacketLoopSpan}
        />
      ) : null}

      <VesselWaterPipe
        run={layout.fillInlet}
        className="br-fill-inlet"
        waterColor={APPLE_DEPTH_COLORS.cyan}
        waterWidth={waterWidthForOd(layout.fillInlet.pipeOd)}
        waterTail={inletTail}
        waterHead={Math.max(inletTail, inletHead)}
      />

      {/* Overhead electric stirrer drive + lengthened shaft + Rushton turbine(s) */}
      {props.equipment.stirrer ? (
        <SpinningAgitator
          rotorNorm={rotorNorm}
          cavitationStrength={cavitationStrength}
          stages={layout.agitator.stages}
          style={agitatorStyle}
        />
      ) : null}

      {/* Bioreactor-style dark anodized temperature & pH lid probes */}
      {props.equipment.sensor_temperature ? (
        <div
          className="sensor sensor--temp"
          data-equip-key="sensor_temperature"
          style={{
            left: layout.probes.temperatureX - layout.probes.width / 2,
            right: "auto",
            top: layout.probes.top,
            width: layout.probes.width,
            height: layout.probes.tempHeight,
          }}
          aria-hidden
        >
          <div className="sensor__port">
            <span
              className={`sensor__lamp${
                props.sensorAlarms?.temperature
                  ? " sensor__lamp--alarm is-flashing"
                  : " sensor__lamp--ok"
              }`}
            />
          </div>
          <div className="sensor__collar" />
          <div className="sensor__shaft" />
          <div className="sensor__tip" />
        </div>
      ) : null}
      {props.equipment.sensor_ph ? (
        <div
          className="sensor sensor--ph"
          data-equip-key="sensor_ph"
          style={{
            left: layout.probes.phX - layout.probes.width / 2,
            right: "auto",
            top: layout.probes.top,
            width: layout.probes.width,
            height: layout.probes.phHeight,
          }}
          aria-hidden
        >
          <div className="sensor__port">
            <span
              className={`sensor__lamp${
                props.sensorAlarms?.ph
                  ? " sensor__lamp--alarm is-flashing"
                  : " sensor__lamp--ok"
              }`}
            />
          </div>
          <div className="sensor__collar" />
          <div className="sensor__shaft" />
          <div className="sensor__tip" />
        </div>
      ) : null}

      {props.equipment.outflow ? (
        <VesselWaterPipe
          run={layout.outflow}
          className="br-outflow"
          equipKey="outflow"
          waterColor={APPLE_DEPTH_COLORS.blue}
          waterWidth={waterWidthForOd(layout.outflow.pipeOd)}
          waterTail={
            showDrainWater && drainAnim
              ? Math.max(drainRiseLength, drainAnim.tail) - drainRiseLength
              : 0
          }
          waterHead={
            showDrainWater && drainAnim ? drainAnim.head - drainRiseLength : 0
          }
        />
      ) : null}

      {/* Submerged internals behind the water body (quartz well & stainless baffle) */}
      {(props.equipment.uv_lamp && props.uvPlacement === "immersed_quartz") ||
      (hasInternalMembrane && props.equipment.uv_shield_baffle) ? (
        <svg
          className="pmr-internals-svg"
          viewBox={`0 0 ${layout.cardWidth} ${layout.cardHeight}`}
          width={layout.cardWidth}
          height={layout.cardHeight}
          aria-hidden
        >
          {props.equipment.uv_lamp && props.uvPlacement === "immersed_quartz" ? (
            <ImmersedUvQuartzWell
              cx={layout.uvZone.cx}
              top={layout.uvZone.sleeveTop}
              height={layout.uvZone.sleeveHeight}
              active={uvActive}
              strength={uvStrength}
            />
          ) : null}
          {hasInternalMembrane && props.equipment.uv_shield_baffle ? (
            <g data-equip-key="uv_shield_baffle">
              <rect
                x={layout.baffle.x - 8}
                y={layout.baffle.top - 4}
                width={layout.baffle.width + 16}
                height={layout.baffle.height + 8}
                fill="transparent"
              />
              <rect
                x={layout.baffle.x - 5}
                y={layout.baffle.top - 2}
                width={layout.baffle.width + 10}
                height={6}
                rx={1.5}
                fill={PIPE_METAL.flange}
                stroke={PIPE_METAL.stroke}
                strokeWidth={1.4}
              />
              <rect
                x={layout.baffle.x}
                y={layout.baffle.top + 3}
                width={layout.baffle.width}
                height={layout.baffle.height - 3}
                rx={2.5}
                fill={PIPE_FILL}
                stroke={PIPE_METAL.stroke}
                strokeWidth={1.6}
              />
              <rect
                x={layout.baffle.x + 2}
                y={layout.baffle.top + 8}
                width={2.6}
                height={layout.baffle.height - 14}
                rx={1.3}
                fill={PIPE_METAL.core}
                opacity={0.58}
              />
            </g>
          ) : null}
        </svg>
      ) : null}

      {/* Clipped Interior: Water, UV Halo, Catalyst Slurry, Membrane Modules, Bubbles */}
      <div
        className="pmr-water-clip"
        style={{
          left: layout.inner.left,
          top: layout.inner.top,
          width: layout.inner.width,
          height: layout.inner.height,
          borderRadius: layout.inner.radius,
        }}
      >
        {fillStream ? (
          <div
            className="br-fill-stream"
            style={{
              left: layout.fillInlet.centerX - layout.inner.left - 5,
              top: fillStream.top,
              width: 10,
              height: fillStream.height,
            }}
            aria-hidden
          />
        ) : null}

        <VesselWaterBody
          fillUnits={displayFillUnits}
          fillVelocity={waveVelocity}
          showSurface={fillRatio < 0.98}
          waveDamping={props.fluidMotion?.waveDamping ?? 1}
          waveSpeed={props.fluidMotion?.waveSpeed ?? 1}
          bubbleCount={0}
        />

        {uvActive ? (
          <div
            className="pmr-uv-halo"
            style={
              props.uvPlacement === "external_array"
                ? {
                    left: -40,
                    top: layout.uvArray.top - layout.inner.top - 24,
                    width: 220,
                    height: layout.uvArray.height + 48,
                    opacity: 0.24 + uvStrength * 0.64,
                  }
                : {
                    left: layout.uvZone.cx - layout.inner.left - 115,
                    top: 16,
                    width: 230,
                    height: layout.inner.height - 32,
                    opacity: 0.24 + uvStrength * 0.68,
                  }
            }
          />
        ) : null}

        {props.catalystMode === "slurry" ? (
          <div className="pmr-slurry-dots" aria-hidden>
            {SLURRY_PARTICLES.map((p, idx) => (
              <span
                key={idx}
                className={`pmr-slurry-dot${uvActive ? " is-excited" : ""}`}
                style={{
                  left: `${p.leftPct}%`,
                  top: `${p.topPct}%`,
                  animationDelay: `-${p.delaySec}s`,
                }}
              />
            ))}
          </div>
        ) : null}

        {hasInternalMembrane ? (
          <SubmergedMembraneAssembly
            layout={layout}
            isFlatSheet={isFlatSheet}
            catalyzed={props.catalystMode === "immobilized_membrane"}
            uvActive={uvActive}
            fiberStroke={fiberStroke}
            permeateWater={permeateWater}
          />
        ) : null}

        {/* Air Scouring / Stirred Bubble Plume */}
        {props.equipment.aerator || props.equipment.stirrer ? (
          <StirredBubbleField
            aeratorVal={bubbleAeratorVal}
            rotorNorm={rotorNorm}
            fillRatio={fillRatio}
            spawnBottomPct={spargerSpawnBottomPct}
            spawnLeftRange={layout.bubbles.spawnLeftRange}
            impellerLowerFromBottom={layout.agitator.lowerFromBottom}
            impellerUpperFromBottom={layout.agitator.upperFromBottom}
            clipHeightPx={layout.inner.height}
            bubbleSpeed={props.fluidMotion?.bubbleSpeed ?? 1}
            bubbleWander={props.fluidMotion?.bubbleWander ?? 1}
            bubbleSize={props.fluidMotion?.bubbleSize ?? 1}
            bubbleFollow={props.fluidMotion?.bubbleFollow ?? 1}
          />
        ) : null}
      </div>

      {/* Permeate suction line with its flowmeter, backwash solenoid tee, and TMP TX */}
      {hasInternalMembrane && props.equipment.permeate_pump ? (
        <VesselWaterPipe
          run={layout.permeate}
          className="br-outflow"
          equipKey="permeate_pump"
          waterColor={
            backwashActive ? APPLE_DEPTH_COLORS.cyan : APPLE_DEPTH_COLORS.blue
          }
          waterWidth={waterWidthForOd(layout.permeate.pipeOd)}
          waterTail={0}
          waterHead={permeateWater ? layout.permeate.pipePathLength : 0}
        >
          {props.equipment.backwash_valve ? (
            <BackwashValveUnit
              x={layout.backwashValve.x}
              y={layout.backwashValve.y}
              pipeOd={layout.permeate.pipeOd}
              active={backwashActive}
            />
          ) : null}
          {props.equipment.sensor_tmp ? (
            <TmpTransmitter
              x={layout.tmpGauge.x}
              y={layout.tmpGauge.y}
              pipeOd={layout.permeate.pipeOd}
              alarm={tmpAlarm}
              active={permeateWater}
            />
          ) : null}
        </VesselWaterPipe>
      ) : null}

      {props.equipment.dosing ? (
        <DoseInjectionValve
          mode={props.doseMode ?? "idle"}
          fillUnits={displayFillUnits}
          layout={{ dose: layout.dose, waterClip: layout.inner }}
          awaitExternal={Boolean(props.doseAwaitExternal)}
        />
      ) : null}

      {props.equipment.aerator ? (
        <AeratorSupply
          aeratorVal={aeratorVal}
          layout={layout}
          awaitExternal={Boolean(props.airAwaitExternal)}
          onAirAtSpargerChange={setAirAtSparger}
        />
      ) : null}

      {/* Exterior UV hardware & side-wall optical sensors */}
      {(props.equipment.uv_lamp &&
        (props.uvPlacement === "immersed_quartz" ||
          props.uvPlacement === "external_array")) ||
      props.equipment.sensor_uv_irradiance ||
      props.equipment.sensor_turbidity ? (
        <svg
          className="pmr-pipes-svg"
          viewBox={`0 0 ${layout.cardWidth} ${layout.cardHeight}`}
          width={layout.cardWidth}
          height={layout.cardHeight}
          aria-hidden
        >
          {props.equipment.uv_lamp &&
          props.uvPlacement === "immersed_quartz" ? (
            <ImmersedUvHead
              cx={layout.uvZone.cx}
              lidY={layout.uvZone.lidY}
              active={uvActive}
            />
          ) : props.equipment.uv_lamp &&
            props.uvPlacement === "external_array" ? (
            <ExternalUvArray uvArray={layout.uvArray} active={uvActive} />
          ) : null}
          {props.equipment.sensor_uv_irradiance ? (
            <WallOpticalSensor
              x={layout.wallSensors.leftX}
              y={layout.wallSensors.y}
              wallThickness={layout.wallSensors.wallThickness}
              side="left"
              kind="uv"
              uvActive={uvActive}
            />
          ) : null}
          {props.equipment.sensor_turbidity ? (
            <WallOpticalSensor
              x={layout.wallSensors.rightX}
              y={layout.wallSensors.y}
              wallThickness={layout.wallSensors.wallThickness}
              side="right"
              kind="turbidity"
              uvActive={uvActive}
            />
          ) : null}
        </svg>
      ) : null}
    </div>
  );
});

export default MembraneReactorCard;
