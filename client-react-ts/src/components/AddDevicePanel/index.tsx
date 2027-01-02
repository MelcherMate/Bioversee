import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  defaultBioreactorConfig,
  EQUIPMENT_OPTIONS,
  formatVolume,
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
import { DEVICE_TYPE_META } from "../../lib/deviceIcons";
import {
  createMyDevice,
  updateMyDeviceConfig,
  type AccessibleDevice,
  type DeviceType,
} from "../../lib/devices";
import {
  CATALYST_MODE_OPTIONS,
  defaultMembraneReactorConfig,
  MEMBRANE_ARCHITECTURE_OPTIONS,
  MEMBRANE_ARCHITECTURE_PRESETS,
  toMembraneReactorConfigPatch,
  UV_PLACEMENT_OPTIONS,
  type CatalystMode,
  type MembraneArchitecture,
  type MembraneReactorConfig,
  type MembraneReactorEquipment,
  type UvSourcePlacement,
} from "../../lib/membraneReactorConfig";
import { useOptionalPlantContext } from "../../lib/PlantContext";
import {
  applyPlantSettingsToBioreactor,
  applyPlantSettingsToMembraneReactor,
} from "../../lib/plantSettings";
import {
  composePlantTag,
  defaultTagTypeForDevice,
  findDuplicateTagOwner,
  nextAvailableTagNumber,
  tagTypePresetsForDevice,
  toPlantTagPatch,
  type PlantDeviceTag,
} from "../../lib/plantTags";
import { useDialogFit } from "../../lib/useDialogFit";
import EquipmentChecklist, {
  type EquipmentChecklistOption,
} from "../EquipmentChecklist";
import MembraneLibraryPreview from "../membrane-bioreactor/MembraneLibraryPreview";
import PortsEditor from "../PortsEditor";
import ReactorPipingFields from "../ReactorPipingFields";
import ReactorSetupPreview from "../ReactorSetupPreview";
import {
  applyMembraneEquipmentUpdate,
  membraneEquipmentOptionsForArch,
} from "../ReactorSetupPreview/membraneEquipment";
import BioreactorLibraryPreview from "../VesselShapeSkeleton/BioreactorLibraryPreview";
import "./AddDevicePanel.css";

type CreatableReactorType = "bioreactor" | "membrane_bioreactor";

type AddDevicePanelProps = {
  open: boolean;
  onClose: () => void;
  onCreated: (deviceId: string, type: DeviceType) => void;
  defaultType?: DeviceType;
  /** Plant to attach the new device to (active plant). */
  plantId?: string | null;
  /** Existing devices in the active plant for auto-incrementing & checking tag duplicates. */
  plantDevices?: AccessibleDevice[];
  /** Prefill vessel shape (e.g. from the Blueprint device library). */
  initialVesselShape?: VesselShapeId;
  /** Prefill membrane architecture (e.g. from the Blueprint device library). */
  initialMembraneArchitecture?: MembraneArchitecture;
};

function AddDevicePanel({
  open,
  onClose,
  onCreated,
  defaultType,
  plantId,
  plantDevices = [],
  initialVesselShape,
  initialMembraneArchitecture,
}: AddDevicePanelProps) {
  const { t } = useTranslation();
  const plantCtx = useOptionalPlantContext();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const fitRef = useDialogFit({ enabled: open, ref: dialogRef });
  const numberInputRef = useRef<HTMLInputElement | null>(null);

  const isFromLibraryDrop = Boolean(
    initialVesselShape || initialMembraneArchitecture,
  );

  const [deviceType, setDeviceType] =
    useState<CreatableReactorType>("bioreactor");
  const [area, setArea] = useState("");
  const [tagType, setTagType] = useState("BR");
  const [tagNumber, setTagNumber] = useState("101");
  const [suffix, setSuffix] = useState("");
  const [service, setService] = useState("");
  const [autoNumbered, setAutoNumbered] = useState(true);

  const [config, setConfig] = useState<BioreactorConfig>(() =>
    defaultBioreactorConfig(),
  );
  const [pmrConfig, setPmrConfig] = useState<MembraneReactorConfig>(() =>
    defaultMembraneReactorConfig(),
  );
  const [volumeText, setVolumeText] = useState("");
  const [highlightedEquipKey, setHighlightedEquipKey] = useState<string | null>(
    null,
  );
  const [activePort, setActivePort] = useState<number | null>(null);
  const [suppressedGhostKey, setSuppressedGhostKey] = useState<string | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The plant's device list is a new array on most parent renders; reading it
  // through a ref keeps the reset below from wiping the form while it is open.
  const plantDevicesRef = useRef(plantDevices);
  plantDevicesRef.current = plantDevices;

  const plantSettings =
    plantCtx?.plants.find((p) => p.id === plantId)?.settings ??
    plantCtx?.activePlant?.settings ??
    null;
  const plantSettingsRef = useRef(plantSettings);
  plantSettingsRef.current = plantSettings;

  // Reset the form only when the panel opens (or the dropped preset changes).
  useEffect(() => {
    if (!open) return;
    const resolvedType: CreatableReactorType =
      initialMembraneArchitecture || defaultType === "membrane_bioreactor"
        ? "membrane_bioreactor"
        : "bioreactor";
    setDeviceType(resolvedType);

    const activeSettings = plantSettingsRef.current;
    const defaultArea = activeSettings?.areaCode ?? "";
    const defCode = defaultTagTypeForDevice({ type: resolvedType });
    const nextNum = nextAvailableTagNumber(
      plantDevicesRef.current,
      defCode,
      defaultArea,
    );
    setArea(defaultArea);
    setTagType(defCode);
    setTagNumber(nextNum);
    setSuffix("");
    setService("");
    setAutoNumbered(true);

    const nextBio = applyPlantSettingsToBioreactor(
      defaultBioreactorConfig(),
      activeSettings,
    );
    if (initialVesselShape) {
      nextBio.vessel_shape = initialVesselShape;
    }
    setConfig(nextBio);

    const nextPmr = applyPlantSettingsToMembraneReactor(
      defaultMembraneReactorConfig(
        initialMembraneArchitecture ?? "submerged_hollow_fiber",
      ),
      activeSettings,
    );
    setPmrConfig(nextPmr);

    const seedCfg = resolvedType === "membrane_bioreactor" ? nextPmr : nextBio;
    setVolumeText(
      seedCfg.volume_m3 != null
        ? String(
            Number(
              formatVolume(
                seedCfg.volume_m3,
                seedCfg.volume_unit,
              ).toPrecision(4),
            ),
          )
        : "",
    );
    setHighlightedEquipKey(null);
    setSuppressedGhostKey(null);
    setError(null);
  }, [open, defaultType, initialVesselShape, initialMembraneArchitecture]);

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

  const switchDeviceType = (nextType: CreatableReactorType) => {
    setDeviceType(nextType);
    setHighlightedEquipKey(null);
    setSuppressedGhostKey(null);
    const defCode = defaultTagTypeForDevice({ type: nextType });
    setTagType(defCode);
    if (autoNumbered) {
      setTagNumber(nextAvailableTagNumber(plantDevices, defCode, area));
    }
    if (nextType === "membrane_bioreactor" && pmrConfig.volume_m3 != null) {
      setVolumeText(
        String(
          Number(
            formatVolume(
              pmrConfig.volume_m3,
              pmrConfig.volume_unit,
            ).toPrecision(4),
          ),
        ),
      );
    } else if (nextType === "bioreactor") {
      setVolumeText(
        config.volume_m3 == null
          ? ""
          : String(
              Number(
                formatVolume(config.volume_m3, config.volume_unit).toPrecision(
                  4,
                ),
              ),
            ),
      );
    }
  };

  const fullTag = useMemo(
    () =>
      composePlantTag({
        area,
        type: tagType,
        number: tagNumber,
        suffix,
      }),
    [area, tagType, tagNumber, suffix],
  );

  const duplicateOwner = useMemo(
    () => (fullTag ? findDuplicateTagOwner(plantDevices, fullTag) : null),
    [plantDevices, fullTag],
  );

  const suggestedNextNumber = useMemo(
    () => nextAvailableTagNumber(plantDevices, tagType, area),
    [plantDevices, tagType, area],
  );

  const suggestedNextFull = useMemo(
    () =>
      composePlantTag({
        area,
        type: tagType,
        number: suggestedNextNumber,
        suffix: "",
      }),
    [area, tagType, suggestedNextNumber],
  );

  const activeVolumeUnit =
    deviceType === "membrane_bioreactor"
      ? pmrConfig.volume_unit
      : config.volume_unit;

  const setVolumeUnit = (unit: VolumeUnit) => {
    setVolumeText("");
    if (deviceType === "membrane_bioreactor") {
      setPmrConfig((prev) => ({ ...prev, volume_unit: unit, volume_m3: null }));
    } else {
      setConfig((prev) => ({ ...prev, volume_unit: unit, volume_m3: null }));
    }
  };

  const onVolumeTextChange = (raw: string) => {
    const cleaned = raw.replace(/[^\d.,]/g, "").replace(",", ".");
    setVolumeText(raw);
    if (!cleaned.trim()) {
      if (deviceType === "membrane_bioreactor") {
        setPmrConfig((prev) => ({ ...prev, volume_m3: null }));
      } else {
        setConfig((prev) => ({ ...prev, volume_m3: null }));
      }
      return;
    }
    const n = Number(cleaned);
    if (!Number.isFinite(n)) return;
    if (deviceType === "membrane_bioreactor") {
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

  const setVesselShape = (vessel_shape: VesselShapeId) => {
    setConfig((prev) => ({ ...prev, vessel_shape }));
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

  const setPiping = (piping: BioreactorPiping) => {
    if (deviceType === "membrane_bioreactor") {
      setPmrConfig((prev) => ({ ...prev, piping }));
    } else {
      setConfig((prev) => ({ ...prev, piping }));
    }
  };

  const setMembraneArch = (architecture: MembraneArchitecture) => {
    const nextDefaults = defaultMembraneReactorConfig(architecture);
    setHighlightedEquipKey(null);
    setSuppressedGhostKey(null);
    setPmrConfig((prev) => ({
      ...prev,
      architecture,
      catalyst_mode: nextDefaults.catalyst_mode,
      uv_placement: nextDefaults.uv_placement,
      equipment: nextDefaults.equipment,
    }));
  };

  const setCatalystMode = (catalyst_mode: CatalystMode) => {
    setPmrConfig((prev) => ({ ...prev, catalyst_mode }));
  };

  const setUvPlacement = (uv_placement: UvSourcePlacement) => {
    setPmrConfig((prev) => ({
      ...prev,
      uv_placement,
      equipment: {
        ...prev.equipment,
        uv_lamp: uv_placement !== "none",
      },
    }));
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

  const togglePreviewEquipKey = (key: string) => {
    if (deviceType === "membrane_bioreactor") {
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
        }),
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
      setTagNumber(nextAvailableTagNumber(plantDevices, preset, area));
    }
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (
      busy ||
      !fullTag ||
      !tagType.trim() ||
      !tagNumber.trim() ||
      duplicateOwner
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
      const deviceId = await createMyDevice({
        type: deviceType,
        name: fullTag,
        plantId: plantId ?? null,
      });
      const basePatch =
        deviceType === "membrane_bioreactor"
          ? toMembraneReactorConfigPatch(pmrConfig)
          : toBioreactorConfigPatch(config);
      await updateMyDeviceConfig(deviceId, {
        ...basePatch,
        ...toPlantTagPatch(nextTag),
      });
      onCreated(deviceId, deviceType);
      onClose();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t("addDevice.couldNotCreate"),
      );
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;

  const tagPresets = tagTypePresetsForDevice({ type: deviceType });
  const volumePlaceholder =
    activeVolumeUnit === "L"
      ? t("deviceSettings.volumePlaceholderL")
      : t("deviceSettings.volumePlaceholderM3");

  const droppedTitle =
    deviceType === "membrane_bioreactor"
      ? t(MEMBRANE_ARCHITECTURE_PRESETS[pmrConfig.architecture].labelKey)
      : `${t(DEVICE_TYPE_META.bioreactor.labelKey)} · ${t(
          vesselShapePreset(config.vessel_shape).labelKey,
        )}`;

  const pmrEquipOptions = membraneEquipmentOptionsForArch(
    pmrConfig.architecture,
  );
  const previewOptions: EquipmentChecklistOption[] =
    deviceType === "membrane_bioreactor" ? pmrEquipOptions : EQUIPMENT_OPTIONS;

  return createPortal(
    <div className="add-device" role="presentation">
      <button
        type="button"
        className="add-device__backdrop bv-backdrop"
        aria-label={t("common.close")}
        onClick={onClose}
      />
      <div
        className="add-device__dialog bv-dialog"
        ref={fitRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("nav.addDevice")}
      >
        <form className="add-device__form" onSubmit={onSubmit}>
          {/* Header */}
          <div className="add-device__head">
            <div className="add-device__head-left">
              <div>
                <p className="add-device__eyebrow">{t("addDevice.eyebrow")}</p>
                <h2 className="add-device__title">
                  {isFromLibraryDrop ? droppedTitle : t("addDevice.title")}
                </h2>
              </div>
              {!isFromLibraryDrop ? (
                <div
                  className="add-device__type-tabs"
                  role="group"
                  aria-label={t("addDevice.type")}
                >
                  <button
                    type="button"
                    className={`add-device__type-tab${deviceType === "bioreactor" ? " is-active" : ""}`}
                    disabled={busy}
                    onClick={() => switchDeviceType("bioreactor")}
                  >
                    {t(DEVICE_TYPE_META.bioreactor.labelKey)}
                  </button>
                  <button
                    type="button"
                    className={`add-device__type-tab${deviceType === "membrane_bioreactor" ? " is-active" : ""}`}
                    disabled={busy}
                    onClick={() => switchDeviceType("membrane_bioreactor")}
                  >
                    {t(DEVICE_TYPE_META.membrane_bioreactor.labelKey)}
                  </button>
                </div>
              ) : null}
            </div>
            <button
              type="button"
              className="add-device__close"
              onClick={onClose}
              aria-label={t("common.close")}
            >
              ×
            </button>
          </div>

          {/* Side-by-side workspace: Setup controls on left, live interactive reactor preview on right */}
          <div className="add-device__body">
            <div className="add-device__col">
              <section className="add-device__section">
                <div className="add-device__tag-top">
                  <div className="add-device__tag-top-left">
                    <p className="add-device__label">
                      {t("tagging.previewLabel")}
                    </p>
                    <div
                      className="add-device__presets"
                      role="group"
                      aria-label={t("tagging.classPresets")}
                    >
                      {tagPresets.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          className={`add-device__preset${tagType.toUpperCase() === preset ? " is-active" : ""}`}
                          disabled={busy}
                          onClick={() => onSelectPreset(preset)}
                        >
                          {preset}
                        </button>
                      ))}
                    </div>
                  </div>
                  <span
                    className={`add-device__tag-plate${duplicateOwner ? " is-conflict" : ""}`}
                  >
                    {fullTag || "—"}
                  </span>
                </div>

                <div className="add-device__tag-grid">
                  <label className="add-device__tag-field">
                    <span>{t("tagging.area")}</span>
                    <input
                      className="add-device__input add-device__input--mono"
                      value={area}
                      placeholder="100"
                      maxLength={8}
                      disabled={busy}
                      onChange={(e) => setArea(e.target.value.toUpperCase())}
                    />
                  </label>
                  <label className="add-device__tag-field">
                    <span>{t("tagging.type")}</span>
                    <input
                      className="add-device__input add-device__input--mono"
                      value={tagType}
                      maxLength={8}
                      required
                      disabled={busy}
                      onChange={(e) => setTagType(e.target.value.toUpperCase())}
                    />
                  </label>
                  <label className="add-device__tag-field">
                    <span>{t("tagging.number")}</span>
                    <input
                      ref={numberInputRef}
                      className="add-device__input add-device__input--mono"
                      value={tagNumber}
                      maxLength={8}
                      required
                      disabled={busy}
                      onChange={(e) => {
                        setTagNumber(e.target.value.toUpperCase());
                        setAutoNumbered(false);
                      }}
                    />
                  </label>
                  <label className="add-device__tag-field">
                    <span>{t("tagging.suffix")}</span>
                    <input
                      className="add-device__input add-device__input--mono"
                      value={suffix}
                      placeholder="A"
                      maxLength={4}
                      disabled={busy}
                      onChange={(e) => setSuffix(e.target.value.toUpperCase())}
                    />
                  </label>
                </div>

                <div className="add-device__service-vol-row">
                  <label className="add-device__tag-service">
                    <span>{t("tagging.service")}</span>
                    <input
                      className="add-device__input"
                      value={service}
                      placeholder={t("tagging.servicePlaceholder")}
                      maxLength={64}
                      disabled={busy}
                      onChange={(e) => setService(e.target.value)}
                    />
                  </label>

                  <div className="add-device__volume-field">
                    <div className="add-device__volume-head">
                      <label htmlFor="add-geo-volume">
                        {t("deviceSettings.volume")}
                      </label>
                      <div className="add-device__unit-toggle" role="group">
                        <button
                          type="button"
                          className={
                            activeVolumeUnit === "L" ? "is-active" : undefined
                          }
                          disabled={busy}
                          onClick={() => setVolumeUnit("L")}
                        >
                          L
                        </button>
                        <button
                          type="button"
                          className={
                            activeVolumeUnit === "m3" ? "is-active" : undefined
                          }
                          disabled={busy}
                          onClick={() => setVolumeUnit("m3")}
                        >
                          m³
                        </button>
                      </div>
                    </div>
                    <input
                      id="add-geo-volume"
                      className="add-device__input"
                      type="text"
                      inputMode="decimal"
                      value={volumeText}
                      placeholder={volumePlaceholder}
                      disabled={busy}
                      onChange={(event) =>
                        onVolumeTextChange(event.target.value)
                      }
                    />
                  </div>
                </div>

                {duplicateOwner ? (
                  <div className="add-device__tag-warn">
                    <span>
                      {t("tagging.duplicateWarning", {
                        tag: fullTag,
                        owner: duplicateOwner.name,
                      })}
                    </span>
                    <button
                      type="button"
                      className="add-device__tag-fix"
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

              {!isFromLibraryDrop ? (
                <section className="add-device__section">
                  {deviceType === "bioreactor" ? (
                    <>
                      <p
                        className="add-device__label"
                        id="add-vessel-shape-label"
                      >
                        {t("vesselShape.title")}
                      </p>
                      <div
                        className="add-device__shapes add-device__shapes--2"
                        role="radiogroup"
                        aria-labelledby="add-vessel-shape-label"
                      >
                        {VESSEL_SHAPE_OPTIONS.map((shapeId) => {
                          const preset = vesselShapePreset(shapeId);
                          const active = config.vessel_shape === shapeId;
                          return (
                            <button
                              key={shapeId}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              className={`add-device__shape-btn${active ? " is-active" : ""}`}
                              disabled={busy}
                              onClick={() => setVesselShape(shapeId)}
                            >
                              <BioreactorLibraryPreview
                                shape={shapeId}
                                height={56}
                              />
                              <span className="add-device__shape-name">
                                {t(preset.labelKey)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </>
                  ) : (
                    <>
                      <p className="add-device__label" id="add-pmr-arch-label">
                        {t("pmr.architectureTitle")}
                      </p>
                      <div
                        className="add-device__shapes"
                        role="radiogroup"
                        aria-labelledby="add-pmr-arch-label"
                      >
                        {MEMBRANE_ARCHITECTURE_OPTIONS.map((archId) => {
                          const preset = MEMBRANE_ARCHITECTURE_PRESETS[archId];
                          const active = pmrConfig.architecture === archId;
                          return (
                            <button
                              key={archId}
                              type="button"
                              role="radio"
                              aria-checked={active}
                              className={`add-device__shape-btn${active ? " is-active" : ""}`}
                              disabled={busy}
                              onClick={() => setMembraneArch(archId)}
                            >
                              <MembraneLibraryPreview
                                architecture={archId}
                                height={56}
                              />
                              <span className="add-device__shape-name">
                                {t(preset.labelKey)}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}
                </section>
              ) : null}

              {deviceType === "membrane_bioreactor" ? (
                <div className="add-device__pmr-row">
                  <section className="add-device__section">
                    <p className="add-device__label">
                      {t("pmr.catalystTitle")}
                    </p>
                    <div className="add-device__chip-group">
                      {CATALYST_MODE_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={`add-device__chip${pmrConfig.catalyst_mode === opt.id ? " is-active" : ""}`}
                          disabled={busy}
                          onClick={() => setCatalystMode(opt.id)}
                          title={t(opt.hintKey)}
                        >
                          {t(opt.labelKey)}
                        </button>
                      ))}
                    </div>
                  </section>

                  <section className="add-device__section">
                    <p className="add-device__label">
                      {t("pmr.uvPlacementTitle")}
                    </p>
                    <div className="add-device__chip-group">
                      {UV_PLACEMENT_OPTIONS.map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          className={`add-device__chip${pmrConfig.uv_placement === opt.id ? " is-active" : ""}`}
                          disabled={busy}
                          onClick={() => setUvPlacement(opt.id)}
                        >
                          {t(opt.labelKey)}
                        </button>
                      ))}
                    </div>
                  </section>
                </div>
              ) : null}

              <section className="add-device__section add-device__equip-section">
                <p className="add-device__label">{t("equipment.title")}</p>
                {deviceType === "bioreactor" ? (
                  <EquipmentChecklist
                    value={config.equipment}
                    onChange={setEquipment}
                    highlightedKey={highlightedEquipKey}
                    onHoverKey={handleHoverEquipKey}
                    disabled={busy}
                  />
                ) : (
                  <EquipmentChecklist
                    value={pmrConfig.equipment}
                    options={pmrEquipOptions}
                    onChange={setPmrEquipment}
                    highlightedKey={highlightedEquipKey}
                    onHoverKey={handleHoverEquipKey}
                    disabled={busy}
                  />
                )}
              </section>

              {deviceType === "bioreactor" ? (
                <section className="add-device__section">
                  <PortsEditor
                    value={config.ports}
                    onChange={(ports) =>
                      setConfig((prev) => ({ ...prev, ports }))
                    }
                    activePort={activePort}
                    onActivePort={setActivePort}
                    disabled={busy}
                  />
                </section>
              ) : null}
              <section className="add-device__section">
                <ReactorPipingFields
                  value={
                    deviceType === "membrane_bioreactor"
                      ? pmrConfig.piping
                      : config.piping
                  }
                  onChange={setPiping}
                  isMembraneReactor={deviceType === "membrane_bioreactor"}
                  showPermeate={
                    deviceType === "membrane_bioreactor" &&
                    MEMBRANE_ARCHITECTURE_PRESETS[pmrConfig.architecture]
                      .hasInternalMembrane
                  }
                  disabled={busy}
                  compact
                />
              </section>
            </div>

            <div className="add-device__col add-device__col--preview">
              <ReactorSetupPreview
                deviceType={deviceType}
                bioreactorConfig={config}
                pmrConfig={pmrConfig}
                options={previewOptions}
                highlightedKey={highlightedEquipKey}
                suppressedGhostKey={suppressedGhostKey}
                onHoverKey={handleHoverEquipKey}
                onToggleKey={togglePreviewEquipKey}
                activePort={activePort}
                onPortClick={setActivePort}
                disabled={busy}
              />
            </div>
          </div>
          {/* Sticky Footer */}
          <div className="add-device__foot">
            <div className="add-device__foot-meta">
              {error ? <p className="add-device__error">{error}</p> : null}
            </div>
            <div className="add-device__foot-actions">
              <button
                type="button"
                className="add-device__cancel"
                disabled={busy}
                onClick={onClose}
              >
                {t("common.close")}
              </button>
              <button
                type="submit"
                className="add-device__primary"
                disabled={
                  busy ||
                  !fullTag ||
                  !tagType.trim() ||
                  !tagNumber.trim() ||
                  Boolean(duplicateOwner)
                }
              >
                {busy
                  ? t("addDevice.creating")
                  : `${t("addDevice.create")} (${fullTag || "—"})`}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>,
    document.body,
  );
}

export default AddDevicePanel;
