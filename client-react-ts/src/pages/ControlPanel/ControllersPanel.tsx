import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AddOutline,
  ArrowForwardOutline,
  HardwareChipOutline,
  SettingsOutline,
  TerminalOutline,
} from "react-ionicons";
import { ToastStack, useToasts } from "../../components/Toast";
import type { AccessibleDevice, DeviceCardSnapshot } from "../../lib/devices";
import {
  CONTROLLER_PLATFORM_BY_ID,
  REVPI_MODULE_OPTIONS,
  parseControllerConfig,
  parsePiHostInfo,
  parsePiWiring,
  parseTerminalState,
  type ControllerProtocol,
  type DeviceCredentialSummary,
} from "../../lib/edgeController";
import { notifyControllerStatus } from "../../lib/notifications";
import { readDevicePlan } from "../../lib/plantWiringCloud";
import type { PlantControllerIds } from "../../lib/plcTags";
import { emitNotificationsChanged } from "../../lib/notificationsSync";
import { subscribePlcLive, type PlcLiveSnapshot } from "../../lib/plcLive";
import { parsePlantTag } from "../../lib/plantTags";
import { ONLINE_MS, STALE_MS, snapshotLatestMs } from "./dashboardMetrics";

import type { ControllerModalTab } from "./ControllerSpecModal";

type ControllerFilter = "all" | "rpi" | "revpi" | "unbound";
type HeartbeatState = "online" | "stale" | "offline" | "unbound";

type ControllersPanelProps = {
  devices: AccessibleDevice[];
  snapshots: DeviceCardSnapshot[];
  credentials: DeviceCredentialSummary[];
  /** PLC ID of every card (stored or suggested), shared with the PLC wizard. */
  controllerIds: PlantControllerIds;
  onConfigure: (device: AccessibleDevice, initialTab?: ControllerModalTab) => void;
  /** Opens the PLC setup wizard for a controller that isn't paired yet. */
  onAddPlc?: () => void;
};

const MODULE_LABEL_MAP = Object.fromEntries(
  REVPI_MODULE_OPTIONS.map((m) => [m.id, m.label])
);

const PROTOCOL_SHORT: Record<ControllerProtocol, string> = {
  pi_ingest: "HTTPS",
  picontrol: "piControl",
  modbus_tcp: "Modbus",
  opcua: "OPC UA",
  codesys: "CODESYS",
};

function formatRelativeMs(ms: number | null): string {
  if (ms == null) return "—";
  const sec = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.round(min / 60);
  if (hr < 48) return `${hr}h`;
  return `${Math.round(hr / 24)}d`;
}

export default function ControllersPanel({
  devices,
  snapshots,
  credentials,
  controllerIds,
  onConfigure,
  onAddPlc,
}: ControllersPanelProps) {
  const { t } = useTranslation();
  const { toasts, push, dismiss } = useToasts();
  const [filter, setFilter] = useState<ControllerFilter>("all");
  const [liveByDevice, setLiveByDevice] = useState<
    Record<string, PlcLiveSnapshot>
  >({});
  const prevHeartbeatRef = useRef<Record<string, HeartbeatState>>({});
  const statusNotifyBusyRef = useRef<Set<string>>(new Set());

  const deviceIdsKey = useMemo(
    () => devices.map((d) => d.id).join(","),
    [devices],
  );

  useEffect(() => {
    const unsubs = devices.map((d) =>
      subscribePlcLive(d.id, (snap) => {
        setLiveByDevice((prev) => ({ ...prev, [d.id]: snap }));
      }),
    );
    return () => {
      for (const u of unsubs) u();
    };
  }, [deviceIdsKey, devices]);

  const snapById = useMemo(
    () => new Map(snapshots.map((s) => [s.id, s])),
    [snapshots]
  );

  const credsByDevice = useMemo(() => {
    const map = new Map<string, DeviceCredentialSummary[]>();
    for (const c of credentials) {
      const list = map.get(c.device_id) ?? [];
      list.push(c);
      map.set(c.device_id, list);
    }
    return map;
  }, [credentials]);

  const rows = useMemo(() => {
    return devices.map((device) => {
      const cfg = parseControllerConfig(device.config);
      const platform = CONTROLLER_PLATFORM_BY_ID[cfg.platform];
      const wiring = parsePiWiring(device.config);
      const creds = credsByDevice.get(device.id) ?? [];
      const termState = parseTerminalState(device.config);
      const piHost = parsePiHostInfo(device.config);
      const live = liveByDevice[device.id];
      const bound =
        creds.length > 0 ||
        wiring.length > 0 ||
        Boolean(cfg.host) ||
        Boolean(piHost.hostname);
      const credTimes = creds
        .map((c) => (c.last_used_at ? Date.parse(c.last_used_at) : NaN))
        .filter((n) => Number.isFinite(n));
      const snapMs = snapshotLatestMs(snapById.get(device.id));
      const liveMs = live?.lastStateAt ?? null;
      const latestMs =
        credTimes.length > 0 || snapMs != null || liveMs != null
          ? Math.max(
              ...credTimes,
              ...(snapMs != null ? [snapMs] : []),
              ...(liveMs != null ? [liveMs] : []),
            )
          : null;

      let heartbeat: HeartbeatState = "unbound";
      // Live presence is authoritative once synced — don't keep Online from stale DB ages.
      if (live?.channelSubscribed && live.presenceSynced) {
        if (live.online) {
          heartbeat = "online";
        } else if (bound) {
          heartbeat = "offline";
        }
      } else if (live?.online) {
        heartbeat = "online";
      } else if (latestMs != null) {
        const ageMs = Date.now() - latestMs;
        if (ageMs < ONLINE_MS) heartbeat = "online";
        else if (ageMs < STALE_MS) heartbeat = "stale";
        else heartbeat = "offline";
      } else if (bound) {
        heartbeat = "offline";
      }

      const host =
        live?.hostname ||
        termState?.hostname ||
        piHost.hostname ||
        cfg.host ||
        creds[0]?.label ||
        null;
      const lanIp =
        live?.lanIp || termState?.lan_ip || piHost.lan_ip || cfg.lan_ip || null;
      const rttMs = live?.online ? live.rttMs : null;
      const shownId = controllerIds.byDevice.get(device.id);
      // null: the device has no controller yet, so no PLC ID either.
      const plcId = shownId ? shownId.id : (cfg.unit_id ?? null);
      const plcIdAssigned = shownId ? shownId.assigned : Boolean(cfg.unit_id);

      return {
        device,
        cfg,
        platform,
        wiring,
        creds,
        latestMs,
        heartbeat,
        host,
        lanIp,
        rttMs,
        plcId,
        plcIdAssigned,
      };
    });
  }, [devices, credsByDevice, snapById, liveByDevice, controllerIds]);

  const counts = useMemo(() => {
    let rpi = 0;
    let revpi = 0;
    let online = 0;
    let unbound = 0;
    for (const row of rows) {
      if (row.platform.family === "rpi") rpi += 1;
      else revpi += 1;
      if (row.heartbeat === "online") online += 1;
      if (row.heartbeat === "unbound") unbound += 1;
    }
    return { rpi, revpi, online, unbound };
  }, [rows]);

  const filterChips = useMemo(() => {
    const chips: { key: ControllerFilter; label: string }[] = [];
    if (counts.rpi > 0) {
      chips.push({ key: "rpi", label: t("controllerPanel.filterRpi", { count: counts.rpi }) });
    }
    if (counts.revpi > 0) {
      chips.push({
        key: "revpi",
        label: t("controllerPanel.filterRevpi", { count: counts.revpi }),
      });
    }
    if (counts.unbound > 0) {
      chips.push({
        key: "unbound",
        label: t("controllerPanel.filterUnbound", { count: counts.unbound }),
      });
    }
    if (chips.length < 2 && counts.unbound === 0) return [];
    return [
      { key: "all" as const, label: t("controllerPanel.filterAll", { count: rows.length }) },
      ...chips,
    ];
  }, [counts, rows.length, t]);

  const filtered = useMemo(() => {
    if (filter === "rpi") return rows.filter((r) => r.platform.family === "rpi");
    if (filter === "revpi") return rows.filter((r) => r.platform.family !== "rpi");
    if (filter === "unbound") return rows.filter((r) => r.heartbeat === "unbound");
    return rows;
  }, [rows, filter]);

  useEffect(() => {
    for (const row of rows) {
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
        row.cfg.unit_id ||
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
  }, [rows, push, t]);

  return (
    <section className="cp-panel cp-ctrl">
      <ToastStack toasts={toasts} onDismiss={dismiss} />
      <div className="cp-panel__head">
        <div className="cp-panel__title-group">
          <h3 className="cp-panel__title">{t("controllerPanel.sectionTitle")}</h3>
          <span className="cp-panel__unit">
            {t("controllerPanel.onlineCount", {
              online: counts.online,
              total: rows.length,
            })}
          </span>
        </div>

        <div className="cp-ctrl__head-actions">
          {filterChips.length > 0 ? (
            <div className="cp-panel__chips" role="tablist">
              {filterChips.map((chip) => (
                <button
                  key={chip.key}
                  type="button"
                  role="tab"
                  aria-selected={filter === chip.key}
                  className={`cp-panel__chip${filter === chip.key ? " is-active" : ""}`}
                  onClick={() => setFilter(chip.key)}
                >
                  {chip.label}
                </button>
              ))}
            </div>
          ) : null}
          {onAddPlc ? (
            <button type="button" className="cp-ctrl__add" onClick={onAddPlc}>
              <AddOutline color="currentColor" height="15px" width="15px" />
              <span>{t("plcWizard.addPlc")}</span>
            </button>
          ) : null}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="cp-panel__empty">
          <p>{t("controllerPanel.noneInFilter")}</p>
        </div>
      ) : (
        <div className="cp-ctrl__grid">
          {filtered.map((row) => {
            const processTag = parsePlantTag(row.device.config);
            const isRevPi = row.platform.family !== "rpi";
            const sensorCount = row.wiring.filter((w) => w.role === "sensor").length;
            const actuatorCount = row.wiring.filter((w) => w.role === "actuator").length;
            const svc = row.cfg.service;
            const svcPending =
              svc != null && (svc.revision ?? 0) > (svc.applied_revision ?? 0);
            const svcLabel = svc
              ? svcPending
                ? t("controllerPanel.svcPendingShort")
                : svc.runtime_state || "configured"
              : t("controllerPanel.svcNone");
            const needsSetup = row.heartbeat === "unbound" && !isRevPi;
            const sentPlan = readDevicePlan(row.device.config);
            const processLabel =
              processTag?.full ||
              processTag?.service ||
              row.device.name ||
              t("controllerPanel.processUnit");

            return (
              <article
                key={row.device.id}
                className={`cp-ctrl-card is-${row.heartbeat}${isRevPi ? " is-revpi" : ""}`}
              >
                <header className="cp-ctrl-card__top">
                  <div className="cp-ctrl-card__identity">
                    <span className="cp-ctrl-card__id-line">
                      {row.plcId ? (
                        <span
                          className={`cp-ctrl-card__plc-id${
                            row.plcIdAssigned ? "" : " is-suggested"
                          }`}
                          title={
                            row.plcIdAssigned
                              ? t("controllerPanel.plcIdLabel")
                              : t("controllerPanel.plcIdSuggested")
                          }
                        >
                          {row.plcId}
                        </span>
                      ) : (
                        <span className="cp-ctrl-card__plc-id is-empty">
                          {t("controllerPanel.noPlcId")}
                        </span>
                      )}
                      {row.plcIdAssigned && row.cfg.tag?.service ? (
                        <span className="cp-ctrl-card__plc-desc" title={row.cfg.tag.service}>
                          {row.cfg.tag.service}
                        </span>
                      ) : null}
                    </span>
                    <h4 className="cp-ctrl-card__title">
                      {row.platform.shortLabel}
                    </h4>
                    <p className="cp-ctrl-card__sub">
                      <span>
                        {t("controllerPanel.forProcess", { unit: processLabel })}
                      </span>
                      {row.host ? (
                        <>
                          <span className="cp-ctrl-card__sep" aria-hidden>
                            ·
                          </span>
                          <span
                            className="cp-ctrl-card__host"
                            title={
                              row.lanIp
                                ? `${row.host} · ${row.lanIp}`
                                : row.host
                            }
                          >
                            {row.host}
                          </span>
                        </>
                      ) : null}
                      {row.lanIp ? (
                        <>
                          <span className="cp-ctrl-card__sep" aria-hidden>
                            ·
                          </span>
                          <span className="cp-ctrl-card__ip">{row.lanIp}</span>
                        </>
                      ) : null}
                    </p>
                  </div>

                  <div
                    className="cp-ctrl-card__live"
                    title={t(`controllerPanel.hb.${row.heartbeat}`)}
                  >
                    <span
                      className={`cp-ctrl-card__badge is-${row.heartbeat}`}
                    >
                      <span className="cp-ctrl-card__dot" aria-hidden />
                      {t(`controllerPanel.hb.${row.heartbeat}`)}
                    </span>
                    {row.rttMs != null ? (
                      <span className="cp-ctrl-card__rtt">{row.rttMs} ms</span>
                    ) : row.latestMs != null ? (
                      <span className="cp-ctrl-card__rtt">
                        {formatRelativeMs(row.latestMs)}
                      </span>
                    ) : null}
                  </div>
                </header>

                {isRevPi && row.cfg.modules.length > 0 ? (
                  <div className="cp-ctrl-card__modules">
                    {row.cfg.modules.map((m, i) => (
                      <span key={`${m}-${i}`} className="cp-ctrl-card__module">
                        {MODULE_LABEL_MAP[m] ?? m}
                      </span>
                    ))}
                  </div>
                ) : null}

                {sentPlan ? (
                  <button
                    type="button"
                    className={`cp-ctrl-card__plan${sentPlan.active ? " is-active" : ""}`}
                    title={t("controllerPanel.planOpen")}
                    onClick={() => onConfigure(row.device, "hardware")}
                  >
                    <span className="cp-ctrl-card__plan-dot" aria-hidden />
                    <span className="cp-ctrl-card__plan-name">
                      {sentPlan.setup_name ?? t("controllerPanel.planCustom")}
                    </span>
                    <span className="cp-ctrl-card__plan-meta">
                      {t("controllerPanel.planChannels", { count: sentPlan.rows.length })}
                      {" · "}
                      {sentPlan.active
                        ? t("controllerPanel.planRunning")
                        : t("controllerPanel.planOff")}
                    </span>
                  </button>
                ) : null}

                <dl className="cp-ctrl-card__stats">
                  <div className="cp-ctrl-card__stat">
                    <dt>{t("controllerPanel.metricProtocol")}</dt>
                    <dd>
                      {PROTOCOL_SHORT[row.cfg.protocol] ?? row.cfg.protocol}
                    </dd>
                  </div>
                  <div className="cp-ctrl-card__stat">
                    <dt>{t("controllerPanel.metricIo")}</dt>
                    {sentPlan ? (
                      <dd title={sentPlan.setup_name ?? t("controllerPanel.planCustom")}>
                        {t("controllerPanel.planChannels", { count: sentPlan.rows.length })}
                      </dd>
                    ) : (
                      <dd
                        className={row.wiring.length === 0 ? "is-muted" : undefined}
                        title={t("controllerPanel.ioCounts", {
                          sensors: sensorCount,
                          actuators: actuatorCount,
                        })}
                      >
                        {row.wiring.length === 0
                          ? t("controllerPanel.ioNone")
                          : `${sensorCount} · ${actuatorCount}`}
                      </dd>
                    )}
                  </div>
                  <div className="cp-ctrl-card__stat">
                    <dt>{t("controllerPanel.metricService")}</dt>
                    <dd
                      className={
                        svcPending ? "is-warn" : !svc ? "is-muted" : undefined
                      }
                      title={svc?.unit ?? ".service"}
                    >
                      {svcLabel}
                    </dd>
                  </div>
                </dl>

                <footer className="cp-ctrl-card__actions">
                  {needsSetup ? (
                    <button
                      type="button"
                      className="cp-ctrl-card__setup"
                      onClick={() => onConfigure(row.device, "hardware")}
                    >
                      <span>{t("controllerPanel.setupPi")}</span>
                      <ArrowForwardOutline
                        color="currentColor"
                        height="14px"
                        width="14px"
                      />
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="cp-ctrl-card__btn"
                        onClick={() => onConfigure(row.device, "hardware")}
                      >
                        <HardwareChipOutline
                          color="currentColor"
                          height="13px"
                          width="13px"
                        />
                        <span>{t("controllerPanel.btnHardware")}</span>
                      </button>
                      <button
                        type="button"
                        className="cp-ctrl-card__btn"
                        onClick={() => onConfigure(row.device, "service")}
                      >
                        <SettingsOutline
                          color="currentColor"
                          height="13px"
                          width="13px"
                        />
                        <span>{t("controllerPanel.btnService")}</span>
                      </button>
                      <button
                        type="button"
                        className="cp-ctrl-card__btn cp-ctrl-card__btn--shell"
                        onClick={() => onConfigure(row.device, "terminal")}
                      >
                        <TerminalOutline
                          color="currentColor"
                          height="13px"
                          width="13px"
                        />
                        <span>{t("controllerPanel.btnShell")}</span>
                      </button>
                    </>
                  )}
                </footer>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
