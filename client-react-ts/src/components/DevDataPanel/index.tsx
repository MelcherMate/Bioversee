import {
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  insertSensorReading,
  insertSensorReadingsBulk,
  insertSliderState,
  insertSliderStatesBulk,
  insertSwitchState,
  insertSwitchStatesBulk,
} from "../../lib/actuators";
import {
  canOperateDevice,
  listAccessibleDevices,
  type AccessibleDevice,
} from "../../lib/devices";
import {
  DEVICES_CHANGED_EVENT,
  notifyDevicesChanged,
} from "../../lib/onboarding";
import { useOptionalPlantContext } from "../../lib/PlantContext";
import { nudgePlcDbWake } from "../../lib/plcLive";
import type { AppUser } from "../../lib/user";
import SegmentedControl, { type SegmentOption } from "../SegmentedControl";
import { ToastStack, useToasts } from "../Toast";
import {
  buildSampleCsvTemplate,
  deviceTagString,
  formatDeviceOptionLabel,
  generateSyntheticBulkBundle,
  getDeviceChannelCatalog,
  isBulkTargetDevice,
  parseBulkUploadText,
  type SeedProfile,
} from "./bulkData";
import "./DevDataPanel.css";

type PanelTab = "seed" | "import" | "single";
type SeedScope = "unit" | "plant";

const CUSTOM_KEY = "__custom__";

const TAB_OPTIONS: SegmentOption<PanelTab>[] = [
  { value: "seed", label: "Bulk Seed" },
  { value: "import", label: "Import File" },
  { value: "single", label: "Single Point" },
];

const PROFILE_OPTIONS: Array<{
  id: SeedProfile;
  label: string;
  hint: string;
}> = [
  {
    id: "steady",
    label: "Steady run",
    hint: "Natural process drift around nominal operating setpoints.",
  },
  {
    id: "ramp",
    label: "Warmup & growth",
    hint: "Thermal ramp, DO consumption, turbidity rise & membrane fouling.",
  },
  {
    id: "alert",
    label: "Alert stress test",
    hint: "Crosses Temp / pH / TMP warning & danger bands near the end.",
  },
];

const POINT_CHOICES = [16, 32, 64, 120] as const;

const SPAN_CHOICES = [
  { minutes: 5, label: "5m" },
  { minutes: 15, label: "15m" },
  { minutes: 60, label: "1h" },
  { minutes: 360, label: "6h" },
  { minutes: 1440, label: "24h" },
] as const;

const FALLBACK_STEP_CHOICES = [
  { sec: 10, label: "10s / row" },
  { sec: 60, label: "1m / row" },
  { sec: 300, label: "5m / row" },
  { sec: 900, label: "15m / row" },
] as const;

const FORMAT_LABELS: Record<string, string> = {
  json: "JSON payload",
  long_csv: "Tidy CSV (name / value)",
  multi_unit_csv: "Multi-unit export CSV",
  wide_csv: "Wide multi-channel CSV",
};

type DevDataPanelProps = {
  open: boolean;
  onClose: () => void;
  user: AppUser;
};

function formatTimeWindow(earliest: string | null, latest: string | null): string {
  if (!earliest || !latest) return "—";
  const a = new Date(earliest);
  const b = new Date(latest);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return "—";
  const sameDay = a.toDateString() === b.toDateString();
  const fmtTime = (d: Date) =>
    d.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
  if (earliest === latest) return fmtTime(a);
  if (sameDay) return `${fmtTime(a)} → ${fmtTime(b)}`;
  const fmtShort = (d: Date) =>
    `${d.toLocaleDateString([], { month: "short", day: "numeric" })} ${fmtTime(d)}`;
  return `${fmtShort(a)} → ${fmtShort(b)}`;
}

function DevDataPanel({ open, onClose, user }: DevDataPanelProps) {
  const plantCtx = useOptionalPlantContext();
  const plants = useMemo(() => plantCtx?.plants ?? [], [plantCtx?.plants]);
  const activePlantId = plantCtx?.activePlantId ?? null;

  const [tab, setTab] = useState<PanelTab>("seed");
  const [devices, setDevices] = useState<AccessibleDevice[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");
  const selectedDeviceIdRef = useRef(selectedDeviceId);
  selectedDeviceIdRef.current = selectedDeviceId;
  const [loadingDevices, setLoadingDevices] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(
    null,
  );

  // Tab 1: Bulk Seed state
  const [seedScope, setSeedScope] = useState<SeedScope>("unit");
  const [seedProfile, setSeedProfile] = useState<SeedProfile>("steady");
  const [seedPoints, setSeedPoints] = useState<number>(32);
  const [seedSpanMin, setSeedSpanMin] = useState<number>(60);
  const [seedActuators, setSeedActuators] = useState(true);
  const [seedOptionalSensors, setSeedOptionalSensors] = useState(false);

  // Tab 2: Import CSV / JSON state
  const [importText, setImportText] = useState("");
  const [importFileName, setImportFileName] = useState<string | null>(null);
  const [fallbackStepSec, setFallbackStepSec] = useState<number>(60);
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Tab 3: Single Point state
  const [sensorName, setSensorName] = useState("");
  const [customSensorName, setCustomSensorName] = useState("");
  const [sensorValue, setSensorValue] = useState("0");
  const [sensorTimestampLocal, setSensorTimestampLocal] = useState("");

  const [sliderName, setSliderName] = useState("");
  const [customSliderName, setCustomSliderName] = useState("");
  const [sliderValue, setSliderValue] = useState("0");

  const [switchName, setSwitchName] = useState("");
  const [customSwitchName, setCustomSwitchName] = useState("");
  const [switchValue, setSwitchValue] = useState(true);

  const { toasts, push, replace, dismiss } = useToasts();

  const processDevices = useMemo(
    () => devices.filter(isBulkTargetDevice),
    [devices],
  );

  const writableDevices = useMemo(
    () => processDevices.filter((d) => canOperateDevice(d.role)),
    [processDevices],
  );

  const selectedDevice = useMemo(
    () => processDevices.find((d) => d.id === selectedDeviceId) ?? null,
    [processDevices, selectedDeviceId],
  );

  const targetPlantId = selectedDevice?.plant_id || activePlantId || null;

  const writableInTargetPlant = useMemo(
    () =>
      targetPlantId
        ? writableDevices.filter((d) => d.plant_id === targetPlantId)
        : writableDevices,
    [writableDevices, targetPlantId],
  );

  const catalog = useMemo(
    () => getDeviceChannelCatalog(selectedDevice),
    [selectedDevice],
  );

  const applyCatalogDefaults = useCallback((device: AccessibleDevice | null) => {
    const cat = getDeviceChannelCatalog(device);
    const firstSensor =
      cat.sensors.find((s) => s.installed) ?? cat.sensors[0] ?? null;
    const firstSlider =
      cat.sliders.find((s) => s.installed) ?? cat.sliders[0] ?? null;
    const firstSwitch =
      cat.switches.find((s) => s.installed) ?? cat.switches[0] ?? null;

    setSensorName(firstSensor ? firstSensor.name : CUSTOM_KEY);
    setSensorValue(String(firstSensor?.sample ?? 0));
    setSliderName(firstSlider ? firstSlider.name : CUSTOM_KEY);
    setSliderValue(String(firstSlider?.sample ?? 0));
    setSwitchName(firstSwitch ? firstSwitch.name : CUSTOM_KEY);
    setSwitchValue(firstSwitch?.defaultOn ?? true);
  }, []);

  const refreshDevices = useCallback(async () => {
    setLoadingDevices(true);
    try {
      const all = await listAccessibleDevices();
      const targets = all.filter(isBulkTargetDevice);
      setDevices(targets);

      const curId = selectedDeviceIdRef.current;
      const existing = curId ? targets.find((d) => d.id === curId) : undefined;
      if (!existing) {
        const preferred =
          targets.find(
            (d) =>
              d.plant_id === activePlantId && canOperateDevice(d.role),
          ) ??
          targets.find((d) => canOperateDevice(d.role)) ??
          targets[0] ??
          null;
        setSelectedDeviceId(preferred?.id ?? "");
        applyCatalogDefaults(preferred);
      }
    } catch (error) {
      console.error("Failed to load devices for bulk uploader:", error);
    } finally {
      setLoadingDevices(false);
    }
  }, [activePlantId, applyCatalogDefaults]);

  useEffect(() => {
    if (!open) return;
    void refreshDevices();
  }, [open, user.id, refreshDevices]);

  useEffect(() => {
    if (!open) return;
    const onChanged = () => {
      void refreshDevices();
    };
    window.addEventListener(DEVICES_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(DEVICES_CHANGED_EVENT, onChanged);
  }, [open, refreshDevices]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const groupedDeviceOptions = useMemo(() => {
    if (processDevices.length === 0) return [];
    const plantNameById = new Map(plants.map((p) => [p.id, p.name]));
    const groups = new Map<string, { label: string; isActive: boolean; items: AccessibleDevice[] }>();

    for (const dev of processDevices) {
      const pid = dev.plant_id || "__unassigned__";
      let grp = groups.get(pid);
      if (!grp) {
        const rawName = plantNameById.get(pid) ?? "Shared / Other Plant";
        const isActive = Boolean(activePlantId && pid === activePlantId);
        grp = {
          label: isActive ? `${rawName} (current plant)` : rawName,
          isActive,
          items: [],
        };
        groups.set(pid, grp);
      }
      grp.items.push(dev);
    }

    return [...groups.values()].sort((a, b) => Number(b.isActive) - Number(a.isActive));
  }, [processDevices, plants, activePlantId]);

  // Preview estimate for Tab 1 (Bulk Seed)
  const seedEstimate = useMemo(() => {
    const targets =
      seedScope === "plant" && writableInTargetPlant.length > 0
        ? writableInTargetPlant
        : selectedDevice && canOperateDevice(selectedDevice.role)
          ? [selectedDevice]
          : [];
    let sensorChannels = 0;
    let actuatorCount = 0;
    for (const d of targets) {
      const cat = getDeviceChannelCatalog(d);
      const s = seedOptionalSensors
        ? cat.sensors
        : cat.sensors.filter((x) => x.installed);
      sensorChannels += s.length || Math.min(3, cat.sensors.length);
      if (seedActuators) {
        const sl = seedOptionalSensors
          ? cat.sliders
          : cat.sliders.filter((x) => x.installed);
        const sw = seedOptionalSensors
          ? cat.switches
          : cat.switches.filter((x) => x.installed);
        actuatorCount += sl.length + sw.length;
      }
    }
    return {
      unitCount: targets.length,
      sensorRows: sensorChannels * seedPoints,
      actuatorRows: actuatorCount,
      targets,
    };
  }, [
    seedScope,
    writableInTargetPlant,
    selectedDevice,
    seedOptionalSensors,
    seedActuators,
    seedPoints,
  ]);

  // Live parsed preview for Tab 2 (Import CSV / JSON)
  const parsedImport = useMemo(
    () =>
      parseBulkUploadText({
        rawText: importText,
        defaultDevice:
          selectedDevice && canOperateDevice(selectedDevice.role)
            ? selectedDevice
            : null,
        writableDevices,
        userId: user.id,
        fallbackIntervalSec: fallbackStepSec,
      }),
    [importText, selectedDevice, writableDevices, user.id, fallbackStepSec],
  );

  const totalImportRows =
    parsedImport.sensors.length +
    parsedImport.sliders.length +
    parsedImport.switches.length;

  const selectedWritable = Boolean(
    selectedDevice && canOperateDevice(selectedDevice.role),
  );

  const runTask = async (
    action: () => Promise<string | undefined>,
    pendingTitle: string,
    okTitle: string,
  ) => {
    setBusy(true);
    setProgress(null);
    const toastId = push("info", pendingTitle, "Writing to Supabase…");
    try {
      const detail = await action();
      notifyDevicesChanged();
      replace(toastId, "success", okTitle, detail ?? "Upload complete");
    } catch (err) {
      replace(
        toastId,
        "error",
        "Upload failed",
        err instanceof Error ? err.message : "Failed to write data",
      );
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  const executeBulkWrite = async (payload: {
    sensors: Parameters<typeof insertSensorReadingsBulk>[0];
    sliders: Parameters<typeof insertSliderStatesBulk>[0];
    switches: Parameters<typeof insertSwitchStatesBulk>[0];
  }) => {
    const total =
      payload.sensors.length + payload.sliders.length + payload.switches.length;
    if (total === 0) {
      throw new Error("No valid rows to upload");
    }

    let completed = 0;
    setProgress({ done: 0, total });

    if (payload.sensors.length > 0) {
      const base = completed;
      await insertSensorReadingsBulk(payload.sensors, {
        onProgress: (done) => setProgress({ done: base + done, total }),
      });
      completed += payload.sensors.length;
    }

    if (payload.sliders.length > 0) {
      const base = completed;
      await insertSliderStatesBulk(payload.sliders, {
        onProgress: (done) => setProgress({ done: base + done, total }),
      });
      completed += payload.sliders.length;
    }

    if (payload.switches.length > 0) {
      const base = completed;
      await insertSwitchStatesBulk(payload.switches, {
        onProgress: (done) => setProgress({ done: base + done, total }),
      });
      completed += payload.switches.length;
    }

    const touchedActuatorDevices = new Set([
      ...payload.sliders.map((r) => r.device_id),
      ...payload.switches.map((r) => r.device_id),
    ]);
    for (const devId of touchedActuatorDevices) {
      void nudgePlcDbWake(devId);
    }
  };

  // --- Handlers: Tab 1 (Bulk Seed) ---

  const onBulkSeed = () => {
    if (seedEstimate.targets.length === 0) return;
    void runTask(
      async () => {
        const bundle = generateSyntheticBulkBundle({
          devices: seedEstimate.targets,
          userId: user.id,
          points: seedPoints,
          spanMinutes: seedSpanMin,
          profile: seedProfile,
          includeActuators: seedActuators,
          includeOptionalSensors: seedOptionalSensors,
        });
        await executeBulkWrite(bundle);
        const total =
          bundle.sensors.length + bundle.sliders.length + bundle.switches.length;
        return `${total.toLocaleString()} rows across ${bundle.deviceCount} unit${bundle.deviceCount === 1 ? "" : "s"}`;
      },
      "Generating & uploading series…",
      "Bulk time-series uploaded",
    );
  };

  // --- Handlers: Tab 2 (Import File / Paste) ---

  const loadFile = async (file: File) => {
    const text = await file.text();
    setImportText(text);
    setImportFileName(file.name);
  };

  const onFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (file) {
      void loadFile(file);
    }
    event.target.value = "";
  };

  const onDropFile = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    const file = event.dataTransfer.files?.[0];
    if (file) {
      void loadFile(file);
    }
  };

  const onLoadTemplate = () => {
    setImportText(buildSampleCsvTemplate(selectedDevice));
    setImportFileName(null);
  };

  const onDownloadTemplate = () => {
    const csv = buildSampleCsvTemplate(selectedDevice);
    const tag =
      (selectedDevice && deviceTagString(selectedDevice)) ||
      selectedDevice?.name.replace(/[^A-Za-z0-9_-]+/g, "-") ||
      "device";
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `bioversee-${tag.toLowerCase()}-template.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const onUploadParsed = () => {
    if (totalImportRows === 0) return;
    void runTask(
      async () => {
        await executeBulkWrite(parsedImport);
        const unitCount = parsedImport.targetDeviceIds.length;
        return `${totalImportRows.toLocaleString()} rows (${parsedImport.channels.length} channel${parsedImport.channels.length === 1 ? "" : "s"}) → ${unitCount} unit${unitCount === 1 ? "" : "s"}`;
      },
      "Uploading bulk dataset…",
      "Dataset imported",
    );
  };

  // --- Handlers: Tab 3 (Single Point) ---

  const activeSensorPreset = useMemo(
    () => catalog.sensors.find((s) => s.name === sensorName) ?? null,
    [catalog.sensors, sensorName],
  );
  const activeSliderPreset = useMemo(
    () => catalog.sliders.find((s) => s.name === sliderName) ?? null,
    [catalog.sliders, sliderName],
  );

  const effectiveSensorKey =
    sensorName === CUSTOM_KEY ? customSensorName.trim() : sensorName;
  const effectiveSliderKey =
    sliderName === CUSTOM_KEY ? customSliderName.trim() : sliderName;
  const effectiveSwitchKey =
    switchName === CUSTOM_KEY ? customSwitchName.trim() : switchName;

  const onSensorSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!selectedDevice || !selectedWritable || !effectiveSensorKey) return;
    const value = Number(sensorValue);
    if (!Number.isFinite(value)) return;
    let customIso: string | undefined;
    if (sensorTimestampLocal) {
      const ms = Date.parse(sensorTimestampLocal);
      if (!Number.isNaN(ms)) {
        customIso = new Date(ms).toISOString();
      }
    }
    const unit = activeSensorPreset?.unit ? ` ${activeSensorPreset.unit}` : "";

    void runTask(
      async () => {
        await insertSensorReading(
          selectedDevice.id,
          effectiveSensorKey,
          value,
          user.id,
          customIso,
        );
        return `${effectiveSensorKey} = ${value}${unit}`;
      },
      "Sending sensor…",
      "Sensor reading uploaded",
    );
  };

  const onSliderSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!selectedDevice || !selectedWritable || !effectiveSliderKey) return;
    const value = Number(sliderValue);
    if (!Number.isFinite(value)) return;
    const unit = activeSliderPreset?.unit ? ` ${activeSliderPreset.unit}` : "";

    void runTask(
      async () => {
        await insertSliderState(
          selectedDevice.id,
          effectiveSliderKey,
          value,
          user.id,
        );
        if (
          effectiveSliderKey === "water_level" ||
          effectiveSliderKey === "vesselLevel"
        ) {
          await insertSensorReading(
            selectedDevice.id,
            effectiveSliderKey,
            value,
            user.id,
          );
        }
        void nudgePlcDbWake(selectedDevice.id);
        return `${effectiveSliderKey} = ${value}${unit}`;
      },
      "Sending slider…",
      "Actuator slider updated",
    );
  };

  const onSwitchSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!selectedDevice || !selectedWritable || !effectiveSwitchKey) return;

    void runTask(
      async () => {
        await insertSwitchState(
          selectedDevice.id,
          effectiveSwitchKey,
          switchValue,
          user.id,
        );
        void nudgePlcDbWake(selectedDevice.id);
        return `${effectiveSwitchKey} = ${switchValue ? "ON" : "OFF"}`;
      },
      "Sending switch…",
      "Actuator switch updated",
    );
  };

  const installedSensors = catalog.sensors.filter((s) => s.installed);
  const optionalSensors = catalog.sensors.filter((s) => !s.installed);
  const installedSliders = catalog.sliders.filter((s) => s.installed);
  const optionalSliders = catalog.sliders.filter((s) => !s.installed);
  const installedSwitches = catalog.switches.filter((s) => s.installed);
  const optionalSwitches = catalog.switches.filter((s) => !s.installed);

  const progressPct =
    progress && progress.total > 0
      ? Math.min(100, Math.round((progress.done / progress.total) * 100))
      : 0;

  return (
    <>
      <div
        className={`dev-panel__veil ${open ? "is-open" : ""}`}
        onClick={onClose}
        aria-hidden={!open}
      />
      <aside
        className={`dev-panel ${open ? "is-open" : ""}`}
        aria-hidden={!open}
        aria-label="Bulk data uploader"
      >
        <header className="dev-panel__header">
          <div>
            <p className="dev-panel__eyebrow">
              Developer & Lab Data · <kbd>L</kbd>+<kbd>B</kbd>
            </p>
            <h2 className="dev-panel__title">Bulk data uploader</h2>
          </div>
          <div className="dev-panel__header-actions">
            <button
              type="button"
              className="dev-panel__icon-btn"
              onClick={() => void refreshDevices()}
              disabled={loadingDevices || busy}
              title="Refresh devices"
              aria-label="Refresh devices"
            >
              ↻
            </button>
            <button
              type="button"
              className="dev-panel__close"
              onClick={onClose}
            >
              Close
            </button>
          </div>
        </header>

        <div className="dev-panel__target">
          <div className="dev-panel__target-head">
            <span>Target process unit</span>
            {selectedDevice ? (
              <span
                className={`dev-panel__role-chip ${selectedWritable ? "is-writable" : "is-readonly"}`}
              >
                {selectedDevice.role}
              </span>
            ) : null}
          </div>
          <select
            value={selectedDeviceId}
            disabled={loadingDevices || processDevices.length === 0 || busy}
            onChange={(e) => {
              const nextId = e.target.value;
              setSelectedDeviceId(nextId);
              const next =
                processDevices.find((d) => d.id === nextId) ?? null;
              applyCatalogDefaults(next);
            }}
          >
            {processDevices.length === 0 ? (
              <option value="">
                {loadingDevices ? "Loading process units…" : "No process units yet"}
              </option>
            ) : groupedDeviceOptions.length > 1 ? (
              groupedDeviceOptions.map((group) => (
                <optgroup key={group.label} label={group.label}>
                  {group.items.map((device) => (
                    <option key={device.id} value={device.id}>
                      {formatDeviceOptionLabel(device)}
                    </option>
                  ))}
                </optgroup>
              ))
            ) : (
              processDevices.map((device) => (
                <option key={device.id} value={device.id}>
                  {formatDeviceOptionLabel(device)}
                </option>
              ))
            )}
          </select>
        </div>

        {!loadingDevices && processDevices.length === 0 ? (
          <p className="dev-panel__notice">
            Create a Bioreactor, Membrane Bioreactor, Pressure Vessel, or Water
            Purifier first — inline pipe fittings are excluded automatically.
          </p>
        ) : null}

        {selectedDevice && !selectedWritable ? (
          <p className="dev-panel__notice dev-panel__notice--warn">
            You have <strong>viewer</strong> access on “{selectedDevice.name}”.
            Switch to a unit where you are owner, admin, or operator to upload data.
          </p>
        ) : null}

        <SegmentedControl<PanelTab>
          options={TAB_OPTIONS}
          value={tab}
          onChange={setTab}
          disabled={busy}
          aria-label="Bulk uploader mode"
        />

        {progress ? (
          <div className="dev-panel__progress" role="status">
            <div className="dev-panel__progress-meta">
              <span>Uploading batches…</span>
              <span>
                {progress.done.toLocaleString()} / {progress.total.toLocaleString()} (
                {progressPct}%)
              </span>
            </div>
            <div className="dev-panel__progress-track">
              <div
                className="dev-panel__progress-fill"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        ) : null}

        {/* ==================== TAB 1: BULK SEED ==================== */}
        {tab === "seed" ? (
          <div className="dev-panel__body">
            {writableInTargetPlant.length > 1 ? (
              <div className="dev-panel__section">
                <h3>Target scope</h3>
                <div className="dev-panel__chip-row">
                  <button
                    type="button"
                    className={`dev-panel__chip ${seedScope === "unit" ? "is-active" : ""}`}
                    onClick={() => setSeedScope("unit")}
                    disabled={busy}
                  >
                    Selected unit (1)
                  </button>
                  <button
                    type="button"
                    className={`dev-panel__chip ${seedScope === "plant" ? "is-active" : ""}`}
                    onClick={() => setSeedScope("plant")}
                    disabled={busy}
                  >
                    Entire plant ({writableInTargetPlant.length} units)
                  </button>
                </div>
              </div>
            ) : null}

            <div className="dev-panel__section">
              <h3>Curve profile</h3>
              <div className="dev-panel__profile-list">
                {PROFILE_OPTIONS.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    className={`dev-panel__profile ${seedProfile === p.id ? "is-active" : ""}`}
                    onClick={() => setSeedProfile(p.id)}
                    disabled={busy}
                  >
                    <span className="dev-panel__profile-title">{p.label}</span>
                    <span className="dev-panel__profile-hint">{p.hint}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="dev-panel__section">
              <h3>Resolution & window</h3>
              <div className="dev-panel__field-block">
                <span className="dev-panel__sublabel">Samples per channel</span>
                <div className="dev-panel__chip-row">
                  {POINT_CHOICES.map((pts) => (
                    <button
                      key={pts}
                      type="button"
                      className={`dev-panel__chip ${seedPoints === pts ? "is-active" : ""}`}
                      onClick={() => setSeedPoints(pts)}
                      disabled={busy}
                    >
                      {pts} pts
                    </button>
                  ))}
                </div>
              </div>

              <div className="dev-panel__field-block">
                <span className="dev-panel__sublabel">Historical time span</span>
                <div className="dev-panel__chip-row">
                  {SPAN_CHOICES.map((sp) => (
                    <button
                      key={sp.minutes}
                      type="button"
                      className={`dev-panel__chip ${seedSpanMin === sp.minutes ? "is-active" : ""}`}
                      onClick={() => setSeedSpanMin(sp.minutes)}
                      disabled={busy}
                    >
                      {sp.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="dev-panel__toggle">
                <input
                  type="checkbox"
                  checked={seedActuators}
                  onChange={(e) => setSeedActuators(e.target.checked)}
                  disabled={busy}
                />
                <span>Set baseline actuators & tank fill levels</span>
              </label>

              <label className="dev-panel__toggle">
                <input
                  type="checkbox"
                  checked={seedOptionalSensors}
                  onChange={(e) => setSeedOptionalSensors(e.target.checked)}
                  disabled={busy}
                />
                <span>Include unmounted optional channels</span>
              </label>
            </div>

            <div className="dev-panel__summary">
              <div>
                <strong>{seedEstimate.sensorRows.toLocaleString()}</strong> sensor
                readings
                {seedEstimate.actuatorRows > 0
                  ? ` + ${seedEstimate.actuatorRows} actuator states`
                  : ""}
              </div>
              <span>
                {seedEstimate.unitCount} unit
                {seedEstimate.unitCount === 1 ? "" : "s"}
              </span>
            </div>

            <button
              type="button"
              className="dev-panel__cta"
              disabled={busy || seedEstimate.unitCount === 0}
              onClick={onBulkSeed}
            >
              Generate & upload time-series
            </button>
          </div>
        ) : null}

        {/* ==================== TAB 2: IMPORT FILE ==================== */}
        {tab === "import" ? (
          <div className="dev-panel__body">
            <div
              className={`dev-panel__dropzone ${dragOver ? "is-dragover" : ""}`}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDropFile}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.tsv,.txt,.json,text/csv,application/json"
                onChange={onFileInputChange}
                hidden
              />
              <p className="dev-panel__dropzone-title">
                {importFileName
                  ? `Loaded: ${importFileName}`
                  : "Drop CSV / TSV / JSON file or click to browse"}
              </p>
              <p className="dev-panel__dropzone-hint">
                Supports wide tables (<code>timestamp, temperature, ph…</code>),
                Bioversee chart exports (<code>BR-101 (temperature)</code>), tidy
                rows (<code>name, value</code>), and JSON arrays.
              </p>
            </div>

            <div className="dev-panel__toolbar">
              <button
                type="button"
                className="dev-panel__ghost-btn"
                onClick={onLoadTemplate}
                disabled={busy}
              >
                Load sample CSV
              </button>
              <button
                type="button"
                className="dev-panel__ghost-btn"
                onClick={onDownloadTemplate}
                disabled={busy}
              >
                Download .csv template
              </button>
              {importText ? (
                <button
                  type="button"
                  className="dev-panel__ghost-btn"
                  onClick={() => {
                    setImportText("");
                    setImportFileName(null);
                  }}
                  disabled={busy}
                >
                  Clear
                </button>
              ) : null}
            </div>

            <div className="dev-panel__section">
              <div className="dev-panel__section-head">
                <h3>Raw CSV / TSV / JSON</h3>
                <select
                  className="dev-panel__mini-select"
                  value={fallbackStepSec}
                  onChange={(e) => setFallbackStepSec(Number(e.target.value))}
                  disabled={busy}
                  title="Spacing used when rows omit a timestamp column"
                >
                  {FALLBACK_STEP_CHOICES.map((opt) => (
                    <option key={opt.sec} value={opt.sec}>
                      No-timestamp step: {opt.label}
                    </option>
                  ))}
                </select>
              </div>
              <textarea
                className="dev-panel__textarea"
                rows={7}
                spellCheck={false}
                placeholder={`timestamp,temperature,ph,water_level\n2026-12-22T22:00:00Z,36.6,7.02,78\n2026-12-22T22:01:00Z,36.9,6.99,78`}
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                disabled={busy}
              />
            </div>

            {parsedImport.format !== "empty" ? (
              <div className="dev-panel__preview">
                <div className="dev-panel__preview-head">
                  <span className="dev-panel__badge">
                    {FORMAT_LABELS[parsedImport.format] ?? parsedImport.format}
                  </span>
                  <span className="dev-panel__preview-window">
                    {formatTimeWindow(
                      parsedImport.earliestIso,
                      parsedImport.latestIso,
                    )}
                  </span>
                </div>

                <div className="dev-panel__preview-stats">
                  <span>
                    <strong>{parsedImport.sensors.length.toLocaleString()}</strong>{" "}
                    sensors
                  </span>
                  <span>
                    <strong>{parsedImport.sliders.length.toLocaleString()}</strong>{" "}
                    sliders
                  </span>
                  <span>
                    <strong>{parsedImport.switches.length.toLocaleString()}</strong>{" "}
                    switches
                  </span>
                  <span>
                    <strong>{parsedImport.targetDeviceIds.length}</strong> unit
                    {parsedImport.targetDeviceIds.length === 1 ? "" : "s"}
                  </span>
                </div>

                {parsedImport.channels.length > 0 ? (
                  <div className="dev-panel__channel-pills">
                    {parsedImport.channels.slice(0, 12).map((ch) => (
                      <span
                        key={`${ch.kind}:${ch.name}`}
                        className={`dev-panel__channel-pill is-${ch.kind}`}
                      >
                        {ch.name} <em>×{ch.count}</em>
                      </span>
                    ))}
                    {parsedImport.channels.length > 12 ? (
                      <span className="dev-panel__channel-pill">
                        +{parsedImport.channels.length - 12} more
                      </span>
                    ) : null}
                  </div>
                ) : null}

                {parsedImport.warnings.length > 0 ? (
                  <ul className="dev-panel__warnings">
                    {parsedImport.warnings.map((w, idx) => (
                      <li key={idx}>{w}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ) : null}

            <button
              type="button"
              className="dev-panel__cta"
              disabled={busy || totalImportRows === 0}
              onClick={onUploadParsed}
            >
              {totalImportRows > 0
                ? `Upload ${totalImportRows.toLocaleString()} row${totalImportRows === 1 ? "" : "s"}`
                : "Paste or choose a file to upload"}
            </button>
          </div>
        ) : null}

        {/* ==================== TAB 3: SINGLE POINT ==================== */}
        {tab === "single" ? (
          <div className="dev-panel__body">
            <form className="dev-panel__section" onSubmit={onSensorSubmit}>
              <h3>Sensor reading</h3>
              <label>
                <span>Channel</span>
                <select
                  value={sensorName}
                  disabled={!selectedDevice || busy}
                  onChange={(e) => {
                    const next = e.target.value;
                    setSensorName(next);
                    const preset = catalog.sensors.find((p) => p.name === next);
                    if (preset) {
                      setSensorValue(String(preset.sample));
                    }
                  }}
                >
                  {installedSensors.length > 0 ? (
                    <optgroup label="Installed on unit">
                      {installedSensors.map((preset) => (
                        <option key={preset.name} value={preset.name}>
                          {preset.label}
                          {preset.unit ? ` (${preset.unit})` : ""}
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                  {optionalSensors.length > 0 ? (
                    <optgroup label="Other channels">
                      {optionalSensors.map((preset) => (
                        <option key={preset.name} value={preset.name}>
                          {preset.label}
                          {preset.unit ? ` (${preset.unit})` : ""}
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                  <option value={CUSTOM_KEY}>Custom stream key…</option>
                </select>
              </label>

              {sensorName === CUSTOM_KEY ? (
                <label>
                  <span>Custom sensor key</span>
                  <input
                    type="text"
                    placeholder="e.g. dissolvedOxygen or temperature_p5"
                    value={customSensorName}
                    onChange={(e) => setCustomSensorName(e.target.value)}
                    required
                    disabled={busy}
                  />
                </label>
              ) : null}

              <div className="dev-panel__split">
                <label>
                  <span>
                    Value
                    {activeSensorPreset?.unit
                      ? ` (${activeSensorPreset.unit})`
                      : ""}
                  </span>
                  <input
                    type="number"
                    step="any"
                    value={sensorValue}
                    onChange={(e) => setSensorValue(e.target.value)}
                    required
                    disabled={!selectedDevice || busy}
                  />
                </label>

                <label>
                  <span>Timestamp (optional)</span>
                  <input
                    type="datetime-local"
                    value={sensorTimestampLocal}
                    onChange={(e) => setSensorTimestampLocal(e.target.value)}
                    disabled={!selectedDevice || busy}
                  />
                </label>
              </div>

              <button
                type="submit"
                disabled={!selectedWritable || busy || !effectiveSensorKey}
              >
                Send sensor reading
              </button>
            </form>

            <form className="dev-panel__section" onSubmit={onSliderSubmit}>
              <h3>Slider / setpoint actuator</h3>
              <label>
                <span>Actuator</span>
                <select
                  value={sliderName}
                  disabled={!selectedDevice || busy}
                  onChange={(e) => {
                    const next = e.target.value;
                    setSliderName(next);
                    const preset = catalog.sliders.find((p) => p.name === next);
                    if (preset) {
                      setSliderValue(String(preset.sample));
                    }
                  }}
                >
                  {installedSliders.length > 0 ? (
                    <optgroup label="Installed on unit">
                      {installedSliders.map((preset) => (
                        <option key={preset.name} value={preset.name}>
                          {preset.label} ({preset.min}–{preset.max}
                          {preset.unit ? ` ${preset.unit}` : ""})
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                  {optionalSliders.length > 0 ? (
                    <optgroup label="Other sliders">
                      {optionalSliders.map((preset) => (
                        <option key={preset.name} value={preset.name}>
                          {preset.label} ({preset.min}–{preset.max}
                          {preset.unit ? ` ${preset.unit}` : ""})
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                  <option value={CUSTOM_KEY}>Custom slider key…</option>
                </select>
              </label>

              {sliderName === CUSTOM_KEY ? (
                <label>
                  <span>Custom slider key</span>
                  <input
                    type="text"
                    placeholder="e.g. rotor or temperature_setpoint"
                    value={customSliderName}
                    onChange={(e) => setCustomSliderName(e.target.value)}
                    required
                    disabled={busy}
                  />
                </label>
              ) : null}

              <label>
                <span>
                  State
                  {activeSliderPreset
                    ? ` (${activeSliderPreset.min}–${activeSliderPreset.max}${activeSliderPreset.unit ? ` ${activeSliderPreset.unit}` : ""})`
                    : ""}
                </span>
                <div className="dev-panel__slider-pair">
                  {activeSliderPreset ? (
                    <input
                      type="range"
                      min={activeSliderPreset.min}
                      max={activeSliderPreset.max}
                      step={activeSliderPreset.step}
                      value={
                        Number.isFinite(Number(sliderValue))
                          ? Math.min(
                              activeSliderPreset.max,
                              Math.max(
                                activeSliderPreset.min,
                                Number(sliderValue),
                              ),
                            )
                          : activeSliderPreset.sample
                      }
                      onChange={(e) => setSliderValue(e.target.value)}
                      disabled={!selectedDevice || busy}
                    />
                  ) : null}
                  <input
                    type="number"
                    step="any"
                    min={activeSliderPreset?.min}
                    max={activeSliderPreset?.max}
                    value={sliderValue}
                    onChange={(e) => setSliderValue(e.target.value)}
                    required
                    disabled={!selectedDevice || busy}
                  />
                </div>
              </label>

              <button
                type="submit"
                disabled={!selectedWritable || busy || !effectiveSliderKey}
              >
                Send slider state
              </button>
            </form>

            <form className="dev-panel__section" onSubmit={onSwitchSubmit}>
              <h3>Switch actuator</h3>
              <label>
                <span>Switch</span>
                <select
                  value={switchName}
                  disabled={!selectedDevice || busy}
                  onChange={(e) => {
                    const next = e.target.value;
                    setSwitchName(next);
                    const preset = catalog.switches.find((p) => p.name === next);
                    if (preset) {
                      setSwitchValue(preset.defaultOn);
                    }
                  }}
                >
                  {installedSwitches.length > 0 ? (
                    <optgroup label="Installed on unit">
                      {installedSwitches.map((preset) => (
                        <option key={preset.name} value={preset.name}>
                          {preset.label}
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                  {optionalSwitches.length > 0 ? (
                    <optgroup label="Other switches">
                      {optionalSwitches.map((preset) => (
                        <option key={preset.name} value={preset.name}>
                          {preset.label}
                        </option>
                      ))}
                    </optgroup>
                  ) : null}
                  <option value={CUSTOM_KEY}>Custom switch key…</option>
                </select>
              </label>

              {switchName === CUSTOM_KEY ? (
                <label>
                  <span>Custom switch key</span>
                  <input
                    type="text"
                    placeholder="e.g. uvLamp or switchJacketPump"
                    value={customSwitchName}
                    onChange={(e) => setCustomSwitchName(e.target.value)}
                    required
                    disabled={busy}
                  />
                </label>
              ) : null}

              <label className="dev-panel__toggle">
                <input
                  type="checkbox"
                  checked={switchValue}
                  onChange={(e) => setSwitchValue(e.target.checked)}
                  disabled={!selectedDevice || busy}
                />
                <span>
                  Output state: <strong>{switchValue ? "ON" : "OFF"}</strong>
                </span>
              </label>

              <button
                type="submit"
                disabled={!selectedWritable || busy || !effectiveSwitchKey}
              >
                Send switch state
              </button>
            </form>
          </div>
        ) : null}
      </aside>

      <ToastStack toasts={toasts} onDismiss={dismiss} />
    </>
  );
}

export default DevDataPanel;
