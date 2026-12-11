import { useMemo, type KeyboardEvent } from "react";
import { useTranslation } from "react-i18next";
import {
  CONTROLLER_PLATFORM_BY_ID,
  REVPI_MODULE_OPTIONS,
  type ControllerPlatform,
} from "../../lib/edgeController";
import {
  ELECTRICAL_CLASSES,
  PLAN_MODULE_MAX,
  PLAN_REVPI_MODULES,
  type ElectricalClass,
  type PlanChannelOption,
  type PlanConflict,
  type PlanModule,
  type PlanModuleType,
  type PlanPlatform,
  type PlanRow,
  type PlanSignal,
} from "../../lib/plcWiringPlan";
import "./WiringControls.css";

/** A number that pops whenever it changes. */
export function RollNumber({ value }: { value: number }) {
  return (
    <span key={value} className="wire-roll">
      {value}
    </span>
  );
}

/** Controller choice as cards; the selected one is highlighted. */
export function PlatformPicker({
  platforms,
  value,
  disabled = false,
  onChange,
}: {
  platforms: ControllerPlatform[];
  value: ControllerPlatform;
  disabled?: boolean;
  onChange: (platform: ControllerPlatform) => void;
}) {
  const { t } = useTranslation();
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const step = e.key === "ArrowRight" ? 1 : platforms.length - 1;
    const next = platforms[(index + step) % platforms.length]!;
    onChange(next);
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLButtonElement>(`[data-platform="${next}"]`)
        ?.focus();
    });
  };
  return (
    <div className="wire-picker" role="radiogroup" aria-label={t("wiring.controller")}>
      {platforms.map((p, i) => {
        const selected = p === value;
        return (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            data-platform={p}
            disabled={disabled}
            className={`wire-pick${selected ? " is-selected" : ""}`}
            onClick={() => onChange(p)}
            onKeyDown={(e) => onKey(e, i)}
          >
            <span className="wire-pick__check" aria-hidden="true">
              <svg viewBox="0 0 16 16" width="12" height="12">
                <path
                  d="M3.5 8.5l3 3 6-7"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </span>
            <strong>{CONTROLLER_PLATFORM_BY_ID[p].shortLabel}</strong>
            <span>{t(`wiring.platformSub.${p}`)}</span>
          </button>
        );
      })}
    </div>
  );
}

/** How many of each I/O module the user owns, as cards with − / + steppers. */
export function ModuleSteppers({
  counts,
  disabled = false,
  onChange,
}: {
  counts: Partial<Record<PlanModuleType, number>>;
  disabled?: boolean;
  onChange: (type: PlanModuleType, count: number) => void;
}) {
  const { t } = useTranslation();
  const options = REVPI_MODULE_OPTIONS.filter((m) =>
    PLAN_REVPI_MODULES.includes(m.id as PlanModuleType)
  );
  return (
    <div className="wire-modules">
      <p className="wire-hint">{t("wiring.modulesHint")}</p>
      <div className="wire-module-grid">
        {options.map((m) => {
          const type = m.id as PlanModuleType;
          const count = counts[type] ?? 0;
          return (
            <div
              key={type}
              className={`wire-module-card${count > 0 ? " is-active" : ""}`}
            >
              <div className="wire-module-card__text">
                <strong>{m.label}</strong>
                <span>{m.spec}</span>
              </div>
              <div className="wire-stepper">
                <button
                  type="button"
                  aria-label={`${m.label} −`}
                  disabled={disabled || count <= 0}
                  onClick={() => onChange(type, count - 1)}
                >
                  −
                </button>
                <output aria-live="polite">
                  <RollNumber value={count} />
                </output>
                <button
                  type="button"
                  aria-label={`${m.label} +`}
                  disabled={disabled || count >= PLAN_MODULE_MAX}
                  onClick={() => onChange(type, count + 1)}
                >
                  +
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

type SignalListProps = {
  signals: PlanSignal[];
  isWired: (signal: PlanSignal) => boolean;
  rowBySignal: Map<string, PlanRow>;
  analogTemp: ReadonlySet<string>;
  platform: PlanPlatform;
  disabled?: boolean;
  onToggle: (signal: PlanSignal, on: boolean) => void;
  onToggleGroup: (signals: PlanSignal[], on: boolean) => void;
  onProbe: (signalId: string, analog: boolean) => void;
  /** Channels each class can be pinned to. Without it rows only show their channel. */
  options?: Record<ElectricalClass, PlanChannelOption[]>;
  overrides?: Readonly<Record<string, string>>;
  conflicts?: ReadonlyMap<string, PlanConflict[]>;
  /** Signal id -> PLC that already has it in its plan. */
  claimedBy?: ReadonlyMap<string, string>;
  /** "CSTR-101 · Stirrer speed" for a signal id. */
  describe?: (signalId: string) => string;
  onPin?: (signalId: string, pin: string | null) => void;
  /** Clear the hand-picked channel, or move a wired signal to a free one. */
  onResolve?: (signalId: string) => void;
  /** Signal waiting for a channel to be clicked on the board. */
  picking?: string | null;
  onPick?: (signalId: string | null) => void;
  highlight?: string | null;
  onHover?: (signalId: string | null) => void;
};

/**
 * Every signal of the plant as an interactive switch list, grouped by
 * equipment. A wired signal shows its channel and can be moved to another one.
 */
export function SignalList({
  signals,
  isWired,
  rowBySignal,
  analogTemp,
  platform,
  disabled = false,
  onToggle,
  onToggleGroup,
  onProbe,
  options,
  overrides = {},
  conflicts,
  claimedBy,
  describe,
  onPin,
  onResolve,
  picking = null,
  onPick,
  highlight = null,
  onHover,
}: SignalListProps) {
  const { t } = useTranslation();
  const groups = useMemo(() => {
    const map = new Map<string, PlanSignal[]>();
    for (const s of signals) {
      const list = map.get(s.deviceId) ?? [];
      list.push(s);
      map.set(s.deviceId, list);
    }
    return [...map.values()];
  }, [signals]);

  const onRowKey = (e: KeyboardEvent<HTMLDivElement>, fn: () => void) => {
    if (e.target !== e.currentTarget) return;
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      fn();
    }
  };
  const stop = {
    onClick: (e: { stopPropagation: () => void }) => e.stopPropagation(),
    onKeyDown: (e: { stopPropagation: () => void }) => e.stopPropagation(),
  };

  const nativeProbe =
    platform === "raspberry_pi" ? t("wiring.probe.ds18b20") : t("wiring.probe.pt100");

  const conflictText = (c: PlanConflict) => {
    if (c.kind === "taken") {
      return t("plcWizard.conflict.taken", {
        terminal: c.terminal ?? c.pin,
        other: c.others.map((id) => describe?.(id) ?? id).join(", "),
      });
    }
    if (c.kind === "wrong_type") {
      return t("plcWizard.conflict.wrongType", { terminal: c.terminal ?? c.pin });
    }
    return t("plcWizard.conflict.missingModule");
  };

  return (
    <div className="wire-siglist">
      {groups.map((group) => {
        const first = group[0]!;
        const main = group.filter((s) => !s.feedback);
        const onCount = main.filter(isWired).length;
        const allOn = main.length > 0 && onCount === main.length;
        const showName = first.deviceName && first.deviceName !== first.tag;
        return (
          <section key={first.deviceId} className="wire-group">
            <header className="wire-group__head">
              <span className="wire-mono wire-group__tag">{first.tag}</span>
              {showName ? (
                <span className="wire-group__name">{first.deviceName}</span>
              ) : null}
              <span className="wire-group__count">
                {t("wiring.groupCount")} <RollNumber value={onCount} />/{main.length}
              </span>
              {main.length > 1 ? (
                <button
                  type="button"
                  role="switch"
                  aria-checked={allOn}
                  aria-label={t("wiring.groupAll", { tag: first.tag })}
                  title={t("wiring.groupAll", { tag: first.tag })}
                  disabled={disabled}
                  className={`wire-tog${allOn ? " is-on" : ""}`}
                  onClick={() => onToggleGroup(main, !allOn)}
                >
                  <span className="wire-tog__thumb" />
                </button>
              ) : null}
            </header>
            <div className="wire-group__rows">
              {group.map((s) => {
                const on = isWired(s);
                const row = rowBySignal.get(s.id);
                const analog = analogTemp.has(s.id);
                const pinned = overrides[s.id];
                const rowConflicts = on ? (conflicts?.get(s.id) ?? []) : [];
                const claimed = claimedBy?.get(s.id);
                const cls = row?.cls ?? s.cls;
                const choices = options?.[cls] ?? [];
                const pinnable = Boolean(options && onPin && row && choices.length > 0);
                const toggleRow = () => {
                  if (!disabled) onToggle(s, !on);
                };
                const byModule = new Map<string, PlanChannelOption[]>();
                for (const o of choices) {
                  const list = byModule.get(o.moduleLabel) ?? [];
                  list.push(o);
                  byModule.set(o.moduleLabel, list);
                }
                return (
                  <div
                    key={s.id}
                    id={`wire-sig-${s.id}`}
                    role="switch"
                    aria-checked={on}
                    aria-disabled={disabled || undefined}
                    tabIndex={0}
                    className={`wire-sig${on ? " is-on" : " is-off"}${
                      s.feedback ? " is-optional" : ""
                    }${rowConflicts.length > 0 ? " has-conflict" : ""}${
                      highlight === s.id ? " is-highlight" : ""
                    }${picking === s.id ? " is-picking" : ""}`}
                    onClick={toggleRow}
                    onKeyDown={(e) => onRowKey(e, toggleRow)}
                    onMouseEnter={() => onHover?.(s.id)}
                    onMouseLeave={() => onHover?.(null)}
                  >
                    <div className="wire-sig__main">
                      <span className={`wire-tog${on ? " is-on" : ""}`} aria-hidden="true">
                        <span className="wire-tog__thumb" />
                      </span>
                      <span className="wire-sig__label">
                        {t(s.labelKey)}
                        {s.feedback ? (
                          <em className="wire-sig__optional">{t("wiring.optionalTag")}</em>
                        ) : null}
                        {claimed && on ? (
                          <em
                            className="wire-sig__claimed"
                            title={t("plcWizard.claimedHint", { plc: claimed })}
                          >
                            {t("plcWizard.claimed", { plc: claimed })}
                          </em>
                        ) : null}
                      </span>
                      {s.cls === "rtd" && on ? (
                        <span
                          className="wire-seg"
                          role="radiogroup"
                          aria-label={t("wiring.probeLabel")}
                          {...stop}
                        >
                          <button
                            type="button"
                            role="radio"
                            aria-checked={!analog}
                            disabled={disabled}
                            className={!analog ? "is-selected" : ""}
                            onClick={() => onProbe(s.id, false)}
                          >
                            {nativeProbe}
                          </button>
                          <button
                            type="button"
                            role="radio"
                            aria-checked={analog}
                            disabled={disabled}
                            className={analog ? "is-selected" : ""}
                            onClick={() => onProbe(s.id, true)}
                          >
                            {t("wiring.probe.analog")}
                          </button>
                        </span>
                      ) : null}
                      {row ? (
                        <span className="wire-sig__where" {...stop}>
                          <span className="wire-pill wire-pill--small" data-class={row.cls}>
                            {row.cls.toUpperCase()}
                          </span>
                          {pinnable ? (
                            <>
                              <select
                                className={`wire-pin${pinned ? " is-pinned" : ""}`}
                                value={pinned ?? ""}
                                disabled={disabled}
                                aria-label={t("plcWizard.pinLabel", {
                                  signal: describe?.(s.id) ?? t(s.labelKey),
                                })}
                                onChange={(e) => onPin?.(s.id, e.target.value || null)}
                              >
                                <option value="">
                                  {pinned
                                    ? t("plcWizard.pinAuto")
                                    : t("plcWizard.pinAutoAt", { terminal: row.terminal })}
                                </option>
                                {[...byModule.entries()].map(([label, list]) => (
                                  <optgroup key={label} label={label}>
                                    {list.map((o) => {
                                      const others = o.usedBy.filter((id) => id !== s.id);
                                      return (
                                        <option key={o.pin} value={o.pin}>
                                          {others.length > 0
                                            ? t("plcWizard.pinUsed", {
                                                terminal: o.terminal,
                                                other: describe?.(others[0]!) ?? others[0],
                                              })
                                            : o.terminal}
                                        </option>
                                      );
                                    })}
                                  </optgroup>
                                ))}
                              </select>
                              {onPick ? (
                                <button
                                  type="button"
                                  className={`wire-target${picking === s.id ? " is-active" : ""}`}
                                  disabled={disabled}
                                  aria-pressed={picking === s.id}
                                  title={t("plcWizard.pickOnBoard")}
                                  aria-label={t("plcWizard.pickOnBoard")}
                                  onClick={() => onPick(picking === s.id ? null : s.id)}
                                >
                                  <svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">
                                    <circle cx="8" cy="8" r="5.2" fill="none" stroke="currentColor" strokeWidth="1.6" />
                                    <circle cx="8" cy="8" r="1.8" fill="currentColor" />
                                  </svg>
                                </button>
                              ) : null}
                            </>
                          ) : (
                            <span key={row.terminal + row.moduleKey} className="wire-mono wire-sig__terminal">
                              {row.terminal}
                            </span>
                          )}
                        </span>
                      ) : (
                        <span className="wire-sig__where is-empty">{t("wiring.notWired")}</span>
                      )}
                    </div>
                    {rowConflicts.map((c) => (
                      <div
                        key={`${c.kind}-${c.pin}`}
                        className="wire-sig__conflict"
                        role="alert"
                        {...stop}
                      >
                        <span>{conflictText(c)}</span>
                        {onResolve && !disabled ? (
                          <button type="button" onClick={() => onResolve(s.id)}>
                            {pinned ? t("plcWizard.useAuto") : t("plcWizard.moveFree")}
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}

type ModuleBoardProps = {
  modules: PlanModule[];
  /** Short name for a signal on a channel cell ("CSTR-101 rotor"). */
  shortLabel: (signalId: string) => string;
  describe: (signalId: string) => string;
  /** Signal waiting for a channel, with the class it needs. */
  picking: { signalId: string; cls: ElectricalClass } | null;
  highlight: string | null;
  onHover: (signalId: string | null) => void;
  onChannel: (pin: string, usedBy: string[]) => void;
};

/** Every module as a strip of channels: free, used, or shared (conflict). */
export function ModuleBoard({
  modules,
  shortLabel,
  describe,
  picking,
  highlight,
  onHover,
  onChannel,
}: ModuleBoardProps) {
  const { t } = useTranslation();
  return (
    <div className={`wire-board${picking ? " is-picking" : ""}`}>
      {modules.map((mod) => {
        const groups = new Map<string, PlanModule["channels"]>();
        for (const ch of mod.channels) {
          const key = ELECTRICAL_CLASSES.filter((c) => ch.classes.includes(c)).join("/");
          const list = groups.get(key) ?? [];
          list.push(ch);
          groups.set(key, list);
        }
        const used = mod.channels.filter((c) => c.usedBy.length > 0).length;
        return (
          <section key={mod.key} className={`wire-board__module${mod.extra ? " is-extra" : ""}`}>
            <header className="wire-board__head">
              <strong>{mod.label}</strong>
              {mod.address ? (
                <span className="wire-tag">
                  {t("wiring.address")} {mod.address}
                </span>
              ) : null}
              {mod.extra ? (
                <span className="wire-tag wire-tag--add">{t("wiring.addModule")}</span>
              ) : null}
              <span className="wire-board__count">
                <RollNumber value={used} />/{mod.channels.length}
              </span>
            </header>
            {[...groups.entries()].map(([key, list]) => (
              <div key={key} className="wire-board__group">
                <span className="wire-board__group-label">{key.toUpperCase()}</span>
                <div className="wire-board__cells">
                  {list.map((ch) => {
                    const pin = `${mod.key}|${ch.id}`;
                    const rowCls =
                      mod.rows.find((r) => r.channelId === ch.id)?.cls ?? ch.classes[0];
                    const clash = ch.usedBy.length > 1;
                    const isFree = ch.usedBy.length === 0;
                    const target =
                      picking !== null &&
                      ch.classes.includes(picking.cls) &&
                      !ch.usedBy.includes(picking.signalId);
                    const lit = highlight !== null && ch.usedBy.includes(highlight);
                    const title = [
                      ch.terminal,
                      ...ch.usedBy.map((id) => describe(id)),
                    ].join("\n");
                    return (
                      <button
                        key={ch.id}
                        type="button"
                        className={`wire-cell${isFree ? " is-free" : " is-used"}${
                          clash ? " is-clash" : ""
                        }${target ? " is-target" : ""}${lit ? " is-lit" : ""}`}
                        data-class={rowCls}
                        title={title}
                        disabled={picking !== null && !target}
                        onMouseEnter={() => onHover(ch.usedBy[0] ?? null)}
                        onMouseLeave={() => onHover(null)}
                        onClick={() => onChannel(pin, ch.usedBy)}
                      >
                        <span className="wire-cell__id">{ch.id}</span>
                        <span className="wire-cell__sig">
                          {clash
                            ? `${ch.usedBy.length}×`
                            : isFree
                              ? "·"
                              : shortLabel(ch.usedBy[0]!)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
