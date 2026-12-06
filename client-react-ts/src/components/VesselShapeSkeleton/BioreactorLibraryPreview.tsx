import { useMemo } from "react";
import {
  defaultBioreactorGeometry,
  defaultPiping,
  type VesselShapeId,
} from "../../lib/bioreactorGeometry";
import BioreactorCard from "../Canvas/BioreactorCard";
import { layoutFromGeometry } from "../Canvas/bioreactorLayout";
import { VESSEL_MAX_FILL_UNITS } from "../pressure-vessel/constants";

type BioreactorLibraryPreviewProps = {
  shape: VesselShapeId;
  height?: number;
};

const NOOP = () => {};

/**
 * Exact scaled render of `BioreactorCard` so Device Library tiles match the
 * live Blueprint canvas model 1:1.
 */
export default function BioreactorLibraryPreview({
  shape,
  height = 68,
}: BioreactorLibraryPreviewProps) {
  const layout = useMemo(
    () =>
      layoutFromGeometry(
        defaultBioreactorGeometry(),
        shape,
        defaultPiping()
      ),
    [shape]
  );

  // Target the vessel + stub envelope (~86% of the 800×750 card) so the tank
  // fills the tile cleanly at the same visual weight as equipment icons.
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
      <BioreactorCard
        vesselShape={shape}
        fillUnits={Math.round(VESSEL_MAX_FILL_UNITS * 0.78)}
        rotorVal={0}
        aeratorVal={0}
        jacketMode="idle"
        doseMode="idle"
        translateX={-(layout.cardWidth * (1 - scale)) / 2}
        translateY={-(layout.cardHeight * (1 - scale)) / 2}
        scale={scale}
        onMouseDown={NOOP}
      />
    </div>
  );
}
