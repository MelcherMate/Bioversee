import { useMemo } from "react";
import { ViewportPortal, useNodes, type Node, type XYPosition } from "@xyflow/react";
import type { AccessibleDevice } from "../../../lib/devices";
import { useBlueprint } from "./BlueprintContext";
import {
  buildControlScheme,
  type CableGland,
  type SignalJunctionBox,
} from "./controlSignals";
import "./ControlSignalLayer.css";

function pathOf(points: XYPosition[]): string {
  return points.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ");
}

/** Cable gland stub protruding from a junction box edge. */
function glandRect({ x, y, side }: CableGland) {
  switch (side) {
    case "top":
      return { x: x - 2.2, y: y - 2.4, width: 4.4, height: 2.8 };
    case "bottom":
      return { x: x - 1.8, y: y - 0.6, width: 3.6, height: 2.6 };
    case "left":
      return { x: x - 2, y: y - 1.6, width: 2.6, height: 3.2 };
    case "right":
      return { x: x - 0.6, y: y - 1.6, width: 2.6, height: 3.2 };
  }
}

function JunctionBox({ box }: { box: SignalJunctionBox }) {
  const { x, y, width, height } = box;
  return (
    <g className="bp-signals__jb">
      {box.lines.map((line) => (
        <path key={line.key} className="bp-signals__line" d={pathOf(line.points)} />
      ))}
      <rect
        className="bp-signals__jb-body"
        x={x}
        y={y}
        width={width}
        height={height}
        rx={2.5}
      />
      <path
        className="bp-signals__jb-lid"
        d={`M ${x + 2.5} ${y + 3.2} H ${x + width - 2.5}`}
      />
      {box.glands.map((gland, i) => (
        <rect key={i} className="bp-signals__gland" {...glandRect(gland)} rx={0.8} />
      ))}
      {box.label ? (
        <text
          className="bp-signals__jb-label"
          x={x + width / 2}
          y={y + height / 2 + 2.6}
          textAnchor="middle"
        >
          {box.label}
        </text>
      ) : null}
    </g>
  );
}

/**
 * Control system layer: dashed signal cables from the plant PLC to every
 * switched or measured unit, and reactor junction boxes. Drawn under the
 * units, like pipes, so each cable ends at the part it is wired to.
 */
export default function ControlSignalLayer() {
  const { displayOptions } = useBlueprint();
  const nodes = useNodes<Node<{ device: AccessibleDevice }>>();
  const visible = displayOptions.layers.control;
  const scheme = useMemo(
    () => (visible ? buildControlScheme(nodes, displayOptions.layers) : null),
    [visible, nodes, displayOptions.layers]
  );
  if (!scheme) return null;
  return (
    <ViewportPortal>
      <svg className="bp-signals" width={1} height={1} aria-hidden="true">
        {scheme.plcs.map((plc) => (
          <g key={plc.key}>
            {plc.lines.map((line) => (
              <path key={line.key} className="bp-signals__line" d={pathOf(line.points)} />
            ))}
          </g>
        ))}
        {scheme.boxes.map((box) => (
          <JunctionBox key={box.key} box={box} />
        ))}
      </svg>
    </ViewportPortal>
  );
}
