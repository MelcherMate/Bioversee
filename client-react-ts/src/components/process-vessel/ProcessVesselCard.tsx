import {
  memo,
  useEffect,
  useId,
  useMemo,
  useState,
  type CSSProperties,
} from "react";
import type { FluidMotionFactors } from "../../lib/bioreactorGeometry";
import type { ProcessVesselConfig } from "../../lib/processVesselConfig";
import {
  ROTOR_MAX_RPM,
  SpinningAgitator,
  VesselWaterPipe,
} from "../Canvas/BioreactorCard";
import "../Canvas/Bioreactor.css";
import { waterWidthForOd } from "../Canvas/bioreactorLayout";
import { APPLE_DEPTH_COLORS } from "../pressure-vessel/apple-depth-style";
import { VESSEL_MAX_FILL_UNITS } from "../pressure-vessel/constants";
import { PIPE_METAL } from "../pressure-vessel/pipe-style";
import { useSpringFillUnits } from "../pressure-vessel/useSpringFillUnits";
import { VesselWaterBody } from "../pressure-vessel/VesselWaterBody";
import { layoutProcessVessel } from "./processVesselLayout";
import "./ProcessVessel.css";

export type ProcessVesselCardProps = {
  config: ProcessVesselConfig;
  fillUnits?: number;
  rotorVal?: number; // 0..250 rpm (storage agitator)
  cipOn?: boolean;
  rakeRpm?: number; // 0..12 rpm (clarifier scraper)
  rakeOn?: boolean;
  sludgeValveOpen?: boolean;
  sludgeBlanketPct?: number; // 5..75 %
  turbidityNtu?: number;
  fluidMotion?: FluidMotionFactors;
  translateX: number;
  translateY: number;
  scale: number;
  onMouseDown?: (event: React.MouseEvent) => void;
};

const FLOC_SEEDS = Array.from({ length: 20 }, (_, i) => ({
  dx: -124 + ((i * 29) % 248),
  y0: 84 + ((i * 19) % 44),
  r: 2.1 + (i % 3) * 0.85,
  delay: `${((i * 0.37) % 4.4).toFixed(2)}s`,
}));

function GoldTransmitterBadge({
  x,
  y,
  code,
  active = true,
  alarm = false,
}: {
  x: number;
  y: number;
  code: string;
  active?: boolean;
  alarm?: boolean;
}) {
  const lamp = alarm ? "#ef4444" : active ? "#22c55e" : "#64748b";
  return (
    <g transform={`translate(${x} ${y})`}>
      {/* Stem & flange */}
      <rect
        x={-4}
        y={0}
        width={8}
        height={18}
        fill="#d4dae3"
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.3}
      />
      <rect
        x={-9}
        y={14}
        width={18}
        height={5}
        rx={1.5}
        fill={PIPE_METAL.flange}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.2}
      />
      {/* Gold housing */}
      <rect
        x={-14}
        y={-22}
        width={28}
        height={22}
        rx={4.5}
        fill="#eab308"
        stroke="#a16207"
        strokeWidth={1.5}
      />
      <rect x={-10} y={-18} width={20} height={11} rx={2} fill="#1e293b" />
      <text
        x={0}
        y={-10}
        textAnchor="middle"
        fontSize={7.8}
        fontWeight={800}
        fill="#f8fafc"
        fontFamily="system-ui, sans-serif"
      >
        {code}
      </text>
      <circle cx={9} cy={-3.5} r={2.3} fill={lamp} />
    </g>
  );
}

function ProcessVesselCardInner({
  config,
  fillUnits = Math.round(VESSEL_MAX_FILL_UNITS * 0.72),
  rotorVal = 0,
  cipOn = false,
  rakeRpm = 4,
  rakeOn = true,
  sludgeValveOpen = false,
  sludgeBlanketPct = 24,
  fluidMotion,
  translateX,
  translateY,
  scale,
  onMouseDown,
}: ProcessVesselCardProps) {
  const uid = useId().replace(/:/g, "");
  const layout = useMemo(() => layoutProcessVessel(config), [config]);
  const { displayFillUnits, fillVelocity } = useSpringFillUnits(fillUnits, {
    stiffness: 118,
    damping: 0.7,
  });
  const fill01 = Math.min(1, Math.max(0, displayFillUnits / VESSEL_MAX_FILL_UNITS));

  // Smooth rotating phase for clarifier rake truss & surface skimmer.
  const [rakePhase, setRakePhase] = useState(0.35);
  useEffect(() => {
    if (config.kind !== "clarifier" || !rakeOn || rakeRpm <= 0) return;
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      setRakePhase((p) => (p + dt * (rakeRpm / 6) * 1.35) % (Math.PI * 2));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [config.kind, rakeOn, rakeRpm]);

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
    const sightX = chamber.left + chamber.width + 18;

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
        {/* Structural support legs & base pads */}
        <svg
          width={layout.cardWidth}
          height={layout.cardHeight}
          style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 1 }}
        >
          <defs>
            <linearGradient id={`st-leg-${uid}`} x1="0" y1="0" x2="1" y2="0">
              <stop offset="0" stopColor="#64748b" />
              <stop offset="0.45" stopColor="#cbd5e1" />
              <stop offset="1" stopColor="#475569" />
            </linearGradient>
          </defs>
          {/* Left & right heavy tubular legs */}
          <rect
            x={chamber.left + 34}
            y={chamber.top + chamber.height - 28}
            width={24}
            height={88}
            rx={4}
            fill={`url(#st-leg-${uid})`}
            stroke={PIPE_METAL.stroke}
            strokeWidth={2}
          />
          <rect
            x={chamber.left + 22}
            y={chamber.top + chamber.height + 54}
            width={48}
            height={11}
            rx={3}
            fill={PIPE_METAL.flange}
            stroke={PIPE_METAL.stroke}
            strokeWidth={2}
          />
          <rect
            x={chamber.left + chamber.width - 58}
            y={chamber.top + chamber.height - 28}
            width={24}
            height={88}
            rx={4}
            fill={`url(#st-leg-${uid})`}
            stroke={PIPE_METAL.stroke}
            strokeWidth={2}
          />
          <rect
            x={chamber.left + chamber.width - 70}
            y={chamber.top + chamber.height + 54}
            width={48}
            height={11}
            rx={3}
            fill={PIPE_METAL.flange}
            stroke={PIPE_METAL.stroke}
            strokeWidth={2}
          />
        </svg>

        {/* Outer brushed stainless steel shell */}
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

        {/* Cutaway liquid chamber */}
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
          <VesselWaterBody
            fillUnits={displayFillUnits}
            fillVelocity={fillVelocity}
            showSurface={displayFillUnits > 1}
            waveDamping={fluidMotion?.waveDamping ?? 1}
            waveSpeed={fluidMotion?.waveSpeed ?? 1}
            bubbleCount={0}
          />

          {/* Internal temperature probe stem, CIP spray ball & oval manway shadow */}
          <svg
            width={inner.width}
            height={inner.height}
            style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 4 }}
          >
            {eq.sensor_temperature ? (
              <g>
                <rect
                  x={inner.width - 68}
                  y={0}
                  width={6}
                  height={Math.round(inner.height * 0.72)}
                  rx={2.5}
                  fill="#cbd5e1"
                  stroke="#475569"
                  strokeWidth={1.3}
                />
                <rect
                  x={inner.width - 69.5}
                  y={Math.round(inner.height * 0.72) - 14}
                  width={9}
                  height={16}
                  rx={3}
                  fill="#ef4444"
                  stroke="#7f1d1d"
                  strokeWidth={1.1}
                />
              </g>
            ) : null}

            {eq.cip_spray ? (
              <g transform={`translate(${Math.round(inner.width / 2 + 54)} 0)`}>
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

            {/* Sanitary oval front inspection manway hatch outline */}
            <g
              transform={`translate(${Math.round(inner.width * 0.34)} ${Math.round(
                inner.height * 0.76
              )})`}
              opacity={0.78}
            >
              <ellipse
                cx={0}
                cy={0}
                rx={44}
                ry={30}
                fill="rgba(226, 232, 240, 0.42)"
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
              <rect x={-26} y={-4} width={52} height={8} rx={3} fill="#94a3b8" stroke="#475569" strokeWidth={1.3} />
              <circle cx={0} cy={0} r={6} fill="#64748b" stroke="#334155" strokeWidth={1.3} />
            </g>
          </svg>
        </div>

        {/* Overhead agitator shaft & spinning impeller */}
        {eq.agitator ? (
          <div style={{ position: "absolute", inset: 0, zIndex: 5, pointerEvents: "none" }}>
            <SpinningAgitator
              rotorNorm={rotorNorm}
              cavitationStrength={cavitation}
              stages={layout.agitator.stages}
              style={agitatorStyle}
            />
          </div>
        ) : null}

        {/* Swept stainless top fill inlet & bottom drain outflow */}
        <VesselWaterPipe
          run={layout.fillInlet}
          className="br-fill"
          waterColor={APPLE_DEPTH_COLORS.cyan}
          waterWidth={waterWidthForOd(layout.fillInlet.pipeOd)}
        />
        <VesselWaterPipe
          run={layout.outflow}
          className="br-outflow"
          waterColor={APPLE_DEPTH_COLORS.blue}
          waterWidth={waterWidthForOd(layout.outflow.pipeOd)}
        />

        {/* External hardware: sterile breather vent filter, lid transmitters & tubular sight glass */}
        <svg
          width={layout.cardWidth}
          height={layout.cardHeight}
          style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 7 }}
        >
          {/* Sterile PTFE dome breather vent filter housing */}
          <g transform={`translate(${cx + 18} ${chamber.top - 2})`}>
            <rect x={-6} y={-12} width={12} height={14} fill="#cbd5e1" stroke={PIPE_METAL.stroke} strokeWidth={1.5} />
            <rect x={-16} y={-52} width={32} height={40} rx={8} fill="#e2e8f0" stroke={PIPE_METAL.stroke} strokeWidth={1.8} />
            <line x1={-15} y1={-38} x2={15} y2={-38} stroke="#64748b" strokeWidth={1.4} />
            <rect x={-6} y={-60} width={12} height={8} rx={3} fill={PIPE_METAL.flange} stroke={PIPE_METAL.stroke} strokeWidth={1.4} />
          </g>

          {eq.sensor_level ? (
            <GoldTransmitterBadge x={chamber.left + 92} y={chamber.top - 16} code="LT" active={true} />
          ) : null}
          {eq.sensor_temperature ? (
            <GoldTransmitterBadge
              x={inner.left + inner.width - 65}
              y={chamber.top - 16}
              code="TT"
              active={true}
            />
          ) : null}

          {/* External Borosilicate Sight-Glass Level Column */}
          {eq.sight_glass ? (
            <g>
              {/* Top & bottom tap cocks into vessel shell */}
              <rect
                x={chamber.left + chamber.width - 2}
                y={sightTop + 4}
                width={24}
                height={8}
                fill={PIPE_METAL.flange}
                stroke={PIPE_METAL.stroke}
                strokeWidth={1.4}
              />
              <rect
                x={chamber.left + chamber.width - 2}
                y={sightBottom - 12}
                width={24}
                height={8}
                fill={PIPE_METAL.flange}
                stroke={PIPE_METAL.stroke}
                strokeWidth={1.4}
              />
              {/* Armored glass tube */}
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
              {/* Scale graduation ticks */}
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
  // FULL-SCALE SEDIMENTATION CLARIFIER (Cylindrical basin + 60° conical hopper)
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
  const waterSurfaceY = inBotY - Math.round(innerTotalH * Math.max(0.08, fill01));
  const weirY = chamber.top + 56;
  const isOverflowing = waterSurfaceY <= weirY + 12 && config.open !== false;
  const blanketFrac = Math.min(0.68, Math.max(0.05, sludgeBlanketPct / 100));
  const blanketTopY = inBotY - Math.round(innerTotalH * blanketFrac);

  // Projected 3D rake arm sweep (-1 .. +1).
  const rakeSweep = Math.cos(rakePhase);
  const rakeSpan = Math.round((chamber.width / 2 - 42) * Math.max(0.28, Math.abs(rakeSweep)));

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
      {/* Swept stainless process nozzles: top feedwell inlet, side clarified launder outlet, bottom cone sludge underflow */}
      <VesselWaterPipe
        run={layout.fillInlet}
        className="br-fill"
        waterColor={APPLE_DEPTH_COLORS.blue}
        waterWidth={waterWidthForOd(layout.fillInlet.pipeOd)}
      />
      {layout.effluentLaunder ? (
        <VesselWaterPipe
          run={layout.effluentLaunder}
          className="br-outflow"
          waterColor={APPLE_DEPTH_COLORS.cyan}
          waterWidth={waterWidthForOd(layout.effluentLaunder.pipeOd)}
        />
      ) : null}
      <VesselWaterPipe
        run={layout.outflow}
        className="br-outflow"
        waterColor="#78716c"
        waterWidth={waterWidthForOd(layout.outflow.pipeOd)}
      />

      <svg
        width={layout.cardWidth}
        height={layout.cardHeight}
        style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 4 }}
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
        </defs>

        {/* Structural steel A-frame trestle legs & cross-bracing supporting the cone */}
        <g stroke={PIPE_METAL.stroke} strokeWidth={2}>
          <path
            d={`M ${leftX + 26} ${splitY - 4} L ${leftX + 10} ${botY + 34} H ${leftX + 36} L ${leftX + 52} ${splitY + 18} Z`}
            fill="#94a3b8"
          />
          <path
            d={`M ${rightX - 26} ${splitY - 4} L ${rightX - 10} ${botY + 34} H ${rightX - 36} L ${rightX - 52} ${splitY + 18} Z`}
            fill="#94a3b8"
          />
          <rect x={leftX - 2} y={botY + 30} width={52} height={11} rx={3} fill={PIPE_METAL.flange} />
          <rect x={rightX - 50} y={botY + 30} width={52} height={11} rx={3} fill={PIPE_METAL.flange} />
          {/* Horizontal tie beam */}
          <line x1={leftX + 32} y1={botY - 36} x2={cx - apexHalf - 6} y2={botY - 36} stroke="#64748b" strokeWidth={5} />
          <line x1={cx + apexHalf + 6} y1={botY - 36} x2={rightX - 32} y2={botY - 36} stroke="#64748b" strokeWidth={5} />
        </g>

        {/* Outer brushed stainless cylindrical + 60° conical vessel shell */}
        <path
          d={outerPoly}
          fill={`url(#cl-shell-${uid})`}
          stroke="#7b8391"
          strokeWidth={2.4}
        />

        {/* Inner cutaway cavity */}
        <path d={innerPoly} fill="#dfe6f0" stroke="#8a93a2" strokeWidth={1.6} />

        {/* Clipped living fluid, sludge blanket, lamella plates, flocs, feedwell & rotating scraper truss */}
        <g clipPath={`url(#cl-clip-${uid})`}>
          {/* Clarified supernatant -> settling water column */}
          <rect
            x={leftX}
            y={waterSurfaceY}
            width={chamber.width}
            height={Math.max(0, inBotY - waterSurfaceY)}
            fill={`url(#cl-water-${uid})`}
          />
          {/* Water meniscus highlight */}
          <line
            x1={leftX}
            y1={waterSurfaceY}
            x2={rightX}
            y2={waterSurfaceY}
            stroke="#a5f3fc"
            strokeWidth={3}
          />

          {/* Thickened Conical Sludge Blanket */}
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

          {/* Optional 60° Inclined Lamella Settling Plate Packs */}
          {layout.hasLamella ? (
            <g stroke="rgba(226, 232, 240, 0.78)" strokeWidth={2.4}>
              {[-5, -4, -3, -2, -1].map((idx) => {
                const x0 = cx - 64 + idx * 24;
                return (
                  <line
                    key={`lam-l-${idx}`}
                    x1={x0}
                    y1={chamber.top + 86}
                    x2={x0 - 34}
                    y2={splitY - 12}
                  />
                );
              })}
              {[1, 2, 3, 4, 5].map((idx) => {
                const x0 = cx + 64 + (idx - 1) * 24;
                return (
                  <line
                    key={`lam-r-${idx}`}
                    x1={x0 - 34}
                    y1={chamber.top + 86}
                    x2={x0}
                    y2={splitY - 12}
                  />
                );
              })}
            </g>
          ) : null}

          {/* Animated descending floc particles emerging below the feedwell */}
          {fill01 > 0.35
            ? FLOC_SEEDS.map((f, idx) => (
                <circle
                  key={idx}
                  className="pv-floc"
                  cx={cx + f.dx}
                  cy={chamber.top + inPad + f.y0}
                  r={f.r}
                  fill="#d6d3d1"
                  style={{ animationDelay: f.delay }}
                />
              ))
            : null}

          {/* Peripheral Effluent Collection Launder Troughs & V-Notch Sawtooth Overflow Weir */}
          <g>
            <rect
              x={leftX + inPad}
              y={weirY - 8}
              width={chamber.width - inPad * 2}
              height={26}
              fill="rgba(15, 23, 42, 0.18)"
            />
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

          {/* Central Torque Drive Shaft, Surface Scum Skimmer & Conical Truss Scraper Rake */}
          {ceq.scraper_drive ? (
            <g>
              {/* Main vertical torque tube */}
              <rect
                x={cx - 5}
                y={chamber.top + inPad}
                width={10}
                height={innerTotalH - 14}
                fill="#cbd5e1"
                stroke="#334155"
                strokeWidth={1.6}
              />

              {/* Surface scum skimmer blade */}
              {ceq.surface_skimmer ? (
                <g>
                  <line
                    x1={cx - rakeSpan}
                    y1={weirY + 12}
                    x2={cx + rakeSpan}
                    y2={weirY + 12}
                    stroke="#e2e8f0"
                    strokeWidth={3}
                  />
                  <rect
                    x={cx + rakeSpan - 10}
                    y={weirY + 6}
                    width={12}
                    height={10}
                    rx={2}
                    fill="#f59e0b"
                    stroke="#78350f"
                    strokeWidth={1.2}
                  />
                </g>
              ) : null}

              {/* Conical bottom truss rake arms + angled squeegee blades */}
              <path
                d={`M ${cx - rakeSpan} ${splitY + 10} L ${cx} ${inBotY - 14} L ${
                  cx + rakeSpan
                } ${splitY + 10}`}
                fill="none"
                stroke="#e2e8f0"
                strokeWidth={3.4}
              />
              <line
                x1={cx - Math.round(rakeSpan * 0.62)}
                y1={splitY + 68}
                x2={cx + Math.round(rakeSpan * 0.62)}
                y2={splitY + 68}
                stroke="#cbd5e1"
                strokeWidth={2.2}
              />
              {[-0.82, -0.52, -0.24, 0.24, 0.52, 0.82].map((frac) => {
                const bx = cx + Math.round(rakeSpan * frac);
                const by =
                  splitY + 10 + Math.round((1 - Math.abs(frac)) * (inBotY - splitY - 24));
                return (
                  <rect
                    key={frac}
                    x={bx - 5}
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

          {/* Central Cylindrical Influent Stilling Well / Feedwell */}
          <g>
            <rect
              x={cx - 58}
              y={chamber.top + inPad}
              width={116}
              height={118}
              rx={4}
              fill="rgba(148, 163, 184, 0.86)"
              stroke="#475569"
              strokeWidth={2}
            />
            <line
              x1={cx - 58}
              y1={chamber.top + inPad + 98}
              x2={cx + 58}
              y2={chamber.top + inPad + 98}
              stroke="#334155"
              strokeWidth={1.8}
            />
          </g>
        </g>

        {/* Top Structural Steel Walkway Bridge, Handrails & Planetary Rake Gearmotor */}
        <g>
          {/* Handrail stanchions & safety rails */}
          <line
            x1={leftX - 8}
            y1={chamber.top - 32}
            x2={rightX + 8}
            y2={chamber.top - 32}
            stroke="#64748b"
            strokeWidth={2.2}
          />
          <line
            x1={leftX - 8}
            y1={chamber.top - 18}
            x2={rightX + 8}
            y2={chamber.top - 18}
            stroke="#94a3b8"
            strokeWidth={1.6}
          />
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
              />
            );
          })}
          {/* Bridge deck I-beam */}
          <rect
            x={leftX - 14}
            y={chamber.top - 10}
            width={chamber.width + 28}
            height={14}
            rx={3}
            fill={PIPE_METAL.flange}
            stroke={PIPE_METAL.stroke}
            strokeWidth={2}
          />

          {/* Central planetary gearmotor & drive beacon */}
          {ceq.scraper_drive ? (
            <g transform={`translate(${cx} ${chamber.top - 10})`}>
              <rect
                x={-26}
                y={-22}
                width={52}
                height={22}
                rx={4}
                fill="#94a3b8"
                stroke={PIPE_METAL.stroke}
                strokeWidth={1.8}
              />
              <rect
                x={-16}
                y={-48}
                width={32}
                height={26}
                rx={5}
                fill="#475569"
                stroke={PIPE_METAL.stroke}
                strokeWidth={1.8}
              />
              {[-10, -4, 2, 8].map((fx) => (
                <line key={fx} x1={fx} y1={-44} x2={fx} y2={-26} stroke="#94a3b8" strokeWidth={1.4} />
              ))}
              <circle
                cx={0}
                cy={-11}
                r={4}
                fill={rakeOn && rakeRpm > 0 ? "#22c55e" : "#64748b"}
              />
            </g>
          ) : null}

          {/* Bridge analytical transmitters: Sludge Blanket (SBL) & Effluent Turbidity (NTU) */}
          {ceq.sensor_sludge_blanket ? (
            <GoldTransmitterBadge x={cx + 108} y={chamber.top - 20} code="SBL" active={true} />
          ) : null}
          {ceq.sensor_turbidity ? (
            <GoldTransmitterBadge
              x={rightX - 44}
              y={chamber.top - 20}
              code="NTU"
              active={true}
            />
          ) : null}

          {/* Cone apex sludge blowdown indicator collar */}
          {ceq.sludge_blowdown ? (
            <g transform={`translate(${cx} ${botY + 14})`}>
              <rect
                x={-15}
                y={-8}
                width={30}
                height={16}
                rx={3}
                fill={PIPE_METAL.flange}
                stroke={PIPE_METAL.stroke}
                strokeWidth={1.6}
              />
              <circle
                cx={0}
                cy={0}
                r={4}
                fill={sludgeValveOpen ? "#22c55e" : "#ef4444"}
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
