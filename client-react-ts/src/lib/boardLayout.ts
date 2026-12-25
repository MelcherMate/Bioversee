/**
 * Physical pin layouts of the controller boards and I/O modules, plus what
 * each non-signal pin connects to. Pure functions; the board drawings render it.
 *
 * The pin tables live in boardPinouts.json. The Pi app keeps an identical copy
 * (raspberry-pi-app/bioversee_pi/wizard/board_pinouts.json) and draws the same
 * boards in its wiring sheet; a Pi test fails when the two copies differ.
 */
import pinouts from "./boardPinouts.json";
import type { PlanModuleType, PlanPlatform } from "./plcWiringPlan";

export type BoardPinRole =
  | "channel"
  | "3v3"
  | "5v"
  | "gnd"
  | "sda"
  | "scl"
  | "onewire"
  | "reserved"
  | "spare"
  | "unused"
  | "nc"
  | "addr"
  | "reset"
  | "ldac";

export type BoardPin = {
  /** Pin or hole number (missing on plugs that only print the channel). */
  n?: number;
  /** Place on the board as you look at it: row 0 is the top one. */
  row: number;
  side: "L" | "R";
  name: string;
  role: BoardPinRole;
  /** Channel id in the plan (role "channel"). */
  ch?: string;
  /** Which lead of a multi-pin channel ("+", "-", "shunt", "I+", …). */
  part?: string;
  /** False for the extra leads of a channel; the main lead carries the signal. */
  main?: boolean;
  alt?: string;
  /** Address bit for MCP23017 A0–A2. */
  bit?: number;
};

export type BoardTerminal = {
  id: string;
  pins: string[];
  channels?: BoardPin[];
  note: string;
};

export type BoardSpec = {
  style: "pi_header" | "revpi" | "breakout" | "dip" | "probe";
  board?: string;
  chip?: string;
  model?: string;
  rows: number;
  cols: number;
  pins: BoardPin[];
  top?: BoardTerminal;
  bottom?: BoardTerminal;
  leds?: string[];
};

const BOARDS = (pinouts as unknown as { boards: Record<string, BoardSpec> }).boards;

export function boardSpec(type: PlanModuleType): BoardSpec | null {
  return BOARDS[type] ?? null;
}

/** Physical wire colours used for the non-signal leads. */
export const ROLE_COLOR: Record<string, string> = {
  "3v3": "#f97316",
  "5v": "#dc2626",
  gnd: "#475569",
  sda: "#0d9488",
  scl: "#0891b2",
  onewire: "#eab308",
};

/** The Pi pins the expanders and the 1-Wire bus use. */
export const PI_BUS_PINS = {
  i2c3v3: { pin: 1, name: "3V3" },
  i2cGnd: { pin: 6, name: "GND" },
  sda: { pin: 3, name: "GPIO2 · SDA" },
  scl: { pin: 5, name: "GPIO3 · SCL" },
  ow3v3: { pin: 17, name: "3V3" },
  owData: { pin: 7, name: "GPIO4" },
  owGnd: { pin: 9, name: "GND" },
} as const;

export const I2C_MODULE_TYPES: PlanModuleType[] = ["mcp23017", "ads1115", "mcp4728"];

export type Caption = { key: string; params?: Record<string, string | number> };

export type BoardModuleRef = { key: string; type: PlanModuleType; label: string };

/** 1-based module index from its key ("ads1115#2" -> 2). */
export function moduleIndex(key: string): number {
  const n = Number(key.split("#")[1]);
  return Number.isFinite(n) && n > 0 ? n : 1;
}

const ADS_ADDR_PIN = ["GND", "VDD", "SDA", "SCL"];

/**
 * What a non-signal pin of an expander connects to, or what a Pi header pin
 * is used for. `modules` is the whole plan, so the Pi header can name the
 * boards on its I²C and 1-Wire pins.
 */
export function pinCaption(
  type: PlanModuleType,
  moduleKey: string,
  address: string | null,
  pin: BoardPin,
  modules: BoardModuleRef[],
  probes: number
): Caption | null {
  const spec = boardSpec(type);
  if (!spec) return null;
  if (spec.style === "pi_header") return piHeaderCaption(pin, modules, probes);
  if (spec.style === "revpi") return revpiCaption(pin);
  const index = moduleIndex(moduleKey);
  switch (pin.role) {
    case "3v3":
      return { key: "wiring.board.toPi", params: PI_BUS_PINS.i2c3v3 };
    case "gnd":
      return { key: "wiring.board.toPi", params: PI_BUS_PINS.i2cGnd };
    case "sda":
      return { key: "wiring.board.toPi", params: PI_BUS_PINS.sda };
    case "scl":
      return { key: "wiring.board.toPi", params: PI_BUS_PINS.scl };
    case "addr": {
      if (type === "ads1115") {
        const to = ADS_ADDR_PIN[(index - 1) % 4]!;
        return { key: "wiring.board.addrTo", params: { to, addr: address ?? "" } };
      }
      const high = (((index - 1) >> (pin.bit ?? 0)) & 1) === 1;
      return {
        key: "wiring.board.addrTo",
        params: { to: high ? "3V3" : "GND", addr: address ?? "" },
      };
    }
    case "reset":
      return { key: "wiring.board.toRail", params: { rail: "3V3" } };
    case "ldac":
      return { key: "wiring.board.toRail", params: { rail: "GND" } };
    case "nc":
      return { key: "wiring.board.nc" };
    default:
      return null;
  }
}

/** Wire colour for a caption-carrying pin (address / reset follow their rail). */
export function pinWireColor(
  type: PlanModuleType,
  moduleKey: string,
  pin: BoardPin
): string | null {
  if (pin.role === "addr") {
    const index = moduleIndex(moduleKey);
    if (type === "ads1115") {
      const to = ADS_ADDR_PIN[(index - 1) % 4]!;
      return to === "VDD"
        ? ROLE_COLOR["3v3"]!
        : to === "SDA"
          ? ROLE_COLOR.sda!
          : to === "SCL"
            ? ROLE_COLOR.scl!
            : ROLE_COLOR.gnd!;
    }
    const high = (((index - 1) >> (pin.bit ?? 0)) & 1) === 1;
    return high ? ROLE_COLOR["3v3"]! : ROLE_COLOR.gnd!;
  }
  if (pin.role === "reset") return ROLE_COLOR["3v3"]!;
  if (pin.role === "ldac") return ROLE_COLOR.gnd!;
  return ROLE_COLOR[pin.role] ?? null;
}

/** "ADS1115 #1" for one board, "3 boards" for more (the label has to fit beside a pin). */
function listLabels(mods: BoardModuleRef[]): string {
  if (mods.length === 1) return mods[0]!.label.replace(/ (I\/O expander|ADC|DAC)/, "");
  return String(mods.length);
}

function piHeaderCaption(
  pin: BoardPin,
  modules: BoardModuleRef[],
  probes: number
): Caption | null {
  const i2c = modules.filter((m) => I2C_MODULE_TYPES.includes(m.type));
  const ow = modules.some((m) => m.type === "onewire");
  const n = pin.n ?? 0;
  if ((n === PI_BUS_PINS.sda.pin || n === PI_BUS_PINS.scl.pin) && i2c.length) {
    return i2c.length === 1
      ? { key: "wiring.board.busI2c", params: { list: listLabels(i2c) } }
      : { key: "wiring.board.busI2cMany", params: { count: i2c.length } };
  }
  if (n === PI_BUS_PINS.i2c3v3.pin && i2c.length) {
    return i2c.length === 1
      ? { key: "wiring.board.bus3v3", params: { list: listLabels(i2c) } }
      : { key: "wiring.board.bus3v3Many", params: { count: i2c.length } };
  }
  if (n === PI_BUS_PINS.i2cGnd.pin && i2c.length) {
    return i2c.length === 1
      ? { key: "wiring.board.busGnd", params: { list: listLabels(i2c) } }
      : { key: "wiring.board.busGndMany", params: { count: i2c.length } };
  }
  if (ow && (n === PI_BUS_PINS.owData.pin || n === PI_BUS_PINS.ow3v3.pin || n === PI_BUS_PINS.owGnd.pin)) {
    return { key: "wiring.board.bus1w", params: { count: probes } };
  }
  switch (pin.role) {
    case "3v3":
      return { key: "wiring.board.power3v3" };
    case "5v":
      return { key: "wiring.board.power5v" };
    case "gnd":
      return { key: "wiring.board.ground" };
    case "reserved":
      return { key: "wiring.board.reserved" };
    case "sda":
    case "scl":
    case "onewire":
    case "spare":
    case "channel":
      return { key: "wiring.board.unused" };
    default:
      return null;
  }
}

/** True when a Pi header pin carries a bus the plan uses (drawn with a wire). */
export function piPinInUse(pin: BoardPin, modules: BoardModuleRef[]): boolean {
  const i2c = modules.some((m) => I2C_MODULE_TYPES.includes(m.type));
  const ow = modules.some((m) => m.type === "onewire");
  const n = pin.n ?? 0;
  const i2cPins: number[] = [PI_BUS_PINS.sda.pin, PI_BUS_PINS.scl.pin, PI_BUS_PINS.i2c3v3.pin, PI_BUS_PINS.i2cGnd.pin];
  const owPins: number[] = [PI_BUS_PINS.owData.pin, PI_BUS_PINS.ow3v3.pin, PI_BUS_PINS.owGnd.pin];
  if (i2c && i2cPins.includes(n)) {
    return true;
  }
  return ow && owPins.includes(n);
}

function revpiCaption(pin: BoardPin): Caption | null {
  if (pin.role === "unused") return { key: "wiring.board.unusedPin" };
  if (pin.role === "gnd") return { key: "wiring.board.ground" };
  if (pin.role !== "channel" || pin.main !== false) return null;
  // Extra leads of an AIO channel.
  if (pin.part === "shunt") {
    const plus = pinOfPart(pin.ch!, "+");
    return { key: "wiring.board.aioShunt", params: { pin: plus ?? "" } };
  }
  if (pin.part === "-I") return { key: "wiring.board.rtd34" };
  if (pin.part === "+I") return { key: "wiring.board.rtd4" };
  if (pin.part === "I+") return { key: "wiring.board.aoCurrent" };
  if (pin.part === "-") return { key: "wiring.board.common" };
  return null;
}

function pinOfPart(ch: string, part: string): number | null {
  const aio = BOARDS.revpi_aio;
  return aio?.pins.find((p) => p.ch === ch && p.part === part)?.n ?? null;
}

/** Name of the RevPi base module for the DIN-rail overview. */
export function revpiBaseName(platform: PlanPlatform): string | null {
  if (platform === "revpi_connect") return "RevPi Connect";
  if (platform === "revpi_core") return "RevPi Core";
  if (platform === "revpi_compact") return "RevPi Compact";
  return null;
}
