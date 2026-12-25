/**
 * Wiring cards of a Raspberry Pi. A board sits between the Pi and most devices:
 * a relay board, an input board, a 0–10 V converter. Pins that several boards
 * share go to one strip each, and all of these strips are fed from the top five
 * pins of the Pi's left column.
 */
import { boardSpec, I2C_MODULE_TYPES, moduleIndex, PI_BUS_PINS } from "../boardLayout";
import type { PlanModule, PlanModuleType, PlanRow, WiringPlan } from "../plcWiringPlan";
import {
  discs,
  drawSwitchedDevice,
  electricianArea,
  electricianWires,
  ends,
  g,
  holeWhere,
  moduleName,
  ownPowerNote,
  PICTURE_H,
  pinsOf,
  plcDiscs,
  Stage,
  STRIPS,
  type CardBody,
  type GuideCard,
  type StripKind,
  type Translate,
  type WireEnd,
  type WireLine,
} from "./guideCards";
import { deviceKind } from "./guideDevices";
import {
  bend,
  drawClip,
  drawDisc,
  drawHoleTags,
  drawLead,
  drawLeadLabel,
  drawPsu,
  holeName,
  pinLookup,
  STRIP_H,
  type ModuleFront,
  type P2,
} from "./guideKit";
import { drawResistor, drawUnit, frontWidth } from "./guidePiKit";
import { supplyCard } from "./guidePower";
import { GREY_LIGHT } from "./manualStyle";
import type { PdfPage } from "./pdfWriter";

// ---------------------------------------------------------------------------
// Which relay, input or converter a signal uses
// ---------------------------------------------------------------------------

export type ViaKind = "relay" | "input" | "converter";
export type BoardKind = "gpio" | ViaKind | "ads1115" | "mcp4728" | "mcp23017";

interface Slot {
  kind: ViaKind;
  board: number;
  channel: number;
}

export interface PiLayout {
  slot: ReadonlyMap<string, Slot>;
  boards: Readonly<Record<ViaKind, number>>;
}

const PER_BOARD: Record<ViaKind, number> = { relay: 8, input: 8, converter: 1 };

/** Board between the Pi and the device of a row, if it needs one. */
function viaOf(row: PlanRow): ViaKind | null {
  if (row.cls === "do") return "relay";
  if (row.cls === "di") return "input";
  return row.cls === "ao" && row.moduleKey.startsWith("gpio#") ? "converter" : null;
}

/** Boards are filled in plan order, eight signals on a relay or input board. */
export function piLayout(plan: WiringPlan): PiLayout {
  const slot = new Map<string, Slot>();
  const used: Record<ViaKind, number> = { relay: 0, input: 0, converter: 0 };
  for (const row of plan.rows) {
    const kind = viaOf(row);
    if (!kind) continue;
    const i = used[kind]++;
    slot.set(row.signal.id, { kind, board: Math.floor(i / PER_BOARD[kind]) + 1, channel: (i % PER_BOARD[kind]) + 1 });
  }
  const boards = (kind: ViaKind) => Math.ceil(used[kind] / PER_BOARD[kind]);
  return { slot, boards: { relay: boards("relay"), input: boards("input"), converter: boards("converter") } };
}

const VIA_NAME: Record<ViaKind, string> = { relay: "relayBoard", input: "inputBoard", converter: "converter" };

function viaName(t: Translate, layout: PiLayout, kind: ViaKind, n: number): string {
  const base = g(t, VIA_NAME[kind]);
  return layout.boards[kind] > 1 ? `${base} ${n}` : base;
}

export interface PiBoard {
  key: string;
  kind: BoardKind;
  name: string;
}

/** Every board of the plan with the name the cards use for it. */
export function piBoards(t: Translate, plan: WiringPlan): PiBoard[] {
  const layout = piLayout(plan);
  const via = (["relay", "input", "converter"] as const).flatMap((kind) =>
    Array.from({ length: layout.boards[kind] }, (_, i) => ({ key: `${kind}#${i + 1}`, kind, name: viaName(t, layout, kind, i + 1) }))
  );
  const chips = plan.modules
    .filter((m) => I2C_MODULE_TYPES.includes(m.type))
    .map((m) => ({ key: m.key, kind: m.type as BoardKind, name: moduleName(m) }));
  return [{ key: PI.key, kind: "gpio", name: moduleName(PI) }, ...via, ...chips];
}

// ---------------------------------------------------------------------------
// Pins
// ---------------------------------------------------------------------------

type BoardRef = Pick<PlanModule, "key" | "type">;

const PI: BoardRef = { key: "gpio#1", type: "gpio" };

/** Fed from the Pi's left column, from the top: 3.3 V, SDA, SCL, DATA, GND. */
const PI_STRIPS: readonly { pin: number; strip: StripKind }[] = [
  { pin: PI_BUS_PINS.i2c3v3.pin, strip: "strip33" },
  { pin: PI_BUS_PINS.sda.pin, strip: "stripSda" },
  { pin: PI_BUS_PINS.scl.pin, strip: "stripScl" },
  { pin: PI_BUS_PINS.owData.pin, strip: "stripData" },
  { pin: PI_BUS_PINS.owGnd.pin, strip: "stripGnd" },
];

/** The two 5 V pins, at the top of the right column. */
const PI_5V = [2, 4] as const;

function pinEnd(t: Translate, m: BoardRef, n: number): WireEnd {
  const text =
    m.type === "gpio"
      ? g(t, "piPin", { pin: n })
      : g(t, "boardPin", { board: boardSpec(m.type)?.chip, pin: holeName(m.type, pinLookup(m.type)(n)) });
  return { kind: "pin", text, where: holeWhere(t, m.type, n) };
}

/** Pins of the right column get their wires from the right: the picture is mirrored. */
const flipFor = (type: PlanModuleType, n: number): boolean => pinLookup(type)(n).side === "R";

const signalPin = (m: PlanModule, row: PlanRow): number => pinsOf(m.type, row.channelId).get("main")!;

/** Grey wire that another card connects. It ends in front of the pin number. */
function drawLaterWire(page: PdfPage, pts: readonly P2[]): void {
  page.polyline(bend(pts, 8), { stroke: GREY_LIGHT, lineWidth: 3.4, lineCap: "butt", lineJoin: "round", dash: [6, 3] });
}

// ---------------------------------------------------------------------------
// Device cards
// ---------------------------------------------------------------------------

interface Context {
  t: Translate;
  layout: PiLayout;
  m: PlanModule;
  /** Card that connects the strips with the Pi. */
  stripCard: number;
}

const terminal = (kind: "screw" | "pin", board: string, label: string): WireEnd => ({ kind, text: `${board} · ${label}` });

/** Relay board: the Pi switches a relay, the relay switches the device. */
function relayBoardCard({ t, layout, m }: Context, row: PlanRow): CardBody {
  const pin = signalPin(m, row);
  const { board, channel } = layout.slot.get(row.signal.id)!;
  const name = viaName(t, layout, "relay", board);
  return {
    holes: [pin],
    wires: [
      { look: "signal", from: terminal("pin", name, `IN${channel}`), to: pinEnd(t, m, pin) },
      ...electricianWires(t, terminal("screw", name, `COM${channel}`), terminal("screw", name, `NO${channel}`)),
    ],
    draw: (page, b) => {
      const s = new Stage(page, b, flipFor(m.type, pin));
      electricianArea(s, t, 232, PICTURE_H + 2);
      const front = s.module(m);
      const port = drawSwitchedDevice(s, t, deviceKind(row), 2, { c11: `COM${channel}`, c14: `NO${channel}`, a1: `IN${channel}` });
      s.caption(277, 37, name, 92);
      s.caption(275, 188, g(t, "relayNo", { n: channel }), 80);
      const at = front.hole(pin);
      const lane = s.x(346);
      drawLead(page, [port.a1, [lane, port.a1[1]], [lane, at[1]], at], "signal", { start: "pin", end: "pin" });
      drawHoleTags(page, front, [pin]);
      drawDisc(page, [s.x(325), port.a1[1]], 1, 6);
      plcDiscs(s, front, [[1, pin]]);
    },
  };
}

/** 24 V input board: the contact of the device switches 24 V, the Pi sees 3.3 V. */
function inputBoardCard({ t, layout, m }: Context, row: PlanRow): CardBody {
  const e = ends(t);
  const pin = signalPin(m, row);
  const kind = deviceKind(row);
  const { board, channel } = layout.slot.get(row.signal.id)!;
  const name = viaName(t, layout, "input", board);
  return {
    holes: [pin],
    wires: [
      { look: "plus", from: e.device(g(t, "contactOne")), to: e.strip24() },
      { look: "signal", from: e.device(g(t, "contactTwo")), to: terminal("screw", name, `IN${channel}`) },
      { look: "signal", from: terminal("pin", name, `OUT${channel}`), to: pinEnd(t, m, pin) },
    ],
    note: g(t, "contactNote"),
    draw: (page, b) => {
      const s = new Stage(page, b, flipFor(m.type, pin));
      const front = s.module(m);
      const p24 = s.strip(170, 2, "strip24", 5, "plc");
      s.device(kind, [0, 80, 134, 126], [[162, 72]]);
      s.caption(67, 221, g(t, `dev.${kind}`));
      const [input, output] = drawUnit(page, s.box(212, 118, 104, 58), [name], [
        { x: s.flip ? "right" : "left", y: 20, label: `IN${channel}` },
        { x: s.flip ? "left" : "right", y: 20, label: `OUT${channel}` },
      ]) as [P2, P2];
      const up = p24.hole(1);
      drawLead(page, [s.p(162, 67), [up[0], b.y + 67], up], "plus", { end: true });
      drawLead(page, [s.p(162, 77), [up[0], b.y + 77], [up[0], input[1]], input], "signal", { end: true });
      const at = front.hole(pin);
      const lane = s.x(350);
      drawLead(page, [output, [lane, output[1]], [lane, at[1]], at], "signal", { start: "pin", end: "pin" });
      drawDisc(page, [up[0], b.y + 46], 1, 6);
      drawDisc(page, [up[0], b.y + 104], 2, 6);
      drawDisc(page, [s.x(332), output[1]], 3, 6);
      drawHoleTags(page, front, [pin]);
      plcDiscs(s, front, [[3, pin]]);
    },
  };
}

/** Speed or position: the converter turns the pulses of the Pi into 0–10 V. */
function converterCard({ t, layout, m }: Context, row: PlanRow): CardBody {
  const e = ends(t);
  const pin = signalPin(m, row);
  const kind = deviceKind(row);
  const name = viaName(t, layout, "converter", layout.slot.get(row.signal.id)!.board);
  return {
    holes: [pin],
    wires: [
      { look: "signal", from: e.device(g(t, "deviceIn")), to: terminal("screw", name, "OUT") },
      { look: "minus", from: e.device(g(t, "deviceGnd")), to: terminal("screw", name, "GND") },
      { look: "signal", from: terminal("screw", name, "PWM"), to: pinEnd(t, m, pin) },
    ],
    draw: (page, b) => {
      const s = new Stage(page, b, flipFor(m.type, pin));
      const front = s.module(m);
      ownPowerNote(s, t, 184, 4, 200);
      const [near, far] = s.flip ? (["right", "left"] as const) : (["left", "right"] as const);
      const [out, gnd, pwm] = drawUnit(page, s.box(244, 98, 106, 82), [name], [
        { x: near, y: 20, label: "OUT" },
        { x: near, y: 46, label: "GND" },
        { x: far, y: 33, label: "PWM" },
      ]) as [P2, P2, P2];
      const mid = pwm[1] - b.y;
      s.device(kind, [0, 58, 138, 148], [
        [164, 40],
        [164, mid],
        [194, mid],
      ]);
      s.caption(69, 221, g(t, `dev.${kind}`));
      const fan = (dy: number, y: number): P2[] => [s.p(194, mid + dy), s.p(206, mid + dy), [s.x(218), y]];
      drawLead(page, [...fan(-3.4, out[1]), out], "signal", { end: true });
      drawLead(page, [...fan(3.4, gnd[1]), gnd], "minus", { end: true });
      const at = front.hole(pin);
      const lane = s.x(369);
      drawLead(page, [pwm, [lane, pwm[1]], [lane, at[1]], at], "signal", { start: true, end: "pin" });
      drawHoleTags(page, front, [pin]);
      drawDisc(page, [s.x(226), out[1]], 1, 6);
      drawDisc(page, [s.x(226), gnd[1]], 2, 6);
      drawLeadLabel(page, s.x(222), out[1] - 13, "0–10 V", "center", 9);
      drawLeadLabel(page, s.x(222), gnd[1] + 14, "GND", "center", 9);
      drawDisc(page, [lane, (pwm[1] + at[1]) / 2], 3, 6);
      plcDiscs(s, front, [[3, pin]]);
    },
  };
}

/** 0–10 V from an MCP4728 board. */
function dacCard({ t, m }: Context, row: PlanRow): CardBody {
  const e = ends(t);
  const pin = signalPin(m, row);
  const kind = deviceKind(row);
  return {
    holes: [pin],
    wires: [
      { look: "signal", from: e.device(g(t, "deviceIn")), to: pinEnd(t, m, pin) },
      { look: "minus", from: e.device(g(t, "deviceGnd")), to: e.strip("stripGnd") },
    ],
    note: g(t, "dacStage"),
    draw: (page, b) => {
      const s = new Stage(page, b, flipFor(m.type, pin));
      const front = s.module(m);
      const at = front.hole(pin);
      // The signal wire runs straight into its pin.
      const mid = Math.min(at[1] - b.y - 3.4, 202);
      ownPowerNote(s, t, 184, 4, 208);
      s.device(kind, [0, 58, 138, 148], [
        [168, 40],
        [168, mid],
        [206, mid],
      ]);
      s.caption(69, 221, g(t, `dev.${kind}`));
      const gnd = s.strip(250, 66, "stripGnd", 5, "plc", "bottom");
      const up = gnd.hole(1);
      drawLead(page, [s.p(206, mid - 3.4), [up[0], b.y + mid - 3.4], up], "minus", { end: true });
      const low = b.y + mid + 3.4;
      drawLead(page, [s.p(206, mid + 3.4), at], "signal", { end: "pin" });
      drawHoleTags(page, front, [pin]);
      drawDisc(page, [s.x(300), low], 1, 6);
      drawDisc(page, [up[0], b.y + 116], 2, 6);
      drawLeadLabel(page, s.x(246), low + 13, "0–10 V", "center", 9);
      drawLeadLabel(page, s.x(238), b.y + mid - 17, "GND", "center", 9);
      plcDiscs(s, front, [[1, pin]]);
    },
  };
}

/** 4–20 mA sensor on an ADS1115: the resistor turns the current into a voltage. */
function loopCard({ t, m }: Context, row: PlanRow): CardBody {
  const e = ends(t);
  const pin = signalPin(m, row);
  const kind = deviceKind(row);
  return {
    holes: [pin],
    wires: [
      { look: "plus", from: e.device(g(t, "sensorPlus")), to: e.strip24() },
      { look: "signal", from: e.device(g(t, "sensorMinus")), to: e.clip() },
      { look: "signal", from: e.clip(), to: pinEnd(t, m, pin) },
      { look: "minus", from: e.clip(), to: { ...e.strip0(), where: g(t, "viaResistor", { ohm: "150 Ω" }) } },
    ],
    note: g(t, "resistorEither"),
    draw: (page, b) => {
      const s = new Stage(page, b, flipFor(m.type, pin));
      const front = s.module(m);
      const at = front.hole(pin);
      const p24 = s.strip(150, 2, "strip24", 6, "plc");
      const p0 = s.strip(226, PICTURE_H - STRIP_H, "strip0", 5, "device");
      const clipY = 98;
      const ports = drawClip(page, s.x(284), b.y + clipY);
      if (s.flip) ports.reverse();
      const [a, c, d] = ports as [P2, P2, P2];
      s.device(kind, [0, 88, 116, 118], [[142, 72]]);
      s.caption(58, 221, g(t, `dev.${kind}`));
      s.caption(220, clipY + 20, g(t, "clip"), 72);

      const up = p24.hole(1);
      const down = p0.hole(0);
      const lane = s.x(364);
      drawLead(page, [s.p(142, 67), [up[0], b.y + 67], up], "plus", { end: true });
      drawLead(page, [s.p(142, 77), [a[0], b.y + 77], a], "signal", { end: true });
      drawLead(page, [c, [c[0], b.y + 62], [lane, b.y + 62], [lane, at[1]], at], "signal", { start: true, end: "pin" });
      drawLead(page, [d, [d[0], b.y + 84], [down[0], b.y + 84], down], "minus", { start: true, end: true });
      drawResistor(page, [down[0], b.y + 138], "150 Ω", true, s.flip ? "right" : "left");

      drawHoleTags(page, front, [pin]);
      drawLeadLabel(page, s.x(150), b.y + 55, "+", "center", 13);
      drawLeadLabel(page, s.x(150), b.y + 90, "−", "center", 13);
      discs(s, [
        [1, 169, 47],
        [2, 214, 77],
        [3, 338, 62],
      ]);
      drawDisc(page, [down[0], b.y + 175], 4, 6);
      plcDiscs(s, front, [[3, pin]]);
    },
  };
}

/** DS18B20 probe: all probes share the same three strips. */
function probeCard({ t, m, stripCard }: Context, row: PlanRow): CardBody {
  const e = ends(t);
  return {
    wires: [
      { look: "low", from: e.device(g(t, "probeRed")), to: e.strip("strip33") },
      { look: "signal", from: e.device(g(t, "probeYellow")), to: e.strip("stripData") },
      { look: "minus", from: e.device(g(t, "probeBlack")), to: e.strip("stripGnd") },
    ],
    note: `${g(t, "probeColours")} ${m.rows.length > 1 ? g(t, "probeMany") : g(t, "laterWires", { card: stripCard })}`,
    draw: (page, b) => {
      const s = new Stage(page, b, false);
      const front = s.module(PI);
      const mid = 118;
      const plus = s.strip(222, 6, "strip33", 5, "plc", "bottom");
      const data = s.strip(262, 72, "stripData", 5, "plc", "bottom");
      const gnd = s.strip(222, PICTURE_H - STRIP_H - 6, "stripGnd", 5, "plc");
      // Where the strips get their signal from: another card.
      const later = (from: P2, lane: number, pin: number) => {
        const at = front.hole(pin);
        drawLaterWire(page, [from, [s.x(lane), from[1]], [s.x(lane), at[1]], [front.tagAt(pin)[0] - 8, at[1]]]);
      };
      const edge = (strip: { box: { x: number; y: number; w: number } }): P2 => [strip.box.x + strip.box.w, strip.box.y + STRIP_H / 2];
      later(edge(plus), 352, PI_BUS_PINS.i2c3v3.pin);
      later(edge(data), 384, PI_BUS_PINS.owData.pin);
      later(edge(gnd), 392, PI_BUS_PINS.owGnd.pin);

      s.device(deviceKind(row), [0, 52, 132, 154], [
        [168, 34],
        [168, mid],
        [204, mid],
      ]);
      s.caption(66, 221, g(t, "dev.probe"));
      const [h1, h2, h3] = [plus.hole(1), data.hole(1), gnd.hole(1)];
      drawLead(page, [s.p(204, mid - 3.6), [h1[0], b.y + mid - 3.6], h1], "low", { end: true });
      drawLead(page, [s.p(204, mid), [h2[0], b.y + mid], h2], "signal", { end: true });
      drawLead(page, [s.p(204, mid + 3.6), [h3[0], b.y + mid + 3.6], h3], "minus", { end: true });
      drawDisc(page, [h1[0], b.y + 72], 1, 6);
      drawDisc(page, [s.x(264), b.y + mid], 2, 6);
      drawDisc(page, [h3[0], b.y + 160], 3, 6);
    },
  };
}

export function piDeviceCards(t: Translate, plan: WiringPlan, m: PlanModule): GuideCard[] {
  const layout = piLayout(plan);
  const context: Context = { t, layout, m, stripCard: plan.rows.length + 1 };
  return m.rows.map((row) => {
    const slot = layout.slot.get(row.signal.id);
    let body: CardBody;
    if (row.cls === "do") body = relayBoardCard(context, row);
    else if (row.cls === "di") body = inputBoardCard(context, row);
    else if (row.cls === "rtd") body = probeCard(context, row);
    else if (row.cls === "ai") body = loopCard(context, row);
    else body = slot ? converterCard(context, row) : dacCard(context, row);
    return {
      modules: [m.type === "onewire" ? PI.key : m.key, ...(slot ? [`${slot.kind}#${slot.board}`] : [])],
      title: row.signal.tag,
      subtitle: t(row.signal.labelKey, row.signal.labelParams),
      badge: "",
      ...body,
    };
  });
}

// ---------------------------------------------------------------------------
// Supply cards: the strips, the boards, the 24 V supply
// ---------------------------------------------------------------------------

interface FanWire {
  pin: number;
  strip: StripKind;
}

const fanWires = (t: Translate, m: BoardRef, list: readonly FanWire[]): WireLine[] =>
  list.map(({ pin, strip }) => ({ look: STRIPS[strip].look, from: ends(t).strip(strip), to: pinEnd(t, m, pin) }));

/**
 * Strips in a row above a board, `order[0]` next to it, with one wire down to
 * each pin of `list` (pins from the top). A wire that would have to cross the
 * others runs around them and into its strip from above.
 */
function drawFan(s: Stage, front: ModuleFront, list: readonly FanWire[], order: readonly StripKind[], holes: number): void {
  const { page, b } = s;
  const width = 46 + holes * 13;
  const right = (s.flip ? b.x + b.w - (front.box.x + front.box.w) : front.box.x - b.x) - 16;
  const top = 34;
  const place = order.map((_, i) => right - width - i * (width + 7));
  const strips = order.map((kind, i) => s.strip(place[i]!, top, kind, holes, "device", "both"));
  const left = place[place.length - 1]!;
  const used = order.map(() => 0);
  let furthest = 0;
  let around = 0;
  list.forEach(({ pin, strip }, i) => {
    const k = order.indexOf(strip);
    const at = front.hole(pin);
    const look = STRIPS[strip].look;
    if (k >= furthest) {
      furthest = k;
      const hole = strips[k]!.low(used[k]!++);
      drawLead(page, [hole, [hole[0], at[1]], at], look, { start: true, end: "pin" });
      drawDisc(page, [hole[0], b.y + top + STRIP_H + 17], i + 1, 6);
    } else {
      const lane = s.x(left - 14 - around * 13);
      const y = b.y + top - 14 - around * 11;
      const hole = strips[k]!.hole(holes - 1 - around);
      drawLead(page, [hole, [hole[0], y], [lane, y], [lane, at[1]], at], look, { start: true, end: "pin" });
      drawDisc(page, [lane, b.y + top + STRIP_H + 17], i + 1, 6);
      around++;
    }
  });
  drawHoleTags(page, front, list.map((l) => l.pin));
  plcDiscs(s, front, list.map((l, i) => [i + 1, l.pin] as const));
}

function piStripsCard(t: Translate, used: ReadonlySet<StripKind>): GuideCard {
  const list = PI_STRIPS.filter((p) => used.has(p.strip));
  return {
    modules: [PI.key],
    title: moduleName(PI),
    subtitle: g(t, "power.piStrips"),
    badge: "",
    wires: list.map(({ pin, strip }) => ({ look: STRIPS[strip].look, from: pinEnd(t, PI, pin), to: ends(t).strip(strip) })),
    draw: (page, b) => {
      const s = new Stage(page, b, false);
      const front = s.module(PI);
      const right = b.w - frontWidth("gpio") - 8;
      // The lowest pin goes to the closest strip, so no wire crosses another.
      [...list].reverse().forEach(({ pin, strip }, i) => {
        const n = list.length - i;
        const st = s.strip(right - 72 - i * 78, 150, strip, 2, "device", "top");
        const at = front.hole(pin);
        const hole = st.hole(1);
        drawLead(page, [at, [hole[0], at[1]], hole], STRIPS[strip].look, { start: "pin", end: true });
        drawDisc(page, [hole[0], b.y + 118], n, 6);
      });
      drawHoleTags(page, front, list.map((l) => l.pin));
      plcDiscs(s, front, list.map((l, i) => [i + 1, l.pin] as const));
    },
  };
}

/** The data wire of the probes is held up to 3.3 V by one resistor. */
function pullupCard(t: Translate): GuideCard {
  const e = ends(t);
  return {
    modules: [PI.key],
    title: g(t, "section.probes"),
    subtitle: g(t, "power.pullup"),
    badge: "",
    wires: [
      { look: "signal", from: e.strip("strip33"), to: { ...e.strip("stripData"), where: g(t, "viaResistor", { ohm: "4.7 kΩ" }) } },
    ],
    note: g(t, "resistorEither"),
    draw: (page, b) => {
      const s = new Stage(page, b, false);
      const from = s.strip(60, 40, "strip33", 5, "device", "bottom").hole(1);
      const to = s.strip(332, 40, "stripData", 5, "plc", "bottom").hole(1);
      const y = b.y + 150;
      drawLead(page, [from, [from[0], y], [to[0], y], to], "signal", { start: true, end: true }, 5.6);
      const mid = (from[0] + to[0]) / 2;
      drawResistor(page, [mid, y], "4.7 kΩ", false);
      drawDisc(page, [from[0], b.y + 108], 1, 7);
      drawDisc(page, [to[0], b.y + 108], 1, 7);
    },
  };
}

/** Supply, data and address of an ADS1115 or MCP4728 board. */
function breakoutCard(t: Translate, m: PlanModule): GuideCard {
  const index = moduleIndex(m.key);
  const address = (["stripGnd", "strip33", "stripSda", "stripScl"] as const)[(index - 1) % 4]!;
  const list: FanWire[] = [
    { pin: 1, strip: "strip33" },
    { pin: 2, strip: "stripGnd" },
    { pin: 3, strip: "stripScl" },
    { pin: 4, strip: "stripSda" },
    { pin: 5, strip: m.type === "ads1115" ? address : "stripGnd" },
  ];
  return {
    modules: [m.key],
    title: moduleName(m),
    subtitle: g(t, "power.board"),
    badge: "",
    wires: fanWires(t, m, list),
    // Every MCP4728 leaves the factory with the same address.
    ...(m.type === "mcp4728" && index > 1 ? { note: g(t, "power.dacAddress", { address: m.address }) } : {}),
    draw: (page, b) => {
      const s = new Stage(page, b, true);
      drawFan(s, s.module(m, { y: 62 }), list, ["strip33", "stripGnd", "stripScl", "stripSda"], 2);
    },
  };
}

/** An MCP23017 has pins on both sides: one card for each. */
function expanderCards(t: Translate, m: PlanModule): GuideCard[] {
  const bits = moduleIndex(m.key) - 1;
  const left: FanWire[] = [
    { pin: 9, strip: "strip33" },
    { pin: 10, strip: "stripGnd" },
    { pin: 12, strip: "stripScl" },
    { pin: 13, strip: "stripSda" },
  ];
  const right: FanWire[] = [
    { pin: 18, strip: "strip33" },
    ...[2, 1, 0].map((bit): FanWire => ({ pin: 15 + bit, strip: (bits >> bit) & 1 ? "strip33" : "stripGnd" })),
  ];
  const card = (key: string, list: readonly FanWire[], flip: boolean, order: readonly StripKind[], holes: number): GuideCard => ({
    modules: [m.key],
    title: moduleName(m),
    subtitle: g(t, key),
    badge: "",
    wires: fanWires(t, m, list),
    draw: (page, b) => {
      const s = new Stage(page, b, flip);
      drawFan(s, s.module(m), list, order, holes);
    },
  });
  return [
    card("power.board", left, false, ["strip33", "stripGnd", "stripScl", "stripSda"], 2),
    card("power.address", right, true, ["strip33", "stripGnd"], 4),
  ];
}

/** 5 V for a relay board. The Pi has two 5 V pins; more boards need a supply of their own. */
function relaySupplyCard(t: Translate, layout: PiLayout, n: number): GuideCard {
  const e = ends(t);
  const name = viaName(t, layout, "relay", n);
  const pin = PI_5V[n - 1];
  const extra = g(t, "power.extra5v");
  return {
    modules: pin ? [PI.key, `relay#${n}`] : [`relay#${n}`],
    title: name,
    subtitle: g(t, "power.relayBoard"),
    badge: "",
    wires: [
      { look: "low", from: terminal("pin", name, "VCC"), to: pin ? pinEnd(t, PI, pin) : terminal("screw", extra, "+") },
      { look: "minus", from: terminal("pin", name, "GND"), to: e.strip("stripGnd") },
      ...(pin ? [] : [{ look: "minus", from: terminal("screw", extra, "−"), to: e.strip("stripGnd") } as const]),
    ],
    note: `${g(t, "power.relayHigh")}${pin ? "" : ` ${g(t, "power.extra5vNote")}`}`,
    draw: (page, b) => {
      const s = new Stage(page, b, true);
      const [vcc, gnd] = drawUnit(page, s.box(40, 62, 128, 88), [name], [
        { x: "left", y: 24, label: "VCC" },
        { x: "left", y: 50, label: "GND" },
      ]) as [P2, P2];
      const strip = s.strip(212, PICTURE_H - STRIP_H, "stripGnd", 6, "device");
      const down = strip.hole(pin ? 3 : 4);
      const lane = s.x(330);
      if (pin) {
        const front = s.module(PI);
        const at = front.hole(pin);
        drawLead(page, [vcc, [lane, vcc[1]], [lane, at[1]], at], "low", { start: "pin", end: "pin" });
        drawHoleTags(page, front, [pin]);
        plcDiscs(s, front, [[1, pin]]);
        drawLeadLabel(page, s.x(300), vcc[1] - 13, "5 V", "center", 11);
      } else {
        const [plus, minus] = drawUnit(page, s.box(372, 62, 120, 88), [extra], [
          { x: "right", y: 24, label: "+" },
          { x: "right", y: 50, label: "−" },
        ]) as [P2, P2];
        drawLead(page, [vcc, plus], "low", { start: "pin", end: true });
        const to = strip.hole(0);
        drawLead(page, [minus, [to[0], minus[1]], to], "minus", { start: true, end: true });
        drawDisc(page, [s.x(350), plus[1]], 1, 6);
        drawDisc(page, [to[0], b.y + 170], 3, 6);
      }
      drawLead(page, [gnd, [down[0], gnd[1]], down], "minus", { start: "pin", end: true });
      drawDisc(page, [s.x(192), vcc[1]], 1, 6);
      drawDisc(page, [down[0], b.y + 170], 2, 6);
    },
  };
}

/** Boards that only need strips: the input boards and the converters. */
function feedCard(
  t: Translate,
  layout: PiLayout,
  kind: "input" | "converter",
  ports: readonly { label: string; strip: StripKind; end: "screw" | "pin" }[]
): GuideCard {
  const names = Array.from({ length: layout.boards[kind] }, (_, i) => viaName(t, layout, kind, i + 1));
  const base = g(t, VIA_NAME[kind]);
  return {
    modules: names.map((_, i) => `${kind}#${i + 1}`),
    title: names.length > 1 ? `${base} 1–${names.length}` : base,
    subtitle: g(t, kind === "input" ? "power.inputBoard" : "power.converter"),
    badge: "",
    wires: ports.map(({ label, strip, end }) => ({
      look: STRIPS[strip].look,
      from: ends(t).strip(strip),
      to: { kind: end, text: `${base} · ${label}` },
    })),
    ...(names.length > 1 ? { repeat: names } : {}),
    draw: (page, b) => {
      const s = new Stage(page, b, false);
      const at = drawUnit(page, s.box(340, 54, 132, 116), [base], ports.map((p, i) => ({ x: "left", y: 24 + i * 27, label: p.label })));
      const strips = [
        s.strip(150, 6, ports[0]!.strip, 5, "device", "bottom"),
        s.strip(14, 78, ports[1]!.strip, 5, "device", "bottom"),
        s.strip(150, PICTURE_H - STRIP_H - 4, ports[2]!.strip, 5, "device", "top"),
      ];
      ports.forEach((p, i) => {
        const hole = strips[i]!.hole(1);
        const y = at[i]![1];
        drawLead(page, [hole, [hole[0], y], at[i]!], STRIPS[p.strip].look, { start: true, end: p.end === "pin" ? "pin" : true });
        const between = i === 0 ? b.y + 62 : b.y + 172;
        drawDisc(page, i === 1 ? [s.x(186), y] : [hole[0], between], i + 1, 6);
        drawDisc(page, [s.x(312), y], i + 1, 6);
      });
    },
  };
}

/** The Pi and the 24 V side only understand each other with a common zero. */
function linkCard(t: Translate): GuideCard {
  const e = ends(t);
  return {
    modules: [],
    title: g(t, "power.link"),
    subtitle: g(t, "power.linkSub"),
    badge: "",
    wires: [{ look: "minus", from: e.strip("stripGnd"), to: e.strip0() }],
    note: g(t, "power.linkNote"),
    draw: (page, b) => {
      const s = new Stage(page, b, true);
      const front = s.module(PI);
      const psu = drawPsu(page, b.x + b.w - 108, b.y + 30);
      s.caption(54, 218, g(t, "psu"), 120);
      const gnd = s.strip(276, 74, "stripGnd", 4, "device", "bottom");
      const zero = s.strip(142, 74, "strip0", 4, "plc", "bottom");
      const pin = front.hole(PI_BUS_PINS.owGnd.pin);
      const side = front.box.x + front.box.w;
      const x = side + 12;
      drawLaterWire(page, [[side, pin[1]], [x, pin[1]], [x, gnd.box.y + 15], [gnd.box.x, gnd.box.y + 15]]);
      // Around the supply to its − V terminal.
      const lane = b.x + b.w - 118;
      const under = b.y + 197;
      const end = zero.box.x + zero.box.w;
      drawLaterWire(page, [psu.minus, [psu.minus[0], under], [lane, under], [lane, zero.box.y + 15], [end, zero.box.y + 15]]);
      const from = gnd.hole(0);
      const to = zero.hole(0);
      drawLead(page, [from, [from[0], b.y + 156], [to[0], b.y + 156], to], "minus", { start: true, end: true }, 6);
      drawDisc(page, [(from[0] + to[0]) / 2, b.y + 156], 1, 8);
    },
  };
}

/** Everything that brings power and data to the boards, wired after the devices. */
export function piPowerCards(t: Translate, plan: WiringPlan, deviceCards: readonly GuideCard[]): GuideCard[] {
  const layout = piLayout(plan);
  const cards: GuideCard[] = [];
  for (const m of plan.modules) {
    if (m.type === "mcp23017") cards.push(...expanderCards(t, m));
    else if (m.type === "ads1115" || m.type === "mcp4728") cards.push(breakoutCard(t, m));
  }
  for (let n = 1; n <= layout.boards.relay; n++) cards.push(relaySupplyCard(t, layout, n));
  if (layout.boards.input) {
    cards.push(
      feedCard(t, layout, "input", [
        { label: "VCC", strip: "strip33", end: "pin" },
        { label: "GND", strip: "stripGnd", end: "pin" },
        { label: "COM", strip: "strip0", end: "screw" },
      ])
    );
  }
  if (layout.boards.converter) {
    cards.push(
      feedCard(t, layout, "converter", [
        { label: "V+", strip: "strip24", end: "screw" },
        { label: "GND", strip: "stripGnd", end: "screw" },
        { label: "V−", strip: "strip0", end: "screw" },
      ])
    );
  }
  const strips = new Set([...deviceCards, ...cards].flatMap((c) => c.wires.flatMap((w) => [w.from.kind, w.to.kind])));
  const used = new Set((Object.keys(STRIPS) as StripKind[]).filter((k) => strips.has(k)));
  if (used.has("stripData")) cards.unshift(pullupCard(t));
  if (used.size) cards.unshift(piStripsCard(t, used));
  if (used.has("strip24")) cards.push(linkCard(t), supplyCard(t));
  return cards;
}
