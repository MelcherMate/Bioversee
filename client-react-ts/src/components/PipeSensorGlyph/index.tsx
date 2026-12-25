import { useId, type MouseEvent } from "react";
import {
  LID_PORT_FLANGE_H,
  LID_PORT_FLANGE_W,
  LID_PORT_SLEEVE_W,
  waterWidthForOd,
} from "../Canvas/bioreactorLayout";
import { APPLE_DEPTH_COLORS } from "../pressure-vessel/apple-depth-style";
import { PIPE_FILL, PIPE_METAL } from "../pressure-vessel/pipe-style";
import {
  PORT_ITEM_BY_KIND,
  type PortSensorKind,
} from "../../lib/reactorPorts";
import type { PipeFittingRotation } from "../../lib/pipeFittings";

const SLEEVE_HALF = LID_PORT_SLEEVE_W / 2;
const FLANGE_HALF = LID_PORT_FLANGE_W / 2;
const LABEL_MAX_W = 12.5;

export function PipeSensorGradientDefs({ uid }: { uid: string }) {
  return (
    <defs>
      <linearGradient id={`ps-steel-${uid}`} x1="0" x2="1">
        <stop offset="0" stopColor="#858c99" />
        <stop offset="0.42" stopColor="#dce0e7" />
        <stop offset="1" stopColor="#757c89" />
      </linearGradient>
      <linearGradient id={`ps-neck-${uid}`} x1="0" x2="1">
        <stop offset="0" stopColor="#9aa1a8" />
        <stop offset="0.45" stopColor="#eef1f3" />
        <stop offset="1" stopColor="#8a9198" />
      </linearGradient>
      <linearGradient id={`ps-stem-${uid}`} x1="0" x2="1">
        <stop offset="0" stopColor="#8d949b" />
        <stop offset="0.4" stopColor="#e3e7ea" />
        <stop offset="1" stopColor="#7c838a" />
      </linearGradient>
      <linearGradient id={`ps-flange-${uid}`} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" stopColor="#cfd4dc" />
        <stop offset="1" stopColor="#7f8694" />
      </linearGradient>
      <linearGradient id={`ps-gold-${uid}`} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" stopColor="#f5d76e" />
        <stop offset="0.42" stopColor="#e8b923" />
        <stop offset="1" stopColor="#c99212" />
      </linearGradient>
      <linearGradient id={`ps-dark-${uid}`} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" stopColor="#4a4a4a" />
        <stop offset="1" stopColor="#141414" />
      </linearGradient>
      <radialGradient id={`ps-glass-${uid}`} cx="0.35" cy="0.3" r="0.8">
        <stop offset="0" stopColor="#e6f6ff" stopOpacity="0.95" />
        <stop offset="0.55" stopColor="#9fc6d6" stopOpacity="0.78" />
        <stop offset="1" stopColor="#4b6b78" stopOpacity="0.92" />
      </radialGradient>
    </defs>
  );
}

/**
 * Short sensor code on the gold transmitter housing (matches `LidPorts.tsx` 1:1).
 * Counter-transforms `flipped` and `rotation` so the text stays upright and legible
 * regardless of how the pipe run is oriented.
 */
function SensorHeadLabel({
  x,
  y,
  label,
  rotation = 0,
  flipped = false,
}: {
  x: number;
  y: number;
  label: string;
  rotation?: PipeFittingRotation;
  flipped?: boolean;
}) {
  const len = Array.from(label).length;
  const fontSize = len <= 2 ? 7 : len === 3 ? 5.4 : 4.6;
  const tooWide = len * fontSize * 0.68 > LABEL_MAX_W;
  const transform = `translate(${x} ${y})${flipped ? " scale(-1 1)" : ""}${
    rotation ? ` rotate(${-rotation})` : ""
  }`;
  return (
    <g transform={transform}>
      <text
        x={0}
        y={0}
        textAnchor="middle"
        dominantBaseline="central"
        fontSize={fontSize}
        fontWeight={800}
        fill="#3b2a05"
        fontFamily="system-ui, sans-serif"
        textLength={tooWide ? LABEL_MAX_W : undefined}
        lengthAdjust={tooWide ? "spacingAndGlyphs" : undefined}
      >
        {label}
      </text>
    </g>
  );
}

/**
 * Industrial gold transmitter head — identical 1:1 dimensions and styling to
 * `LidPorts.tsx` (`Head`), with green/red alarm lamp and code label.
 */
function TransmitterHead({
  x,
  baseY,
  g,
  label,
  alarm,
  rotation = 0,
  flipped = false,
}: {
  x: number;
  baseY: number;
  g: (name: string) => string;
  label: string;
  alarm: boolean;
  rotation?: PipeFittingRotation;
  flipped?: boolean;
}) {
  const neckTop = baseY - 13.5;
  const headTop = neckTop - 26;
  return (
    <g>
      <rect
        x={x - 5.5}
        y={neckTop}
        width={11}
        height={14}
        fill={g("neck")}
        stroke="#6b7280"
        strokeWidth={0.75}
      />
      <rect
        x={x - 15}
        y={headTop}
        width={30}
        height={26}
        rx={6}
        fill={g("gold")}
        stroke="#a8790c"
        strokeWidth={0.6}
      />
      <rect
        x={x - 15}
        y={headTop + 0.5}
        width={30}
        height={2}
        rx={1}
        fill="#fff"
        opacity={0.35}
      />
      <rect
        x={x + 14}
        y={headTop + 7}
        width={6}
        height={12}
        rx={2}
        fill={g("dark")}
      />
      <rect
        x={x - 12.5}
        y={headTop + 4.5}
        width={9}
        height={10}
        rx={2}
        fill={g("dark")}
      />
      <circle
        cx={x - 8}
        cy={headTop + 9.5}
        r={2.3}
        fill={alarm ? "#f04438" : "#3dd68c"}
      />
      <SensorHeadLabel
        x={x + 5.5}
        y={headTop + 9.8}
        label={label}
        rotation={rotation}
        flipped={flipped}
      />
      <rect
        x={x - 11}
        y={headTop + 18}
        width={22}
        height={3}
        rx={1.5}
        fill="#000"
        opacity={0.18}
      />
    </g>
  );
}

/**
 * Measuring element inside the inline pipe sight-flow cell, matching the
 * reactor sensor measuring principles in `LidPorts.tsx`.
 */
function InlineSensorElement({
  kind,
  cx,
  cy,
  boreHalf,
  accent,
  g,
}: {
  kind: PortSensorKind;
  cx: number;
  cy: number;
  boreHalf: number;
  accent: string;
  g: (name: string) => string;
}) {
  // Scale probe tip gently so it fits cleanly inside thin or wide pipe bores.
  const availDepth = Math.max(8, boreHalf * 1.65);
  const tipScale = Math.min(0.72, Math.max(0.42, availDepth / 22));
  const topY = cy - boreHalf + 0.5;

  if (kind === "pressure") {
    // Flush sanitary piezoresistive diaphragm at the top of the flow bore.
    return (
      <g>
        <rect
          x={cx - 6.5}
          y={topY - 1.2}
          width={13}
          height={2.6}
          rx={1}
          fill={g("stem")}
          stroke="#475569"
          strokeWidth={0.6}
        />
        <rect
          x={cx - 4.8}
          y={topY + 1.1}
          width={9.6}
          height={1.6}
          rx={0.8}
          fill={accent}
        />
      </g>
    );
  }

  if (kind === "level") {
    // Compact inline ultrasonic acoustic transducer + wave fronts across the bore.
    return (
      <g transform={`translate(${cx} ${topY}) scale(${tipScale})`}>
        <path d="M -6 0 H 6 L 9.5 9 H -9.5 Z" fill={g("dark")} />
        <rect x={-9.5} y={8.5} width={19} height={2.4} rx={0.9} fill={accent} />
        {[0, 1].map((i) => (
          <path
            key={i}
            d={`M ${-7 - i * 3.5} ${14 + i * 5.5} Q 0 ${18 + i * 6.5} ${7 + i * 3.5} ${14 + i * 5.5}`}
            fill="none"
            stroke={accent}
            strokeOpacity={0.7 - i * 0.22}
            strokeWidth={1.6}
          />
        ))}
      </g>
    );
  }

  if (kind === "levelHydrostatic") {
    return (
      <g transform={`translate(${cx} ${topY}) scale(${tipScale})`}>
        <rect
          x={-2.2}
          y={0}
          width={4.4}
          height={6}
          fill={g("stem")}
          stroke="#6b7178"
          strokeWidth={0.5}
        />
        <rect
          x={-6}
          y={5.5}
          width={12}
          height={15}
          rx={2.5}
          fill={g("stem")}
          stroke="#6b7178"
          strokeWidth={0.6}
        />
        <rect x={-6} y={10.5} width={12} height={2.6} fill={accent} />
        <rect x={-4.2} y={19.5} width={8.4} height={2.4} rx={1} fill={g("dark")} />
      </g>
    );
  }

  if (kind === "floatLevel") {
    return (
      <g transform={`translate(${cx} ${topY}) scale(${tipScale})`}>
        <rect
          x={-1.8}
          y={0}
          width={3.6}
          height={21}
          fill={g("stem")}
          stroke="#6b7178"
          strokeWidth={0.5}
        />
        <rect x={-4.5} y={3.5} width={9} height={2} rx={0.9} fill={g("dark")} />
        <rect x={-4.5} y={18.5} width={9} height={2} rx={0.9} fill={g("dark")} />
        <ellipse
          cx={0}
          cy={11.5}
          rx={6.5}
          ry={6.8}
          fill={accent}
          stroke="#9a3412"
          strokeWidth={0.8}
        />
        <ellipse cx={-2} cy={9.2} rx={2} ry={2.2} fill="#fff" opacity={0.42} />
      </g>
    );
  }

  return (
    <g transform={`translate(${cx} ${topY}) scale(${tipScale})`}>
      {/* Short stainless probe stem emerging from the sanitary saddle port */}
      <rect
        x={-2.8}
        y={-1}
        width={5.6}
        height={5.5}
        fill={g("stem")}
        stroke="#6b7178"
        strokeWidth={0.5}
      />
      <g transform="translate(0 3.5)">
        {kind === "temperature" ? (
          <path
            d="M -3 0 V 15 Q 0 20 3 15 V 0 Z"
            fill={g("stem")}
            stroke="#6b7178"
            strokeWidth={0.65}
          />
        ) : kind === "ph" || kind === "orp" ? (
          <g>
            <rect
              x={-4}
              y={0}
              width={8}
              height={5.5}
              fill={kind === "orp" ? "#d4a017" : accent}
            />
            <ellipse
              cx={0}
              cy={11.5}
              rx={5.4}
              ry={7}
              fill={g("glass")}
              stroke="#3d5560"
              strokeWidth={0.75}
            />
          </g>
        ) : kind === "dissolvedOxygen" ? (
          <g>
            <rect x={-5} y={0} width={10} height={13.5} rx={1.5} fill={g("dark")} />
            <rect x={-5} y={3} width={10} height={2.5} fill={accent} />
            <rect
              x={-4}
              y={13.5}
              width={8}
              height={3}
              rx={1}
              fill="#e5e7eb"
              stroke="#6b7178"
              strokeWidth={0.55}
            />
          </g>
        ) : kind === "conductivity" ? (
          <g>
            <rect x={-4.5} y={0} width={9} height={17} rx={2} fill={g("dark")} />
            <rect x={-4.5} y={4.8} width={9} height={2} fill="#d1d5db" />
            <rect x={-4.5} y={10.5} width={9} height={2} fill="#d1d5db" />
          </g>
        ) : kind === "turbidity" || kind === "cod" ? (
          <g>
            <rect x={-6.8} y={0} width={13.6} height={17} rx={2.4} fill={g("dark")} />
            <rect x={-6.8} y={2} width={13.6} height={2.1} fill={accent} />
            {kind === "cod" ? (
              <rect
                x={-6.8}
                y={8.5}
                width={13.6}
                height={4.8}
                fill="#7dd3fc"
                opacity={0.72}
              />
            ) : (
              <circle
                cx={0}
                cy={11.2}
                r={3}
                fill="#7dd3fc"
                stroke="#0c4a6e"
                strokeWidth={0.65}
              />
            )}
          </g>
        ) : (
          // Ion-selective electrodes (ammonia, nitrate, chlorine): colored membrane cap
          <g>
            <rect x={-4.5} y={0} width={9} height={11.5} fill={g("dark")} />
            <path
              d="M -4.5 11.5 H 4.5 V 14.5 Q 0 20 -4.5 14.5 Z"
              fill={accent}
              stroke="#1f2937"
              strokeWidth={0.55}
            />
          </g>
        )}
      </g>
    </g>
  );
}

export type PipeSensorInlineMountProps = {
  sensorKind: PortSensorKind;
  cx: number;
  cy: number;
  pipeOd: number;
  alarm?: boolean;
  rotation?: PipeFittingRotation;
  flipped?: boolean;
  hoverable?: boolean;
  onMouseEnter?: (e: MouseEvent<SVGGElement>) => void;
  onMouseLeave?: () => void;
};

/**
 * Sanitary inline pipe sensor assembly centered at `(cx, cy)`:
 * - Upper & lower saddle clamp jaws (leaving the flow bore open so flowing
 *   water / thermal dashes pass cleanly behind the sight window)
 * - Sight-flow window with the sensor's specific immersed probe / transducer tip
 * - Weld-neck skirt, bolted sanitary flange, and gold industrial transmitter head
 */
export function PipeSensorInlineMount({
  sensorKind,
  cx,
  cy,
  pipeOd,
  alarm = false,
  rotation = 0,
  flipped = false,
  hoverable = false,
  onMouseEnter,
  onMouseLeave,
}: PipeSensorInlineMountProps) {
  const uid = useId().replace(/:/g, "");
  const g = (name: string) => `url(#ps-${name}-${uid})`;
  const meta = PORT_ITEM_BY_KIND[sensorKind] ?? PORT_ITEM_BY_KIND.temperature;

  // Keep the inner liquid bore open for flow while framing it in a sight cell.
  const boreHalf = Math.max(4.5, waterWidthForOd(Math.max(12, pipeOd)) / 2);
  const outerHalf = Math.max(boreHalf + 3, pipeOd / 2 + 2.4);
  const jawHeight = Math.max(2.6, outerHalf - boreHalf);

  // Position flange & transmitter head so they clear wide (30 px) and thin pipes
  // while staying completely inside the 120×120 fitting viewBox (headTop >= 1.5).
  const flangeTopY = Math.min(41.5, cy - outerHalf - 1.5);
  const flangeBottomY = flangeTopY + LID_PORT_FLANGE_H;
  const skirtBottomY = cy - boreHalf + 0.6;
  const skirtH = Math.max(1.5, skirtBottomY - (flangeBottomY - 0.5));
  const cellHalfW = 11.5;

  const hoverProps = hoverable
    ? { onMouseEnter, onMouseLeave }
    : undefined;

  return (
    <g
      className="bp-pipe-sensor"
      data-sensor-kind={sensorKind}
      style={{
        pointerEvents: hoverable ? "all" : "visiblePainted",
        cursor: hoverable ? "help" : undefined,
      }}
      {...hoverProps}
    >
      <PipeSensorGradientDefs uid={uid} />

      {hoverable ? (
        <rect
          x={cx - 19}
          y={flangeTopY - 41}
          width={40}
          height={cy + outerHalf - (flangeTopY - 41) + 4}
          fill="transparent"
        />
      ) : null}

      {/* Sight-flow window frame across the open bore (shows live fluid + probe tip) */}
      <rect
        x={cx - cellHalfW}
        y={cy - boreHalf}
        width={cellHalfW * 2}
        height={boreHalf * 2}
        rx={2.5}
        fill="rgba(226, 242, 254, 0.16)"
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.1}
      />

      {/* Immersed sensor probe / diaphragm inside the pipe flow cell */}
      <InlineSensorElement
        kind={sensorKind}
        cx={cx}
        cy={cy}
        boreHalf={boreHalf}
        accent={meta.accent}
        g={g}
      />

      {/* Specular glass reflection over the sight-flow cell */}
      <line
        x1={cx - cellHalfW + 2.5}
        y1={cy - boreHalf + 1.8}
        x2={cx + cellHalfW - 2.5}
        y2={cy - boreHalf + 1.8}
        stroke="#ffffff"
        strokeWidth={1}
        strokeLinecap="round"
        opacity={0.42}
      />

      {/* Upper & lower sanitary saddle clamp jaws */}
      <rect
        x={cx - cellHalfW - 1.5}
        y={cy - outerHalf}
        width={(cellHalfW + 1.5) * 2}
        height={jawHeight}
        rx={1.8}
        fill={PIPE_METAL.flange}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.2}
      />
      <rect
        x={cx - cellHalfW - 1.5}
        y={cy + boreHalf}
        width={(cellHalfW + 1.5) * 2}
        height={jawHeight}
        rx={1.8}
        fill={PIPE_METAL.flange}
        stroke={PIPE_METAL.stroke}
        strokeWidth={1.2}
      />

      {/* Accent ring identifying the sensor family on the saddle collar */}
      <rect
        x={cx - SLEEVE_HALF + 0.5}
        y={cy + outerHalf - 2.1}
        width={LID_PORT_SLEEVE_W - 1}
        height={1.6}
        rx={0.7}
        fill={meta.accent}
        opacity={0.9}
      />

      {/* Stainless weld-neck sleeve rising from the pipe saddle */}
      <rect
        x={cx - SLEEVE_HALF}
        y={flangeBottomY - 0.5}
        width={LID_PORT_SLEEVE_W}
        height={skirtH}
        fill={g("steel")}
        stroke="#474c57"
        strokeWidth={1.15}
      />

      {/* Standardized sanitary port flange (matches reactor lid ports) */}
      <rect
        x={cx - FLANGE_HALF}
        y={flangeTopY}
        width={LID_PORT_FLANGE_W}
        height={LID_PORT_FLANGE_H}
        rx={1.3}
        fill={g("flange")}
        stroke="#474c57"
        strokeWidth={1.1}
      />

      {/* Industrial gold transmitter head */}
      <TransmitterHead
        x={cx}
        baseY={flangeTopY}
        g={g}
        label={meta.short}
        alarm={alarm}
        rotation={rotation}
        flipped={flipped}
      />
    </g>
  );
}

/**
 * Compact Device Library tile preview (height = 68 px):
 * Horizontal stainless pipe stub with process water inside + inline sanitary
 * sensor tee, immersed probe tip, and gold transmitter head.
 */
export function PipeSensorLibraryPreview({
  sensorKind,
  height = 68,
}: {
  sensorKind: PortSensorKind;
  height?: number;
}) {
  const cx = 42;
  const cy = 58;
  const od = 20;
  const waterW = waterWidthForOd(od);

  return (
    <svg
      className="pipe-sensor-preview"
      width={Math.round(height * 1.08)}
      height={height}
      viewBox="0 0 84 78"
      aria-hidden="true"
    >
      {/* Pipe outer wall, brushed stainless barrel, and core highlight */}
      <path
        d={`M 7 ${cy} H 77`}
        fill="none"
        stroke={PIPE_METAL.stroke}
        strokeWidth={od + 2.6}
        strokeLinecap="butt"
      />
      <path
        d={`M 7 ${cy} H 77`}
        fill="none"
        stroke={PIPE_FILL}
        strokeWidth={od}
        strokeLinecap="butt"
      />
      <path
        d={`M 7 ${cy} H 77`}
        fill="none"
        stroke={PIPE_METAL.core}
        strokeWidth={Math.max(2.2, od * 0.34)}
        strokeLinecap="butt"
        opacity={0.75}
      />
      {/* Process water stream inside the pipe */}
      <path
        d={`M 7 ${cy} H 77`}
        fill="none"
        stroke={APPLE_DEPTH_COLORS.blue}
        strokeWidth={waterW}
        strokeLinecap="butt"
        opacity={0.92}
      />
      {/* End collars */}
      {[9, 75].map((x) => (
        <rect
          key={x}
          x={x - 1.7}
          y={cy - (od + 5.5) / 2}
          width={3.4}
          height={od + 5.5}
          rx={1}
          fill={PIPE_METAL.flange}
          stroke={PIPE_METAL.stroke}
          strokeWidth={1.1}
        />
      ))}
      <PipeSensorInlineMount
        sensorKind={sensorKind}
        cx={cx}
        cy={cy}
        pipeOd={od}
      />
    </svg>
  );
}
