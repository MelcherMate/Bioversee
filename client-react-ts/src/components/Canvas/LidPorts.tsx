/**
 * The nozzles on the reactor lid and what sits in them. Every head uses the
 * same industrial transmitter look as the headspace pressure transmitter
 * (gold housing, black lamp box, side boss, steel neck), with a short code
 * on the housing; the part under the lid shows the measuring principle.
 *
 * Split into two coordinated SVG layers around the 20 px vessel shell wall:
 * - `LidPortsSubmerged` (z-index 2, behind `.reaction_chamber` and under the
 *   water clip): vertical stainless weld-neck skirts that tuck behind the
 *   curved outer shell (zero floating corners on dome slopes), plus the inner
 *   sanitary ceiling glands and immersed probe stems/tips inside the boiler.
 * - `LidPorts` (z-index 4, above `.reaction_chamber`): outer weld fillets,
 *   sanitary port flanges, transmitter heads / blind caps, setup badges, and
 *   hover tooltips.
 */
import { useEffect, useId, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { PORT_ITEM_BY_KIND, type PortItemKind } from "../../lib/reactorPorts";
import {
  LID_PORT_FLANGE_H,
  LID_PORT_FLANGE_W,
  LID_PORT_SLEEVE_W,
  roundedBoxTopY,
  type BioreactorLayout,
  type LidPort,
  type RoundedChamberBox,
} from "./bioreactorLayout";
import "./LidPorts.css";

type Props = {
  layout: BioreactorLayout;
  /** Sensor kinds whose reading is out of range (lamp turns red). */
  alarms?: Partial<Record<PortItemKind, boolean>>;
  /** Port shown highlighted (picked in the setup popup). */
  activePort?: number | null;
  /** Draw the N1, N2… numbers under the nozzles (setup preview only). */
  showNumbers?: boolean;
  /** Hover tooltip with the sensor name and port. */
  tooltips?: boolean;
};

type Hover = { index: number; item: PortItemKind | null; x: number; y: number };

const SLEEVE_HALF = LID_PORT_SLEEVE_W / 2;
const FLANGE_HALF = LID_PORT_FLANGE_W / 2;

function innerBoxOf(layout: BioreactorLayout): RoundedChamberBox {
  return {
    left: layout.waterClip.left,
    top: layout.waterClip.top,
    width: layout.waterClip.width,
    height: layout.waterClip.height,
    radius: layout.waterClip.radius,
  };
}

function PortGradientDefs({ uid }: { uid: string }) {
  return (
    <defs>
      <linearGradient id={`steel-${uid}`} x1="0" x2="1">
        <stop offset="0" stopColor="#858c99" />
        <stop offset="0.42" stopColor="#dce0e7" />
        <stop offset="1" stopColor="#757c89" />
      </linearGradient>
      <linearGradient id={`neck-${uid}`} x1="0" x2="1">
        <stop offset="0" stopColor="#9aa1a8" />
        <stop offset="0.45" stopColor="#eef1f3" />
        <stop offset="1" stopColor="#8a9198" />
      </linearGradient>
      <linearGradient id={`stem-${uid}`} x1="0" x2="1">
        <stop offset="0" stopColor="#8d949b" />
        <stop offset="0.4" stopColor="#e3e7ea" />
        <stop offset="1" stopColor="#7c838a" />
      </linearGradient>
      <linearGradient id={`flange-${uid}`} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" stopColor="#cfd4dc" />
        <stop offset="1" stopColor="#7f8694" />
      </linearGradient>
      <linearGradient id={`gold-${uid}`} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" stopColor="#f5d76e" />
        <stop offset="0.42" stopColor="#e8b923" />
        <stop offset="1" stopColor="#c99212" />
      </linearGradient>
      <linearGradient id={`dark-${uid}`} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" stopColor="#4a4a4a" />
        <stop offset="1" stopColor="#141414" />
      </linearGradient>
      <radialGradient id={`glass-${uid}`} cx="0.35" cy="0.3" r="0.8">
        <stop offset="0" stopColor="#e6f6ff" stopOpacity="0.95" />
        <stop offset="0.55" stopColor="#9fc6d6" stopOpacity="0.75" />
        <stop offset="1" stopColor="#4b6b78" stopOpacity="0.9" />
      </radialGradient>
    </defs>
  );
}

/**
 * Under-wall & under-water layer (z-index 2):
 * - Exterior weld-neck skirts tucked behind `.reaction_chamber` so the curved
 *   outer rim clips every sleeve with zero floating corners.
 * - Interior sanitary glands & measuring probes clipped strictly to the boiler
 *   cavity so stems never paint across the 20 px vessel wall and stay tinted by
 *   the water body.
 */
export function LidPortsSubmerged({ layout }: { layout: BioreactorLayout }) {
  const uid = useId().replace(/:/g, "");
  const g = (name: string) => `url(#${name}-${uid})`;
  const w = layout.wrapperWidth;
  const h = layout.wrapperHeight;
  const innerBox = innerBoxOf(layout);
  const clipId = `cavity-clip-${uid}`;

  return (
    <svg
      className="br-lid-ports-submerged"
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      style={{
        position: "absolute",
        left: 0,
        top: 0,
        overflow: "visible",
        pointerEvents: "none",
        zIndex: 2,
      }}
      aria-hidden
    >
      <PortGradientDefs uid={uid} />
      <defs>
        <clipPath id={clipId}>
          <rect
            x={innerBox.left}
            y={innerBox.top}
            width={innerBox.width}
            height={innerBox.height}
            rx={innerBox.radius}
          />
        </clipPath>
      </defs>

      {/* Standardized exterior weld-neck skirts for all ports (including dose & free). */}
      {layout.lidPorts.map((port) => {
        const minInnerAcross = Math.min(
          roundedBoxTopY(innerBox, port.x - SLEEVE_HALF),
          roundedBoxTopY(innerBox, port.x),
          roundedBoxTopY(innerBox, port.x + SLEEVE_HALF),
        );
        const skirtTop = port.flangeBottomY - 0.6;
        const skirtBottom = Math.min(
          port.sleeveMaxOuterY + 3.5,
          minInnerAcross - 2,
        );
        const skirtH = Math.max(2, skirtBottom - skirtTop);
        return (
          <g key={`skirt-${port.index}`}>
            <rect
              x={port.x - SLEEVE_HALF}
              y={skirtTop}
              width={LID_PORT_SLEEVE_W}
              height={skirtH}
              fill={g("steel")}
              stroke="#474c57"
              strokeWidth={1.2}
            />
            <rect
              x={port.x - SLEEVE_HALF + 0.6}
              y={port.flangeBottomY}
              width={LID_PORT_SLEEVE_W - 1.2}
              height={1.6}
              fill="#0f172a"
              opacity={0.16}
            />
          </g>
        );
      })}

      {/* Interior probes, level transducers, and flush pressure diaphragms. */}
      <g clipPath={`url(#${clipId})`}>
        {layout.lidPorts.map((port) => {
          if (!port.item || port.item === "dose") return null;
          const meta = PORT_ITEM_BY_KIND[port.item];
          return (
            <BelowLid
              key={`below-${port.index}`}
              port={port}
              layout={layout}
              innerBox={innerBox}
              g={g}
              kind={port.item}
              accent={meta.accent}
            />
          );
        })}
      </g>
    </svg>
  );
}

export default function LidPorts({
  layout,
  alarms,
  activePort = null,
  showNumbers = false,
  tooltips = false,
}: Props) {
  const { t } = useTranslation();
  const uid = useId().replace(/:/g, "");
  const [hover, setHover] = useState<Hover | null>(null);
  const tipsOn = tooltips && hover != null;

  // Panning or zooming moves the drawing under a fixed tooltip; drop it.
  useEffect(() => {
    if (!tipsOn) return;
    const clear = () => setHover(null);
    window.addEventListener("wheel", clear, { passive: true });
    window.addEventListener("pointerdown", clear);
    window.addEventListener("scroll", clear, true);
    return () => {
      window.removeEventListener("wheel", clear);
      window.removeEventListener("pointerdown", clear);
      window.removeEventListener("scroll", clear, true);
    };
  }, [tipsOn]);

  const onEnter = (port: LidPort) => (e: MouseEvent<SVGGElement>) => {
    if (!tooltips) return;
    const r = e.currentTarget.getBoundingClientRect();
    setHover({
      index: port.index,
      item: port.item,
      x: r.left + r.width / 2,
      y: r.top,
    });
  };
  const onLeave = () => setHover(null);
  const w = layout.wrapperWidth;
  const h = layout.wrapperHeight;
  const g = (name: string) => `url(#${name}-${uid})`;
  return (
    <>
      <svg
        className="br-lid-ports"
        width={w}
        height={h}
        viewBox={`0 0 ${w} ${h}`}
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          overflow: "visible",
          pointerEvents: "none",
          zIndex: 4,
        }}
        aria-hidden
      >
        <PortGradientDefs uid={uid} />
        {layout.lidPorts.map((port) => (
          <PortGlyph
            key={port.index}
            port={port}
            g={g}
            alarm={port.item ? Boolean(alarms?.[port.item]) : false}
            active={activePort === port.index}
            showNumber={showNumbers}
            hoverable={tooltips}
            onEnter={onEnter(port)}
            onLeave={onLeave}
          />
        ))}
      </svg>
      {tipsOn && hover
        ? createPortal(
            <div
              className="br-port-tip"
              role="tooltip"
              style={{ left: hover.x, top: hover.y }}
            >
              <span className="br-port-tip__name">
                {hover.item
                  ? t(`ports.item.${hover.item}`)
                  : t("ports.tooltipFree")}
              </span>
              <span className="br-port-tip__port">
                {t("ports.tooltipPort", { port: hover.index + 1 })}
              </span>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

function PortGlyph({
  port,
  g,
  alarm,
  active,
  showNumber,
  hoverable,
  onEnter,
  onLeave,
}: {
  port: LidPort;
  g: (n: string) => string;
  alarm: boolean;
  active: boolean;
  showNumber: boolean;
  hoverable: boolean;
  onEnter: (e: MouseEvent<SVGGElement>) => void;
  onLeave: () => void;
}) {
  const { x, lidY, innerLidY, flangeTopY, sleeveMaxOuterY, item } = port;
  const hoverProps = hoverable
    ? { onMouseEnter: onEnter, onMouseLeave: onLeave }
    : {};
  const meta = item && item !== "dose" ? PORT_ITEM_BY_KIND[item] : null;
  const hitTop = item === "dose" ? flangeTopY - 46 : meta ? flangeTopY - 42 : flangeTopY - 8;
  const hitHeight = Math.max(18, sleeveMaxOuterY - hitTop + 4);
  const interactive = hoverable || showNumber;

  return (
    <g
      data-port={port.index}
      data-port-item={item ?? "empty"}
      style={{
        pointerEvents: interactive ? "all" : "visiblePainted",
        cursor: hoverable ? "help" : undefined,
      }}
      {...hoverProps}
    >
      {active ? <ActiveRing x={x} y={flangeTopY + 12} /> : null}

      {/* Transparent hit target covering head/valve, flange, and weld-neck sleeve. */}
      {interactive ? (
        <rect
          x={x - 17}
          y={hitTop}
          width={36}
          height={hitHeight}
          fill="transparent"
        />
      ) : null}

      {/* Standardized sanitary port flange, shared by sensors, free caps, and dose valve. */}
      <rect
        x={x - FLANGE_HALF}
        y={flangeTopY}
        width={LID_PORT_FLANGE_W}
        height={LID_PORT_FLANGE_H}
        rx={1.3}
        fill={g("flange")}
        stroke="#474c57"
        strokeWidth={1.1}
      />

      {item === "dose" ? null : meta ? (
        <Head x={x} baseY={flangeTopY} g={g} label={meta.short} alarm={alarm} />
      ) : (
        // Free port: compact bolted sanitary blind cap.
        <g>
          <rect
            x={x - 10}
            y={flangeTopY - 3.6}
            width={20}
            height={3.6}
            rx={1.1}
            fill="#68707d"
            stroke="#474c57"
            strokeWidth={0.9}
          />
          <circle cx={x - 6.2} cy={flangeTopY - 1.8} r={1.15} fill="#d4d8e0" />
          <circle cx={x + 6.2} cy={flangeTopY - 1.8} r={1.15} fill="#d4d8e0" />
        </g>
      )}

      {showNumber ? (
        <text
          x={x}
          y={(lidY + innerLidY) / 2 + 2.8}
          textAnchor="middle"
          fontSize={8}
          fontWeight={700}
          fill="#3f4652"
          stroke="rgba(255, 255, 255, 0.55)"
          strokeWidth={2}
          paintOrder="stroke"
          fontFamily="ui-monospace, Menlo, monospace"
        >
          {`N${port.index + 1}`}
        </text>
      ) : null}
    </g>
  );
}

function ActiveRing({ x, y }: { x: number; y: number }) {
  return (
    <ellipse
      cx={x}
      cy={y - 30}
      rx={24}
      ry={40}
      fill="none"
      stroke="var(--bv-accent, #0d9488)"
      strokeWidth={2.5}
      strokeDasharray="5 4"
    />
  );
}

/** Transmitter head, identical to the headspace pressure transmitter. */
function Head({
  x,
  baseY,
  g,
  label,
  alarm,
}: {
  x: number;
  baseY: number;
  g: (n: string) => string;
  label: string;
  alarm: boolean;
}) {
  const neckTop = baseY - 14;
  const headTop = neckTop - 26;
  return (
    <g>
      <rect
        x={x - 5.5}
        y={neckTop}
        width={11}
        height={14.5}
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
      <HeadLabel x={x + 5.5} y={headTop + 12.2} label={label} />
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

/** Free width on the housing right of the lamp box (px). */
const LABEL_MAX_W = 12.5;

/** Short code on the housing, kept inside the space right of the lamp box. */
function HeadLabel({ x, y, label }: { x: number; y: number; label: string }) {
  const len = Array.from(label).length;
  const fontSize = len <= 2 ? 7 : len === 3 ? 5.4 : 4.6;
  // Bold sans glyphs average about 0.68 em; squeeze only when it would spill.
  const tooWide = len * fontSize * 0.68 > LABEL_MAX_W;
  return (
    <text
      x={x}
      y={y}
      textAnchor="middle"
      fontSize={fontSize}
      fontWeight={800}
      fill="#3b2a05"
      fontFamily="system-ui, sans-serif"
      textLength={tooWide ? LABEL_MAX_W : undefined}
      lengthAdjust={tooWide ? "spacingAndGlyphs" : undefined}
    >
      {label}
    </text>
  );
}

/** What emerges from the inner boiler ceiling: flush diaphragm, horn, cell, float, or probe. */
function BelowLid({
  port,
  layout,
  innerBox,
  g,
  kind,
  accent,
}: {
  port: LidPort;
  layout: BioreactorLayout;
  innerBox: RoundedChamberBox;
  g: (n: string) => string;
  kind: PortItemKind;
  accent: string;
}) {
  const { x, floorY } = port;
  const mount = PORT_ITEM_BY_KIND[kind].mount;

  const minInnerY = (halfW: number) =>
    Math.min(
      roundedBoxTopY(innerBox, x - halfW),
      roundedBoxTopY(innerBox, x),
      roundedBoxTopY(innerBox, x + halfW),
    );
  const maxInnerY = (halfW: number) =>
    Math.max(
      roundedBoxTopY(innerBox, x - halfW),
      roundedBoxTopY(innerBox, x),
      roundedBoxTopY(innerBox, x + halfW),
    );

  const stem = (bottom: number, width = 6) => {
    const y0 = minInnerY(width / 2) - 2.5;
    return (
      <rect
        x={x - width / 2}
        y={y0}
        width={width}
        height={Math.max(0, bottom - y0)}
        fill={g("stem")}
        stroke="#6b7178"
        strokeWidth={0.5}
      />
    );
  };

  if (mount === "headspace") {
    // Headspace pressure transmitter sits flush with the inner wall (no protruding stub).
    return null;
  }
  if (mount === "ultrasonic") {
    const neckTop = minInnerY(5) - 2.5;
    const y = maxInnerY(8) + 2;
    return (
      <g>
        <rect
          x={x - 5}
          y={neckTop}
          width={10}
          height={Math.max(2, y - neckTop + 1)}
          fill={g("dark")}
        />
        <path
          d={`M${x - 8} ${y} H${x + 8} L${x + 13} ${y + 16} H${x - 13} Z`}
          fill={g("dark")}
        />
        <rect
          x={x - 13}
          y={y + 15}
          width={26}
          height={3}
          rx={1}
          fill={accent}
        />
        {[0, 1, 2].map((i) => (
          <path
            key={i}
            d={`M${x - 10 - i * 5} ${y + 26 + i * 8} Q${x} ${y + 32 + i * 10} ${x + 10 + i * 5} ${y + 26 + i * 8}`}
            fill="none"
            stroke={accent}
            strokeOpacity={0.55 - i * 0.15}
            strokeWidth={1.4}
          />
        ))}
      </g>
    );
  }
  if (mount === "hydrostatic") {
    const bottom = floorY - 10;
    return (
      <g>
        {stem(bottom - 18, 5)}
        <rect
          x={x - 7}
          y={bottom - 20}
          width={14}
          height={20}
          rx={3}
          fill={g("stem")}
          stroke="#6b7178"
          strokeWidth={0.6}
        />
        <rect x={x - 7} y={bottom - 13} width={14} height={3} fill={accent} />
        <rect
          x={x - 5}
          y={bottom - 1}
          width={10}
          height={3}
          rx={1}
          fill={g("dark")}
        />
      </g>
    );
  }
  if (mount === "float") {
    const tip = layout.probeTipY + 30;
    const fy = layout.waterTopY + (tip - layout.waterTopY) * 0.55;
    return (
      <g>
        {stem(tip, 4)}
        <rect
          x={x - 5}
          y={fy - 14}
          width={10}
          height={2.5}
          rx={1}
          fill={g("dark")}
        />
        <rect
          x={x - 5}
          y={fy + 12}
          width={10}
          height={2.5}
          rx={1}
          fill={g("dark")}
        />
        <ellipse
          cx={x}
          cy={fy}
          rx={8}
          ry={10}
          fill={accent}
          stroke="#9a3412"
          strokeWidth={0.8}
        />
        <ellipse
          cx={x - 2.5}
          cy={fy - 3.5}
          rx={2.5}
          ry={3}
          fill="#fff"
          opacity={0.4}
        />
      </g>
    );
  }
  // Measuring probes: stem to just above the upper impeller, then the tip.
  const tipTop = layout.probeTipY - 18;
  return (
    <g>
      {stem(tipTop + 2)}
      <ProbeTip kind={kind} x={x} y={tipTop} accent={accent} g={g} />
    </g>
  );
}

function ProbeTip({
  kind,
  x,
  y,
  accent,
  g,
}: {
  kind: PortItemKind;
  x: number;
  y: number;
  accent: string;
  g: (n: string) => string;
}) {
  switch (kind) {
    case "temperature":
      // Thermowell: slim sheath, rounded end.
      return (
        <path
          d={`M${x - 3} ${y} V${y + 16} Q${x} ${y + 21} ${x + 3} ${y + 16} V${y} Z`}
          fill={g("stem")}
          stroke="#6b7178"
          strokeWidth={0.6}
        />
      );
    case "ph":
    case "orp":
      return (
        <g>
          <rect
            x={x - 4}
            y={y}
            width={8}
            height={6}
            fill={kind === "orp" ? "#d4a017" : accent}
          />
          <ellipse
            cx={x}
            cy={y + 12}
            rx={5.5}
            ry={7.5}
            fill={g("glass")}
            stroke="#3d5560"
            strokeWidth={0.7}
          />
        </g>
      );
    case "dissolvedOxygen":
      return (
        <g>
          <rect
            x={x - 5}
            y={y}
            width={10}
            height={14}
            rx={1.5}
            fill={g("dark")}
          />
          <rect x={x - 5} y={y + 3} width={10} height={2.5} fill={accent} />
          <rect
            x={x - 4}
            y={y + 14}
            width={8}
            height={3}
            rx={1}
            fill="#e5e7eb"
            stroke="#6b7178"
            strokeWidth={0.5}
          />
        </g>
      );
    case "conductivity":
      return (
        <g>
          <rect
            x={x - 4.5}
            y={y}
            width={9}
            height={18}
            rx={2}
            fill={g("dark")}
          />
          <rect x={x - 4.5} y={y + 5} width={9} height={2} fill="#d1d5db" />
          <rect x={x - 4.5} y={y + 11} width={9} height={2} fill="#d1d5db" />
        </g>
      );
    case "turbidity":
    case "cod":
      // Optical sensor: wide head with a window (COD: open optical gap).
      return (
        <g>
          <rect
            x={x - 7}
            y={y}
            width={14}
            height={18}
            rx={2.5}
            fill={g("dark")}
          />
          <rect x={x - 7} y={y + 2} width={14} height={2} fill={accent} />
          {kind === "cod" ? (
            <rect
              x={x - 7}
              y={y + 9}
              width={14}
              height={5}
              fill="#7dd3fc"
              opacity={0.6}
            />
          ) : (
            <circle
              cx={x}
              cy={y + 12}
              r={3}
              fill="#7dd3fc"
              stroke="#0c4a6e"
              strokeWidth={0.6}
            />
          )}
        </g>
      );
    default:
      // Ion-selective electrode (ammonia, nitrate, chlorine): coloured membrane cap.
      return (
        <g>
          <rect x={x - 4.5} y={y} width={9} height={12} fill={g("dark")} />
          <path
            d={`M${x - 4.5} ${y + 12} H${x + 4.5} V${y + 15} Q${x} ${y + 21} ${x - 4.5} ${y + 15} Z`}
            fill={accent}
            stroke="#1f2937"
            strokeWidth={0.5}
          />
        </g>
      );
  }
}
