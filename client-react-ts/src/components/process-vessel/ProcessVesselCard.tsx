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
  rakeRpm?: number;
  rakeOn?: boolean;
  flocRpm?: number;
  sludgeValveOpen?: boolean;
  sludgeBlanketPct?: number;
  jacketMode?: JacketMode;
  doseMode?: DoseMode;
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

const FLOC_SEEDS = Array.from({ length: 22 }, (_, i) => ({
  dx: -132 + ((i * 29) % 264),
  y0: 84 + ((i * 19) % 44),
  r: 2.1 + (i % 3) * 0.85,
  delay: `${((i * 0.37) % 4.4).toFixed(2)}s`,
}));

function ModularPortRow({
  ports,
  activePort = null,
  showNumbers = false,
  doseEquipKey,
  doseColor,
  doseActive,
  onPortClick,
}: {
  onPortClick?: (index: number) => void;
  ports: ProcessVesselPort[];
  activePort?: number | null;
  showNumbers?: boolean;
  doseEquipKey: string;
  doseColor: string;
  doseActive: boolean;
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
            style={{ cursor: onPortClick ? "pointer" : undefined, pointerEvents: onPortClick ? "auto" : undefined }}
            onClick={onPortClick ? () => onPortClick(p.index) : undefined}
          >
            {/* Click hit target */}
            <rect
              x={p.x - 18}
              y={flangeTopY - 28}
              width={36}
              height={46}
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
                  x={p.x - 2.4}
                  y={p.lidY + 2}
                  width={4.8}
                  height={
                    meta.mount === "ultrasonic"
                      ? 22
                      : meta.mount === "hydrostatic"
                        ? Math.round(p.stemLen * 1.18)
                        : p.stemLen
                  }
                  rx={2}
                  fill="#cbd5e1"
                  stroke="#475569"
                  strokeWidth={1.1}
                />
                <rect
                  x={p.x - 4.2}
                  y={
                    p.lidY +
                    (meta.mount === "ultrasonic"
                      ? 16
                      : meta.mount === "hydrostatic"
                        ? Math.round(p.stemLen * 1.18) - 10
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

            {/* Coagulant / chemical dose valve + animated drip stream */}
            {item === "dose" ? (
              <g pointerEvents="none">
                {/* Side dosing ferrule inlet on right of valve (the plant dose pipe joins its end) */}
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
                  x={p.x - 8}
                  y={flangeTopY - 18}
                  width={16}
                  height={18}
                  rx={3}
                  fill="#cbd5e1"
                  stroke={PIPE_METAL.stroke}
                  strokeWidth={1.5}
                />
                <rect
                  x={p.x - 7}
                  y={flangeTopY - 25}
                  width={14}
                  height={5}
                  rx={2}
                  fill={doseColor}
                  stroke="#1e293b"
                  strokeWidth={1.2}
                />
                {doseActive ? (
                  <line
                    className="pv-cip-jet"
                    x1={p.x}
                    y1={p.lidY + 4}
                    x2={p.x}
                    y2={p.lidY + 95}
                    stroke={doseColor}
                    strokeWidth={3}
                    strokeLinecap="round"
                  />
                ) : null}
              </g>
            ) : null}

            {/* Sanitary weld-neck sleeve & port flange */}
            <rect
              x={p.x - sleeveHalf}
              y={p.flangeBottomY - 0.5}
              width={LID_PORT_SLEEVE_W}
              height={Math.max(2, p.sleeveMaxOuterY - p.flangeBottomY + 3.5)}
              fill="#cbd5e1"
              stroke="#475569"
              strokeWidth={1.2}
            />
            <rect
              x={p.x - flangeHalf}
              y={flangeTopY}
              width={LID_PORT_FLANGE_W}
              height={LID_PORT_FLANGE_H}
              rx={1.4}
              fill={PIPE_METAL.flange}
              stroke="#475569"
              strokeWidth={1.2}
            />

            {/* Gold industrial transmitter housing or blind sanitary cap */}
            {meta && item !== "dose" ? (
              <g transform={`translate(${p.x} ${flangeTopY})`}>
                <rect
                  x={-13}
                  y={-21}
                  width={26}
                  height={20}
                  rx={4}
                  fill="#eab308"
                  stroke="#a16207"
                  strokeWidth={1.4}
                />
                <rect x={-9.5} y={-17.5} width={19} height={10.5} rx={2} fill="#1e293b" />
                <text
                  x={0}
                  y={-10}
                  textAnchor="middle"
                  fontSize={meta.short.length > 2 ? 6.2 : 7.4}
                  fontWeight={800}
                  fill="#f8fafc"
                  fontFamily="system-ui, sans-serif"
                >
                  {meta.short}
                </text>
                <circle cx={8.2} cy={-3.5} r={2.1} fill="#22c55e" />
              </g>
            ) : !meta ? (
              <rect
                x={p.x - flangeHalf + 1}
                y={flangeTopY - 3.5}
                width={LID_PORT_FLANGE_W - 2}
                height={3.5}
                rx={1.2}
                fill="#94a3b8"
                stroke="#475569"
                strokeWidth={1.1}
              />
            ) : null}

            {/* Setup preview nozzle badge N1..N8 */}
            {showNumbers ? (
              <g transform={`translate(${p.x} ${p.lidY + 15})`} pointerEvents="none">
                <rect
                  x={-10}
                  y={-7}
                  width={20}
                  height={14}
                  rx={4}
                  fill={isActive ? "#0ea5e9" : "rgba(15, 23, 42, 0.78)"}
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
  const fill =
    mode === "warm"
      ? "rgba(225, 29, 72, 0.34)"
      : mode === "cold"
        ? "rgba(56, 189, 248, 0.38)"
        : "rgba(148, 163, 184, 0.25)";
  const jTop = vessel.top + 38;
  const jH = Math.max(80, vessel.bottom - vessel.top - 76);
  return (
    <g data-equip-key="thermal_jacket">
      {/* Left & right jacket annular chambers */}
      <rect
        x={vessel.left - 18}
        y={jTop}
        width={18}
        height={jH}
        rx={6}
        fill={fill}
        stroke={PIPE_METAL.stroke}
        strokeWidth={2}
      />
      <rect
        x={vessel.right}
        y={jTop}
        width={18}
        height={jH}
        rx={6}
        fill={fill}
        stroke={PIPE_METAL.stroke}
        strokeWidth={2}
      />
      {/* Supply & return side nozzles */}
      {nozzles.map((port) => {
        const left = port.side === "left";
        const wallX = left ? vessel.left - 18 : vessel.right + 18;
        const x0 = Math.min(wallX, port.x);
        const x1 = Math.max(wallX, port.x);
        return (
          <g key={`${port.side}-${port.y}`}>
            <rect
              x={x0}
              y={port.y - 8}
              width={x1 - x0}
              height={16}
              fill={PIPE_METAL.base}
              stroke={PIPE_METAL.stroke}
              strokeWidth={1.8}
            />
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
const RAKE_BLADE_FRACS = [-0.82, -0.52, -0.24, 0.24, 0.52, 0.82];

/** Seen side-on, an arm turning about the shaft reaches its length times |cos| of its angle. */
function rakeSpanAt(angle: number, reach: number) {
  return reach * Math.max(0.28, Math.abs(Math.cos(angle)));
}

function flocSpanAt(angle: number, reach: number) {
  return reach * Math.max(0.35, Math.abs(Math.sin(angle)));
}

function rakeTrussPath(cx: number, span: number, splitY: number, inBotY: number) {
  return `M ${(cx - span).toFixed(1)} ${splitY + 10} L ${cx} ${inBotY - 14} L ${(
    cx + span
  ).toFixed(1)} ${splitY + 10}`;
}

/**
 * Surface skimmer, centre shaft with the scraper rake, and the feedwell with its
 * floc paddles. Their angles live in refs and a frame loop moves the parts
 * directly, so the card does not re-render every frame while they turn.
 */
function ClarifierMechanism({
  cx,
  innerTop,
  innerTotalH,
  splitY,
  inBotY,
  weirY,
  rakeReach,
  feedwellWidth,
  skimmer,
  scraper,
  flocMixer,
  rakeSpeed,
  flocSpeed,
}: {
  cx: number;
  innerTop: number;
  innerTotalH: number;
  splitY: number;
  inBotY: number;
  weirY: number;
  /** Half length of the rake and skimmer arms. */
  rakeReach: number;
  feedwellWidth: number;
  skimmer: boolean;
  scraper: boolean;
  flocMixer: boolean;
  /** Turning speeds in rad/s; 0 holds the part still. */
  rakeSpeed: number;
  flocSpeed: number;
}) {
  const rakeAngleRef = useRef(0.35);
  const flocAngleRef = useRef(0.77);
  const skimLineRef = useRef<SVGLineElement>(null);
  const skimBoxRef = useRef<SVGRectElement>(null);
  const trussRef = useRef<SVGPathElement>(null);
  const tieRef = useRef<SVGLineElement>(null);
  const bladeRefs = useRef<(SVGRectElement | null)[]>([]);
  const flocBarRefs = useRef<(SVGLineElement | null)[]>([]);
  const flocBladeRefs = useRef<(SVGRectElement | null)[]>([]);
  const flocReach = feedwellWidth / 2 - 14;
  const geomRef = useRef({ cx, splitY, inBotY, rakeReach, flocReach });
  geomRef.current = { cx, splitY, inBotY, rakeReach, flocReach };

  useEffect(() => {
    if (rakeSpeed <= 0 && flocSpeed <= 0) return;
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const g = geomRef.current;
      if (rakeSpeed > 0) {
        rakeAngleRef.current = (rakeAngleRef.current + dt * rakeSpeed) % TAU;
        const span = rakeSpanAt(rakeAngleRef.current, g.rakeReach);
        const skim = skimLineRef.current;
        if (skim) {
          skim.setAttribute("x1", (g.cx - span).toFixed(1));
          skim.setAttribute("x2", (g.cx + span).toFixed(1));
        }
        skimBoxRef.current?.setAttribute("x", (g.cx + span - 12).toFixed(1));
        trussRef.current?.setAttribute("d", rakeTrussPath(g.cx, span, g.splitY, g.inBotY));
        const tie = tieRef.current;
        if (tie) {
          tie.setAttribute("x1", (g.cx - span * 0.62).toFixed(1));
          tie.setAttribute("x2", (g.cx + span * 0.62).toFixed(1));
        }
        RAKE_BLADE_FRACS.forEach((frac, i) => {
          bladeRefs.current[i]?.setAttribute("x", (g.cx + span * frac - 5).toFixed(1));
        });
      }
      if (flocSpeed > 0) {
        flocAngleRef.current = (flocAngleRef.current + dt * flocSpeed) % TAU;
        const span = flocSpanAt(flocAngleRef.current, g.flocReach);
        flocBarRefs.current.forEach((bar) => {
          bar?.setAttribute("x1", (g.cx - span).toFixed(1));
          bar?.setAttribute("x2", (g.cx + span).toFixed(1));
        });
        flocBladeRefs.current[0]?.setAttribute("x", (g.cx - span - 4).toFixed(1));
        flocBladeRefs.current[1]?.setAttribute("x", (g.cx + span - 4).toFixed(1));
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [rakeSpeed, flocSpeed]);

  // A re-render draws the parts where the loop has them now, so nothing jumps.
  const rakeSpan = rakeSpanAt(rakeAngleRef.current, rakeReach);
  const flocSpan = flocSpanAt(flocAngleRef.current, flocReach);

  return (
    <>
      {/* Rotating Surface Scum Skimmer Arm */}
      {skimmer ? (
        <g data-equip-key="surface_skimmer">
          <line
            ref={skimLineRef}
            x1={(cx - rakeSpan).toFixed(1)}
            y1={weirY + 13}
            x2={(cx + rakeSpan).toFixed(1)}
            y2={weirY + 13}
            stroke="#f8fafc"
            strokeWidth={3.2}
          />
          <rect
            ref={skimBoxRef}
            x={(cx + rakeSpan - 12).toFixed(1)}
            y={weirY + 6}
            width={15}
            height={11}
            rx={2}
            fill="#f59e0b"
            stroke="#78350f"
            strokeWidth={1.3}
          />
        </g>
      ) : null}

      {/* Central Torque Shaft & Conical Truss Scraper Rake */}
      {scraper ? (
        <g data-equip-key="scraper_drive">
          <rect
            x={cx - 5}
            y={innerTop}
            width={10}
            height={innerTotalH - 14}
            fill="#cbd5e1"
            stroke="#334155"
            strokeWidth={1.6}
          />
          <path
            ref={trussRef}
            d={rakeTrussPath(cx, rakeSpan, splitY, inBotY)}
            fill="none"
            stroke="#94a3b8"
            strokeWidth={3.8}
          />
          <line
            ref={tieRef}
            x1={(cx - rakeSpan * 0.62).toFixed(1)}
            y1={splitY + 68}
            x2={(cx + rakeSpan * 0.62).toFixed(1)}
            y2={splitY + 68}
            stroke="#cbd5e1"
            strokeWidth={2.4}
          />
          {RAKE_BLADE_FRACS.map((frac, i) => {
            const by =
              splitY + 10 + Math.round((1 - Math.abs(frac)) * (inBotY - splitY - 24));
            return (
              <rect
                key={frac}
                ref={(el) => {
                  bladeRefs.current[i] = el;
                }}
                x={(cx + rakeSpan * frac - 5).toFixed(1)}
                y={by - 2}
                width={10}
                height={9}
                rx={1.5}
                fill="#475569"
                stroke="#1e293b"
                strokeWidth={1.1}
              />
            );
          })}
        </g>
      ) : null}

      {/* Central Stilling Feedwell & Optional Slow-Paddle Flocculation Impeller */}
      <g>
        <rect
          x={cx - Math.round(feedwellWidth / 2)}
          y={innerTop}
          width={feedwellWidth}
          height={flocMixer ? 138 : 114}
          rx={5}
          fill="rgba(148, 163, 184, 0.82)"
          stroke="#475569"
          strokeWidth={2}
        />
        {flocMixer ? (
          <g data-equip-key="floc_mixer">
            {[56, 96].map((dy, i) => (
              <line
                key={dy}
                ref={(el) => {
                  flocBarRefs.current[i] = el;
                }}
                x1={(cx - flocSpan).toFixed(1)}
                y1={innerTop + dy}
                x2={(cx + flocSpan).toFixed(1)}
                y2={innerTop + dy}
                stroke="#1e293b"
                strokeWidth={3}
              />
            ))}
            {[-1, 1].map((side, i) => (
              <rect
                key={side}
                ref={(el) => {
                  flocBladeRefs.current[i] = el;
                }}
                x={(cx + side * flocSpan - 4).toFixed(1)}
                y={innerTop + 42}
                width={8}
                height={66}
                rx={2}
                fill="#0ea5e9"
                stroke="#0f172a"
                strokeWidth={1.3}
              />
            ))}
          </g>
        ) : null}
      </g>
    </>
  );
}

function ProcessVesselCardInner({
  config,
  fillUnits = Math.round(VESSEL_MAX_FILL_UNITS * 0.72),
  inletFill,
  drainAnim,
  rotorVal = 0,
  cipOn = false,
  rakeRpm = 4,
  rakeOn = true,
  flocRpm = 28,
  sludgeValveOpen = false,
  sludgeBlanketPct = 24,
  jacketMode = "idle",
  doseMode = "idle",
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
  // Level rules of a reactor: it holds while Drain's valve closes, and the drawing
  // follows a running fill / drain exactly instead of springing after it.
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

  // Water in the inlet pipe and the bottom pipe, as a reactor's FillInletPipe / BottomOutflow.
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

  if (config.kind === "storage_tank") {
    const eq = config.storage_equipment;
    const rotorNorm = eq.agitator
      ? Math.min(1, Math.max(0, rotorVal / ROTOR_MAX_RPM))
      : 0;
    const cavitation = fill01 >= 0.35 ? rotorNorm * 0.65 : 0;

    const agitatorStyle: CSSProperties = {
      left: layout.agitator.left,
      top: layout.agitator.top,
      width: layout.agitator.width,
      height: layout.agitator.height,
      "--agitator-shaft-h": `${layout.agitator.shaftHeight}px`,
      "--agitator-lid-offset": `${layout.agitator.lidOffsetPx}px`,
      "--agitator-stage-w": `${layout.agitator.stageWidth}px`,
      "--agitator-stage-h": `${layout.agitator.stageHeight}px`,
      "--agitator-lower-top": `${layout.agitator.lowerTop}px`,
      "--agitator-upper-top": `${layout.agitator.upperTop}px`,
      "--agitator-cav-w": `${layout.agitator.cavitationWidth}px`,
    } as CSSProperties;

    const sightTop = inner.top + 38;
    const sightBottom = inner.top + inner.height - 38;
    const sightH = sightBottom - sightTop;
    const sightFillH = Math.round(sightH * fill01);
    const sightX = chamber.left + chamber.width + (eq.thermal_jacket ? 36 : 18);
    const tankStream = fillStreamBox(
      inletFill,
      inletPipeLen,
      layout.fillInlet.tipY,
      inner.top + inner.height * (1 - fill01)
    );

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
          className="pv-shell"
          style={{
            left: chamber.left,
            top: chamber.top,
            width: chamber.width,
            height: chamber.height,
            borderWidth: chamber.border,
            borderRadius: chamber.radius,
            zIndex: 2,
          }}
        />

        <div
          className="pv-inner"
          style={{
            left: inner.left,
            top: inner.top,
            width: inner.width,
            height: inner.height,
            borderRadius: inner.radius,
            zIndex: 3,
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
                <rect x={-4} y={0} width={8} height={24} fill="#cbd5e1" stroke="#475569" strokeWidth={1.4} />
                <circle cx={0} cy={30} r={11} fill="#e2e8f0" stroke="#475569" strokeWidth={1.6} />
                {[-5, 0, 5].map((dx) => (
                  <circle key={dx} cx={dx} cy={31} r={1.4} fill="#334155" />
                ))}
                {cipOn
                  ? [-62, -42, -22, 0, 22, 42, 62].map((deg) => {
                      const rad = (deg * Math.PI) / 180;
                      const len = 135;
                      return (
                        <line
                          key={deg}
                          className="pv-cip-jet"
                          x1={Math.sin(rad) * 12}
                          y1={30 + Math.cos(rad) * 12}
                          x2={Math.sin(rad) * len}
                          y2={30 + Math.cos(rad) * len}
                          stroke="#38bdf8"
                          strokeWidth={2.4}
                          strokeLinecap="round"
                        />
                      );
                    })
                  : null}
              </g>
            ) : null}

            <g
              transform={`translate(${Math.round(inner.width * 0.34)} ${Math.round(
                inner.height * 0.76
              )})`}
              opacity={0.78}
              pointerEvents="none"
            >
              <ellipse cx={0} cy={0} rx={44} ry={30} fill="rgba(226, 232, 240, 0.42)" stroke="#64748b" strokeWidth={2.4} />
              <ellipse cx={0} cy={0} rx={35} ry={22} fill="none" stroke="#475569" strokeWidth={1.4} />
              <rect x={-26} y={-4} width={52} height={8} rx={3} fill="#94a3b8" stroke="#475569" strokeWidth={1.3} />
              <circle cx={0} cy={0} r={6} fill="#64748b" stroke="#334155" strokeWidth={1.3} />
            </g>
          </svg>
        </div>

        {eq.agitator ? (
          <div
            data-equip-key="agitator"
            style={{ position: "absolute", inset: 0, zIndex: 5 }}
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
          style={{ position: "absolute", inset: 0, zIndex: 7 }}
        >
          {/* Configurable N1..N8 modular lid instrument & dosing ports */}
          <ModularPortRow
            ports={layout.lidPorts}
            activePort={activePort}
            showNumbers={portNumbers}
            onPortClick={onPortClick}
            doseEquipKey="dosing"
            doseColor={doseMode === "base" ? "#2563eb" : "#e11d48"}
            doseActive={doseMode !== "idle"}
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
                fill="rgba(15, 23, 42, 0.72)"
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
  // MODULAR SEDIMENTATION CLARIFIER (3 architectures, 8 equipment modules, N1..N8 bridge nozzles)
  // ---------------------------------------------------------------------------
  const ceq = config.clarifier_equipment;
  const splitY = chamber.top + (chamber.coneSplitY ?? 238);
  const botY = chamber.top + chamber.height;
  const apexHalf = chamber.coneApexHalfW ?? 44;
  const leftX = chamber.left;
  const rightX = chamber.left + chamber.width;

  const outerPoly = `M ${leftX} ${chamber.top} H ${rightX} V ${splitY} L ${cx + apexHalf} ${botY} H ${cx - apexHalf} L ${leftX} ${splitY} Z`;
  const inPad = chamber.border;
  const inSplitY = splitY - 6;
  const inBotY = botY - inPad;
  const inApexHalf = Math.max(18, apexHalf - 14);
  const innerPoly = `M ${leftX + inPad} ${chamber.top + inPad} H ${rightX - inPad} V ${inSplitY} L ${cx + inApexHalf} ${inBotY} H ${cx - inApexHalf} L ${leftX + inPad} ${inSplitY} Z`;

  const innerTotalH = inBotY - (chamber.top + inPad);
  const hasWater = displayFillUnits > 0.5;
  const waterSurfaceY = inBotY - innerTotalH * fill01;
  const weirY = chamber.top + 56;
  const isOverflowing =
    hasWater && waterSurfaceY <= weirY + 12 && config.open !== false && ceq.effluent_launder;
  const clarifierStream = fillStreamBox(
    inletFill,
    inletPipeLen,
    layout.fillInlet.tipY,
    waterSurfaceY
  );
  const blanketFrac = Math.min(0.68, Math.max(0.05, sludgeBlanketPct / 100));
  const blanketTopY = inBotY - Math.round(innerTotalH * blanketFrac);

  const coagColor =
    CLARIFIER_COAGULANT_OPTIONS.find((c) => c.id === config.coagulant_mode)?.color ??
    "#d97706";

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
        />
      ) : null}
      {ceq.sludge_blowdown ? (
        <VesselWaterPipe
          run={layout.outflow}
          className="br-outflow"
          equipKey="sludge_blowdown"
          waterColor="#78716c"
          waterWidth={waterWidthForOd(layout.outflow.pipeOd)}
          waterTail={drainWater.tail}
          waterHead={drainWater.head}
        />
      ) : null}

      <svg
        width={layout.cardWidth}
        height={layout.cardHeight}
        style={{ position: "absolute", inset: 0, zIndex: 4 }}
      >
        <defs>
          <linearGradient id={`cl-shell-${uid}`} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="#9aa2af" />
            <stop offset="0.3" stopColor="#eef2f7" />
            <stop offset="0.68" stopColor="#d7dee9" />
            <stop offset="1" stopColor="#8d96a5" />
          </linearGradient>
          <linearGradient id={`cl-water-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#41E0E0" />
            <stop offset="0.45" stopColor="#279ED5" />
            <stop offset="0.82" stopColor="#1e6f9f" />
            <stop offset="1" stopColor="#334155" />
          </linearGradient>
          <linearGradient id={`cl-sludge-${uid}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="rgba(120, 113, 108, 0.72)" />
            <stop offset="0.45" stopColor="rgba(87, 83, 78, 0.9)" />
            <stop offset="1" stopColor="#44403c" />
          </linearGradient>
          <clipPath id={`cl-clip-${uid}`}>
            <path d={innerPoly} />
          </clipPath>
          {/* Below the water surface: floc only settles in water. */}
          <clipPath id={`cl-wet-${uid}`}>
            <rect
              x={leftX}
              y={waterSurfaceY}
              width={chamber.width}
              height={Math.max(0, inBotY - waterSurfaceY)}
            />
          </clipPath>
        </defs>

        {ceq.thermal_jacket ? (
          <VesselJacketOverlay
            vessel={layout.vessel}
            nozzles={[layout.ports.jacket_in, layout.ports.jacket_out]}
            mode={jacketMode}
          />
        ) : null}

        {/* Outer shell & cutaway cavity */}
        <path d={outerPoly} fill={`url(#cl-shell-${uid})`} stroke="#7b8391" strokeWidth={2.4} pointerEvents="none" />
        <path d={innerPoly} fill="#dfe6f0" stroke="#8a93a2" strokeWidth={1.6} pointerEvents="none" />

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
              {fill01 < 0.98 ? (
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
              {blanketTopY < inBotY ? (
                <g>
                  <rect
                    x={leftX}
                    y={Math.max(waterSurfaceY + 18, blanketTopY)}
                    width={chamber.width}
                    height={Math.max(0, inBotY - Math.max(waterSurfaceY + 18, blanketTopY))}
                    fill={`url(#cl-sludge-${uid})`}
                  />
                  <path
                    d={`M ${leftX} ${Math.max(waterSurfaceY + 18, blanketTopY)} Q ${cx} ${
                      Math.max(waterSurfaceY + 18, blanketTopY) - 8
                    } ${rightX} ${Math.max(waterSurfaceY + 18, blanketTopY)}`}
                    fill="none"
                    stroke="rgba(214, 211, 209, 0.55)"
                    strokeWidth={2}
                  />
                </g>
              ) : null}
            </>
          ) : null}

          {/* Modular 60° Inclined Lamella Chevron Settling Plate Packs */}
          {ceq.lamella_pack ? (
            <g data-equip-key="lamella_pack" stroke="#64748b" strokeWidth={3}>
              {[-5, -4, -3, -2, -1].map((idx) => {
                const x0 = cx - Math.round(layout.feedwellWidth / 2) - 10 + idx * 23;
                return (
                  <line
                    key={`lam-l-${idx}`}
                    x1={x0}
                    y1={chamber.top + 86}
                    x2={x0 - 32}
                    y2={splitY - 12}
                  />
                );
              })}
              {[1, 2, 3, 4, 5].map((idx) => {
                const x0 = cx + Math.round(layout.feedwellWidth / 2) + 10 + (idx - 1) * 23;
                return (
                  <line
                    key={`lam-r-${idx}`}
                    x1={x0 - 32}
                    y1={chamber.top + 86}
                    x2={x0}
                    y2={splitY - 12}
                  />
                );
              })}
            </g>
          ) : null}

          {/* Settling floc particles (tinted by selected coagulant chemistry) */}
          {fill01 > 0.35 ? (
            <g clipPath={`url(#cl-wet-${uid})`}>
              {FLOC_SEEDS.map((f, idx) => (
                <circle
                  key={idx}
                  className="pv-floc"
                  cx={cx + f.dx}
                  cy={chamber.top + inPad + f.y0}
                  r={config.coagulant_mode === "none" ? f.r : f.r * 1.25}
                  fill={config.coagulant_mode === "none" ? "#d6d3d1" : coagColor}
                  opacity={0.78}
                  style={{ animationDelay: f.delay }}
                />
              ))}
            </g>
          ) : null}

          {/* Modular Overflow Weir & Launder Styles */}
          {ceq.effluent_launder ? (
            <g data-equip-key="effluent_launder">
              <rect
                x={leftX + inPad}
                y={weirY - 8}
                width={chamber.width - inPad * 2}
                height={26}
                fill="rgba(15, 23, 42, 0.18)"
              />
              {config.weir_style === "peripheral_v_notch" ? (
                <path
                  d={Array.from({ length: 24 }, (_, i) => {
                    const stepW = (chamber.width - inPad * 2) / 24;
                    const x0 = leftX + inPad + i * stepW;
                    return `${i === 0 ? `M ${x0} ${weirY - 8}` : ""} L ${x0 + stepW / 2} ${
                      weirY + 5
                    } L ${x0 + stepW} ${weirY - 8}`;
                  }).join(" ")}
                  fill="#cbd5e1"
                  stroke="#475569"
                  strokeWidth={1.4}
                />
              ) : config.weir_style === "dual_radial_launder" ? (
                <g fill="#cbd5e1" stroke="#475569" strokeWidth={1.6}>
                  <rect x={leftX + inPad + 14} y={weirY - 6} width={118} height={18} rx={3} />
                  <rect x={rightX - inPad - 132} y={weirY - 6} width={118} height={18} rx={3} />
                </g>
              ) : (
                <g stroke="#475569" strokeWidth={1.8} fill="#94a3b8">
                  <rect x={leftX + inPad} y={weirY + 6} width={chamber.width - inPad * 2} height={9} />
                  {Array.from({ length: 10 }, (_, i) => (
                    <circle
                      key={i}
                      cx={leftX + inPad + 24 + i * 39}
                      cy={weirY + 10.5}
                      r={3}
                      fill="#0ea5e9"
                      stroke="none"
                    />
                  ))}
                </g>
              )}
              {isOverflowing
                ? Array.from({ length: 12 }, (_, i) => {
                    const x = leftX + inPad + 18 + i * 33;
                    return (
                      <line
                        key={i}
                        className="pv-weir-drop"
                        x1={x}
                        y1={weirY + 4}
                        x2={x}
                        y2={weirY + 17}
                        stroke="#67e8f9"
                        strokeWidth={2}
                        style={{ animationDelay: `${(i * 0.13).toFixed(2)}s` }}
                      />
                    );
                  })
                : null}
            </g>
          ) : null}

          <ClarifierMechanism
            cx={cx}
            innerTop={chamber.top + inPad}
            innerTotalH={innerTotalH}
            splitY={splitY}
            inBotY={inBotY}
            weirY={weirY}
            rakeReach={chamber.width / 2 - 42}
            feedwellWidth={layout.feedwellWidth}
            skimmer={ceq.surface_skimmer}
            scraper={ceq.scraper_drive}
            flocMixer={ceq.floc_mixer}
            rakeSpeed={rakeOn && rakeRpm > 0 ? (Math.max(1, rakeRpm) / 5) * 1.35 : 0}
            flocSpeed={ceq.floc_mixer && flocRpm > 0 ? (flocRpm * TAU) / 60 : 0}
          />
        </g>

        {/* Top Structural Steel Walkway Bridge, Gearmotor & Configurable N1..N8 Bridge Nozzles */}
        <g>
          <line x1={leftX - 8} y1={chamber.top - 32} x2={rightX + 8} y2={chamber.top - 32} stroke="#64748b" strokeWidth={2.2} pointerEvents="none" />
          <line x1={leftX - 8} y1={chamber.top - 18} x2={rightX + 8} y2={chamber.top - 18} stroke="#94a3b8" strokeWidth={1.6} pointerEvents="none" />
          {Array.from({ length: 9 }, (_, i) => {
            const sx = leftX - 6 + i * ((chamber.width + 12) / 8);
            return (
              <line
                key={i}
                x1={sx}
                y1={chamber.top - 33}
                x2={sx}
                y2={chamber.top - 4}
                stroke="#64748b"
                strokeWidth={2}
                pointerEvents="none"
              />
            );
          })}
          <rect
            x={leftX - 14}
            y={chamber.top - 10}
            width={chamber.width + 28}
            height={14}
            rx={3}
            fill={PIPE_METAL.flange}
            stroke={PIPE_METAL.stroke}
            strokeWidth={2}
            pointerEvents="none"
          />

          {ceq.scraper_drive ? (
            <g data-equip-key="scraper_drive" transform={`translate(${cx} ${chamber.top - 10})`}>
              <rect x={-26} y={-22} width={52} height={22} rx={4} fill="#94a3b8" stroke={PIPE_METAL.stroke} strokeWidth={1.8} />
              <rect x={-16} y={-48} width={32} height={26} rx={5} fill="#475569" stroke={PIPE_METAL.stroke} strokeWidth={1.8} />
              {[-10, -4, 2, 8].map((fx) => (
                <line key={fx} x1={fx} y1={-44} x2={fx} y2={-26} stroke="#94a3b8" strokeWidth={1.4} />
              ))}
              <circle cx={0} cy={-11} r={4} fill={rakeOn && rakeRpm > 0 ? "#22c55e" : "#64748b"} />
            </g>
          ) : null}

          <ModularPortRow
            ports={layout.lidPorts}
            activePort={activePort}
            showNumbers={portNumbers}
            onPortClick={onPortClick}
            doseEquipKey="coagulant_dosing"
            doseColor={coagColor}
            doseActive={doseMode !== "idle" || config.coagulant_mode !== "none"}
          />

          {ceq.sludge_blowdown ? (
            <g data-equip-key="sludge_blowdown" transform={`translate(${cx} ${botY + 14})`}>
              <rect x={-15} y={-8} width={30} height={16} rx={3} fill={PIPE_METAL.flange} stroke={PIPE_METAL.stroke} strokeWidth={1.6} />
              <circle cx={0} cy={0} r={4} fill={sludgeValveOpen ? "#22c55e" : "#ef4444"} />
            </g>
          ) : null}
        </g>
      </svg>
    </div>
  );
}

const ProcessVesselCard = memo(ProcessVesselCardInner);
export default ProcessVesselCard;
