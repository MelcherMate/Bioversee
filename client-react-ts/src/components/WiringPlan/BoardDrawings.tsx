/**
 * Channels on the controller, drawn as the real boards: the Raspberry Pi
 * 40-pin header, I²C breakouts, the MCP23017 chip, 1-Wire probes and the
 * RevPi DIN-rail modules. Every signal channel is a pin you can point at and
 * pick; power, ground, bus and address pins show where they connect.
 */
import type { KeyboardEvent, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  boardSpec,
  moduleIndex,
  piPinInUse,
  pinCaption,
  pinWireColor,
  PI_BUS_PINS,
  revpiBaseName,
  ROLE_COLOR,
  type BoardModuleRef,
  type BoardPin,
  type BoardSpec,
  type Caption,
} from "../../lib/boardLayout";
import type {
  ElectricalClass,
  PlanModule,
  PlanModuleChannel,
  PlanPlatform,
} from "../../lib/plcWiringPlan";
import { RollNumber } from "./WiringControls";
import "./BoardDrawings.css";

type ModuleBoardProps = {
  modules: PlanModule[];
  /** Controller platform; RevPi plans also get a DIN-rail overview. */
  platform?: PlanPlatform;
  /** Short name for a signal on a channel ("CSTR-101 rotor"). */
  shortLabel: (signalId: string) => string;
  describe: (signalId: string) => string;
  /** Signal waiting for a channel, with the class it needs. */
  picking: { signalId: string; cls: ElectricalClass } | null;
  highlight: string | null;
  onHover: (signalId: string | null) => void;
  onChannel: (pin: string, usedBy: string[]) => void;
};

type Ctx = Omit<ModuleBoardProps, "modules" | "platform"> & {
  t: (key: string, params?: Record<string, unknown>) => string;
  refs: BoardModuleRef[];
  probes: number;
};

/** Drawing width; the SVG scales to the pane. */
const W = 460;
const CX = W / 2;

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

function captionText(ctx: Ctx, c: Caption | null): string {
  return c ? ctx.t(c.key, c.params) : "";
}

type ChanState = {
  ch: PlanModuleChannel;
  cls: ElectricalClass;
  used: boolean;
  clash: boolean;
  target: boolean;
  lit: boolean;
  disabled: boolean;
  pin: string;
  title: string;
  /** Second label line: the signal, "free" or "2 signals". */
  line2: string;
};

function channelState(ctx: Ctx, mod: PlanModule, chId: string): ChanState | null {
  const ch = mod.channels.find((c) => c.id === chId);
  if (!ch) return null;
  const cls = mod.rows.find((r) => r.channelId === ch.id)?.cls ?? ch.classes[0]!;
  const used = ch.usedBy.length > 0;
  const clash = ch.usedBy.length > 1;
  const target =
    ctx.picking !== null &&
    ch.classes.includes(ctx.picking.cls) &&
    !ch.usedBy.includes(ctx.picking.signalId);
  const lit = ctx.highlight !== null && ch.usedBy.includes(ctx.highlight);
  return {
    ch,
    cls,
    used,
    clash,
    target,
    lit,
    disabled: ctx.picking !== null && !target,
    pin: `${mod.key}|${ch.id}`,
    title: [ch.terminal, ...ch.usedBy.map((id) => ctx.describe(id))].join("\n"),
    line2: clash
      ? ctx.t("wiring.board.signals", { count: ch.usedBy.length })
      : used
        ? ctx.shortLabel(ch.usedBy[0]!)
        : ctx.t("wiring.board.free"),
  };
}

function stateClass(s: ChanState): string {
  return `${s.used ? " is-used" : " is-free"}${s.clash ? " is-clash" : ""}${
    s.target ? " is-target" : ""
  }${s.lit ? " is-lit" : ""}`;
}

/** One pickable channel: a pin plus its label, with a generous hit area. */
function ChannelHit({
  ctx,
  s,
  hit,
  children,
}: {
  ctx: Ctx;
  s: ChanState;
  hit: { x: number; y: number; w: number; h: number };
  children: ReactNode;
}) {
  const activate = () => {
    if (s.disabled) return;
    ctx.onChannel(s.pin, s.ch.usedBy);
  };
  const onKey = (e: KeyboardEvent<SVGGElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      activate();
    }
  };
  return (
    <g
      className={`wire-cell${stateClass(s)}`}
      data-class={s.cls}
      data-pin={s.pin}
      role="button"
      tabIndex={s.disabled ? -1 : 0}
      aria-disabled={s.disabled || undefined}
      aria-label={s.title.replace(/\n/g, ", ")}
      onMouseEnter={() => ctx.onHover(s.ch.usedBy[0] ?? null)}
      onMouseLeave={() => ctx.onHover(null)}
      onFocus={() => ctx.onHover(s.ch.usedBy[0] ?? null)}
      onBlur={() => ctx.onHover(null)}
      onClick={activate}
      onKeyDown={onKey}
    >
      <title>{s.title}</title>
      <rect className="wb-hit" x={hit.x} y={hit.y} width={hit.w} height={hit.h} rx={6} />
      {children}
    </g>
  );
}

/** Two-line pin label beside a pin. */
function PinLabel({
  x,
  y,
  anchor,
  line1,
  line2,
  tone,
  max = 26,
}: {
  x: number;
  y: number;
  anchor: "start" | "end";
  line1: string;
  line2?: string;
  /** strong: a used signal; muted: power / unused pins. */
  tone: "strong" | "normal" | "muted" | "signal" | "bus";
  max?: number;
}) {
  return (
    <g className={`wb-label wb-label--${tone}`}>
      <text className="wb-l1" x={x} y={y - 1.5} textAnchor={anchor}>
        {clip(line1, max)}
      </text>
      {line2 ? (
        <text className="wb-l2" x={x} y={y + 9.5} textAnchor={anchor}>
          {clip(line2, max)}
        </text>
      ) : null}
    </g>
  );
}

/** Coloured jumper wire from a pin to its label. */
function Wire({
  x1,
  x2,
  y,
  color,
  faint = false,
}: {
  x1: number;
  x2: number;
  y: number;
  color?: string;
  faint?: boolean;
}) {
  return (
    <line
      className={`wb-wire${color ? "" : " wb-wire--cls"}${faint ? " is-faint" : ""}`}
      x1={x1}
      y1={y}
      x2={x2}
      y2={y}
      style={color ? { stroke: color } : undefined}
    />
  );
}

// --- Raspberry Pi 40-pin header ------------------------------------------

function PiHeaderDrawing({ ctx, mod, spec }: { ctx: Ctx; mod: PlanModule; spec: BoardSpec }) {
  const rowH = 26;
  const top = 58;
  const pcbX = CX - 52;
  const pcbW = 104;
  const pcbH = top + (spec.rows - 1) * rowH + 52;
  const height = pcbH + 16;
  const headerTop = top - 13;
  const headerH = (spec.rows - 1) * rowH + 26;
  const labelGap = 14;
  return (
    <svg className="wb-svg" viewBox={`0 0 ${W} ${height}`} role="group" aria-label={mod.label}>
      <defs>
        <linearGradient id="wb-gold" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0" stopColor="#fde68a" />
          <stop offset="1" stopColor="#b45309" />
        </linearGradient>
      </defs>
      {/* PCB close-up around the header */}
      <rect x={pcbX} y={8} width={pcbW} height={pcbH} rx={12} fill={spec.board} stroke="#14532d" strokeWidth={2} />
      <circle cx={CX - 30} cy={26} r={7.5} fill="var(--bv-card)" stroke="#d4a017" strokeWidth={3} />
      <text className="wb-silk" x={CX + 14} y={30} textAnchor="middle">J8</text>
      <text className="wb-silk" x={CX - 30} y={top - 16} textAnchor="middle">1</text>
      <text className="wb-silk" x={CX + 30} y={top - 16} textAnchor="middle">2</text>
      <text className="wb-silk" x={CX} y={pcbH - 4} textAnchor="middle" letterSpacing={2}>
        GPIO
      </text>
      {/* Header base */}
      <rect x={CX - 22} y={headerTop} width={44} height={headerH} rx={3} fill="#111418" />
      {/* Pin 1 is the square pad */}
      <rect x={CX - 19} y={top - 8} width={16} height={16} fill="none" stroke="#e5e7eb" strokeWidth={1} />
      {spec.pins.map((p) => {
        const y = top + p.row * rowH;
        const left = p.side === "L";
        const px = left ? CX - 11 : CX + 11;
        const lx = left ? pcbX - labelGap : pcbX + pcbW + labelGap;
        const anchor = left ? "end" : "start";
        const line1 = `${p.n} · ${p.name}${p.alt ? ` ${p.alt}` : ""}`;
        const pinGlyph = (
          <>
            <rect x={px - 4} y={y - 4} width={8} height={8} rx={1} fill="url(#wb-gold)" />
            <rect x={px - 1.5} y={y - 1.5} width={3} height={3} fill="#78350f" />
          </>
        );
        if (p.role === "channel" && p.ch) {
          const s = channelState(ctx, mod, p.ch);
          if (s) {
            const hit = left
              ? { x: 2, y: y - 12, w: px + 8 - 2, h: 24 }
              : { x: px - 8, y: y - 12, w: W - 2 - (px - 8), h: 24 };
            return (
              <ChannelHit key={p.n} ctx={ctx} s={s} hit={hit}>
                {pinGlyph}
                {s.used ? (
                  <>
                    <Wire x1={left ? px - 7 : px + 7} x2={left ? lx + 4 : lx - 4} y={y} />
                    <rect className="wb-plug" x={px - 6} y={y - 7} width={12} height={14} rx={2} />
                  </>
                ) : (
                  <rect className="wb-socket" x={px - 6} y={y - 7} width={12} height={14} rx={2} />
                )}
                <PinLabel
                  x={lx}
                  y={y}
                  anchor={anchor}
                  line1={line1}
                  line2={s.line2}
                  tone={s.used ? "signal" : "normal"}
                />
              </ChannelHit>
            );
          }
        }
        const inUse = piPinInUse(p, ctx.refs);
        const color = ROLE_COLOR[p.n === PI_BUS_PINS.owData.pin ? "onewire" : p.role];
        return (
          <g key={p.n} className="wb-static">
            {pinGlyph}
            {inUse && color ? (
              <>
                <Wire x1={left ? px - 7 : px + 7} x2={left ? lx + 4 : lx - 4} y={y} color={color} />
                <rect x={px - 6} y={y - 7} width={12} height={14} rx={2} fill={color} stroke="#0b0f17" strokeWidth={1} />
              </>
            ) : null}
            <PinLabel
              x={lx}
              y={y}
              anchor={anchor}
              line1={line1}
              line2={captionText(ctx, pinCaption(mod.type, mod.key, mod.address, p, ctx.refs, ctx.probes))}
              tone={inUse ? "bus" : "muted"}
            />
          </g>
        );
      })}
    </svg>
  );
}

// --- RevPi DIN-rail modules ------------------------------------------------

function TerminalBlock({
  x,
  y,
  w,
  poles,
  label,
}: {
  x: number;
  y: number;
  w: number;
  poles: number;
  label: string;
}) {
  const step = w / poles;
  return (
    <g>
      <rect x={x} y={y} width={w} height={24} rx={3} fill="#2f7d3b" stroke="#1d4d25" />
      {Array.from({ length: poles }, (_, i) => (
        <g key={i}>
          <circle cx={x + step * (i + 0.5)} cy={y + 9} r={4.2} fill="#cbd5e1" stroke="#475569" />
          <line
            x1={x + step * (i + 0.5) - 3}
            y1={y + 9}
            x2={x + step * (i + 0.5) + 3}
            y2={y + 9}
            stroke="#475569"
            strokeWidth={1.4}
          />
          <rect x={x + step * (i + 0.5) - 3} y={y + 16} width={6} height={5} fill="#0f172a" />
        </g>
      ))}
      <text className="wb-silk wb-silk--dark" x={x - 6} y={y + 15} textAnchor="end">
        {label}
      </text>
    </g>
  );
}

function RevPiDrawing({ ctx, mod, spec }: { ctx: Ctx; mod: PlanModule; spec: BoardSpec }) {
  const rowH = 26;
  const hx = CX - 50;
  const hw = 100;
  const x2Channels = spec.top?.channels ?? [];
  let y = 14;
  const parts: ReactNode[] = [];
  // Overhead PiBridge sockets
  parts.push(
    <g key="bridge">
      <rect x={hx + 14} y={y - 8} width={22} height={6} rx={1.5} fill="#1f2937" />
      <rect x={hx + hw - 36} y={y - 8} width={22} height={6} rx={1.5} fill="#1f2937" />
    </g>
  );
  y += 6;
  const topBlockY = spec.top && x2Channels.length === 0 ? y : null;
  if (topBlockY !== null) y += 34;
  else y += 8;
  const modelY = y + 10;
  y += 20;
  const ledY = y + 6;
  y += 20;
  // MIO: the X2 plug carries four digital channels
  const x2Top = x2Channels.length ? y + 8 : null;
  if (x2Top !== null) y += 8 + x2Channels.length * rowH + 10;
  const plugTop = y + 8;
  const plugH = spec.rows * rowH + 6;
  y = plugTop + plugH + 10;
  const bottomBlockY = spec.bottom ? y : null;
  if (bottomBlockY !== null) y += 34;
  const housingH = y - 6;
  const height = housingH + 18;
  const labelGap = 14;
  const lxL = hx - labelGap;
  const lxR = hx + hw + labelGap;

  const pinRow = (p: BoardPin, rowY: number, px: number, left: boolean, key: string) => {
    const lx = left ? lxL : lxR;
    const anchor = left ? "end" : "start";
    const line1 = p.n ? `${p.n} · ${p.name}` : p.name;
    const hole = (
      <>
        <rect x={px - 6} y={rowY - 6} width={12} height={12} rx={1.5} fill="#e5e7eb" />
        <circle cx={px} cy={rowY} r={3.2} fill="#111827" />
        <rect x={left ? px - 13 : px + 9} y={rowY - 3} width={4} height={6} rx={1} fill="#f97316" />
      </>
    );
    if (p.role === "channel" && p.ch) {
      const s = channelState(ctx, mod, p.ch);
      if (s) {
        const wireX1 = left ? px - 6 : px + 6;
        const wireX2 = left ? lx + 4 : lx - 4;
        const ferrule = <rect className="wb-plug" x={px - 5} y={rowY - 5} width={10} height={10} rx={2} />;
        if (p.main === false) {
          // Extra lead of an AIO channel: wired with the channel, not pickable on its own.
          return (
            <g key={key} className={`wb-aux${stateClass(s)}`} data-class={s.cls} aria-hidden="true">
              {hole}
              {s.used ? (
                <>
                  <Wire x1={wireX1} x2={wireX2} y={rowY} faint />
                  {ferrule}
                </>
              ) : null}
              <PinLabel
                x={lx}
                y={rowY}
                anchor={anchor}
                line1={line1}
                line2={captionText(ctx, pinCaption(mod.type, mod.key, mod.address, p, ctx.refs, ctx.probes))}
                tone="muted"
              />
            </g>
          );
        }
        const hit = left
          ? { x: 2, y: rowY - 12, w: px + 8 - 2, h: 24 }
          : { x: px - 8, y: rowY - 12, w: W - 2 - (px - 8), h: 24 };
        return (
          <ChannelHit key={key} ctx={ctx} s={s} hit={hit}>
            {hole}
            {s.used ? (
              <>
                <Wire x1={wireX1} x2={wireX2} y={rowY} />
                {ferrule}
              </>
            ) : null}
            <PinLabel
              x={lx}
              y={rowY}
              anchor={anchor}
              line1={line1}
              line2={s.line2}
              tone={s.used ? "signal" : "normal"}
            />
          </ChannelHit>
        );
      }
    }
    return (
      <g key={key} className="wb-static">
        {hole}
        <PinLabel
          x={lx}
          y={rowY}
          anchor={anchor}
          line1={line1}
          line2={captionText(ctx, pinCaption(mod.type, mod.key, mod.address, p, ctx.refs, ctx.probes))}
          tone="muted"
        />
      </g>
    );
  };

  return (
    <svg className="wb-svg" viewBox={`0 0 ${W} ${height}`} role="group" aria-label={mod.label}>
      <defs>
        <linearGradient id="wb-housing" x1="0" x2="1">
          <stop offset="0" stopColor="#cfd5da" />
          <stop offset="0.5" stopColor="#e7eaed" />
          <stop offset="1" stopColor="#cfd5da" />
        </linearGradient>
      </defs>
      <rect x={hx} y={8} width={hw} height={housingH} rx={6} fill="url(#wb-housing)" stroke="#8b949e" strokeWidth={1.5} />
      {/* Ventilation slots */}
      {[0, 1, 2, 3].map((i) => (
        <rect key={i} x={hx + 8} y={14 + i * 4} width={hw - 16} height={1.6} fill="#aab3bb" />
      ))}
      {parts}
      {topBlockY !== null && spec.top ? (
        <g>
          <TerminalBlock x={hx + 10} y={topBlockY} w={hw - 20} poles={spec.top.pins.length || 4} label={spec.top.id} />
          <PinLabel
            x={lxR}
            y={topBlockY + 12}
            anchor="start"
            line1={`${spec.top.id} · ${spec.top.pins.join(" / ")}`}
            line2={ctx.t(`wiring.board.${spec.top.note}`)}
            tone="muted"
            max={36}
          />
        </g>
      ) : null}
      <text className="wb-model" x={CX} y={modelY} textAnchor="middle">
        {spec.model}
      </text>
      {(spec.leds ?? []).map((led, i, all) => {
        const lx = CX - ((all.length - 1) * 26) / 2 + i * 26;
        return (
          <g key={led}>
            <circle cx={lx} cy={ledY} r={3} fill={led === "POWER" ? "#22c55e" : "#9ca3af"} stroke="#4b5563" strokeWidth={0.8} />
            <text className="wb-led" x={lx} y={ledY + 11} textAnchor="middle">
              {led}
            </text>
          </g>
        );
      })}
      {x2Top !== null ? (
        <g>
          <rect x={CX - 18} y={x2Top - 4} width={36} height={x2Channels.length * rowH} rx={3} fill="#2f7d3b" stroke="#1d4d25" />
          <text className="wb-silk wb-silk--dark" x={hx + 6} y={x2Top + 8}>
            X2
          </text>
          {x2Channels.map((p, i) => pinRow(p, x2Top + 9 + i * rowH, CX + 6, false, `x2-${i}`))}
        </g>
      ) : null}
      {/* 28-hole I/O plug as printed: 28 / 27 at the top, 2 / 1 at the bottom */}
      <rect x={CX - 30} y={plugTop} width={60} height={plugH} rx={4} fill="#3b4249" stroke="#1f2428" />
      {spec.pins.map((p, i) => {
        const rowY = plugTop + 15 + p.row * rowH;
        const left = p.side === "L";
        return pinRow(p, rowY, left ? CX - 13 : CX + 13, left, `p-${i}`);
      })}
      {bottomBlockY !== null && spec.bottom ? (
        <g>
          <TerminalBlock x={hx + 10} y={bottomBlockY} w={hw - 20} poles={spec.bottom.pins.length} label={spec.bottom.id} />
          <PinLabel
            x={lxR}
            y={bottomBlockY + 12}
            anchor="start"
            line1={`${spec.bottom.id} · ${spec.bottom.pins.join(" / ")}`}
            line2={ctx.t(`wiring.board.${spec.bottom.note}`)}
            tone="muted"
            max={36}
          />
        </g>
      ) : null}
    </svg>
  );
}

// --- I²C breakouts (ADS1115, MCP4728) -------------------------------------

function BreakoutDrawing({ ctx, mod, spec }: { ctx: Ctx; mod: PlanModule; spec: BoardSpec }) {
  const rowH = 24;
  const top = 26;
  const pcbX = 20;
  const pcbW = 150;
  const pcbH = (spec.rows - 1) * rowH + 36;
  const padX = pcbX + pcbW - 12;
  const lx = pcbX + pcbW + 22;
  const height = pcbH + 22;
  const chipY = 8 + pcbH / 2 - 22;
  return (
    <svg className="wb-svg" viewBox={`0 0 ${W} ${height}`} role="group" aria-label={mod.label}>
      <rect x={pcbX} y={8} width={pcbW} height={pcbH} rx={8} fill={spec.board} stroke="#0b1220" strokeOpacity={0.5} strokeWidth={2} />
      <circle cx={pcbX + 14} cy={22} r={6} fill="var(--bv-card)" stroke="#d4a017" strokeWidth={2.5} />
      <circle cx={pcbX + 14} cy={8 + pcbH - 14} r={6} fill="var(--bv-card)" stroke="#d4a017" strokeWidth={2.5} />
      <rect x={pcbX + 34} y={chipY} width={44} height={44} rx={3} fill="#15171b" />
      <circle cx={pcbX + 40} cy={chipY + 6} r={1.8} fill="#4b5563" />
      <text className="wb-silk" x={pcbX + 56} y={chipY + 58} textAnchor="middle">
        {spec.chip}
      </text>
      {/* Header strip along the edge */}
      <rect x={padX - 8} y={top - 11} width={16} height={(spec.rows - 1) * rowH + 22} rx={2} fill="#111418" />
      {spec.pins.map((p) => {
        const y = top + p.row * rowH;
        const pad = (
          <>
            <circle cx={padX} cy={y} r={5.5} fill="#e5b93a" stroke="#8a6a10" strokeWidth={1} />
            <circle cx={padX} cy={y} r={2} fill="#3f2d06" />
            <text className="wb-silk" x={padX - 12} y={y + 3.5} textAnchor="end">
              {p.name}
            </text>
          </>
        );
        if (p.role === "channel" && p.ch) {
          const s = channelState(ctx, mod, p.ch);
          if (s) {
            return (
              <ChannelHit key={p.n} ctx={ctx} s={s} hit={{ x: padX - 9, y: y - 11, w: W - 2 - (padX - 9), h: 22 }}>
                {pad}
                {s.used ? (
                  <>
                    <Wire x1={padX + 6} x2={lx - 4} y={y} />
                    <rect className="wb-plug" x={padX - 5} y={y - 6} width={10} height={12} rx={2} />
                  </>
                ) : null}
                <PinLabel x={lx} y={y} anchor="start" line1={p.name} line2={s.line2} tone={s.used ? "signal" : "normal"} max={34} />
              </ChannelHit>
            );
          }
        }
        const color = pinWireColor(mod.type, mod.key, p);
        const caption = captionText(ctx, pinCaption(mod.type, mod.key, mod.address, p, ctx.refs, ctx.probes));
        return (
          <g key={p.n} className="wb-static">
            {pad}
            {color ? (
              <>
                <Wire x1={padX + 6} x2={lx - 4} y={y} color={color} />
                <rect x={padX - 5} y={y - 6} width={10} height={12} rx={2} fill={color} stroke="#0b0f17" strokeWidth={1} />
              </>
            ) : null}
            <PinLabel x={lx} y={y} anchor="start" line1={p.name} line2={caption} tone={color ? "bus" : "muted"} max={34} />
          </g>
        );
      })}
    </svg>
  );
}

// --- MCP23017 (DIP-28) ------------------------------------------------------

function DipDrawing({ ctx, mod, spec }: { ctx: Ctx; mod: PlanModule; spec: BoardSpec }) {
  const rowH = 24;
  const top = 30;
  const bodyX = CX - 36;
  const bodyW = 72;
  const bodyH = (spec.rows - 1) * rowH + 30;
  const height = bodyH + 34;
  const labelGap = 14;
  return (
    <svg className="wb-svg" viewBox={`0 0 ${W} ${height}`} role="group" aria-label={mod.label}>
      {spec.pins.map((p) => {
        const y = top + p.row * rowH;
        const left = p.side === "L";
        const legX = left ? bodyX - 12 : bodyX + bodyW;
        return <rect key={`leg-${p.n}`} x={legX} y={y - 3.5} width={12} height={7} rx={1} fill="#c7ccd1" stroke="#7b838b" strokeWidth={0.8} />;
      })}
      <rect x={bodyX} y={top - 15} width={bodyW} height={bodyH} rx={4} fill="#1d2025" stroke="#0b0d10" />
      <path d={`M${CX - 8} ${top - 15} a8 8 0 0 0 16 0`} fill="#0b0d10" />
      <circle cx={bodyX + 9} cy={top - 4} r={2.4} fill="#3a3f46" />
      <text className="wb-chip" transform={`translate(${CX + 4} ${top - 15 + bodyH / 2}) rotate(90)`} textAnchor="middle">
        {spec.chip}
      </text>
      {spec.pins.map((p) => {
        const y = top + p.row * rowH;
        const left = p.side === "L";
        const tipX = left ? bodyX - 12 : bodyX + bodyW + 12;
        const lx = left ? bodyX - 12 - labelGap : bodyX + bodyW + 12 + labelGap;
        const anchor = left ? "end" : "start";
        const inner = (
          <text className="wb-chip-pin" x={left ? bodyX + 5 : bodyX + bodyW - 5} y={y + 3} textAnchor={left ? "start" : "end"}>
            {p.name}
          </text>
        );
        const line1 = `${p.n} · ${p.name}`;
        if (p.role === "channel" && p.ch) {
          const s = channelState(ctx, mod, p.ch);
          if (s) {
            const hit = left
              ? { x: 2, y: y - 11, w: bodyX + 2, h: 22 }
              : { x: bodyX + bodyW - 2, y: y - 11, w: W - 2 - (bodyX + bodyW - 2), h: 22 };
            return (
              <ChannelHit key={p.n} ctx={ctx} s={s} hit={hit}>
                {inner}
                {s.used ? (
                  <>
                    <Wire x1={tipX} x2={left ? lx + 4 : lx - 4} y={y} />
                    <rect className="wb-plug" x={left ? tipX - 2 : tipX - 8} y={y - 4.5} width={10} height={9} rx={2} />
                  </>
                ) : null}
                <PinLabel x={lx} y={y} anchor={anchor} line1={line1} line2={s.line2} tone={s.used ? "signal" : "normal"} max={22} />
              </ChannelHit>
            );
          }
        }
        const color = pinWireColor(mod.type, mod.key, p);
        const caption = captionText(ctx, pinCaption(mod.type, mod.key, mod.address, p, ctx.refs, ctx.probes));
        return (
          <g key={p.n} className="wb-static">
            {inner}
            {color ? <Wire x1={tipX} x2={left ? lx + 4 : lx - 4} y={y} color={color} /> : null}
            <PinLabel x={lx} y={y} anchor={anchor} line1={line1} line2={caption} tone={color ? "bus" : "muted"} max={22} />
          </g>
        );
      })}
    </svg>
  );
}

// --- 1-Wire bus with DS18B20 probes ----------------------------------------

function ProbeDrawing({ ctx, mod }: { ctx: Ctx; mod: PlanModule }) {
  const rails = [
    { y: 30, color: ROLE_COLOR["3v3"]!, text: ctx.t("wiring.board.toPi", PI_BUS_PINS.ow3v3) },
    { y: 50, color: ROLE_COLOR.onewire!, text: ctx.t("wiring.board.toPi", PI_BUS_PINS.owData) },
    { y: 70, color: ROLE_COLOR.gnd!, text: ctx.t("wiring.board.toPi", PI_BUS_PINS.owGnd) },
  ];
  const x0 = 214;
  const probes = mod.channels;
  // One row of probes hanging off the bus; columns shrink to fit.
  const colW = Math.min(84, (W - x0 - 4) / Math.max(1, probes.length));
  const height = 208;
  const railEnd = x0 + Math.max(0, probes.length - 1) * colW + 16;
  const maxChars = Math.max(6, Math.floor(colW / 6.6));
  return (
    <svg className="wb-svg" viewBox={`0 0 ${W} ${height}`} role="group" aria-label={mod.label}>
      {rails.map((r) => (
        <g key={r.y}>
          <line x1={150} y1={r.y} x2={railEnd} y2={r.y} stroke={r.color} strokeWidth={3} strokeLinecap="round" />
          <text className="wb-l1 wb-label--bus" x={144} y={r.y + 3.5} textAnchor="end">
            {r.text}
          </text>
        </g>
      ))}
      {/* 4.7 kΩ pull-up between 3V3 and DATA */}
      <g>
        <line x1={170} y1={30} x2={170} y2={50} stroke="#94a3b8" strokeWidth={1.5} />
        <rect x={165} y={33} width={10} height={14} rx={3} fill="#e8d3a6" stroke="#a1865a" />
        {["#eab308", "#7c3aed", "#dc2626", "#ca8a04"].map((c, i) => (
          <rect key={c + i} x={165} y={35 + i * 3} width={10} height={1.6} fill={c} />
        ))}
        <text className="wb-l2 wb-label--muted" x={144} y={92} textAnchor="end">
          {ctx.t("wiring.board.pullup")}
        </text>
        <path d="M148 89 H166 V48" fill="none" stroke="#94a3b8" strokeWidth={0.8} strokeDasharray="2 2" />
      </g>
      {probes.map((ch, i) => {
        const s = channelState(ctx, mod, ch.id);
        if (!s) return null;
        const x = x0 + i * colW;
        const join = 102;
        const cable = join + 24;
        return (
          <ChannelHit key={ch.id} ctx={ctx} s={s} hit={{ x: x - colW / 2 + 2, y: 20, w: colW - 4, h: height - 22 }}>
            {/* Red / yellow / black leads drop from the rails into the cable */}
            {[
              { rail: 30, dx: -6, c: "#dc2626" },
              { rail: 50, dx: 0, c: "#eab308" },
              { rail: 70, dx: 6, c: "#111827" },
            ].map((lead) => (
              <g key={lead.c}>
                <circle cx={x + lead.dx} cy={lead.rail} r={2.6} fill={lead.c} />
                <path
                  d={`M${x + lead.dx} ${lead.rail} V${join} Q${x + lead.dx} ${join + 8} ${x} ${join + 12}`}
                  fill="none"
                  stroke={lead.c}
                  strokeWidth={2.2}
                />
              </g>
            ))}
            <path d={`M${x} ${join + 12} V${cable + 10}`} stroke="#1f2937" strokeWidth={5} strokeLinecap="round" />
            {/* Stainless steel probe */}
            <rect x={x - 6} y={cable + 8} width={12} height={10} rx={2} fill="#374151" />
            <rect className="wb-probe" x={x - 5} y={cable + 17} width={10} height={40} rx={5} />
            <text className="wb-l1 wb-label--normal" x={x} y={cable + 72} textAnchor="middle">
              {ch.id}
            </text>
            <text className={`wb-l2 ${s.used ? "wb-label--signal" : "wb-label--muted"}`} x={x} y={cable + 84} textAnchor="middle">
              {clip(s.line2, maxChars)}
            </text>
          </ChannelHit>
        );
      })}
    </svg>
  );
}

// --- RevPi DIN rail overview -------------------------------------------------

function RevPiRail({ ctx, platform, modules }: { ctx: Ctx; platform: PlanPlatform; modules: PlanModule[] }) {
  const base = revpiBaseName(platform);
  if (!base) return null;
  const io = modules.filter((m) => m.type.startsWith("revpi_"));
  const baseW = 92;
  const modW = 36;
  const gap = 4;
  const x0 = 14;
  // I/O modules go to the left of the base: the one side every RevPi accepts.
  const baseX = x0 + io.length * (modW + gap);
  const width = Math.max(W, baseX + baseW + x0);
  return (
    <section className="wire-board__module wb-rail">
      <header className="wire-board__head">
        <strong>{ctx.t("wiring.board.rail")}</strong>
        <span className="wire-board__count">{ctx.t("wiring.board.railHint")}</span>
      </header>
      <svg className="wb-svg" viewBox={`0 0 ${width} 132`} role="img" aria-label={ctx.t("wiring.board.rail")}>
        <rect x={0} y={58} width={width} height={20} fill="#b9c0c7" stroke="#8b949e" />
        {Array.from({ length: Math.floor(width / 26) }, (_, i) => (
          <rect key={i} x={8 + i * 26} y={65} width={14} height={6} rx={3} fill="#8b949e" />
        ))}
        <rect x={baseX} y={14} width={baseW} height={104} rx={5} fill="#d6dade" stroke="#8b949e" strokeWidth={1.5} />
        <rect x={baseX + 10} y={26} width={baseW - 20} height={16} rx={2} fill="#3b4249" />
        <rect x={baseX + 16} y={86} width={24} height={18} rx={2} fill="#9ca3af" stroke="#4b5563" />
        <rect x={baseX + 50} y={86} width={24} height={18} rx={2} fill="#9ca3af" stroke="#4b5563" />
        <text className="wb-model" x={baseX + baseW / 2} y={64} textAnchor="middle">
          {base}
        </text>
        {io.map((m, i) => {
          const x = x0 + i * (modW + gap);
          const spec = boardSpec(m.type);
          return (
            <g key={m.key} className={m.extra ? "wb-rail-extra" : undefined}>
              <rect x={x} y={14} width={modW} height={104} rx={4} fill="#e3e6e9" stroke="#8b949e" strokeWidth={1.5} strokeDasharray={m.extra ? "4 3" : undefined} />
              <rect x={x + 6} y={40} width={modW - 12} height={60} rx={2} fill="#3b4249" />
              <text className="wb-rail-name" transform={`translate(${x + modW / 2 + 3} 70) rotate(-90)`} textAnchor="middle">
                {`${(spec?.model ?? m.label).replace("RevPi ", "")} #${moduleIndex(m.key)}`}
              </text>
              {/* PiBridge plug to the right neighbour */}
              <rect x={x + modW - 6} y={10} width={gap + 12} height={7} rx={1.5} fill="#1f2937" />
            </g>
          );
        })}
        <text className="wb-l2 wb-label--muted" x={x0} y={130}>
          {ctx.t("wiring.board.piBridge")}
        </text>
      </svg>
    </section>
  );
}

// --- Board list ---------------------------------------------------------------

function Drawing({ ctx, mod }: { ctx: Ctx; mod: PlanModule }) {
  const spec = boardSpec(mod.type);
  if (!spec) return null;
  switch (spec.style) {
    case "pi_header":
      return <PiHeaderDrawing ctx={ctx} mod={mod} spec={spec} />;
    case "revpi":
      return <RevPiDrawing ctx={ctx} mod={mod} spec={spec} />;
    case "breakout":
      return <BreakoutDrawing ctx={ctx} mod={mod} spec={spec} />;
    case "dip":
      return <DipDrawing ctx={ctx} mod={mod} spec={spec} />;
    case "probe":
      return <ProbeDrawing ctx={ctx} mod={mod} />;
  }
}

/** Every module of the plan, drawn as the real board with its wiring. */
export function ModuleBoard({ modules, platform, ...rest }: ModuleBoardProps) {
  const { t } = useTranslation();
  const ctx: Ctx = {
    ...rest,
    t: (key, params) => t(key, params as Record<string, unknown>) as string,
    refs: modules.map((m) => ({ key: m.key, type: m.type, label: m.label })),
    probes: modules.filter((m) => m.type === "onewire").reduce((n, m) => n + m.channels.length, 0),
  };
  return (
    <div className={`wire-board${rest.picking ? " is-picking" : ""}`}>
      {platform ? <RevPiRail ctx={ctx} platform={platform} modules={modules} /> : null}
      {modules.map((mod) => {
        const used = mod.channels.filter((c) => c.usedBy.length > 0).length;
        const dacNote = mod.type === "mcp4728" && moduleIndex(mod.key) > 1;
        return (
          <section key={mod.key} id={`wire-board-${mod.key}`} className={`wire-board__module${mod.extra ? " is-extra" : ""}`}>
            <header className="wire-board__head">
              <strong>{mod.label}</strong>
              {mod.address ? (
                <span className="wire-tag">
                  {t("wiring.address")} {mod.address}
                </span>
              ) : null}
              {mod.extra ? <span className="wire-tag wire-tag--add">{t("wiring.addModule")}</span> : null}
              <span className="wire-board__count">
                <RollNumber value={used} />/{mod.channels.length}
              </span>
            </header>
            {dacNote ? <p className="wire-hint wb-note">{t("wiring.board.dacAddress", { addr: mod.address ?? "" })}</p> : null}
            <Drawing ctx={ctx} mod={mod} />
          </section>
        );
      })}
    </div>
  );
}
