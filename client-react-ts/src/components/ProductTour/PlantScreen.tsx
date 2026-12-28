import "./PlantScreen.css";
import { Bar } from "./screens";

/**
 * Plant view of TEST PLANT 1 drawn at 680 × 400, nothing selected: the
 * canvas with the units the way the web app draws them, without tag plates.
 * A static picture; the canvas itself is never mounted on the landing page.
 *
 * Feed: water source → control valve → two analysers → float switch → lid.
 * Utilities: compressor (air), heat exchanger skid (jacket), dosing skid.
 * Outlet: four analysers → valve → membrane cell; permeate → valve → drain,
 * retentate → temperature sensor → valve → drain.
 */

/** Reactor shell: centre x, top, width, height. */
const R = { cx: 232, top: 96, w: 88, h: 128 };
const RADIUS = R.w / 2;
/** Height of the top dome at x. */
const domeY = (x: number) =>
  R.top + RADIUS - Math.sqrt(RADIUS * RADIUS - (x - R.cx) ** 2);

const FEED_Y = 26;
const OUT_Y = 248;
const RET_Y = 176;
const JACKET_Y = 160;
const AIR_X = 196;
const FEED_X = 246;
const DOSE_X = 268;
const MEMBRANE_X = 446;
const VALVE_X = 522;
const DRAIN_X = 602;

function Pipe({ d, thin = false }: { d: string; thin?: boolean }) {
  return (
    <g className={`psk-pipe${thin ? " psk-pipe--thin" : ""}`}>
      <path className="psk-pipe__edge" d={d} />
      <path className="psk-pipe__body" d={d} />
      <path className="psk-pipe__shine" d={d} />
    </g>
  );
}

/** A flange across a pipe at (x, y). */
function Flange({
  x,
  y,
  vertical = false,
}: {
  x: number;
  y: number;
  vertical?: boolean;
}) {
  return vertical ? (
    <rect
      className="psk-flange"
      x={x - 5}
      y={y - 1.5}
      width={10}
      height={3}
      rx={0.8}
    />
  ) : (
    <rect
      className="psk-flange"
      x={x - 1.5}
      y={y - 5}
      width={3}
      height={10}
      rx={0.8}
    />
  );
}

function TransmitterHead({ x, top }: { x: number; top: number }) {
  return (
    <>
      <rect
        className="psk-tx__head"
        x={x - 4}
        y={top}
        width={8}
        height={7.6}
        rx={1.5}
      />
      <rect
        className="psk-tx__screen"
        x={x - 2.6}
        y={top + 1.6}
        width={5.2}
        height={2.8}
        rx={0.5}
      />
    </>
  );
}

/** Yellow analyser on top of a horizontal pipe. */
function Transmitter({ x, y }: { x: number; y: number }) {
  return (
    <g className="psk-tx">
      <rect
        className="psk-tx__boss"
        x={x - 2.6}
        y={y - 4.6}
        width={5.2}
        height={2}
        rx={0.6}
      />
      <rect
        className="psk-tx__stem"
        x={x - 1.1}
        y={y - 9.6}
        width={2.2}
        height={5.4}
      />
      <TransmitterHead x={x} top={y - 17} />
    </g>
  );
}

/** Probe on the reactor lid: transmitter head over a dip tube. */
function LidProbe({ x, depth }: { x: number; depth: number }) {
  const base = domeY(x);
  return (
    <g className="psk-tx">
      <line className="psk-dip" x1={x} y1={base} x2={x} y2={base + depth} />
      <rect
        className="psk-tx__stem"
        x={x - 1.1}
        y={base - 10}
        width={2.2}
        height={10}
      />
      <TransmitterHead x={x} top={base - 17.6} />
    </g>
  );
}

/** Control valve on a horizontal pipe: body, bonnet and positioner with display. */
function Valve({ x, y }: { x: number; y: number }) {
  return (
    <g className="psk-valve">
      <Flange x={x - 10} y={y} />
      <Flange x={x + 10} y={y} />
      <path
        className="psk-valve__body"
        d={`M${x - 8} ${y - 5.5} L${x} ${y} L${x - 8} ${y + 5.5} Z M${x + 8} ${y - 5.5} L${x} ${y} L${x + 8} ${y + 5.5} Z`}
      />
      <circle className="psk-valve__hub" cx={x} cy={y} r={2} />
      <rect
        className="psk-valve__bonnet"
        x={x - 2.2}
        y={y - 10}
        width={4.4}
        height={5.4}
      />
      <rect
        className="psk-valve__head"
        x={x - 7}
        y={y - 22.5}
        width={14}
        height={12.6}
        rx={2}
      />
      <rect
        className="psk-valve__lcd"
        x={x - 4.8}
        y={y - 20.3}
        width={9.6}
        height={5.4}
        rx={0.9}
      />
      <rect
        className="psk-valve__digits"
        x={x - 3.5}
        y={y - 18.6}
        width={5.6}
        height={1.4}
        rx={0.4}
      />
      <circle className="psk-valve__knob" cx={x + 7.6} cy={y - 16.2} r={1.25} />
    </g>
  );
}

function Reactor() {
  const level = 0.62;
  const inner = { x: R.cx - RADIUS + 4, y: R.top + 4, w: R.w - 8, h: R.h - 8 };
  const waterTop = inner.y + inner.h * (1 - level);
  const bottom = inner.y + inner.h;
  return (
    <g className="psk-reactor">
      <defs>
        <clipPath id="psk-vessel">
          <rect
            x={inner.x}
            y={inner.y}
            width={inner.w}
            height={inner.h}
            rx={RADIUS - 4}
          />
        </clipPath>
        <linearGradient id="psk-water" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#5fe2ea" />
          <stop offset="1" stopColor="#3b97e0" />
        </linearGradient>
      </defs>
      <rect
        className="psk-shell"
        x={R.cx - RADIUS}
        y={R.top}
        width={R.w}
        height={R.h}
        rx={RADIUS}
      />
      <g clipPath="url(#psk-vessel)">
        <rect
          className="psk-headspace"
          x={inner.x}
          y={inner.y}
          width={inner.w}
          height={inner.h}
        />
        <rect
          x={inner.x}
          y={waterTop}
          width={inner.w}
          height={bottom - waterTop}
          fill="url(#psk-water)"
        />
        <rect
          className="psk-surface"
          x={inner.x}
          y={waterTop}
          width={inner.w}
          height={2.4}
        />
        <line
          className="psk-baffle"
          x1={R.cx - 36}
          y1={R.top + 18}
          x2={R.cx - 36}
          y2={bottom - 10}
        />
        <line
          className="psk-baffle"
          x1={R.cx + 36}
          y1={R.top + 18}
          x2={R.cx + 36}
          y2={bottom - 10}
        />
        <line
          className="psk-sparger"
          x1={R.cx - 26}
          y1={bottom - 8}
          x2={R.cx + 26}
          y2={bottom - 8}
        />
      </g>
      <line
        className="psk-shaft"
        x1={R.cx}
        y1={R.top}
        x2={R.cx}
        y2={bottom - 14}
      />
      {[bottom - 44, bottom - 23].map((y) => (
        <g key={y} className="psk-impeller">
          <rect x={R.cx - 16} y={y} width={14} height={6} rx={1} />
          <rect x={R.cx + 2} y={y} width={14} height={6} rx={1} />
          <rect
            className="psk-impeller__hub"
            x={R.cx - 2.6}
            y={y + 1.3}
            width={5.2}
            height={3.4}
            rx={1}
          />
        </g>
      ))}
      {/* Agitator drive */}
      <rect
        className="psk-plate"
        x={R.cx - 9}
        y={R.top - 2}
        width={18}
        height={3.6}
        rx={1}
      />
      <rect
        className="psk-gearbox"
        x={R.cx - 6}
        y={R.top - 15}
        width={12}
        height={13.5}
        rx={1.8}
      />
      <rect
        className="psk-motor"
        x={R.cx - 5}
        y={R.top - 34}
        width={10}
        height={19.5}
        rx={2.6}
      />
      {[-2.8, -0.9, 1, 2.9].map((dx) => (
        <line
          key={dx}
          className="psk-fin"
          x1={R.cx + dx}
          y1={R.top - 30.5}
          x2={R.cx + dx}
          y2={R.top - 18}
        />
      ))}
      <rect
        className="psk-fancap"
        x={R.cx - 4}
        y={R.top - 37.6}
        width={8}
        height={4}
        rx={1.6}
      />
      <LidProbe x={207} depth={46} />
      <LidProbe x={218} depth={74} />
      <LidProbe x={257} depth={58} />
    </g>
  );
}

function WaterSource() {
  return (
    <g className="psk-unit">
      <ellipse className="psk-shadow" cx={49} cy={46} rx={15} ry={2.4} />
      <rect className="psk-base" x={37} y={42} width={24} height={4} rx={1.2} />
      <rect
        className="psk-steel"
        x={40}
        y={11}
        width={18}
        height={31}
        rx={4.5}
      />
      <defs>
        <linearGradient id="psk-source" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#7fdcf0" />
          <stop offset="1" stopColor="#3b97e0" />
        </linearGradient>
      </defs>
      <rect
        className="psk-window"
        x={44}
        y={16}
        width={10}
        height={21}
        rx={2}
      />
      <rect
        x={44.8}
        y={22}
        width={8.4}
        height={14.2}
        rx={1.5}
        fill="url(#psk-source)"
      />
      <rect className="psk-nozzle" x={57} y={23} width={5} height={6} rx={1} />
    </g>
  );
}

function Compressor() {
  return (
    <g className="psk-unit" transform="translate(-6 0)">
      <ellipse className="psk-shadow" cx={68} cy={331} rx={40} ry={3.2} />
      <rect
        className="psk-base"
        x={30}
        y={325}
        width={76}
        height={5}
        rx={1.5}
      />
      <rect
        className="psk-steel"
        x={34}
        y={303}
        width={58}
        height={22}
        rx={11}
      />
      <line className="psk-seam" x1={45} y1={303.5} x2={45} y2={324.5} />
      <line className="psk-seam" x1={81} y1={303.5} x2={81} y2={324.5} />
      <rect
        className="psk-motor"
        x={39}
        y={287}
        width={22}
        height={16}
        rx={3}
      />
      {[43, 46, 49, 52, 55].map((x) => (
        <line key={x} className="psk-fin" x1={x} y1={290} x2={x} y2={300} />
      ))}
      <rect className="psk-guard" x={61} y={289} width={6} height={14} rx={1} />
      <rect
        className="psk-gearbox"
        x={67}
        y={285}
        width={16}
        height={18}
        rx={1.5}
      />
      {[288.5, 291.5, 294.5, 297.5, 300.5].map((y) => (
        <line key={y} className="psk-fin" x1={68.5} y1={y} x2={81.5} y2={y} />
      ))}
      <circle className="psk-gauge" cx={96} cy={297} r={5.6} />
      <line className="psk-needle" x1={96} y1={297} x2={98.8} y2={294.2} />
      <rect
        className="psk-nozzle"
        x={92}
        y={311}
        width={12}
        height={6}
        rx={1}
      />
    </g>
  );
}

function HeatExchanger() {
  return (
    <g className="psk-unit" transform="translate(-100 0)">
      <ellipse className="psk-shadow" cx={332} cy={331} rx={42} ry={3.2} />
      <rect
        className="psk-base"
        x={292}
        y={325}
        width={80}
        height={5}
        rx={1.5}
      />
      <rect
        className="psk-motor"
        x={298}
        y={300}
        width={20}
        height={16}
        rx={3}
      />
      {[302, 305, 308, 311, 314].map((x) => (
        <line key={x} className="psk-fin" x1={x} y1={303} x2={x} y2={313} />
      ))}
      <rect
        className="psk-plate"
        x={300}
        y={316}
        width={16}
        height={9}
        rx={1}
      />
      <circle className="psk-volute" cx={327} cy={311} r={8.6} />
      <circle className="psk-volute__eye" cx={327} cy={311} r={3.2} />
      <rect
        className="psk-steel"
        x={340}
        y={289}
        width={26}
        height={36}
        rx={2.5}
      />
      {[344, 347.5, 351, 354.5, 358, 361.5].map((x) => (
        <line key={x} className="psk-plates" x1={x} y1={293} x2={x} y2={321} />
      ))}
      <rect className="psk-bar" x={338} y={292} width={30} height={3} rx={1} />
      <rect className="psk-bar" x={338} y={319} width={30} height={3} rx={1} />
    </g>
  );
}

function DosingSkid() {
  return (
    <g className="psk-unit" transform="translate(-120 0)">
      <ellipse className="psk-shadow" cx={458} cy={331} rx={34} ry={3.2} />
      <rect
        className="psk-base"
        x={426}
        y={325}
        width={64}
        height={5}
        rx={1.5}
      />
      <rect className="psk-post" x={427} y={292} width={2.5} height={33} />
      <rect className="psk-post" x={467} y={292} width={2.5} height={33} />
      <rect className="psk-post" x={427} y={292} width={42.5} height={2.5} />
      {[
        { x: 432, tone: "acid" },
        { x: 450, tone: "base" },
      ].map((bottle) => (
        <g key={bottle.x} className={`psk-bottle psk-bottle--${bottle.tone}`}>
          <rect
            className="psk-bottle__glass"
            x={bottle.x}
            y={298}
            width={14}
            height={27}
            rx={3.5}
          />
          <rect
            className="psk-bottle__liquid"
            x={bottle.x + 1.2}
            y={307}
            width={11.6}
            height={16.6}
            rx={2.4}
          />
          <rect
            className="psk-bottle__cap"
            x={bottle.x + 3.5}
            y={294.5}
            width={7}
            height={4.5}
            rx={1}
          />
        </g>
      ))}
      <path
        className="psk-tube"
        d="M442.5 295 Q442.5 288 452 288 Q476 288 476 303.5"
      />
      <path
        className="psk-tube"
        d="M460.5 295 Q460.5 291 466 291 Q473 291 473 303.5"
      />
      <circle className="psk-volute" cx={478} cy={312} r={8.6} />
      <circle className="psk-volute__eye" cx={478} cy={312} r={3.4} />
      <rect
        className="psk-nozzle"
        x={484}
        y={309.5}
        width={5}
        height={5}
        rx={1}
      />
    </g>
  );
}

/** Membrane cell on the outlet: housing, filter core, retentate port on top. */
function MembraneCell() {
  const x = MEMBRANE_X;
  return (
    <g className="psk-unit">
      <defs>
        <linearGradient id="psk-core" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#7fdcf0" />
          <stop offset="1" stopColor="#3b97e0" />
        </linearGradient>
      </defs>
      <rect
        className="psk-steel"
        x={x - 13}
        y={OUT_Y - 17}
        width={26}
        height={33}
        rx={3}
      />
      <rect
        x={x - 8}
        y={OUT_Y - 12}
        width={16}
        height={23}
        rx={2}
        fill="url(#psk-core)"
      />
      {[-4.5, -1.5, 1.5, 4.5].map((dx) => (
        <line
          key={dx}
          className="psk-membrane"
          x1={x + dx}
          y1={OUT_Y - 10}
          x2={x + dx}
          y2={OUT_Y + 9}
        />
      ))}
      <rect
        className="psk-bar"
        x={x - 15}
        y={OUT_Y - 19}
        width={30}
        height={3.4}
        rx={1}
      />
      <rect
        className="psk-bar"
        x={x - 15}
        y={OUT_Y + 14}
        width={30}
        height={3.4}
        rx={1}
      />
      <g className="psk-tx">
        <rect
          className="psk-tx__stem"
          x={x + 9.9}
          y={OUT_Y - 24}
          width={2.2}
          height={5}
        />
        <TransmitterHead x={x + 11} top={OUT_Y - 31} />
      </g>
    </g>
  );
}

/** Drain: the pipe turns down into a funnel over a floor grate. */
function Drain({ y }: { y: number }) {
  const x = DRAIN_X;
  return (
    <g className="psk-unit">
      <path
        className="psk-funnel"
        d={`M${x - 8} ${y + 14} H${x + 8} L${x + 4} ${y + 20} H${x - 4} Z`}
      />
      <rect
        className="psk-grate"
        x={x - 9}
        y={y + 21}
        width={18}
        height={2.6}
        rx={1}
      />
      <line
        className="psk-fin"
        x1={x - 5}
        y1={y + 21.3}
        x2={x - 5}
        y2={y + 23.3}
      />
      <line className="psk-fin" x1={x} y1={y + 21.3} x2={x} y2={y + 23.3} />
      <line
        className="psk-fin"
        x1={x + 5}
        y1={y + 21.3}
        x2={x + 5}
        y2={y + 23.3}
      />
    </g>
  );
}

function Drawing() {
  const toDome = (x: number) => domeY(x) + 2;
  return (
    <svg className="psk-drawing" viewBox="0 0 664 340" aria-hidden="true">
      <g transform="translate(14 0)">
        {/* Jacket loop to the heat exchanger skid */}
        <Pipe
          d={`M196 318 H180 Q172 318 172 310 V${JACKET_Y + 8} Q172 ${JACKET_Y} 180 ${JACKET_Y} H${R.cx - RADIUS + 2}`}
        />
        <Pipe
          d={`M${R.cx + RADIUS - 2} ${JACKET_Y} H284 Q292 ${JACKET_Y} 292 ${JACKET_Y + 8} V310 Q292 318 284 318 H268`}
        />
        {/* Air from the compressor into the lid */}
        <Pipe
          d={`M98 314 H136 Q144 314 144 306 V92 Q144 84 152 84 H${AIR_X - 8} Q${AIR_X} 84 ${AIR_X} 92 V${toDome(AIR_X)}`}
        />
        {/* Feed from the water source */}
        <Pipe
          d={`M60 ${FEED_Y} H${FEED_X - 8} Q${FEED_X} ${FEED_Y} ${FEED_X} ${FEED_Y + 8} V${toDome(FEED_X)}`}
        />
        {/* Dosing line from the skid */}
        <Pipe
          thin
          d={`M368 312 H370 Q376 312 376 306 V76 Q376 70 370 70 H${DOSE_X + 6} Q${DOSE_X} 70 ${DOSE_X} 76 V${toDome(DOSE_X)}`}
        />
        <Reactor />
        {/* Outlet to the membrane cell, permeate to the lower drain */}
        <Pipe
          d={`M${R.cx} ${R.top + R.h - 2} V${OUT_Y - 8} Q${R.cx} ${OUT_Y} ${R.cx + 8} ${OUT_Y} H${DRAIN_X - 8} Q${DRAIN_X} ${OUT_Y} ${DRAIN_X} ${OUT_Y + 8} V${OUT_Y + 15}`}
        />
        {/* Retentate to the upper drain */}
        <Pipe
          d={`M${MEMBRANE_X} ${OUT_Y - 19} V${RET_Y + 8} Q${MEMBRANE_X} ${RET_Y} ${MEMBRANE_X + 8} ${RET_Y} H${DRAIN_X - 8} Q${DRAIN_X} ${RET_Y} ${DRAIN_X} ${RET_Y + 8} V${RET_Y + 15}`}
        />
        <Flange x={R.cx} y={R.top + R.h + 3} vertical />
        <Flange x={AIR_X} y={domeY(AIR_X) - 3} vertical />
        <Flange x={FEED_X} y={domeY(FEED_X) - 3} vertical />
        <Flange x={DOSE_X} y={domeY(DOSE_X) - 3} vertical />
        <Flange x={R.cx - RADIUS - 3} y={JACKET_Y} />
        <Flange x={R.cx + RADIUS + 3} y={JACKET_Y} />
        <Flange x={DRAIN_X} y={OUT_Y + 11} vertical />
        <Flange x={DRAIN_X} y={RET_Y + 11} vertical />
        {/* Float switch on the inlet */}
        <g className="psk-tx">
          <rect
            className="psk-tx__stem"
            x={FEED_X + 3}
            y={61}
            width={4.6}
            height={2.2}
          />
          <rect
            className="psk-tx__head"
            x={FEED_X + 7.2}
            y={58.2}
            width={7.6}
            height={8}
            rx={1.5}
          />
          <rect
            className="psk-tx__screen"
            x={FEED_X + 8.8}
            y={59.8}
            width={4.4}
            height={2.8}
            rx={0.5}
          />
        </g>
        <WaterSource />
        <Compressor />
        <HeatExchanger />
        <DosingSkid />
        <MembraneCell />
        <Drain y={OUT_Y} />
        <Drain y={RET_Y} />
        <Valve x={110} y={FEED_Y} />
        <Transmitter x={150} y={FEED_Y} />
        <Transmitter x={176} y={FEED_Y} />
        {[262, 314, 336, 358].map((x) => (
          <Transmitter key={x} x={x} y={OUT_Y} />
        ))}
        <Valve x={402} y={OUT_Y} />
        <Valve x={VALVE_X} y={OUT_Y} />
        <Transmitter x={478} y={RET_Y} />
        <Valve x={VALVE_X} y={RET_Y} />
      </g>
    </svg>
  );
}

function HeaderIcon({ kind }: { kind: "help" | "edit" | "dock" }) {
  return (
    <span
      className={`tsk-round psk-icon${kind === "dock" ? " tsk-round--accent" : ""}`}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        {kind === "help" ? (
          <>
            <circle cx={8} cy={8} r={5.6} />
            <path d="M6.4 6.6 Q6.4 5 8 5 Q9.6 5 9.6 6.4 Q9.6 7.4 8 8 V9" />
            <circle className="psk-icon__dot" cx={8} cy={11} r={0.7} />
          </>
        ) : null}
        {kind === "edit" ? (
          <>
            <rect x={2.4} y={5} width={11.2} height={4.6} rx={0.8} />
            <path d="M4.6 5 L7 9.6 M8.2 5 L10.6 9.6 M11.8 5 L13.4 8" />
            <path d="M4.2 9.6 V13 M11.8 9.6 V13 M3 13 H5.4 M10.6 13 H13" />
          </>
        ) : null}
        {kind === "dock" ? (
          <>
            <rect x={2.4} y={3} width={11.2} height={10} rx={1.6} />
            <path d="M6.4 3 V13 M8.6 6 H11.6 M8.6 8 H11.6 M8.6 10 H10.6" />
          </>
        ) : null}
      </svg>
    </span>
  );
}

export function PlantScreen() {
  return (
    <div className="tsk psk">
      <div className="tsk-head">
        <Bar px={70} tone="dark" />
        <span className="tsk-head__tools">
          <HeaderIcon kind="help" />
          <HeaderIcon kind="edit" />
          <HeaderIcon kind="dock" />
        </span>
      </div>
      <div className="psk-canvas">
        <Drawing />
      </div>
    </div>
  );
}
