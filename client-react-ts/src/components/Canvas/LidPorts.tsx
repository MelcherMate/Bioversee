/**
 * The nozzles on the reactor lid and what sits in them. Every head uses the
 * same industrial transmitter look as the headspace pressure transmitter
 * (gold housing, black lamp box, side boss, steel neck), with a short code
 * on the housing; the part under the lid shows the measuring principle.
 *
 * Drawn in wrapper coordinates. The layer sits under the liquid, so the
 * immersed part of a stem is tinted by the water like a real probe.
 */
import { useEffect, useId, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { PORT_ITEM_BY_KIND, type PortItemKind } from "../../lib/reactorPorts";
import type { BioreactorLayout, LidPort } from "./bioreactorLayout";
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

const NOZZLE_W = 22;
const FLANGE_W = 30;
const NOZZLE_H = 8;
const FLANGE_H = 4;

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
          zIndex: 2,
        }}
        aria-hidden
      >
        <defs>
          <linearGradient id={`steel-${uid}`} x1="0" x2="1">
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
            <stop offset="0" stopColor="#c9ced3" />
            <stop offset="1" stopColor="#80878e" />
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
        {layout.lidPorts.map((port) => (
          <PortGlyph
            key={port.index}
            port={port}
            layout={layout}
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
  layout,
  g,
  alarm,
  active,
  showNumber,
  hoverable,
  onEnter,
  onLeave,
}: {
  port: LidPort;
  layout: BioreactorLayout;
  g: (n: string) => string;
  alarm: boolean;
  active: boolean;
  showNumber: boolean;
  hoverable: boolean;
  onEnter: (e: MouseEvent<SVGGElement>) => void;
  onLeave: () => void;
}) {
  const { x, lidY, item } = port;
  const hoverProps = hoverable
    ? { onMouseEnter: onEnter, onMouseLeave: onLeave }
    : {};
  // The dose valve brings its own nozzle and is drawn by DoseInjectionValve;
  // an invisible box over it still carries the tooltip.
  if (item === "dose") {
    return (
      <g
        data-port={port.index}
        data-port-item="dose"
        style={{ pointerEvents: hoverable ? "all" : "none" }}
        {...hoverProps}
      >
        {active ? <ActiveRing x={x} y={lidY} /> : null}
        {hoverable ? (
          <rect
            x={x - 16}
            y={lidY - 44}
            width={32}
            height={44}
            fill="transparent"
          />
        ) : null}
      </g>
    );
  }
  const meta = item ? PORT_ITEM_BY_KIND[item] : null;
  const top = lidY - NOZZLE_H - FLANGE_H;
  return (
    <g
      data-port={port.index}
      data-port-item={item ?? "empty"}
      style={{
        pointerEvents: "visiblePainted",
        cursor: hoverable ? "help" : undefined,
      }}
      {...hoverProps}
    >
      {active ? <ActiveRing x={x} y={lidY} /> : null}
      {meta ? (
        <BelowLid
          port={port}
          layout={layout}
          g={g}
          kind={item!}
          accent={meta.accent}
        />
      ) : null}
      {/* Nozzle and flange, the same for every port. */}
      <rect
        x={x - NOZZLE_W / 2}
        y={lidY - NOZZLE_H}
        width={NOZZLE_W}
        height={NOZZLE_H + 4}
        fill={g("steel")}
        stroke="#6b7178"
        strokeWidth={0.8}
      />
      <rect
        x={x - FLANGE_W / 2}
        y={top}
        width={FLANGE_W}
        height={FLANGE_H}
        rx={1}
        fill={g("flange")}
        stroke="#5f666d"
        strokeWidth={0.8}
      />
      {meta ? (
        <Head x={x} baseY={top} g={g} label={meta.short} alarm={alarm} />
      ) : (
        // Free port: blind flange with two bolts.
        <g>
          <rect
            x={x - 13}
            y={top - 4}
            width={26}
            height={4}
            rx={1}
            fill="#6b7178"
            stroke="#4b5157"
            strokeWidth={0.6}
          />
          <circle cx={x - 8} cy={top - 2} r={1.2} fill="#c9ced3" />
          <circle cx={x + 8} cy={top - 2} r={1.2} fill="#c9ced3" />
        </g>
      )}
      {showNumber ? (
        <text
          x={x}
          y={lidY + 12}
          textAnchor="middle"
          fontSize={8}
          fontWeight={700}
          fill="#5c6670"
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
        height={15}
        fill={g("steel")}
        stroke="#8a9198"
        strokeWidth={0.5}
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

/** What hangs under the flange: stem and tip, transducer, cell or float. */
function BelowLid({
  port,
  layout,
  g,
  kind,
  accent,
}: {
  port: LidPort;
  layout: BioreactorLayout;
  g: (n: string) => string;
  kind: PortItemKind;
  accent: string;
}) {
  const { x, lidY, floorY } = port;
  const mount = PORT_ITEM_BY_KIND[kind].mount;
  const stem = (bottom: number, width = 6) => (
    <rect
      x={x - width / 2}
      y={lidY - 2}
      width={width}
      height={Math.max(0, bottom - lidY + 2)}
      fill={g("stem")}
      stroke="#6b7178"
      strokeWidth={0.5}
    />
  );
  if (mount === "headspace") {
    // Short process connection into the headspace.
    return (
      <rect x={x - 7} y={lidY} width={14} height={10} rx={2} fill={g("dark")} />
    );
  }
  if (mount === "ultrasonic") {
    const y = lidY + 4;
    return (
      <g>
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
