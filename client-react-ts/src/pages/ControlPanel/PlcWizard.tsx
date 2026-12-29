import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import TagBuilder from "../../components/TagBuilder";
import { ModuleBoard } from "../../components/WiringPlan/BoardDrawings";
import {
  ModuleSteppers,
  PlatformPicker,
  RollNumber,
  SignalList,
} from "../../components/WiringPlan/WiringControls";
import { notifyDeviceUpdated } from "../../lib/deviceEvents";
import {
  canAdminDevice,
  updateMyDeviceConfig,
  type AccessibleDevice,
} from "../../lib/devices";
import {
  CONTROLLER_PLATFORMS,
  CONTROLLER_PLATFORM_BY_ID,
  CONTROLLER_PROTOCOLS,
  DEFAULT_OFFLINE_POLICY,
  defaultControllerConfig,
  formatWireSource,
  normalizePlcUnitId,
  parseControllerConfig,
  parseOfflinePolicy,
  parsePiWiring,
  type ControllerPlatform,
  type ControllerProtocol,
  type DeviceCredentialSummary,
  type EdgeControllerConfig,
  type OfflineHoldMode,
  type RevPiModuleId,
} from "../../lib/edgeController";
import { isInlineFittingDevice } from "../../lib/pipeFittings";
import { canAdminPlant, type Plant } from "../../lib/plants";
import {
  parsePlantTag,
  tagDraftFrom,
  tagFromDraft,
  tagFromString,
  type PlantDeviceTag,
  type TagDraft,
} from "../../lib/plantTags";
import {
  PLC_SETUP_SQL,
  createInstallToken,
  createWiringSetup,
  deleteWiringSetup,
  fetchControllerState,
  getInstallTokenStatus,
  isMissingPlcSetupStorage,
  isPlanConflict,
  listWiringSetups,
  publishDevicePlan,
  readDevicePlan,
  requestOutputTest,
  setDevicePlanActive,
  updateWiringSetup,
  type InstallToken,
  type InstallTokenStatus,
  type WiringSetup,
} from "../../lib/plantWiringCloud";
import { usePlcLive } from "../../lib/plcLive";
import {
  PLC_TAG_PRESETS,
  findPlcIdOwner,
  nextFreePlcId,
  nextPlcNumber,
  type PlantControllerIds,
} from "../../lib/plcTags";
import {
  ELECTRICAL_CLASSES,
  PLAN_REVPI_MODULES,
  buildPlanFromSetup,
  cloudPlanSignature,
  collectPlanSignals,
  defaultModuleCounts,
  diffCloudPlans,
  emptySetupData,
  isPlanPlatform,
  isSignalWired,
  moduleCountsFromList,
  moduleListFromCounts,
  planRowPin,
  planToCloud,
  planToCsv,
  setupDataFromCloudPlan,
  setupSignature,
  type CloudPlan,
  type PlanChange,
  type PlanConflict,
  type PlanModuleType,
  type PlanPlatform,
  type PlanSignal,
  type PlantIoReport,
  type WiringSetupData,
} from "../../lib/plcWiringPlan";
import QrLabelModal from "../../components/QrLabelModal";
import {
  candidateSignalKeys,
  setOpiSpotlight,
  type OpiNavigationEvent,
} from "../../lib/opiNavigation";
import type { QrLabelItem } from "../../lib/qrCode";
import "./ControllerSpecModal.css";
import { ONLINE_MS } from "./dashboardMetrics";
import "./PlcWizard.css";

type Step = 1 | 2 | 3 | 4;

const STEPS: { n: Step; key: "controller" | "wiring" | "install" | "send" }[] =
  [
    { n: 1, key: "controller" },
    { n: 2, key: "wiring" },
    { n: 3, key: "install" },
    { n: 4, key: "send" },
  ];

const SETUP_SCRIPT_PATH = "/downloads/bioversee-pi-setup.sh";
const POLL_MS = 3000;

type PlcWizardProps = {
  open: boolean;
  /** The controller's device, or null to add a new PLC (paired during install). */
  device: AccessibleDevice | null;
  /** Optional navigation & highlight instruction from Opi. */
  opiNav?: OpiNavigationEvent | null;
  plant: Plant;
  /** Every device in the plant, pipe fittings included (they carry signals). */
  plantDevices: AccessibleDevice[];
  credentials: DeviceCredentialSummary[];
  /** PLC IDs shown on the controller cards (stored or suggested). */
  controllerIds: PlantControllerIds;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
};

function matchWizardSignal(
  signals: PlanSignal[],
  deviceId: string | null,
  rawSignal: string | null,
): PlanSignal | null {
  const scoped = deviceId
    ? signals.filter((s) => s.deviceId === deviceId)
    : signals;
  if (!rawSignal) {
    return deviceId && scoped.length === 1 ? (scoped[0] ?? null) : null;
  }
  const candidates = candidateSignalKeys(rawSignal).map((k) =>
    k.toLowerCase().replace(/[\s\-_]+/g, ""),
  );
  const norm = (v: string) => v.toLowerCase().replace(/[\s\-_]+/g, "");
  const searchIn = (pool: PlanSignal[]): PlanSignal | null => {
    for (const c of candidates) {
      const exact = pool.find(
        (s) =>
          norm(s.key) === c ||
          norm(s.agentName) === c ||
          norm(s.id) === c,
      );
      if (exact) return exact;
    }
    for (const c of candidates) {
      if (c.length < 2) continue;
      const partial = pool.find(
        (s) =>
          norm(s.key).startsWith(c) ||
          norm(s.agentName).includes(c),
      );
      if (partial) return partial;
    }
    return null;
  };
  return searchIn(scoped) ?? (deviceId ? searchIn(signals) : null);
}

/** Where the controller downloads the installer (never a dev / preview host). */
function publicSetupOrigin(): string {
  const origin = window.location.origin;
  if (
    origin.includes("localhost") ||
    origin.includes("127.0.0.1") ||
    origin.includes("vercel.app")
  ) {
    return "https://www.bioversee.com";
  }
  return origin;
}

function toggleId(list: string[], id: string, on: boolean): string[] {
  const next = list.filter((x) => x !== id);
  return on ? [...next, id] : next;
}

function omitKey(
  record: Record<string, string>,
  key: string,
): Record<string, string> {
  if (!(key in record)) return record;
  const next = { ...record };
  delete next[key];
  return next;
}

function escapeHtml(text: string): string {
  return text.replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ] ?? c,
  );
}

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object" && "message" in err) {
    return String((err as { message: unknown }).message);
  }
  return String(err);
}

/** Controller tag as stored: every part present, so a merge never keeps an old area or suffix. */
function controllerTagRecord(tag: PlantDeviceTag): PlantDeviceTag {
  return {
    area: tag.area ?? "",
    type: tag.type,
    number: tag.number,
    suffix: tag.suffix ?? "",
    full: tag.full,
    service: tag.service ?? "",
  };
}

const EMPTY_TAG: TagDraft = {
  area: "",
  type: "PLC",
  number: "",
  suffix: "",
  service: "",
  auto: true,
};

/** The user's choices only; automatic channel assignments don't count as edits. */
function choiceSignature(platform: string, data: WiringSetupData): string {
  return setupSignature(platform, { ...data, assignments: {} });
}

function sortSetups(list: WiringSetup[]): WiringSetup[] {
  return [...list].sort((a, b) =>
    a.name.localeCompare(b.name, undefined, {
      numeric: true,
      sensitivity: "base",
    }),
  );
}

export default function PlcWizard({
  open,
  device,
  opiNav = null,
  plant,
  plantDevices,
  credentials,
  controllerIds,
  onClose,
  onSaved,
}: PlcWizardProps) {
  const { t, i18n } = useTranslation();
  const [step, setStep] = useState<Step>(1);
  /** A connected controller: the popup opens on its wiring and edits go live. */
  const [manage, setManage] = useState(false);
  /** New PLC: the unit it connects to (its key belongs to that unit). */
  const [connectedId, setConnectedId] = useState<string | null>(null);
  /** Plan another side saved while this draft has unsent edits. */
  const [incoming, setIncoming] = useState<CloudPlan | null>(null);
  /** The "are you sure" review of what a send changes on the controller. */
  const [review, setReview] = useState<{
    next: CloudPlan;
    changes: PlanChange[];
  } | null>(null);
  const [maxStep, setMaxStep] = useState<Step>(1);
  const [ctrl, setCtrl] = useState<EdgeControllerConfig>(() =>
    defaultControllerConfig(),
  );
  /** The PLC ID as P&ID tag parts (class, number, area, suffix, description). */
  const [idTag, setIdTag] = useState<TagDraft>(EMPTY_TAG);
  const [pollText, setPollText] = useState("2500");
  const [data, setData] = useState<WiringSetupData>(() =>
    emptySetupData("raspberry_pi"),
  );
  const [setups, setSetups] = useState<WiringSetup[]>([]);
  const [setupsState, setSetupsState] = useState<
    "loading" | "ready" | "missing" | "error"
  >("loading");
  const [setupsError, setSetupsError] = useState<string | null>(null);
  const [setupId, setSetupId] = useState<string | null>(null);
  /** Name field of "Save as new" (null while closed). */
  const [newName, setNewName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [guideBusy, setGuideBusy] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [token, setToken] = useState<InstallToken | null>(null);
  const [tokenStatus, setTokenStatus] = useState<InstallTokenStatus | null>(
    null,
  );
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [reinstall, setReinstall] = useState(false);
  const [cloud, setCloud] = useState<CloudPlan | null>(null);
  // True after "Re-assign all channels": the draft knowingly re-packs every signal.
  const [repack, setRepack] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [fitHeight, setFitHeight] = useState<number | null>(null);
  const [report, setReport] = useState<PlantIoReport | null>(null);
  const [testedSymbol, setTestedSymbol] = useState<string | null>(null);
  const [picking, setPicking] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  /** Choices as last opened, saved or sent; closing with other choices asks first. */
  const [baseline, setBaseline] = useState("");
  const lastSentRef = useRef("");
  /** Revision of the plan this draft is based on (0: none / before revisions). */
  const loadedRevRef = useRef(0);
  /** Ignore polled plans briefly after our own write (a stale read would flicker). */
  const holdPollUntilRef = useRef(0);
  const remoteHandlerRef = useRef<(plan: CloudPlan) => void>(() => undefined);

  // The parent hands in fresh objects on every poll. Read them through refs
  // so the form is only reset when the wizard opens.
  const deviceRef = useRef(device);
  deviceRef.current = device;
  const plantDevicesRef = useRef(plantDevices);
  plantDevicesRef.current = plantDevices;
  const controllerIdsRef = useRef(controllerIds);
  controllerIdsRef.current = controllerIds;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const deviceId = device?.id ?? null;

  const pairedId = tokenStatus?.deviceId ?? null;
  const anchorId = deviceId ?? pairedId;
  const anchorDevice = useMemo(
    () =>
      anchorId
        ? (plantDevices.find((d) => d.id === anchorId) ??
          (anchorId === deviceId ? device : null))
        : null,
    [anchorId, plantDevices, deviceId, device],
  );
  /** The unit the PLC connects to: the one the wizard opened on, or the one picked in step 1. */
  const targetId = deviceId ?? connectedId;
  const targetDevice = useMemo(
    () =>
      targetId
        ? (plantDevices.find((d) => d.id === targetId) ??
          (targetId === deviceId ? device : null))
        : null,
    [targetId, plantDevices, deviceId, device],
  );
  /** Units a new PLC can connect to: process units the user may administer. */
  const unitChoices = useMemo(
    () =>
      plantDevices
        .filter((d) => !isInlineFittingDevice(d) && canAdminDevice(d.role))
        .map((d) => ({
          device: d,
          label: parsePlantTag(d.config)?.full || d.name,
        }))
        .sort((a, b) =>
          a.label.localeCompare(b.label, undefined, {
            numeric: true,
            sensitivity: "base",
          }),
        ),
    [plantDevices],
  );
  const anchorElsewhere =
    !deviceId &&
    Boolean(pairedId) &&
    Boolean(tokenStatus?.devicePlantId) &&
    tokenStatus?.devicePlantId !== plant.id;
  const live = usePlcLive(open ? anchorId : null);
  const anchorCreds = credentials.filter((c) => c.device_id === anchorId);
  const anchorPaired =
    Boolean(anchorId) && (anchorCreds.length > 0 || Boolean(pairedId));
  const anchorOnline =
    Boolean(live?.online) ||
    anchorCreds.some(
      (c) =>
        c.last_used_at && Date.now() - Date.parse(c.last_used_at) < ONLINE_MS,
    );

  const canEdit = device
    ? canAdminDevice(device.role)
    : canAdminPlant(plant.role);
  const canEditAnchor = anchorDevice
    ? canAdminDevice(anchorDevice.role)
    : false;
  const platformMeta = CONTROLLER_PLATFORM_BY_ID[ctrl.platform];
  const planPlatform: PlanPlatform | null = isPlanPlatform(ctrl.platform)
    ? ctrl.platform
    : null;
  const idTagValue = tagFromDraft(idTag);
  const unitId = idTagValue ? normalizePlcUnitId(idTagValue.full) : "";
  const plcId = unitId || "PLC";
  // The connected unit's current controller doesn't count: this PLC replaces it.
  const idOwner = unitId
    ? findPlcIdOwner(controllerIds, unitId, anchorId ?? targetId)
    : null;
  const idOwnerDevice = idOwner
    ? plantDevices.find((d) => d.id === idOwner.ownerId)
    : undefined;
  const idConflict = idOwner
    ? t("plcWizard.idTaken", {
        id: unitId,
        unit: idOwnerDevice
          ? parsePlantTag(idOwnerDevice.config)?.full || idOwnerDevice.name
          : idOwner.ownerId,
      })
    : null;

  useEffect(() => {
    if (!open) return;
    const all = plantDevicesRef.current;
    const given = deviceRef.current;
    const fresh = given ? (all.find((d) => d.id === given.id) ?? given) : null;
    const parsed = fresh
      ? parseControllerConfig(fresh.config)
      : defaultControllerConfig("raspberry_pi");
    // The ID the controller's card shows; a new PLC gets the next free one.
    const ids = controllerIdsRef.current;
    const shown = fresh ? ids.byDevice.get(fresh.id) : undefined;
    const initialTag =
      (parsed.unit_id && parsed.tag) ||
      tagFromString(shown?.id ?? parsed.unit_id ?? nextFreePlcId(ids)) ||
      tagFromString(nextFreePlcId(ids));
    setCtrl(parsed);
    setIdTag(
      initialTag
        ? tagDraftFrom(initialTag, !parsed.unit_id)
        : {
            ...EMPTY_TAG,
            number: nextPlcNumber(ids, "PLC", "", fresh?.id ?? null),
          },
    );
    setPollText(String(parsed.poll_ms ?? 2500));

    const platform = isPlanPlatform(parsed.platform) ? parsed.platform : null;
    const sent = fresh ? readDevicePlan(fresh.config) : null;
    // A new PLC connects to the only unit it can, or waits for the pick in step 1.
    const choices = all.filter(
      (d) => !isInlineFittingDevice(d) && canAdminDevice(d.role),
    );
    const target =
      fresh?.id ?? (choices.length === 1 ? (choices[0]?.id ?? null) : null);
    // A new PLC takes over the wiring its unit has now (wired channels stay).
    const targetPlan =
      !fresh && target
        ? readDevicePlan(all.find((d) => d.id === target)?.config)
        : null;
    let initial: WiringSetupData;
    if (platform && sent && sent.platform === platform) {
      initial = setupDataFromCloudPlan(sent);
    } else {
      // Without a plan the PLC starts with its connected unit only; step 1
      // adds the other units it controls.
      initial = {
        ...emptySetupData(platform ?? "raspberry_pi"),
        disabled: collectPlanSignals(all)
          .filter((s) => s.deviceId !== target)
          .map((s) => s.id),
      };
    }
    if (
      platform &&
      platform !== "raspberry_pi" &&
      fresh &&
      "controller" in fresh.config
    ) {
      const counts = moduleCountsFromList(parsed.modules);
      if (Object.keys(counts).length > 0)
        initial = { ...initial, moduleCounts: counts };
    }
    setData(initial);
    setRepack(false);
    setBaseline(choiceSignature(parsed.platform, initial));
    setSetupId(sent?.setup_id ?? null);
    const connected = Boolean(fresh && ids.byDevice.get(fresh.id)?.bound);
    setManage(connected);
    setConnectedId(fresh ? null : target);
    setIncoming(null);
    setReview(null);
    loadedRevRef.current = sent?.revision ?? targetPlan?.revision ?? 0;
    holdPollUntilRef.current = 0;
    setStep(connected ? 2 : 1);
    setMaxStep(connected ? 4 : 1);
    setNewName(null);
    setBusy(false);
    setError(null);
    setNotice(null);
    setToken(null);
    setTokenStatus(null);
    setTokenError(null);
    setCopied(false);
    setReinstall(false);
    setCloud(sent ?? targetPlan);
    setReport(null);
    setTestedSymbol(null);
    setPicking(null);
    setHighlight(null);
    lastSentRef.current = "";
    // Reset when the wizard opens or switches device, nothing else.
  }, [open, deviceId]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setSetupsState("loading");
    setSetupsError(null);
    listWiringSetups(plant.id)
      .then((list) => {
        if (!active) return;
        setSetups(sortSetups(list));
        setSetupsState("ready");
        setSetupId((id) => (id && list.some((s) => s.id === id) ? id : null));
      })
      .catch((err: unknown) => {
        if (!active) return;
        setSetups([]);
        setSetupId(null);
        if (isMissingPlcSetupStorage(err)) {
          setSetupsState("missing");
        } else {
          setSetupsState("error");
          setSetupsError(errorText(err));
        }
      });
    return () => {
      active = false;
    };
  }, [open, plant.id]);

  const closeRef = useRef(onClose);
  const reviewOpenRef = useRef(false);
  reviewOpenRef.current = review !== null;
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (reviewOpenRef.current) {
        setReview(null);
        return;
      }
      if (picking) {
        setPicking(null);
        return;
      }
      closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, picking]);

  // --- Plan ---------------------------------------------------------------

  // A signal already sent to this controller keeps the symbol it was sent
  // with. The symbol comes from the unit's tag, but the controller keys its
  // running channels by it: after a tag change the database updates the tag
  // in the sent plan and leaves the symbols, so the wizard must too (a new
  // symbol would count as a moved channel and switch the output off).
  const sentSymbols = useMemo(
    () => new Map((cloud?.rows ?? []).map((r) => [r.signal_id, r.symbol])),
    [cloud],
  );
  const signals = useMemo(() => {
    if (!open) return [];
    return collectPlanSignals(plantDevices).map((s) => {
      const sent = sentSymbols.get(s.id);
      return sent && sent !== s.symbol ? { ...s, symbol: sent } : s;
    });
  }, [open, plantDevices, sentSymbols]);
  const signalById = useMemo(
    () => new Map(signals.map((s) => [s.id, s])),
    [signals],
  );
  /** Signals per unit, in plant order. */
  const signalsByUnit = useMemo(() => {
    const map = new Map<string, PlanSignal[]>();
    for (const s of signals) {
      map.set(s.deviceId, [...(map.get(s.deviceId) ?? []), s]);
    }
    return map;
  }, [signals]);
  const describe = useCallback(
    (id: string) => {
      const s = signalById.get(id);
      return s ? `${s.tag} · ${t(s.labelKey, s.labelParams)}` : id;
    },
    [signalById, t],
  );
  const shortLabel = useCallback(
    (id: string) => {
      const s = signalById.get(id);
      return s ? `${s.tag} ${t(s.labelKey, s.labelParams)}` : id;
    },
    [signalById, t],
  );

  const plan = useMemo(() => {
    if (!open || !planPlatform) return null;
    // Signals already wired on this controller keep the channel they are wired
    // to. Only a channel picked by hand (overrides win over everything) or
    // "Re-assign all channels" moves them; an automatic channel never does.
    const sentPins: Record<string, string> = {};
    if (cloud && cloud.platform === planPlatform && !repack) {
      for (const row of cloud.rows) sentPins[row.signal_id] = planRowPin(row);
    }
    const setup = Object.keys(sentPins).length
      ? { ...data, assignments: { ...data.assignments, ...sentPins } }
      : data;
    return buildPlanFromSetup(signals, planPlatform, setup);
  }, [open, signals, planPlatform, data, cloud, repack]);

  // Remember every assigned channel so wired channels never move.
  // Only a plan built from the current draft may write here (a plan from the
  // render before the wizard loaded its device would overwrite the sent
  // channels), and channels are only added or updated, never forgotten: a
  // signal missing from one rebuild (a device briefly absent while the plant
  // reloads) keeps its channel for when it comes back.
  const planAssignments = plan ? JSON.stringify(plan.assignments) : null;
  useEffect(() => {
    if (!open || planAssignments === null || signals.length === 0) return;
    const builtFrom = data;
    const next = JSON.parse(planAssignments) as Record<string, string>;
    setData((prev) => {
      if (prev !== builtFrom) return prev;
      const merged = { ...prev.assignments, ...next };
      return JSON.stringify(merged) === JSON.stringify(prev.assignments)
        ? prev
        : { ...prev, assignments: merged };
    });
  }, [open, planAssignments, signals.length, data]);

  const includeFeedback = useMemo(
    () => new Set(data.feedback),
    [data.feedback],
  );
  const disabledSet = useMemo(() => new Set(data.disabled), [data.disabled]);
  const analogTemp = useMemo(() => new Set(data.analogTemp), [data.analogTemp]);
  const rowBySignal = useMemo(
    () => new Map((plan?.rows ?? []).map((r) => [r.signal.id, r])),
    [plan],
  );
  const conflictsBySignal = useMemo(() => {
    const map = new Map<string, PlanConflict[]>();
    for (const c of plan?.conflicts ?? []) {
      map.set(c.signalId, [...(map.get(c.signalId) ?? []), c]);
    }
    return map;
  }, [plan]);
  const issues = useMemo(() => {
    const seen = new Set<string>();
    const out: PlanConflict[] = [];
    for (const c of plan?.conflicts ?? []) {
      const key =
        c.kind === "taken" ? `taken:${c.pin}` : `${c.kind}:${c.signalId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(c);
    }
    return out;
  }, [plan]);

  /**
   * Signals another controller of the plant already has in its plan. The
   * connected unit's own plan doesn't count: this PLC's send replaces it.
   */
  const claimedBy = useMemo(() => {
    const map = new Map<string, string>();
    const own = anchorId ?? targetId;
    for (const d of plantDevices) {
      if (d.id === own) continue;
      const sent = readDevicePlan(d.config);
      if (!sent) continue;
      const label =
        controllerIds.byDevice.get(d.id)?.id ??
        (parsePlantTag(d.config)?.full || d.name);
      for (const r of sent.rows) if (r.signal_id) map.set(r.signal_id, label);
    }
    return map;
  }, [plantDevices, anchorId, targetId, controllerIds]);
  const claimedCount = (plan?.rows ?? []).filter((r) =>
    claimedBy.has(r.signal.id),
  ).length;

  const selectedSetup = setups.find((s) => s.id === setupId) ?? null;
  const dirty = selectedSetup
    ? setupSignature(ctrl.platform, data) !==
      setupSignature(selectedSetup.platform, selectedSetup.data)
    : false;
  const setupUsers = useMemo(
    () =>
      selectedSetup
        ? plantDevices
            .filter(
              (d) => readDevicePlan(d.config)?.setup_id === selectedSetup.id,
            )
            .map(
              (d) =>
                controllerIds.byDevice.get(d.id)?.id ??
                (parsePlantTag(d.config)?.full || d.name),
            )
        : [],
    [plantDevices, selectedSetup, controllerIds],
  );

  const pickingRow = picking ? rowBySignal.get(picking) : undefined;
  const pickingInfo =
    picking && pickingRow ? { signalId: picking, cls: pickingRow.cls } : null;

  // --- Install token ------------------------------------------------------

  const tokenId = token?.tokenId ?? null;
  const tokenUsed = Boolean(tokenStatus?.usedAt);
  useEffect(() => {
    if (!open || !tokenId || tokenUsed) return;
    let active = true;
    const pull = () =>
      getInstallTokenStatus(tokenId)
        .then((st) => {
          if (active && st) setTokenStatus(st);
        })
        .catch(() => undefined);
    void pull();
    const timer = window.setInterval(pull, POLL_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [open, tokenId, tokenUsed]);

  // Once paired, reload the plant so the controller's device shows up here.
  useEffect(() => {
    if (pairedId) void onSavedRef.current();
  }, [pairedId]);

  // --- Controller state (send step) ----------------------------------------

  // A connected controller is watched on every step: the Pi can change the
  // wiring at any time and this popup has to follow.
  useEffect(() => {
    if (!open || !anchorId || !(step === 4 || manage)) return;
    let active = true;
    const pull = () =>
      fetchControllerState(anchorId)
        .then((st) => {
          if (!active || !st) return;
          setReport(st.report);
          // Skip reads that started before our own last write.
          if (Date.now() < holdPollUntilRef.current) return;
          const remote = st.plan;
          if (remote && remote.revision < loadedRevRef.current) return;
          setCloud(remote);
          if (manage && remote && remote.revision > loadedRevRef.current) {
            remoteHandlerRef.current(remote);
          }
        })
        .catch(() => undefined);
    void pull();
    const timer = window.setInterval(pull, POLL_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [open, step, anchorId, manage]);

  // Every step except the wiring gets the height its content needs; the
  // wiring step keeps the large fixed size for the signal list and board.
  useLayoutEffect(() => {
    if (!open || step === 2) {
      setFitHeight(null);
      return;
    }
    const dialog = dialogRef.current;
    const stage = stageRef.current;
    const body = stage?.firstElementChild as HTMLElement | null;
    if (!dialog || !stage || !body) return;
    const measure = () => {
      const top = body.getBoundingClientRect().top;
      let bottom = 0;
      for (const child of Array.from(body.children)) {
        bottom = Math.max(
          bottom,
          child.getBoundingClientRect().bottom - top + body.scrollTop,
        );
      }
      const padBottom = parseFloat(getComputedStyle(body).paddingBottom) || 0;
      const chrome =
        dialog.getBoundingClientRect().height -
        stage.getBoundingClientRect().height;
      const next = Math.max(360, Math.ceil(chrome + bottom + padBottom));
      setFitHeight((prev) =>
        prev !== null && Math.abs(prev - next) < 2 ? prev : next,
      );
    };
    const sizes = new ResizeObserver(measure);
    const watch = () => {
      sizes.disconnect();
      for (const child of Array.from(body.children)) sizes.observe(child);
    };
    const added = new MutationObserver(() => {
      watch();
      measure();
    });
    watch();
    added.observe(body, { childList: true });
    measure();
    return () => {
      sizes.disconnect();
      added.disconnect();
    };
  }, [open, step]);

  const handledOpiSeqRef = useRef<number | null>(null);

  useEffect(() => {
    if (!open || !opiNav || opiNav.destination !== "plc_wizard") return;
    const wantedStep: Step =
      opiNav.wizard_step === "controller"
        ? 1
        : opiNav.wizard_step === "install"
          ? 3
          : opiNav.wizard_step === "send"
            ? 4
            : 2;

    if (!device && opiNav.device_id) {
      const candidate = plantDevices.find((d) => d.id === opiNav.device_id);
      if (candidate && !isInlineFittingDevice(candidate)) {
        setConnectedId((prev) => prev ?? candidate.id);
      }
    }

    setPicking(null);
    setStep(wantedStep);
    setMaxStep((prev) => (wantedStep > prev ? wantedStep : prev));

    if (wantedStep === 2 && (opiNav.signal || opiNav.device_id)) {
      if (signals.length === 0) return;
      if (handledOpiSeqRef.current === opiNav.seq) return;
      handledOpiSeqRef.current = opiNav.seq;

      const matched = matchWizardSignal(
        signals,
        opiNav.device_id ?? null,
        opiNav.signal ?? null,
      );
      if (matched) {
        // Ensure the signal's unit isn't disabled when spotlighting a non-primary unit's sensor.
        setData((prev) =>
          prev.disabled.includes(matched.id)
            ? {
                ...prev,
                disabled: prev.disabled.filter((id) => id !== matched.id),
              }
            : prev,
        );
        setHighlight(matched.id);
        setOpiSpotlight({
          selectors: [`[data-wire-sig="${matched.id}"]`],
          fallbackSelectors: [
            `[data-wire-group="${matched.deviceId}"]`,
            '[data-opi="plc-signals"]',
            ".plc-wiz",
          ],
          label: opiNav.label || describe(matched.id),
          pad: 5,
          radius: 12,
          delayMs: 140,
        });
      }
      return;
    }

    handledOpiSeqRef.current = opiNav.seq;
  }, [open, opiNav, device, plantDevices, signals, describe]);

  if (!open) return null;

  // --- Helpers -------------------------------------------------------------

  const requestClose = () => {
    if (
      choiceSignature(ctrl.platform, data) !== baseline &&
      !window.confirm(t("plcWizard.closeConfirm"))
    ) {
      return;
    }
    onClose();
  };
  closeRef.current = requestClose;

  const processTag = targetDevice ? parsePlantTag(targetDevice.config) : null;
  const processLabel =
    processTag?.full ||
    processTag?.service ||
    targetDevice?.name ||
    t("controllerPanel.processUnit");

  const hardwareConfig = (): EdgeControllerConfig => {
    const poll = Number.parseInt(pollText, 10);
    const keep = ctrl.modules.filter(
      (m) => !PLAN_REVPI_MODULES.includes(m as PlanModuleType),
    );
    let modules: RevPiModuleId[] =
      platformMeta.family === "revpi" && planPlatform
        ? [
            ...(moduleListFromCounts(
              planPlatform,
              data.moduleCounts,
            ) as RevPiModuleId[]),
            ...keep.filter((m) => m !== "gpio_40pin" && m !== "modbus_io"),
          ]
        : ctrl.modules;
    if (modules.length === 0) modules = [...platformMeta.defaultModules];
    const host = (ctrl.host ?? "").trim();
    return {
      platform: ctrl.platform,
      modules,
      protocol: ctrl.protocol,
      unit_id: unitId,
      ...(idTagValue ? { tag: controllerTagRecord(idTagValue) } : {}),
      poll_ms: Number.isFinite(poll) && poll >= 250 ? poll : 2500,
      ...(host ? { host } : {}),
      offline: parseOfflinePolicy(ctrl.offline),
    };
  };

  const storageError = (err: unknown) =>
    isMissingPlcSetupStorage(err)
      ? t("plcWizard.setupsMissing", { file: PLC_SETUP_SQL })
      : errorText(err);

  const flashRow = (signalId: string) => {
    const el = document.getElementById(`wire-sig-${signalId}`);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.classList.remove("is-flash");
    void el.offsetWidth;
    el.classList.add("is-flash");
    window.setTimeout(() => el.classList.remove("is-flash"), 1200);
  };

  const onSelectPlatform = (next: ControllerPlatform) => {
    const sameModules =
      CONTROLLER_PLATFORM_BY_ID[ctrl.platform].defaultModules.join() ===
      CONTROLLER_PLATFORM_BY_ID[next].defaultModules.join();
    const def = defaultControllerConfig(next);
    setCtrl((prev) => ({
      ...prev,
      platform: next,
      modules: sameModules ? prev.modules : def.modules,
      protocol: sameModules ? prev.protocol : def.protocol,
    }));
    if (!sameModules) {
      // Other hardware: start from its default modules and fresh channels.
      setData((prev) => ({
        ...prev,
        moduleCounts: isPlanPlatform(next) ? defaultModuleCounts(next) : {},
        overrides: {},
        assignments: {},
      }));
      setPicking(null);
    }
  };

  const leaveStep1 = async (): Promise<boolean> => {
    setError(null);
    if (!unitId) {
      setError(t("plcWizard.idRequired"));
      return false;
    }
    if (idConflict) {
      setError(idConflict);
      return false;
    }
    if (!targetId) {
      setError(t("plcWizard.unitRequired"));
      return false;
    }
    if (device && canEdit) {
      setBusy(true);
      try {
        await updateMyDeviceConfig(device.id, { controller: hardwareConfig() });
        notifyDeviceUpdated(device.id);
        await onSaved();
      } catch (err) {
        setError(errorText(err));
        return false;
      } finally {
        setBusy(false);
      }
    }
    return true;
  };

  const makeToken = async () => {
    if (!canAdminPlant(plant.role)) return;
    setTokenError(null);
    if (!targetId) {
      setTokenError(t("plcWizard.unitRequired"));
      return;
    }
    setBusy(true);
    try {
      const hw = hardwareConfig();
      const next = await createInstallToken(plant.id, {
        unit_id: hw.unit_id,
        ...(hw.tag ? { tag: hw.tag } : {}),
        platform: hw.platform,
        modules: hw.modules,
        protocol: hw.protocol,
        poll_ms: hw.poll_ms,
        // The Pi pairs with this unit only and replaces its earlier controller key.
        device_id: targetId,
        replace: true,
      });
      setToken(next);
      setTokenStatus(null);
      setCopied(false);
    } catch (err) {
      setTokenError(storageError(err));
    } finally {
      setBusy(false);
    }
  };

  const goTo = async (next: Step) => {
    if (busy || next === step) return;
    if (step === 1 && next > 1 && !(await leaveStep1())) return;
    // Another controller may have taken the ID while this wizard was open.
    if (next >= 3 && !token && idConflict) {
      setStep(1);
      setError(idConflict);
      return;
    }
    setPicking(null);
    setNotice(null);
    setError(null);
    if (next === 3 && !token && (!anchorPaired || reinstall)) void makeToken();
    setStep(next);
    setMaxStep((m) => (next > m ? next : m));
  };

  const patchData = (patch: Partial<WiringSetupData>) =>
    setData((prev) => ({ ...prev, ...patch }));

  /** Every signal of a unit on (this PLC controls it) or off. */
  const withUnit = (disabled: string[], unit: string, on: boolean) => {
    const ids = new Set((signalsByUnit.get(unit) ?? []).map((s) => s.id));
    const rest = disabled.filter((id) => !ids.has(id));
    return on ? rest : [...rest, ...ids];
  };

  const setUnitControlled = (unit: string, on: boolean) =>
    setData((prev) => ({
      ...prev,
      disabled: withUnit(prev.disabled, unit, on),
    }));

  /**
   * New PLC: pick the unit it connects to. That unit is always controlled;
   * switching to another unit switches the previous one off.
   */
  const chooseUnit = (id: string | null) => {
    const previous = connectedId;
    setConnectedId(id);
    setError(null);
    const picked = id ? plantDevices.find((d) => d.id === id) : undefined;
    // The PLC takes over the unit's current wiring: wired channels stay, and
    // the first send replaces that plan.
    const current = readDevicePlan(picked?.config);
    setCloud(current);
    loadedRevRef.current = current?.revision ?? 0;
    setData((prev) => {
      let disabled = prev.disabled;
      if (previous && previous !== id)
        disabled = withUnit(disabled, previous, false);
      if (id) disabled = withUnit(disabled, id, true);
      return { ...prev, disabled };
    });
  };

  /** A hand-picked channel replaces the signal's old one. */
  const pinSignal = (signalId: string, pin: string | null) =>
    setData((prev) => ({
      ...prev,
      overrides: pin
        ? { ...prev.overrides, [signalId]: pin }
        : omitKey(prev.overrides, signalId),
      assignments: omitKey(prev.assignments, signalId),
    }));

  const applySetup = (id: string) => {
    if (!id) {
      setSetupId(null);
      return;
    }
    if (dirty && !window.confirm(t("plcWizard.setupDiscardConfirm"))) return;
    const s = setups.find((x) => x.id === id);
    if (!s) return;
    if (s.platform !== ctrl.platform) {
      const def = defaultControllerConfig(s.platform);
      setCtrl((prev) => {
        const sameModules =
          CONTROLLER_PLATFORM_BY_ID[prev.platform].defaultModules.join() ===
          def.modules.join();
        return {
          ...prev,
          platform: s.platform,
          modules: sameModules ? prev.modules : def.modules,
          protocol: sameModules ? prev.protocol : def.protocol,
        };
      });
      setNotice(
        t("plcWizard.setupPlatformSwitched", {
          platform: CONTROLLER_PLATFORM_BY_ID[s.platform].shortLabel,
        }),
      );
    }
    setData(s.data);
    setBaseline(choiceSignature(s.platform, s.data));
    setSetupId(s.id);
    setPicking(null);
  };

  const suggestName = () => {
    const base = t("plcWizard.setupNameDefault", { id: plcId });
    const taken = new Set(setups.map((s) => s.name.toLowerCase()));
    if (!taken.has(base.toLowerCase())) return base;
    let n = 2;
    while (taken.has(`${base} ${n}`.toLowerCase())) n += 1;
    return `${base} ${n}`;
  };

  const saveSetup = async () => {
    if (!planPlatform || busy) return;
    if (!selectedSetup) {
      setNewName(suggestName());
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const saved = await updateWiringSetup(selectedSetup.id, {
        platform: planPlatform,
        data,
      });
      setSetups((prev) =>
        sortSetups(prev.map((s) => (s.id === saved.id ? saved : s))),
      );
      setBaseline(choiceSignature(planPlatform, data));
      setNotice(t("plcWizard.setupSavedNotice", { name: saved.name }));
    } catch (err) {
      setError(storageError(err));
    } finally {
      setBusy(false);
    }
  };

  const createSetup = async () => {
    const name = (newName ?? "").trim();
    if (!name || !planPlatform || busy) return;
    if (setups.some((s) => s.name.toLowerCase() === name.toLowerCase())) {
      setError(t("plcWizard.setupNameTaken", { name }));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await createWiringSetup(
        plant.id,
        name,
        planPlatform,
        data,
      );
      setSetups((prev) => sortSetups([...prev, created]));
      setBaseline(choiceSignature(planPlatform, data));
      setSetupId(created.id);
      setNewName(null);
      setNotice(t("plcWizard.setupSavedNotice", { name: created.name }));
    } catch (err) {
      setError(storageError(err));
    } finally {
      setBusy(false);
    }
  };

  const removeSetup = async () => {
    if (!selectedSetup || busy) return;
    if (
      !window.confirm(
        t("plcWizard.setupDeleteConfirm", { name: selectedSetup.name }),
      )
    )
      return;
    setBusy(true);
    setError(null);
    try {
      await deleteWiringSetup(selectedSetup.id);
      setSetups((prev) => prev.filter((s) => s.id !== selectedSetup.id));
      setSetupId(null);
    } catch (err) {
      setError(storageError(err));
    } finally {
      setBusy(false);
    }
  };

  const qrLabelItems: QrLabelItem[] = (() => {
    const list: QrLabelItem[] = [];
    const plcDeviceId = anchorId ?? targetId;
    if (plcDeviceId) {
      list.push({
        deviceId: plcDeviceId,
        tag: plcId,
        title: idTag.service.trim() || platformMeta.label,
        subtitle: platformMeta.shortLabel,
        plantName: plant.name,
        target: "loopcheck",
      });
    }
    const seenUnits = new Set<string>();
    const rows = plan?.rows ?? [];
    for (const r of rows) {
      const unitId = r.signal.deviceId;
      if (seenUnits.has(unitId)) continue;
      seenUnits.add(unitId);
      const dev = plantDevices.find((d) => d.id === unitId);
      if (!dev || dev.type === "pipe_fitting") continue;
      const pTag = parsePlantTag(dev.config);
      list.push({
        deviceId: dev.id,
        tag: pTag?.full || r.signal.tag || dev.name,
        title: pTag?.service || dev.name,
        plantName: plant.name,
        target: "controls",
      });
    }
    if (
      targetDevice &&
      targetDevice.type !== "pipe_fitting" &&
      !seenUnits.has(targetDevice.id)
    ) {
      const pTag = parsePlantTag(targetDevice.config);
      list.push({
        deviceId: targetDevice.id,
        tag: pTag?.full || targetDevice.name,
        title: pTag?.service || targetDevice.name,
        plantName: plant.name,
        target: "controls",
      });
    }
    return list;
  })();

  const downloadGuidePdf = async () => {
    if (!plan || guideBusy) return;
    setGuideBusy(true);
    try {
      const { downloadWiringManualPdf } =
        await import("../../lib/wiringManual");
      downloadWiringManualPdf(plan, {
        plantName: plant.name,
        plcId,
        platformLabel: platformMeta.label,
        t: (key, params) => t(key, params as Record<string, unknown>) as string,
        qrLabels: qrLabelItems,
        qrCopy: {
          sheetTitle: t("qrLabel.pdfTitle"),
          sheetSubtitle: t("qrLabel.pdfSubtitle"),
          controlsBadge: t("qrLabel.badgeControls"),
          loopCheckBadge: t("qrLabel.badgeLoopCheck"),
          scanHintControls: t("qrLabel.scanControls"),
          scanHintLoopCheck: t("qrLabel.scanLoopCheck"),
        },
      });
    } finally {
      setGuideBusy(false);
    }
  };

  const downloadCsv = () => {
    if (!plan) return;
    const blob = new Blob([planToCsv(plan)], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `wiring-${plcId}-${ctrl.platform}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const printSheet = () => {
    if (!plan) return;
    const w = window.open("", "_blank", "width=960,height=720");
    if (!w) return;
    const title = `${plant.name} · ${plcId} · ${platformMeta.label}`;
    const head = [
      t("wiring.terminal"),
      t("wiring.unit"),
      t("wiring.signal"),
      t("wiring.type"),
      t("wiring.symbol"),
    ]
      .map((h) => `<th>${escapeHtml(h)}</th>`)
      .join("");
    const modules = plan.modules
      .filter((m) => m.rows.length > 0)
      .map((m) => {
        const rows = m.rows
          .map(
            (r) =>
              `<tr><td>${escapeHtml(r.terminal)}</td><td>${escapeHtml(r.signal.tag)}</td><td>${escapeHtml(
                t(r.signal.labelKey, r.signal.labelParams),
              )}</td><td>${r.cls.toUpperCase()}</td><td>${escapeHtml(r.signal.symbol)}</td></tr>`,
          )
          .join("");
        const address = m.address
          ? ` <small>${escapeHtml(t("wiring.address"))} ${escapeHtml(m.address)}</small>`
          : "";
        return `<h2>${escapeHtml(m.label)}${address}</h2><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
      })
      .join("");
    const parts = plan.parts
      .map((p) => `<li><b>${p.qty}×</b> ${escapeHtml(p.name)}</li>`)
      .join("");
    w.document.write(
      `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>` +
        "<style>body{font:13px system-ui,sans-serif;margin:24px;color:#111}h1{font-size:18px}" +
        "h2{font-size:14px;margin:18px 0 6px}table{border-collapse:collapse;width:100%}" +
        "th,td{border:1px solid #ccc;padding:4px 6px;text-align:left}" +
        "th{background:#f3f3f3;font-size:11px;text-transform:uppercase}" +
        "td{font-family:ui-monospace,Menlo,monospace;font-size:12px}small{color:#666;font-weight:400}" +
        "h2,table{break-inside:avoid}</style></head><body>" +
        `<h1>${escapeHtml(title)}</h1>${modules}<h2>${escapeHtml(t("wiring.parts"))}</h2><ul>${parts}</ul>` +
        "</body></html>",
    );
    w.document.close();
    w.focus();
    w.print();
  };

  const installCommand = token
    ? `curl -fsSL ${publicSetupOrigin()}${SETUP_SCRIPT_PATH} | sudo bash -s -- --token ${token.token}`
    : "";
  const tokenExpired = token
    ? Date.parse(token.expiresAt) < Date.now() && !tokenUsed
    : false;

  const copyCommand = async () => {
    if (!installCommand) return;
    try {
      await navigator.clipboard.writeText(installCommand);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      window.prompt(t("piSetup.copyFallback"), installCommand);
    }
  };

  const currentCloud =
    plan && anchorId ? planToCloud(plan, anchorId, false) : null;
  const planChanged =
    cloud !== null &&
    currentCloud !== null &&
    (cloudPlanSignature(cloud.rows) !== cloudPlanSignature(currentCloud.rows) ||
      cloud.platform !== planPlatform);
  const reportAgeS = report?.at
    ? (Date.now() - new Date(report.at).getTime()) / 1000
    : null;
  const reportOnline = reportAgeS !== null && reportAgeS < 30;
  const ctrlState: "notSent" | "changed" | "running" | "waiting" | "sentOff" =
    !cloud
      ? "notSent"
      : planChanged
        ? "changed"
        : cloud.active
          ? reportOnline
            ? "running"
            : "waiting"
          : "sentOff";

  /** English signal names for the Pi, whatever language the website is in. */
  const labelSignal = (signal: {
    tag: string;
    labelKey: string;
    key: string;
    labelParams?: Record<string, string | number>;
  }) => {
    const en = i18n.getFixedT("en");
    return {
      tag: signal.tag,
      label: String(
        en(signal.labelKey, {
          ...signal.labelParams,
          defaultValue: signal.key,
        }),
      ),
    };
  };

  /** The plan this draft would send. */
  const buildNextPlan = (): CloudPlan | null => {
    if (!plan || !planPlatform || !anchorId) return null;
    return planToCloud(
      plan,
      anchorId,
      cloud?.active ?? false,
      {
        id: selectedSetup?.id ?? null,
        name: selectedSetup?.name ?? null,
        data,
      },
      labelSignal,
    );
  };

  /** Step 1 of a send: show what changes on the controller and ask. */
  const requestSend = () => {
    if (
      !plan ||
      !planPlatform ||
      !anchorId ||
      busy ||
      plan.conflicts.length > 0
    )
      return;
    const next = buildNextPlan();
    if (!next) return;
    const changes = cloud ? diffCloudPlans(cloud, next) : [];
    setError(null);
    setNotice(null);
    setReview({ next, changes });
  };

  /** Step 2: really send. */
  const confirmSend = async () => {
    if (!review || !anchorId || !planPlatform || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const stored = await publishDevicePlan(anchorId, review.next, {
        controller: { ...hardwareConfig() },
        expectedRevision: loadedRevRef.current,
      });
      const saved = stored ?? review.next;
      loadedRevRef.current = saved.revision;
      holdPollUntilRef.current = Date.now() + 3500;
      lastSentRef.current = saved.updated_at;
      setCloud(saved);
      setRepack(false);
      setIncoming(null);
      setReview(null);
      setBaseline(choiceSignature(planPlatform, data));
      setNotice(t("plcWizard.sentOk", { plc: plcId }));
      notifyDeviceUpdated(anchorId);
      await onSaved();
    } catch (err) {
      setReview(null);
      if (isPlanConflict(err)) {
        // Somebody (the Pi) saved wiring since this draft was loaded.
        const latest = await fetchControllerState(anchorId).catch(() => null);
        if (latest?.plan) setIncoming(latest.plan);
        setError(t("plcWizard.conflictChanged"));
      } else {
        setError(storageError(err));
      }
    } finally {
      setBusy(false);
    }
  };

  /** Take the wiring another side saved (replaces this draft). */
  const adoptRemote = (remote: CloudPlan, announce: boolean) => {
    const previous = cloud;
    const adopted = setupDataFromCloudPlan(remote);
    setData(adopted);
    setRepack(false);
    setBaseline(choiceSignature(remote.platform, adopted));
    setSetupId(remote.setup_id);
    setCloud(remote);
    setIncoming(null);
    setPicking(null);
    loadedRevRef.current = remote.revision;
    if (announce) {
      const changes = previous ? diffCloudPlans(previous, remote) : [];
      setNotice(
        t(
          remote.updated_by === "pi"
            ? "plcWizard.updatedFromPi"
            : "plcWizard.updatedElsewhere",
          {
            count: changes.length,
          },
        ),
      );
    }
    if (anchorId) notifyDeviceUpdated(anchorId);
    void onSavedRef.current();
  };

  // The poll above calls this when the stored revision moved on.
  remoteHandlerRef.current = (remote) => {
    const draftIsClean = choiceSignature(ctrl.platform, data) === baseline;
    if (draftIsClean && !review) {
      adoptRemote(remote, true);
    } else {
      setIncoming((prev) =>
        prev && prev.revision >= remote.revision ? prev : remote,
      );
      setNotice(null);
    }
  };

  /** Keep the draft: the next send knowingly replaces what the other side saved. */
  const keepMine = () => {
    if (incoming) loadedRevRef.current = incoming.revision;
    setIncoming(null);
  };

  const setRunning = async (active: boolean) => {
    if (!cloud || !anchorId || busy) return;
    setBusy(true);
    setError(null);
    try {
      const stored = await setDevicePlanActive(anchorId, active);
      holdPollUntilRef.current = Date.now() + 3500;
      setCloud(stored ?? { ...cloud, active });
      notifyDeviceUpdated(anchorId);
    } catch (err) {
      setError(storageError(err));
    } finally {
      setBusy(false);
    }
  };

  const runTest = async (symbol: string, cls: string) => {
    if (!anchorId) return;
    setTestedSymbol(symbol);
    try {
      await requestOutputTest(anchorId, symbol, cls === "do" ? true : 50);
    } catch {
      // The loop check below shows whether the controller picked it up.
    }
    window.setTimeout(() => setTestedSymbol(null), 6000);
  };

  const formatValue = (v: boolean | number | null | undefined) =>
    v === null || v === undefined
      ? "–"
      : typeof v === "boolean"
        ? v
          ? t("common.on")
          : t("common.off")
        : String(Math.round(v * 10) / 10);

  // --- Steps ---------------------------------------------------------------

  /** Step 1 list: the connected unit first, then every other unit with signals. */
  const unitRows = (() => {
    const ids = [...signalsByUnit.keys()].filter((id) => id !== targetId);
    if (targetId) ids.unshift(targetId);
    return ids.map((id) => {
      const list = signalsByUnit.get(id) ?? [];
      const main = list.filter((s) => !s.feedback);
      const on = main.filter((s) =>
        isSignalWired(s, { includeFeedback, disabled: disabledSet }),
      ).length;
      const dev =
        plantDevices.find((d) => d.id === id) ??
        (id === targetId ? targetDevice : null);
      const tag =
        list[0]?.tag ??
        (dev ? parsePlantTag(dev.config)?.full || dev.name : id);
      const name = list[0]?.deviceName ?? dev?.name ?? "";
      const claimed = [
        ...new Set(
          list
            .map((s) => claimedBy.get(s.id))
            .filter((x): x is string => Boolean(x)),
        ),
      ];
      return {
        id,
        tag,
        name: name && name !== tag ? name : "",
        total: main.length,
        on,
        allOn: main.length > 0 && on === main.length,
        connected: id === targetId,
        claimed,
      };
    });
  })();
  const targetPlc = targetId ? controllerIds.byDevice.get(targetId) : undefined;
  const unitHint = device
    ? t("plcWizard.unitFixedHint")
    : unitChoices.length === 0
      ? t("plcWizard.unitNone")
      : t("plcWizard.unitHint");

  const unitsCard = (
    <section className="plc-wiz__card plc-wiz__units" data-opi="plc-units">
      <div className="ctrl-modal__field">
        <span className="ctrl-modal__label" id="plc-wiz-unit-label">
          {t("plcWizard.unitLabel")}
        </span>
        {device ? (
          <p className="plc-wiz__unit-fixed">
            <b className="wire-mono">{processLabel}</b>
            {device.name && device.name !== processLabel ? (
              <span>{device.name}</span>
            ) : null}
          </p>
        ) : (
          <select
            className="ctrl-modal__input"
            aria-labelledby="plc-wiz-unit-label"
            value={connectedId ?? ""}
            disabled={!canEdit || busy || unitChoices.length === 0}
            onChange={(e) => chooseUnit(e.target.value || null)}
          >
            <option value="">{t("plcWizard.unitPlaceholder")}</option>
            {unitChoices.map(({ device: d, label }) => {
              const plc = controllerIds.byDevice.get(d.id);
              const name = d.name && d.name !== label ? ` · ${d.name}` : "";
              const has =
                plc?.bound && plc.id
                  ? ` · ${t("plcWizard.unitHasPlcShort", { plc: plc.id })}`
                  : "";
              return (
                <option key={d.id} value={d.id}>
                  {label}
                  {name}
                  {has}
                </option>
              );
            })}
          </select>
        )}
        <p className="wire-hint plc-wiz__unit-hint">{unitHint}</p>
        {!device && targetPlc?.bound && targetPlc.id ? (
          <p className="plc-wiz__callout plc-wiz__unit-hint">
            {t("plcWizard.unitReplaces", {
              unit: processLabel,
              plc: targetPlc.id,
            })}
          </p>
        ) : null}
      </div>
      <div className="ctrl-modal__field">
        <span className="ctrl-modal__label">
          {t("plcWizard.controlsLabel")}
        </span>
        {unitRows.length === 0 ? (
          <p className="wire-hint">{t("plcWizard.controlsNone")}</p>
        ) : (
          <ul className="plc-wiz__unit-list">
            {unitRows.map((row) => (
              <li
                key={row.id}
                data-plc-unit={row.id}
                className={`plc-wiz__unit-row${row.connected ? " is-connected" : ""}`}
              >
                <span className="wire-mono plc-wiz__unit-tag">{row.tag}</span>
                {row.name ? (
                  <span className="plc-wiz__unit-name">{row.name}</span>
                ) : null}
                {row.claimed.map((plc) => (
                  <em
                    key={plc}
                    className="wire-sig__claimed"
                    title={t("plcWizard.claimedHint", { plc })}
                  >
                    {t("plcWizard.claimed", { plc })}
                  </em>
                ))}
                <span className="plc-wiz__unit-count">
                  {row.total > 0
                    ? t("plcWizard.controlsCount", {
                        on: row.on,
                        total: row.total,
                      })
                    : t("plcWizard.controlsNoSignals")}
                </span>
                {row.connected ? (
                  <span className="plc-wiz__badge is-ok">
                    {t("plcWizard.controlsConnected")}
                  </span>
                ) : (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={row.allOn}
                    aria-label={t("plcWizard.controlsToggle", {
                      unit: row.tag,
                    })}
                    title={t("plcWizard.controlsToggle", { unit: row.tag })}
                    disabled={!canEdit || busy}
                    className={`wire-tog${row.allOn ? " is-on" : ""}`}
                    onClick={() => setUnitControlled(row.id, !row.allOn)}
                  >
                    <span className="wire-tog__thumb" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="wire-hint plc-wiz__unit-hint">
          {t("plcWizard.controlsHint")}
        </p>
      </div>
    </section>
  );

  const stepController = (
    <div className="plc-wiz__body plc-wiz__body--form">
      {!canEdit ? (
        <p className="plc-wiz__callout">{t("plcWizard.readOnly")}</p>
      ) : null}
      <section className="plc-wiz__card plc-wiz__id-card" data-opi="plc-tag">
        <TagBuilder
          idPrefix="plc-wiz-tag"
          value={idTag}
          onChange={(next) => {
            setIdTag(next);
            setError(null);
          }}
          presets={PLC_TAG_PRESETS}
          nextNumber={(type, area) =>
            nextPlcNumber(controllerIds, type, area, anchorId ?? targetId)
          }
          conflict={idConflict}
          disabled={!canEdit || busy}
          label={t("controllerPanel.plcIdLabel")}
          presetsLabel={t("plcWizard.tagClass")}
          typePlaceholder="PLC"
          servicePlaceholder={t("plcWizard.servicePlaceholder")}
          hint={
            targetDevice
              ? t("controllerPanel.plcIdHint", { unit: processLabel })
              : t("plcWizard.plcIdHintNew")
          }
        />
      </section>

      {unitsCard}

      <section className="plc-wiz__card" data-opi="plc-platform">
        <p className="ctrl-modal__label">
          {t("controllerPanel.platformLabel")}
        </p>
        <PlatformPicker
          platforms={CONTROLLER_PLATFORMS.map((p) => p.id)}
          value={ctrl.platform}
          disabled={!canEdit || busy}
          onChange={onSelectPlatform}
        />
      </section>

      <section className="plc-wiz__card" data-opi="plc-modules">
        <p className="ctrl-modal__label">{t("controllerPanel.modulesLabel")}</p>
        {platformMeta.family === "revpi" ? (
          <ModuleSteppers
            counts={data.moduleCounts}
            disabled={!canEdit || busy}
            onChange={(type, count) =>
              patchData({
                moduleCounts: { ...data.moduleCounts, [type]: count },
              })
            }
          />
        ) : (
          <p className="wire-hint">
            {platformMeta.family === "rpi"
              ? t("plcWizard.modulesPi")
              : t("plcWizard.modulesPlc")}
          </p>
        )}
      </section>

      <details
        className="plc-wiz__card plc-wiz__advanced"
        data-opi="plc-advanced"
      >
        <summary>{t("plcWizard.advanced")}</summary>
        <div className="ctrl-modal__row2">
          <label className="ctrl-modal__field">
            <span className="ctrl-modal__label">
              {t("controllerPanel.protocolLabel")}
            </span>
            <select
              className="ctrl-modal__input"
              value={ctrl.protocol}
              disabled={!canEdit || busy}
              onChange={(e) =>
                setCtrl((prev) => ({
                  ...prev,
                  protocol: e.target.value as ControllerProtocol,
                }))
              }
            >
              {CONTROLLER_PROTOCOLS.map((proto) => (
                <option key={proto.id} value={proto.id}>
                  {proto.label}
                </option>
              ))}
            </select>
          </label>
          <label className="ctrl-modal__field">
            <span className="ctrl-modal__label">
              {t("controllerPanel.hostLabel")}
            </span>
            <input
              className="ctrl-modal__input ctrl-modal__input--mono"
              value={ctrl.host ?? ""}
              placeholder={
                platformMeta.family === "rpi"
                  ? "rpi-reactor01.local"
                  : "revpi-mbr01.local"
              }
              disabled={!canEdit || busy}
              onChange={(e) =>
                setCtrl((prev) => ({ ...prev, host: e.target.value }))
              }
            />
          </label>
          <label className="ctrl-modal__field">
            <span className="ctrl-modal__label">
              {t("controllerPanel.pollLabel")}
            </span>
            <input
              className="ctrl-modal__input ctrl-modal__input--mono"
              type="number"
              min={250}
              step={250}
              value={pollText}
              disabled={!canEdit || busy}
              onChange={(e) => setPollText(e.target.value)}
            />
          </label>
          <label className="ctrl-modal__field">
            <span className="ctrl-modal__label">
              {t("controllerPanel.offlineModeLabel")}
            </span>
            <select
              className="ctrl-modal__input"
              value={(ctrl.offline ?? DEFAULT_OFFLINE_POLICY).mode}
              disabled={!canEdit || busy}
              onChange={(e) =>
                setCtrl((prev) => ({
                  ...prev,
                  offline: {
                    ...(prev.offline ?? DEFAULT_OFFLINE_POLICY),
                    mode: e.target.value as OfflineHoldMode,
                  },
                }))
              }
            >
              <option value="hold">
                {t("controllerPanel.offlineModeHold")}
              </option>
              <option value="shutdown">
                {t("controllerPanel.offlineModeShutdown")}
              </option>
            </select>
          </label>
        </div>
      </details>
    </div>
  );

  const unsentCount =
    cloud && plan && anchorId
      ? diffCloudPlans(cloud, planToCloud(plan, anchorId, cloud.active)).length
      : 0;
  /**
   * Controller state of a connected PLC, at the right of the setup bar: one
   * chip (the number of unsent changes when there are any), then the revision.
   */
  const chipState = unsentCount > 0 ? "changed" : ctrlState;
  const ctrlStatus = manage ? (
    <div className="plc-wiz__ctrl-status">
      <span className={`plc-wiz__state is-${chipState}`}>
        {plcId} ·{" "}
        {unsentCount > 0
          ? t("plcWizard.unsent", { count: unsentCount })
          : t(`wiring.state.${ctrlState}`)}
      </span>
      {cloud ? (
        <span className="plc-wiz__ctrl-meta">
          {t("plcWizard.revision", { rev: cloud.revision || 1 })}
          {" · "}
          {t("plcWizard.lastChange", {
            who:
              cloud.updated_by === "pi"
                ? t("plcWizard.byPi")
                : t("plcWizard.byWeb"),
            time: cloud.updated_at
              ? new Date(cloud.updated_at).toLocaleTimeString([], {
                  hour: "numeric",
                  minute: "2-digit",
                })
              : "–",
          })}
        </span>
      ) : null}
    </div>
  ) : null;

  const setupsBar = (
    <div className="plc-wiz__setups" data-opi="plc-setups">
      <label className="plc-wiz__setup-field">
        <span className="ctrl-modal__label">{t("plcWizard.setup")}</span>
        <select
          className="ctrl-modal__input"
          value={setupId ?? ""}
          disabled={busy || setupsState !== "ready"}
          onChange={(e) => applySetup(e.target.value)}
        >
          <option value="">{t("plcWizard.setupDraft")}</option>
          {setups.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} · {CONTROLLER_PLATFORM_BY_ID[s.platform].shortLabel}
            </option>
          ))}
        </select>
      </label>
      {newName !== null ? (
        <form
          className="plc-wiz__setup-new"
          onSubmit={(e) => {
            e.preventDefault();
            void createSetup();
          }}
        >
          <input
            className="ctrl-modal__input"
            value={newName}
            autoFocus
            maxLength={80}
            aria-label={t("plcWizard.setupName")}
            placeholder={t("plcWizard.setupName")}
            onChange={(e) => setNewName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setNewName(null);
              }
            }}
          />
          <button
            type="submit"
            className="plc-wiz__btn plc-wiz__btn--accent"
            disabled={busy || !newName.trim()}
          >
            {t("plcWizard.setupCreate")}
          </button>
          <button
            type="button"
            className="plc-wiz__btn"
            onClick={() => setNewName(null)}
          >
            {t("common.cancel")}
          </button>
        </form>
      ) : (
        <div className="plc-wiz__setup-actions">
          <button
            type="button"
            className="plc-wiz__btn plc-wiz__btn--accent"
            disabled={
              !canEdit ||
              busy ||
              setupsState !== "ready" ||
              (Boolean(selectedSetup) && !dirty)
            }
            onClick={() => void saveSetup()}
          >
            {t("plcWizard.setupSave")}
          </button>
          <button
            type="button"
            className="plc-wiz__btn"
            disabled={!canEdit || busy || setupsState !== "ready"}
            onClick={() => setNewName(suggestName())}
          >
            {t("plcWizard.setupSaveAs")}
          </button>
          <button
            type="button"
            className="plc-wiz__btn plc-wiz__btn--danger"
            disabled={!canEdit || busy || !selectedSetup}
            onClick={() => void removeSetup()}
          >
            {t("plcWizard.setupDelete")}
          </button>
        </div>
      )}
      <span
        className={`plc-wiz__setup-state${
          selectedSetup ? (dirty ? " is-dirty" : " is-saved") : ""
        }`}
      >
        {setupsState === "loading"
          ? t("common.loading")
          : selectedSetup
            ? dirty
              ? t("plcWizard.setupDirty")
              : setupUsers.length > 0
                ? t("plcWizard.setupUsedBy", { list: setupUsers.join(", ") })
                : t("plcWizard.setupSaved")
            : t("plcWizard.setupNotSaved")}
      </span>
      {ctrlStatus}
      {setupsState === "missing" ? (
        <p className="plc-wiz__callout plc-wiz__setups-msg">
          {t("plcWizard.setupsMissing", { file: PLC_SETUP_SQL })}
        </p>
      ) : setupsState === "error" ? (
        <p className="plc-wiz__callout plc-wiz__callout--error plc-wiz__setups-msg">
          {t("plcWizard.setupsError", { error: setupsError ?? "" })}
        </p>
      ) : null}
    </div>
  );

  /** Nothing to send: the controller already runs exactly this wiring. */
  const nothingToSend = cloud !== null && unsentCount === 0 && !planChanged;
  const syncBar =
    manage && incoming ? (
      <div className="plc-wiz__sync">
        {incoming ? (
          <div className="plc-wiz__incoming" role="status">
            <div>
              <strong>
                {t(
                  incoming.updated_by === "pi"
                    ? "plcWizard.incomingPi"
                    : "plcWizard.incomingWeb",
                  {
                    plc: plcId,
                  },
                )}
              </strong>
              <span>{t("plcWizard.incomingHint")}</span>
            </div>
            <div className="plc-wiz__incoming-actions">
              <button
                type="button"
                className="plc-wiz__btn plc-wiz__btn--accent"
                onClick={() => adoptRemote(incoming, true)}
              >
                {t("plcWizard.loadTheirs")}
              </button>
              <button type="button" className="plc-wiz__btn" onClick={keepMine}>
                {t("plcWizard.keepMine")}
              </button>
            </div>
          </div>
        ) : null}
      </div>
    ) : null;

  /** The wiring step has a plan to show, print and download. */
  const wiringReady = Boolean(planPlatform && plan && signals.length > 0);

  const stepWiring = !planPlatform ? (
    <div className="plc-wiz__body plc-wiz__body--form">
      <section className="plc-wiz__card plc-wiz__empty">
        <p>{t("plcWizard.noWiringPlc")}</p>
      </section>
    </div>
  ) : signals.length === 0 || !plan ? (
    <div className="plc-wiz__body plc-wiz__body--form">
      <section className="plc-wiz__card plc-wiz__empty">
        <p>{t("wiring.noSignals")}</p>
      </section>
    </div>
  ) : (
    <div className="plc-wiz__body plc-wiz__body--wiring">
      {syncBar}
      {setupsBar}
      <div className="plc-wiz__split">
        <div
          className="plc-wiz__pane plc-wiz__pane--signals"
          data-opi="plc-signals"
        >
          <div className="plc-wiz__pane-head">
            <strong>{t("plcWizard.signals")}</strong>
            <div className="plc-wiz__pills">
              {ELECTRICAL_CLASSES.map((cls) => (
                <span
                  key={cls}
                  className="wire-pill"
                  data-class={cls}
                  title={t(`wiring.class.${cls}`)}
                >
                  <strong>
                    <RollNumber value={plan.counts[cls]} />
                  </strong>{" "}
                  {cls.toUpperCase()}
                </span>
              ))}
            </div>
          </div>
          <SignalList
            signals={signals}
            isWired={(sig) =>
              isSignalWired(sig, { includeFeedback, disabled: disabledSet })
            }
            rowBySignal={rowBySignal}
            analogTemp={analogTemp}
            platform={planPlatform}
            disabled={!canEdit}
            onToggle={(sig, on) =>
              sig.feedback
                ? patchData({ feedback: toggleId(data.feedback, sig.id, on) })
                : patchData({ disabled: toggleId(data.disabled, sig.id, !on) })
            }
            onToggleGroup={(group, on) => {
              let next = data.disabled;
              for (const sig of group) next = toggleId(next, sig.id, !on);
              patchData({ disabled: next });
            }}
            onProbe={(id, analog) =>
              setData((prev) => ({
                ...prev,
                analogTemp: toggleId(prev.analogTemp, id, analog),
                overrides: omitKey(prev.overrides, id),
                assignments: omitKey(prev.assignments, id),
              }))
            }
            options={plan.options}
            overrides={data.overrides}
            conflicts={conflictsBySignal}
            claimedBy={claimedBy}
            describe={describe}
            onPin={pinSignal}
            onResolve={(id) => pinSignal(id, null)}
            picking={picking}
            onPick={setPicking}
            highlight={highlight}
            onHover={setHighlight}
          />
        </div>

        <div
          className="plc-wiz__pane plc-wiz__pane--board"
          data-opi="plc-board"
        >
          {issues.length > 0 ? (
            <section
              className="plc-wiz__issues is-bad"
              data-opi="plc-conflicts"
              aria-live="polite"
            >
              <strong>
                {t("plcWizard.conflicts", { count: issues.length })}
              </strong>
              <ul>
                {issues.map((c) => (
                  <li key={`${c.kind}:${c.pin}:${c.signalId}`}>
                    <button type="button" onClick={() => flashRow(c.signalId)}>
                      {c.kind === "taken"
                        ? `${c.terminal ?? c.pin}: ${[c.signalId, ...c.others].map(describe).join(" ↔ ")}`
                        : `${describe(c.signalId)}: ${
                            c.kind === "wrong_type"
                              ? t("plcWizard.conflict.wrongType", {
                                  terminal: c.terminal ?? c.pin,
                                })
                              : t("plcWizard.conflict.missingModule")
                          }`}
                    </button>
                  </li>
                ))}
              </ul>
              <p>{t("plcWizard.conflictsBlock")}</p>
            </section>
          ) : (
            <section className="plc-wiz__issues is-ok" aria-live="polite">
              <span className="plc-wiz__ok-mark" aria-hidden="true">
                ✓
              </span>
              <strong>{t("plcWizard.noConflicts")}</strong>
            </section>
          )}
          {claimedCount > 0 ? (
            <p className="plc-wiz__callout">
              {t("plcWizard.claimedCount", { count: claimedCount })}
            </p>
          ) : null}
          {plan.warnings.map((w) => (
            <p key={w} className="plc-wiz__callout">
              {t(w)}
            </p>
          ))}

          <div className="plc-wiz__pane-head">
            <strong>{t("plcWizard.board")}</strong>
          </div>
          {pickingInfo ? (
            <p className="wire-hint">
              {t("plcWizard.pickHint", {
                signal: describe(pickingInfo.signalId),
              })}
            </p>
          ) : null}
          <ModuleBoard
            modules={plan.modules}
            platform={plan.platform}
            shortLabel={shortLabel}
            describe={describe}
            picking={pickingInfo}
            highlight={highlight}
            onHover={setHighlight}
            onChannel={(pin, usedBy) => {
              if (pickingInfo) {
                pinSignal(pickingInfo.signalId, pin);
                setPicking(null);
                return;
              }
              if (usedBy[0]) flashRow(usedBy[0]);
            }}
          />

          <details className="plc-wiz__parts" data-opi="plc-parts">
            <summary>{t("wiring.parts")}</summary>
            <ul>
              {plan.parts.map((part) => (
                <li key={part.name}>
                  <span className="plc-wiz__qty">{part.qty}×</span> {part.name}
                  {part.add > 0 ? (
                    <span className="wire-tag wire-tag--add">
                      {t("wiring.partsAdd", { n: part.add })}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </details>
        </div>
      </div>
    </div>
  );

  const anchorName = anchorDevice
    ? parsePlantTag(anchorDevice.config)?.full || anchorDevice.name
    : (tokenStatus?.deviceName ?? "");

  const timeline: {
    key: string;
    label: string;
    state: "done" | "active" | "todo";
  }[] = [
    {
      key: "created",
      label: t("plcWizard.status.created"),
      state: token
        ? "done"
        : tokenError || !canAdminPlant(plant.role)
          ? "todo"
          : "active",
    },
    {
      key: "signedIn",
      label: t("plcWizard.status.signedIn"),
      state:
        tokenStatus?.lastSeenAt || tokenUsed
          ? "done"
          : token
            ? "active"
            : "todo",
    },
    {
      key: "paired",
      label: tokenUsed
        ? t("plcWizard.status.paired", { device: anchorName })
        : t("plcWizard.status.pairedPending", { device: processLabel }),
      state: tokenUsed ? "done" : tokenStatus?.lastSeenAt ? "active" : "todo",
    },
    {
      key: "online",
      label: t("plcWizard.status.online"),
      state: tokenUsed && anchorOnline ? "done" : tokenUsed ? "active" : "todo",
    },
  ];

  const stepInstall =
    anchorPaired && !reinstall && !token ? (
      <div className="plc-wiz__body plc-wiz__body--form">
        <section className="plc-wiz__card plc-wiz__connected">
          <span className={`plc-wiz__badge${anchorOnline ? " is-ok" : ""}`}>
            <span className="plc-wiz__dot" aria-hidden="true" />
            {anchorOnline
              ? t("controllerPanel.hb.online")
              : t("controllerPanel.hb.offline")}
          </span>
          <h3 className="plc-wiz__h3">
            {t("plcWizard.alreadyPaired", { device: anchorName })}
          </h3>
          <p className="wire-hint">{t("plcWizard.alreadyPairedHint")}</p>
          {live?.hostname || anchorCreds[0]?.label ? (
            <p className="wire-mono plc-wiz__host">
              {live?.hostname || anchorCreds[0]?.label}
            </p>
          ) : null}
          {canAdminPlant(plant.role) ? (
            <button
              type="button"
              className="plc-wiz__btn"
              disabled={busy}
              onClick={() => {
                setReinstall(true);
                void makeToken();
              }}
            >
              {t("plcWizard.installAnother")}
            </button>
          ) : null}
        </section>
      </div>
    ) : (
      <div className="plc-wiz__body plc-wiz__body--install">
        <section className="plc-wiz__card plc-wiz__howto-card">
          <h3 className="plc-wiz__h3">
            {t("plcWizard.installTitle", { platform: platformMeta.shortLabel })}
          </h3>
          <p className="wire-hint">
            {t("plcWizard.installLede", { unit: processLabel })}
          </p>
          <ol className="plc-wiz__howto">
            <li>{t("plcWizard.installStep1")}</li>
            <li>{t("plcWizard.installStep2")}</li>
            <li>{t("plcWizard.installStep3", { unit: processLabel })}</li>
            <li>{t("plcWizard.installStep4")}</li>
          </ol>
        </section>

        <section
          className="plc-wiz__card plc-wiz__cmd-card"
          data-opi="plc-install-cmd"
        >
          <span className="ctrl-modal__label">
            {t("plcWizard.commandLabel")}
          </span>
          {!canAdminPlant(plant.role) ? (
            <p className="plc-wiz__callout">{t("plcWizard.notAdmin")}</p>
          ) : tokenError ? (
            <p className="plc-wiz__callout plc-wiz__callout--error">
              {tokenError}
            </p>
          ) : (
            <pre
              className={`plc-wiz__cmd${token ? "" : " is-loading"}${tokenExpired ? " is-expired" : ""}`}
              tabIndex={0}
            >
              {token ? installCommand : t("plcWizard.creating")}
            </pre>
          )}
          <div className="plc-wiz__cmd-actions">
            <button
              type="button"
              className={`plc-wiz__btn plc-wiz__btn--accent${copied ? " is-done" : ""}`}
              disabled={!token || tokenExpired}
              onClick={() => void copyCommand()}
            >
              {copied ? t("plcWizard.copied") : t("plcWizard.copy")}
            </button>
            <button
              type="button"
              className="plc-wiz__btn"
              disabled={busy || !canAdminPlant(plant.role)}
              onClick={() => void makeToken()}
            >
              {t("plcWizard.newCommand")}
            </button>
            {token ? (
              <span className="wire-hint">
                {tokenExpired
                  ? t("plcWizard.expired")
                  : t("plcWizard.expires", {
                      time: new Date(token.expiresAt).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      }),
                    })}
              </span>
            ) : null}
          </div>
        </section>

        <section className="plc-wiz__card" data-opi="plc-install-status">
          <ol className="plc-wiz__timeline">
            {timeline.map((item) => (
              <li key={item.key} className={`is-${item.state}`}>
                <span className="plc-wiz__tl-dot" aria-hidden="true">
                  {item.state === "done" ? "✓" : ""}
                </span>
                <span>{item.label}</span>
              </li>
            ))}
          </ol>
          {anchorElsewhere ? (
            <p className="plc-wiz__callout">
              {t("plcWizard.otherPlant", {
                device: tokenStatus?.deviceName ?? "",
              })}
            </p>
          ) : null}
        </section>
      </div>
    );

  const manualWiring = anchorDevice ? parsePiWiring(anchorDevice.config) : [];

  const stepSend = !anchorId ? (
    <div className="plc-wiz__body plc-wiz__body--form">
      <section className="plc-wiz__card plc-wiz__empty">
        <p>{t("plcWizard.sendWaiting")}</p>
      </section>
    </div>
  ) : anchorElsewhere ? (
    <div className="plc-wiz__body plc-wiz__body--form">
      <section className="plc-wiz__card plc-wiz__empty">
        <p>
          {t("plcWizard.otherPlant", { device: tokenStatus?.deviceName ?? "" })}
        </p>
      </section>
    </div>
  ) : !planPlatform || !plan ? (
    <div className="plc-wiz__body plc-wiz__body--form">
      <section className="plc-wiz__card plc-wiz__empty">
        <p>
          {planPlatform ? t("wiring.noSignals") : t("plcWizard.noWiringPlc")}
        </p>
      </section>
    </div>
  ) : (
    <div className="plc-wiz__body plc-wiz__body--send">
      <section
        className="plc-wiz__card plc-wiz__send"
        data-opi="plc-send-card"
      >
        <div className="plc-wiz__send-head">
          <h3 className="plc-wiz__h3">
            {t("plcWizard.sendTitle", { plc: plcId })}
          </h3>
          <span className={`plc-wiz__state is-${ctrlState}`}>
            {t(`wiring.state.${ctrlState}`)}
          </span>
        </div>
        <p className="wire-hint">
          {t("plcWizard.paired", { device: anchorName })} ·{" "}
          {selectedSetup
            ? dirty
              ? `${selectedSetup.name} (${t("plcWizard.setupDirty")})`
              : selectedSetup.name
            : t("plcWizard.setupDraft")}
        </p>
        <p className="wire-hint">{t("plcWizard.sendLede")}</p>
        {plan.conflicts.length > 0 ? (
          <div className="plc-wiz__callout plc-wiz__callout--error">
            <span>{t("plcWizard.conflictsBlock")}</span>{" "}
            <button
              type="button"
              className="plc-wiz__link"
              onClick={() => void goTo(2)}
            >
              {t("plcWizard.backToWiring")}
            </button>
          </div>
        ) : null}
        {planChanged ? (
          <p className="plc-wiz__callout">{t("wiring.changed")}</p>
        ) : null}
        <div className="plc-wiz__send-row">
          <button
            type="button"
            className="ctrl-modal__primary plc-wiz__send-btn"
            disabled={
              busy ||
              !canEditAnchor ||
              plan.conflicts.length > 0 ||
              plan.rows.length === 0
            }
            onClick={requestSend}
          >
            {cloud ? t("plcWizard.sendAgain") : t("plcWizard.sendButton")}
          </button>
          {cloud ? (
            <span className="wire-hint">
              {t("wiring.sentAt", {
                time: cloud.updated_at
                  ? new Date(cloud.updated_at).toLocaleString()
                  : "–",
                count: cloud.rows.length,
              })}
            </span>
          ) : null}
        </div>
        <div className="plc-wiz__run">
          <label className="plc-wiz__switch">
            <input
              type="checkbox"
              role="switch"
              checked={cloud?.active ?? false}
              disabled={busy || !cloud || !canEditAnchor}
              onChange={(e) => void setRunning(e.target.checked)}
            />
            <span className="plc-wiz__switch-track" aria-hidden="true" />
          </label>
          <div>
            <strong>{t("wiring.active")}</strong>
            <p className="wire-hint">{t("wiring.activeHint")}</p>
          </div>
        </div>
      </section>

      {cloud ? (
        <section className="plc-wiz__card" data-opi="plc-loop-check">
          <div className="plc-wiz__send-head">
            <h3 className="plc-wiz__h3">{t("wiring.loopCheck")}</h3>
            <span className={`wire-tag${reportOnline ? "" : " wire-tag--add"}`}>
              {reportOnline ? t("wiring.online") : t("wiring.offline")}
            </span>
            {report?.simulated ? (
              <span className="wire-tag">{t("wiring.simulated")}</span>
            ) : null}
            {qrLabelItems.length > 0 ? (
              <button
                type="button"
                className="plc-wiz__btn"
                style={{ marginLeft: "auto" }}
                onClick={() => setQrModalOpen(true)}
              >
                {t("plcWizard.qrLabels")}
              </button>
            ) : null}
          </div>
          {cloud.active ? null : (
            <p className="wire-hint">{t("wiring.loopInactive")}</p>
          )}
          <div className="plc-wiz__table-wrap">
            <table className="plc-wiz__table">
              <thead>
                <tr>
                  <th>{t("wiring.terminal")}</th>
                  <th>{t("wiring.unit")}</th>
                  <th>{t("wiring.signal")}</th>
                  <th>{t("wiring.command")}</th>
                  <th>{t("wiring.liveValue")}</th>
                  <th>{t("wiring.status")}</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {plan.rows.map((row) => {
                  const st = report?.channels[row.signal.symbol];
                  const isOutput = row.cls === "do" || row.cls === "ao";
                  return (
                    <tr key={row.signal.id} data-loop-signal={row.signal.id}>
                      <td className="wire-mono">{row.terminal}</td>
                      <td className="wire-mono">{row.signal.tag}</td>
                      <td>{t(row.signal.labelKey, row.signal.labelParams)}</td>
                      <td className="wire-mono">
                        {isOutput ? formatValue(st?.o) : ""}
                      </td>
                      <td className="wire-mono">{formatValue(st?.v)}</td>
                      <td>
                        {st?.ok === true
                          ? "✓"
                          : st?.ok === false
                            ? t("wiring.check")
                            : "–"}
                        {st?.n ? ` (${st.n})` : ""}
                      </td>
                      <td>
                        {isOutput ? (
                          <button
                            type="button"
                            className="plc-wiz__btn plc-wiz__btn--small"
                            disabled={
                              !cloud.active ||
                              !reportOnline ||
                              testedSymbol !== null ||
                              !canEditAnchor
                            }
                            title={t("wiring.testHint")}
                            onClick={() =>
                              void runTest(row.signal.symbol, row.cls)
                            }
                          >
                            {testedSymbol === row.signal.symbol
                              ? "…"
                              : t("wiring.test")}
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      <details className="plc-wiz__card plc-wiz__details">
        <summary>
          {t("plcWizard.manualWiring")} ({manualWiring.length})
        </summary>
        <p className="wire-hint">{t("plcWizard.manualWiringHint")}</p>
        {manualWiring.length === 0 ? (
          <p className="wire-hint">{t("plcWizard.manualWiringEmpty")}</p>
        ) : (
          <ul className="plc-wiz__manual">
            {manualWiring.map((wire, idx) => (
              <li key={`${wire.name}-${idx}`}>
                <strong>{wire.name}</strong>
                <span className="wire-mono">
                  {formatWireSource(wire)} · {wire.role} · {wire.driver}
                </span>
              </li>
            ))}
          </ul>
        )}
      </details>

      <details className="plc-wiz__card plc-wiz__details">
        <summary>{t("wiring.notes")}</summary>
        <ul className="plc-wiz__notes">
          <li>
            {planPlatform === "raspberry_pi"
              ? t("wiring.hint.pi")
              : t("wiring.hint.revpi")}
          </li>
          <li>{t("wiring.scaleNote")}</li>
        </ul>
      </details>
    </div>
  );

  const title = manage
    ? t("plcWizard.titleManage")
    : device
      ? t("plcWizard.title")
      : t("plcWizard.titleNew");
  const eyebrow = targetDevice
    ? t("controllerPanel.forProcess", { unit: processLabel })
    : t("plcWizard.eyebrowNew", { plant: plant.name });
  const footHint =
    step === 2 && plan && plan.conflicts.length > 0
      ? t("plcWizard.conflicts", { count: issues.length })
      : null;

  return createPortal(
    <div className="ctrl-modal" role="presentation">
      <button
        type="button"
        className="ctrl-modal__backdrop"
        aria-label={t("common.close")}
        onClick={requestClose}
      />
      <div
        ref={dialogRef}
        className={`ctrl-modal__dialog plc-wiz${step === 2 ? " is-wide" : step > 2 ? " is-mid" : ""}`}
        style={fitHeight !== null ? { height: fitHeight } : undefined}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="ctrl-modal__head plc-wiz__head">
          <div className="ctrl-modal__head-left">
            <span key={plcId} className="ctrl-modal__tag plc-wiz__tag">
              {plcId}
            </span>
            <div>
              <p className="ctrl-modal__eyebrow">{eyebrow}</p>
              <h2 className="ctrl-modal__title">{title}</h2>
            </div>
          </div>
          <ol className="plc-wiz__steps" aria-label={t("plcWizard.stepsLabel")}>
            {STEPS.map(({ n, key }) => {
              const state =
                n < step
                  ? "done"
                  : n === step
                    ? "current"
                    : n <= maxStep
                      ? "reached"
                      : "todo";
              return (
                <li key={key} className={`plc-wiz__step is-${state}`}>
                  <button
                    type="button"
                    disabled={busy || n > maxStep || n === step}
                    aria-current={n === step ? "step" : undefined}
                    onClick={() => void goTo(n)}
                  >
                    <span className="plc-wiz__step-num">
                      {n < step ? "✓" : n}
                    </span>
                    <span className="plc-wiz__step-label">
                      {t(`plcWizard.steps.${key}`)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
          <button
            type="button"
            className="ctrl-modal__close"
            onClick={requestClose}
            aria-label={t("common.close")}
          >
            ×
          </button>
        </div>

        <div key={step} ref={stageRef} className="plc-wiz__stage">
          {step === 1
            ? stepController
            : step === 2
              ? stepWiring
              : step === 3
                ? stepInstall
                : stepSend}
        </div>

        {review ? (
          <div className="plc-wiz__review-scrim" role="presentation">
            <div
              className="plc-wiz__review"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="plc-review-title"
            >
              <h3 id="plc-review-title" className="plc-wiz__h3">
                {t("plcWizard.reviewTitle", { plc: plcId })}
              </h3>
              {review.changes.length === 0 ? (
                <p className="wire-hint">
                  {cloud
                    ? t("plcWizard.reviewNothing")
                    : t("plcWizard.reviewFirst", {
                        count: review.next.rows.length,
                      })}
                </p>
              ) : (
                <>
                  <p className="wire-hint">
                    {t("plcWizard.reviewIntro", {
                      count: review.changes.length,
                    })}
                  </p>
                  <ul className="plc-wiz__changes">
                    {review.changes.map((c) => (
                      <li
                        key={`${c.kind}-${c.row.signal_id}`}
                        data-kind={c.kind}
                      >
                        <span className="plc-wiz__change-kind">
                          {t(`plcWizard.change.${c.kind}`)}
                        </span>
                        <span className="plc-wiz__change-what">
                          <b className="wire-mono">{c.row.tag ?? ""}</b>{" "}
                          {c.row.label ?? c.row.key}
                        </span>
                        <span className="wire-mono plc-wiz__change-where">
                          {c.kind === "moved"
                            ? `${c.from} → ${c.to}`
                            : c.kind === "added"
                              ? `→ ${c.to}`
                              : `${c.from} →  ✕`}
                        </span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {cloud?.active && review.changes.length > 0 ? (
                <p className="plc-wiz__callout">
                  {t("plcWizard.reviewRunning")}
                </p>
              ) : null}
              <div className="plc-wiz__review-actions">
                <button
                  type="button"
                  className="plc-wiz__btn"
                  onClick={() => setReview(null)}
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="button"
                  className="plc-wiz__btn plc-wiz__btn--accent"
                  disabled={busy}
                  onClick={() => void confirmSend()}
                >
                  {busy
                    ? t("deviceSettings.saving")
                    : t("plcWizard.reviewConfirm")}
                </button>
              </div>
            </div>
          </div>
        ) : null}

        <div className="ctrl-modal__foot plc-wiz__foot">
          {step === 2 && wiringReady ? (
            <div className="plc-wiz__foot-tools">
              <button
                type="button"
                className="plc-wiz__btn plc-wiz__btn--guide"
                data-opi="plc-pdf-guide"
                disabled={guideBusy}
                title={t("plcWizard.downloadGuideHint")}
                onClick={() => void downloadGuidePdf()}
              >
                <svg
                  className="plc-wiz__btn-icon"
                  viewBox="0 0 16 16"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M3.5 2.25h6.25L13 5.5v8.25a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V3.25a1 1 0 0 1 1-1Z"
                    stroke="currentColor"
                    strokeWidth="1.35"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M9.5 2.4v3.1h3.1M8 7.25v4.25m0 0-1.85-1.85M8 11.5l1.85-1.85"
                    stroke="currentColor"
                    strokeWidth="1.35"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
                {t("plcWizard.downloadGuide")}
              </button>
              {qrLabelItems.length > 0 ? (
                <button
                  type="button"
                  className="plc-wiz__btn"
                  data-opi="plc-qr-labels"
                  title={t("plcWizard.qrLabelsHint")}
                  onClick={() => setQrModalOpen(true)}
                >
                  {t("plcWizard.qrLabels")}
                </button>
              ) : null}
              <button
                type="button"
                className="plc-wiz__btn"
                data-opi="plc-print-sheet"
                onClick={printSheet}
              >
                {t("plcWizard.print")}
              </button>
              <button
                type="button"
                className="plc-wiz__btn"
                onClick={downloadCsv}
              >
                {t("wiring.csv")}
              </button>
              <button
                type="button"
                className="plc-wiz__btn"
                disabled={!canEdit}
                onClick={() => {
                  if (window.confirm(t("plcWizard.reassignConfirm"))) {
                    patchData({ overrides: {}, assignments: {} });
                    setRepack(true);
                  }
                }}
              >
                {t("wiring.reset")}
              </button>
            </div>
          ) : null}
          <div className="ctrl-modal__foot-meta">
            {error ? <p className="ctrl-modal__error">{error}</p> : null}
            {!error && notice ? (
              <p className="ctrl-modal__ok">{notice}</p>
            ) : null}
            {!error && !notice && footHint ? (
              <p className="ctrl-modal__error">{footHint}</p>
            ) : null}
          </div>
          <div className="ctrl-modal__foot-actions">
            <button
              type="button"
              className="ctrl-modal__cancel"
              disabled={busy}
              onClick={() =>
                step === 1 ? requestClose() : void goTo((step - 1) as Step)
              }
            >
              {step === 1 ? t("common.close") : t("plcWizard.back")}
            </button>
            {step === 1 ? (
              <button
                type="button"
                className="ctrl-modal__primary"
                disabled={busy}
                onClick={() => void goTo(2)}
              >
                {busy
                  ? t("deviceSettings.saving")
                  : t("plcWizard.continueWiring")}{" "}
                →
              </button>
            ) : step === 2 ? (
              manage ? (
                <button
                  type="button"
                  className="ctrl-modal__primary"
                  disabled={
                    busy ||
                    !canEditAnchor ||
                    !plan ||
                    plan.conflicts.length > 0 ||
                    plan.rows.length === 0 ||
                    nothingToSend
                  }
                  onClick={requestSend}
                >
                  {t("plcWizard.sendToController")}
                </button>
              ) : (
                <button
                  type="button"
                  className="ctrl-modal__primary"
                  disabled={busy}
                  onClick={() => void goTo(3)}
                >
                  {t("plcWizard.continueInstall")} →
                </button>
              )
            ) : step === 3 ? (
              <button
                type="button"
                className="ctrl-modal__primary"
                disabled={busy || !anchorPaired}
                onClick={() => void goTo(4)}
              >
                {t("plcWizard.continueSend")} →
              </button>
            ) : (
              <button
                type="button"
                className="ctrl-modal__primary"
                onClick={requestClose}
              >
                {t("plcWizard.done")}
              </button>
            )}
          </div>
        </div>
      </div>
      <QrLabelModal
        open={qrModalOpen}
        items={qrLabelItems}
        sheetStem={`${plant.name}-${plcId}`}
        onClose={() => setQrModalOpen(false)}
      />
    </div>,
    document.body,
  );
}
