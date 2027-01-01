import { useId, type MouseEvent } from "react";
import {
  LID_PORT_FLANGE_H,
  LID_PORT_FLANGE_W,
  LID_PORT_SLEEVE_W,
} from "../Canvas/bioreactorLayout";
import { PIPE_METAL } from "../pressure-vessel/pipe-style";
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
 * Measuring probe / transducer emerging from the sensor's process boss,
 * matching the reactor sensor measuring principles in `LidPorts.tsx`.
 */
function InlineSensorElement({
  kind,
  cx,
  topY,
  accent,
  g,
}: {
  kind: PortSensorKind;
  cx: number;
  topY: number;
  accent: string;
  g: (name: string) => string;
}) {
  const tipScale = 0.82;

  if (kind === "pressure") {
    // Flush sanitary piezoresistive diaphragm under the process boss.
    return (
      <g>
        <rect
          x={cx - 6.5}
          y={topY - 0.5}
          width={13}
          height={2.8}
          rx={1}
          fill={g("stem")}
          stroke="#475569"
          strokeWidth={0.6}
        />
        <rect
          x={cx - 4.8}
          y={topY + 2}
          width={9.6}
          height={1.7}
          rx={0.85}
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
        ) : kind === "flow" ? (
          <g>
            {/* Insertion electromagnetic / turbine flow sensor paddle & coil collar */}
            <rect x={-5.2} y={0} width={10.4} height={9.5} rx={1.6} fill={g("dark")} />
            <rect x={-5.2} y={2.2} width={10.4} height={2.2} fill={accent} />
            <circle cx={0} cy={14} r={4.6} fill={g("stem")} stroke="#475569" strokeWidth={0.7} />
            <path d="M -2.6 14 H 2.6 M 0 11.4 V 16.6" stroke={accent} strokeWidth={1.15} strokeLinecap="round" />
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
  /** True when seated on a live plant pipe; false shows the standalone probe tip. */
  mounted?: boolean;
  alarm?: boolean;
  rotation?: PipeFittingRotation;
  flipped?: boolean;
  hoverable?: boolean;
  onMouseEnter?: (e: MouseEvent<SVGGElement>) => void;
  onMouseLeave?: () => void;
};

/**
 * Sanitary pipe sensor assembly centered on pipe centerline `(cx, cy)` —
 * draws ONLY the sensor itself (no horizontal pipe stub):
 * - When `mounted`: weld-neck nozzle & compact sanitary ferrule seated flush on
 *   the pipe's outer top wall while the plant pipe runs unbroken underneath.
 * - When standalone (`!mounted`): compact process boss with the sensor's naked
 *   measuring probe / transducer tip below the sanitary flange.
 */
export function PipeSensorInlineMount({
  sensorKind,
  cx,
  cy,
  pipeOd,
  mounted = false,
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

  const outerHalf = Math.max(3.5, pipeOd / 2 + 1.5);
  const pipeTopY = cy - outerHalf;
  const flangeTopY = mounted
    ? Math.min(41.5, pipeTopY - 5.5)
    : cy - 18.5;
  const flangeBottomY = flangeTopY + LID_PORT_FLANGE_H;
  const bossBottomY = flangeBottomY + 4.5;
  const skirtH = mounted
    ? Math.max(2, pipeTopY + 0.8 - (flangeBottomY - 0.5))
    : 5;
  const hitTopY = flangeTopY - 41;
  const hitBottomY = mounted ? pipeTopY + 2 : bossBottomY + 21;

  const hoverProps = hoverable
    ? { onMouseEnter, onMouseLeave }
    : undefined;

  return (
    <g
      className="bp-pipe-sensor"
      data-sensor-kind={sensorKind}
      style={{
        cursor: hoverable ? "help" : undefined,
      }}
      {...hoverProps}
    >
      <PipeSensorGradientDefs uid={uid} />

      {/* Tight hit box around the sensor body only (never blocks adjacent pipe) */}
      <rect
        x={cx - 17}
        y={hitTopY}
        width={37}
        height={Math.max(24, hitBottomY - hitTopY)}
        fill="transparent"
      />

      {/* Standalone sensor shows its naked measuring probe tip below the process boss */}
      {!mounted ? (
        <InlineSensorElement
          kind={sensorKind}
          cx={cx}
          topY={bossBottomY}
          accent={meta.accent}
          g={g}
        />
      ) : null}

      {/* Stainless weld-neck sleeve / process boss below the sanitary flange */}
      <rect
        x={cx - SLEEVE_HALF}
        y={flangeBottomY - 0.5}
        width={LID_PORT_SLEEVE_W}
        height={skirtH}
        rx={mounted ? 0 : 0.8}
        fill={g("steel")}
        stroke="#474c57"
        strokeWidth={1.15}
      />

      {/* Accent ring identifying the sensor family on the process collar */}
      <rect
        x={cx - SLEEVE_HALF + 0.6}
        y={(mounted ? pipeTopY - 2.6 : bossBottomY - 1.9)}
        width={LID_PORT_SLEEVE_W - 1.2}
        height={1.5}
        rx={0.7}
        fill={meta.accent}
        opacity={0.92}
      />

      {/* Compact sanitary ferrule weld seat where the nozzle meets the pipe wall */}
      {mounted ? (
        <rect
          x={cx - SLEEVE_HALF - 1.2}
          y={pipeTopY - 1.1}
          width={LID_PORT_SLEEVE_W + 2.4}
          height={2.4}
          rx={1.1}
          fill={PIPE_METAL.flange}
          stroke={PIPE_METAL.stroke}
          strokeWidth={1.05}
        />
      ) : null}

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
 * Compact Device Library & Settings preview — just the standalone sensor
 * (gold transmitter head, sanitary flange, process boss, and measuring probe tip)
 * with no pipe section underneath.
 */
export function PipeSensorLibraryPreview({
  sensorKind,
  height = 68,
}: {
  sensorKind: PortSensorKind;
  height?: number;
}) {
  const cy = sensorKind === "pressure" ? 66 : 60.5;

  return (
    <svg
      className="pipe-sensor-preview"
      width={Math.round(height * 0.86)}
      height={height}
      viewBox="0 0 64 76"
      aria-hidden="true"
    >
      <PipeSensorInlineMount
        sensorKind={sensorKind}
        cx={31}
        cy={cy}
        pipeOd={20}
        mounted={false}
      />
    </svg>
  );
}
