import { PipeSensorInlineMount } from "../../../components/PipeSensorGlyph";
import { SENSOR_FITTING_DRAW_SIZE } from "../../../lib/pipeFittings";
import type { PortSensorKind } from "../../../lib/reactorPorts";
import { FITTING_SCALE } from "./PipeFittingNode";
import type { PipeSensorSnapTarget } from "./pipeSensorDropMath";

/**
 * Ghost overlay rendered inside `<ViewportPortal>` while dragging a sensor
 * over a plant pipe, showing the exact inline clamp location and orientation.
 */
export function PipeSensorSnapGhost({
  snap,
  sensorKind,
}: {
  snap: PipeSensorSnapTarget;
  sensorKind: PortSensorKind;
}) {
  const size = SENSOR_FITTING_DRAW_SIZE;
  const cx = size / 2;
  const cy = size / 2;
  const canvasSize = size * FITTING_SCALE;
  const flipTransform = snap.flip ? `matrix(-1 0 0 1 ${2 * cx} 0)` : undefined;

  return (
    <div
      className="bp-sensor-snap-ghost"
      style={{
        position: "absolute",
        left: snap.nodeX,
        top: snap.nodeY,
        width: canvasSize,
        height: canvasSize,
        pointerEvents: "none",
        zIndex: 40,
      }}
      aria-hidden="true"
    >
      <svg
        width={canvasSize}
        height={canvasSize}
        viewBox={`0 0 ${size} ${size}`}
        style={{ overflow: "visible", display: "block" }}
      >
        <circle
          cx={cx}
          cy={cy}
          r={Math.max(20, snap.lineOd / 2 + 12)}
          fill="rgba(234, 179, 8, 0.14)"
          stroke="var(--cp-edit, #eab308)"
          strokeWidth={2.2}
          strokeDasharray="5 4"
        />
        <g transform={`rotate(${snap.rotation} ${cx} ${cy})`} opacity={0.92}>
          <g transform={flipTransform}>
            <PipeSensorInlineMount
              sensorKind={sensorKind}
              cx={cx}
              cy={cy}
              pipeOd={snap.lineOd}
              mounted
              rotation={snap.rotation}
              flipped={snap.flip}
            />
          </g>
        </g>
      </svg>
    </div>
  );
}
