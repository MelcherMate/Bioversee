import {
  WaterSinkGlyph,
  WaterSourceGlyph,
} from "../process-equipment/ProcessEquipment";
import { roundedBoxTopY } from "../Canvas/bioreactorLayout";
import {
  FEED,
  IMPELLER_PHASE,
  IMPELLER_Y,
  MOTOR,
  OUTFLOW,
  PLANT,
  RL,
  ROTOR,
  rushtonBlades,
  SENSOR_PORTS,
  VESSEL_CX,
  WATER_BOTTOM,
  WATER_LEFT,
  waterSurfacePath,
} from "./layout";

/* Colours of the canvas reactor (Bioreactor.css, LidPorts, pipe-style). */
const METAL = {
  stroke: "#474c57",
  fill: "#9fa5b2",
  core: "#c2c7d2",
  flange: "#848b99",
  bolt: "#3e434d",
};
const SHORT: Record<string, string> = {
  pressure: "PT",
  turbidity: "NTU",
  temperature: "TT",
  ph: "pH",
};
const ACCENT: Record<string, string> = {
  turbidity: "#78716c",
  ph: "#22c55e",
};

const V = RL.vessel;
const IN = RL.waterClip;
const ROTOR_K = ROTOR.k;

function Defs({ id }: { id: string }) {
  return (
    <defs>
      <linearGradient id={`${id}-steel`} x1="0" x2="1">
        <stop offset="0" stopColor="#858c99" />
        <stop offset="0.42" stopColor="#dce0e7" />
        <stop offset="1" stopColor="#757c89" />
      </linearGradient>
      <linearGradient id={`${id}-neck`} x1="0" x2="1">
        <stop offset="0" stopColor="#9aa1a8" />
        <stop offset="0.45" stopColor="#eef1f3" />
        <stop offset="1" stopColor="#8a9198" />
      </linearGradient>
      <linearGradient id={`${id}-stem`} x1="0" x2="1">
        <stop offset="0" stopColor="#8d949b" />
        <stop offset="0.4" stopColor="#e3e7ea" />
        <stop offset="1" stopColor="#7c838a" />
      </linearGradient>
      <linearGradient id={`${id}-flange`} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" stopColor="#cfd4dc" />
        <stop offset="1" stopColor="#7f8694" />
      </linearGradient>
      <linearGradient id={`${id}-gold`} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" stopColor="#f5d76e" />
        <stop offset="0.42" stopColor="#e8b923" />
        <stop offset="1" stopColor="#c99212" />
      </linearGradient>
      <linearGradient id={`${id}-dark`} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" stopColor="#4a4a4a" />
        <stop offset="1" stopColor="#141414" />
      </linearGradient>
      <radialGradient id={`${id}-glass`} cx="0.35" cy="0.3" r="0.8">
        <stop offset="0" stopColor="#e6f6ff" stopOpacity="0.95" />
        <stop offset="0.55" stopColor="#9fc6d6" stopOpacity="0.75" />
        <stop offset="1" stopColor="#4b6b78" stopOpacity="0.9" />
      </radialGradient>
      <linearGradient id={`${id}-shaft`} x1="0" x2="1">
        <stop offset="0" stopColor="#4a4a4a" />
        <stop offset="0.4" stopColor="#1a1a1a" />
        <stop offset="0.7" stopColor="#2c2c2c" />
        <stop offset="1" stopColor="#0e0e0e" />
      </linearGradient>
      <linearGradient id={`${id}-water`} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" stopColor="rgb(65, 224, 224)" stopOpacity="0.9" />
        <stop offset="0.65" stopColor="rgb(39, 158, 213)" stopOpacity="0.9" />
        <stop offset="1" stopColor="rgb(39, 158, 213)" stopOpacity="0.9" />
      </linearGradient>
      <clipPath id={`${id}-inner`}>
        <rect x={IN.left} y={IN.top} width={IN.width} height={IN.height} rx={IN.radius} />
      </clipPath>
    </defs>
  );
}

/** Transmitter head on a lid port, as in LidPorts (gold housing, lamp box, code). */
function Head({ x, baseY, label, id }: { x: number; baseY: number; label: string; id: string }) {
  const neckTop = baseY - 14;
  const top = neckTop - 26;
  const len = label.length;
  const size = len <= 2 ? 7 : len === 3 ? 5.4 : 4.6;
  return (
    <g>
      <rect x={x - 5.5} y={neckTop} width={11} height={14.5} fill={`url(#${id}-neck)`} stroke="#6b7280" strokeWidth={0.75} />
      <rect x={x - 15} y={top} width={30} height={26} rx={6} fill={`url(#${id}-gold)`} stroke="#a8790c" strokeWidth={0.6} />
      <rect x={x - 15} y={top + 0.5} width={30} height={2} rx={1} fill="#fff" opacity={0.35} />
      <rect x={x + 14} y={top + 7} width={6} height={12} rx={2} fill={`url(#${id}-dark)`} />
      <rect x={x - 12.5} y={top + 4.5} width={9} height={10} rx={2} fill={`url(#${id}-dark)`} />
      <circle className="ev-lamp" cx={x - 8} cy={top + 9.5} r={2.3} />
      <text x={x + 5.5} y={top + 12.2} textAnchor="middle" fontSize={size} fontWeight={800} fill="#3b2a05" fontFamily="system-ui, sans-serif">
        {label}
      </text>
      <rect x={x - 11} y={top + 18} width={22} height={3} rx={1.5} fill="#000" opacity={0.18} />
    </g>
  );
}

/** What hangs below the lid: thermowell, pH glass bulb or optical turbidity head. */
function Probe({ x, kind, id }: { x: number; kind: string; id: string }) {
  if (kind === "pressure") return null;
  const y0 = Math.min(roundedBoxTopY(IN, x - 3), roundedBoxTopY(IN, x), roundedBoxTopY(IN, x + 3)) - 2.5;
  const tip = RL.probeTipY - 18;
  const stem = (
    <rect x={x - 3} y={y0} width={6} height={tip + 2 - y0} fill={`url(#${id}-stem)`} stroke="#6b7178" strokeWidth={0.5} />
  );
  if (kind === "temperature") {
    return (
      <g>
        {stem}
        <path d={`M${x - 3} ${tip} V${tip + 16} Q${x} ${tip + 21} ${x + 3} ${tip + 16} V${tip} Z`} fill={`url(#${id}-stem)`} stroke="#6b7178" strokeWidth={0.6} />
      </g>
    );
  }
  if (kind === "ph") {
    return (
      <g>
        {stem}
        <rect x={x - 4} y={tip} width={8} height={6} fill={ACCENT.ph} />
        <ellipse cx={x} cy={tip + 12} rx={5.5} ry={7.5} fill={`url(#${id}-glass)`} stroke="#3d5560" strokeWidth={0.7} />
      </g>
    );
  }
  return (
    <g>
      {stem}
      <rect x={x - 7} y={tip} width={14} height={18} rx={2.5} fill={`url(#${id}-dark)`} />
      <rect x={x - 7} y={tip + 2} width={14} height={2} fill={ACCENT.turbidity} />
      <circle cx={x} cy={tip + 12} r={3} fill="#7dd3fc" stroke="#0c4a6e" strokeWidth={0.6} />
    </g>
  );
}

/** Rushton turbine seen from the side: blades, disc and hub (canvas rotor, fitted to its stage). */
function Impeller({ y, level }: { y: number; level: number }) {
  return (
    <g>
      {rushtonBlades(0.35 + IMPELLER_PHASE[level]).map((b, i) => (
        <rect
          key={i}
          className="ev-rx__blade"
          data-ev="blade"
          data-level={level}
          x={b.x}
          y={y - ROTOR.h / 2}
          width={b.width}
          height={ROTOR.h}
          rx={1.5 * ROTOR_K}
        />
      ))}
      <ellipse cx={VESSEL_CX} cy={y} rx={34 * ROTOR_K} ry={4.5 * ROTOR_K} fill="#1c1c1c" stroke="#0a0a0a" strokeWidth={1} />
      <ellipse cx={VESSEL_CX} cy={y - ROTOR_K} rx={29 * ROTOR_K} ry={1.6 * ROTOR_K} fill="#3a3a3a" opacity={0.55} />
      <circle cx={VESSEL_CX} cy={y} r={7 * ROTOR_K} fill="#3a3a3a" stroke="#0a0a0a" strokeWidth={1} />
    </g>
  );
}

/** Overhead stirrer drive (StirrerMotorDrive), local (0, 0) on the outer lid at the shaft. */
function MotorDrive() {
  const stripes = Array.from({ length: 10 }, (_, i) => `M${-18 + i * 5} -46V-22`).join("");
  return (
    <g transform={`translate(${MOTOR.x} ${MOTOR.y})`}>
      <rect x={-15} y={-6.5} width={30} height={6.5} rx={1.5} fill={METAL.flange} stroke={METAL.stroke} strokeWidth={1.5} />
      <circle cx={-10.5} cy={-3.25} r={1.35} fill={METAL.bolt} />
      <circle cx={10.5} cy={-3.25} r={1.35} fill={METAL.bolt} />
      <rect x={-9} y={-15} width={18} height={8.5} rx={1.4} fill={METAL.fill} stroke={METAL.stroke} strokeWidth={1.5} />
      <rect x={-6.5} y={-13.5} width={4} height={5.5} rx={1} fill={METAL.core} opacity={0.6} />
      <rect x={-13} y={-54} width={4.6} height={39} rx={1} fill={METAL.fill} stroke={METAL.stroke} strokeWidth={1.4} />
      <rect x={8.4} y={-54} width={4.6} height={39} rx={1} fill={METAL.fill} stroke={METAL.stroke} strokeWidth={1.4} />
      <rect x={-16} y={-59} width={32} height={5.2} rx={1.5} fill={METAL.flange} stroke={METAL.stroke} strokeWidth={1.5} />
      <rect x={-6.8} y={-45} width={13.6} height={9.5} rx={1.6} fill={METAL.flange} stroke={METAL.stroke} strokeWidth={1.4} />
      <rect x={-5.6} y={-35.5} width={11.2} height={3} fill="#1e293b" stroke={METAL.stroke} strokeWidth={1} />
      <rect x={-6.8} y={-32.5} width={13.6} height={9.5} rx={1.6} fill={METAL.flange} stroke={METAL.stroke} strokeWidth={1.4} />
      <svg x={-6.8} y={-45} width={13.6} height={22} viewBox="-6.8 -45 13.6 22" overflow="hidden">
        <g className="ev-coupling">
          <path d={stripes} stroke={METAL.bolt} strokeOpacity={0.68} strokeWidth={1.6} />
        </g>
      </svg>
      <rect x={-30} y={-98} width={9} height={22} rx={2} fill={METAL.fill} stroke={METAL.stroke} strokeWidth={1.6} />
      <rect x={-28} y={-76} width={5} height={4.5} rx={1} fill="#2a2a2a" stroke={METAL.stroke} strokeWidth={1} />
      <rect x={-23} y={-65} width={46} height={6} rx={2} fill={METAL.flange} stroke={METAL.stroke} strokeWidth={1.6} />
      <circle cx={-17.5} cy={-62} r={1.5} fill={METAL.bolt} />
      <circle cx={17.5} cy={-62} r={1.5} fill={METAL.bolt} />
      <rect x={-21} y={-107} width={42} height={42} rx={3.5} fill={METAL.fill} stroke={METAL.stroke} strokeWidth={1.8} />
      <rect x={-17} y={-104} width={8} height={36} rx={2} fill={METAL.core} opacity={0.5} />
      <path d="M-13 -102V-70M-6.5 -102V-70M0 -102V-70M6.5 -102V-70M13 -102V-70" stroke={METAL.bolt} strokeOpacity={0.55} strokeWidth={1.7} strokeLinecap="round" />
      <path d="M-21 -107L-18 -116Q-16 -120 -8 -120H8Q16 -120 18 -116L21 -107Z" fill={METAL.flange} stroke={METAL.stroke} strokeWidth={1.8} strokeLinejoin="round" />
      <path d="M-11 -113H11M-8 -116.5H8" stroke={METAL.bolt} strokeOpacity={0.65} strokeWidth={1.5} strokeLinecap="round" />
      <circle className="ev-motor-led" cx={-25.5} cy={-87} r={2.8} stroke={METAL.stroke} strokeWidth={1} />
    </g>
  );
}

/** Water pipe metal, as the canvas draws process water pipes. */
function PipeMetal({ d, collars }: { d: string; collars: { x: number; y: number; w: number; h: number }[] }) {
  return (
    <g>
      <path d={d} fill="none" stroke={METAL.stroke} strokeWidth={33.4} strokeLinejoin="round" />
      <path d={d} fill="none" stroke={METAL.fill} strokeWidth={30} strokeLinejoin="round" />
      <path d={d} fill="none" stroke={METAL.core} strokeWidth={10.8} strokeLinejoin="round" opacity={0.78} />
      {collars.map((c, i) => (
        <rect key={i} x={c.x} y={c.y} width={c.w} height={c.h} rx={0.9} fill={METAL.flange} stroke={METAL.stroke} strokeWidth={1.1} />
      ))}
    </g>
  );
}

/** Shell weld-neck and flange where a pipe passes the vessel wall (PipeShellJoint). */
function ShellJoint({ x, y, side }: { x: number; y: number; side: "top" | "bottom" }) {
  const sleeveW = 35;
  const flangeW = 42;
  const bolt = flangeW / 2 - 3.2;
  const flangeY = side === "bottom" ? y + 5.5 : y - 10.5;
  const sleeveY = side === "bottom" ? y + 0.5 : flangeY + 4.5;
  const sleeveH = side === "bottom" ? 5.5 : 9.5;
  return (
    <g>
      <rect x={x - sleeveW / 2} y={sleeveY} width={sleeveW} height={sleeveH} fill={METAL.fill} stroke={METAL.stroke} strokeWidth={1.3} />
      <rect x={x - flangeW / 2} y={flangeY} width={flangeW} height={5} rx={1.4} fill={METAL.flange} stroke={METAL.stroke} strokeWidth={1.3} />
      <circle cx={x - bolt} cy={flangeY + 2.5} r={1.2} fill={METAL.bolt} />
      <circle cx={x + bolt} cy={flangeY + 2.5} r={1.2} fill={METAL.bolt} />
    </g>
  );
}

/** The canvas reactor: shell, lid ports with their sensors, stirrer drive and turbines, water. */
export function Reactor({ id }: { id: string }) {
  const outerPath = `M${V.left + V.radius} ${V.top} H${V.right - V.radius} A${V.radius} ${V.radius} 0 0 1 ${V.right} ${V.top + V.radius} V${V.bottom - V.radius} A${V.radius} ${V.radius} 0 0 1 ${V.right - V.radius} ${V.bottom} H${V.left + V.radius} A${V.radius} ${V.radius} 0 0 1 ${V.left} ${V.bottom - V.radius} V${V.top + V.radius} A${V.radius} ${V.radius} 0 0 1 ${V.left + V.radius} ${V.top} Z`;
  const r = IN.radius;
  const innerPath = `M${IN.left + r} ${IN.top} H${IN.left + IN.width - r} A${r} ${r} 0 0 1 ${IN.left + IN.width} ${IN.top + r} V${IN.top + IN.height - r} A${r} ${r} 0 0 1 ${IN.left + IN.width - r} ${IN.top + IN.height} H${IN.left + r} A${r} ${r} 0 0 1 ${IN.left} ${IN.top + IN.height - r} V${IN.top + r} A${r} ${r} 0 0 1 ${IN.left + r} ${IN.top} Z`;
  const surface = waterSurfacePath(0, 0.6, 0);
  return (
    <g className="ev-rx">
      <Defs id={id} />
      {/* Weld-neck skirts, tucked behind the shell. */}
      {SENSOR_PORTS.map((p) => {
        const minInner = Math.min(roundedBoxTopY(IN, p.x - 8), roundedBoxTopY(IN, p.x), roundedBoxTopY(IN, p.x + 8));
        const top = p.flangeBottomY - 0.6;
        const bottom = Math.min(p.sleeveMaxOuterY + 3.5, minInner - 2);
        return (
          <rect key={p.index} x={p.x - 8} y={top} width={16} height={Math.max(2, bottom - top)} fill={`url(#${id}-steel)`} stroke="#474c57" strokeWidth={1.2} />
        );
      })}
      <path d={outerPath} fill="#c8ccd2" />
      <g clipPath={`url(#${id}-inner)`}>
        {SENSOR_PORTS.map((p) => (
          <Probe key={p.index} x={p.x} kind={p.item ?? ""} id={id} />
        ))}
        <rect x={VESSEL_CX - 4.5} y={RL.agitator.top} width={9} height={RL.agitator.shaftHeight} rx={4.5} fill={`url(#${id}-shaft)`} />
        {IMPELLER_Y.map((y, level) => (
          <Impeller key={y} y={y} level={level} />
        ))}
        <path className="ev-rx__water" data-ev="water" d={`${surface} V${WATER_BOTTOM} H${WATER_LEFT} Z`} fill={`url(#${id}-water)`} />
        <path className="ev-rx__surface" data-ev="surface" d={surface} />
      </g>
      {/* 20 px shell with its inner and outer edge lines. */}
      <path d={`${outerPath} ${innerPath}`} fill="#a1a1aa" fillRule="evenodd" />
      <path d={innerPath} fill="none" stroke="#71717a" strokeWidth={1} />
      <path d={outerPath} fill="none" stroke="#52525b" strokeWidth={1} />
      <path d={innerPath} fill="none" stroke="rgba(255,255,255,0.28)" strokeWidth={1} transform="translate(0 1)" />
      <rect x={VESSEL_CX - 4.5} y={V.top - 26} width={9} height={14} fill={`url(#${id}-shaft)`} />
      {SENSOR_PORTS.map((p) => (
        <g key={p.index}>
          <rect x={p.x - 12} y={p.flangeTopY} width={24} height={4.5} rx={1.3} fill={`url(#${id}-flange)`} stroke="#474c57" strokeWidth={1.1} />
          <Head x={p.x} baseY={p.flangeTopY} label={SHORT[p.item ?? ""] ?? ""} id={id} />
        </g>
      ))}
      <MotorDrive />
    </g>
  );
}

/** Splayed legs and baseplate under the capsule (canvas units). */
function Legs() {
  const leg = (x0: number, x1: number, bottom: number) => {
    const top = 560;
    const w = 40;
    return `M${x0} ${top} H${x0 + w} L${x1 + w} ${bottom} H${x1} Z`;
  };
  const base = PLANT.floor - 13;
  const mirror = (x: number) => 2 * VESSEL_CX - x;
  return (
    <g>
      <path className="ev-rx__leg" d={leg(78, 38, base)} />
      <path className="ev-rx__leg" d={leg(mirror(78) - 40, mirror(38) - 40, base)} />
      <rect className="ev-rx__foot" x={30} y={base - 6} width={56} height={6} rx={1.5} />
      <rect className="ev-rx__foot" x={mirror(86)} y={base - 6} width={56} height={6} rx={1.5} />
      <rect className="ev-rx__base" x={22} y={base} width={2 * VESSEL_CX - 44} height={13} rx={4} />
      <circle className="ev-rx__anchor" cx={40} cy={base + 6.5} r={3.4} />
      <circle className="ev-rx__anchor" cx={mirror(40)} cy={base + 6.5} r={3.4} />
    </g>
  );
}

/**
 * The plant at the figure's floor: water source → feed line → reactor on
 * legs → outflow → sink. Drawn in canvas units (see PLANT_TRANSFORM).
 */
export function Plant() {
  return (
    <g className="ev-plant">
      <ellipse className="ev-shadow-c" cx={VESSEL_CX + 60} cy={PLANT.floor + 4} rx={420} ry={16} />
      <ellipse className="ev-shadow-c" cx={PLANT.source.x - 10} cy={PLANT.floor + 4} rx={70} ry={10} />
      <PipeMetal d={FEED.d} collars={FEED.collars} />
      <PipeMetal d={OUTFLOW.d} collars={OUTFLOW.collars} />
      <Legs />
      <Reactor id="evrx" />
      <ShellJoint x={RL.fillInlet.centerX} y={RL.fillInlet.lidY} side="top" />
      <ShellJoint x={OUTFLOW_START.x} y={OUTFLOW_START.y} side="bottom" />
      <g transform={`translate(${PLANT.source.x} ${PLANT.source.y})`}>
        <WaterSourceGlyph open pipeOd={30} />
      </g>
      <g transform={`translate(${PLANT.sink.x} ${PLANT.sink.y})`}>
        <WaterSinkGlyph pipeOd={30} />
      </g>
    </g>
  );
}
const OUTFLOW_START = PLANT.outflow[0];

/**
 * The reactor as the website shows it in the middle of the bioreactor page:
 * the same drawing, with its fill and outflow pipes running out of view.
 */
export function ReactorTwin() {
  const fill = `M${RL.fillInlet.centerX} -600 V${RL.fillInlet.tipY}`;
  const out = `M${OUTFLOW_START.x} ${OUTFLOW_START.y} V${PLANT.outflow[1].y} H${PLANT.outflow[1].x + 600}`;
  return (
    <g className="ev-twin">
      <PipeMetal d={fill} collars={[]} />
      <PipeMetal d={out} collars={[]} />
      <Reactor id="evtw" />
      <ShellJoint x={RL.fillInlet.centerX} y={RL.fillInlet.lidY} side="top" />
      <ShellJoint x={OUTFLOW_START.x} y={OUTFLOW_START.y} side="bottom" />
    </g>
  );
}
