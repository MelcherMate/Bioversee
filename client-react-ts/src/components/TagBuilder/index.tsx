import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { composePlantTag, type TagDraft } from "../../lib/plantTags";
import "./TagBuilder.css";

type TagBuilderProps = {
  /** Prefix for the input ids (unique on the page). */
  idPrefix: string;
  value: TagDraft;
  onChange: (next: TagDraft) => void;
  /** Class codes offered as one-click chips. */
  presets: string[];
  /** Next free sequence number for a class and area. */
  nextNumber: (type: string, area: string) => string;
  /** Why the composed tag can't be used (null while it is free). */
  conflict: string | null;
  disabled?: boolean;
  /** Caption next to the tag plate. */
  label?: string;
  presetsLabel?: string;
  typePlaceholder?: string;
  servicePlaceholder?: string;
  hint?: ReactNode;
};

/**
 * P&ID tag editor, the same options as the device tag: class presets,
 * area / class / number / suffix, service description, next free number and
 * a live tag plate.
 */
export default function TagBuilder({
  idPrefix,
  value,
  onChange,
  presets,
  nextNumber,
  conflict,
  disabled = false,
  label,
  presetsLabel,
  typePlaceholder = "BR",
  servicePlaceholder,
  hint,
}: TagBuilderProps) {
  const { t } = useTranslation();
  const full = composePlantTag(value);
  const next = nextNumber(value.type, value.area);
  const nextFull = composePlantTag({ area: value.area, type: value.type, number: next });

  const set = (patch: Partial<TagDraft>) => onChange({ ...value, ...patch });
  const takeNext = () => set({ number: next, suffix: "", auto: true });

  return (
    <div className="tag-builder">
      <div className="tag-builder__top">
        <span className="tag-builder__label">{label ?? t("tagging.previewLabel")}</span>
        <span
          className={`tag-builder__plate${conflict ? " is-conflict" : ""}`}
          aria-live="polite"
        >
          <span key={full} className="tag-builder__plate-code">
            {full || "—"}
          </span>
        </span>
      </div>

      <div
        className="tag-builder__presets"
        role="group"
        aria-label={presetsLabel ?? t("tagging.classPresets")}
      >
        {presets.map((preset) => (
          <button
            key={preset}
            type="button"
            disabled={disabled}
            aria-pressed={value.type.toUpperCase() === preset}
            className={`tag-builder__preset${
              value.type.toUpperCase() === preset ? " is-active" : ""
            }`}
            onClick={() =>
              set({
                type: preset,
                ...(value.auto ? { number: nextNumber(preset, value.area) } : {}),
              })
            }
          >
            {preset}
          </button>
        ))}
      </div>

      <div className="tag-builder__grid">
        <label className="tag-builder__field" htmlFor={`${idPrefix}-area`}>
          <span>{t("tagging.area")}</span>
          <input
            id={`${idPrefix}-area`}
            className="tag-builder__input tag-builder__input--mono"
            value={value.area}
            placeholder="100"
            maxLength={8}
            disabled={disabled}
            onChange={(e) => {
              const area = e.target.value.toUpperCase();
              set({ area, ...(value.auto ? { number: nextNumber(value.type, area) } : {}) });
            }}
          />
        </label>
        <label className="tag-builder__field" htmlFor={`${idPrefix}-type`}>
          <span>{t("tagging.type")}</span>
          <input
            id={`${idPrefix}-type`}
            className="tag-builder__input tag-builder__input--mono"
            value={value.type}
            placeholder={typePlaceholder}
            maxLength={8}
            required
            disabled={disabled}
            onChange={(e) => {
              const type = e.target.value.toUpperCase();
              set({ type, ...(value.auto ? { number: nextNumber(type, value.area) } : {}) });
            }}
          />
        </label>
        <label className="tag-builder__field" htmlFor={`${idPrefix}-number`}>
          <span>{t("tagging.number")}</span>
          <span className="tag-builder__number">
            <input
              id={`${idPrefix}-number`}
              className="tag-builder__input tag-builder__input--mono"
              value={value.number}
              placeholder="101"
              maxLength={8}
              required
              disabled={disabled}
              onChange={(e) => set({ number: e.target.value.toUpperCase(), auto: false })}
            />
            <button
              type="button"
              className="tag-builder__next"
              disabled={disabled}
              title={t("tagging.nextAvailableHint")}
              aria-label={t("tagging.nextAvailableHint")}
              onClick={takeNext}
            >
              #
            </button>
          </span>
        </label>
        <label className="tag-builder__field" htmlFor={`${idPrefix}-suffix`}>
          <span>{t("tagging.suffix")}</span>
          <input
            id={`${idPrefix}-suffix`}
            className="tag-builder__input tag-builder__input--mono"
            value={value.suffix}
            placeholder="A"
            maxLength={4}
            disabled={disabled}
            onChange={(e) => set({ suffix: e.target.value.toUpperCase(), auto: false })}
          />
        </label>
      </div>

      <label className="tag-builder__service" htmlFor={`${idPrefix}-service`}>
        <span>{t("tagging.service")}</span>
        <input
          id={`${idPrefix}-service`}
          className="tag-builder__input"
          value={value.service}
          placeholder={servicePlaceholder ?? t("tagging.servicePlaceholder")}
          maxLength={60}
          disabled={disabled}
          onChange={(e) => set({ service: e.target.value })}
        />
      </label>

      {conflict ? (
        <div className="tag-builder__warn" role="alert">
          <span>{conflict}</span>
          {!disabled && nextFull && nextFull !== full ? (
            <button type="button" className="tag-builder__fix" onClick={takeNext}>
              {t("tagging.useNextTag", { tag: nextFull })}
            </button>
          ) : null}
        </div>
      ) : null}

      {hint ? <p className="tag-builder__hint">{hint}</p> : null}
    </div>
  );
}
