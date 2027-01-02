import { type FormEvent, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { formatVolume, type VolumeUnit } from "../../lib/bioreactorGeometry";
import { PIPE_STANDARD_LIST, type PipeStandardId } from "../../lib/pipeStandards";
import {
  createMyPlant,
  renameMyPlant,
  updateMyPlantSettings,
  type Plant,
} from "../../lib/plants";
import {
  DEFAULT_PLANT_SETTINGS,
  nozzlesForPlantSettings,
  PLANT_FLUID_PRESETS,
  PLANT_SCALE_TIER_LIST,
  PLANT_SCALE_TIERS,
  settingsForScaleTier,
  suggestNextPlantName,
  type PlantFluidPresetId,
  type PlantScaleTier,
  type PlantSettings,
} from "../../lib/plantSettings";
import { cleanTagToken } from "../../lib/plantTags";
import { useDialogFit } from "../../lib/useDialogFit";
import "./ControllerSpecModal.css";
import "./PlantSetupModal.css";

export type PlantSetupModalProps = {
  open: boolean;
  mode: "create" | "edit";
  plant?: Plant | null;
  existingPlants?: readonly Plant[];
  onClose: () => void;
  onCreated?: (plantId: string) => void | Promise<void>;
  onSaved?: (plantId: string) => void | Promise<void>;
};

function ScaleTierGlyph({ tier }: { tier: PlantScaleTier }) {
  if (tier === "lab") {
    return (
      <svg
        width="36"
        height="36"
        viewBox="0 0 36 36"
        fill="none"
        aria-hidden="true"
        className="plant-setup__tier-svg"
      >
        <rect
          x="11"
          y="10"
          width="14"
          height="19"
          rx="5"
          stroke="currentColor"
          strokeWidth="1.6"
        />
        <path
          d="M11.8 21.5h12.4"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeOpacity="0.55"
        />
        <path
          d="M18 7v15M15.2 22h5.6"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
        <path
          d="M14 10V7.8M22 10V7.8M8 31h20"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (tier === "pilot") {
    return (
      <svg
        width="36"
        height="36"
        viewBox="0 0 36 36"
        fill="none"
        aria-hidden="true"
        className="plant-setup__tier-svg"
      >
        <rect
          x="9.5"
          y="7.5"
          width="17"
          height="22"
          rx="6.5"
          stroke="currentColor"
          strokeWidth="1.65"
        />
        <path
          d="M10.5 19.5h15"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeOpacity="0.55"
        />
        <path
          d="M18 5v18.5M14.5 17.2h7M14.5 22.2h7"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinecap="round"
        />
        <path
          d="M6.5 13.5H9.5M26.5 13.5H29.5M12.5 29.5V32M23.5 29.5V32M6.5 32h23"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  return (
    <svg
      width="36"
      height="36"
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className="plant-setup__tier-svg"
    >
      <rect
        x="7.5"
        y="6.5"
        width="21"
        height="24"
        rx="4.5"
        stroke="currentColor"
        strokeWidth="1.7"
      />
      <path
        d="M7.5 12h21M7.5 24.5h21"
        stroke="currentColor"
        strokeWidth="1.25"
        strokeOpacity="0.5"
      />
      <path
        d="M18 4v21.5M13.5 15.5h9M13.5 20.5h9"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
      <path
        d="M4 10.5h3.5M28.5 10.5H32M4 26.5h3.5M28.5 26.5H32M11 30.5V33M25 30.5V33"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
      />
    </svg>
  );
}

const FLUID_LABEL_KEY: Record<PlantFluidPresetId, string> = {
  water: "fluid.presetWater",
  buffer: "fluid.presetBuffer",
  culture_broth: "fluid.presetCultureBroth",
  viscous: "fluid.presetViscous",
};

function formatSeedVolume(m3: number, unit: VolumeUnit): string {
  const val = formatVolume(m3, unit);
  const rounded = Number(val.toPrecision(4));
  return `${rounded.toLocaleString()} ${unit === "m3" ? "m³" : "L"}`;
}

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object" && "message" in err) {
    return String((err as { message: unknown }).message);
  }
  return String(err);
}

export default function PlantSetupModal({
  open,
  mode,
  plant,
  existingPlants = [],
  onClose,
  onCreated,
  onSaved,
}: PlantSetupModalProps) {
  const { t } = useTranslation();
  const fitRef = useDialogFit({ enabled: open });
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  const [name, setName] = useState("");
  const [settings, setSettings] = useState<PlantSettings>(
    DEFAULT_PLANT_SETTINGS,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const existingPlantsRef = useRef(existingPlants);
  existingPlantsRef.current = existingPlants;

  const defaultPlantLabel = t("controlPanel.defaultPlantName");

  useEffect(() => {
    if (!open) return;
    setError(null);
    setBusy(false);

    if (mode === "edit" && plant) {
      setName(plant.name);
      setSettings(plant.settings);
    } else {
      const suggested = suggestNextPlantName(
        existingPlantsRef.current,
        defaultPlantLabel,
      );
      setName(suggested);
      setSettings({ ...DEFAULT_PLANT_SETTINGS });
    }

    const timer = window.setTimeout(() => {
      const input = nameInputRef.current;
      if (input && !input.disabled) {
        input.focus();
        if (mode === "create") input.select();
      }
    }, 30);

    return () => window.clearTimeout(timer);
  }, [open, mode, plant, defaultPlantLabel]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onClose]);

  if (!open) return null;
  if (mode === "edit" && !plant) return null;

  const canRename = mode === "create" || plant?.role === "owner";
  const activeTier = PLANT_SCALE_TIERS[settings.scale];
  const nozzles = nozzlesForPlantSettings(settings);
  const tagPreview = settings.areaCode
    ? `${settings.areaCode}-BR-101`
    : "BR-101";

  const handleScaleSelect = (nextScale: PlantScaleTier) => {
    setSettings((prev) => settingsForScaleTier(nextScale, prev));
  };

  const handleStandardSelect = (pipingStandard: PipeStandardId) => {
    setSettings((prev) => ({ ...prev, pipingStandard }));
  };

  const handleVolumeUnitSelect = (volumeUnit: VolumeUnit) => {
    setSettings((prev) => ({ ...prev, volumeUnit }));
  };

  const handleFluidSelect = (defaultFluid: PlantFluidPresetId) => {
    setSettings((prev) => ({ ...prev, defaultFluid }));
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError(t("plantSetup.nameRequired"));
      nameInputRef.current?.focus();
      return;
    }

    setBusy(true);
    setError(null);
    try {
      if (mode === "create") {
        const plantId = await createMyPlant(trimmedName, settings);
        await onCreated?.(plantId);
        onClose();
        return;
      }

      if (plant) {
        if (canRename && trimmedName !== plant.name) {
          await renameMyPlant(plant.id, trimmedName);
        }
        await updateMyPlantSettings(plant.id, settings);
        await onSaved?.(plant.id);
        onClose();
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="ctrl-modal" role="presentation">
      <button
        type="button"
        className="ctrl-modal__backdrop bv-backdrop"
        aria-label={t("common.close")}
        disabled={busy}
        onClick={() => {
          if (!busy) onClose();
        }}
      />
      <div
        ref={fitRef}
        className="ctrl-modal__dialog bv-dialog plant-setup"
        role="dialog"
        aria-modal="true"
        aria-labelledby="plant-setup-title"
      >
        <form className="ctrl-modal__form" onSubmit={(e) => void handleSubmit(e)}>
          <div className="ctrl-modal__head">
            <div className="ctrl-modal__head-left">
              <div>
                <p className="ctrl-modal__eyebrow">
                  {mode === "create"
                    ? t("plantSetup.createEyebrow")
                    : t("plantSetup.editEyebrow")}
                </p>
                <h2 id="plant-setup-title" className="ctrl-modal__title">
                  {mode === "create"
                    ? t("plantSetup.createTitle")
                    : t("plantSetup.editTitle", { name: plant?.name ?? "" })}
                </h2>
              </div>
            </div>
            <button
              type="button"
              className="ctrl-modal__close"
              aria-label={t("common.close")}
              disabled={busy}
              onClick={onClose}
            >
              ×
            </button>
          </div>

          <div className="plant-setup__body">
            <section className="ctrl-modal__card plant-setup__identity">
              <div className="ctrl-modal__field">
                <label
                  htmlFor="plant-setup-name"
                  className="ctrl-modal__label"
                >
                  {t("plantSetup.nameLabel")}
                </label>
                <input
                  ref={nameInputRef}
                  id="plant-setup-name"
                  data-tour="plant-setup-name"
                  className="ctrl-modal__input plant-setup__name-input"
                  type="text"
                  maxLength={80}
                  value={name}
                  disabled={busy || !canRename}
                  placeholder={t("plantSetup.namePlaceholder")}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>

              <div className="ctrl-modal__field">
                <div className="plant-setup__label-row">
                  <label
                    htmlFor="plant-setup-area"
                    className="ctrl-modal__label"
                  >
                    {t("plantSetup.areaLabel")}
                  </label>
                  <span className="plant-setup__tag-preview" title={t("plantSetup.areaPreviewHint")}>
                    {tagPreview}
                  </span>
                </div>
                <input
                  id="plant-setup-area"
                  className="ctrl-modal__input ctrl-modal__input--mono"
                  type="text"
                  maxLength={6}
                  value={settings.areaCode}
                  disabled={busy}
                  placeholder={t("plantSetup.areaPlaceholder")}
                  onChange={(e) =>
                    setSettings((prev) => ({
                      ...prev,
                      areaCode: cleanTagToken(e.target.value, 6),
                    }))
                  }
                />
              </div>
            </section>

            <section className="ctrl-modal__card">
              <div className="plant-setup__sec-head">
                <span className="ctrl-modal__label">
                  {t("plantSetup.scaleLabel")}
                </span>
                <p className="plant-setup__sec-hint">
                  {t("plantSetup.scaleHint")}
                </p>
              </div>

              <div
                className="plant-setup__tiers"
                role="radiogroup"
                aria-label={t("plantSetup.scaleLabel")}
              >
                {PLANT_SCALE_TIER_LIST.map((tier) => {
                  const selected = settings.scale === tier.id;
                  return (
                    <button
                      key={tier.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={busy}
                      className={`plant-setup__tier${selected ? " is-active" : ""}`}
                      onClick={() => handleScaleSelect(tier.id)}
                    >
                      <div className="plant-setup__tier-top">
                        <span className="plant-setup__tier-icon">
                          <ScaleTierGlyph tier={tier.id} />
                        </span>
                        <span className="plant-setup__tier-range">
                          {tier.rangeLabel}
                        </span>
                      </div>
                      <strong className="plant-setup__tier-title">
                        {t(tier.labelKey)}
                      </strong>
                      <span className="plant-setup__tier-desc">
                        {t(tier.subtitleKey)}
                      </span>
                      <span className="plant-setup__tier-ref">
                        {t("plantSetup.referenceAnchor", {
                          volume: tier.referenceLabel,
                        })}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>

            <section className="ctrl-modal__card plant-setup__standards">
              <div className="ctrl-modal__field">
                <span className="ctrl-modal__label">
                  {t("plantSetup.standardLabel")}
                </span>
                <div
                  className="plant-setup__std-grid"
                  role="radiogroup"
                  aria-label={t("plantSetup.standardLabel")}
                >
                  {PIPE_STANDARD_LIST.map((std) => {
                    const selected = settings.pipingStandard === std.id;
                    const stdNozzles = activeTier.nozzleSizes[std.id];
                    return (
                      <button
                        key={std.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        disabled={busy}
                        className={`plant-setup__std-card${selected ? " is-active" : ""}`}
                        onClick={() => handleStandardSelect(std.id)}
                      >
                        <div className="plant-setup__std-top">
                          <span className="plant-setup__std-code">
                            {std.shortLabel}
                          </span>
                          <span className="plant-setup__std-nozzles">
                            {stdNozzles.small} – {stdNozzles.large}
                          </span>
                        </div>
                        <span className="plant-setup__std-name">
                          {std.label}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="plant-setup__split">
                <div className="ctrl-modal__field">
                  <span className="ctrl-modal__label">
                    {t("plantSetup.volumeUnitLabel")}
                  </span>
                  <div
                    className="plant-setup__seg"
                    role="radiogroup"
                    aria-label={t("plantSetup.volumeUnitLabel")}
                  >
                    {(["L", "m3"] as const).map((unit) => {
                      const selected = settings.volumeUnit === unit;
                      return (
                        <button
                          key={unit}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          disabled={busy}
                          className={`plant-setup__seg-btn${selected ? " is-active" : ""}`}
                          onClick={() => handleVolumeUnitSelect(unit)}
                        >
                          {unit === "L"
                            ? t("plantSetup.unitLiters")
                            : t("plantSetup.unitCubicMeters")}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="ctrl-modal__field">
                  <span className="ctrl-modal__label">
                    {t("plantSetup.defaultFluidLabel")}
                  </span>
                  <div
                    className="plant-setup__seg plant-setup__seg--wrap"
                    role="radiogroup"
                    aria-label={t("plantSetup.defaultFluidLabel")}
                  >
                    {PLANT_FLUID_PRESETS.map((preset) => {
                      const selected = settings.defaultFluid === preset;
                      return (
                        <button
                          key={preset}
                          type="button"
                          role="radio"
                          aria-checked={selected}
                          disabled={busy}
                          className={`plant-setup__seg-btn${selected ? " is-active" : ""}`}
                          onClick={() => handleFluidSelect(preset)}
                        >
                          {t(FLUID_LABEL_KEY[preset])}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>

            <div className="plant-setup__summary" role="status">
              <span className="plant-setup__summary-dot" aria-hidden />
              <span>
                {t("plantSetup.summaryLine", {
                  ref: activeTier.referenceLabel,
                  reactor: formatSeedVolume(
                    activeTier.defaultVolumesM3.bioreactor,
                    settings.volumeUnit,
                  ),
                  clarifier: formatSeedVolume(
                    activeTier.defaultVolumesM3.clarifier,
                    settings.volumeUnit,
                  ),
                  nozzles: `${settings.pipingStandard} (${nozzles.small} / ${nozzles.large})`,
                })}
              </span>
            </div>
          </div>

          <div className="ctrl-modal__foot">
            <div className="ctrl-modal__foot-meta">
              {error ? <p className="ctrl-modal__error">{error}</p> : null}
            </div>
            <div className="ctrl-modal__foot-actions">
              <button
                type="button"
                className="ctrl-modal__cancel"
                disabled={busy}
                onClick={onClose}
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                data-tour="plant-setup-submit"
                className="ctrl-modal__primary"
                disabled={busy || !name.trim()}
              >
                {busy
                  ? t("common.saving")
                  : mode === "create"
                    ? t("plantSetup.createConfirm")
                    : t("plantSetup.saveConfirm")}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}
