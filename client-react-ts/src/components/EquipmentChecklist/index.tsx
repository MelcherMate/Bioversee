import { useTranslation } from "react-i18next";
import {
  EQUIPMENT_OPTIONS,
} from "../../lib/bioreactorGeometry";
import "./EquipmentChecklist.css";

export type EquipmentChecklistOption<K extends string = string> = {
  key: K;
  labelKey: string;
  hintKey: string;
};

type EquipmentChecklistProps<T extends Record<string, boolean>> = {
  value: T;
  onChange: (next: T) => void;
  options?: EquipmentChecklistOption<Extract<keyof T, string>>[];
  disabled?: boolean;
  highlightedKey?: string | null;
  onHoverKey?: (key: Extract<keyof T, string> | null) => void;
};

function EquipmentChecklist<T extends Record<string, boolean>>({
  value,
  onChange,
  options,
  disabled = false,
  highlightedKey = null,
  onHoverKey,
}: EquipmentChecklistProps<T>) {
  const { t } = useTranslation();
  const list = (options ?? EQUIPMENT_OPTIONS) as EquipmentChecklistOption<
    Extract<keyof T, string>
  >[];

  const toggle = (key: Extract<keyof T, string>) => {
    if (disabled) return;
    onChange({ ...value, [key]: !value[key] });
  };

  return (
    <ul className="equip-list">
      {list.map((option) => {
        const on = Boolean(value[option.key]);
        const highlighted = highlightedKey === option.key;
        return (
          <li key={option.key}>
            <label
              className={`equip-item${on ? " is-on" : ""}${
                highlighted ? " is-highlighted" : ""
              }${disabled ? " is-disabled" : ""}`}
              onMouseEnter={() => onHoverKey?.(option.key)}
              onMouseLeave={() => onHoverKey?.(null)}
            >
              <input
                type="checkbox"
                className="equip-item__input"
                checked={on}
                disabled={disabled}
                onFocus={() => onHoverKey?.(option.key)}
                onBlur={() => onHoverKey?.(null)}
                onChange={() => toggle(option.key)}
              />
              <span className="equip-item__track" aria-hidden="true">
                <span className="equip-item__thumb" />
              </span>
              <span className="equip-item__copy">
                <span className="equip-item__label">{t(option.labelKey)}</span>
                <span className="equip-item__hint">{t(option.hintKey)}</span>
              </span>
            </label>
          </li>
        );
      })}
    </ul>
  );
}

export default EquipmentChecklist;
