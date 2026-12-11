import { useMemo, type KeyboardEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  CONTROLLER_PLATFORM_BY_ID,
  REVPI_MODULE_OPTIONS,
} from "../../lib/edgeController";
import {
  PLAN_PLATFORMS,
  PLAN_REVPI_MODULES,
  type PlanModuleType,
  type PlanPlatform,
  type PlanRow,
  type PlanSignal,
} from "../../lib/plcWiringPlan";

/** A number that pops whenever it changes. */
export function RollNumber({ value }: { value: number }) {
  return (
    <span key={value} className="pi-roll">
      {value}
    </span>
  );
}

export function StepHead({
  n,
  title,
  children,
}: {
  n: number;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="pi-setup__step">
      <span className="pi-setup__step-num">{n}</span>
      <h3 className="pi-setup__step-title">{title}</h3>
      {children}
    </div>
  );
}

/** Controller choice as big cards; the selected one is highlighted. */
export function PlatformPicker({
  value,
  onChange,
}: {
  value: PlanPlatform;
  onChange: (platform: PlanPlatform) => void;
}) {
  const { t } = useTranslation();
  const onKey = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const step = e.key === "ArrowRight" ? 1 : PLAN_PLATFORMS.length - 1;
    const next = PLAN_PLATFORMS[(index + step) % PLAN_PLATFORMS.length]!;
    onChange(next);
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLButtonElement>(`[data-platform="${next}"]`)
        ?.focus();
    });
  };
  return (
    <div
      className="pi-setup__picker"
      role="radiogroup"
      aria-label={t("wiring.controller")}
    >
      {PLAN_PLATFORMS.map((p, i) => {
        const selected = p === value;
        return (
          <button
            key={p}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            data-platform={p}
            className={`pi-setup__pick${selected ? " is-selected" : ""}`}
            onClick={() => onChange(p)}
            onKeyDown={(e) => onKey(e, i)}
          >
            <span className="pi-setup__pick-check" aria-hidden="true">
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

const MODULE_MAX = 4;

/** How many of each I/O module the user owns, as cards with − / + steppers. */
export function ModuleSteppers({
  counts,
  onChange,
}: {
  counts: Partial<Record<PlanModuleType, number>>;
  onChange: (type: PlanModuleType, count: number) => void;
}) {
  const { t } = useTranslation();
  const options = REVPI_MODULE_OPTIONS.filter((m) =>
    PLAN_REVPI_MODULES.includes(m.id as PlanModuleType)
  );
  return (
    <div className="pi-setup__modules">
      <p className="pi-setup__plan-hint">{t("wiring.modulesHint")}</p>
      <div className="pi-setup__module-grid">
        {options.map((m) => {
          const type = m.id as PlanModuleType;
          const count = counts[type] ?? 0;
          return (
            <div
              key={type}
              className={`pi-setup__module-card${count > 0 ? " is-active" : ""}`}
            >
              <div className="pi-setup__module-text">
                <strong>{m.label}</strong>
                <span>{m.spec}</span>
              </div>
              <div className="pi-setup__stepper">
                <button
                  type="button"
                  aria-label={`${m.label} −`}
                  disabled={count <= 0}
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
                  disabled={count >= MODULE_MAX}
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
  onToggle: (signal: PlanSignal, on: boolean) => void;
  onToggleGroup: (signals: PlanSignal[], on: boolean) => void;
  onProbe: (signalId: string, analog: boolean) => void;
};

/**
 * Every signal of the plant as an interactive switch list, grouped by
 * equipment. Switching a signal on gives it a channel immediately.
 */
export function SignalList({
  signals,
  isWired,
  rowBySignal,
  analogTemp,
  platform,
  onToggle,
  onToggleGroup,
  onProbe,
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

  const nativeProbe =
    platform === "raspberry_pi" ? t("wiring.probe.ds18b20") : t("wiring.probe.pt100");

  return (
    <div className="pi-setup__siglist">
      <p className="pi-setup__plan-hint">{t("wiring.signalsHint")}</p>
      {groups.map((group) => {
        const first = group[0]!;
        const main = group.filter((s) => !s.feedback);
        const onCount = main.filter(isWired).length;
        const allOn = main.length > 0 && onCount === main.length;
        const showName = first.deviceName && first.deviceName !== first.tag;
        return (
          <section key={first.deviceId} className="pi-setup__sig-group">
            <header className="pi-setup__sig-head">
              <span className="pi-setup__plan-mono pi-setup__sig-tag">{first.tag}</span>
              {showName ? (
                <span className="pi-setup__sig-name">{first.deviceName}</span>
              ) : null}
              <span className="pi-setup__sig-count">
                {t("wiring.groupCount")}{" "}
                <RollNumber value={onCount} />/{main.length}
              </span>
              {main.length > 1 ? (
                <button
                  type="button"
                  role="switch"
                  aria-checked={allOn}
                  aria-label={t("wiring.groupAll", { tag: first.tag })}
                  title={t("wiring.groupAll", { tag: first.tag })}
                  className={`pi-setup__tog${allOn ? " is-on" : ""}`}
                  onClick={() => onToggleGroup(main, !allOn)}
                >
                  <span className="pi-setup__tog-thumb" />
                </button>
              ) : null}
            </header>
            <div className="pi-setup__sig-rows">
              {group.map((s) => {
                const on = isWired(s);
                const row = rowBySignal.get(s.id);
                const analog = analogTemp.has(s.id);
                const toggleRow = () => onToggle(s, !on);
                return (
                  <div
                    key={s.id}
                    role="switch"
                    aria-checked={on}
                    tabIndex={0}
                    className={`pi-setup__sig${on ? " is-on" : " is-off"}${
                      s.feedback ? " is-optional" : ""
                    }`}
                    onClick={toggleRow}
                    onKeyDown={(e) => onRowKey(e, toggleRow)}
                  >
                    <span className={`pi-setup__tog${on ? " is-on" : ""}`} aria-hidden="true">
                      <span className="pi-setup__tog-thumb" />
                    </span>
                    <span className="pi-setup__sig-label">
                      {t(s.labelKey)}
                      {s.feedback ? (
                        <em className="pi-setup__sig-optional">{t("wiring.optionalTag")}</em>
                      ) : null}
                    </span>
                    {s.cls === "rtd" && on ? (
                      <span
                        className="pi-setup__seg"
                        role="radiogroup"
                        aria-label={t("wiring.probeLabel")}
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          role="radio"
                          aria-checked={!analog}
                          className={!analog ? "is-selected" : ""}
                          onClick={() => onProbe(s.id, false)}
                        >
                          {nativeProbe}
                        </button>
                        <button
                          type="button"
                          role="radio"
                          aria-checked={analog}
                          className={analog ? "is-selected" : ""}
                          onClick={() => onProbe(s.id, true)}
                        >
                          {t("wiring.probe.analog")}
                        </button>
                      </span>
                    ) : null}
                    {row ? (
                      <span key={row.terminal + row.moduleKey} className="pi-setup__sig-where">
                        <span className="pi-setup__plan-pill pi-setup__plan-pill--small" data-class={row.cls}>
                          {row.cls.toUpperCase()}
                        </span>
                        <span className="pi-setup__plan-mono">{row.terminal}</span>
                      </span>
                    ) : (
                      <span className="pi-setup__sig-where is-empty">{t("wiring.notWired")}</span>
                    )}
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
