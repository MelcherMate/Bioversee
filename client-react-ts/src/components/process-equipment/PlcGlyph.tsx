import type { ReactNode } from "react";
import {
  CONTROLLER_PLATFORM_BY_ID,
  type ControllerPlatform,
  type RevPiModuleId,
} from "../../lib/edgeController";
import { PIPE_METAL } from "../pressure-vessel/pipe-style";
import { PLC_PLATE } from "./geometry";

/**
 * Plant PLC drawn as an open control cabinet: mounting plate, wiring ducts
 * above and below a DIN rail, and the controller's modules on the rail. The
 * modules follow the chosen platform (Raspberry Pi, Revolution Pi or an
 * industrial PLC). Coordinates are centered in the 240 × 240 equipment box.
 */

type PlcFamily = "rpi" | "revpi" | "plc";

function plcFamily(platform: ControllerPlatform): PlcFamily {
  return CONTROLLER_PLATFORM_BY_ID[platform]?.family ?? "rpi";
}

const C = {
  line: PIPE_METAL.stroke,
  metal: PIPE_METAL.base,
  core: PIPE_METAL.core,
  dark: PIPE_METAL.flange,
  deep: PIPE_METAL.bolt,
  steel: PIPE_METAL.light,
  plate: "#e9edf2",
  duct: "#cdd3dc",
  housing: "#eef1f5",
  housingFace: "#f8fafc",
  plug: "#3e434d",
  screw: "#c2c7d2",
  on: "#22a05b",
  amber: "#e8a317",
  red: "#e0483a",
  dim: "#9aa1ad",
  /** Industrial PLC anthracite housing. */
  anthracite: "#3a4652",
  anthraciteFace: "#465462",
  cover: "#a7b0bb",
  /** Raspberry Pi board. */
  pcb: "#2f7d4f",
  pcbEdge: "#22603c",
  chip: "#2b2f36",
  gold: "#d8b24a",
  port: "#c9ced6",
  relayPcb: "#2f3b52",
  relay: "#3b82f6",
  relayTop: "#93c5fd",
  terminal: "#22a05b",
};

/** Accent strip per RevPi expansion module, so module types read at a glance. */
const REVPI_MODULE_ACCENT: Partial<Record<RevPiModuleId, string>> = {
  revpi_dio: "#16a34a",
  revpi_di: "#0891b2",
  revpi_do: "#d97706",
  revpi_aio: "#2563eb",
  revpi_mio: "#7c3aed",
  revpi_gate_modbus: "#ea580c",
};

const RAIL_MODULES: RevPiModuleId[] = [
  "revpi_dio",
  "revpi_di",
  "revpi_do",
  "revpi_aio",
  "revpi_mio",
  "revpi_gate_modbus",
];

type Module = { key: string; width: number; draw: (x: number) => ReactNode };

const GAP = 3;
const RAIL_SPAN = PLC_PLATE.right - PLC_PLATE.left - 20;

function Screws({ y, x0, x1, count }: { y: number; x0: number; x1: number; count: number }) {
  const step = count > 1 ? (x1 - x0) / (count - 1) : 0;
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <circle
          key={i}
          cx={x0 + step * i}
          cy={y}
          r={1.7}
          fill={C.screw}
          stroke="none"
        />
      ))}
    </>
  );
}

function Leds({
  x,
  y0,
  count,
  pitch,
  colors,
}: {
  x: number;
  y0: number;
  count: number;
  pitch: number;
  colors: string[];
}) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <circle
          key={i}
          cx={x}
          cy={y0 + pitch * i}
          r={2}
          fill={colors[i % colors.length]}
          stroke="none"
        />
      ))}
    </>
  );
}

/** 24 V DC DIN-rail power supply. */
function powerSupply(dark: boolean): Module {
  const w = 26;
  return {
    key: "psu",
    width: w,
    draw: (x) => (
      <g key="psu" transform={`translate(${x} 0)`}>
        <rect
          x={0}
          y={-46}
          width={w}
          height={92}
          rx={3}
          fill={dark ? C.anthracite : C.housing}
        />
        <rect x={3} y={-42} width={w - 6} height={11} rx={1.5} fill={C.plug} stroke="none" />
        <Screws y={-36.5} x0={8} x1={w - 8} count={2} />
        <circle cx={w / 2} cy={-21} r={2.4} fill={C.on} stroke="none" />
        <path
          d={`M6 -8H${w - 6}M6 -2H${w - 6}M6 4H${w - 6}M6 10H${w - 6}`}
          stroke={dark ? C.anthraciteFace : C.dark}
          strokeWidth={1.4}
        />
        <rect x={3} y={31} width={w - 6} height={11} rx={1.5} fill={C.plug} stroke="none" />
        <Screws y={36.5} x0={8} x1={w - 8} count={2} />
      </g>
    ),
  };
}

/** Revolution Pi Connect / Core base module. */
function revPiBase(): Module {
  const w = 34;
  return {
    key: "revpi-base",
    width: w,
    draw: (x) => (
      <g key="revpi-base" transform={`translate(${x} 0)`}>
        <rect x={0} y={-46} width={w} height={92} rx={3} fill={C.housing} />
        <rect x={3} y={-42} width={w - 6} height={10} rx={1.5} fill={C.plug} stroke="none" />
        <Screws y={-37} x0={8} x1={w - 8} count={3} />
        <rect
          x={4}
          y={-28}
          width={w - 8}
          height={34}
          rx={2}
          fill={C.housingFace}
          strokeWidth={1.2}
        />
        <Leds x={10} y0={-22} count={4} pitch={7} colors={[C.on, C.on, C.on, C.amber]} />
        <rect x={16} y={-23} width={13} height={6} rx={1.2} fill={C.port} strokeWidth={1.1} />
        <rect x={16} y={-13} width={13} height={6} rx={1.2} fill={C.port} strokeWidth={1.1} />
        <rect x={5} y={12} width={w - 10} height={13} rx={1.5} fill={C.chip} stroke="none" />
        <rect x={9} y={15} width={w - 18} height={6} rx={1} fill={C.dark} stroke="none" />
        <rect x={5} y={28} width={w - 10} height={13} rx={1.5} fill={C.chip} stroke="none" />
        <rect x={9} y={31} width={w - 18} height={6} rx={1} fill={C.dark} stroke="none" />
      </g>
    ),
  };
}

/** RevPi DIO / DI / DO / AIO / MIO / Gate expansion module. */
function revPiModule(id: RevPiModuleId, index: number): Module {
  const w = 26;
  const accent = REVPI_MODULE_ACCENT[id] ?? C.dim;
  const analog = id === "revpi_aio" || id === "revpi_mio";
  const gateway = id === "revpi_gate_modbus";
  return {
    key: `${id}-${index}`,
    width: w,
    draw: (x) => (
      <g key={`${id}-${index}`} transform={`translate(${x} 0)`}>
        <rect x={0} y={-46} width={w} height={92} rx={3} fill={C.housing} />
        <rect x={0} y={-46} width={w} height={6} rx={2} fill={accent} stroke="none" />
        {gateway ? (
          <>
            <rect x={5} y={-34} width={w - 10} height={13} rx={1.5} fill={C.chip} stroke="none" />
            <rect x={9} y={-31} width={w - 18} height={6} rx={1} fill={C.dark} stroke="none" />
            <Leds x={w / 2} y0={-12} count={3} pitch={8} colors={[C.on, C.amber, C.on]} />
            <rect x={5} y={22} width={w - 10} height={18} rx={1.5} fill={C.plug} stroke="none" />
            <Screws y={31} x0={9} x1={w - 9} count={3} />
          </>
        ) : (
          <>
            <rect x={3} y={-38} width={w - 6} height={14} rx={1.5} fill={C.plug} stroke="none" />
            <Screws y={-31} x0={7} x1={w - 7} count={3} />
            <Leds
              x={8}
              y0={-16}
              count={analog ? 3 : 5}
              pitch={analog ? 9 : 6.5}
              colors={analog ? [C.on] : [C.on, C.on, C.dim]}
            />
            <Leds
              x={w - 8}
              y0={-16}
              count={analog ? 3 : 5}
              pitch={analog ? 9 : 6.5}
              colors={analog ? [C.amber, C.dim] : [C.dim, C.on]}
            />
            <rect x={3} y={24} width={w - 6} height={14} rx={1.5} fill={C.plug} stroke="none" />
            <Screws y={31} x0={7} x1={w - 7} count={3} />
          </>
        )}
      </g>
    ),
  };
}

/** Raspberry Pi board on a DIN-rail carrier. */
function raspberryPiBoard(): Module {
  const w = 100;
  const pins = Array.from({ length: 20 }, (_, i) => 15 + i * 3.6);
  return {
    key: "rpi-board",
    width: w,
    draw: (x) => (
      <g key="rpi-board" transform={`translate(${x} 0)`}>
        <rect x={0} y={-46} width={w} height={92} rx={4} fill={C.housing} />
        <rect x={4} y={-38} width={w - 12} height={70} rx={4} fill={C.pcb} stroke={C.pcbEdge} />
        {[
          [10, -32],
          [w - 14, -32],
          [10, 26],
          [w - 14, 26],
        ].map(([cx, cy]) => (
          <circle key={`${cx},${cy}`} cx={cx} cy={cy} r={2.4} fill={C.housing} stroke="none" />
        ))}
        <rect x={12} y={-36} width={74} height={8} rx={1} fill={C.chip} stroke="none" />
        {pins.map((px) => (
          <g key={px}>
            <circle cx={px} cy={-33.8} r={0.9} fill={C.gold} stroke="none" />
            <circle cx={px} cy={-30.2} r={0.9} fill={C.gold} stroke="none" />
          </g>
        ))}
        <rect x={24} y={-16} width={22} height={22} rx={2} fill={C.chip} stroke="none" />
        <rect x={28} y={-12} width={14} height={14} rx={1} fill="none" stroke={C.dark} strokeWidth={1} />
        <rect x={52} y={-14} width={14} height={18} rx={1.5} fill={C.chip} stroke="none" />
        <rect x={74} y={-18} width={24} height={18} rx={1.5} fill={C.port} />
        <rect x={78} y={-14} width={16} height={8} rx={1} fill={C.dark} stroke="none" />
        <rect x={76} y={4} width={22} height={12} rx={1.5} fill={C.port} />
        <rect x={76} y={18} width={22} height={12} rx={1.5} fill={C.port} />
        <circle cx={12} cy={14} r={1.9} fill={C.red} stroke="none" />
        <circle cx={12} cy={20} r={1.9} fill={C.on} stroke="none" />
        <rect x={14} y={36} width={72} height={7} rx={1.5} fill={C.terminal} stroke="none" />
        <Screws y={39.5} x0={18} x1={82} count={9} />
      </g>
    ),
  };
}

/** Relay output board driven by the Pi's GPIO. */
function relayBoard(): Module {
  const w = 40;
  return {
    key: "relay",
    width: w,
    draw: (x) => (
      <g key="relay" transform={`translate(${x} 0)`}>
        <rect x={0} y={-46} width={w} height={92} rx={3} fill={C.relayPcb} />
        {[-38, -19, 0, 19].map((y) => (
          <g key={y}>
            <rect x={4} y={y} width={22} height={15} rx={1.5} fill={C.relay} strokeWidth={1.2} />
            <rect x={6} y={y + 2} width={18} height={4} rx={1} fill={C.relayTop} stroke="none" />
            <rect x={29} y={y + 2} width={8} height={11} rx={1} fill={C.terminal} stroke="none" />
            <circle cx={33} cy={y + 7.5} r={1.6} fill={C.screw} stroke="none" />
          </g>
        ))}
        <Leds x={8} y0={39} count={1} pitch={0} colors={[C.red]} />
      </g>
    ),
  };
}

/** Industrial compact PLC CPU (anthracite housing, hinged terminal covers). */
function plcCpu(): Module {
  const w = 70;
  const ticks = Array.from({ length: 10 }, (_, i) => 6 + i * 6.4);
  const ioLeds = Array.from({ length: 8 }, (_, i) => 26 + i * 5.2);
  return {
    key: "plc-cpu",
    width: w,
    draw: (x) => (
      <g key="plc-cpu" transform={`translate(${x} 0)`}>
        <rect x={0} y={-46} width={w} height={92} rx={3} fill={C.anthracite} />
        <rect x={3} y={-43} width={w - 6} height={14} rx={2} fill={C.cover} strokeWidth={1.2} />
        <path
          d={ticks.map((tx) => `M${tx} -39V-33`).join("")}
          stroke={C.deep}
          strokeWidth={1.2}
        />
        <rect x={4} y={-25} width={w - 8} height={48} rx={2} fill={C.anthraciteFace} stroke="none" />
        <rect x={8} y={-21} width={8} height={4} rx={1} fill={C.on} stroke="none" />
        <rect x={8} y={-14} width={8} height={4} rx={1} fill={C.red} opacity={0.35} stroke="none" />
        <rect x={8} y={-7} width={8} height={4} rx={1} fill={C.amber} opacity={0.35} stroke="none" />
        {ioLeds.map((lx, i) => (
          <g key={lx}>
            <rect x={lx} y={-21} width={3} height={3} fill={i % 3 === 2 ? C.dim : C.on} stroke="none" />
            <rect x={lx} y={-15} width={3} height={3} fill={i % 2 ? C.on : C.dim} stroke="none" />
          </g>
        ))}
        <rect x={24} y={2} width={18} height={6} rx={1} fill={C.anthracite} stroke="none" />
        <rect x={48} y={-2} width={16} height={14} rx={1.5} fill={C.chip} />
        <rect x={52} y={1} width={8} height={6} rx={0.8} fill={C.dark} stroke="none" />
        <rect x={3} y={29} width={w - 6} height={14} rx={2} fill={C.cover} strokeWidth={1.2} />
        <path
          d={ticks.map((tx) => `M${tx} 33V39`).join("")}
          stroke={C.deep}
          strokeWidth={1.2}
        />
      </g>
    ),
  };
}

/** Industrial PLC signal module (DI/DQ or AI/AQ). */
function plcSignalModule(index: number): Module {
  const w = 28;
  const rows = Array.from({ length: 8 }, (_, i) => -20 + i * 5.4);
  return {
    key: `plc-sm-${index}`,
    width: w,
    draw: (x) => (
      <g key={`plc-sm-${index}`} transform={`translate(${x} 0)`}>
        <rect x={0} y={-46} width={w} height={92} rx={3} fill={C.anthracite} />
        <rect x={3} y={-43} width={w - 6} height={14} rx={2} fill={C.cover} strokeWidth={1.2} />
        <path d="M8 -39V-33M14 -39V-33M20 -39V-33" stroke={C.deep} strokeWidth={1.2} />
        <rect x={4} y={-25} width={w - 8} height={48} rx={2} fill={C.anthraciteFace} stroke="none" />
        {rows.map((ry, i) => (
          <g key={ry}>
            <rect
              x={8}
              y={ry}
              width={3}
              height={3}
              fill={index === 0 ? (i % 3 === 1 ? C.dim : C.on) : i % 2 ? C.amber : C.dim}
              stroke="none"
            />
            <rect
              x={17}
              y={ry}
              width={3}
              height={3}
              fill={index === 0 ? (i % 2 ? C.on : C.dim) : C.dim}
              stroke="none"
            />
          </g>
        ))}
        <rect x={3} y={29} width={w - 6} height={14} rx={2} fill={C.cover} strokeWidth={1.2} />
        <path d="M8 33V39M14 33V39M20 33V39" stroke={C.deep} strokeWidth={1.2} />
      </g>
    ),
  };
}

function railModules(platform: ControllerPlatform, modules: RevPiModuleId[]): Module[] {
  const family = plcFamily(platform);
  if (family === "plc") {
    return [powerSupply(true), plcCpu(), plcSignalModule(0), plcSignalModule(1)];
  }
  if (family === "revpi") {
    const expansion = modules.filter((m) => RAIL_MODULES.includes(m));
    const shown = expansion.length > 0 ? expansion : (["revpi_dio", "revpi_aio"] as RevPiModuleId[]);
    return [powerSupply(false), revPiBase(), ...shown.map((m, i) => revPiModule(m, i))];
  }
  return [powerSupply(false), raspberryPiBoard(), relayBoard()];
}

export function PlcGlyph({
  platform,
  modules = [],
}: {
  platform: ControllerPlatform;
  modules?: RevPiModuleId[];
}) {
  const items = railModules(platform, modules);
  const total = items.reduce((sum, m) => sum + m.width, 0) + GAP * (items.length - 1);
  // Many expansion modules: shrink the rail assembly so it stays in the cabinet.
  const fit = Math.min(1, RAIL_SPAN / total);
  let cursor = -total / 2;
  const placed = items.map((m) => {
    const x = cursor;
    cursor += m.width + GAP;
    return m.draw(x);
  });
  const { left, right, top, bottom } = PLC_PLATE;
  const ductW = right - left - 14;
  const slots = Array.from({ length: 16 }, (_, i) => left + 14 + i * 13);
  return (
    <g stroke={C.line} strokeWidth={2} strokeLinejoin="round">
      <rect
        x={left}
        y={top}
        width={right - left}
        height={bottom - top}
        rx={8}
        fill={C.plate}
      />
      <rect
        x={left + 5}
        y={top + 5}
        width={right - left - 10}
        height={bottom - top - 10}
        rx={5}
        fill="none"
        stroke={C.core}
        strokeWidth={1.5}
      />
      <rect x={left + 7} y={top + 8} width={ductW} height={17} rx={2} fill={C.duct} />
      <path
        d={slots.map((sx) => `M${sx} ${top + 17}V${top + 25}`).join("")}
        stroke={C.dark}
        strokeWidth={1.4}
      />
      <rect x={left + 7} y={bottom - 25} width={ductW} height={17} rx={2} fill={C.duct} />
      <path
        d={slots.map((sx) => `M${sx} ${bottom - 25}V${bottom - 17}`).join("")}
        stroke={C.dark}
        strokeWidth={1.4}
      />
      <rect x={left + 6} y={-5} width={right - left - 12} height={10} rx={1.5} fill={C.core} />
      {Array.from({ length: 11 }, (_, i) => (
        <rect
          key={i}
          x={left + 12 + i * 19.6}
          y={-1.7}
          width={9}
          height={3.4}
          rx={1.2}
          fill={C.dark}
          stroke="none"
        />
      ))}
      <g transform={fit < 1 ? `scale(${fit})` : undefined}>{placed}</g>
    </g>
  );
}

/** Library tile preview of the PLC cabinet. */
export function PlcLibraryPreview({
  platform,
  height,
}: {
  platform: ControllerPlatform;
  height: number;
}) {
  const vb = { x: PLC_PLATE.left - 4, y: PLC_PLATE.top - 4, w: 232, h: 176 };
  return (
    <svg
      width={(height * vb.w) / vb.h}
      height={height}
      viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
      aria-hidden="true"
    >
      <PlcGlyph platform={platform} />
    </svg>
  );
}
