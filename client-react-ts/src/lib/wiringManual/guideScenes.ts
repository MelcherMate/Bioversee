/**
 * Big pictures of the guide: the cover (devices with their cables to the PLC),
 * how the PLC is put together, and the parts.
 */
import type { PlanModule, PlanRow, WiringPlan } from "../plcWiringPlan";
import { g, moduleName, STRIPS, stripName, type GuideCard, type StripKind, type Translate } from "./guideCards";
import { deviceKind, drawDevice, type DeviceKind } from "./guideDevices";
import {
  drawCable,
  drawClip,
  drawDisc,
  drawEarthTerminal,
  drawStrip,
  drawTag,
  drawWire,
  laneSlots,
  stripWidth,
  type Box,
  type P2,
} from "./guideKit";
import { piBoards, piLayout, type BoardKind } from "./guidePiCards";
import { platformName } from "./guidePower";
import {
  classifyPartIcon,
  drawDinRailPiece,
  drawI2cModule3d,
  drawPartSilhouette,
  drawPwm010vModule3d,
  drawRaspberryPi3d,
  drawRevPiDinStack3d,
  drawSongleRelay8Board3d,
  type PartIconKind,
} from "./hardwareDrawings";
import { drawHexPrism, drawScrewTerminalBlock3d, drawSlab, fitIsoBounds, iso, type Pt3 } from "./isoEngine";
import { drawCart, drawCrimper, drawFerruleWire, drawJumper, drawScrewdriver, drawStripper, scaled } from "./manualPictos";
import { FILL, FILL_DARK, fillTextSafe, GREY, GREY_LIGHT, INK, INK_SOFT, PAPER } from "./manualStyle";
import { measureText, wrapText, type PdfPage } from "./pdfWriter";

const ioModules = (plan: WiringPlan): PlanModule[] => plan.modules.filter((m) => m.type.startsWith("revpi_"));

function drawStack(page: PdfPage, box: Box, plan: WiringPlan, opts: { extras: boolean; explode?: boolean }) {
  const n = ioModules(plan).length;
  const baseW = plan.platform === "revpi_compact" ? 54 : plan.platform === "revpi_core" ? 11 : 21;
  const relays = opts.extras && plan.counts.do > 0;
  const span = (opts.extras ? 20.3 : 0) + n * 11 + baseW + (relays ? 17 : 0);
  const cam = fitIsoBounds({ x: [-8, span + 8], y: [0, 54], z: [-1, opts.explode ? 62 : 48] }, box, {
    pad: 4,
    azimuth: 39,
    elevation: 28,
  });
  const stack = drawRevPiDinStack3d(page, cam, 0, 0, 0, {
    platform: plan.platform,
    modules: plan.modules,
    showPsu: opts.extras,
    showSlimRelays: relays,
    focusAll: true,
    explodePiBridge: opts.explode,
  });
  return { cam, stack };
}

// ---------------------------------------------------------------------------
// Cover: devices of this plant, each with its own cable to the PLC
// ---------------------------------------------------------------------------

/** Signals by the module or board their cable goes to. */
function rowsByTarget(plan: WiringPlan): PlanRow[][] {
  if (plan.platform !== "raspberry_pi") return ioModules(plan).map((m) => m.rows);
  const out = new Map<string, PlanRow[]>();
  for (const row of plan.rows) out.set(piTarget(row), [...(out.get(piTarget(row)) ?? []), row]);
  return [...out.values()];
}

/** Up to five devices, spread over the modules and as different as possible. */
function coverDevices(plan: WiringPlan): { row: PlanRow; kind: DeviceKind; module: number }[] {
  const io = rowsByTarget(plan);
  const perModule = io.map((rows) => {
    const seen = new Set<DeviceKind>();
    return rows.flatMap((row) => {
      const kind = deviceKind(row);
      if (seen.has(kind)) return [];
      seen.add(kind);
      return [{ row, kind }];
    });
  });
  const picked: { row: PlanRow; kind: DeviceKind; module: number }[] = [];
  const max = 5;
  const perLimit = Math.max(1, Math.min(3, Math.ceil(max / Math.max(1, io.length))));
  for (let round = 0; round < perLimit && picked.length < max; round++) {
    perModule.forEach((list, module) => {
      const next = list.find((e) => !picked.some((p) => p.row === e.row) && !picked.some((p) => p.kind === e.kind)) ??
        list.find((e) => !picked.some((p) => p.row === e.row));
      if (next && picked.length < max) picked.push({ ...next, module });
    });
  }
  return picked.sort((a, b) => a.module - b.module);
}

export function drawCoverScene(page: PdfPage, b: Box, plan: WiringPlan, t: Translate): void {
  const list = coverDevices(plan);
  const devH = Math.min(118, b.h * 0.34);
  const topH = b.h - devH - 72;
  const top: Box = { x: b.x + 10, y: b.y, w: b.w - 20, h: topH };
  let entry: (d: (typeof list)[number]) => P2;
  let plc: P2;
  if (plan.platform === "raspberry_pi") {
    const scene = drawPiAssembly(page, top, plan);
    entry = (d) => scene.target(d.row);
    plc = scene.pi;
    list.sort((p, q) => entry(p)[0] - entry(q)[0]);
  } else {
    const { cam, stack } = drawStack(page, top, plan, { extras: true });
    entry = (d) => iso(stack.moduleConnectorLow3d(d.module), cam);
    plc = iso(stack.baseRoof3d, cam);
  }

  const count = new Map<number, number>();
  for (const d of list) count.set(d.module, (count.get(d.module) ?? 0) + 1);
  const used = new Map<number, number>();
  const cell = b.w / Math.max(1, list.length);
  const w = 7;
  const devices = list.map((d, i) => {
    const n = count.get(d.module)!;
    const k = used.get(d.module) ?? 0;
    used.set(d.module, k + 1);
    const p = entry(d);
    const to: P2 = [p[0] + (k - (n - 1) / 2) * (w + 2), p[1]];
    const box: Box = { x: b.x + cell * i + (cell - 92) / 2, y: b.y + b.h - devH - 25, w: 92, h: devH };
    return { d, box, to, from: drawDevice(page, d.kind, box) };
  });
  const slot = laneSlots(
    devices.map((d) => d.from[0]),
    devices.map((d) => d.to[0])
  );
  const slots = Math.max(0, ...slot) + 1;
  const laneBottom = b.y + b.h - devH - 35;
  const gap = Math.min(13, 44 / slots);
  devices.forEach(({ from, to }, i) => {
    const lane = laneBottom - (slots - 1 - slot[i]!) * gap;
    drawCable(page, [from, [from[0], lane], [to[0], lane], to], w);
    page.circle(to[0], to[1], 2.6, { fill: PAPER, stroke: INK, lineWidth: 1 });
  });
  devices.forEach(({ d, box }) => {
    const label = { align: "center", minSize: 6.5, maxWidth: cell - 6 } as const;
    const { signal } = d.row;
    fillTextSafe(page, signal.tag, box.x + box.w / 2, b.y + b.h - 12, { ...label, size: 10, font: "bold", color: INK });
    fillTextSafe(page, t(signal.labelKey, signal.labelParams), box.x + box.w / 2, b.y + b.h, { ...label, size: 9, color: INK_SOFT });
  });
  // Name of the PLC with a pointer.
  const lx = Math.min(b.x + b.w - 40, plc[0] + 92);
  const ly = Math.max(b.y + 12, plc[1] - 44);
  page.line(plc[0], plc[1], lx, ly, { stroke: INK, lineWidth: 1.2 });
  page.circle(plc[0], plc[1], 2.6, { fill: INK });
  drawTag(page, lx, ly, g(t, "plc"), 14);
}

// ---------------------------------------------------------------------------
// Raspberry Pi with its boards on a plate
// ---------------------------------------------------------------------------

/** Board (one of each kind) the cable of a signal goes to. */
function piTarget(row: PlanRow): string {
  if (row.cls === "do") return "relay";
  if (row.cls === "di") return "input";
  const type = row.moduleKey.split("#")[0]!;
  return type === "gpio" ? "converter" : type;
}

/** Every kind of board once, with the strips next to them. */
function drawPiAssembly(page: PdfPage, box: Box, plan: WiringPlan): { pi: P2; target: (row: PlanRow) => P2 } {
  const { boards } = piLayout(plan);
  const has = (type: string) => plan.modules.some((m) => m.type === type);
  const front = (["relay", "input"] as const).filter((k) => boards[k] > 0);
  const side = [
    ...(["ads1115", "mcp4728"] as const).filter(has),
    ...(boards.converter ? (["converter"] as const) : []),
    ...(has("mcp23017") ? (["mcp23017"] as const) : []),
  ];
  const depth = Math.max(66 + front.length * 40, side.length * 29 + 4, 92);
  const strips: Pt3 = front.length ? [96, Math.max(side.length * 29 + 6, depth - 22), 0] : [14, 70, 0];
  const plateD = Math.max(depth, strips[1] + 22);
  const cam = fitIsoBounds({ x: [-5, 148], y: [-6, plateD], z: [-3, 26] }, box, { pad: 4, azimuth: 41, elevation: 30 });
  drawSlab(page, cam, { x: -4, y: -5, w: 150, d: plateD + 4, r: 4 }, -2.2, 2.2, "base");
  const at = new Map<string, Pt3>();
  drawRaspberryPi3d(page, cam, 2, 4, 0);
  side.forEach((kind, i) => {
    const y = 2 + i * 29;
    if (kind === "converter") at.set(kind, drawPwm010vModule3d(page, cam, 104, y, 0).vout3d);
    else {
      drawI2cModule3d(page, cam, 102, y, 0, { type: kind });
      at.set(kind, kind === "mcp23017" ? [122, y + 19, 2] : [116, y + 18, 2]);
    }
  });
  front.forEach((kind, i) => {
    at.set(kind, drawSongleRelay8Board3d(page, cam, 4, 68 + i * 40, 0).no3d(4));
  });
  for (const row of [0, 1]) {
    drawScrewTerminalBlock3d(page, cam, { x: strips[0], y: strips[1] + row * 10, z: 0, poles: 9, along: "x", pitch: 3.6, depth: 6.4, height: 5.4 });
  }
  at.set("onewire", [strips[0] + 17, strips[1] + 14, 5.6]);
  return {
    pi: iso([34, 30, 9], cam),
    target: (row) => iso(at.get(piTarget(row)) ?? [44, 60, 2], cam),
  };
}

const BOARD_ICON: Record<BoardKind, PartIconKind> = {
  gpio: "pi",
  relay: "relay_board",
  input: "relay_board",
  converter: "pwm_010v",
  ads1115: "ads_dac",
  mcp4728: "mcp4728",
  mcp23017: "mcp23017",
};

/** Boards on their plate, and the name to write on each of them. */
export function drawPlace(page: PdfPage, area: Box, plan: WiringPlan, t: Translate): void {
  const boards = piBoards(t, plan);
  const steps = ["one", ...(boards.some((b) => b.kind === "relay") ? ["two"] : []), "three", "four"];
  const cols = boards.length > 8 ? 5 : 4;
  const rows = Math.ceil(boards.length / cols);
  const cellH = rows > 3 ? 58 : 70;
  const namesH = 24 + rows * cellH + 6;
  const listH = steps.length * 24;
  const pic: Box = { x: area.x, y: area.y, w: area.w, h: area.h - listH - 14 };
  page.roundRect(pic.x, pic.y, pic.w, pic.h, 8, { fill: PAPER, stroke: INK, lineWidth: 1.1 });
  drawPiAssembly(page, { x: pic.x + 24, y: pic.y + 12, w: pic.w - 48, h: pic.h - namesH - 22 }, plan);
  const top = pic.y + pic.h - namesH;
  page.line(pic.x, top, pic.x + pic.w, top, { stroke: INK, lineWidth: 0.8 });
  page.text(g(t, "place.names"), pic.x + 14, top + 16, { size: 11, font: "bold", color: INK });
  const cw = (pic.w - 16) / cols;
  boards.forEach((board, i) => {
    const x = pic.x + 8 + (i % cols) * cw;
    const y = top + 24 + Math.floor(i / cols) * cellH;
    drawPartSilhouette(page, BOARD_ICON[board.kind], { x: x + 10, y, w: cw - 20, h: cellH - 20 });
    const size = Math.min(8.6, (8.6 * (cw - 16)) / measureText(board.name, 8.6, "bold"));
    drawTag(page, x + cw / 2, y + cellH - 11, board.name, size);
  });
  steps.forEach((key, i) => {
    const y = pic.y + pic.h + 14 + i * 24 + 10;
    drawDisc(page, [area.x + 10, y], i + 1, 8.6);
    page.text(g(t, `place.${key}`), area.x + 27, y + 4.2, { size: 11.5, color: INK, maxWidth: area.w - 30 });
  });
}

// ---------------------------------------------------------------------------
// Rail
// ---------------------------------------------------------------------------

/** Front view with the names, modules left of the PLC. */
function drawRailFront(page: PdfPage, b: Box, plan: WiringPlan): void {
  const io = ioModules(plan);
  const baseUnits = plan.platform === "revpi_core" ? 1 : plan.platform === "revpi_compact" ? 5.2 : 2;
  const unit = Math.min(48, (b.w - 40) / (io.length + baseUnits));
  const w = unit * (io.length + baseUnits);
  const x0 = b.x + (b.w - w) / 2;
  const mid = b.y + b.h / 2;
  page.rect(x0 - 20, mid - 9, w + 40, 18, { fill: GREY_LIGHT, stroke: INK, lineWidth: 1 });
  io.forEach((m, i) => {
    const x = x0 + i * unit;
    page.roundRect(x + 0.8, b.y, unit - 1.6, b.h, 3, { fill: FILL, stroke: INK, lineWidth: 1.2 });
    page.rect(x + unit * 0.24, b.y + 30, unit * 0.52, b.h - 46, { fill: FILL_DARK, stroke: GREY, lineWidth: 0.8 });
    fillTextSafe(page, moduleName(m), x + unit / 2, b.y + 20, {
      size: 11,
      minSize: 5.5,
      font: "bold",
      align: "center",
      maxWidth: unit - 5,
    });
    page.rect(x + unit - Math.min(9, unit * 0.22), b.y - 4, Math.min(18, unit * 0.44), 7, { fill: INK });
  });
  const bx = x0 + io.length * unit;
  const bw = unit * baseUnits;
  page.roundRect(bx + 0.8, b.y, bw - 1.6, b.h, 3, { fill: FILL, stroke: INK, lineWidth: 1.2 });
  fillTextSafe(page, platformName(plan.platform), bx + bw / 2, b.y + 20, {
    size: 11,
    minSize: 5.5,
    font: "bold",
    align: "center",
    maxWidth: bw - 5,
  });
  const s = Math.min(15, bw * 0.3);
  page.rect(bx + bw * 0.16, b.y + 34, s, s, { fill: GREY });
  if (baseUnits > 1) page.rect(bx + bw * 0.16 + s + 5, b.y + 34, s, s, { fill: GREY });
  page.rect(bx + bw * 0.16, b.y + 40 + s, s, s * 0.4, { fill: GREY });
}

export function drawMount(page: PdfPage, area: Box, plan: WiringPlan, t: Translate): void {
  const n = ioModules(plan).length;
  const steps = n ? ["one", "two", "three", "four", "five"] : ["baseOne", "five"];
  const listH = steps.length * 24;
  const frontH = 96;
  const pic: Box = { x: area.x, y: area.y, w: area.w, h: area.h - listH - 14 };
  page.roundRect(pic.x, pic.y, pic.w, pic.h, 8, { fill: PAPER, stroke: INK, lineWidth: 1.1 });
  drawStack(page, { x: pic.x + 24, y: pic.y + 14, w: pic.w - 48, h: pic.h - frontH - 58 }, plan, { extras: false, explode: n > 0 });
  drawRailFront(page, { x: pic.x + 14, y: pic.y + pic.h - frontH - 18, w: pic.w - 28, h: frontH }, plan);
  steps.forEach((key, i) => {
    const y = pic.y + pic.h + 14 + i * 24 + 10;
    drawDisc(page, [area.x + 10, y], i + 1, 8.6);
    page.text(g(t, `mount.${key}`), area.x + 27, y + 4.2, { size: 11.5, color: INK, maxWidth: area.w - 30 });
  });
}

// ---------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------

interface PartItem {
  draw: (page: PdfPage, b: Box) => void;
  qty?: string;
  name: string;
  code?: string;
  add?: number;
}

const PART_NAME: Partial<Record<PartIconKind, string>> = {
  revpi_connect: "base",
  revpi_core: "base",
  revpi_compact: "base",
  revpi_io: "module",
  psu: "psu",
  din_relay: "relay",
  probe: "probe",
  transmitter: "transmitter",
  actuator: "actuator",
};

const mid = (b: Box): P2 => [b.x + b.w / 2, b.y + b.h / 2];

/** Name and code of a Raspberry Pi part. */
const PI_PART: Partial<Record<PartIconKind, [name: string, code?: string]>> = {
  pi: ["pi"],
  mcp23017: ["expander", "MCP23017"],
  ads_dac: ["adc", "ADS1115"],
  mcp4728: ["dac", "MCP4728"],
  pwm_010v: ["converter"],
  probe: ["probe1w", "DS18B20"],
  transmitter: ["transmitter", "4–20 mA"],
  psu: ["psu"],
};

function planPartsPi(plan: WiringPlan, t: Translate): PartItem[] {
  return plan.parts.map((p) => {
    const kind = classifyPartIcon(p.name);
    const base = { draw: (page: PdfPage, b: Box) => drawPartSilhouette(page, kind, b), qty: `${p.qty}×`, add: p.add };
    if (kind === "relay_board") return { ...base, name: g(t, p.name.includes("input board") ? "part.inputBoard" : "part.relayBoard") };
    if (kind === "resistor") return { ...base, name: g(t, "part.resistor"), code: p.name.startsWith("150") ? "150 Ω, 0.1 %" : "4.7 kΩ" };
    const [name, code] = PI_PART[kind] ?? ["module"];
    return { ...base, name: g(t, `part.${name}`), code };
  });
}

function planParts(plan: WiringPlan, t: Translate): PartItem[] {
  if (plan.platform === "raspberry_pi") return planPartsPi(plan, t);
  return plan.parts.map((p) => {
    const kind = classifyPartIcon(p.name);
    const voltage = kind === "transmitter" && plan.modules.some((m) => m.type === "revpi_mio" && m.rows.some((r) => r.cls === "ai"));
    const key = voltage ? "voltageSensor" : (PART_NAME[kind] ?? "module");
    const own = kind === "revpi_io" ? (p.name.match(/^RevPi \w+/)?.[0] ?? p.name) : undefined;
    return {
      draw: (page, b) => drawPartSilhouette(page, kind, b),
      qty: `${p.qty}×`,
      name: own ?? g(t, `part.${key}`),
      code: own ? g(t, "part.module") : key === "base" ? platformName(plan.platform) : key === "probe" ? "Pt100" : key === "transmitter" ? "4–20 mA" : undefined,
      add: p.add,
    };
  });
}

const HOLE_ENDS = new Set<string>(["hole", "screw", "plug", "earth", ...Object.keys(STRIPS)]);
const tens = (n: number) => Math.ceil((n * 1.1) / 10) * 10;

function smallParts(cards: readonly GuideCard[], t: Translate): PartItem[] {
  const strips = new Map<StripKind, number>();
  let clips = 0;
  let ferrules = 0;
  let earth = 0;
  let jumpers = 0;
  for (const card of cards) {
    const times = card.repeat?.length ?? 1;
    if (card.wires.some((l) => l.to.kind === "clip" || l.from.kind === "clip")) clips += times;
    jumpers += times * card.wires.filter((l) => l.from.kind === "pin" || l.to.kind === "pin").length;
    for (const end of card.wires.flatMap((l) => [l.from, l.to])) {
      if (end.kind in STRIPS) strips.set(end.kind as StripKind, (strips.get(end.kind as StripKind) ?? 0) + times);
      if (end.kind === "earth") earth += times;
      if (HOLE_ENDS.has(end.kind)) ferrules += times;
    }
  }
  const strip = (kind: StripKind, count: number): PartItem => ({
    draw: (page, b) => {
      const [cx, cy] = mid(b);
      const w = stripWidth(3);
      scaled(page, cx, cy, Math.min(1, b.w / w), () =>
        drawStrip(page, cx - w / 2, cy - 15, { ...STRIPS[kind], holes: 3, entry: "bottom", labelAt: "left" })
      );
    },
    qty: "1×",
    name: stripName(t, kind),
    code: g(t, "part.holes", { count }),
  });
  const items: PartItem[] = (Object.keys(STRIPS) as StripKind[]).flatMap((k) => (strips.has(k) ? [strip(k, strips.get(k)!)] : []));
  if (earth) {
    items.push({
      draw: (page, b) => {
        const [cx, cy] = mid(b);
        drawEarthTerminal(page, cx - 36, cy - 15, g(t, "earth"));
      },
      qty: "1×",
      name: g(t, "part.earth"),
      code: g(t, "part.holes", { count: earth }),
    });
  }
  if (clips) {
    items.push({
      draw: (page, b) => {
        const [cx, cy] = mid(b);
        scaled(page, cx, cy, 1.3, () => drawClip(page, cx, cy - 15));
      },
      qty: `${clips}×`,
      name: g(t, "part.clip"),
    });
  }
  if (jumpers) {
    items.push({
      draw: (page, b) => {
        const [cx, cy] = mid(b);
        for (const dy of [-13, 0, 13]) drawJumper(page, { x: cx - 30, y: cy + dy - 6, w: 60, h: 12 });
      },
      qty: `${tens(jumpers)}×`,
      name: g(t, "part.jumper"),
    });
  }
  items.push(
    {
      draw: (page, b) => {
        const [cx, cy] = mid(b);
        for (const dy of [-12, 0, 12]) drawFerruleWire(page, { x: cx - 24, y: cy + dy - 6, w: 48, h: 12 });
      },
      qty: `${tens(ferrules)}×`,
      name: g(t, "part.ferrule"),
      code: "0.5–0.75 mm²",
    },
    {
      draw: (page, b) => {
        const [, cy] = mid(b);
        (["plus", "minus", "signal"] as const).forEach((look, i) =>
          drawWire(page, [[b.x + 4, cy + (i - 1) * 13], [b.x + b.w - 4, cy + (i - 1) * 13]], look, 6)
        );
      },
      name: g(t, "part.wire"),
      code: "0.5–0.75 mm²",
    }
  );
  return items;
}

/** Plate with four spacers. */
function drawPlatePiece(page: PdfPage, b: Box): void {
  const cam = fitIsoBounds({ x: [0, 60], y: [0, 44], z: [-3, 9] }, b, { pad: 2, azimuth: 41, elevation: 30 });
  drawSlab(page, cam, { x: 0, y: 0, w: 60, d: 44, r: 3 }, -2.4, 2.4, "base");
  for (const [x, y] of [[12, 10], [48, 10], [12, 34], [48, 34]] as const) drawHexPrism(page, cam, x, y, 3, 0, 7, "focus");
}

function tools(t: Translate): PartItem[] {
  const tool = (key: string, fn: (page: PdfPage, x: number, y: number) => void, s: number): PartItem => ({
    draw: (page, b) => {
      const [cx, cy] = mid(b);
      scaled(page, cx, cy, s, () => fn(page, cx, cy));
    },
    name: g(t, `part.${key}`),
    code: g(t, "part.tool"),
  });
  return [tool("toolDriver", drawScrewdriver, 1), tool("toolStripper", drawStripper, 0.85), tool("toolCrimp", drawCrimper, 0.85)];
}

export function drawParts(page: PdfPage, area: Box, plan: WiringPlan, cards: readonly GuideCard[], t: Translate): void {
  const own = planParts(plan, t);
  const base: PartItem =
    plan.platform === "raspberry_pi"
      ? { draw: drawPlatePiece, qty: "1×", name: g(t, "part.plate") }
      : { draw: drawDinRailPiece, qty: "1×", name: g(t, "part.rail") };
  const items = [own[0]!, base, ...own.slice(1), ...smallParts(cards, t), ...tools(t)];
  const cols = 3;
  const gap = 9;
  const rows = Math.ceil(items.length / cols);
  const w = (area.w - gap * (cols - 1)) / cols;
  const h = Math.min(116, (area.h - gap * (rows - 1)) / rows);
  items.forEach((item, i) => {
    const x = area.x + (i % cols) * (w + gap);
    const y = area.y + Math.floor(i / cols) * (h + gap);
    page.roundRect(x, y, w, h, 6, { fill: PAPER, stroke: GREY, lineWidth: 0.9 });
    const iw = 70;
    item.draw(page, { x: x + 7, y: y + 9, w: iw, h: h - 18 });
    const tx = x + iw + 14;
    const tw = x + w - 7 - tx;
    // Long compound words must fit on one line too.
    const longest = Math.max(...item.name.split(/\s+/).map((word) => measureText(word, 9.6, "bold")));
    const size = Math.min(9.6, (9.6 * tw) / longest);
    const lines = wrapText(item.name, tw + 0.1, size, "bold").slice(0, 3);
    const rest = lines.length * 11.4 + (item.code ? 11 : 0) + (item.add ? 14 : 0);
    // In a low tile the number gives way first.
    const qtyH = item.qty ? Math.max(14, Math.min(21, h - 6 - rest)) : 0;
    let ty = y + (h - qtyH - rest) / 2;
    if (item.qty) {
      page.text(item.qty, tx, ty + qtyH * 0.72, { size: qtyH * 0.86, font: "bold", color: INK });
      ty += qtyH;
    }
    for (const line of lines) {
      page.text(line, tx, ty + 8.6, { size, font: "bold", color: INK });
      ty += 11.4;
    }
    if (item.code) {
      fillTextSafe(page, item.code, tx, ty + 8.4, { size: 8.8, minSize: 6.8, color: INK_SOFT, maxWidth: tw });
      ty += 11;
    }
    if (item.add) {
      drawCart(page, tx, ty + 3, 0.72);
      const text = `${item.add}× ${g(t, "part.buy")}`;
      page.text(text, tx + 13, ty + 10.6, { size: Math.min(8.4, (8.4 * (tw - 13)) / measureText(text, 8.4, "bold")), font: "bold", color: INK });
    }
  });
}
