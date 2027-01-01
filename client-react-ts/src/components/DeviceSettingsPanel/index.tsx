import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { QrCodeOutline, TrashOutline } from "react-ionicons";
import { usePlantContext } from "../../lib/PlantContext";
import QrLabelModal from "../QrLabelModal";
import {
  canAdminDevice,
  renameMyDevice,
  updateMyDeviceConfig,
  type AccessibleDevice,
} from "../../lib/devices";
import { DEVICE_TYPE_META } from "../../lib/deviceIcons";
import {
  defaultBioreactorConfig,
  EQUIPMENT_OPTIONS,
  formatVolume,
  parseBioreactorConfig,
  parseVolumeInput,
  toBioreactorConfigPatch,
  VESSEL_SHAPE_OPTIONS,
  vesselShapePreset,
  type BioreactorConfig,
  type BioreactorEquipment,
  type BioreactorPiping,
  type VesselShapeId,
  type VolumeUnit,
} from "../../lib/bioreactorGeometry";
import ProcessVesselSetupPreview from "../process-vessel/ProcessVesselSetupPreview";
import {
  applyClarifierVariant,
  CLARIFIER_COAGULANT_OPTIONS,
  CLARIFIER_EQUIPMENT_OPTIONS,
  CLARIFIER_VARIANTS,
  CLARIFIER_VARIANT_META,
  CLARIFIER_WEIR_OPTIONS,
  defaultProcessVesselConfig,
  isProcessVesselDevice,
  parseProcessVesselConfig,
  STORAGE_EQUIPMENT_OPTIONS,
  STORAGE_PORT_MAX,
  STORAGE_PORT_MIN,
  STORAGE_TANK_VARIANTS,
  STORAGE_VARIANT_META,
  syncDosePortInVesselPorts,
  toProcessVesselConfigPatch,
  type ClarifierEquipment,
  type ProcessVesselConfig,
  type StorageTankEquipment,
} from "../../lib/processVesselConfig";
import {
  CATALYST_MODE_OPTIONS,
  defaultMembraneReactorConfig,
  MEMBRANE_ARCHITECTURE_OPTIONS,
  MEMBRANE_ARCHITECTURE_PRESETS,
  parseMembraneReactorConfig,
  toMembraneReactorConfigPatch,
  UV_PLACEMENT_OPTIONS,
  type CatalystMode,
  type MembraneArchitecture,
  type MembraneReactorConfig,
  type MembraneReactorEquipment,
  type UvSourcePlacement,
} from "../../lib/membraneReactorConfig";
import {
  composePlantTag,
  defaultTagTypeForDevice,
  findDuplicateTagOwner,
  nextAvailableTagNumber,
  parsePlantTag,
  splitTagString,
  tagTypePresetsForDevice,
  toPlantTagPatch,
  type PlantDeviceTag,
} from "../../lib/plantTags";
import {
  isInlineSensorDevice,
  parsePipeFittingConfig,
} from "../../lib/pipeFittings";
import {
  PORT_ITEM_BY_KIND,
  PORT_SENSOR_ITEMS,
  type PortSensorKind,
} from "../../lib/reactorPorts";
import { PipeSensorLibraryPreview } from "../PipeSensorGlyph";
import { notifyDeviceUpdated } from "../../lib/deviceEvents";
import EquipmentChecklist, {
  type EquipmentChecklistOption,
} from "../EquipmentChecklist";
import ReactorPipingFields from "../ReactorPipingFields";
import ReactorSetupPreview from "../ReactorSetupPreview";
import {
  applyMembraneEquipmentUpdate,
  membraneEquipmentOptionsForArch,
} from "../ReactorSetupPreview/membraneEquipment";
import "./DeviceSettingsPanel.css";
import { useDialogFit } from "../../lib/useDialogFit";
import PortsEditor from "../PortsEditor";

type DeviceSettingsPanelProps = {
  device: AccessibleDevice | null;
  open: boolean;
  onClose: () => void;
  onRenamed: () => void;
  onRequestDelete: (device: AccessibleDevice) => void;
  anchor?: { x: number; y: number } | null;
  plantDevices?: AccessibleDevice[];
};

function DeviceSettingsPanel({
  device,
  open,
  onClose,
  onRenamed,
  onRequestDelete,
  plantDevices = [],
}: DeviceSettingsPanelProps) {
  const { t } = useTranslation();
  const { plants } = usePlantContext();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const fitRef = useDialogFit({ enabled: open, ref: dialogRef });
  const numberInputRef = useRef<HTMLInputElement | null>(null);

  const [area, setArea] = useState("");
  const [tagType, setTagType] = useState("BR");
  const [tagNumber, setTagNumber] = useState("101");
  const [suffix, setSuffix] = useState("");
  const [service, setService] = useState("");
  const [autoNumbered, setAutoNumbered] = useState(false);

  const [busy, setBusy] = useState(false);
  const [qrOpen, setQrOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [config, setConfig] = useState<BioreactorConfig>(() =>
    defaultBioreactorConfig()
  );
  const [pmrConfig, setPmrConfig] = useState<MembraneReactorConfig>(() =>
    defaultMembraneReactorConfig()
  );
  const [pvConfig, setPvConfig] = useState<ProcessVesselConfig>(() =>
    defaultProcessVesselConfig("storage_tank")
  );
  const [volumeText, setVolumeText] = useState("");
  const [highlightedEquipKey, setHighlightedEquipKey] = useState<string | null>(
    null
  );
  const [activePort, setActivePort] = useState<number | null>(null);
  const [suppressedGhostKey, setSuppressedGhostKey] = useState<string | null>(
    null
  );
  const [inlineSensorKind, setInlineSensorKind] =
    useState<PortSensorKind>("temperature");

  useEffect(() => {
    if (!open || !device) return;
    setError(null);
    setHighlightedEquipKey(null);
    setSuppressedGhostKey(null);

    const parsedTag = parsePlantTag(device.config);
    if (parsedTag && parsedTag.type && parsedTag.number) {
      setArea(parsedTag.area ?? "");
      setTagType(parsedTag.type);
      setTagNumber(parsedTag.number);
      setSuffix(parsedTag.suffix ?? "");
      setService(parsedTag.service ?? "");
      setAutoNumbered(false);
    } else {
      const fromName = splitTagString(device.name);
      if (fromName.type && fromName.number) {
        setArea(fromName.area);
        setTagType(fromName.type);
        setTagNumber(fromName.number);
        setSuffix(fromName.suffix);
        setService(parsedTag?.service ?? "");
        setAutoNumbered(false);
      } else {
        const defCode = defaultTagTypeForDevice(device);
        const nextNum = nextAvailableTagNumber(
          plantDevices,
          defCode,
          "",
          device.id
        );
        setArea("");
        setTagType(defCode);
        setTagNumber(nextNum);
        setSuffix("");
        setService(parsedTag?.service ?? "");
        setAutoNumbered(true);
      }
    }

    if (isInlineSensorDevice(device)) {
      const fitCfg = parsePipeFittingConfig(device.config, device);
      setInlineSensorKind(fitCfg.sensorKind ?? "temperature");
      return;
    }

    if (isProcessVesselDevice(device)) {
      const next = parseProcessVesselConfig(device.config);
      setPvConfig(next);
      setVolumeText(
        next.volume_m3 == null
          ? ""
          : String(
              Number(
                formatVolume(next.volume_m3, next.volume_unit).toPrecision(6)
              )
            )
      );
      return;
    }

    if (device.type === "membrane_bioreactor") {
      const next = parseMembraneReactorConfig(device.config);
      setPmrConfig(next);
      setVolumeText(
        next.volume_m3 == null
          ? ""
          : String(
              Number(
                formatVolume(next.volume_m3, next.volume_unit).toPrecision(6)
              )
            )
      );
      return;
    }

    const next = parseBioreactorConfig(device.config);
    setConfig(next);
    setVolumeText(
      next.volume_m3 == null
        ? ""
        : String(
            Number(
              formatVolume(next.volume_m3, next.volume_unit).toPrecision(6)
            )
          )
    );
    // Reset when the dialog opens for a device, not on every new array or
    // object identity from the canvas (that wiped the user's edits).
    // eslint-disable-next-line react-hooks/exhaustive-deps -- open / device id only
  }, [open, device?.id]);

  useEffect(() => {
    if (!open || !device) return;
    if (!canAdminDevice(device.role)) return;
    const id = window.setTimeout(() => {
      numberInputRef.current?.focus();
    }, 30);
    return () => window.clearTimeout(id);
    // Focus once per open; a refreshed device object must not pull focus back.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- device is only read for its role / presence
  }, [open, device?.id]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", handleKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  const fullTag = useMemo(
    () =>
      composePlantTag({
        area,
        type: tagType,
        number: tagNumber,
        suffix,
      }),
    [area, tagType, tagNumber, suffix]
  );

  const duplicateOwner = useMemo(
    () =>
      fullTag && device
        ? findDuplicateTagOwner(plantDevices, fullTag, device.id)
        : null,
    [plantDevices, fullTag, device]
  );

  const suggestedNextNumber = useMemo(
    () =>
      device
        ? nextAvailableTagNumber(plantDevices, tagType, area, device.id)
        : "101",
    [plantDevices, tagType, area, device]
  );

  const suggestedNextFull = useMemo(
    () =>
      composePlantTag({
        area,
        type: tagType,
        number: suggestedNextNumber,
        suffix: "",
      }),
    [area, tagType, suggestedNextNumber]
  );

  if (!open || !device) return null;

  const meta = DEVICE_TYPE_META[device.type];
  const canRename = canAdminDevice(device.role);
  const isBioreactor = device.type === "bioreactor";
  const isMembraneReactor = device.type === "membrane_bioreactor";
  const isProcessVessel = isProcessVesselDevice(device);
  const isReactor = isBioreactor || isMembraneReactor || isProcessVessel;
  const isInlineSensor = isInlineSensorDevice(device);
  const activeUnit = isProcessVessel
    ? pvConfig.volume_unit
    : isMembraneReactor
      ? pmrConfig.volume_unit
      : config.volume_unit;

  const effectiveDeviceForTag = isInlineSensor
    ? {
        ...device,
        config: { ...device.config, kind: "sensor", sensorKind: inlineSensorKind },
      }
    : device;
  const tagPresets = tagTypePresetsForDevice(effectiveDeviceForTag);
  const volumePlaceholder =
    activeUnit === "L"
      ? t("deviceSettings.volumePlaceholderL")
      : t("deviceSettings.volumePlaceholderM3");

  const headerTitle = isInlineSensor
    ? `${t("piping.pipeSensorKindLabel")} · ${t(
        PORT_ITEM_BY_KIND[inlineSensorKind].labelKey
      )}`
    : isProcessVessel
      ? pvConfig.kind === "clarifier"
        ? `${t("piping.clarifier")} · ${t(
            CLARIFIER_VARIANT_META[pvConfig.clarifier_variant].labelKey
          )}`
        : `${t("piping.storageTank")} · ${t(
            STORAGE_VARIANT_META[pvConfig.storage_variant].labelKey
          )}`
      : isMembraneReactor
        ? t(MEMBRANE_ARCHITECTURE_PRESETS[pmrConfig.architecture].labelKey)
        : isBioreactor
          ? `${t(DEVICE_TYPE_META.bioreactor.labelKey)} · ${t(
              vesselShapePreset(config.vessel_shape).labelKey
            )}`
          : t(meta.labelKey);

  const setVolumeUnit = (unit: VolumeUnit) => {
    setVolumeText("");
    if (isProcessVessel) {
      setPvConfig((prev) => ({ ...prev, volume_unit: unit, volume_m3: null }));
    } else if (isMembraneReactor) {
      setPmrConfig((prev) => ({ ...prev, volume_unit: unit, volume_m3: null }));
    } else {
      setConfig((prev) => ({ ...prev, volume_unit: unit, volume_m3: null }));
    }
  };

  const onVolumeTextChange = (raw: string) => {
    const cleaned = raw.replace(/[^\d.,]/g, "").replace(",", ".");
    setVolumeText(raw);
    if (!cleaned.trim()) {
      if (isProcessVessel) {
        setPvConfig((prev) => ({ ...prev, volume_m3: null }));
      } else if (isMembraneReactor) {
        setPmrConfig((prev) => ({ ...prev, volume_m3: null }));
      } else {
        setConfig((prev) => ({ ...prev, volume_m3: null }));
      }
      return;
    }
    const n = Number(cleaned);
    if (!Number.isFinite(n)) return;
    if (isProcessVessel) {
      setPvConfig((prev) => ({
        ...prev,
        volume_m3: parseVolumeInput(n, prev.volume_unit),
      }));
    } else if (isMembraneReactor) {
      setPmrConfig((prev) => ({
        ...prev,
        volume_m3: parseVolumeInput(n, prev.volume_unit),
      }));
    } else {
      setConfig((prev) => ({
        ...prev,
        volume_m3: parseVolumeInput(n, prev.volume_unit),
      }));
    }
  };

  const handleHoverEquipKey = (key: string | null) => {
    setHighlightedEquipKey(key);
    if (key !== suppressedGhostKey) {
      setSuppressedGhostKey(null);
    }
  };

  const setEquipment = (equipment: BioreactorEquipment) => {
    if (
      highlightedEquipKey &&
      config.equipment[highlightedEquipKey as keyof BioreactorEquipment] &&
      !equipment[highlightedEquipKey as keyof BioreactorEquipment]
    ) {
      setSuppressedGhostKey(highlightedEquipKey);
    }
    setConfig((prev) => ({ ...prev, equipment }));
  };

  const setPmrEquipment = (equipment: MembraneReactorEquipment) => {
    if (
      highlightedEquipKey &&
      pmrConfig.equipment[
        highlightedEquipKey as keyof MembraneReactorEquipment
      ] &&
      !equipment[highlightedEquipKey as keyof MembraneReactorEquipment]
    ) {
      setSuppressedGhostKey(highlightedEquipKey);
    }
    setPmrConfig((prev) => applyMembraneEquipmentUpdate(prev, equipment));
  };

  const setPiping = (piping: BioreactorPiping) => {
    if (isMembraneReactor) {
      setPmrConfig((prev) => ({ ...prev, piping }));
    } else {
      setConfig((prev) => ({ ...prev, piping }));
    }
  };

  // Process vessels: equipment, nozzles and the dose valve stay in step, like the
  // bioreactor lid (a dosing module needs a nozzle with the dose valve, and back).
  const setPvEquipment = (
    equipment: StorageTankEquipment | ClarifierEquipment
  ) => {
    const prevEq: Record<string, boolean> =
      pvConfig.kind === "clarifier"
        ? pvConfig.clarifier_equipment
        : pvConfig.storage_equipment;
    const nextEq = equipment as Record<string, boolean>;
    if (
      highlightedEquipKey &&
      prevEq[highlightedEquipKey] &&
      !nextEq[highlightedEquipKey]
    ) {
      setSuppressedGhostKey(highlightedEquipKey);
    }
    setPvConfig((prev) => {
      if (prev.kind === "clarifier") {
        const eq = equipment as ClarifierEquipment;
        return {
          ...prev,
          clarifier_equipment: eq,
          ports: syncDosePortInVesselPorts(prev.ports, eq.coagulant_dosing),
          coagulant_mode:
            eq.coagulant_dosing && prev.coagulant_mode === "none"
              ? CLARIFIER_VARIANT_META[prev.clarifier_variant].defaultCoagulant === "none"
                ? "ferric_alum"
                : CLARIFIER_VARIANT_META[prev.clarifier_variant].defaultCoagulant
              : eq.coagulant_dosing
                ? prev.coagulant_mode
                : "none",
        };
      }
      const eq = equipment as StorageTankEquipment;
      return {
        ...prev,
        storage_equipment: eq,
      };
    });
  };
  const setPvPorts = (ports: ProcessVesselConfig["ports"]) => {
    const hasDose = ports.slots.includes("dose");
    setPvConfig((prev) =>
      prev.kind === "clarifier"
        ? {
            ...prev,
            ports,
            clarifier_equipment: { ...prev.clarifier_equipment, coagulant_dosing: hasDose },
            coagulant_mode: hasDose
              ? prev.coagulant_mode === "none"
                ? "ferric_alum"
                : prev.coagulant_mode
              : "none",
          }
        : { ...prev, ports }
    );
  };
  const togglePreviewEquipKey = (key: string) => {
    if (!canRename || busy) return;
    if (isProcessVessel) {
      if (pvConfig.kind === "clarifier") {
        const k = key as keyof ClarifierEquipment;
        if (!(k in pvConfig.clarifier_equipment)) return;
        const nextVal = !pvConfig.clarifier_equipment[k];
        if (!nextVal) {
          setSuppressedGhostKey(key);
          setHighlightedEquipKey(null);
        }
        setPvEquipment({
          ...pvConfig.clarifier_equipment,
          [k]: nextVal,
        });
        return;
      }
      const k = key as keyof StorageTankEquipment;
      if (!(k in pvConfig.storage_equipment)) return;
      const nextVal = !pvConfig.storage_equipment[k];
      if (!nextVal) {
        setSuppressedGhostKey(key);
        setHighlightedEquipKey(null);
      }
      setPvEquipment({
        ...pvConfig.storage_equipment,
        [k]: nextVal,
      });
      return;
    }
    if (isMembraneReactor) {
      const k = key as keyof MembraneReactorEquipment;
      if (!(k in pmrConfig.equipment)) return;
      const nextVal = !pmrConfig.equipment[k];
      if (!nextVal) {
        setSuppressedGhostKey(key);
        setHighlightedEquipKey(null);
      }
      setPmrConfig((prev) =>
        applyMembraneEquipmentUpdate(prev, {
          ...prev.equipment,
          [k]: nextVal,
        })
      );
      return;
    }

    const k = key as keyof BioreactorEquipment;
    if (!(k in config.equipment)) return;
    const nextVal = !config.equipment[k];
    if (!nextVal) {
      setSuppressedGhostKey(key);
      setHighlightedEquipKey(null);
    }
    setConfig((prev) => ({
      ...prev,
      equipment: {
        ...prev.equipment,
        [k]: nextVal,
      },
    }));
  };

  const onSelectPreset = (preset: string) => {
    setTagType(preset);
    if (autoNumbered) {
      setTagNumber(
        nextAvailableTagNumber(plantDevices, preset, area, device.id)
      );
    }
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (
      !canRename ||
      busy ||
      !fullTag ||
      !tagType.trim() ||
      !tagNumber.trim() ||
      Boolean(duplicateOwner)
    ) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const nextTag: PlantDeviceTag = {
        ...(area.trim() ? { area: area.trim().toUpperCase() } : {}),
        type: tagType.trim().toUpperCase(),
        number: tagNumber.trim().toUpperCase(),
        ...(suffix.trim() ? { suffix: suffix.trim().toUpperCase() } : {}),
        full: fullTag,
        ...(service.trim() ? { service: service.trim() } : {}),
      };
      const basePatch = isProcessVessel
        ? toProcessVesselConfigPatch(pvConfig)
        : isMembraneReactor
          ? toMembraneReactorConfigPatch(pmrConfig)
          : isBioreactor
            ? toBioreactorConfigPatch(config)
            : isInlineSensor
              ? { sensorKind: inlineSensorKind }
              : {};
      await updateMyDeviceConfig(device.id, {
        ...basePatch,
        ...toPlantTagPatch(nextTag),
      });
      if (fullTag !== device.name) {
        await renameMyDevice(device.id, fullTag);
      }
      notifyDeviceUpdated(device.id);
      onRenamed();
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("deviceSettings.couldNotSave")
      );
    } finally {
      setBusy(false);
    }
  };

  const pmrEquipOptions = membraneEquipmentOptionsForArch(
    pmrConfig.architecture
  );
  const previewOptions: EquipmentChecklistOption[] = isMembraneReactor
    ? pmrEquipOptions
    : EQUIPMENT_OPTIONS;

  // Bottom action bar (delete, close, save).
  const foot = (
    <div className="device-settings__foot">
      <div className="device-settings__foot-meta">
        {device.isOwner ? (
          <button
            type="button"
            className="device-settings__danger"
            disabled={busy}
            onClick={() => onRequestDelete(device)}
          >
            <TrashOutline
              color={
                getComputedStyle(document.documentElement)
                  .getPropertyValue("--bv-danger")
                  .trim() || "#b42318"
              }
              height="15px"
              width="15px"
              title=""
            />
            {t("deviceSettings.deleteDevice")}
          </button>
        ) : null}
        {!canRename ? (
          <p className="device-settings__readonly">
            {t("deviceSettings.geometryReadOnly")}
          </p>
        ) : null}
        {error ? <p className="device-settings__error">{error}</p> : null}
      </div>

      <div className="device-settings__foot-actions">
        <button
          type="button"
          className="device-settings__cancel"
          data-opi="unit-settings-qr"
          disabled={busy}
          onClick={() => setQrOpen(true)}
          style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
        >
          <QrCodeOutline color="currentColor" height="15px" width="15px" title="" />
          {t("deviceSettings.qrLabel")}
        </button>
        <button
          type="button"
          className="device-settings__cancel"
          disabled={busy}
          onClick={onClose}
        >
          {t("common.close")}
        </button>
        {canRename ? (
          <button
            type="submit"
            className="device-settings__primary"
            disabled={
              busy ||
              !fullTag ||
              !tagType.trim() ||
              !tagNumber.trim() ||
              Boolean(duplicateOwner)
            }
          >
            {busy
              ? t("deviceSettings.saving")
              : `${t("common.save")} (${fullTag || "—"})`}
          </button>
        ) : null}
      </div>
    </div>
  );

  return createPortal(
    <div className="device-settings" role="presentation">
      <button
        type="button"
        className="device-settings__backdrop bv-backdrop"
        aria-label={t("common.close")}
        onClick={onClose}
      />
      <div
        className={`device-settings__dialog bv-dialog${isReactor ? "" : " device-settings__dialog--compact"}`}
        ref={fitRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("deviceSettings.aria")}
      >
        <form className="device-settings__form" onSubmit={onSubmit}>
          <div className="device-settings__head">
            <div className="device-settings__head-left">
              <div>
                <p className="device-settings__eyebrow">
                  {t("deviceSettings.eyebrow")}
                </p>
                <h2 className="device-settings__title">{headerTitle}</h2>
              </div>
            </div>
            <button
              type="button"
              className="device-settings__close"
              onClick={onClose}
              aria-label={t("common.close")}
            >
              ×
            </button>
          </div>

          <div
            className={`device-settings__body${isReactor ? "" : " device-settings__body--single"}`}
          >
            <div className="device-settings__col">
              <section
                className="device-settings__section"
                data-opi="unit-settings-tag"
              >
                <div className="device-settings__tag-top">
                  <div className="device-settings__tag-top-left">
                    <p className="device-settings__label">
                      {t("tagging.previewLabel")}
                    </p>
                    <div
                      className="device-settings__presets"
                      role="group"
                      aria-label={t("tagging.classPresets")}
                    >
                      {tagPresets.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          className={`device-settings__preset${tagType.toUpperCase() === preset ? " is-active" : ""}`}
                          disabled={!canRename || busy}
                          onClick={() => onSelectPreset(preset)}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>
                  <span
                    className={`device-settings__tag-plate${duplicateOwner ? " is-conflict" : ""}`}
                  >
                    {fullTag || "—"}
                  </span>
                </div>

                <div className="device-settings__tag-grid">
                  <label className="device-settings__tag-field">
                    <span>{t("tagging.area")}</span>
                    <input
                      className="device-settings__input device-settings__input--mono"
                      value={area}
                      placeholder="100"
                      maxLength={8}
                      disabled={!canRename || busy}
                      onChange={(e) => setArea(e.target.value.toUpperCase())}
                    />
                  </label>
                  <label className="device-settings__tag-field">
                    <span>{t("tagging.type")}</span>
                    <input
                      className="device-settings__input device-settings__input--mono"
                      value={tagType}
                      maxLength={8}
                      required
                      disabled={!canRename || busy}
                      onChange={(e) => setTagType(e.target.value.toUpperCase())}
                    />
                  </label>
                  <label className="device-settings__tag-field">
                    <span>{t("tagging.number")}</span>
                    <input
                      ref={numberInputRef}
                      className="device-settings__input device-settings__input--mono"
                      value={tagNumber}
                      maxLength={8}
                      required
                      disabled={!canRename || busy}
                      onChange={(e) => {
                        setTagNumber(e.target.value.toUpperCase());
                        setAutoNumbered(false);
                      }}
                    />
                  </label>
                  <label className="device-settings__tag-field">
                    <span>{t("tagging.suffix")}</span>
                    <input
                      className="device-settings__input device-settings__input--mono"
                      value={suffix}
                      placeholder="A"
                      maxLength={4}
                      disabled={!canRename || busy}
                      onChange={(e) => setSuffix(e.target.value.toUpperCase())}
                    />
                  </label>
                </div>

                {isReactor ? (
                  <div className="device-settings__service-vol-row">
                    <label className="device-settings__tag-service">
                      <span>{t("tagging.service")}</span>
                      <input
                        className="device-settings__input"
                        value={service}
                        placeholder={t("tagging.servicePlaceholder")}
                        maxLength={64}
                        disabled={!canRename || busy}
                        onChange={(e) => setService(e.target.value)}
                      />
                    </label>

                    <div className="device-settings__volume-field">
                      <div className="device-settings__volume-head">
                        <label htmlFor="geo-volume">
                          {t("deviceSettings.volume")}
                        </label>
                        <div
                          className="device-settings__unit-toggle"
                          role="group"
                        >
                          <button
                            type="button"
                            className={
                              activeUnit === "L" ? "is-active" : undefined
                            }
                            disabled={!canRename || busy}
                            onClick={() => setVolumeUnit("L")}
                          >
                            L
                          </button>
                          <button
                            type="button"
                            className={
                              activeUnit === "m3" ? "is-active" : undefined
                            }
                            disabled={!canRename || busy}
                            onClick={() => setVolumeUnit("m3")}
                          >
                            m³
                          </button>
                        </div>
                      </div>
                      <input
                        id="geo-volume"
                        className="device-settings__input"
                        type="text"
                        inputMode="decimal"
                        value={volumeText}
                        placeholder={volumePlaceholder}
                        disabled={!canRename || busy}
                        onChange={(event) =>
                          onVolumeTextChange(event.target.value)
                        }
                      />
                    </div>
                  </div>
                ) : (
                  <label className="device-settings__tag-service device-settings__tag-service--standalone">
                    <span>{t("tagging.service")}</span>
                    <input
                      className="device-settings__input"
                      value={service}
                      placeholder={t("tagging.servicePlaceholder")}
                      maxLength={64}
                      disabled={!canRename || busy}
                      onChange={(e) => setService(e.target.value)}
                    />
                  </label>
                )}

                {duplicateOwner ? (
                  <div className="device-settings__tag-warn">
                    <span>
                      {t("tagging.duplicateWarning", {
                        tag: fullTag,
                        owner: duplicateOwner.name,
                      })}
                    </span>
                    <button
                      type="button"
                      className="device-settings__tag-fix"
                      onClick={() => {
                        setTagNumber(suggestedNextNumber);
                        setSuffix("");
                        setAutoNumbered(true);
                      }}
                    >
                      {t("tagging.useNextTag", { tag: suggestedNextFull })}
                    </button>
                  </div>
                ) : null}
              </section>

              {isInlineSensor ? (
                <section
                  className="device-settings__section"
                  data-opi="unit-settings-sensor"
                >
                  <p className="device-settings__label">
                    {t("piping.sensorsSection")}
                  </p>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 14,
                    }}
                  >
                    <div style={{ flexShrink: 0 }}>
                      <PipeSensorLibraryPreview
                        sensorKind={inlineSensorKind}
                        height={64}
                      />
                    </div>
                    <select
                      className="device-settings__input"
                      value={inlineSensorKind}
                      disabled={!canRename || busy}
                      onChange={(e) => {
                        const nextKind = e.target.value as PortSensorKind;
                        setInlineSensorKind(nextKind);
                        if (autoNumbered) {
                          const nextCode = defaultTagTypeForDevice({
                            ...device,
                            config: {
                              ...device.config,
                              kind: "sensor",
                              sensorKind: nextKind,
                            },
                          });
                          setTagType(nextCode);
                          setTagNumber(
                            nextAvailableTagNumber(
                              plantDevices,
                              nextCode,
                              area,
                              device.id
                            )
                          );
                        }
                      }}
                    >
                      {PORT_SENSOR_ITEMS.map((item) => (
                        <option key={item.kind} value={item.kind}>
                          {t(item.labelKey)} ({item.short})
                        </option>
                      ))}
                    </select>
                  </div>
                </section>
              ) : null}

              {isProcessVessel ? (
                <section
                  className="device-settings__section"
                  data-opi="unit-settings-shape"
                >
                  <p className="device-settings__label">
                    {t(
                      pvConfig.kind === "clarifier"
                        ? "processVessel.clarifierTypeTitle"
                        : "processVessel.tankTypeTitle"
                    )}
                  </p>
                  <div className="device-settings__chip-group">
                    {pvConfig.kind === "storage_tank"
                      ? STORAGE_TANK_VARIANTS.map((v) => (
                          <button
                            key={v}
                            type="button"
                            title={t(STORAGE_VARIANT_META[v].hintKey)}
                            className={`device-settings__chip${pvConfig.storage_variant === v ? " is-active" : ""}`}
                            disabled={!canRename || busy}
                            onClick={() =>
                              setPvConfig((prev) => ({
                                ...prev,
                                storage_variant: v,
                              }))
                            }
                          >
                            {t(STORAGE_VARIANT_META[v].labelKey)}
                          </button>
                        ))
                      : CLARIFIER_VARIANTS.map((v) => (
                          <button
                            key={v}
                            type="button"
                            title={t(CLARIFIER_VARIANT_META[v].hintKey)}
                            className={`device-settings__chip${pvConfig.clarifier_variant === v ? " is-active" : ""}`}
                            disabled={!canRename || busy}
                            onClick={() => {
                              setHighlightedEquipKey(null);
                              setPvConfig((prev) => applyClarifierVariant(prev, v));
                            }}
                          >
                            {t(CLARIFIER_VARIANT_META[v].labelKey)}
                          </button>
                        ))}
                  </div>
                </section>
              ) : null}
              {isProcessVessel && pvConfig.kind === "clarifier" ? (
                <div className="device-settings__pmr-row">
                  <section className="device-settings__section">
                    <p className="device-settings__label">
                      {t("processVessel.coagulantTitle")}
                    </p>
                    <div className="device-settings__chip-group">
                      {CLARIFIER_COAGULANT_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          title={t(opt.hintKey)}
                          className={`device-settings__chip${pvConfig.coagulant_mode === opt.id ? " is-active" : ""}`}
                          disabled={!canRename || busy}
                          onClick={() =>
                            setPvConfig((prev) => {
                              const dosing = opt.id !== "none";
                              return {
                                ...prev,
                                coagulant_mode: opt.id,
                                clarifier_equipment: {
                                  ...prev.clarifier_equipment,
                                  coagulant_dosing: dosing,
                                },
                                ports: syncDosePortInVesselPorts(prev.ports, dosing),
                              };
                            })
                          }
                        >
                          {t(opt.labelKey)}
                        </button>
                      ))}
                    </div>
                  </section>
                  {pvConfig.clarifier_equipment.effluent_launder ? (
                    <section className="device-settings__section">
                      <p className="device-settings__label">
                        {t("processVessel.weirTitle")}
                      </p>
                      <div className="device-settings__chip-group">
                        {CLARIFIER_WEIR_OPTIONS.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            className={`device-settings__chip${pvConfig.weir_style === opt.id ? " is-active" : ""}`}
                            disabled={!canRename || busy}
                            onClick={() =>
                              setPvConfig((prev) => ({ ...prev, weir_style: opt.id }))
                            }
                          >
                            {t(opt.labelKey)}
                          </button>
                        ))}
                      </div>
                    </section>
                  ) : null}
                </div>
              ) : null}
              {isBioreactor ? (
                <section
                  className="device-settings__section"
                  data-opi="unit-settings-shape"
                >
                  <p className="device-settings__label">
                    {t("vesselShape.title")}
                  </p>
                  <div className="device-settings__chip-group">
                    {VESSEL_SHAPE_OPTIONS.map((shapeId) => (
                      <button
                        key={shapeId}
                        type="button"
                        className={`device-settings__chip${config.vessel_shape === shapeId ? " is-active" : ""}`}
                        disabled={!canRename || busy}
                        onClick={() =>
                          setConfig((prev) => ({
                            ...prev,
                            vessel_shape: shapeId as VesselShapeId,
                          }))
                        }
                      >
                        {t(vesselShapePreset(shapeId).labelKey)}
                      </button>
                    ))}
                  </div>
                </section>
              ) : null}

              {isMembraneReactor ? (
                <>
                  <section
                    className="device-settings__section"
                    data-opi="unit-settings-shape"
                  >
                    <p className="device-settings__label">
                      {t("pmr.architectureTitle")}
                    </p>
                    <div className="device-settings__chip-group">
                      {MEMBRANE_ARCHITECTURE_OPTIONS.map((archId) => (
                        <button
                          key={archId}
                          type="button"
                          className={`device-settings__chip${pmrConfig.architecture === archId ? " is-active" : ""}`}
                          disabled={!canRename || busy}
                          onClick={() => {
                            setHighlightedEquipKey(null);
                            setSuppressedGhostKey(null);
                            setPmrConfig((prev) => ({
                              ...prev,
                              architecture: archId as MembraneArchitecture,
                            }));
                          }}
                        >
                          {t(MEMBRANE_ARCHITECTURE_PRESETS[archId].labelKey)}
                        </button>
                      ))}
                    </div>
                  </section>

                  <div className="device-settings__pmr-row">
                    <section className="device-settings__section">
                      <p className="device-settings__label">
                        {t("pmr.catalystTitle")}
                      </p>
                      <div className="device-settings__chip-group">
                        {CATALYST_MODE_OPTIONS.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            className={`device-settings__chip${pmrConfig.catalyst_mode === opt.id ? " is-active" : ""}`}
                            disabled={!canRename || busy}
                            onClick={() =>
                              setPmrConfig((prev) => ({
                                ...prev,
                                catalyst_mode: opt.id as CatalystMode,
                              }))
                            }
                          >
                            {t(opt.labelKey)}
                          </button>
                        ))}
                      </div>
                    </section>

                    <section className="device-settings__section">
                      <p className="device-settings__label">
                        {t("pmr.uvPlacementTitle")}
                      </p>
                      <div className="device-settings__chip-group">
                        {UV_PLACEMENT_OPTIONS.map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            className={`device-settings__chip${pmrConfig.uv_placement === opt.id ? " is-active" : ""}`}
                            disabled={!canRename || busy}
                            onClick={() =>
                              setPmrConfig((prev) => ({
                                ...prev,
                                uv_placement: opt.id as UvSourcePlacement,
                                equipment: {
                                  ...prev.equipment,
                                  uv_lamp: opt.id !== "none",
                                },
                              }))
                            }
                          >
                            {t(opt.labelKey)}
                          </button>
                        ))}
                      </div>
                    </section>
                  </div>
                </>
              ) : null}

              {isProcessVessel ? (
                <>
                  <section
                    className="device-settings__section device-settings__equip-section"
                    data-opi="unit-settings-equipment"
                  >
                    <p className="device-settings__label">
                      {t("equipment.title")}
                    </p>
                    {pvConfig.kind === "clarifier" ? (
                      <EquipmentChecklist<ClarifierEquipment>
                        value={pvConfig.clarifier_equipment}
                        options={CLARIFIER_EQUIPMENT_OPTIONS}
                        onChange={(eq) => setPvEquipment(eq)}
                        highlightedKey={highlightedEquipKey}
                        onHoverKey={handleHoverEquipKey}
                        disabled={!canRename || busy}
                      />
                    ) : (
                      <EquipmentChecklist<StorageTankEquipment>
                        value={pvConfig.storage_equipment}
                        options={STORAGE_EQUIPMENT_OPTIONS}
                        onChange={(eq) => setPvEquipment(eq)}
                        highlightedKey={highlightedEquipKey}
                        onHoverKey={handleHoverEquipKey}
                        disabled={!canRename || busy}
                      />
                    )}
                  </section>
                  <section
                    className="device-settings__section"
                    data-opi="unit-settings-ports"
                  >
                    <PortsEditor
                      value={pvConfig.ports}
                      title={
                        pvConfig.kind === "clarifier"
                          ? t("processVessel.bridgeNozzles")
                          : t("processVessel.sensorSlots")
                      }
                      min={
                        pvConfig.kind === "storage_tank"
                          ? STORAGE_PORT_MIN
                          : undefined
                      }
                      max={
                        pvConfig.kind === "storage_tank"
                          ? STORAGE_PORT_MAX
                          : undefined
                      }
                      allowDose={pvConfig.kind === "clarifier"}
                      onChange={setPvPorts}
                      activePort={activePort}
                      onActivePort={setActivePort}
                      disabled={!canRename || busy}
                    />
                  </section>
                  <section
                    className="device-settings__section"
                    data-opi="unit-settings-piping"
                  >
                    <ReactorPipingFields
                      value={pvConfig.piping}
                      onChange={(piping) =>
                        setPvConfig((prev) => ({
                          ...prev,
                          piping: { ...prev.piping, ...piping },
                        }))
                      }
                      showPermeate={pvConfig.kind === "clarifier"}
                      labels={
                        pvConfig.kind === "clarifier"
                          ? {
                              inlet: t("processVessel.feedInlet"),
                              outlet: t("processVessel.sludgeOutlet"),
                              permeate: t("processVessel.effluentOutlet"),
                            }
                          : undefined
                      }
                      disabled={!canRename || busy}
                      compact
                    />
                  </section>
                </>
              ) : isReactor ? (
                <>
                  <section
                    className="device-settings__section device-settings__equip-section"
                    data-opi="unit-settings-equipment"
                  >
                    <p className="device-settings__label">
                      {t("equipment.title")}
                    </p>
                    {isMembraneReactor ? (
                      <EquipmentChecklist
                        value={pmrConfig.equipment}
                        options={pmrEquipOptions}
                        onChange={setPmrEquipment}
                        highlightedKey={highlightedEquipKey}
                        onHoverKey={handleHoverEquipKey}
                        disabled={!canRename || busy}
                      />
                    ) : (
                      <EquipmentChecklist
                        value={config.equipment}
                        onChange={setEquipment}
                        highlightedKey={highlightedEquipKey}
                        onHoverKey={handleHoverEquipKey}
                        disabled={!canRename || busy}
                      />
                    )}
                  </section>

              {isBioreactor ? (
                    <section
                      className="device-settings__section"
                      data-opi="unit-settings-ports"
                    >
                      <PortsEditor
                        value={config.ports}
                        onChange={(ports) => setConfig((prev) => ({ ...prev, ports }))}
                        activePort={activePort}
                        onActivePort={setActivePort}
                        disabled={!canRename || busy}
                      />
                    </section>
                  ) : null}
                  <section
                    className="device-settings__section"
                    data-opi="unit-settings-piping"
                  >
                    <ReactorPipingFields
                      value={isMembraneReactor ? pmrConfig.piping : config.piping}
                      onChange={setPiping}
                      isMembraneReactor={isMembraneReactor}
                      showPermeate={
                        isMembraneReactor &&
                        MEMBRANE_ARCHITECTURE_PRESETS[pmrConfig.architecture]
                          .hasInternalMembrane
                      }
                      disabled={!canRename || busy}
                      compact
                    />
                  </section>
                </>
              ) : null}
            </div>

            {isProcessVessel ? (
              <div className="device-settings__col device-settings__col--preview">
                <ProcessVesselSetupPreview
                  config={pvConfig}
                  options={
                    pvConfig.kind === "clarifier"
                      ? CLARIFIER_EQUIPMENT_OPTIONS
                      : STORAGE_EQUIPMENT_OPTIONS
                  }
                  highlightedKey={highlightedEquipKey}
                  suppressedGhostKey={suppressedGhostKey}
                  onHoverKey={handleHoverEquipKey}
                  onToggleKey={togglePreviewEquipKey}
                  activePort={activePort}
                  onPortClick={canRename && !busy ? setActivePort : undefined}
                  disabled={!canRename || busy}
                />
              </div>
            ) : isReactor ? (
              <div className="device-settings__col device-settings__col--preview">
                <ReactorSetupPreview
                  deviceType={
                    isMembraneReactor ? "membrane_bioreactor" : "bioreactor"
                  }
                  bioreactorConfig={config}
                  pmrConfig={pmrConfig}
                  options={previewOptions}
                  highlightedKey={highlightedEquipKey}
                  suppressedGhostKey={suppressedGhostKey}
                  onHoverKey={handleHoverEquipKey}
                  onToggleKey={togglePreviewEquipKey}
                  activePort={activePort}
                  onPortClick={setActivePort}
                  disabled={!canRename || busy}
                />
              </div>
            ) : null}
          </div>

          {foot}
        </form>
      </div>
      <QrLabelModal
        open={qrOpen}
        items={[
          {
            deviceId: device.id,
            tag: fullTag || device.name,
            title: service.trim() || device.name,
            subtitle: headerTitle,
            plantName: plants.find((p) => p.id === device.plant_id)?.name,
            target: "controls",
          },
        ]}
        sheetStem={fullTag || device.name}
        onClose={() => setQrOpen(false)}
      />
    </div>,
    document.body
  );
}

export default DeviceSettingsPanel;
