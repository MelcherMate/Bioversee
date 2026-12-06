import { useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import {
  ArrowForwardOutline,
  HardwareChipOutline,
  SettingsOutline,
  TerminalOutline,
} from "react-ionicons";
import type { AccessibleDevice, DeviceCardSnapshot } from "../../lib/devices";
import {
  CONTROLLER_PLATFORM_BY_ID,
  CONTROLLER_PROTOCOLS,
  REVPI_MODULE_OPTIONS,
  formatWireSource,
  parseControllerConfig,
  parsePiHostInfo,
  parsePiWiring,
  type DeviceCredentialSummary,
} from "../../lib/edgeController";
import { parsePlantTag } from "../../lib/plantTags";
import { snapshotLatestMs } from "./dashboardMetrics";

import type { ControllerModalTab } from "./ControllerSpecModal";

type ControllerFilter = "all" | "rpi" | "revpi" | "unbound";
type HeartbeatState = "online" | "stale" | "offline" | "unbound";

type ControllersPanelProps = {
  devices: AccessibleDevice[];
  snapshots: DeviceCardSnapshot[];
  credentials: DeviceCredentialSummary[];
  onConfigure: (device: AccessibleDevice, initialTab?: ControllerModalTab) => void;
  onInspect: (deviceId: string) => void;
};

const MODULE_LABEL_MAP = Object.fromEntries(
  REVPI_MODULE_OPTIONS.map((m) => [m.id, m.label])
);
const PROTOCOL_LABEL_MAP = Object.fromEntries(
  CONTROLLER_PROTOCOLS.map((p) => [p.id, p.label])
);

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
  onConfigure,
  onInspect,
}: ControllersPanelProps) {
  const { t } = useTranslation();
  const [filter, setFilter] = useState<ControllerFilter>("all");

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
      const piHost = parsePiHostInfo(device.config);
      const platform = CONTROLLER_PLATFORM_BY_ID[cfg.platform];
      const wiring = parsePiWiring(device.config);
      const creds = credsByDevice.get(device.id) ?? [];
      const credTimes = creds
        .map((c) => (c.last_used_at ? Date.parse(c.last_used_at) : NaN))
        .filter((n) => Number.isFinite(n));
      const snapMs = snapshotLatestMs(snapById.get(device.id));
      const latestMs =
        credTimes.length > 0 || snapMs != null
          ? Math.max(...credTimes, ...(snapMs != null ? [snapMs] : []))
          : null;

      let heartbeat: HeartbeatState = "unbound";
      if (latestMs != null) {
        const ageMs = Date.now() - latestMs;
        if (ageMs < 2 * 60 * 1000) heartbeat = "online";
        else if (ageMs < 15 * 60 * 1000) heartbeat = "stale";
        else heartbeat = "offline";
      } else if (
        creds.length > 0 ||
        wiring.length > 0 ||
        cfg.host ||
        piHost.hostname
      ) {
        heartbeat = "offline";
      }

      return {
        device,
        cfg,
        piHost,
        platform,
        wiring,
        creds,
        latestMs,
        heartbeat,
      };
    });
  }, [devices, credsByDevice, snapById]);

  const counts = useMemo(() => {
    let rpi = 0;
    let revpi = 0;
    let online = 0;
    let channels = 0;
    for (const row of rows) {
      if (row.platform.family === "rpi") rpi += 1;
      else revpi += 1;
      if (row.heartbeat === "online") online += 1;
      channels += row.wiring.length;
    }
    return { rpi, revpi, online, channels };
  }, [rows]);

  const filtered = useMemo(() => {
    if (filter === "rpi") {
      return rows.filter((r) => r.platform.family === "rpi");
    }
    if (filter === "revpi") {
      return rows.filter((r) => r.platform.family !== "rpi");
    }
    if (filter === "unbound") {
      return rows.filter((r) => r.heartbeat === "unbound");
    }
    return rows;
  }, [rows, filter]);

  return (
    <section className="cp-panel cp-ctrl">
      <div className="cp-panel__head">
        <div className="cp-ctrl__title-group">
          <HardwareChipOutline color="var(--bv-accent-hover)" height="16px" width="16px" />
          <div>
            <h3 className="cp-panel__title">
              {t("controllerPanel.sectionTitle")}
            </h3>
            <p className="cp-ctrl__summary">
              {t("controllerPanel.sectionSummary", {
                online: counts.online,
                total: rows.length,
                rpi: counts.rpi,
                revpi: counts.revpi,
                channels: counts.channels,
              })}
            </p>
          </div>
        </div>
      </div>

      <div className="cp-panel__chips" role="tablist">
        {(
          [
            ["all", t("controllerPanel.filterAll", { count: rows.length })],
            ["rpi", `Raspberry Pi (${counts.rpi})`],
            ["revpi", `RevPi / PLC (${counts.revpi})`],
            [
              "unbound",
              t("controllerPanel.filterUnbound", {
                count: rows.filter((r) => r.heartbeat === "unbound").length,
              }),
            ],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={filter === key}
            className={`cp-panel__chip${filter === key ? " is-active" : ""}`}
            onClick={() => setFilter(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="cp-ctrl__empty">
          <p>{t("controllerPanel.noneInFilter")}</p>
        </div>
      ) : (
        <div className="cp-ctrl__grid">
          {filtered.map((row) => {
            const tag = parsePlantTag(row.device.config);
            const isRevPi = row.platform.family !== "rpi";
            const sensorCount = row.wiring.filter((w) => w.role === "sensor").length;
            const actuatorCount = row.wiring.filter((w) => w.role === "actuator").length;
            const primaryCred = row.creds[0] ?? null;

            return (
              <article
                key={row.device.id}
                className={`cp-ctrl-card${isRevPi ? " is-revpi" : ""}`}
              >
                <div className="cp-ctrl-card__top">
                  <div className="cp-ctrl-card__unit">
                    <span className="cp-card__tag">
                      {tag?.full || row.device.name}
                    </span>
                    <span
                      className={`cp-ctrl-card__plat${isRevPi ? " is-revpi" : ""}`}
                    >
                      {row.platform.shortLabel}
                    </span>
                  </div>

                  <span
                    className={`cp-ctrl-card__hb is-${row.heartbeat}`}
                  >
                    <span className="cp-ctrl-card__hb-dot" aria-hidden />
                    <span>
                      {t(`controllerPanel.hb.${row.heartbeat}`)}
                      {row.latestMs != null ? ` · ${formatRelativeMs(row.latestMs)}` : ""}
                    </span>
                  </span>
                </div>

                <div className="cp-ctrl-card__meta">
                  <span>
                    {PROTOCOL_LABEL_MAP[row.cfg.protocol] ?? row.cfg.protocol}
                  </span>
                  {row.piHost.hostname || row.cfg.host ? (
                    <span className="cp-ctrl-card__mono">
                      {row.piHost.hostname || row.cfg.host}
                      {row.piHost.lan_ip ? ` · ${row.piHost.lan_ip}` : ""}
                    </span>
                  ) : primaryCred?.label ? (
                    <span className="cp-ctrl-card__mono">
                      {primaryCred.label}
                    </span>
                  ) : null}
                </div>

                <div className="cp-ctrl-card__modules">
                  {row.cfg.modules.map((m) => (
                    <span key={m} className="cp-card__spec-chip">
                      {MODULE_LABEL_MAP[m] ?? m}
                    </span>
                  ))}
                  {row.cfg.service ? (
                    <button
                      type="button"
                      className="cp-card__spec-chip"
                      onClick={() => onConfigure(row.device, "service")}
                      title={row.cfg.service.unit}
                    >
                      {row.cfg.service.unit} ·{" "}
                      {(row.cfg.service.revision ?? 0) >
                      (row.cfg.service.applied_revision ?? 0)
                        ? t("controllerPanel.svcPendingShort")
                        : row.cfg.service.runtime_state ?? "configured"}
                    </button>
                  ) : null}
                </div>

                <div className="cp-ctrl-card__io">
                  {row.wiring.length === 0 ? (
                    <span className="cp-ctrl-card__io-empty">
                      {t("controllerPanel.ioUnmapped")}
                    </span>
                  ) : (
                    <>
                      <span className="cp-ctrl-card__io-counts">
                        {t("controllerPanel.ioCounts", {
                          sensors: sensorCount,
                          actuators: actuatorCount,
                        })}
                      </span>
                      <div className="cp-ctrl-card__wires">
                        {row.wiring.slice(0, 4).map((w, idx) => (
                          <span
                            key={`${w.name}-${idx}`}
                            className="cp-ctrl-card__wire-chip"
                            title={`${w.driver} · ${formatWireSource(w)}`}
                          >
                            {w.name} ({formatWireSource(w)})
                          </span>
                        ))}
                        {row.wiring.length > 4 ? (
                          <span className="cp-ctrl-card__wire-chip">
                            +{row.wiring.length - 4}
                          </span>
                        ) : null}
                      </div>
                    </>
                  )}
                </div>

                <div className="cp-ctrl-card__foot">
                  <button
                    type="button"
                    className="cp-card__inspect"
                    onClick={() => onConfigure(row.device, "hardware")}
                  >
                    <SettingsOutline color="currentColor" height="14px" width="14px" />
                    <span>{t("controllerPanel.configureBtn")}</span>
                  </button>
                  <button
                    type="button"
                    className="cp-ctrl-card__setup"
                    onClick={() => onConfigure(row.device, "service")}
                  >
                    .service
                  </button>
                  <button
                    type="button"
                    className="cp-ctrl-card__setup"
                    onClick={() => onConfigure(row.device, "terminal")}
                    title={t("controllerPanel.tabTerminal")}
                    style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}
                  >
                    <TerminalOutline color="currentColor" height="13px" width="13px" />
                    <span>{t("controllerPanel.terminalBtn")}</span>
                  </button>
                  {row.heartbeat === "unbound" && !isRevPi ? (
                    <Link className="cp-ctrl-card__setup" to="/pi-setup">
                      {t("controllerPanel.setupPi")}
                    </Link>
                  ) : null}
                  <button
                    type="button"
                    className="cp-card__gear"
                    title={t("controlPanel.dashInspectBlueprint")}
                    onClick={() => onInspect(row.device.id)}
                  >
                    <ArrowForwardOutline color="currentColor" height="14px" width="14px" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
