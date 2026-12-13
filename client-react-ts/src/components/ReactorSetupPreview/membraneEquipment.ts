import {
  MEMBRANE_ARCHITECTURE_PRESETS,
  MEMBRANE_EQUIPMENT_OPTIONS,
  type MembraneArchitecture,
  type MembraneReactorConfig,
  type MembraneReactorEquipment,
} from "../../lib/membraneReactorConfig";

/** Fittings that only exist when the vessel has a submerged membrane. */
const INTERNAL_MEMBRANE_ONLY_KEYS = new Set<keyof MembraneReactorEquipment>([
  "uv_shield_baffle",
  "permeate_pump",
  "backwash_valve",
  "sensor_tmp",
]);

/** Equipment switches that map to real hardware on the given architecture. */
export function membraneEquipmentOptionsForArch(
  architecture: MembraneArchitecture
) {
  const hasMembrane =
    MEMBRANE_ARCHITECTURE_PRESETS[architecture].hasInternalMembrane;
  if (hasMembrane) return MEMBRANE_EQUIPMENT_OPTIONS;
  return MEMBRANE_EQUIPMENT_OPTIONS.filter(
    (opt) => !INTERNAL_MEMBRANE_ONLY_KEYS.has(opt.key)
  );
}

/**
 * Apply an equipment change and keep coupled fittings consistent:
 * - turning the UV lamp on restores a UV source placement,
 * - backwash valve / TMP transmitter sit on the permeate line, so they need
 *   (and are removed with) the permeate pump.
 */
export function applyMembraneEquipmentUpdate(
  prev: MembraneReactorConfig,
  nextEquipment: MembraneReactorEquipment
): MembraneReactorConfig {
  const equipment = { ...nextEquipment };
  let uv_placement = prev.uv_placement;

  if (!prev.equipment.uv_lamp && equipment.uv_lamp && uv_placement === "none") {
    uv_placement =
      MEMBRANE_ARCHITECTURE_PRESETS[prev.architecture].defaultUvPlacement;
  }

  if (prev.equipment.permeate_pump && !equipment.permeate_pump) {
    equipment.backwash_valve = false;
    equipment.sensor_tmp = false;
  } else if (
    (!prev.equipment.backwash_valve && equipment.backwash_valve) ||
    (!prev.equipment.sensor_tmp && equipment.sensor_tmp)
  ) {
    equipment.permeate_pump = true;
  }

  return { ...prev, uv_placement, equipment };
}
