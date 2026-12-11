import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ArrowForwardOutline,
  HardwareChipOutline,
  PulseOutline,
} from "react-ionicons";
import SegmentedControl from "../../components/SegmentedControl";
import DeviceSettingsPanel from "../../components/DeviceSettingsPanel";
import SharePanel from "../../components/SharePanel";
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
import { DEVICES_CHANGED_EVENT, notifyDevicesChanged } from "../../lib/onboarding";
import { isInlineFittingDevice } from "../../lib/pipeFittings";
import { listPlantConnections, type PlantConnection } from "../../lib/plantGraph";
import { canAdminPlant, type Plant } from "../../lib/plants";
import { plantControllerIds } from "../../lib/plcTags";
import { listPlantRoster } from "../../lib/sharing";
import type { AppUser } from "../../lib/user";
import ControllerSpecModal, { type ControllerModalTab } from "./ControllerSpecModal";
import ControllersPanel from "./ControllersPanel";
import MultiUnitChart from "./MultiUnitChart";
import PlantInfo from "./PlantInfo";
import PlcWizard from "./PlcWizard";
import ScadaMatrix from "./ScadaMatrix";
import {
  buildFlowLines,
  evaluateUnitAlerts,
  type ProcessAlert,
} from "./dashboardMetrics";

type DashboardSection = "process" | "controllers";

type OverviewProps = {
  plant: Plant | null;
  user: AppUser;
  onOpenBlueprint: (deviceId?: string) => void;
};

const POLL_MS = 5000;

export default function Overview({
  plant,
  user,
  onOpenBlueprint,
}: OverviewProps) {
  const { t } = useTranslation();
  const plantId = plant?.id ?? null;
  const [devices, setDevices] = useState<AccessibleDevice[]>([]);
  const [snapshots, setSnapshots] = useState<DeviceCardSnapshot[]>([]);
  const [connections, setConnections] = useState<PlantConnection[]>([]);
  const [credentials, setCredentials] = useState<DeviceCredentialSummary[]>([]);
  const [peopleCount, setPeopleCount] = useState<number>(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  const [section, setSection] = useState<DashboardSection>("process");
  const [shareOpen, setShareOpen] = useState(false);
  const [settingsDevice, setSettingsDevice] = useState<AccessibleDevice | null>(
    null
  );
  const [controllerDevice, setControllerDevice] =
    useState<AccessibleDevice | null>(null);
  const [controllerTab, setControllerTab] =
    useState<Exclude<ControllerModalTab, "hardware">>("service");
  /** PLC setup wizard: `device: null` adds a new PLC. */
  const [wizard, setWizard] = useState<{ device: AccessibleDevice | null } | null>(
    null
  );

  const closeWizard = useCallback(() => setWizard(null), []);

  const load = useCallback(async () => {
    if (!plantId || !plant) {
      setDevices([]);
      setSnapshots([]);
      setConnections([]);
      setCredentials([]);
      setPeopleCount(1);
      setLoading(false);
      return;
    }
    try {
      const [nextDevices, nextConns, roster] = await Promise.all([
        listAccessibleDevicesInPlant(plantId),
        listPlantConnections(plantId).catch(() => []),
        listPlantRoster(plantId).catch(() => []),
      ]);
      const liveDevices = nextDevices.filter(
        (d) => !isInlineFittingDevice(d)
      );
      const liveIds = liveDevices.map((d) => d.id);
      const [nextSnaps, nextCreds] = await Promise.all([
        fetchDeviceCardSnapshots(liveIds),
        fetchPlantDeviceCredentials(liveIds),
      ]);
      setDevices(nextDevices);
      setSnapshots(nextSnaps);
      setConnections(nextConns);
      setCredentials(nextCreds);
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

  /** PLC ID of every controller card; the PLC wizard numbers new PLCs from it. */
  const controllerIds = useMemo(
    () => plantControllerIds(devices, credentials),
    [devices, credentials]
  );

  const alerts = useMemo<ProcessAlert[]>(() => {
    const out: ProcessAlert[] = [];
    for (const dev of processDevices) {
      out.push(...evaluateUnitAlerts(dev, snapById.get(dev.id)));
    }
    return out;
  }, [processDevices, snapById]);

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
      <PlantInfo
        plant={plant}
        devices={devices}
        snapshots={snapshots}
        connections={connections}
        alerts={alerts}
        peopleCount={peopleCount}
        onOpenShare={() => setShareOpen(true)}
        onOpenBlueprint={onOpenBlueprint}
      />

      {devices.length === 0 ? (
        <div className="cp-empty cp-empty--inline">
          <p className="cp-empty__eyebrow">{t("controlPanel.emptyEyebrow")}</p>
          <h2 className="cp-empty__title">{t("controlPanel.emptyTitle")}</h2>
          <p className="cp-empty__body">{t("controlPanel.emptyBody")}</p>
        </div>
      ) : (
        <>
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
                  ariaLabel: t("controlPanel.dashTabProcess"),
                  label: (
                    <span className="cp-seg-label">
                      <PulseOutline color="currentColor" height="15px" width="15px" />
                      <span>{t("controlPanel.dashTabProcess")}</span>
                      <span className="cp-dash-tab__count">{processDevices.length}</span>
                    </span>
                  ),
                },
                {
                  value: "controllers",
                  ariaLabel: t("controlPanel.dashTabControllers"),
                  label: (
                    <span className="cp-seg-label">
                      <HardwareChipOutline color="currentColor" height="15px" width="15px" />
                      <span>{t("controlPanel.dashTabControllers")}</span>
                      <span className="cp-dash-tab__count">{processDevices.length}</span>
                    </span>
                  ),
                },
              ]}
            />
          </div>

          <div className="cp-overview__content">
            {section === "process" ? (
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
                      <span className="cp-panel__unit">{processDevices.length}</span>
                    </div>
                  </div>

                  <ScadaMatrix
                    devices={devices}
                    snapshots={snapshots}
                    onInspect={onOpenBlueprint}
                    onSettings={setSettingsDevice}
                  />
                </section>

                <div className="cp-analytics-split">
                  <MultiUnitChart
                    devices={processDevices}
                    refreshTick={refreshTick}
                  />

                  <section className="cp-panel cp-panel--streams">
                    <div className="cp-panel__head">
                      <div className="cp-panel__title-group">
                        <h3 className="cp-panel__title">
                          {t("controlPanel.dashFlowLines")}
                        </h3>
                        <span className="cp-panel__unit">{flowLines.length}</span>
                      </div>
                      <button
                        type="button"
                        className="cp-panel__link"
                        onClick={() => onOpenBlueprint()}
                      >
                        <span>{t("controlPanel.dashEditStreams")}</span>
                        <ArrowForwardOutline
                          color="currentColor"
                          height="13px"
                          width="13px"
                        />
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
                              onClick={() => onOpenBlueprint(line.sourceDeviceId)}
                            >
                              <span className="cp-card__tag">{line.sourceTag}</span>
                              <span className="cp-stream-row__arrow" aria-hidden>
                                →
                              </span>
                              <span className="cp-card__tag">{line.targetTag}</span>
                              <span className="cp-stream-row__spec">
                                {line.specLabel}
                              </span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                </div>
              </div>
            ) : (
              <ControllersPanel
                devices={processDevices}
                snapshots={snapshots}
                credentials={credentials}
                controllerIds={controllerIds}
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
            )}
          </div>
        </>
      )}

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
        device={controllerDevice}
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
