import { useMemo } from "react";
import {
  defaultProcessVesselConfig,
  type ClarifierVariant,
  type ProcessVesselKind,
  type StorageTankVariant,
} from "../../lib/processVesselConfig";
import { VESSEL_MAX_FILL_UNITS } from "../pressure-vessel/constants";
import ProcessVesselCard from "./ProcessVesselCard";
import { layoutProcessVessel } from "./processVesselLayout";

const NOOP = () => {};

export default function ProcessVesselLibraryPreview({
  kind,
  variant,
  height = 68,
}: {
  kind: ProcessVesselKind;
  variant: StorageTankVariant | ClarifierVariant;
  height?: number;
}) {
  const config = useMemo(
    () => defaultProcessVesselConfig(kind, variant),
    [kind, variant]
  );
  const layout = useMemo(() => layoutProcessVessel(config), [config]);
  const maxWFactor = kind === "clarifier" ? 1.55 : 1.18;
  const scale = Math.min(
    (height * maxWFactor) / (layout.cardWidth * 0.86),
    height / (layout.cardHeight * 0.88)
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
      <ProcessVesselCard
        config={config}
        fillUnits={Math.round(VESSEL_MAX_FILL_UNITS * (kind === "clarifier" ? 0.86 : 0.72))}
        cipOn={false}
        rakeOn={false}
        rakeRpm={0}
        flocRpm={0}
        sludgeBlanketPct={26}
        translateX={-(layout.cardWidth * (1 - scale)) / 2}
        translateY={-(layout.cardHeight * (1 - scale)) / 2}
        scale={scale}
        onMouseDown={NOOP}
      />
    </div>
  );
}
