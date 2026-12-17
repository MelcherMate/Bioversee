/**
 * PLC IDs of a plant. The controller cards, the PLC setup wizard and the
 * duplicate check all read them from here, so they always agree.
 *
 * A PLC ID is a P&ID tag like a device tag (`[Area-]Class-Number[Suffix]`).
 * A connected controller without a stored ID shows a suggested one on its
 * card; a device without a controller has no PLC ID yet.
 */
import type { AccessibleDevice } from "./devices";
import {
  parseControllerConfig,
  parsePiHostInfo,
  parsePiWiring,
  type DeviceCredentialSummary,
} from "./edgeController";
import { isInlineFittingDevice } from "./pipeFittings";
import {
  composePlantTag,
  nextFreeTagNumber,
  parsePlantTag,
  tagFromString,
  type PlantDeviceTag,
} from "./plantTags";

/** Controller classes offered for a PLC tag, like the equipment classes of a device. */
export const PLC_TAG_PRESETS = ["PLC", "CP", "UCP", "RIO", "RTU"];
export const DEFAULT_PLC_TAG_TYPE = "PLC";

export type ControllerIdInfo = {
  /** PLC ID shown on the controller card; null while the device has no controller. */
  id: string | null;
  /** False while the ID is only suggested (nothing stored on the device yet). */
  assigned: boolean;
  /** A controller is paired with the device (key, wiring or host reported). */
  bound: boolean;
};

type TakenTag = {
  ownerId: string;
  /** "device": the device's own tag. "controller": the PLC ID of its controller. */
  kind: "device" | "controller";
  tag: PlantDeviceTag;
};

export type PlantControllerIds = {
  byDevice: Map<string, ControllerIdInfo>;
  /**
   * Tags a new PLC ID must not reuse: every device tag, every stored PLC ID
   * and the suggested IDs of connected controllers.
   */
  taken: TakenTag[];
};

export function isControllerBound(device: AccessibleDevice, credentialCount: number): boolean {
  return (
    credentialCount > 0 ||
    parsePiWiring(device.config).length > 0 ||
    Boolean(parseControllerConfig(device.config).host) ||
    Boolean(parsePiHostInfo(device.config).hostname)
  );
}

export function plantControllerIds(
  devices: AccessibleDevice[],
  credentials: DeviceCredentialSummary[]
): PlantControllerIds {
  const credCount = new Map<string, number>();
  for (const c of credentials) credCount.set(c.device_id, (credCount.get(c.device_id) ?? 0) + 1);

  const taken: TakenTag[] = [];
  for (const d of devices) {
    const tag = parsePlantTag(d.config);
    if (tag) taken.push({ ownerId: d.id, kind: "device", tag });
  }

  const controllers = devices
    .filter((d) => !isInlineFittingDevice(d))
    .map((d) => ({
      device: d,
      unitId: parseControllerConfig(d.config).unit_id ?? "",
      bound: isControllerBound(d, credCount.get(d.id) ?? 0),
      hasExplicitConfig:
        Boolean(d.config?.plc_plan) ||
        ("controller" in d.config &&
          Boolean(d.config.controller) &&
          typeof d.config.controller === "object"),
    }));

  const byDevice = new Map<string, ControllerIdInfo>();
  for (const c of controllers) {
    if (!c.unitId) continue;
    const tag = tagFromString(c.unitId);
    if (tag) taken.push({ ownerId: c.device.id, kind: "controller", tag });
    byDevice.set(c.device.id, { id: c.unitId, assigned: true, bound: c.bound });
  }

  // Connected controllers that were paired without an ID get the next free
  // ones, in plant order. Devices without a controller get no number.
  for (const c of controllers) {
    if (c.unitId) continue;
    if (!c.bound && !c.hasExplicitConfig) {
      byDevice.set(c.device.id, { id: null, assigned: false, bound: false });
      continue;
    }
    const number = nextFreeTagNumber(
      taken.map((x) => x.tag),
      DEFAULT_PLC_TAG_TYPE,
      ""
    );
    const id = composePlantTag({ type: DEFAULT_PLC_TAG_TYPE, number });
    const tag = tagFromString(id);
    if (!tag) continue;
    taken.push({ ownerId: c.device.id, kind: "controller", tag });
    byDevice.set(c.device.id, { id, assigned: false, bound: c.bound });
  }
  return { byDevice, taken };
}

/** Taken tags, without the PLC ID of `deviceId`'s own controller. */
function takenExcept(ids: PlantControllerIds, deviceId: string | null): TakenTag[] {
  return ids.taken.filter((x) => !(x.kind === "controller" && x.ownerId === deviceId));
}

/** Next free number for a PLC class (and area) in the plant. */
export function nextPlcNumber(
  ids: PlantControllerIds,
  type: string,
  area: string,
  deviceId: string | null
): string {
  return nextFreeTagNumber(
    takenExcept(ids, deviceId).map((x) => x.tag),
    type,
    area
  );
}

/** PLC ID for a controller that is added now: the next free PLC number. */
export function nextFreePlcId(ids: PlantControllerIds): string {
  return composePlantTag({
    type: DEFAULT_PLC_TAG_TYPE,
    number: nextPlcNumber(ids, DEFAULT_PLC_TAG_TYPE, "", null),
  });
}

/** Who already uses `fullId` as a device tag or PLC ID, ignoring `deviceId`'s controller. */
export function findPlcIdOwner(
  ids: PlantControllerIds,
  fullId: string,
  deviceId: string | null
): { ownerId: string; kind: "device" | "controller" } | null {
  const target = fullId.trim().toUpperCase();
  if (!target) return null;
  const hit = takenExcept(ids, deviceId).find((x) => x.tag.full.toUpperCase() === target);
  return hit ? { ownerId: hit.ownerId, kind: hit.kind } : null;
}
