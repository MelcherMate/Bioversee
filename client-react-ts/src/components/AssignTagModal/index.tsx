import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { canAdminDevice, type AccessibleDevice } from "../../lib/devices";
import {
  composePlantTag,
  defaultTagTypeForDevice,
  findDuplicateTagOwner,
  nextAvailableTagNumber,
  parsePlantTag,
  tagTypePresetsForDevice,
  type PlantDeviceTag,
} from "../../lib/plantTags";
import "./AssignTagModal.css";
import { useDialogFit } from "../../lib/useDialogFit";

type AssignTagModalProps = {
  device: AccessibleDevice | null;
  plantDevices: AccessibleDevice[];
  open: boolean;
  onClose: () => void;
  onSave: (deviceId: string, tag: PlantDeviceTag | null) => void;
};

export default function AssignTagModal({
  device,
  plantDevices,
  open,
  onClose,
  onSave,
}: AssignTagModalProps) {
  const { t } = useTranslation();
  const fitRef = useDialogFit({ enabled: open });
  const numberInputRef = useRef<HTMLInputElement | null>(null);

  const [area, setArea] = useState("");
  const [typeCode, setTypeCode] = useState("");
  const [number, setNumber] = useState("");
  const [suffix, setSuffix] = useState("");
  const [service, setService] = useState("");
  const [autoNumbered, setAutoNumbered] = useState(false);

  const existingTag = useMemo(
    () => (device ? parsePlantTag(device.config) : null),
    [device]
  );

  useEffect(() => {
    if (!open || !device) return;
    const current = parsePlantTag(device.config);
    if (current) {
      setArea(current.area ?? "");
      setTypeCode(current.type || defaultTagTypeForDevice(device));
      setNumber(current.number || "101");
      setSuffix(current.suffix ?? "");
      setService(current.service ?? "");
      setAutoNumbered(false);
    } else {
      const defType = defaultTagTypeForDevice(device);
      const nextNum = nextAvailableTagNumber(
        plantDevices,
        defType,
        "",
        device.id
      );
      setArea("");
      setTypeCode(defType);
      setNumber(nextNum);
      setSuffix("");
      setService("");
      setAutoNumbered(true);
    }
    // Reset when the dialog opens for a device, not on every new array or
    // object identity from the canvas (that wiped the user's edits).
    // eslint-disable-next-line react-hooks/exhaustive-deps -- open / device id only
  }, [open, device?.id]);

  useEffect(() => {
    if (!open || !device) return;
    const timer = window.setTimeout(() => {
      numberInputRef.current?.focus();
      numberInputRef.current?.select();
    }, 30);
    return () => window.clearTimeout(timer);
    // Focus once per open; a refreshed device object must not pull focus back.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- device is only read for its role / presence
  }, [open, device?.id]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open || !device) return null;

  const canEdit = canAdminDevice(device.role);
  const presets = tagTypePresetsForDevice(device);
  const fullTag = composePlantTag({
    area,
    type: typeCode,
    number,
    suffix,
  });

  const duplicateOwner = fullTag
    ? findDuplicateTagOwner(plantDevices, fullTag, device.id)
    : null;
  const suggestedNextNumber = nextAvailableTagNumber(
    plantDevices,
    typeCode,
    area,
    device.id
  );
  const suggestedNextFull = composePlantTag({
    area,
    type: typeCode,
    number: suggestedNextNumber,
    suffix: "",
  });

  const onSelectPreset = (preset: string) => {
    setTypeCode(preset);
    if (autoNumbered || !existingTag) {
      setNumber(
        nextAvailableTagNumber(plantDevices, preset, area, device.id)
      );
      setAutoNumbered(true);
    }
  };

  const onPickNextNumber = () => {
    setNumber(suggestedNextNumber);
    setSuffix("");
    setAutoNumbered(true);
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!canEdit || !typeCode.trim() || !number.trim() || duplicateOwner) {
      return;
    }
    const nextTag: PlantDeviceTag = {
      ...(area.trim() ? { area: area.trim().toUpperCase() } : {}),
      type: typeCode.trim().toUpperCase(),
      number: number.trim().toUpperCase(),
      ...(suffix.trim() ? { suffix: suffix.trim().toUpperCase() } : {}),
      full: fullTag,
      ...(service.trim() ? { service: service.trim() } : {}),
    };
    onSave(device.id, nextTag);
    onClose();
  };

  const onClear = () => {
    if (!canEdit) return;
    onSave(device.id, null);
    onClose();
  };

  return createPortal(
    <div className="assign-tag" role="presentation">
      <button
        type="button"
        className="assign-tag__backdrop bv-backdrop"
        aria-label={t("common.close")}
        onClick={onClose}
      />
      <div
        className="assign-tag__dialog bv-dialog"
        ref={fitRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("tagging.dialogTitle")}
      >
        <div className="assign-tag__head">
          <div>
            <p className="assign-tag__eyebrow">{t("tagging.eyebrow")}</p>
            <h2 className="assign-tag__title">{t("tagging.dialogTitle")}</h2>
            <p className="assign-tag__unit">{device.name}</p>
          </div>
          <button
            type="button"
            className="assign-tag__close"
            onClick={onClose}
            aria-label={t("common.close")}
          >
            ×
          </button>
        </div>

        {/* Live P&ID Tag Callout Plate preview */}
        <div className="assign-tag__preview">
          <span className="assign-tag__preview-caption">
            {t("tagging.previewLabel")}
          </span>
          <div
            className={`assign-tag__plate ${duplicateOwner ? "is-conflict" : ""}`}
          >
            <span className="assign-tag__plate-code">{fullTag || "?-?"}</span>
          </div>
          {service.trim() ? (
            <span className="assign-tag__preview-service">
              {service.trim()}
            </span>
          ) : null}
        </div>

        <form onSubmit={onSubmit} className="assign-tag__form">
          <div className="assign-tag__presets">
            <span className="assign-tag__label">{t("tagging.classPresets")}</span>
            <div className="assign-tag__preset-row">
              {presets.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  disabled={!canEdit}
                  className={`assign-tag__preset ${typeCode.trim().toUpperCase() === preset ? "is-active" : ""}`}
                  onClick={() => onSelectPreset(preset)}
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>

          <div className="assign-tag__grid">
            <div className="assign-tag__field">
              <label className="assign-tag__label" htmlFor="tag-area">
                {t("tagging.area")}
              </label>
              <input
                id="tag-area"
                className="assign-tag__input assign-tag__input--mono"
                value={area}
                placeholder="100"
                maxLength={8}
                disabled={!canEdit}
                onChange={(e) => {
                  const nextArea = e.target.value.toUpperCase();
                  setArea(nextArea);
                  if (autoNumbered) {
                    setNumber(
                      nextAvailableTagNumber(
                        plantDevices,
                        typeCode,
                        nextArea,
                        device.id
                      )
                    );
                  }
                }}
              />
            </div>

            <div className="assign-tag__field">
              <label className="assign-tag__label" htmlFor="tag-type">
                {t("tagging.type")}
              </label>
              <input
                id="tag-type"
                className="assign-tag__input assign-tag__input--mono"
                value={typeCode}
                placeholder="BR"
                maxLength={8}
                required
                disabled={!canEdit}
                onChange={(e) => setTypeCode(e.target.value.toUpperCase())}
              />
            </div>

            <div className="assign-tag__field assign-tag__field--number">
              <label className="assign-tag__label" htmlFor="tag-number">
                {t("tagging.number")}
              </label>
              <div className="assign-tag__number-wrap">
                <input
                  id="tag-number"
                  ref={numberInputRef}
                  className="assign-tag__input assign-tag__input--mono"
                  value={number}
                  placeholder="101"
                  maxLength={8}
                  required
                  disabled={!canEdit}
                  onChange={(e) => {
                    setNumber(e.target.value.toUpperCase());
                    setAutoNumbered(false);
                  }}
                />
                {canEdit ? (
                  <button
                    type="button"
                    className="assign-tag__next-btn"
                    title={t("tagging.nextAvailableHint")}
                    onClick={onPickNextNumber}
                  >
                    #
                  </button>
                ) : null}
              </div>
            </div>

            <div className="assign-tag__field">
              <label className="assign-tag__label" htmlFor="tag-suffix">
                {t("tagging.suffix")}
              </label>
              <input
                id="tag-suffix"
                className="assign-tag__input assign-tag__input--mono"
                value={suffix}
                placeholder="A"
                maxLength={4}
                disabled={!canEdit}
                onChange={(e) => {
                  setSuffix(e.target.value.toUpperCase());
                  setAutoNumbered(false);
                }}
              />
            </div>
          </div>

          <div className="assign-tag__field">
            <label className="assign-tag__label" htmlFor="tag-service">
              {t("tagging.service")}
            </label>
            <input
              id="tag-service"
              className="assign-tag__input"
              value={service}
              placeholder={t("tagging.servicePlaceholder")}
              maxLength={60}
              disabled={!canEdit}
              onChange={(e) => setService(e.target.value)}
            />
          </div>

          {duplicateOwner ? (
            <div className="assign-tag__conflict" role="alert">
              <span>
                {t("tagging.duplicateWarning", {
                  tag: fullTag,
                  owner: duplicateOwner.name,
                })}
              </span>
              {canEdit && suggestedNextFull ? (
                <button
                  type="button"
                  className="assign-tag__conflict-fix"
                  onClick={onPickNextNumber}
                >
                  {t("tagging.useNextTag", { tag: suggestedNextFull })}
                </button>
              ) : null}
            </div>
          ) : null}

          <div className="assign-tag__actions">
            {existingTag && canEdit ? (
              <button
                type="button"
                className="assign-tag__btn assign-tag__btn--clear"
                onClick={onClear}
              >
                {t("tagging.clearTag")}
              </button>
            ) : (
              <span />
            )}
            <div className="assign-tag__actions-right">
              <button
                type="button"
                className="assign-tag__btn assign-tag__btn--secondary"
                onClick={onClose}
              >
                {t("common.cancel")}
              </button>
              {canEdit ? (
                <button
                  type="submit"
                  className="assign-tag__btn assign-tag__btn--primary"
                  disabled={
                    !typeCode.trim() || !number.trim() || Boolean(duplicateOwner)
                  }
                >
                  {t("tagging.assignAction")}
                </button>
              ) : null}
            </div>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
