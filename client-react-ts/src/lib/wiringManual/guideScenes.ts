/**
 * Big pictures of the guide: the cover (devices with their cables to the PLC),
 * how the PLC is put together, and the parts.
 */
import { boardSpec } from "../boardLayout";
import type { PlanModuleType, PlanRow, WiringPlan } from "../plcWiringPlan";
import { deviceCards, g, pinsOf, STRIPS, stripName, type GuideCard, type StripKind, type Translate } from "./guideCards";
import { deviceKind, drawDevice, type DeviceKind } from "./guideDevices";
import {
  bend,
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
import { drawRail, railModules } from "./guideWhere";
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
import { drawHexPrism, drawOnFaceY, drawScrewTerminalBlock3d, drawSlab, fitIsoBounds, iso, type IsoCamera, type Pt3 } from "./isoEngine";
import { drawCart, drawCrimper, drawFerruleWire, drawJumper, drawScrewdriver, drawStripper, scaled } from "./manualPictos";
import { fillTextSafe, GREY, GREY_LIGHT, INK, INK_SOFT, PAPER } from "./manualStyle";
import { measureText, wrapText, type PdfPage } from "./pdfWriter";

function drawStack(page: PdfPage, box: Box, plan: WiringPlan, opts: { extras: boolean; explode?: boolean }) {
  const n = railModules(plan).length;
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
  if (plan.platform !== "raspberry_pi") return railModules(plan).map((m) => m.rows);
  const out = new Map<string, PlanRow[]>();
  for (const row of plan.rows) out.set(piTarget(row), [...(out.get(piTarget(row)) ?? []), row]);
  return [...out.values()];
}

/** Up to five devices, spread over the modules and as different as possible. */
function coverDevices(plan: WiringPlan): { row: PlanRow; kind: DeviceKind; module: number }[] {
  const io = rowsByTarget(plan);
  const perModule = io.map((rows) => {
    const seen = new Set<DeviceKind>();
    const list = rows.flatMap((row) => {
      const kind = deviceKind(row);
      if (seen.has(kind)) return [];
      seen.add(kind);
      return [{ row, kind }];
    });
    // The cover draws one converter, and a converter takes one device.
    return plan.platform === "raspberry_pi" && rows[0] && piTarget(rows[0]) === "converter" ? list.slice(0, 1) : list;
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

/** Width of a cover cable. */
const COVER_W = 7;
/** Where a cable's jacket ends: this far below the plug and in front of it, side by side. */
const JACKET = { drop: 3.6, front: 1.6, slot: 5.1 } as const;
/**
 * Cores between the jacket and the PLC. A core leaves its hole straight out,
 * bends down and hangs in front of the plug; a core from a higher hole hangs in
 * front of those below it (`out` grows by `step`). `ferrule` is the metal end.
 */
const CORE = { w: 1.5, gap: 1.9, out: 0.75, step: 1.0, ferrule: 0.9, under: 0.6 } as const;

type CoverDevice = ReturnType<typeof coverDevices>[number];
type Stack = ReturnType<typeof drawRevPiDinStack3d>;

/** Where a cable ends on the PLC, and what is drawn there once every cable is in. */
interface CableEnd {
  to: P2;
  finish: () => void;
}

/** One hole (or X2 pole) a cover cable's core goes into. */
interface CoreEnd {
  device: CoverDevice;
  /** Where the wire goes in, and the way it comes out of there (`+y` for the plug). */
  at: Pt3;
  /** Column it hangs in: holes in one column hang one in front of the other. */
  column: string;
  /** Height for the order in its column (higher holes hang in front). */
  z: number;
  /** For an X2 pole: the wire first runs back over the front of the module. */
  pole: boolean;
}

/** The holes (or X2 pole) a device's card puts wires in, on its module. */
function coreEnds(stack: Stack, d: CoverDevice, type: PlanModuleType, card: GuideCard | undefined): CoreEnd[] {
  const pins = boardSpec(type)?.pins ?? [];
  const out: CoreEnd[] = [];
  for (const n of card?.holes ?? []) {
    const pin = pins.find((p) => p.n === n);
    if (!pin) continue;
    const at = stack.moduleHole3d(d.module, pin.row, pin.side);
    out.push({ device: d, at, column: pin.side, z: at[2], pole: false });
  }
  if (card?.pole !== undefined) {
    const at = stack.modulePole3d(d.module, card.pole);
    out.push({ device: d, at, column: `X2-${card.pole}`, z: at[2], pole: true });
  }
  return out;
}

/** A core: white edge, black wire, grey middle, and a metal ferrule where it goes in. */
function drawCore(page: PdfPage, pts: readonly P2[], ferrule?: readonly [P2, P2], radius = 2.4): void {
  const base = { lineCap: "butt", lineJoin: "round" } as const;
  const path = bend(pts, radius);
  page.polyline(path, { stroke: PAPER, lineWidth: CORE.w + 1.3, ...base });
  page.polyline(path, { stroke: INK, lineWidth: CORE.w, ...base });
  page.polyline(path, { stroke: "#B9B9BE", lineWidth: CORE.w * 0.48, ...base });
  if (!ferrule) return;
  const [a, b] = ferrule;
  page.line(a[0], a[1], b[0], b[1], { stroke: INK, lineWidth: CORE.w + 1.1, lineCap: "butt" });
  page.line(a[0], a[1], b[0], b[1], { stroke: GREY_LIGHT, lineWidth: CORE.w * 0.6, lineCap: "butt" });
}

/**
 * RevPi: every cable ends a little below the plug of its module, and its cores
 * go into the holes the device's card wires. Sorts `list` so that neither the
 * cables nor the cores cross.
 */
function revpiCableEnds(
  page: PdfPage,
  cam: IsoCamera,
  stack: Stack,
  list: CoverDevice[],
  plan: WiringPlan,
  t: Translate
): CableEnd[] {
  const mods = railModules(plan);
  const cards = new Map<number, GuideCard[]>();
  const cardOf = (d: CoverDevice): GuideCard | undefined => {
    const m = mods[d.module];
    if (!m) return undefined;
    let all = cards.get(d.module);
    if (!all) {
      all = deviceCards(t, m);
      cards.set(d.module, all);
    }
    return all[m.rows.indexOf(d.row)];
  };
  const endsOf = new Map<CoverDevice, CoreEnd[]>();
  for (const d of list) {
    const m = mods[d.module];
    endsOf.set(d, m ? coreEnds(stack, d, m.type, cardOf(d)) : []);
  }

  // How far in front of the plug each core hangs: in a column, every core
  // passes in front of the holes below it that are in use.
  const out = new Map<CoreEnd, number>();
  const byColumn = new Map<string, CoreEnd[]>();
  for (const e of [...endsOf.values()].flat()) {
    const key = `${e.device.module}:${e.column}`;
    byColumn.set(key, [...(byColumn.get(key) ?? []), e]);
  }
  for (const column of byColumn.values()) {
    column.sort((a, b) => a.z - b.z).forEach((e, rank) => out.set(e, CORE.out + rank * CORE.step));
  }
  /** Down from the hole to just under the plug: that is where the core hangs. */
  const hang = (e: CoreEnd): Pt3 => {
    const plug = stack.modulePlug3d(e.device.module);
    return [e.at[0], plug.y + out.get(e)!, plug.z0 - CORE.under];
  };
  const sx = (p: Pt3) => iso(p, cam)[0];
  const meanX = (d: CoverDevice) => {
    const list = endsOf.get(d)!;
    return list.length ? list.reduce((sum, e) => sum + sx(hang(e)), 0) / list.length : 0;
  };
  list.sort((p, q) => p.module - q.module || meanX(p) - meanX(q));

  const count = new Map<number, number>();
  for (const d of list) count.set(d.module, (count.get(d.module) ?? 0) + 1);
  const used = new Map<number, number>();
  const result = list.map((d) => {
    const n = count.get(d.module)!;
    const k = used.get(d.module) ?? 0;
    used.set(d.module, k + 1);
    const plug = stack.modulePlug3d(d.module);
    const x = (plug.x0 + plug.x1) / 2 + (k - (n - 1) / 2) * JACKET.slot;
    return { d, to: iso([x, plug.y + JACKET.front, plug.z0 - JACKET.drop], cam) };
  });

  return result.map(({ d, to }) => ({
    to,
    finish: () => {
      // Cores leave the jacket in the order of where they hang, so none crosses.
      const cores = [...endsOf.get(d)!].sort((a, b) => sx(hang(a)) - sx(hang(b)));
      // Cores that hang further in front are drawn last.
      const drawn = cores.map((e, j) => ({ e, j })).sort((a, b) => out.get(a.e)! - out.get(b.e)!);
      for (const { e, j } of drawn) {
        const start: P2 = [to[0] + (j - (cores.length - 1) / 2) * CORE.gap, to[1]];
        const plug = stack.modulePlug3d(e.device.module);
        const front = plug.y + out.get(e)!;
        const [x, y, z] = e.at;
        // In front of the hole (or of the X2 pole, over the front of the module).
        const turn: Pt3 = [x, front, z];
        const route: Pt3[] = e.pole
          ? [hang(e), turn, [x, y + CORE.ferrule, z], e.at]
          : [hang(e), turn, e.at];
        const pts = [start, ...route.map((p) => iso(p, cam))];
        const tip = iso(e.at, cam);
        const back = iso([x, y + CORE.ferrule, z], cam);
        drawCore(page, pts, [back, tip]);
      }
    },
  }));
}

/** A terminal on the Raspberry Pi plate that a cover cable's core goes into. */
interface PiEntry {
  /** Where the wire goes in. */
  at: Pt3;
  /** `face`: a screw terminal, the wire comes in from the front (+y). `pin`: the top of a plug on a header pin. */
  kind: "face" | "pin";
  /** Front edge of the board: the cable ends in front of it. */
  edge: number;
  /** Board the terminal is on. */
  board: string;
}

/**
 * Cable ends on the Raspberry Pi plate. The jacket lies on the plate (`low`),
 * `jacket` in front of its board; the cores come up to `front` in front of the
 * board and go into their terminals. `slot`: least distance between two
 * jackets at one board. `arc`: bend of a core that goes over a board.
 */
const PI_CORE = { low: 0.7, front: 2.0, ferrule: 1.6, jacket: 4.4, slot: 6.6, arc: 6 } as const;

/** Raspberry Pi: every cable lies on the plate in front of its board, and its cores go into the board's terminals. */
function piCableEnds(page: PdfPage, cam: IsoCamera, list: CoverDevice[], entriesOf: (row: PlanRow) => PiEntry[]): CableEnd[] {
  const entries = new Map(list.map((d) => [d, entriesOf(d.row)] as const));
  const meanX = (d: CoverDevice) => {
    const e = entries.get(d)!;
    return e.reduce((sum, x) => sum + x.at[0], 0) / Math.max(1, e.length);
  };
  // Jackets in front of their terminals, and apart from each other at one board.
  const jacket = new Map<CoverDevice, Pt3>();
  const byBoard = new Map<string, CoverDevice[]>();
  for (const d of list) {
    const first = entries.get(d)![0];
    if (first) byBoard.set(first.board, [...(byBoard.get(first.board) ?? []), d]);
  }
  for (const group of byBoard.values()) {
    group.sort((p, q) => meanX(p) - meanX(q));
    let last = -Infinity;
    for (const d of group) {
      last = Math.max(meanX(d), last + PI_CORE.slot);
      jacket.set(d, [last, entries.get(d)![0]!.edge + PI_CORE.jacket, PI_CORE.low]);
    }
  }
  const toOf = (d: CoverDevice): P2 => iso(jacket.get(d) ?? [44, 64, PI_CORE.low], cam);
  list.sort((p, q) => toOf(p)[0] - toOf(q)[0]);
  return list.map((d) => {
    const to = toOf(d);
    return {
      to,
      finish: () => {
        // Cores leave the jacket in the order of their terminals, so none crosses.
        const cores = [...entries.get(d)!].sort((a, b) => iso(a.at, cam)[0] - iso(b.at, cam)[0]);
        cores.forEach((e, j) => {
          const start: P2 = [to[0] + (j - (cores.length - 1) / 2) * CORE.gap, to[1]];
          const [x, y, z] = e.at;
          const ahead = e.edge + PI_CORE.front;
          if (e.kind === "pin") {
            // Up in front of the board, over it, and down into the plug.
            const route: Pt3[] = [[x, ahead, z + 1.6], [x, y, z + 2.4], e.at];
            drawCore(page, [start, ...route.map((q) => iso(q, cam))], undefined, PI_CORE.arc);
            return;
          }
          const route: Pt3[] = [[x, ahead, z], e.at];
          drawCore(page, [start, ...route.map((q) => iso(q, cam))], [iso([x, y + PI_CORE.ferrule, z], cam), iso(e.at, cam)]);
        });
      },
    };
  });
}

export function drawCoverScene(page: PdfPage, b: Box, plan: WiringPlan, t: Translate): void {
  const list = coverDevices(plan);
  const devH = Math.min(118, b.h * 0.34);
  const topH = b.h - devH - 72;
  const top: Box = { x: b.x + 10, y: b.y, w: b.w - 20, h: topH };
  let ends: CableEnd[];
  let plc: P2;
  if (plan.platform === "raspberry_pi") {
    const scene = drawPiAssembly(page, top, plan, list.map((d) => d.row));
    ends = piCableEnds(page, scene.cam, list, scene.entries);
    plc = scene.pi;
  } else {
    const { cam, stack } = drawStack(page, top, plan, { extras: true });
    ends = revpiCableEnds(page, cam, stack, list, plan, t);
    plc = iso(stack.baseRoof3d, cam);
  }

  const cell = b.w / Math.max(1, list.length);
  const devices = list.map((d, i) => {
    const box: Box = { x: b.x + cell * i + (cell - 92) / 2, y: b.y + b.h - devH - 25, w: 92, h: devH };
    return { d, box, to: ends[i]!.to, from: drawDevice(page, d.kind, box) };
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
    drawCable(page, [from, [from[0], lane], [to[0], lane], to], COVER_W, "sleeve");
  });
  for (const end of ends) end.finish();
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

/** A terminal of a cover device: `index` is the channel of a relay or input board, else 0. */
interface PiTerminal {
  board: string;
  index: number;
  pole: number;
}

/**
 * Terminals the cover's devices use. Only one board of each kind is drawn, so a
 * signal of a second board takes the closest free terminal of this one.
 */
function piTerminals(plan: WiringPlan, rows: readonly PlanRow[]): Map<PlanRow, PiTerminal[]> {
  const { slot } = piLayout(plan);
  const taken = new Map<string, Set<number>>();
  const take = (board: string, want: number, count: number): number => {
    const used = taken.get(board) ?? new Set<number>();
    taken.set(board, used);
    for (let d = 0; d < count; d++) {
      const free = [want + d, want - d].find((i) => i >= 0 && i < count && !used.has(i));
      if (free !== undefined) {
        used.add(free);
        return free;
      }
    }
    return want;
  };
  const out = new Map<PlanRow, PiTerminal[]>();
  for (const row of rows) {
    const via = slot.get(row.signal.id);
    const type = row.moduleKey.split("#")[0] as PlanModuleType;
    if (via && via.kind !== "converter") {
      const index = take(via.kind, via.channel - 1, 8);
      // A relay switches between COM and NO; an input board takes the contact on one screw.
      const poles = via.kind === "relay" ? [1, 2] : [1];
      out.set(row, poles.map((pole) => ({ board: via.kind, index, pole })));
    } else if (via) {
      out.set(row, [0, 1].map((pole) => ({ board: "converter", index: 0, pole })));
    } else if (row.cls === "rtd") {
      // 3.3 V, DATA and GND: three holes of the front strips.
      const first = 3 * take("strips", 1, 3);
      out.set(row, [0, 1, 2].map((i) => ({ board: "strips", index: 0, pole: first + i })));
    } else if (type === "ads1115" || type === "mcp4728") {
      const pin = pinsOf(type, row.channelId).get("main") ?? 7;
      out.set(row, [{ board: type, index: 0, pole: 6 + take(type, pin - 7, 4) }]);
    }
  }
  return out;
}

/** Plug of a jumper wire on a header pin; returns the top, where its wire comes out. */
function drawPinPlug(page: PdfPage, cam: IsoCamera, pin: Pt3, base: number): Pt3 {
  const half = 1.05;
  const top = base + 8.4;
  drawSlab(page, cam, { x: pin[0] - half, y: pin[1] - half, w: half * 2, d: half * 2, r: 0.2 }, base, top - base, "ink");
  return [pin[0], pin[1], top];
}

/** Wire openings at the front of a row of screw terminals. */
function drawOpenings(page: PdfPage, cam: IsoCamera, x: number, face: number, poles: number, pitch: number): void {
  for (let i = 0; i < poles; i++) {
    drawOnFaceY(page, cam, face + 0.04, x + 0.5 + (i + 0.2) * pitch, 1.0, pitch * 0.6, 2.4, { fill: "#27272A" });
  }
}

/**
 * Every kind of board once, with the strips next to them. `cover`: devices
 * whose terminals are drawn in use, and whose cores `entries` gives.
 */
function drawPiAssembly(
  page: PdfPage,
  box: Box,
  plan: WiringPlan,
  cover: readonly PlanRow[] = []
): { pi: P2; cam: IsoCamera; entries: (row: PlanRow) => PiEntry[] } {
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
  const terminals = piTerminals(plan, cover);
  const usedOn = (board: string) => [...terminals.values()].flat().filter((term) => term.board === board);
  const entryAt = new Map<string, (term: PiTerminal) => PiEntry>();
  drawRaspberryPi3d(page, cam, 2, 4, 0);
  side.forEach((kind, i) => {
    const y = 2 + i * 29;
    if (kind === "converter") {
      const unit = drawPwm010vModule3d(page, cam, 104, y, 0);
      entryAt.set(kind, (term) => ({ at: unit.out3d(term.pole), kind: "face", edge: y + 26, board: kind }));
    } else {
      const unit = drawI2cModule3d(page, cam, 102, y, 0, { type: kind });
      // Plugs from the back, so a nearer one hides a further one.
      const plugs = new Map(
        usedOn(kind)
          .sort((a, b) => a.pole - b.pole)
          .map((term) => [term.pole, drawPinPlug(page, cam, unit.pin3d(term.pole), 3.45)] as const)
      );
      entryAt.set(kind, (term) => ({ at: plugs.get(term.pole) ?? unit.pin3d(term.pole), kind: "pin", edge: y + 19.5, board: kind }));
    }
  });
  front.forEach((kind, i) => {
    const y = 68 + i * 40;
    const used = usedOn(kind).map((term) => [term.index, term.pole] as const);
    const board = drawSongleRelay8Board3d(page, cam, 4, y, 0, cover.length ? { used } : {});
    entryAt.set(kind, (term) => ({ at: board.entry3d(term.index, term.pole), kind: "face", edge: y + 56 * 0.58, board: kind }));
  });
  const used = new Set(usedOn("strips").map((term) => term.pole));
  for (const row of [0, 1]) {
    const y = strips[1] + row * 10;
    drawScrewTerminalBlock3d(page, cam, {
      x: strips[0],
      y,
      z: 0,
      poles: 9,
      along: "x",
      pitch: 3.6,
      depth: 6.4,
      height: 5.4,
      activePoles: row === 1 ? used : undefined,
    });
    drawOpenings(page, cam, strips[0], y + 6.4, 9, 3.6);
  }
  const face = strips[1] + 16.4;
  entryAt.set("strips", (term) => ({ at: [strips[0] + 0.5 + (term.pole + 0.5) * 3.6, face, 2.2], kind: "face", edge: face, board: "strips" }));
  return {
    pi: iso([34, 30, 9], cam),
    cam,
    entries: (row) =>
      (terminals.get(row) ?? []).flatMap((term) => {
        const at = entryAt.get(term.board);
        return at ? [at(term)] : [];
      }),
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
  page.roundRect(pic.x, pic.y, pic.w, pic.h, 8, { stroke: GREY, lineWidth: 0.8 });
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
export function drawMount(page: PdfPage, area: Box, plan: WiringPlan, t: Translate): void {
  const n = railModules(plan).length;
  const steps = n ? ["one", "two", "three", "four", "five"] : ["baseOne", "five"];
  const listH = steps.length * 24;
  const frontH = 96;
  const pic: Box = { x: area.x, y: area.y, w: area.w, h: area.h - listH - 14 };
  page.roundRect(pic.x, pic.y, pic.w, pic.h, 8, { stroke: GREY, lineWidth: 0.8 });
  drawStack(page, { x: pic.x + 24, y: pic.y + 14, w: pic.w - 48, h: pic.h - frontH - 58 }, plan, { extras: false, explode: n > 0 });
  drawRail(page, { x: pic.x + 14, y: pic.y + pic.h - frontH - 18, w: pic.w - 28, h: frontH }, "center", plan);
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
    page.roundRect(x, y, w, h, 6, { stroke: GREY, lineWidth: 0.8 });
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
