import {
  isInlineFittingDevice,
  parsePipeFittingConfig,
  type InlineDeviceLike,
} from "./pipeFittings";
import type { PortSensorKind } from "./reactorPorts";

function defaultSensorTagType(kind: PortSensorKind | undefined): string {
  switch (kind) {
    case "temperature":
      return "TT";
    case "pressure":
      return "PT";
    case "flow":
      return "FT";
    case "conductivity":
      return "CT";
    case "level":
    case "levelHydrostatic":
      return "LT";
    case "floatLevel":
      return "LS";
    case "ph":
    case "dissolvedOxygen":
    case "orp":
    case "turbidity":
    case "ammonia":
    case "nitrate":
    case "chlorine":
    case "cod":
    default:
      return "AT";
  }
}

function sensorTagPresets(kind: PortSensorKind | undefined): string[] {
  switch (kind) {
    case "temperature":
      return ["TT", "TI", "TIT", "TE"];
    case "pressure":
      return ["PT", "PI", "PIT", "PS"];
    case "flow":
      return ["FT", "FIT", "FE", "FI"];
    case "conductivity":
      return ["CT", "AT", "CIT", "EC"];
    case "level":
    case "levelHydrostatic":
      return ["LT", "LI", "LIT", "LE"];
    case "floatLevel":
      return ["LS", "LSH", "LSL", "LI"];
    case "ph":
      return ["AT", "PH", "AIT", "AE"];
    case "dissolvedOxygen":
      return ["AT", "DO", "AIT", "AE"];
    case "orp":
      return ["AT", "ORP", "AIT", "AE"];
    case "turbidity":
      return ["AT", "TU", "AIT", "AE"];
    default:
      return ["AT", "AIT", "AI", "AE"];
  }
}

export type PlantDeviceTag = {
  /** Optional plant area / unit prefix (e.g. "100", "U1"). */
  area?: string;
  /** Equipment or inline instrument/valve class code (e.g. "BR", "FCV", "P"). */
  type: string;
  /** Loop / sequence number (e.g. "101"). */
  number: string;
  /** Optional parallel-train suffix (e.g. "A", "B"). */
  suffix?: string;
  /** Composed P&ID tag string (e.g. "BR-101" or "100-FCV-102A"). */
  full: string;
  /** Optional P&ID service description (e.g. "Seed Fermentor", "Feed Isolation"). */
  service?: string;
};

export type TaggedDeviceLike = InlineDeviceLike & {
  id: string;
};

/** One tag part: upper case, only A–Z, 0–9, "/" and "_". */
export function cleanTagToken(raw: string | undefined | null, maxLen = 12): string {
  if (!raw) return "";
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9/_]/g, "")
    .slice(0, maxLen);
}

/**
 * Compose an ISA-5.1 / PIP PIC001 / AutoCAD Plant 3D tag from subparts:
 * `[Area-]Type-Number[Suffix]`, e.g. `BR-101`, `P-101A`, `100-FCV-204`.
 */
export function composePlantTag(parts: {
  area?: string;
  type: string;
  number: string;
  suffix?: string;
}): string {
  const area = cleanTagToken(parts.area, 8);
  const type = cleanTagToken(parts.type, 8);
  const num = cleanTagToken(parts.number, 8);
  const suffix = cleanTagToken(parts.suffix, 4);

  if (!type && !num) return "";
  const core =
    type && num ? `${type}-${num}${suffix}` : `${type}${num}${suffix}`;
  return area ? `${area}-${core}` : core;
}

/** Parse a free-form tag string like "100-FCV-101A" or "BR-101" into subparts. */
export function splitTagString(raw: string): {
  area: string;
  type: string;
  number: string;
  suffix: string;
} {
  const trimmed = raw.trim().toUpperCase();
  const threePart = /^([A-Z0-9]+)-([A-Z]+)-(\d+)([A-Z0-9/]*)$/.exec(trimmed);
  if (threePart) {
    return {
      area: threePart[1] ?? "",
      type: threePart[2] ?? "",
      number: threePart[3] ?? "",
      suffix: threePart[4] ?? "",
    };
  }
  const twoPart = /^([A-Z]+)-(\d+)([A-Z0-9/]*)$/.exec(trimmed);
  if (twoPart) {
    return {
      area: "",
      type: twoPart[1] ?? "",
      number: twoPart[2] ?? "",
      suffix: twoPart[3] ?? "",
    };
  }
  const compact = /^([A-Z]+)(\d+)([A-Z0-9/]*)$/.exec(trimmed);
  if (compact) {
    return {
      area: "",
      type: compact[1] ?? "",
      number: compact[2] ?? "",
      suffix: compact[3] ?? "",
    };
  }
  return { area: "", type: cleanTagToken(trimmed, 8), number: "", suffix: "" };
}

export function parsePlantTag(
  config: Record<string, unknown> | null | undefined
): PlantDeviceTag | null {
  if (!config) return null;
  const raw = config.tag;
  if (!raw) return null;

  if (typeof raw === "string") {
    return tagFromString(raw);
  }

  if (typeof raw === "object" && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    const area = typeof obj.area === "string" ? cleanTagToken(obj.area, 8) : "";
    const type = typeof obj.type === "string" ? cleanTagToken(obj.type, 8) : "";
    const number =
      typeof obj.number === "string" ? cleanTagToken(obj.number, 8) : "";
    const suffix =
      typeof obj.suffix === "string" ? cleanTagToken(obj.suffix, 4) : "";
    const service =
      typeof obj.service === "string" ? obj.service.trim().slice(0, 60) : "";
    const explicitFull =
      typeof obj.full === "string" ? obj.full.trim().toUpperCase() : "";
    const full = composePlantTag({ area, type, number, suffix }) || explicitFull;
    if (!full) return null;
    return {
      ...(area ? { area } : {}),
      type,
      number,
      ...(suffix ? { suffix } : {}),
      full,
      ...(service ? { service } : {}),
    };
  }

  return null;
}

/** Tag parts of a tag string such as "BR-101" or "100-PLC-101A". */
export function tagFromString(raw: string): PlantDeviceTag | null {
  const full = raw.trim().toUpperCase();
  if (!full) return null;
  const split = splitTagString(full);
  return {
    ...(split.area ? { area: split.area } : {}),
    type: split.type,
    number: split.number,
    ...(split.suffix ? { suffix: split.suffix } : {}),
    full,
  };
}

/** Tag parts while they are edited in a form. */
export type TagDraft = {
  area: string;
  type: string;
  number: string;
  suffix: string;
  service: string;
  /** True while the number follows "next free" (a new class or area renumbers it). */
  auto: boolean;
};

export function tagDraftFrom(tag: PlantDeviceTag, auto: boolean): TagDraft {
  return {
    area: tag.area ?? "",
    type: tag.type,
    number: tag.number,
    suffix: tag.suffix ?? "",
    service: tag.service ?? "",
    auto,
  };
}

/** Cleaned tag of a draft, or null while class or number is missing. */
export function tagFromDraft(draft: TagDraft): PlantDeviceTag | null {
  const area = cleanTagToken(draft.area, 8);
  const type = cleanTagToken(draft.type, 8);
  const number = cleanTagToken(draft.number, 8);
  const suffix = cleanTagToken(draft.suffix, 4);
  if (!type || !number) return null;
  const service = draft.service.trim().slice(0, 60);
  return {
    ...(area ? { area } : {}),
    type,
    number,
    ...(suffix ? { suffix } : {}),
    full: composePlantTag({ area, type, number, suffix }),
    ...(service ? { service } : {}),
  };
}

export function toPlantTagPatch(
  tag: PlantDeviceTag | null
): Record<string, unknown> {
  if (!tag || !tag.full.trim()) {
    return { tag: null };
  }
  return {
    tag: {
      ...(tag.area ? { area: cleanTagToken(tag.area, 8) } : {}),
      type: cleanTagToken(tag.type, 8),
      number: cleanTagToken(tag.number, 8),
      ...(tag.suffix ? { suffix: cleanTagToken(tag.suffix, 4) } : {}),
      full: tag.full.trim().toUpperCase(),
      ...(tag.service?.trim() ? { service: tag.service.trim().slice(0, 60) } : {}),
    },
  };
}

/** Default AutoCAD Plant 3D / ISA-5.1 class prefix for a device. */
export function defaultTagTypeForDevice(device: InlineDeviceLike): string {
  if (isInlineFittingDevice(device)) {
    const cfg = parsePipeFittingConfig(device.config, device);
    switch (cfg.kind) {
      case "valve":
        return "FCV";
      case "pump":
        return "P";
      case "water_source":
        return "WS";
      case "water_sink":
        return "DR";
      case "reducer":
        return "RED";
      case "fork2":
      case "fork3":
        return "TEE";
      case "cross":
        return "SP";
      case "membrane_cell":
        return "MC";
      case "storage_tank":
        return "TK";
      case "uv_reactor":
        return "UV";
      case "clarifier":
        return "CL";
      case "coagulant_utility":
        return "CD";
      case "dose_utility":
      case "acid_source":
      case "base_source":
        return "DP";
      case "jacket_utility":
      case "hot_water_source":
      case "cold_water_source":
        return "HX";
      case "air_compressor":
        return "AC";
      case "sensor":
        return defaultSensorTagType(cfg.sensorKind);
    }
  }
  switch (device.type) {
    case "bioreactor":
      return "BR";
    case "membrane_bioreactor":
      return "MBR";
    case "pressure_vessel":
      return "V";
    default:
      return "EQ";
  }
}

/** Standard ISA / PIP class presets offered in the Assign Tag dialog. */
export function tagTypePresetsForDevice(device: InlineDeviceLike): string[] {
  if (isInlineFittingDevice(device)) {
    const cfg = parsePipeFittingConfig(device.config, device);
    switch (cfg.kind) {
      case "valve":
        return ["FCV", "XV", "HCV", "PV", "LV"];
      case "pump":
        return ["P", "PU"];
      case "water_source":
        return ["WS", "PW", "WFI", "RO"];
      case "water_sink":
        return ["DR", "SUMP", "WW"];
      case "reducer":
        return ["RED", "SP"];
      case "fork2":
      case "fork3":
        return ["TEE", "MAN", "SP"];
      case "cross":
        return ["SP", "MAN"];
      case "membrane_cell":
        return ["MC", "MF", "UF", "PMR"];
      case "storage_tank":
        return ["TK", "BT", "FT", "HT", "V"];
      case "uv_reactor":
        return ["UV", "UVR", "ST"];
      case "clarifier":
        return ["CL", "SED", "SEP"];
      case "coagulant_utility":
        return ["CD", "DP", "P", "EQ"];
      case "dose_utility":
      case "acid_source":
      case "base_source":
        return ["DP", "P", "EQ"];
      case "jacket_utility":
      case "hot_water_source":
      case "cold_water_source":
        return ["HX", "E", "EQ"];
      case "air_compressor":
        return ["AC", "C", "EQ"];
      case "sensor":
        return sensorTagPresets(cfg.sensorKind);
    }
  }
  if (device.type === "bioreactor") {
    return ["BR", "R", "V", "TK", "F"];
  }
  if (device.type === "membrane_bioreactor") {
    return ["PMR", "MBR", "BR", "V"];
  }
  if (device.type === "pressure_vessel") {
    return ["V", "TK", "R"];
  }
  return ["EQ", "SP"];
}

/**
 * AutoCAD Plant 3D "Next Available Number" over a list of tags: the smallest
 * unused 3-digit sequence number from `101` among tags with the same `type`
 * (and `area`, if given).
 */
export function nextFreeTagNumber(
  tags: Iterable<{ type: string; number: string; area?: string }>,
  typeCode: string,
  areaCode?: string
): string {
  const normType = cleanTagToken(typeCode, 8);
  const normArea = cleanTagToken(areaCode, 8);
  const usedNumbers = new Set<number>();

  for (const tag of tags) {
    if (cleanTagToken(tag.type, 8) !== normType) continue;
    if (cleanTagToken(tag.area, 8) !== normArea) continue;
    const parsed = Number.parseInt(tag.number, 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      usedNumbers.add(parsed);
    }
  }

  let candidate = 101;
  while (usedNumbers.has(candidate)) {
    candidate += 1;
  }
  return String(candidate).padStart(3, "0");
}

/**
 * AutoCAD Plant 3D "Next Available Number": scans existing plant tags with the
 * same `type` (and `area`, if given) and returns the smallest unused 3-digit
 * sequence number starting at `101` (`101`, `102`, `103`, …).
 */
export function nextAvailableTagNumber(
  devices: TaggedDeviceLike[],
  typeCode: string,
  areaCode?: string,
  excludeDeviceId?: string
): string {
  const tags: PlantDeviceTag[] = [];
  for (const dev of devices) {
    if (excludeDeviceId && dev.id === excludeDeviceId) continue;
    const tag = parsePlantTag(dev.config ?? undefined);
    if (tag) tags.push(tag);
  }
  return nextFreeTagNumber(tags, typeCode, areaCode);
}

/** Check if another unit in the same plant already owns `fullTag`. */
export function findDuplicateTagOwner<T extends TaggedDeviceLike>(
  devices: T[],
  fullTag: string,
  excludeDeviceId?: string
): T | null {
  const target = fullTag.trim().toUpperCase();
  if (!target) return null;
  for (const dev of devices) {
    if (excludeDeviceId && dev.id === excludeDeviceId) continue;
    const existing = parsePlantTag(dev.config ?? undefined);
    if (existing && existing.full.toUpperCase() === target) {
      return dev;
    }
  }
  return null;
}

/** Format a device's display label with its P&ID tag when present. */
export function formatDeviceWithTag(device: InlineDeviceLike): string {
  const tag = parsePlantTag(device.config ?? undefined);
  const baseName = device.name || "Unit";
  return tag ? `${tag.full} · ${baseName}` : baseName;
}
