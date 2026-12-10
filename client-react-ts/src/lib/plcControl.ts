import {
  defaultControllerConfig,
  nextAvailablePlcUnitId,
  parseControllerConfig,
  type ControllerPlatform,
} from "./edgeController";
import {
  isInlineFittingDevice,
  parsePipeFittingConfig,
  type InlineDeviceLike,
} from "./pipeFittings";
import {
  composePlantTag,
  parsePlantTag,
  toPlantTagPatch,
  type TaggedDeviceLike,
} from "./plantTags";

/**
 * The plant PLC on the planning board. It is stored like inline equipment
 * (`pipe_fitting`, `config.kind = "plc"`) and carries the same
 * `config.controller` block the PLC & Edge Controllers panel uses, so its
 * platform and modules can move into the controller settings later.
 */

export type PlcLibraryItem = {
  platform: ControllerPlatform;
  labelKey: string;
  hintKey: string;
  /** Short label for the platform switch on the canvas. */
  shortKey: string;
};

/** Platforms offered in the device library and on the PLC's platform switch. */
export const PLC_LIBRARY_PLATFORMS: PlcLibraryItem[] = [
  {
    platform: "raspberry_pi",
    labelKey: "piping.plcRaspberryPi",
    hintKey: "piping.plcRaspberryPiHint",
    shortKey: "piping.plcShortPi",
  },
  {
    platform: "revpi_connect",
    labelKey: "piping.plcRevPi",
    hintKey: "piping.plcRevPiHint",
    shortKey: "piping.plcShortRevPi",
  },
  {
    platform: "plc_modbus",
    labelKey: "piping.plcIndustrial",
    hintKey: "piping.plcIndustrialHint",
    shortKey: "piping.plcShortIndustrial",
  },
];

export function isPlcLibraryPlatform(value: unknown): value is ControllerPlatform {
  return PLC_LIBRARY_PLATFORMS.some((item) => item.platform === value);
}

export function isPlcDevice(device: InlineDeviceLike | null | undefined): boolean {
  if (!device || !isInlineFittingDevice(device)) return false;
  return parsePipeFittingConfig(device.config, device).kind === "plc";
}

/**
 * Config for a newly placed PLC: kind, controller platform and the next
 * PLC-### number that no plant tag or reactor controller uses yet. The
 * number is both its plant tag and its controller unit ID.
 */
export function newPlcConfig(
  platform: ControllerPlatform,
  plantDevices: TaggedDeviceLike[]
): Record<string, unknown> {
  const taken = plantDevices.flatMap((device) => {
    const config = device.config ?? undefined;
    const tag = parsePlantTag(config);
    return [
      tag?.type === "PLC" ? `PLC-${tag.number}` : null,
      config?.controller ? (parseControllerConfig(config).unit_id ?? null) : null,
    ];
  });
  const unitId = nextAvailablePlcUnitId(taken);
  const number = unitId.slice("PLC-".length);
  return {
    kind: "plc",
    rotation: 0,
    controller: { ...defaultControllerConfig(platform), unit_id: unitId },
    ...toPlantTagPatch({
      type: "PLC",
      number,
      full: composePlantTag({ type: "PLC", number }),
    }),
  };
}
