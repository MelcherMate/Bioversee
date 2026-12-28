import {
  AIO1,
  AIO2,
  ANTENNA_X,
  CAB,
  CAB_DY,
  CAB_FLOOR,
  CAVITY,
  CONNECT,
  DIO,
  DOOR,
  ENTRY,
  PLATE,
  PLINTH,
  PSU,
  RAIL1,
} from "./layout";

/* Interior layout (y of ducts and rails). */
const DUCT_TOP = { y: 219, h: 10 };
const DUCT_A = { y: 306, h: 12 };
const DUCT_B = { y: 382, h: 12 };
const DUCT_LOW = { y: 452, h: 12 };
const DUCT_X0 = PLATE.x + 4;
const DUCT_X1 = 567;
const VDUCT = { x: 567, w: 10 };
const RAIL2 = { y: 350, top: 326, h: 48 };
/** The 24 V supply sits on rail 2, where the service socket used to be. */
const PSU_Y = 324;
const RAIL3 = { y: 422, top: 400, h: 44 };
const RAIL_X0 = PLATE.x + 4;
const RAIL_X1 = 563;

type Pt = [number, number];
const pts = (list: Pt[]) =>
  list.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join(" ");

function Wire({ d, tone }: { d: string; tone: string }) {
  return (
    <>
      <path className={`ev-wire ev-wire--${tone}`} d={d} />
      {tone === "pe" ? <path className="ev-wire ev-wire--pe-stripe" d={d} /> : null}
    </>
  );
}

/** Slotted wiring duct: body, cover and the slots along both long edges. */
function Duct({
  x,
  y,
  w,
  h,
  vertical = false,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  vertical?: boolean;
}) {
  const slots: string[] = [];
  if (vertical) {
    for (let sy = y + 3; sy < y + h - 1; sy += 4) {
      slots.push(`M${x} ${sy} h2 M${x + w - 2} ${sy} h2`);
    }
  } else {
    for (let sx = x + 3; sx < x + w - 1; sx += 4) {
      slots.push(`M${sx} ${y} v2 M${sx} ${y + h - 2} v2`);
    }
  }
  return (
    <g className="ev-duct">
      <rect className="ev-duct__body" x={x} y={y} width={w} height={h} rx={0.8} />
      <rect
        className="ev-duct__cover"
        x={vertical ? x + 2 : x}
        y={vertical ? y : y + 2}
        width={vertical ? w - 4 : w}
        height={vertical ? h : h - 4}
      />
      <path className="ev-duct__slots" d={slots.join(" ")} />
    </g>
  );
}

/** Top-hat DIN rail with its oblong mounting slots. */
function Rail({ y }: { y: number }) {
  const slots = [];
  for (let sx = RAIL_X0 + 5; sx < RAIL_X1 - 8; sx += 12) {
    slots.push(
      <rect key={sx} className="ev-rail__slot" x={sx} y={y - 1.2} width={6} height={2.4} rx={1.2} />,
    );
  }
  return (
    <g className="ev-rail">
      <rect className="ev-rail__body" x={RAIL_X0} y={y - 4} width={RAIL_X1 - RAIL_X0} height={8} rx={0.6} />
      <line className="ev-rail__lip" x1={RAIL_X0} y1={y - 2.4} x2={RAIL_X1} y2={y - 2.4} />
      <line className="ev-rail__lip" x1={RAIL_X0} y1={y + 2.4} x2={RAIL_X1} y2={y + 2.4} />
      {slots}
    </g>
  );
}

function EndStop({ x, top, h }: { x: number; top: number; h: number }) {
  return (
    <rect className="ev-endstop" x={x} y={top + h / 2 - 8} width={3.4} height={16} rx={0.8} />
  );
}

function Screw({ cx, cy, r = 1.5 }: { cx: number; cy: number; r?: number }) {
  return (
    <g className="ev-screw">
      <circle cx={cx} cy={cy} r={r} />
      <line x1={cx - r * 0.6} y1={cy} x2={cx + r * 0.6} y2={cy} />
    </g>
  );
}

/** RevPi I/O module: status LEDs over the black front connector. */
function IoModule({
  x,
  w,
  ioLed,
}: {
  x: number;
  w: number;
  ioLed: string;
}) {
  const y = RAIL1.top;
  const openings = [];
  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 2; col++) {
      openings.push(
        <rect
          key={`${row}-${col}`}
          className="ev-mod__opening"
          x={x + 5.6 + col * 6.6}
          y={y + 14.6 + row * 5}
          width={4.2}
          height={2.6}
          rx={0.5}
        />,
      );
    }
  }
  return (
    <g className="ev-mod">
      <rect className="ev-mod__body" x={x} y={y} width={w} height={RAIL1.h} rx={2.2} />
      <rect className="ev-mod__cap" x={x + 1.5} y={y + 1.5} width={w - 3} height={4} rx={1} />
      <rect className="ev-led ev-led--on" x={x + 3.6} y={y + 7} width={3.6} height={2.4} rx={0.6} />
      <rect className={`ev-led ${ioLed}`} x={x + 9.2} y={y + 7} width={3.6} height={2.4} rx={0.6} />
      <rect className="ev-led" x={x + 14.8} y={y + 7} width={3.6} height={2.4} rx={0.6} />
      <rect className="ev-mod__plug" x={x + 3} y={y + 11.5} width={w - 6} height={34} rx={1.5} />
      {openings}
      <rect className="ev-mod__label" x={x + 3} y={y + 47} width={w - 6} height={3} rx={0.6} />
    </g>
  );
}

/** RevPi Connect: power plug on top, LEDs, USB, two Ethernet ports, antenna socket. */
function Connect() {
  const { x, w } = CONNECT;
  const y = RAIL1.top;
  return (
    <g className="ev-mod">
      <rect className="ev-mod__body" x={x} y={y} width={w} height={RAIL1.h} rx={2.4} />
      <rect className="ev-mod__cap" x={x + 1.5} y={y + 1.5} width={w - 3} height={4} rx={1} />
      <rect className="ev-plug" x={x + 4} y={y - 3} width={16} height={6.4} rx={1.2} />
      {[0, 1, 2, 3].map((i) => (
        <circle key={i} className="ev-plug__screw" cx={x + 6.4 + i * 3.7} cy={y + 0.2} r={1.1} />
      ))}
      <circle className="ev-led-dot ev-led--on" cx={x + 6} cy={y + 10} r={1.5} />
      <circle className="ev-led-dot ev-led--net" cx={x + 6} cy={y + 15} r={1.5} />
      <circle className="ev-led-dot ev-led--on" cx={x + 6} cy={y + 20} r={1.5} />
      <rect className="ev-usb" x={x + 12} y={y + 9} width={11} height={4.4} rx={0.8} />
      <rect className="ev-usb" x={x + 12} y={y + 16} width={11} height={4.4} rx={0.8} />
      <rect className="ev-usb__tongue" x={x + 13.5} y={y + 10.4} width={8} height={1.4} />
      <rect className="ev-usb__tongue" x={x + 13.5} y={y + 17.4} width={8} height={1.4} />
      <rect className="ev-sma" x={x + w - 8.5} y={y + 1.5} width={5} height={5} rx={0.8} />
      <circle className="ev-sma__pin" cx={x + w - 6} cy={y + 4} r={1} />
      {[x + 4.5, x + 23].map((px) => (
        <g key={px}>
          <rect className="ev-rj45" x={px} y={y + 26} width={16.5} height={15} rx={1.2} />
          <rect className="ev-rj45__tab" x={px + 5.5} y={y + 37.5} width={5.5} height={3.5} />
          <line className="ev-rj45__pins" x1={px + 3} y1={y + 29} x2={px + 13.5} y2={y + 29} />
          <rect className="ev-rj45__led" x={px + 1.2} y={y + 27.2} width={2} height={1.6} />
        </g>
      ))}
      <rect className="ev-mod__label" x={x + 4} y={y + 45} width={w - 8} height={4} rx={0.8} />
    </g>
  );
}

/** 24 V DC power supply: vents, terminals, DC OK lamp and trimmer. */
function PowerSupply({ y }: { y: number }) {
  const { x, w } = PSU;
  const vents = [];
  for (let i = 0; i < 5; i++) {
    vents.push(
      <rect key={i} className="ev-vent" x={x + 4} y={y + 3.5 + i * 2.2} width={w - 8} height={1.1} rx={0.55} />,
    );
  }
  return (
    <g className="ev-psu">
      <rect className="ev-psu__body" x={x} y={y} width={w} height={RAIL1.h} rx={2} />
      {vents}
      <rect className="ev-term-strip" x={x + 3} y={y + 15} width={w - 6} height={6} rx={1} />
      {[0, 1, 2].map((i) => (
        <Screw key={i} cx={x + 7 + i * 8} cy={y + 18} r={1.6} />
      ))}
      <rect className="ev-psu__face" x={x + 3} y={y + 24} width={w - 6} height={13} rx={1} />
      <circle className="ev-led-dot ev-led--on" cx={x + 8} cy={y + 28.5} r={1.4} />
      <rect className="ev-psu__bar" x={x + 11.5} y={y + 27.8} width={10} height={1.4} rx={0.7} />
      <circle className="ev-trim" cx={x + 8} cy={y + 33.4} r={2} />
      <line className="ev-trim__slot" x1={x + 6.8} y1={y + 32.2} x2={x + 9.2} y2={y + 34.6} />
      <rect className="ev-term-strip" x={x + 3} y={y + 40} width={w - 6} height={6} rx={1} />
      {[0, 1, 2].map((i) => (
        <Screw key={i} cx={x + 7 + i * 8} cy={y + 43} r={1.6} />
      ))}
    </g>
  );
}

/** Miniature circuit breaker. */
function Breaker({ x }: { x: number }) {
  const y = RAIL2.top + 2;
  const w = 12;
  return (
    <g className="ev-mcb">
      <rect className="ev-mcb__body" x={x} y={y} width={w} height={44} rx={1.4} />
      <rect className="ev-term-hole" x={x + 2.5} y={y + 2.5} width={7} height={5} rx={0.8} />
      <Screw cx={x + 6} cy={y + 5} r={1.4} />
      <rect className="ev-mcb__face" x={x + 1.5} y={y + 11} width={w - 3} height={22} rx={1} />
      <rect className="ev-mcb__recess" x={x + 3.5} y={y + 14} width={5} height={12} rx={0.8} />
      <rect className="ev-mcb__lever" x={x + 4.2} y={y + 14.6} width={3.6} height={6.4} rx={0.8} />
      <rect className="ev-mcb__flag" x={x + 4} y={y + 28} width={4} height={2.2} rx={0.4} />
      <rect className="ev-term-hole" x={x + 2.5} y={y + 36.5} width={7} height={5} rx={0.8} />
      <Screw cx={x + 6} cy={y + 39} r={1.4} />
    </g>
  );
}

/** Contactor with its armature indicator. */
function Contactor({ x }: { x: number }) {
  const y = RAIL2.top;
  const w = 26;
  return (
    <g className="ev-contactor">
      <rect className="ev-contactor__body" x={x} y={y} width={w} height={RAIL2.h} rx={1.8} />
      {[0, 1, 2].map((i) => (
        <Screw key={`t${i}`} cx={x + 6 + i * 7} cy={y + 5} r={1.5} />
      ))}
      <rect className="ev-contactor__block" x={x + 4} y={y + 11} width={w - 8} height={24} rx={1.6} />
      <rect className="ev-contactor__window" x={x + 9} y={y + 15} width={8} height={5} rx={0.8} />
      <rect className="ev-contactor__flag" x={x + 10} y={y + 16} width={6} height={3} rx={0.5} />
      <rect className="ev-contactor__plate" x={x + 7} y={y + 25} width={12} height={6} rx={0.6} />
      <Screw cx={x + 4} cy={y + 39} r={1.2} />
      <Screw cx={x + w - 4} cy={y + 39} r={1.2} />
      {[0, 1, 2].map((i) => (
        <Screw key={`b${i}`} cx={x + 6 + i * 7} cy={y + 43.5} r={1.5} />
      ))}
    </g>
  );
}

const TERMINAL_TONES = [
  "grey", "grey", "grey", "grey", "blue", "blue", "pe", "grey",
  "grey", "grey", "grey", "grey", "blue", "blue", "pe", "pe",
];

/** Terminal block row with end plates and end stops. */
function Terminals() {
  const x0 = 434;
  const w = 4.6;
  const y = RAIL3.top;
  return (
    <g className="ev-terms">
      {TERMINAL_TONES.map((tone, i) => {
        const x = x0 + i * w;
        return (
          <g key={i} className={`ev-term ev-term--${tone}`}>
            <rect className="ev-term__body" x={x} y={y} width={w} height={RAIL3.h} rx={0.6} />
            <circle className="ev-term__screw" cx={x + w / 2} cy={y + 5} r={1.25} />
            <rect className="ev-term__marker" x={x + 0.7} y={y + 19} width={w - 1.4} height={6} rx={0.3} />
            <circle className="ev-term__screw" cx={x + w / 2} cy={y + 39} r={1.25} />
          </g>
        );
      })}
      <rect
        className="ev-term__end"
        x={x0 + TERMINAL_TONES.length * w}
        y={y + 1}
        width={1.6}
        height={RAIL3.h - 2}
        rx={0.4}
      />
      <rect className="ev-term__bridge" x={x0 + 0.8} y={y + 10} width={w * 3 + 0.4} height={2} rx={0.6} />
      <rect className="ev-term__bridge" x={x0 + 8 * w + 0.8} y={y + 10} width={w * 3 + 0.4} height={2} rx={0.6} />
    </g>
  );
}

/** Cabinet thermostat with its dial. */
function Thermostat({ x }: { x: number }) {
  const y = RAIL3.top + 6;
  const w = 24;
  const cx = x + w / 2;
  const cy = y + 16;
  return (
    <g className="ev-thermo">
      <rect className="ev-thermo__body" x={x} y={y} width={w} height={32} rx={2} />
      <path className="ev-thermo__arc ev-thermo__arc--cold" d={`M${cx - 7} ${cy + 3} A7.4 7.4 0 0 1 ${cx} ${cy - 7.4}`} />
      <path className="ev-thermo__arc ev-thermo__arc--hot" d={`M${cx} ${cy - 7.4} A7.4 7.4 0 0 1 ${cx + 7} ${cy + 3}`} />
      <circle className="ev-thermo__dial" cx={cx} cy={cy} r={5.2} />
      <line className="ev-thermo__pointer" x1={cx} y1={cy} x2={cx + 2.8} y2={cy - 4.2} />
    </g>
  );
}

/** Rotary main isolator on its yellow plate. */
function Isolator() {
  const x = 432;
  const y = 474;
  const s = 30;
  const cx = x + s / 2;
  const cy = y + s / 2;
  return (
    <g className="ev-isolator">
      <rect className="ev-isolator__plate" x={x} y={y} width={s} height={s} rx={2.2} />
      <circle className="ev-isolator__ring" cx={cx} cy={cy} r={11} />
      <rect className="ev-isolator__handle" x={cx - 3.2} y={cy - 12} width={6.4} height={24} rx={2.4} />
      <circle className="ev-isolator__boss" cx={cx} cy={cy} r={3.6} />
      {[
        [x + 3, y + 3],
        [x + s - 3, y + 3],
        [x + 3, y + s - 3],
        [x + s - 3, y + s - 3],
      ].map(([sx, sy]) => (
        <circle key={`${sx}-${sy}`} className="ev-isolator__screw" cx={sx} cy={sy} r={1} />
      ))}
    </g>
  );
}

/** Earth (PE) busbar with its screws. */
function Busbar() {
  const x = 480;
  const y = 508;
  const w = 80;
  return (
    <g className="ev-busbar">
      <rect className="ev-busbar__stand" x={x + 2} y={y - 1} width={5} height={8} rx={0.8} />
      <rect className="ev-busbar__stand" x={x + w - 7} y={y - 1} width={5} height={8} rx={0.8} />
      <rect className="ev-busbar__bar" x={x} y={y} width={w} height={6} rx={1} />
      {[0, 1, 2, 3, 4, 5, 6].map((i) => (
        <circle key={i} className="ev-busbar__screw" cx={x + 11 + i * 9.6} cy={y + 3} r={1.4} />
      ))}
    </g>
  );
}

function CableGland({ cx, plug = false }: { cx: number; plug?: boolean }) {
  const y = CAVITY.y + CAVITY.h - 8;
  return (
    <g className="ev-gland-b">
      <rect className="ev-gland-b__nut" x={cx - 5} y={y + 1} width={10} height={5} rx={1} />
      <rect
        className={plug ? "ev-gland-b__plug" : "ev-gland-b__dome"}
        x={cx - 3.6}
        y={y - 1.6}
        width={7.2}
        height={3.6}
        rx={1.4}
      />
    </g>
  );
}

/** Mounting plate, ducts, rails and every device on them. */
export function CabinetInterior({ shadowFilter }: { shadowFilter: string }) {
  const topWireY = DUCT_TOP.y + DUCT_TOP.h - 1;
  const aY = DUCT_A.y + 1;
  const aBottom = DUCT_A.y + DUCT_A.h - 1;
  const bY = DUCT_B.y + 1;
  const bBottom = DUCT_B.y + DUCT_B.h - 1;
  const lowY = DUCT_LOW.y + 1;
  const lowBottom = DUCT_LOW.y + DUCT_LOW.h - 1;
  const r1 = RAIL1.top;
  const r2 = RAIL2.top;
  const r3 = RAIL3.top;
  return (
    <g className="ev-cab" transform={`translate(0 ${CAB_DY})`}>
      <ellipse
        className="ev-shadow"
        cx={CAB.x + CAB.w / 2 + 22}
        cy={CAB_FLOOR + 1}
        rx={CAB.w / 2 + 44}
        ry={6}
        filter={shadowFilter}
      />
      <rect className="ev-cab__cavity" x={CAVITY.x} y={CAVITY.y} width={CAVITY.w} height={CAVITY.h} />
      <rect className="ev-cab__plate" x={PLATE.x} y={PLATE.y} width={PLATE.w} height={PLATE.h} rx={1.2} />
      {[
        [PLATE.x + 3, PLATE.y + 3],
        [PLATE.x + PLATE.w - 3, PLATE.y + 3],
        [PLATE.x + 3, PLATE.y + PLATE.h - 3],
        [PLATE.x + PLATE.w - 3, PLATE.y + PLATE.h - 3],
      ].map(([bx, by]) => (
        <circle key={`${bx}-${by}`} className="ev-cab__bolt" cx={bx} cy={by} r={1.5} />
      ))}
      <rect
        className="ev-cab__glandplate"
        x={CAVITY.x}
        y={CAVITY.y + CAVITY.h - 8}
        width={CAVITY.w}
        height={8}
      />

      {/* Wires: each leaves a device and dives into the nearest duct. */}
      <g className="ev-wires">
        {[AIO1.x, DIO.x, AIO2.x].map((mx, i) => (
          <g key={mx}>
            <Wire tone="blue" d={pts([[mx + 7, r1 + 13], [mx + 7, topWireY]])} />
            <Wire tone={i === 1 ? "blue" : "red"} d={pts([[mx + 14, r1 + 13], [mx + 14, topWireY]])} />
          </g>
        ))}
        <Wire tone="red" d={pts([[CONNECT.x + 7.5, r1 - 1], [CONNECT.x + 7.5, topWireY]])} />
        <Wire tone="blue" d={pts([[CONNECT.x + 11.2, r1 - 1], [CONNECT.x + 11.2, topWireY]])} />
        <Wire tone="pe" d={pts([[CONNECT.x + 14.9, r1 - 1], [CONNECT.x + 14.9, topWireY]])} />
        <Wire tone="brown" d={pts([[PSU.x + 7, PSU_Y + 18], [PSU.x + 7, aBottom]])} />
        <Wire tone="blue" d={pts([[PSU.x + 15, PSU_Y + 18], [PSU.x + 15, aBottom]])} />
        <Wire tone="pe" d={pts([[PSU.x + 23, PSU_Y + 18], [PSU.x + 23, aBottom]])} />
        <Wire tone="red" d={pts([[PSU.x + 7, PSU_Y + 43], [PSU.x + 7, bY]])} />
        <Wire tone="blue" d={pts([[PSU.x + 15, PSU_Y + 43], [PSU.x + 15, bY]])} />
        {[430, 443, 456].map((bx, i) => (
          <g key={bx}>
            <Wire tone={i === 2 ? "blue" : "brown"} d={pts([[bx + 6, r2 + 7], [bx + 6, aBottom]])} />
            <Wire tone={i === 2 ? "blue" : "black"} d={pts([[bx + 6, r2 + 41], [bx + 6, bY]])} />
          </g>
        ))}
        {[0, 1, 2].map((i) => (
          <g key={i}>
            <Wire tone="black" d={pts([[482 + i * 7, r2 + 5], [482 + i * 7, aBottom]])} />
            <Wire tone="black" d={pts([[482 + i * 7, r2 + 43], [482 + i * 7, bY]])} />
          </g>
        ))}
        <Wire tone="blue" d={pts([[480, r2 + 39], [478, r2 + 39], [478, bY]])} />
        {TERMINAL_TONES.map((tone, i) => {
          const tx = 434 + i * 4.6 + 2.3;
          const top = tone === "pe" ? "pe" : tone === "blue" ? "blue" : i % 3 ? "black" : "brown";
          return (
            <g key={i}>
              <Wire tone={top} d={pts([[tx, r3 + 5], [tx, bBottom]])} />
              <Wire tone={top} d={pts([[tx, r3 + 39], [tx, lowY]])} />
            </g>
          );
        })}
        <Wire tone="brown" d={pts([[544, r3 + 8], [544, bBottom]])} />
        <Wire tone="blue" d={pts([[550, r3 + 8], [550, bBottom]])} />
        {[440, 447, 454].map((ix) => (
          <Wire key={ix} tone="brown" d={pts([[ix, 476], [ix, lowBottom]])} />
        ))}
        {[0, 2, 4, 6].map((i) => (
          <Wire key={i} tone="pe" d={pts([[491 + i * 9.6, 510], [491 + i * 9.6, lowBottom]])} />
        ))}
      </g>

      <Duct x={DUCT_X0} y={DUCT_TOP.y} w={VDUCT.x + VDUCT.w - DUCT_X0} h={DUCT_TOP.h} />
      <Duct x={DUCT_X0} y={DUCT_A.y} w={DUCT_X1 - DUCT_X0} h={DUCT_A.h} />
      <Duct x={DUCT_X0} y={DUCT_B.y} w={DUCT_X1 - DUCT_X0} h={DUCT_B.h} />
      <Duct x={DUCT_X0} y={DUCT_LOW.y} w={DUCT_X1 - DUCT_X0} h={DUCT_LOW.h} />
      <Duct
        x={VDUCT.x}
        y={DUCT_TOP.y + DUCT_TOP.h}
        w={VDUCT.w}
        h={PLATE.y + PLATE.h - 4 - (DUCT_TOP.y + DUCT_TOP.h)}
        vertical
      />

      <Rail y={RAIL1.y} />
      <Rail y={RAIL2.y} />
      <Rail y={RAIL3.y} />

      <EndStop x={AIO1.x - 4.4} top={RAIL1.top} h={RAIL1.h} />
      <IoModule x={AIO1.x} w={AIO1.w} ioLed="ev-led--ai1" />
      <IoModule x={DIO.x} w={DIO.w} ioLed="ev-led--dio" />
      <IoModule x={AIO2.x} w={AIO2.w} ioLed="ev-led--ai2" />
      <Connect />
      <EndStop x={CONNECT.x + CONNECT.w + 1} top={RAIL1.top} h={RAIL1.h} />

      <EndStop x={425.6} top={RAIL2.top} h={RAIL2.h} />
      <Breaker x={430} />
      <Breaker x={443} />
      <Breaker x={456} />
      <Contactor x={476} />
      <PowerSupply y={PSU_Y} />
      <Terminals />
      <Thermostat x={532} />
      <Isolator />
      <Busbar />
      <path className="ev-mains" d={`M447 ${CAVITY.y + CAVITY.h - 6} V 503`} />
      <CableGland cx={447} />
      <CableGland cx={500} plug />
      <CableGland cx={530} plug />
      {/* Antenna coax from the roof down to the controller. */}
      <path className="ev-coax" d={`M${ANTENNA_X} ${CAVITY.y} V ${RAIL1.top + 4}`} />
      <rect className="ev-sma" x={ANTENNA_X - 2.5} y={RAIL1.top + 1.5} width={5} height={5} rx={0.8} />
    </g>
  );
}

/** Point on the open door's inner face: u from the hinge (0) to the free edge (1). */
function doorPt(u: number, v: number): Pt {
  const hingeX = CAB.x + CAB.w;
  const top = CAB.y - u * DOOR.flare;
  const bottom = CAB.y + CAB.h + u * DOOR.flare;
  return [hingeX + u * DOOR.width, top + v * (bottom - top)];
}
const doorQuad = (u0: number, u1: number, v0: number, v1: number) =>
  `${pts([doorPt(u0, v0), doorPt(u1, v0), doorPt(u1, v1), doorPt(u0, v1)])} Z`;

/** Open door: inner face, gasket, lock rod and the wiring guide in its pocket. */
function Door() {
  const paperLines = [0.5, 0.522, 0.544].map((v) => (
    <path key={v} className="ev-door__paper-line" d={pts([doorPt(0.28, v), doorPt(0.66, v)])} />
  ));
  const rodGuides = [0.18, 0.5, 0.82].map((v) => (
    <path key={v} className="ev-door__guide" d={doorQuad(0.82, 0.9, v - 0.012, v + 0.012)} />
  ));
  return (
    <g className="ev-door">
      <path className="ev-door__edge" d={`${pts([doorPt(1, 0), [doorPt(1, 0)[0] + 5, doorPt(1, 0)[1] + 1.4], [doorPt(1, 1)[0] + 5, doorPt(1, 1)[1] - 1.4], doorPt(1, 1)])} Z`} />
      <path className="ev-door__face" d={doorQuad(0, 1, 0, 1)} />
      <path className="ev-door__panel" d={doorQuad(0.1, 0.9, 0.03, 0.97)} />
      <path className="ev-door__gasket" d={`${doorQuad(0.05, 0.95, 0.012, 0.988)}`} />
      <path className="ev-door__rod" d={pts([doorPt(0.86, 0.06), doorPt(0.86, 0.94)])} />
      {rodGuides}
      <circle className="ev-door__cam" cx={doorPt(0.86, 0.5)[0]} cy={doorPt(0.86, 0.5)[1]} r={3.2} />
      {/* The printed wiring guide, tucked into the document pocket. */}
      <path className="ev-door__paper" d={doorQuad(0.22, 0.72, 0.44, 0.7)} />
      <path className="ev-door__paper-head" d={doorQuad(0.22, 0.72, 0.44, 0.47)} />
      {paperLines}
      <path className="ev-door__paper-rail" d={doorQuad(0.28, 0.68, 0.588, 0.596)} />
      {[0.3, 0.37, 0.44].map((u) => (
        <path key={u} className="ev-door__paper-mod" d={doorQuad(u, u + 0.06, 0.572, 0.612)} />
      ))}
      <path className="ev-door__paper-mod" d={doorQuad(0.51, 0.65, 0.572, 0.612)} />
      <path className="ev-door__pocket" d={doorQuad(0.16, 0.8, 0.635, 0.82)} />
      <path className="ev-door__pocket-lip" d={pts([doorPt(0.16, 0.635), doorPt(0.8, 0.635)])} />
    </g>
  );
}

/** Green-yellow earth strap bonding the door to the frame, with ring lugs. */
function Strap() {
  const [dx, dy] = doorPt(0.16, 0.88);
  const fx = CAVITY.x + CAVITY.w - 3;
  const fy = dy - 22;
  const d = `M${fx} ${fy} C ${fx + 8} ${fy + 2}, ${dx - 6} ${dy - 10}, ${dx} ${dy}`;
  return (
    <g className="ev-strap">
      <Wire tone="pe" d={d} />
      <circle className="ev-strap__lug" cx={fx} cy={fy} r={2} />
      <circle className="ev-strap__lug" cx={dx} cy={dy} r={2} />
    </g>
  );
}

/** Cable entry frame in the left side wall: one grommet per field cable. */
function CableEntry() {
  const y = ENTRY.y - CAB_DY;
  const lanes = [0, 1, 2, 3, 4, 5];
  return (
    <g className="ev-entry">
      <rect className="ev-entry__frame" x={CAB.x - 8} y={y - 1.6} width={9} height={ENTRY.h + 3.2} rx={1.2} />
      {lanes.map((i) => (
        <rect key={i} className="ev-entry__grommet" x={CAB.x - 11} y={y + 1.3 + i * 2.2} width={4} height={1.8} rx={0.9} />
      ))}
    </g>
  );
}

/** Front frame, roof with antenna and stack light, plinth, hinges and the open door. */
export function CabinetFrame() {
  const right = CAB.x + CAB.w;
  const bottom = CAB.y + CAB.h;
  const roofY = CAB.y - 9;
  const frame = [
    `M${CAB.x} ${CAB.y} H${right} V${bottom} H${CAB.x} Z`,
    `M${CAVITY.x} ${CAVITY.y} V${CAVITY.y + CAVITY.h} H${CAVITY.x + CAVITY.w} V${CAVITY.y} Z`,
  ].join(" ");
  return (
    <g className="ev-cab" transform={`translate(0 ${CAB_DY})`}>
      <path className="ev-cab__frame" d={frame} fillRule="evenodd" />
      <rect className="ev-cab__return" x={CAVITY.x} y={CAVITY.y} width={CAVITY.w} height={CAVITY.h} />
      <line className="ev-cab__shine" x1={CAB.x + 2.2} y1={CAB.y + 3} x2={CAB.x + 2.2} y2={bottom - 3} />
      <CableEntry />

      {/* Plinth */}
      <rect className="ev-plinth" x={CAB.x + 2} y={PLINTH.y} width={CAB.w - 4} height={PLINTH.h} />
      <rect className="ev-plinth__corner" x={CAB.x + 2} y={PLINTH.y} width={18} height={PLINTH.h} />
      <rect className="ev-plinth__corner" x={right - 20} y={PLINTH.y} width={18} height={PLINTH.h} />
      <line className="ev-plinth__groove" x1={CAB.x + 20} y1={PLINTH.y + PLINTH.h / 2} x2={right - 20} y2={PLINTH.y + PLINTH.h / 2} />
      <line className="ev-plinth__lip" x1={CAB.x + 2} y1={PLINTH.y + 1} x2={right - 2} y2={PLINTH.y + 1} />

      {/* The open door and its hinges */}
      <Door />
      {[CAB.y + 26, CAB.y + CAB.h / 2, bottom - 26].map((hy) => (
        <rect key={hy} className="ev-hinge" x={right - 2.5} y={hy - 8} width={6} height={16} rx={1.4} />
      ))}
      <Strap />

      {/* Roof with lifting eyes, antenna and stack light */}
      {[CAB.x + 10, right - 10].map((ex) => (
        <g key={ex} className="ev-eye">
          <circle cx={ex} cy={roofY - 5} r={3.4} />
          <rect x={ex - 3} y={roofY - 2} width={6} height={2.4} rx={0.6} />
        </g>
      ))}
      <rect className="ev-roof" x={CAB.x - 6} y={roofY} width={CAB.w + 12} height={10} rx={2.2} />
      <line className="ev-roof__shine" x1={CAB.x - 4} y1={roofY + 1.6} x2={right + 4} y2={roofY + 1.6} />
      <rect className="ev-roof__shade" x={CAB.x} y={CAB.y + 1} width={CAB.w} height={2.4} />
      <g className="ev-antenna">
        <rect className="ev-antenna__nut" x={ANTENNA_X - 5.5} y={roofY - 5} width={11} height={5} rx={1} />
        <rect className="ev-antenna__whip" x={ANTENNA_X - 2.6} y={150} width={5.2} height={roofY - 4 - 150} rx={2.6} />
        <line className="ev-antenna__shine" x1={ANTENNA_X - 1} y1={153} x2={ANTENNA_X - 1} y2={roofY - 7} />
        <path className="ev-wave ev-wave--1" d={`M${ANTENNA_X - 8} 146 A10 10 0 0 1 ${ANTENNA_X + 8} 146`} />
        <path className="ev-wave ev-wave--2" d={`M${ANTENNA_X - 13} 141 A16 16 0 0 1 ${ANTENNA_X + 13} 141`} />
      </g>
      <g className="ev-tower">
        <rect className="ev-tower__base" x={right - 34} y={roofY - 8} width={14} height={8} rx={1.4} />
        <rect className="ev-tower__lens ev-tower__lens--green" x={right - 33} y={roofY - 22} width={12} height={14} rx={1.6} />
        <rect className="ev-tower__lens ev-tower__lens--amber" x={right - 33} y={roofY - 35} width={12} height={13} rx={1.6} />
        <line className="ev-tower__seam" x1={right - 33} y1={roofY - 22} x2={right - 21} y2={roofY - 22} />
        <rect className="ev-tower__cap" x={right - 33.5} y={roofY - 39} width={13} height={4.4} rx={2} />
      </g>
    </g>
  );
}
