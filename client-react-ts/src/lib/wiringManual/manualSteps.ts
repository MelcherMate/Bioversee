/**
 * Turns a wiring plan into the steps of the assembly manual: which boards a
 * step shows, which wires it adds (numbered), and which parts it uses.
 *
 * Raspberry Pi: the Pi pins of the I²C and 1-Wire buses are the ones the
 * website's board view uses (PI_BUS_PINS), so both always agree.
 */
import { moduleIndex, PI_BUS_PINS } from "../boardLayout";
import type { PlanModule, PlanRow, WiringPlan } from "../plcWiringPlan";
import type { PartIconKind } from "./hardwareDrawings";
import {
  breakoutBlock,
  deviceBlock,
  headerBlock,
  inputBoardBlock,
  probeBlock,
  pwmConverterBlock,
  relayContactsBlock,
  relayInputBlock,
  resistorBlock,
  supplyBlock,
  transmitterBlock,
  type Block,
  type DeviceIcon,
  type Side,
} from "./manualBlocks";
import { endText, type Net, type NetEnd, type Scene } from "./manualRouter";
import type { WireKind } from "./manualStyle";

export type Translate = (key: string, fallback: string, params?: Record<string, unknown>) => string;

export type StepPartKind = PartIconKind | "jumper" | "wire";

export interface StepPart {
  kind: StepPartKind;
  qty: number;
}

export interface WireRow {
  marker: number;
  kind: WireKind;
  from: { name: string; label: string };
  to: { name: string; label: string };
  /** Plant tag + signal, or a note such as the I²C address. */
  unit: string | null;
}

/** What the small overview drawing highlights. */
export type FocusKey = "pi" | "i2c" | "relay" | "pwm" | "onewire";

export interface ManualStep {
  key: string;
  /** Short step title: board names, addresses, signal kind. */
  label: string;
  parts: StepPart[];
  focus: FocusKey[];
  scene: Scene | null;
  rows: WireRow[];
  /** Pinout reference: Pi pins this manual uses. */
  pinout?: ReadonlySet<number>;
}

/** Engineering short codes for plant signals (device captions). */
export const SIGNAL_CODE: Record<string, string> = {
  rotor: "RPM",
  aerator: "AIR",
  temperature: "T",
  ph: "pH",
  pressure: "P",
  dissolvedOxygen: "DO₂",
  orp: "ORP",
  conductivity: "EC",
  ammonia: "NH₄",
  nitrate: "NO₃",
  chlorine: "Cl₂",
  cod: "COD",
  level: "LVL",
  levelHydrostatic: "LVL",
  floatLevel: "FLT",
  uvLamp: "UV",
  uvIntensity: "UV%",
  permeatePump: "PERM",
  backwashValve: "BW",
  tmp: "TMP",
  uvIrradiance: "UV",
  turbidity: "NTU",
  position: "POS",
  positionFb: "POS",
  run: "RUN",
  runFb: "RUN",
  open: "OPEN",
  openFb: "OPEN",
  circPump: "CIRC",
  heating: "HEAT",
  cooling: "COOL",
  doseAcid: "ACID",
  doseBase: "BASE",
};

function baseKey(key: string): string {
  return key.replace(/_p\d+$/, "").replace(/_\d+$/, "");
}

export function signalCode(row: PlanRow): string {
  const code = SIGNAL_CODE[baseKey(row.signal.key)] ?? row.signal.key.slice(0, 5).toUpperCase();
  const port = row.signal.labelParams?.port;
  return port && row.signal.labelKey === "wiring.sig.atPort" ? `${code} N${port}` : code;
}

function signalLabel(row: PlanRow, tr: Translate): string {
  return tr(row.signal.labelKey, signalCode(row), row.signal.labelParams);
}

function unitText(row: PlanRow, tr: Translate): string {
  return `${row.signal.tag} · ${signalLabel(row, tr)}`;
}

function deviceIcon(row: PlanRow): DeviceIcon {
  switch (row.signal.agentName) {
    case "pumpRun":
    case "jacketCirculation":
    case "permeatePump":
    case "doseAcid":
    case "doseBase":
      return "pump";
    case "compressorRun":
    case "aerator":
      return "compressor";
    case "open":
    case "backwashValve":
    case "valvePosition":
      return "valve";
    case "jacketHeating":
      return "heater";
    case "jacketCooling":
      return "cooler";
    case "uvLamp":
    case "uvIntensity":
      return "lamp";
    case "rotor":
      return "motor";
    default:
      return "generic";
  }
}

/** Content width available to a scene (pt). */
export const SCENE_WIDTH = 503;

// ---------------------------------------------------------------------------
// Helpers shared by the steps
// ---------------------------------------------------------------------------

/** Builds a scene's nets with running marker numbers and per-end notes. */
class NetBuilder {
  nets: Net[] = [];
  notes = new Map<string, string>();
  private n = 0;

  add(kind: WireKind, ends: NetEnd[], unit: string | null = null): Net | null {
    if (ends.length < 2) return null;
    this.n += 1;
    const net: Net = { id: `n${this.n}`, kind, marker: this.n, ends, unit };
    this.nets.push(net);
    return net;
  }

  note(end: NetEnd, text: string): void {
    this.notes.set(`${end.block}:${end.term}`, text);
  }
}

/**
 * Step title: what the step connects, row by row as drawn from top to
 * bottom ("Pi → ADS1115 #1 · ADS1115 #2", "RELAY → DP-101 · K-101").
 */
function stepTitle(scene: Scene): string {
  const rows: string[] = [];
  for (const row of scene.rows) {
    const names = row
      .map((b) => (b.heading === undefined ? b.name : b.heading))
      .filter((n): n is string => Boolean(n));
    if (names.length) rows.push([...new Set(names)].join(" · "));
  }
  return rows.join(" → ");
}

function rowsOf(scene: Scene, nets: NetBuilder): WireRow[] {
  const rows: WireRow[] = [];
  for (const net of nets.nets) {
    const [src, ...rest] = net.ends;
    if (!src) continue;
    for (const end of rest) {
      rows.push({
        marker: net.marker,
        kind: net.kind,
        from: endText(scene, src),
        to: endText(scene, end),
        unit: nets.notes.get(`${end.block}:${end.term}`) ?? net.unit ?? null,
      });
    }
  }
  return rows;
}

/** Wires per step: jumper wires between header pins, otherwise stripped wires. */
function wireParts(scene: Scene, nets: NetBuilder): StepPart[] {
  const kindOf = (e: NetEnd) => {
    for (const row of scene.rows) {
      const b = row.find((x) => x.id === e.block);
      if (b) return b.terminals.find((t) => t.id === e.term)?.kind ?? "screw";
    }
    return "screw";
  };
  let jumpers = 0;
  let wires = 0;
  for (const net of nets.nets) {
    const [src, ...rest] = net.ends;
    if (!src) continue;
    for (const e of rest) {
      if (kindOf(src) === "pin" && kindOf(e) === "pin") jumpers += 1;
      else wires += 1;
    }
  }
  const out: StepPart[] = [];
  if (jumpers) out.push({ kind: "jumper", qty: jumpers });
  if (wires) out.push({ kind: "wire", qty: wires });
  return out;
}

/** Free Pi power pins: every pin takes one jumper. */
class PiPins {
  private used = new Set<number>([
    PI_BUS_PINS.i2c3v3.pin,
    PI_BUS_PINS.i2cGnd.pin,
    PI_BUS_PINS.sda.pin,
    PI_BUS_PINS.scl.pin,
    PI_BUS_PINS.ow3v3.pin,
    PI_BUS_PINS.owData.pin,
    PI_BUS_PINS.owGnd.pin,
  ]);

  private take(pool: number[], near: number): number {
    const col = (p: number) => (p - 1) >> 1;
    const free = pool.filter((p) => !this.used.has(p));
    const pick = (free.length ? free : pool).sort(
      (a, b) => Math.abs(col(a) - col(near)) - Math.abs(col(b) - col(near))
    )[0]!;
    this.used.add(pick);
    return pick;
  }

  gnd(near: number): number {
    return this.take([14, 20, 25, 30, 34, 39], near);
  }

  fiveVolt(): number {
    return this.take([2, 4], 1);
  }

  threeVolt(): number {
    return this.take([17, 1], 1);
  }
}

/** Physical pin number of a Pi GPIO row ("GPIO17 (pin 11)" -> 11). */
function piPinOf(row: PlanRow): number | null {
  const m = row.terminal.match(/pin (\d+)/);
  return m ? Number(m[1]) : null;
}

function piHeader(pitch = 22): Block {
  return headerBlock({ id: "pi", name: "Pi", board: "gpio", pitch, title: "J8", exit: "bottom" });
}

/** MCP23017 DIP header as a wiring source (relay inputs, input boards). */
function mcpHeader(mod: PlanModule, exit: Side): Block {
  return headerBlock({
    id: mod.key,
    name: mod.label.replace(" I/O expander", ""),
    board: "mcp23017",
    pitch: 18,
    title: `MCP23017 ${mod.address ?? ""}`.trim(),
    exit,
  });
}

function piEnd(pin: number): NetEnd {
  return { block: "pi", term: String(pin) };
}

/** Widths so a row of `n` blocks fits the scene. */
function fit(n: number, fixed: number, max: number, min: number): number {
  if (n <= 0) return max;
  return Math.max(min, Math.min(max, (SCENE_WIDTH - fixed - (n + 1) * 9) / n));
}

// ---------------------------------------------------------------------------
// Raspberry Pi steps
// ---------------------------------------------------------------------------

function i2cSteps(plan: WiringPlan): ManualStep[] {
  const mods = plan.modules.filter((m) => ["ads1115", "mcp4728", "mcp23017"].includes(m.type));
  if (!mods.length) return [];
  const steps: ManualStep[] = [];
  // As many boards per step as fit side by side under the Pi header.
  const blockOf = (m: (typeof mods)[number]): Block => {
    const name = m.label.replace(/ (I\/O expander|ADC|DAC)/, "");
    if (m.type === "mcp23017") {
      return headerBlock({
        id: m.key,
        name,
        board: "mcp23017",
        pitch: 15,
        title: `MCP23017 ${m.address ?? ""}`.trim(),
        exit: "top",
      });
    }
    return breakoutBlock({
      id: m.key,
      name,
      board: m.type as "ads1115" | "mcp4728",
      address: m.address,
      side: "top",
      pitch: 18,
    });
  };
  const chunks: (typeof mods)[] = [];
  let cur: typeof mods = [];
  let width = 0;
  for (const m of mods) {
    const w = blockOf(m).w;
    if (cur.length && width + 8 + w > SCENE_WIDTH) {
      chunks.push(cur);
      cur = [];
      width = 0;
    }
    width += (cur.length ? 8 : 0) + w;
    cur.push(m);
  }
  if (cur.length) chunks.push(cur);

  for (const chunk of chunks) {
    const boards = chunk.map(blockOf);
    const scene: Scene = { rows: [[piHeader()], boards], nets: [] };
    const nb = new NetBuilder();
    const v33: NetEnd[] = [piEnd(PI_BUS_PINS.i2c3v3.pin)];
    const gnd: NetEnd[] = [piEnd(PI_BUS_PINS.i2cGnd.pin)];
    const sda: NetEnd[] = [piEnd(PI_BUS_PINS.sda.pin)];
    const scl: NetEnd[] = [piEnd(PI_BUS_PINS.scl.pin)];
    for (const m of chunk) {
      const idx = moduleIndex(m.key);
      const at = (term: string): NetEnd => ({ block: m.key, term });
      if (m.type === "mcp23017") {
        v33.push(at("9"));
        gnd.push(at("10"));
        scl.push(at("12"));
        sda.push(at("13"));
        const reset = at("18");
        v33.push(reset);
        nb.note(reset, "RESET");
        [15, 16, 17].forEach((pin, bit) => {
          const e = at(String(pin));
          (((idx - 1) >> bit) & 1 ? v33 : gnd).push(e);
          nb.note(e, `A${bit} · ${m.address ?? ""}`);
        });
        continue;
      }
      const vcc = m.type === "ads1115" ? "VDD" : "VCC";
      v33.push(at(vcc));
      gnd.push(at("GND"));
      scl.push(at("SCL"));
      sda.push(at("SDA"));
      if (m.type === "ads1115") {
        const addr = at("ADDR");
        const target = [gnd, v33, sda, scl][(idx - 1) % 4]!;
        target.push(addr);
        nb.note(addr, `${m.address ?? ""}`);
      } else {
        const ldac = at("LDAC");
        gnd.push(ldac);
        nb.note(ldac, "LDAC");
      }
    }
    nb.add("supply", v33, null);
    nb.add("ground", gnd, null);
    nb.add("signal", sda, "I²C · SDA");
    nb.add("signal", scl, "I²C · SCL");
    scene.nets = nb.nets;
    const parts: StepPart[] = [];
    const count = (kind: StepPartKind) => {
      const n = chunk.filter((m) =>
        kind === "mcp23017" ? m.type === "mcp23017" : kind === "mcp4728" ? m.type === "mcp4728" : m.type === "ads1115"
      ).length;
      if (n) parts.push({ kind, qty: n });
    };
    count("ads_dac");
    count("mcp4728");
    count("mcp23017");
    steps.push({
      key: `i2c:${chunk.map((m) => m.key).join(",")}`,
      label: stepTitle(scene),
      parts: [...parts, ...wireParts(scene, nb)],
      focus: ["i2c"],
      scene,
      rows: rowsOf(scene, nb),
    });
  }
  return steps;
}

interface RelayChannel {
  row: PlanRow;
  board: number;
  ch: number;
}

function relayChannels(plan: WiringPlan): RelayChannel[] {
  return plan.rows
    .filter((r) => r.cls === "do")
    .map((row, i) => ({ row, board: Math.floor(i / 8) + 1, ch: (i % 8) + 1 }));
}

function relayName(tr: Translate, board: number, boards: number): string {
  const base = tr("wiring.manual.relay", "Relay").toUpperCase();
  return boards > 1 ? `${base} ${board}` : base;
}

function relayControlSteps(plan: WiringPlan, pins: PiPins, tr: Translate): ManualStep[] {
  const chans = relayChannels(plan);
  if (!chans.length) return [];
  const boards = Math.max(...chans.map((c) => c.board));
  const steps: ManualStep[] = [];
  for (let b = 1; b <= boards; b++) {
    const mine = chans.filter((c) => c.board === b);
    const fromPi = mine.filter((c) => c.row.moduleKey.startsWith("gpio#"));
    const bySource = new Map<string, RelayChannel[]>();
    for (const c of mine) {
      if (c.row.moduleKey.startsWith("gpio#")) continue;
      bySource.set(c.row.moduleKey, [...(bySource.get(c.row.moduleKey) ?? []), c]);
    }
    const relayId = `relay${b}`;
    const name = relayName(tr, b, boards);
    // Pi -> relay board: power, plus the inputs driven by Pi pins.
    {
      const scene: Scene = {
        rows: [[piHeader()], [relayInputBlock({ id: relayId, name, pitch: 19 })]],
        nets: [],
      };
      const nb = new NetBuilder();
      const firstPin = piPinOf(fromPi[0]?.row ?? mine[0]!.row) ?? 11;
      nb.add("supply", [piEnd(pins.fiveVolt()), { block: relayId, term: "VCC" }]);
      nb.add("ground", [piEnd(pins.gnd(firstPin)), { block: relayId, term: "GND" }]);
      for (const c of fromPi) {
        const pin = piPinOf(c.row);
        if (pin === null) continue;
        nb.add("signal", [piEnd(pin), { block: relayId, term: `IN${c.ch}` }], unitText(c.row, tr));
      }
      scene.nets = nb.nets;
      steps.push({
        key: `relay-in:${b}`,
        label: stepTitle(scene),
        parts: [{ kind: "relay_board", qty: 1 }, ...wireParts(scene, nb)],
        focus: ["relay"],
        scene,
        rows: rowsOf(scene, nb),
      });
    }
    // MCP23017 -> relay board inputs.
    for (const [modKey, list] of bySource) {
      const mod = plan.modules.find((m) => m.key === modKey);
      if (!mod) continue;
      const expId = mod.key;
      const scene: Scene = {
        rows: [[mcpHeader(mod, "bottom")], [relayInputBlock({ id: relayId, name, pitch: 19 })]],
        nets: [],
      };
      const nb = new NetBuilder();
      for (const c of list) {
        const pinNo = mcpPinNumber(c.row.channelId);
        if (pinNo === null) continue;
        nb.add("signal", [{ block: expId, term: String(pinNo) }, { block: relayId, term: `IN${c.ch}` }], unitText(c.row, tr));
      }
      scene.nets = nb.nets;
      steps.push({
        key: `relay-in:${b}:${modKey}`,
        label: stepTitle(scene),
        parts: wireParts(scene, nb),
        focus: ["relay", "i2c"],
        scene,
        rows: rowsOf(scene, nb),
      });
    }
  }
  return steps;
}

/** DIP pin number of an MCP23017 channel id (GPA0 -> 21, GPB0 -> 1). */
function mcpPinNumber(channelId: string): number | null {
  const m = channelId.match(/^GP([AB])(\d)$/);
  if (!m) return null;
  const bit = Number(m[2]);
  return m[1] === "A" ? 21 + bit : 1 + bit;
}

function relayLoadSteps(plan: WiringPlan, tr: Translate): ManualStep[] {
  const chans = relayChannels(plan);
  if (!chans.length) return [];
  const boards = Math.max(...chans.map((c) => c.board));
  const steps: ManualStep[] = [];
  for (let b = 1; b <= boards; b++) {
    const mine = chans.filter((c) => c.board === b);
    const relayId = `relay${b}`;
    const used = new Set(mine.map((c) => c.ch));
    const load = supplyBlock({
      id: "load",
      name: tr("wiring.manual.load", "Load").toUpperCase(),
      title: tr("wiring.manual.load", "Load").toUpperCase(),
      plus: "L / +",
      minus: "N / −",
    });
    const devW = fit(mine.length, load.w, 58, 44);
    const devices = mine.map((c) =>
      deviceBlock({
        id: `dev${c.ch}`,
        name: `${c.row.signal.tag} ${signalCode(c.row)}`,
        tag: c.row.signal.tag,
        code: signalCode(c.row),
        icon: deviceIcon(c.row),
        width: devW,
        terms: [
          { id: "+", label: "+" },
          { id: "-", label: "−" },
        ],
      })
    );
    const scene: Scene = {
      rows: [
        [relayContactsBlock({ id: relayId, name: relayName(tr, b, boards), usedRelays: used, pitch: 16 })],
        [load, ...devices],
      ],
      nets: [],
    };
    const nb = new NetBuilder();
    nb.add("supply", [{ block: "load", term: "+" }, ...mine.map((c) => ({ block: relayId, term: `${c.ch}.COM` }))]);
    for (const c of mine) {
      nb.add(
        "supply",
        [
          { block: relayId, term: `${c.ch}.NO` },
          { block: `dev${c.ch}`, term: "+" },
        ],
        unitText(c.row, tr)
      );
    }
    nb.add("ground", [{ block: "load", term: "-" }, ...mine.map((c) => ({ block: `dev${c.ch}`, term: "-" }))]);
    scene.nets = nb.nets;
    steps.push({
      key: `relay-out:${b}`,
      label: stepTitle(scene),
      parts: wireParts(scene, nb),
      focus: ["relay"],
      scene,
      rows: rowsOf(scene, nb),
    });
  }
  return steps;
}

/**
 * 24 V inputs through opto boards (8 per board). The first step powers the
 * board from the Pi, wires the inputs read by Pi pins and the field side;
 * inputs read by an MCP23017 get their own step, as with the relays.
 */
function inputSteps(plan: WiringPlan, pins: PiPins, tr: Translate): ManualStep[] {
  const rows = plan.rows.filter((r) => r.cls === "di");
  if (!rows.length) return [];
  const steps: ManualStep[] = [];
  const boards = Math.ceil(rows.length / 8);
  const base = tr("wiring.manual.inputs", "Inputs").toUpperCase();
  for (let b = 1; b <= boards; b++) {
    const part = rows.slice((b - 1) * 8, b * 8);
    const chans = part.map((r, i) => ({ r, ch: i + 1 }));
    const fromPi = chans.filter((c) => c.r.moduleKey.startsWith("gpio#"));
    const bySource = new Map<string, typeof chans>();
    for (const c of chans) {
      if (c.r.moduleKey.startsWith("gpio#")) continue;
      bySource.set(c.r.moduleKey, [...(bySource.get(c.r.moduleKey) ?? []), c]);
    }
    const boardId = `di${b}`;
    const name = boards > 1 ? `${base} ${b}` : base;
    {
      const supply = supplyBlock({ id: "psu", name: "24 V DC", title: "24 V DC", plus: "+V", minus: "−V" });
      const devW = fit(part.length, supply.w, 58, 44);
      const contacts = chans.map(({ r, ch }) =>
        deviceBlock({
          id: `fb${ch}`,
          name: `${r.signal.tag} ${signalCode(r)}`,
          tag: r.signal.tag,
          code: signalCode(r),
          icon: "contact",
          width: devW,
          terms: [
            { id: "1", label: "1" },
            { id: "2", label: "2" },
          ],
        })
      );
      const board = inputBoardBlock({ id: boardId, name, pitch: 18 });
      const scene: Scene = { rows: [[piHeader()], [board], [supply, ...contacts]], nets: [] };
      const nb = new NetBuilder();
      const firstPin = piPinOf(fromPi[0]?.r ?? part[0]!) ?? 11;
      nb.add("supply", [piEnd(pins.threeVolt()), { block: boardId, term: "VCC" }]);
      nb.add("ground", [piEnd(pins.gnd(firstPin)), { block: boardId, term: "GND" }]);
      for (const { r, ch } of fromPi) {
        const pin = piPinOf(r);
        if (pin !== null) nb.add("signal", [piEnd(pin), { block: boardId, term: `OUT${ch}` }], unitText(r, tr));
      }
      nb.add("supply", [{ block: "psu", term: "+" }, ...chans.map(({ ch }) => ({ block: `fb${ch}`, term: "1" }))]);
      for (const { r, ch } of chans) {
        nb.add(
          "signal",
          [
            { block: `fb${ch}`, term: "2" },
            { block: boardId, term: `IN${ch}` },
          ],
          unitText(r, tr)
        );
      }
      nb.add("ground", [
        { block: "psu", term: "-" },
        { block: boardId, term: "COM" },
      ]);
      scene.nets = nb.nets;
      steps.push({
        key: `di:${b}`,
        label: stepTitle(scene),
        parts: [{ kind: "relay_board", qty: 1 }, ...wireParts(scene, nb)],
        focus: ["relay"],
        scene,
        rows: rowsOf(scene, nb),
      });
    }
    for (const [modKey, list] of bySource) {
      const mod = plan.modules.find((m) => m.key === modKey);
      if (!mod || mod.type !== "mcp23017") continue;
      const scene: Scene = {
        rows: [[mcpHeader(mod, "bottom")], [inputBoardBlock({ id: boardId, name, pitch: 18 })]],
        nets: [],
      };
      const nb = new NetBuilder();
      for (const { r, ch } of list) {
        const pinNo = mcpPinNumber(r.channelId);
        if (pinNo === null) continue;
        nb.add(
          "signal",
          [
            { block: mod.key, term: String(pinNo) },
            { block: boardId, term: `OUT${ch}` },
          ],
          unitText(r, tr)
        );
      }
      scene.nets = nb.nets;
      steps.push({
        key: `di:${b}:${modKey}`,
        label: stepTitle(scene),
        parts: wireParts(scene, nb),
        focus: ["relay", "i2c"],
        scene,
        rows: rowsOf(scene, nb),
      });
    }
  }
  return steps;
}

function pwmSteps(plan: WiringPlan, pins: PiPins, tr: Translate): ManualStep[] {
  const rows = plan.rows.filter((r) => r.cls === "ao" && r.moduleKey.startsWith("gpio#"));
  if (!rows.length) return [];
  const supply = supplyBlock({ id: "psu", name: "24 V DC", title: "24 V DC", plus: "+V", minus: "−V" });
  const convs = rows.map((_, i) =>
    pwmConverterBlock({
      id: `pwm${i + 1}`,
      name: `PWM${rows.length > 1 ? ` #${i + 1}` : ""}`,
      title: `PWM → 0–10 V${rows.length > 1 ? ` #${i + 1}` : ""}`,
      pitch: 22,
    })
  );
  const actW = fit(rows.length, supply.w, 58, 46);
  const acts = rows.map((r, i) =>
    deviceBlock({
      id: `act${i + 1}`,
      name: `${r.signal.tag} ${signalCode(r)}`,
      tag: r.signal.tag,
      code: signalCode(r),
      icon: deviceIcon(r),
      width: actW,
      terms: [
        { id: "IN", label: "0–10V" },
        { id: "GND", label: "GND" },
      ],
    })
  );
  const scene: Scene = { rows: [[piHeader()], convs, [supply, ...acts]], nets: [] };
  const nb = new NetBuilder();
  rows.forEach((r, i) => {
    const pin = piPinOf(r);
    if (pin !== null) nb.add("signal", [piEnd(pin), { block: `pwm${i + 1}`, term: "PWM" }], unitText(r, tr));
  });
  const firstPin = piPinOf(rows[0]!) ?? 12;
  nb.add("ground", [piEnd(pins.gnd(firstPin)), ...rows.map((_, i) => ({ block: `pwm${i + 1}`, term: "GND" }))]);
  nb.add("supply", [{ block: "psu", term: "+" }, ...rows.map((_, i) => ({ block: `pwm${i + 1}`, term: "V+" }))]);
  nb.add("ground", [{ block: "psu", term: "-" }, ...rows.map((_, i) => ({ block: `pwm${i + 1}`, term: "V-" }))]);
  rows.forEach((r, i) => {
    nb.add(
      "signal",
      [
        { block: `pwm${i + 1}`, term: "OUT" },
        { block: `act${i + 1}`, term: "IN" },
      ],
      unitText(r, tr)
    );
    nb.add("ground", [
      { block: `pwm${i + 1}`, term: "AGND" },
      { block: `act${i + 1}`, term: "GND" },
    ]);
  });
  scene.nets = nb.nets;
  return [
    {
      key: "pwm",
      label: stepTitle(scene),
      parts: [{ kind: "pwm_010v", qty: rows.length }, ...wireParts(scene, nb)],
      focus: ["pwm"],
      scene,
      rows: rowsOf(scene, nb),
    },
  ];
}

function dacSteps(plan: WiringPlan, tr: Translate): ManualStep[] {
  const steps: ManualStep[] = [];
  for (const mod of plan.modules.filter((m) => m.type === "mcp4728" && m.rows.length)) {
    const dac = breakoutBlock({
      id: mod.key,
      name: mod.label.replace(" DAC", ""),
      board: "mcp4728",
      address: mod.address,
      side: "bottom",
      pitch: 20,
      note: "0–10 V",
    });
    const actW = fit(mod.rows.length, 0, 64, 48);
    const acts = mod.rows.map((r, i) =>
      deviceBlock({
        id: `act${i + 1}`,
        name: `${r.signal.tag} ${signalCode(r)}`,
        tag: r.signal.tag,
        code: signalCode(r),
        icon: deviceIcon(r),
        width: actW,
        terms: [
          { id: "IN", label: "0–10V" },
          { id: "GND", label: "GND" },
        ],
      })
    );
    const scene: Scene = { rows: [[dac], acts], nets: [] };
    const nb = new NetBuilder();
    mod.rows.forEach((r, i) => {
      const pin = `V${r.channelId.replace("CH", "")}`;
      nb.add(
        "signal",
        [
          { block: mod.key, term: pin },
          { block: `act${i + 1}`, term: "IN" },
        ],
        unitText(r, tr)
      );
    });
    nb.add("ground", [{ block: mod.key, term: "GND" }, ...mod.rows.map((_, i) => ({ block: `act${i + 1}`, term: "GND" }))]);
    scene.nets = nb.nets;
    steps.push({
      key: `dac:${mod.key}`,
      label: stepTitle(scene),
      parts: wireParts(scene, nb),
      focus: ["i2c"],
      scene,
      rows: rowsOf(scene, nb),
    });
  }
  return steps;
}

function analogInputSteps(plan: WiringPlan, tr: Translate): ManualStep[] {
  const steps: ManualStep[] = [];
  for (const mod of plan.modules.filter((m) => m.type === "ads1115" && m.rows.length)) {
    const n = mod.rows.length;
    const supply = supplyBlock({ id: "psu", name: "24 V DC", title: "24 V DC", plus: "+V", minus: "−V" });
    const ads = breakoutBlock({
      id: mod.key,
      name: mod.label.replace(" ADC", ""),
      board: "ads1115",
      address: mod.address,
      side: "bottom",
      pitch: 20,
    });
    const pairW = fit(n, supply.w, 104, 88);
    const txW = Math.round(pairW * 0.56);
    const rW = Math.round(pairW - txW - 4);
    const bottom: Block[] = [supply];
    mod.rows.forEach((r, i) => {
      bottom.push(
        transmitterBlock({
          id: `tx${i + 1}`,
          name: `${r.signal.tag} ${signalCode(r)}`,
          tag: r.signal.tag,
          code: signalCode(r),
          width: txW,
        })
      );
      bottom.push(resistorBlock({ id: `r${i + 1}`, name: `150 Ω ${signalCode(r)}`, value: "150 Ω", width: rW }));
    });
    const scene: Scene = { rows: [[ads], bottom], nets: [] };
    const nb = new NetBuilder();
    nb.add("supply", [{ block: "psu", term: "+" }, ...mod.rows.map((_, i) => ({ block: `tx${i + 1}`, term: "+" }))]);
    mod.rows.forEach((r, i) => {
      nb.add(
        "signal",
        [
          { block: mod.key, term: r.channelId },
          { block: `tx${i + 1}`, term: "-" },
          { block: `r${i + 1}`, term: "a" },
        ],
        unitText(r, tr)
      );
    });
    nb.add("ground", [
      { block: mod.key, term: "GND" },
      ...mod.rows.map((_, i) => ({ block: `r${i + 1}`, term: "b" })),
      { block: "psu", term: "-" },
    ]);
    scene.nets = nb.nets;
    steps.push({
      key: `ai:${mod.key}`,
      label: stepTitle(scene),
      parts: [
        { kind: "transmitter", qty: n },
        { kind: "resistor", qty: n },
        ...wireParts(scene, nb),
      ],
      focus: ["i2c"],
      scene,
      rows: rowsOf(scene, nb),
    });
  }
  return steps;
}

function oneWireSteps(plan: WiringPlan, tr: Translate): ManualStep[] {
  const rows = plan.rows.filter((r) => r.moduleKey.startsWith("onewire#"));
  if (!rows.length) return [];
  const probeW = fit(rows.length, 52, 66, 54);
  const probes = rows.map((r, i) =>
    probeBlock({
      id: `ow${i + 1}`,
      name: `${r.signal.tag} ${signalCode(r)}`,
      tag: r.signal.tag,
      code: signalCode(r),
      width: probeW,
    })
  );
  const scene: Scene = {
    rows: [[piHeader()], [resistorBlock({ id: "pull", name: "4.7 kΩ", value: "4.7 kΩ" }), ...probes]],
    nets: [],
  };
  const nb = new NetBuilder();
  nb.add("supply", [
    piEnd(PI_BUS_PINS.ow3v3.pin),
    { block: "pull", term: "a" },
    ...rows.map((_, i) => ({ block: `ow${i + 1}`, term: "VDD" })),
  ]);
  nb.add(
    "signal",
    [
      piEnd(PI_BUS_PINS.owData.pin),
      { block: "pull", term: "b" },
      ...rows.map((_, i) => ({ block: `ow${i + 1}`, term: "DQ" })),
    ],
    "1-Wire"
  );
  nb.add("ground", [piEnd(PI_BUS_PINS.owGnd.pin), ...rows.map((_, i) => ({ block: `ow${i + 1}`, term: "GND" }))]);
  // Each probe's data lead carries its own temperature.
  rows.forEach((r, i) => nb.note({ block: `ow${i + 1}`, term: "DQ" }, unitText(r, tr)));
  scene.nets = nb.nets;
  return [
    {
      key: "onewire",
      label: stepTitle(scene),
      parts: [
        { kind: "probe", qty: rows.length },
        { kind: "resistor", qty: 1 },
        ...wireParts(scene, nb),
      ],
      focus: ["onewire"],
      scene,
      rows: rowsOf(scene, nb),
    },
  ];
}

/** All steps of a Raspberry Pi manual, in assembly order. */
export function buildPiSteps(plan: WiringPlan, tr: Translate): ManualStep[] {
  const pins = new PiPins();
  const steps = [
    ...i2cSteps(plan),
    ...relayControlSteps(plan, pins, tr),
    ...relayLoadSteps(plan, tr),
    ...inputSteps(plan, pins, tr),
    ...pwmSteps(plan, pins, tr),
    ...dacSteps(plan, tr),
    ...analogInputSteps(plan, tr),
    ...oneWireSteps(plan, tr),
  ];
  const usedPins = new Set<number>();
  for (const s of steps) {
    for (const net of s.scene?.nets ?? []) {
      for (const e of net.ends) if (e.block === "pi") usedPins.add(Number(e.term));
    }
  }
  return [
    { key: "pinout", label: "Pi · J8 · 40 pin", parts: [{ kind: "pi", qty: 1 }], focus: ["pi"], scene: null, rows: [], pinout: usedPins },
    ...steps,
  ];
}
