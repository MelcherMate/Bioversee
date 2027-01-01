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
  /** Heading (default "Lid ports"; a clarifier says "Bridge nozzles"). */
  title?: string;
};

const GROUPS: { key: string; mounts: PortMount[] }[] = [
  { key: "probe", mounts: ["probe"] },
  { key: "level", mounts: ["ultrasonic", "hydrostatic", "float"] },
  { key: "headspace", mounts: ["headspace"] },
  { key: "dosing", mounts: ["dose"] },
];

/** Lid ports of a bioreactor: how many there are and what sits in each. */
export default function PortsEditor({ value, onChange, activePort, onActivePort, disabled = false, title }: Props) {
  const { t } = useTranslation();
  const used = value.slots.filter(Boolean).length;
  const setCount = (n: number) => onChange(withCount(value, n));
  return (
    <div className="ports-editor" onMouseLeave={() => onActivePort(null)}>
      <div className="ports-editor__head">
        <p className="ports-editor__label">{title ?? t("ports.title")}</p>
        <span className="ports-editor__used">{t("ports.used", { used, count: value.count })}</span>
        <div className="ports-editor__stepper" role="group" aria-label={t("ports.countLabel")}>
          <button
            type="button"
            disabled={disabled || value.count <= PORT_MIN}
            aria-label={t("ports.fewer")}
            onClick={() => setCount(value.count - 1)}
          >
            −
          </button>
          <output>{value.count}</output>
          <button
            type="button"
            disabled={disabled || value.count >= PORT_MAX}
            aria-label={t("ports.more")}
            onClick={() => setCount(value.count + 1)}
          >
            +
          </button>
        </div>
      </div>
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
                onChange(setPortItem(value, i, (e.target.value || null) as PortItemKind | null))
              }
            >
              <option value="">{t("ports.empty")}</option>
              {GROUPS.map((group) => (
                <optgroup key={group.key} label={t(`ports.group.${group.key}`)}>
                  {PORT_ITEMS.filter((m) => group.mounts.includes(m.mount)).map((m) => (
                    <option key={m.kind} value={m.kind}>
                      {t(m.labelKey)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
        ))}
      </div>
    </div>
  );
}
