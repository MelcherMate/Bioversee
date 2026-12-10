import { createContext, useContext } from "react";
import type {
  DoseMode,
  JacketMode,
} from "../../../components/Canvas/BioreactorCard";
import type { PushToast } from "../../../components/bioreactor/useBioreactorController";
import type { BioreactorPiping } from "../../../lib/bioreactorGeometry";
import type { ControllerPlatform } from "../../../lib/edgeController";
import type { PipeNetworkRoles } from "../../../lib/pipeNetwork";
import type { ReactorUtilityAvailability } from "../../../lib/reactorUtilitySupply";
import type {
  ThermalLoopDrive,
  ThermalLoopField,
} from "../../../lib/thermalLoopColor";
import type { ThermalLoopLayout } from "../../../lib/thermalLoopTopology";
import type { AppUser } from "../../../lib/user";
import type { CanvasLayerVisibility } from "./canvasLayers";

export type CanvasDisplayOptions = {
  /** Show AutoCAD Plant 3D-style P&ID tag plates & service lines (e.g. BR-101, FCV-101). */
  showTags: boolean;
  /** Which plant systems are drawn: process water, air, thermal jacket, control system. */
  layers: CanvasLayerVisibility;
};

export type BlueprintContextValue = {
  user: AppUser;
  /** Canvas edit mode: layout and wiring changes are allowed. */
  editing: boolean;
  selectedId: string | null;
  /** All units in the current canvas selection (marquee / multi-select). */
  selectedIds: string[];
  /** Unit whose controls fill the docks; lags selectedId while the docks slide out. */
  dockedId: string | null;
  /** Portal targets: the docked node renders its controls / charts here. */
  controlsDock: HTMLElement | null;
  chartsDock: HTMLElement | null;
  /** Visibility toggles for P&ID tags, device names, and On/Off/Open/Closed signs. */
  displayOptions: CanvasDisplayOptions;
  /** Applies immediately, then saves to the device config (reverts on failure). */
  setPiping: (deviceId: string, piping: BioreactorPiping) => void;
  /** Applies immediately, then saves the unit name (reverts on failure). */
  renameDevice: (deviceId: string, name: string) => void;
  /** Bumped to focus a unit's name field on the canvas (Rename in the context menu). */
  nameFocus: { id: string; key: number } | null;
  /** Connection pipe picked in edit mode; shows its remove button. */
  selectedPipeId: string | null;
  removePipe: (edgeId: string) => void;
  /** Align a unit to its upstream process connection (Aspen Plus Align Blocks). */
  alignNode: (deviceId: string) => void;
  /** Straighten a pipe by aligning its downstream unit to its upstream nozzle. */
  alignPipe: (edgeId: string) => void;
  /** Open the AutoCAD Plant 3D-style Assign Tag dialog for a unit. */
  openAssignTag: (deviceId: string) => void;
  /** Switch a PLC's controller platform (redraws its cabinet; undoable). */
  setPlcPlatform: (deviceId: string, platform: ControllerPlatform) => void;
  /** Flow direction through every pipe and fitting, inferred from the reactor nozzles. */
  pipeNetwork: PipeNetworkRoles | null;
  /** Utility sources reachable to each bioreactor (jacket / air / dose). */
  reactorUtilities: Map<string, ReactorUtilityAvailability>;
  /** Live jacket duty per reactor — warm/cold/idle for linked utility glyphs. */
  reactorJacketModes: Map<string, JacketMode>;
  reportJacketMode: (reactorId: string, mode: JacketMode) => void;
  /**
   * Continuous jacket HX drive (pump + setpoint + vessel °C) for the convective
   * loop temperature field.
   */
  reportJacketThermal: (reactorId: string, drive: ThermalLoopDrive) => void;
  /** Jacket tank/HX fittings painted from their linked reactor duty. */
  jacketUtilityModes: Map<string, JacketMode>;
  /** Normalized HX-outlet→return stations for jacket pipes / vessel U / TCU stubs. */
  thermalLoopLayout: ThermalLoopLayout;
  /** Convective 1-D temperature field per reactor jacket loop. */
  thermalLoopFields: Map<string, ThermalLoopField>;
  /** Jacket TCU fitting id → reactor that drives its loop field. */
  jacketUtilToReactor: Map<string, string>;
  /** Live dose duty per reactor — acid/base/idle for linked dosing skids. */
  reactorDoseModes: Map<string, DoseMode>;
  reportDoseMode: (reactorId: string, mode: DoseMode) => void;
  /** Dual-tank dosing skids painted from their linked reactor duty. */
  doseUtilityModes: Map<string, DoseMode>;
  /** Live aeration duty per reactor — drives air pipe & linked compressor state. */
  reactorAirModes: Map<string, boolean>;
  reportAirMode: (reactorId: string, active: boolean) => void;
  /** Air compressors driven by their linked reactor's aeration demand. */
  airCompressorModes: Map<string, boolean>;
  push: PushToast;
};

export const BlueprintContext = createContext<BlueprintContextValue | null>(null);

export function useBlueprint(): BlueprintContextValue {
  const value = useContext(BlueprintContext);
  if (!value) throw new Error("useBlueprint must be used inside BlueprintContext");
  return value;
}
