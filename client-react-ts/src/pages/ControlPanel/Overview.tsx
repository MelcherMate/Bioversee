import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AddOutline,
  ArrowForwardOutline,
  ChevronForwardOutline,
  GitNetworkOutline,
  HardwareChipOutline,
  NotificationsOutline,
  PulseOutline,
} from "react-ionicons";
import {
  ALARM_RULES,
  areAlarmRulesEqual,
  type AlarmRule,
} from "../../../../supabase/functions/_shared/alarmRules.ts";
import SegmentedControl from "../../components/SegmentedControl";
import DeviceSettingsPanel from "../../components/DeviceSettingsPanel";
import SharePanel from "../../components/SharePanel";
import { ToastStack, useToasts } from "../../components/Toast";
import {
  deleteMyDevice,
  fetchDeviceCardSnapshots,
  listAccessibleDevicesInPlant,
  type AccessibleDevice,
  type DeviceCardSnapshot,
} from "../../lib/devices";
import {
  fetchPlantDeviceCredentials,
  type DeviceCredentialSummary,
} from "../../lib/edgeController";
import {
  acknowledgeAlarm,
  getPlantAlarmRules,
  listPlantAlarms,
  PLANT_ALARM_RULES_CHANGED_EVENT,
  type PlantAlarm,
} from "../../lib/alarms";
import { notifyControllerStatus } from "../../lib/notifications";
import { emitNotificationsChanged } from "../../lib/notificationsSync";
import {
  subscribeOpiNavigation,
  type OpiNavigationEvent,
} from "../../lib/opiNavigation";
import { DEVICES_CHANGED_EVENT, notifyDevicesChanged } from "../../lib/onboarding";
import { isInlineFittingDevice, isInlineSensorDevice } from "../../lib/pipeFittings";
import { listPlantConnections, type PlantConnection } from "../../lib/plantGraph";
import { canAdminPlant, type Plant } from "../../lib/plants";
import { subscribePlcLive, type PlcLiveSnapshot } from "../../lib/plcLive";
import { plantControllerIds } from "../../lib/plcTags";
import { listPlantRoster } from "../../lib/sharing";
import type { AppUser } from "../../lib/user";
import AlarmsPanel from "./AlarmsPanel";
import ControllerSpecModal, { type ControllerModalTab } from "./ControllerSpecModal";
import ControllersPanel from "./ControllersPanel";
import MultiUnitChart from "./MultiUnitChart";
import PlantInfo from "./PlantInfo";
import PlcWizard from "./PlcWizard";
import ScadaMatrix from "./ScadaMatrix";
import {
  buildFlowLines,
  evaluatePlantDiagnostics,
  resolvePlantUnitControllers,
  type ControllerHeartbeatState,
  type PlantDiagnostic,
} from "./dashboardMetrics";

export type DashboardSection = "process" | "controllers" | "alarms";

type OverviewProps = {
  plant: Plant | null;
  user: AppUser;
  active?: boolean;
  section?: DashboardSection;
  onSectionChange?: (next: DashboardSection) => void;
  onOpenBlueprint: (deviceId?: string) => void;
  onOpenCreatePlant?: () => void;
  onOpenPlantSettings?: (plant: Plant) => void;
};

const POLL_MS = 5000;

export default function Overview({
  plant,
  user,
  active = true,
  section: controlledSection,
  onSectionChange,
  onOpenBlueprint,
  onOpenCreatePlant,
  onOpenPlantSettings,
}: OverviewProps) {
  const { t } = useTranslation();
  const { toasts, push, dismiss } = useToasts();
  const plantId = plant?.id ?? null;
  const [devices, setDevices] = useState<AccessibleDevice[]>([]);
  const [snapshots, setSnapshots] = useState<DeviceCardSnapshot[]>([]);
  const [connections, setConnections] = useState<PlantConnection[]>([]);
  const [credentials, setCredentials] = useState<DeviceCredentialSummary[]>([]);
  /** Open server alarms; null while the alarm SQL isn't installed. */
  const [alarms, setAlarms] = useState<PlantAlarm[] | null>(null);
  const alarmsRef = useRef<PlantAlarm[] | null>(null);
  const [alarmRules, setAlarmRules] =
    useState<readonly AlarmRule[]>(ALARM_RULES);
  const [liveByDevice, setLiveByDevice] = useState<
    Record<string, PlcLiveSnapshot>
  >({});
  const [peopleCount, setPeopleCount] = useState<number>(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const prevHeartbeatRef = useRef<Record<string, ControllerHeartbeatState>>({});
  const statusNotifyBusyRef = useRef<Set<string>>(new Set());

  const [internalSection, setInternalSection] =
    useState<DashboardSection>("process");
  const section = controlledSection ?? internalSection;
  const setSection = useCallback(
    (next: DashboardSection) => {
      setInternalSection(next);
      onSectionChange?.(next);
    },
    [onSectionChange],
  );
  const [shareOpen, setShareOpen] = useState(false);
  const [settingsDevice, setSettingsDevice] = useState<AccessibleDevice | null>(
    null
  );
  const [controllerDevice, setControllerDevice] =
    useState<AccessibleDevice | null>(null);
  const [controllerTab, setControllerTab] =
    useState<Exclude<ControllerModalTab, "hardware">>("service");
  /** PLC setup wizard: `device: null` adds a new PLC. */
  const [wizard, setWizard] = useState<{
    device: AccessibleDevice | null;
    opiNav?: OpiNavigationEvent;
  } | null>(null);
  const [pendingNav, setPendingNav] = useState<OpiNavigationEvent | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;

  const closeWizard = useCallback(() => setWizard(null), []);

  useEffect(() => {
    return subscribeOpiNavigation((nav) => {
      setPendingNav(nav);
    });
  }, []);

  useEffect(() => {
    if (!pendingNav || !plant) return;
    if (pendingNav.plant_id && pendingNav.plant_id !== plant.id) return;

    const needsDevices =
      pendingNav.destination === "plc_wizard" ||
      pendingNav.destination === "plc_service" ||
      pendingNav.destination === "plc_terminal" ||
      pendingNav.destination === "unit_settings";
    if (needsDevices && loading && devices.length === 0) return;

    const nav = pendingNav;
    setPendingNav(null);

    // Clear conflicting Overview modals before opening the requested surface.
    setShareOpen(false);
    setSettingsDevice(null);
    setControllerDevice(null);
    if (nav.destination !== "plc_wizard") {
      setWizard(null);
    }

    if (nav.destination === "plant_team") {
      setShareOpen(true);
      return;
    }

    if (nav.destination === "unit_settings" && activeRef.current) {
      const dev = nav.device_id
        ? (devices.find((d) => d.id === nav.device_id) ?? null)
        : (devices[0] ?? null);
      if (dev) setSettingsDevice(dev);
      return;
    }

    if (nav.destination === "plc_wizard") {
      const ctrlId = nav.controller_device_id;
      const ctrlDev =
        ctrlId != null
          ? (devices.find((d) => d.id === ctrlId) ?? null)
          : null;
      setWizard({ device: ctrlDev, opiNav: nav });
      return;
    }

    if (
      nav.destination === "plc_service" ||
      nav.destination === "plc_terminal"
    ) {
      const ctrlId = nav.controller_device_id ?? nav.device_id;
      const ctrlDev = ctrlId
        ? (devices.find((d) => d.id === ctrlId) ?? null)
        : null;
      if (ctrlDev) {
        setControllerTab(
          nav.destination === "plc_terminal" ? "terminal" : "service",
        );
        setControllerDevice(ctrlDev);
      }
    }
  }, [pendingNav, plant, loading, devices]);

  const load = useCallback(async () => {
    if (!plantId || !plant) {
      setDevices([]);
      setSnapshots([]);
      setConnections([]);
      setCredentials([]);
      setAlarms(null);
      alarmsRef.current = null;
      setPeopleCount(1);
      setLoading(false);
      return;
    }
    try {
      const [nextDevices, nextConns, roster, nextAlarms] = await Promise.all([
        listAccessibleDevicesInPlant(plantId),
        listPlantConnections(plantId).catch(() => []),
        listPlantRoster(plantId).catch(() => []),
        // A failed fetch keeps the last list (undefined), it does not empty it.
        listPlantAlarms(plantId).catch(() => undefined),
      ]);
      const liveDevices = nextDevices.filter(
        (d) => !isInlineFittingDevice(d)
      );
      const snapshotDevices = nextDevices.filter(
        (d) => !isInlineFittingDevice(d) || isInlineSensorDevice(d)
      );
      const liveIds = liveDevices.map((d) => d.id);
      const snapshotIds = snapshotDevices.map((d) => d.id);
      const [nextSnaps, nextCreds] = await Promise.all([
        fetchDeviceCardSnapshots(snapshotIds),
        fetchPlantDeviceCredentials(liveIds),
      ]);
      setDevices(nextDevices);
      setSnapshots(nextSnaps);
      setConnections(nextConns);
      setCredentials(nextCreds);
      if (nextAlarms !== undefined) {
        setAlarms(nextAlarms);
        alarmsRef.current = nextAlarms;
      }
      setPeopleCount(roster.length > 0 ? roster.length : 1);
      setRefreshTick((n) => n + 1);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [plant, plantId]);

  useEffect(() => {
    let cancelled = false;
    const loadRules = () => {
      if (!plantId) {
        setAlarmRules(ALARM_RULES);
        return;
      }
      getPlantAlarmRules(plantId)
        .then((next) => {
          if (cancelled) return;
          setAlarmRules((prev) =>
            areAlarmRulesEqual(prev, next) ? prev : next,
          );
        })
        .catch(() => {
          /* keep current rules on transient network blip */
        });
    };
    loadRules();
    const onRulesChanged = (e: Event) => {
      const pid = (e as CustomEvent<{ plantId?: string }>).detail?.plantId;
      if (!pid || pid === plantId) loadRules();
    };
    window.addEventListener(PLANT_ALARM_RULES_CHANGED_EVENT, onRulesChanged);
    return () => {
      cancelled = true;
      window.removeEventListener(
        PLANT_ALARM_RULES_CHANGED_EVENT,
        onRulesChanged,
      );
    };
  }, [plantId]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  useEffect(() => {
    if (!plantId) return;
    const id = window.setInterval(() => {
      void load();
    }, POLL_MS);
    const onFocus = () => {
      void load();
    };
    const onDevicesChanged = () => {
      void load();
    };
    window.addEventListener("focus", onFocus);
    window.addEventListener(DEVICES_CHANGED_EVENT, onDevicesChanged);
    return () => {
      window.clearInterval(id);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener(DEVICES_CHANGED_EVENT, onDevicesChanged);
    };
  }, [plantId, load]);

  const snapById = useMemo(
    () => new Map(snapshots.map((s) => [s.id, s])),
    [snapshots]
  );

  const processDevices = useMemo(
    () => devices.filter((d) => !isInlineFittingDevice(d)),
    [devices]
  );

  const telemetryDevices = useMemo(
    () =>
      devices.filter(
        (d) => !isInlineFittingDevice(d) || isInlineSensorDevice(d)
      ),
    [devices]
  );

  const processDeviceIdsKey = useMemo(
    () => processDevices.map((d) => d.id).join(","),
    [processDevices],
  );

  useEffect(() => {
    setLiveByDevice({});
    prevHeartbeatRef.current = {};
  }, [plantId]);

  useEffect(() => {
    const unsubs = processDevices.map((d) =>
      subscribePlcLive(d.id, (snap) => {
        setLiveByDevice((prev) => ({ ...prev, [d.id]: snap }));
      }),
    );
    return () => {
      for (const u of unsubs) u();
    };
  }, [processDeviceIdsKey, processDevices]);

  /** PLC ID of every controller card; the PLC wizard numbers new PLCs from it. */
  const controllerIds = useMemo(
    () => plantControllerIds(devices, credentials),
    [devices, credentials]
  );

  const unitControllers = useMemo(
    () =>
      resolvePlantUnitControllers({
        processDevices,
        allDevices: devices,
        snapshots,
        credentials,
        controllerIds,
        liveByDevice,
      }),
    [
      processDevices,
      devices,
      snapshots,
      credentials,
      controllerIds,
      liveByDevice,
    ],
  );

  const plcControllers = useMemo(
    () => unitControllers.filter((row) => row.hasController),
    [unitControllers],
  );

  useEffect(() => {
    for (const row of plcControllers) {
      const id = row.device.id;
      const prev = prevHeartbeatRef.current[id];
      const next = row.heartbeat;
      prevHeartbeatRef.current[id] = next;

      const wentOffline =
        prev === "online" && (next === "offline" || next === "stale");
      const cameOnline =
        (prev === "offline" || prev === "stale") && next === "online";
      if (!wentOffline && !cameOnline) continue;

      const status = wentOffline ? "offline" : "online";
      const busyKey = `${id}:${status}`;
      if (statusNotifyBusyRef.current.has(busyKey)) continue;
      statusNotifyBusyRef.current.add(busyKey);

      const label =
        row.plcId ||
        row.host ||
        row.device.name ||
        t("controllerPanel.processUnit");
      const title = t(
        wentOffline
          ? "controllerPanel.offlineToastTitle"
          : "controllerPanel.onlineToastTitle",
        { name: label },
      );
      const detail = t(
        wentOffline
          ? "controllerPanel.offlineToastBody"
          : "controllerPanel.onlineToastBody",
      );

      push(wentOffline ? "warning" : "success", title, detail);

      // With server alarms installed the watchdog writes the inbox (for the
      // whole team, also with no browser open).
      if (alarmsRef.current !== null) {
        statusNotifyBusyRef.current.delete(busyKey);
        continue;
      }
      void notifyControllerStatus({
        deviceId: id,
        status,
        title,
        body: detail,
      })
        .then(() => {
          emitNotificationsChanged();
        })
        .catch(() => {
          /* inbox write is best-effort; toast already shown */
        })
        .finally(() => {
          window.setTimeout(() => {
            statusNotifyBusyRef.current.delete(busyKey);
          }, 60_000);
        });
    }
  }, [plcControllers, push, t]);

  const diagnostics = useMemo<PlantDiagnostic[]>(
    () =>
      evaluatePlantDiagnostics(unitControllers, snapById, alarms, alarmRules),
    [unitControllers, snapById, alarms, alarmRules],
  );
  const activeAlarmCount = useMemo(
    () =>
      diagnostics.filter(
        (d) =>
          d.severity === "danger" ||
          d.severity === "warning" ||
          d.severity === "caution",
      ).length,
    [diagnostics],
  );

  const handleAckAlarm = useCallback(
    async (alarmId: string) => {
      try {
        await acknowledgeAlarm(alarmId);
        await load();
      } catch (err) {
        push(
          "warning",
          t("alarms.ackFailed"),
          err instanceof Error ? err.message : String(err),
        );
      }
    },
    [load, push, t],
  );

  const handleInspectDiagnostic = useCallback(
    (diag: PlantDiagnostic) => {
      if (diag.target === "blueprint") {
        onOpenBlueprint(diag.deviceId);
        return;
      }
      const dev = processDevices.find((d) => d.id === diag.deviceId) ?? null;
      setSection("controllers");
      if (diag.target === "wiring" && dev) {
        setWizard({ device: dev });
      } else if (diag.target === "service" && dev) {
        setControllerTab("service");
        setControllerDevice(dev);
      }
    },
    [onOpenBlueprint, processDevices, setSection],
  );

  const flowLines = useMemo(
    () => buildFlowLines(connections, devices),
    [connections, devices]
  );

  const onDeleteDevice = async (device: AccessibleDevice) => {
    const ok = window.confirm(
      t("navbar.deleteDeviceConfirm", { name: device.name })
    );
    if (!ok) return;
    await deleteMyDevice(device.id);
    setSettingsDevice(null);
    notifyDevicesChanged();
    await load();
  };

  if (!plant) {
    return (
      <div className="cp-empty">
        <p>{t("controlPanel.noPlant")}</p>
        {onOpenCreatePlant ? (
          <button
            type="button"
            className="cp-btn cp-btn--primary"
            onClick={onOpenCreatePlant}
          >
            <AddOutline color="currentColor" height="16px" width="16px" />
            <span>{t("controlPanel.addPlant")}</span>
          </button>
        ) : null}
      </div>
    );
  }

  if (loading && devices.length === 0 && snapshots.length === 0) {
    return (
      <div className="cp-empty">
        <p>{t("common.loading")}</p>
      </div>
    );
  }

  if (error && devices.length === 0) {
    return (
      <div className="cp-empty">
        <p className="cp-empty__error">{error}</p>
      </div>
    );
  }

  return (
    <div className="cp-overview">
      <ToastStack toasts={toasts} onDismiss={dismiss} />
      <PlantInfo
        plant={plant}
        devices={devices}
        snapshots={snapshots}
        unitControllers={unitControllers}
        connections={connections}
        diagnostics={diagnostics}
        peopleCount={peopleCount}
        onOpenShare={() => setShareOpen(true)}
        onOpenSettings={
          canAdminPlant(plant.role) && onOpenPlantSettings
            ? () => onOpenPlantSettings(plant)
            : undefined
        }
        onOpenBlueprint={onOpenBlueprint}
        onInspectDiagnostic={handleInspectDiagnostic}
        onAckAlarm={handleAckAlarm}
      />

      <div className="cp-dash-nav">
        <SegmentedControl<DashboardSection>
          className="cp-dash-segment"
          shape="rounded"
          accent
          aria-label={t("controlPanel.tabs")}
          value={section}
          onChange={setSection}
          options={[
            {
              value: "process",
              dataTour: "tab-process",
              ariaLabel: t("controlPanel.dashTabProcess"),
              label: (
                <span className="cp-seg-label">
                  <span className="cp-seg-label__icon" aria-hidden>
                    <PulseOutline
                      color="currentColor"
                      height="15px"
                      width="15px"
                    />
                  </span>
                  <span className="cp-seg-label__text">
                    {t("controlPanel.dashTabProcess")}
                  </span>
                  <span className="cp-dash-tab__count">
                    {processDevices.length}
                  </span>
                </span>
              ),
            },
            {
              value: "controllers",
              dataTour: "tab-controllers",
              ariaLabel: t("controlPanel.dashTabControllers"),
              label: (
                <span className="cp-seg-label">
                  <span className="cp-seg-label__icon" aria-hidden>
                    <HardwareChipOutline
                      color="currentColor"
                      height="15px"
                      width="15px"
                    />
                  </span>
                  <span className="cp-seg-label__text">
                    {t("controlPanel.dashTabControllers")}
                  </span>
                  <span className="cp-dash-tab__count">
                    {plcControllers.length}
                  </span>
                </span>
              ),
            },
            {
              value: "alarms",
              dataTour: "tab-alarms",
              ariaLabel: t("controlPanel.dashTabAlarms"),
              label: (
                <span className="cp-seg-label">
                  <span className="cp-seg-label__icon" aria-hidden>
                    <NotificationsOutline
                      color="currentColor"
                      height="15px"
                      width="15px"
                    />
                  </span>
                  <span className="cp-seg-label__text">
                    {t("controlPanel.dashTabAlarms")}
                  </span>
                  <span
                    className={`cp-dash-tab__count${
                      activeAlarmCount > 0 ? " is-alert" : ""
                    }`}
                  >
                    {activeAlarmCount > 0
                      ? activeAlarmCount
                      : alarmRules.filter((r) => r.enabled !== false).length}
                  </span>
                </span>
              ),
            },
          ]}
        />
      </div>

      <div className="cp-overview__content">
        {section === "process" ? (
          devices.length === 0 ? (
            <div className="cp-empty cp-empty--inline">
              <p className="cp-empty__eyebrow">
                {t("controlPanel.emptyEyebrow")}
              </p>
              <h2 className="cp-empty__title">
                {t("controlPanel.emptyTitle")}
              </h2>
              <p className="cp-empty__body">{t("controlPanel.emptyBody")}</p>
            </div>
          ) : (
            <div className="cp-process-stack">
              <section
                className="cp-panel"
                aria-label={t("controlPanel.deviceCards")}
              >
                <div className="cp-panel__head">
                  <div className="cp-panel__title-group">
                    <h3 className="cp-panel__title">
                      {t("controlPanel.liveCards")}
                    </h3>
                    <span className="cp-panel__unit">
                      {processDevices.length}
                    </span>
                  </div>
                </div>

                <ScadaMatrix
                  devices={devices}
                  snapshots={snapshots}
                  alarmRules={alarmRules}
                  onInspect={onOpenBlueprint}
                  onSettings={setSettingsDevice}
                />
              </section>

              <div className="cp-analytics-split">
                <MultiUnitChart
                  devices={telemetryDevices}
                  refreshTick={refreshTick}
                />

                <section
                  className="cp-panel cp-panel--streams"
                  data-opi="flow-streams"
                >
                  <div className="cp-panel__head">
                    <div className="cp-panel__title-group">
                      <h3 className="cp-panel__title">
                        {t("controlPanel.dashFlowLines")}
                      </h3>
                      <span className="cp-panel__unit">
                        {flowLines.length}
                      </span>
                    </div>
                    <button
                      type="button"
                      className="cp-panel__link"
                      onClick={() => onOpenBlueprint()}
                    >
                      <span className="cp-panel__btn-icon" aria-hidden>
                        <GitNetworkOutline
                          color="currentColor"
                          height="13.5px"
                          width="13.5px"
                        />
                      </span>
                      <span>{t("controlPanel.dashEditStreams")}</span>
                      <span
                        className="cp-panel__btn-icon cp-panel__link-arrow"
                        aria-hidden
                      >
                        <ArrowForwardOutline
                          color="currentColor"
                          height="12.5px"
                          width="12.5px"
                        />
                      </span>
                    </button>
                  </div>

                  {flowLines.length === 0 ? (
                    <div className="cp-panel__empty">
                      <p>{t("controlPanel.dashNoLines")}</p>
                    </div>
                  ) : (
                    <ul className="cp-streams">
                      {flowLines.map((line) => (
                        <li key={line.id}>
                          <button
                            type="button"
                            className="cp-stream-row"
                            onClick={() =>
                              onOpenBlueprint(line.sourceDeviceId)
                            }
                          >
                            <span className="cp-card__tag">
                              {line.sourceTag}
                            </span>
                            <span className="cp-stream-row__arrow" aria-hidden>
                              <ArrowForwardOutline
                                color="currentColor"
                                height="12.5px"
                                width="12.5px"
                              />
                            </span>
                            <span className="cp-card__tag">
                              {line.targetTag}
                            </span>
                            <span className="cp-stream-row__spec">
                              {line.specLabel}
                            </span>
                            <span className="cp-stream-row__go" aria-hidden>
                              <ChevronForwardOutline
                                color="currentColor"
                                height="13px"
                                width="13px"
                              />
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            </div>
          )
        ) : section === "controllers" ? (
          <ControllersPanel
            rows={plcControllers}
            onConfigure={(dev, tab = "hardware") => {
              if (tab === "hardware") {
                setWizard({ device: dev });
                return;
              }
              setControllerTab(tab);
              setControllerDevice(dev);
            }}
            onAddPlc={
              canAdminPlant(plant.role)
                ? () => setWizard({ device: null })
                : undefined
            }
          />
        ) : (
          <AlarmsPanel
            plant={plant}
            installed={alarms !== null}
            alarmRules={alarmRules}
            onRulesSaved={setAlarmRules}
          />
        )}
      </div>

      <SharePanel
        user={user}
        open={shareOpen}
        plantId={plant.id}
        onClose={() => setShareOpen(false)}
        onChanged={load}
      />

      <DeviceSettingsPanel
        device={settingsDevice}
        open={Boolean(settingsDevice)}
        plantDevices={devices}
        onClose={() => setSettingsDevice(null)}
        onRenamed={async () => {
          notifyDevicesChanged();
          await load();
        }}
        onRequestDelete={(dev) => {
          void onDeleteDevice(dev);
        }}
      />

      <ControllerSpecModal
        device={
          // The .service popup shows what the Pi reports while it is open, so
          // it gets the polled device; the shell keeps the one it opened with.
          controllerDevice && controllerTab === "service"
            ? (devices.find((d) => d.id === controllerDevice.id) ?? controllerDevice)
            : controllerDevice
        }
        open={Boolean(controllerDevice)}
        mode={controllerTab}
        onClose={() => setControllerDevice(null)}
        onSaved={async () => {
          notifyDevicesChanged();
          await load();
        }}
      />

      <PlcWizard
        open={wizard !== null}
        device={wizard?.device ?? null}
        opiNav={wizard?.opiNav ?? null}
        plant={plant}
        plantDevices={devices}
        credentials={credentials}
        controllerIds={controllerIds}
        onClose={closeWizard}
        onSaved={async () => {
          notifyDevicesChanged();
          await load();
        }}
      />
    </div>
  );
}
