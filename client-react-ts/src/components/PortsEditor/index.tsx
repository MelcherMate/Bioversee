import { useTranslation } from "react-i18next";
import {
  PORT_ITEMS,
  PORT_MAX,
  PORT_MIN,
  setPortItem,
  withCount,
  type PortItemKind,
  type PortMount,
  type ReactorPorts,
} from "../../lib/reactorPorts";
import "./PortsEditor.css";

type Props = {
  value: ReactorPorts;
  onChange: (next: ReactorPorts) => void;
  /** Port highlighted in the preview. */
  activePort: number | null;
  onActivePort: (index: number | null) => void;
  disabled?: boolean;
  /** Heading (default "Lid ports"; a clarifier says "Bridge nozzles"; storage tank says "Sensor slots"). */
  title?: string;
  min?: number;
  max?: number;
  allowDose?: boolean;
};

const GROUPS: { key: string; mounts: PortMount[] }[] = [
  { key: "probe", mounts: ["probe"] },
  { key: "level", mounts: ["ultrasonic", "hydrostatic", "float"] },
  { key: "headspace", mounts: ["headspace"] },
  { key: "dosing", mounts: ["dose"] },
];

/** Lid / bridge nozzles of a vessel: how many there are and what sits in each. */
export default function PortsEditor({
  value,
  onChange,
  activePort,
  onActivePort,
  disabled = false,
  title,
  min = PORT_MIN,
  max = PORT_MAX,
  allowDose = true,
}: Props) {
  const { t } = useTranslation();
  const used = value.slots.filter(Boolean).length;
  const setCount = (n: number) => {
    const next = withCount(value, n, { min, max, allowDose });
    if (activePort !== null && activePort >= next.count) {
      onActivePort(null);
    }
    onChange(next);
  };
  const visibleGroups = allowDose
    ? GROUPS
    : GROUPS.filter((g) => g.key !== "dosing");

  return (
    <div className="ports-editor" onMouseLeave={() => onActivePort(null)}>
      <div className="ports-editor__head">
        <p className="ports-editor__label">{title ?? t("ports.title")}</p>
        <span className="ports-editor__used">
          {t("ports.used", { used, count: value.count })}
        </span>
        <div
          className="ports-editor__stepper"
          role="group"
          aria-label={t("ports.countLabel")}
        >
          <button
            type="button"
            disabled={disabled || value.count <= min}
            aria-label={t("ports.fewer")}
            onClick={() => setCount(value.count - 1)}
          >
            −
          </button>
          <output>{value.count}</output>
          <button
            type="button"
            disabled={disabled || value.count >= max}
            aria-label={t("ports.more")}
            onClick={() => setCount(value.count + 1)}
          >
            +
          </button>
        </div>
      </div>
      {value.count > 0 ? (
        <div className="ports-editor__grid">
          {value.slots.map((item, i) => (
            <label
              key={i}
              className={`ports-editor__port${item ? " is-filled" : ""}${activePort === i ? " is-active" : ""}`}
              onMouseEnter={() => onActivePort(i)}
            >
              <span className="ports-editor__num">N{i + 1}</span>
              <select
                value={item ?? ""}
                disabled={disabled}
                onFocus={() => onActivePort(i)}
                onChange={(e) =>
                  onChange(
                    setPortItem(
                      value,
                      i,
                      (e.target.value || null) as PortItemKind | null
                    )
                  )
                }
              >
                <option value="">{t("ports.empty")}</option>
                {visibleGroups.map((group) => (
                  <optgroup key={group.key} label={t(`ports.group.${group.key}`)}>
                    {PORT_ITEMS.filter((m) => group.mounts.includes(m.mount)).map(
                      (m) => (
                        <option key={m.kind} value={m.kind}>
                          {t(m.labelKey)}
                        </option>
                      )
                    )}
                  </optgroup>
                ))}
              </select>
            </label>
          ))}
        </div>
      ) : null}
    </div>
  );
}
