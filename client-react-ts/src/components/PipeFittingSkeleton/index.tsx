import { PIPE_FILL, PIPE_METAL } from "../pressure-vessel/pipe-style";
import { PipeSensorLibraryPreview } from "../PipeSensorGlyph";
import { EquipmentLibraryPreview } from "../process-equipment/ProcessEquipment";
import {
  isEquipmentKind,
  type PipeBore,
  type PipeFittingTileKind,
} from "../../lib/pipeFittings";
import type { PortSensorKind } from "../../lib/reactorPorts";

type PipeFittingSkeletonProps = {
  kind: PipeFittingTileKind;
  bore?: PipeBore;
  sensorKind?: PortSensorKind;
  height?: number;
};

const STROKE = PIPE_METAL.stroke;
const FILL = PIPE_FILL;
const CORE = PIPE_METAL.core;
const FLANGE = PIPE_METAL.flange;
const ARROW = "#525866";

function previewBores(bore: PipeBore) {
  const wide = 15;
  const thin = 8.5;
  if (bore === "wide") return { od: wide, wide, thin };
  return { od: thin, wide, thin };
}

function paintRun(
  d: string,
  od: number,
  join: "round" | "bevel" | "miter" = "round"
) {
  return (
    <>
      <path
        d={d}
        fill="none"
        stroke={STROKE}
        strokeWidth={od + 2.4}
        strokeLinecap="butt"
        strokeLinejoin={join}
      />
      <path
        d={d}
        fill="none"
        stroke={FILL}
        strokeWidth={od}
        strokeLinecap="butt"
        strokeLinejoin={join}
      />
      <path
        d={d}
        fill="none"
        stroke={CORE}
        strokeWidth={Math.max(2, od * 0.36)}
        strokeLinecap="butt"
        strokeLinejoin={join}
        opacity={0.78}
      />
    </>
  );
}

function cuff(
  x: number,
  y: number,
  od: number,
  orient: "h" | "v"
) {
  const span = od + 5.5;
  const thick = 3.2;
  const rect =
    orient === "h"
      ? { x: x - thick / 2, y: y - span / 2, width: thick, height: span }
      : { x: x - span / 2, y: y - thick / 2, width: span, height: thick };
  return (
    <rect
      {...rect}
      rx={1}
      fill={FLANGE}
      stroke={STROKE}
      strokeWidth={1.1}
    />
  );
}

function chevron(x: number, y: number, angle: number, key: string) {
  return (
    <g
      key={key}
      transform={`translate(${x} ${y}) rotate(${angle})`}
      fill={ARROW}
    >
      <path d="M -3.2 0 H 1.8 M -0.4 -2 L 3.6 0 L -0.4 2 Z" />
    </g>
  );
}

function ForkPreview({
  branches,
  wide,
  thin,
}: {
  branches: 2 | 3;
  wide: number;
  thin: number;
}) {
  const cx = 36;
  const leg = branches === 3 ? 20 : 14;
  const barY = 34;
  const bend = 8;
  const stemFace = wide / 2;
  const arm = (side: -1 | 1) =>
    [
      `M ${cx + side * leg} 64`,
      `V ${barY + bend}`,
      `A ${bend} ${bend} 0 0 ${side < 0 ? 1 : 0} ${cx + side * (leg - bend)} ${barY}`,
      `H ${cx + side * stemFace}`,
    ].join(" ");
  return (
    <>
      {paintRun(arm(-1), thin)}
      {paintRun(arm(1), thin)}
      {branches === 3 ? paintRun(`M ${cx} 64 V ${barY}`, thin) : null}
      {paintRun(`M ${cx} ${barY + thin / 2 + 1} V 8`, wide, "bevel")}
      {cuff(cx, 10, wide, "v")}
      {cuff(cx - leg, 62, thin, "v")}
      {cuff(cx + leg, 62, thin, "v")}
      {branches === 3 ? cuff(cx, 62, thin, "v") : null}
    </>
  );
}

/** Compact SVG preview for device-library piping & equipment tiles. */
export default function PipeFittingSkeleton({
  kind,
  bore = "thin",
  sensorKind = "temperature",
  height = 72,
}: PipeFittingSkeletonProps) {
  if (kind === "sensor") {
    return <PipeSensorLibraryPreview sensorKind={sensorKind} height={height} />;
  }
  if (isEquipmentKind(kind)) {
    return <EquipmentLibraryPreview kind={kind} height={height} />;
  }

  const { od, wide, thin } = previewBores(bore);
  const cx = 36;

  return (
    <svg
      className="pipe-fitting-skel"
      width={height}
      height={height}
      viewBox="0 0 72 72"
      aria-hidden="true"
    >
      {kind === "cross" ? (
        <>
          {paintRun(`M 10 ${cx} H 62`, od)}
          {paintRun(`M ${cx} 10 V 62`, od)}
          <rect
            x={cx - od / 2 - 2.2}
            y={cx - od / 2 - 2.2}
            width={od + 4.4}
            height={od + 4.4}
            rx={2.5}
            fill={FLANGE}
            stroke={STROKE}
            strokeWidth={1.1}
            opacity={0.45}
          />
          {cuff(12, cx, od, "h")}
          {cuff(60, cx, od, "h")}
          {cuff(cx, 12, od, "v")}
          {cuff(cx, 60, od, "v")}
        </>
      ) : null}

      {kind === "fork2" ? <ForkPreview branches={2} wide={wide} thin={thin} /> : null}

      {kind === "fork3" ? <ForkPreview branches={3} wide={wide} thin={thin} /> : null}

      {kind === "reducer" ? (
        <>
          {paintRun("M 6 36 H 26", wide, "bevel")}
          <polygon
            points={`26,${36 - wide / 2 - 1.2} 46,${36 - thin / 2 - 1.2} 46,${36 + thin / 2 + 1.2} 26,${36 + wide / 2 + 1.2}`}
            fill={STROKE}
          />
          <polygon
            points={`26,${36 - wide / 2} 46,${36 - thin / 2} 46,${36 + thin / 2} 26,${36 + wide / 2}`}
            fill={FILL}
          />
          <polygon
            points={`26,${36 - wide * 0.18} 46,${36 - thin * 0.18} 46,${36 + thin * 0.18} 26,${36 + wide * 0.18}`}
            fill={CORE}
            opacity={0.78}
          />
          {paintRun("M 46 36 H 66", thin, "bevel")}
          {cuff(26, 36, wide, "h")}
          {cuff(46, 36, thin, "h")}
          {chevron(36, 36, 0, "red")}
        </>
      ) : null}
    </svg>
  );
}
