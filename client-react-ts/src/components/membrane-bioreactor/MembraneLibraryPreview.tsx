import { useMemo } from "react";
import { defaultPiping } from "../../lib/bioreactorGeometry";
import {
  defaultMembraneReactorConfig,
  type MembraneArchitecture,
} from "../../lib/membraneReactorConfig";
import { VESSEL_MAX_FILL_UNITS } from "../pressure-vessel/constants";
import MembraneReactorCard from "./MembraneReactorCard";
import { layoutMembraneReactor } from "./membraneReactorLayout";

type MembraneLibraryPreviewProps = {
  architecture: MembraneArchitecture;
  height?: number;
};

const NOOP = () => {};

/**
 * Exact scaled render of `MembraneReactorCard` so Device Library tiles match
 * the live Blueprint canvas model 1:1.
 */
export default function MembraneLibraryPreview({
  architecture,
  height = 68,
}: MembraneLibraryPreviewProps) {
  const defaults = useMemo(
    () => defaultMembraneReactorConfig(architecture),
    [architecture]
  );
  const piping = useMemo(() => defaultPiping(), []);
  const layout = useMemo(
    () => layoutMembraneReactor(architecture, piping),
    [architecture, piping]
  );

  const scale = Math.min(
    (height * 1.18) / (layout.cardWidth * 0.82),
    height / (layout.cardHeight * 0.84)
  );
  const boxW = Math.round(layout.cardWidth * scale);
  const boxH = Math.round(layout.cardHeight * scale);

  return (
    <div
      style={{
        position: "relative",
        width: boxW,
        height: boxH,
        pointerEvents: "none",
        overflow: "visible",
      }}
      aria-hidden="true"
    >
      <MembraneReactorCard
        architecture={defaults.architecture}
        catalystMode={defaults.catalyst_mode}
        uvPlacement={defaults.uv_placement}
        equipment={defaults.equipment}
        piping={piping}
        fillUnits={Math.round(VESSEL_MAX_FILL_UNITS * 0.85)}
        uvOn={defaults.uv_placement !== "none"}
        uvIntensity={80}
        permeateOn={defaults.equipment.permeate_pump}
        backwashOn={false}
        aeratorVal={0}
        rotorVal={0}
        tmpKpa={14}
        translateX={-(layout.cardWidth * (1 - scale)) / 2}
        translateY={-(layout.cardHeight * (1 - scale)) / 2}
        scale={scale}
        onMouseDown={NOOP}
      />
    </div>
  );
}
