import { memo, useMemo } from "react";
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
import { AIR_PIPE_OD, DOSE_PIPE_OD, THERMAL_PIPE_OD } from "../../lib/pipeMedia";
import { waterWidthForOd } from "../Canvas/bioreactorLayout";
import { StirredBubbleField } from "../Canvas/StirredBubbleField";
import type { DoseMode, JacketMode } from "../Canvas/BioreactorCard";
import { VESSEL_MAX_FILL_UNITS } from "../pressure-vessel/constants";
import { PIPE_METAL } from "../pressure-vessel/pipe-style";
import { useSpringFillUnits } from "../pressure-vessel/useSpringFillUnits";
import { VesselWaterBody } from "../pressure-vessel/VesselWaterBody";
import type { InletFillVisualState } from "../pressure-vessel/useInletFillAnimation";
import type { DrainVisualState } from "../pressure-vessel/useDrainAnimation";
import { layoutMembraneReactor } from "./membraneReactorLayout";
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

const SLURRY_PARTICLES = Array.from({ length: 22 }, (_, i) => ({
  leftPct: 10 + ((i * 37) % 78),
  topPct: 24 + ((i * 53) % 66),
  delaySec: ((i * 0.33) % 3.5).toFixed(2),
}));

function StainlessPipePath({
  d,
  od,
  liquidColor,
  liquidActive = false,
  flowClass,
}: {
  d: string;
  od: number;
  liquidColor?: string;
  liquidActive?: boolean;
  flowClass?: string;
}) {
  const innerW = waterWidthForOd(od);
  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} stroke={PIPE_METAL.stroke} strokeWidth={od + 4} />
      <path d={d} stroke={PIPE_METAL.base} strokeWidth={od} />
      <path
        d={d}
        stroke={PIPE_METAL.core}
        strokeWidth={Math.max(2, od * 0.34)}
        opacity={0.72}
      />
      {liquidColor && liquidActive ? (
        <path
          d={d}
          stroke={liquidColor}
          strokeWidth={innerW}
          className={flowClass}
        />
      ) : null}
    </g>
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

  const rawFillUnits =
    props.fillUnits ?? Math.round(VESSEL_MAX_FILL_UNITS * 0.88);
  const levelFollowExact = Boolean(
    props.inletFill?.isAnimating || props.drainAnim?.isAnimating
  );
  const { displayFillUnits, fillVelocity } = useSpringFillUnits(rawFillUnits, {
    stiffness: 120,
    damping: 0.68,
    followExact: levelFollowExact,
  });

  const aeratorVal = props.equipment.aerator ? props.aeratorVal ?? 0 : 0;
  const rotorVal = props.equipment.stirrer ? props.rotorVal ?? 0 : 0;
  const rotorNorm = Math.min(1, Math.max(0, rotorVal / 300));
  const waveVelocity =
    fillVelocity + (aeratorVal / 100) * 28 + rotorNorm * 18;
  const fillRatio = Math.max(
    0,
    Math.min(1, displayFillUnits / VESSEL_MAX_FILL_UNITS)
  );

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

  const doseColor =
    props.doseMode === "acid"
      ? "#e11d48"
      : props.doseMode === "base"
        ? "#2563eb"
        : undefined;
  const jacketColor =
    props.jacketMode === "warm"
      ? "#e11d48"
      : props.jacketMode === "cold"
        ? "#41E0E0"
        : undefined;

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
      {/* Brushed Pipes & Utility Stubs */}
      <svg
        className="pmr-pipes-svg"
        viewBox={`0 0 ${layout.cardWidth} ${layout.cardHeight}`}
        width={layout.cardWidth}
        height={layout.cardHeight}
        aria-hidden
      >
        <StainlessPipePath
          d={layout.inletPath}
          od={layout.ports.inlet.pipeOd}
          liquidColor="#2563eb"
          liquidActive={Boolean(props.inletFill?.isAnimating)}
          flowClass="pmr-flow-fwd"
        />

        {props.equipment.outflow ? (
          <StainlessPipePath
            d={layout.outletPath}
            od={layout.ports.outlet.pipeOd}
            liquidColor="#2563eb"
            liquidActive={Boolean(props.drainAnim?.isAnimating)}
            flowClass="pmr-flow-fwd"
          />
        ) : null}

        {hasInternalMembrane && props.equipment.permeate_pump ? (
          <StainlessPipePath
            d={layout.permeatePath}
            od={layout.ports.permeate.pipeOd}
            liquidColor={backwashActive ? "#0ea5e9" : "#38bdf8"}
            liquidActive={permeateActive || backwashActive}
            flowClass={backwashActive ? "pmr-flow-rev" : "pmr-flow-fwd"}
          />
        ) : null}

        {props.equipment.aerator ? (
          <StainlessPipePath
            d={layout.airPath}
            od={AIR_PIPE_OD}
            liquidColor="#f8fafc"
            liquidActive={aeratorVal > 0}
            flowClass="pmr-flow-rev"
          />
        ) : null}

        {props.equipment.dosing ? (
          <StainlessPipePath
            d={layout.dosePath}
            od={DOSE_PIPE_OD}
            liquidColor={doseColor}
            liquidActive={Boolean(doseColor)}
            flowClass="pmr-flow-fwd"
          />
        ) : null}

        {props.equipment.thermal_jacket ? (
          <>
            <StainlessPipePath
              d={layout.jacketLeftPath}
              od={THERMAL_PIPE_OD}
              liquidColor={jacketColor}
              liquidActive={Boolean(jacketColor)}
              flowClass="pmr-flow-fwd"
            />
            <StainlessPipePath
              d={layout.jacketRightPath}
              od={THERMAL_PIPE_OD}
              liquidColor={jacketColor}
              liquidActive={Boolean(jacketColor)}
              flowClass="pmr-flow-fwd"
            />
          </>
        ) : null}

        {/* TMP Transmitter mounted on permeate line */}
        {hasInternalMembrane && props.equipment.sensor_tmp ? (
          <g transform={`translate(${layout.ports.permeate.x - 86} ${layout.ports.permeate.y})`}>
            <line x1="0" y1="0" x2="0" y2="-28" stroke={PIPE_METAL.stroke} strokeWidth="4" />
            <circle
              cx="0"
              cy="-44"
              r="18"
              fill="#f8fafc"
              stroke={tmpAlarm ? "#ef4444" : PIPE_METAL.stroke}
              strokeWidth="2.5"
            />
            <text
              x="0"
              y="-40"
              textAnchor="middle"
              fontSize="11"
              fontWeight="800"
              fill={tmpAlarm ? "#dc2626" : "#1e293b"}
            >
              TMP
            </text>
            <circle
              cx="13"
              cy="-56"
              r="4.5"
              fill={tmpAlarm ? "#ef4444" : "#22a05b"}
            />
          </g>
        ) : null}

        {/* Top-mounted Temp / pH / UV Irradiance probes */}
        {props.equipment.sensor_temperature ? (
          <g transform={`translate(${layout.chamber.left + 44} ${layout.chamber.top - 16})`}>
            <rect x="-5" y="0" width="10" height="118" rx="3" fill={PIPE_METAL.base} stroke={PIPE_METAL.stroke} strokeWidth="1.5" />
            <circle
              cx="0"
              cy="-6"
              r="6"
              fill={props.sensorAlarms?.temperature ? "#ef4444" : "#22a05b"}
              stroke={PIPE_METAL.stroke}
              strokeWidth="1.5"
            />
          </g>
        ) : null}
        {props.equipment.sensor_ph ? (
          <g transform={`translate(${layout.chamber.left + 74} ${layout.chamber.top - 16})`}>
            <rect x="-5" y="0" width="10" height="134" rx="3" fill={PIPE_METAL.base} stroke={PIPE_METAL.stroke} strokeWidth="1.5" />
            <circle
              cx="0"
              cy="-6"
              r="6"
              fill={props.sensorAlarms?.ph ? "#ef4444" : "#22a05b"}
              stroke={PIPE_METAL.stroke}
              strokeWidth="1.5"
            />
          </g>
        ) : null}
      </svg>

      {/* Main Glass & Steel Reaction Chamber */}
      <div
        className="reaction_chamber"
        style={{
          left: layout.chamber.left,
          top: layout.chamber.top,
          width: layout.chamber.width,
          height: layout.chamber.height,
          borderRadius: layout.chamber.radius,
        }}
      />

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
            style={{
              left: layout.uvZone.cx - layout.inner.left - 130,
              top: 26,
              width: 260,
              height: layout.inner.height - 40,
              opacity: 0.25 + uvStrength * 0.72,
            }}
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

        {/* Submerged Membrane Cassettes + Header */}
        {hasInternalMembrane ? (
          <svg
            style={{
              position: "absolute",
              inset: 0,
              zIndex: 3,
              pointerEvents: "none",
            }}
            width={layout.inner.width}
            height={layout.inner.height}
            viewBox={`0 0 ${layout.inner.width} ${layout.inner.height}`}
          >
            {/* Permeate header manifold */}
            <rect
              x={layout.membraneZone.left - layout.inner.left}
              y={layout.membraneZone.headerY - layout.inner.top - 10}
              width={layout.membraneZone.right - layout.membraneZone.left}
              height={14}
              rx={4}
              fill={PIPE_METAL.base}
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.6}
            />
            {layout.membraneZone.centersX.map((cx, i) => {
              const localX = cx - layout.inner.left - layout.membraneZone.moduleWidth / 2;
              const localY = layout.membraneZone.top - layout.inner.top;
              const w = layout.membraneZone.moduleWidth;
              const h = layout.membraneZone.moduleHeight;
              return (
                <g key={i}>
                  <rect
                    x={localX}
                    y={localY}
                    width={w}
                    height={12}
                    rx={3}
                    fill={PIPE_METAL.flange}
                    stroke={PIPE_METAL.stroke}
                    strokeWidth={1.4}
                  />
                  {isFlatSheet ? (
                    <g>
                      <rect
                        x={localX + 6}
                        y={localY + 12}
                        width={w - 12}
                        height={h - 24}
                        rx={3}
                        fill={fiberStroke}
                        fillOpacity={0.85}
                        stroke={PIPE_METAL.stroke}
                        strokeWidth={1.4}
                      />
                      {props.catalystMode === "immobilized_membrane" ? (
                        <rect
                          x={localX + 6}
                          y={localY + 12}
                          width={w - 12}
                          height={h - 24}
                          rx={3}
                          fill="#a855f7"
                          fillOpacity={uvActive ? 0.36 : 0.14}
                        />
                      ) : null}
                    </g>
                  ) : (
                    <g>
                      <rect
                        x={localX + 2}
                        y={localY + 12}
                        width={w - 4}
                        height={h - 24}
                        fill="rgba(226, 232, 240, 0.22)"
                        stroke="rgba(71, 85, 105, 0.35)"
                        strokeWidth={1}
                      />
                      {[0.2, 0.35, 0.5, 0.65, 0.8].map((frac, fIdx) => (
                        <line
                          key={fIdx}
                          x1={localX + w * frac}
                          y1={localY + 12}
                          x2={localX + w * frac}
                          y2={localY + h - 12}
                          stroke={
                            props.catalystMode === "immobilized_membrane" && uvActive
                              ? "#d8b4fe"
                              : fiberStroke
                          }
                          strokeWidth={2.4}
                          strokeLinecap="round"
                        />
                      ))}
                    </g>
                  )}
                  <rect
                    x={localX}
                    y={localY + h - 12}
                    width={w}
                    height={12}
                    rx={3}
                    fill={PIPE_METAL.flange}
                    stroke={PIPE_METAL.stroke}
                    strokeWidth={1.4}
                  />
                </g>
              );
            })}
          </svg>
        ) : null}

        {/* Air Scouring Bubble Plume */}
        {props.equipment.aerator || props.equipment.stirrer ? (
          <StirredBubbleField
            aeratorVal={aeratorVal}
            rotorNorm={rotorNorm}
            fillRatio={fillRatio}
            spawnBottomPct={8}
            spawnLeftRange={
              hasInternalMembrane ? [42, 92] : [24, 76]
            }
            impellerLowerFromBottom={80}
            impellerUpperFromBottom={180}
            clipHeightPx={layout.inner.height}
            bubbleSpeed={props.fluidMotion?.bubbleSpeed ?? 1}
            bubbleWander={props.fluidMotion?.bubbleWander ?? 1}
            bubbleSize={props.fluidMotion?.bubbleSize ?? 1}
            bubbleFollow={props.fluidMotion?.bubbleFollow ?? 1}
          />
        ) : null}
      </div>

      {/* UV Immersion Quartz Lamp */}
      {props.equipment.uv_lamp && props.uvPlacement === "immersed_quartz" ? (
        <div
          className="pmr-uv-lamp"
          style={{
            left: layout.uvZone.cx - 15,
            top: layout.uvZone.top - 10,
            height: layout.uvZone.height,
          }}
        >
          <div className="pmr-uv-cap" />
          <div className="pmr-uv-sleeve">
            <div
              className="pmr-uv-core"
              style={{
                background: uvActive
                  ? "linear-gradient(to right, #7c3aed, #ede9fe, #7c3aed)"
                  : "#64748b",
                opacity: uvActive ? 0.55 + uvStrength * 0.45 : 0.45,
                boxShadow: uvActive
                  ? `0 0 ${14 + uvStrength * 18}px rgba(139, 92, 246, 0.9)`
                  : "none",
              }}
            />
          </div>
        </div>
      ) : null}

      {/* External UV LED Array Housing (Side Wall) */}
      {props.equipment.uv_lamp && props.uvPlacement === "external_array" ? (
        <div
          className="pmr-uv-external"
          style={{
            left: layout.chamber.left - 20,
            top: layout.chamber.top + 64,
            height: 190,
            boxShadow: uvActive
              ? "8px 0 24px rgba(139, 92, 246, 0.7)"
              : "none",
          }}
        />
      ) : null}

      {/* UV Shield Baffle separating Reaction Zone from Polymeric Membrane */}
      {hasInternalMembrane && props.equipment.uv_shield_baffle ? (
        <div
          className="pmr-baffle"
          style={{
            left: layout.baffle.x,
            top: layout.baffle.top,
            width: layout.baffle.width,
            height: layout.baffle.height,
          }}
        />
      ) : null}

      {/* Bottom Air-Scouring Diffuser Bar */}
      {props.equipment.aerator ? (
        <div
          className={`pmr-diffuser${aeratorVal > 0 ? " is-active" : ""}`}
          style={{
            left: layout.diffuser.left,
            bottom:
              layout.cardHeight -
              (layout.inner.top + layout.inner.height) +
              layout.diffuser.bottom,
            width: layout.diffuser.width,
            height: layout.diffuser.height,
          }}
        />
      ) : null}
    </div>
  );
});

export default MembraneReactorCard;
