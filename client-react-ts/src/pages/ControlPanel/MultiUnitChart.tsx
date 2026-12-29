import { type ComponentType, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  DownloadOutline,
  EyeOutline,
  FlaskOutline,
  SpeedometerOutline,
  SunnyOutline,
  ThermometerOutline,
  WaterOutline,
} from "react-ionicons";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { getSensorReadings } from "../../lib/actuators";
import type { AccessibleDevice } from "../../lib/devices";
import { subscribeOpiNavigation } from "../../lib/opiNavigation";
import { subscribePlcLive } from "../../lib/plcLive";
import { deviceDisplayTag } from "./dashboardMetrics";

type IonIconProps = {
  color?: string;
  height?: string;
  width?: string;
};

type ChannelOption = {
  id: string;
  label: string;
  unit: string;
  Icon: ComponentType<IonIconProps>;
};

const CHANNELS: ChannelOption[] = [
  { id: "temperature", label: "Temp", unit: "°C", Icon: ThermometerOutline },
  { id: "ph", label: "pH", unit: "", Icon: FlaskOutline },
  { id: "water_level", label: "Level", unit: "%", Icon: WaterOutline },
  { id: "tmp", label: "TMP", unit: "kPa", Icon: SpeedometerOutline },
  { id: "uvIrradiance", label: "UV", unit: "mW/cm²", Icon: SunnyOutline },
  { id: "turbidity", label: "Turbidity", unit: "NTU", Icon: EyeOutline },
];

const SERIES_COLORS = [
  "#0f9f6e",
  "#2563eb",
  "#d97706",
  "#7c3aed",
  "#db2777",
  "#0891b2",
];

type MultiUnitChartProps = {
  devices: AccessibleDevice[];
  refreshTick: number;
};

function formatTimeShort(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export default function MultiUnitChart({
  devices,
  refreshTick,
}: MultiUnitChartProps) {
  const { t } = useTranslation();
  const [channel, setChannel] = useState<string>("temperature");
  const [seriesByDevice, setSeriesByDevice] = useState<
    Record<string, { value: number; created_at: string }[]>
  >({});

  useEffect(() => {
    return subscribeOpiNavigation((nav) => {
      if (
        nav.destination === "dashboard_process" &&
        nav.channel &&
        CHANNELS.some((c) => c.id === nav.channel)
      ) {
        setChannel(nav.channel);
      }
    });
  }, []);

  const deviceKey = useMemo(
    () => devices.map((d) => d.id).join(","),
    [devices]
  );

  useEffect(() => {
    let cancelled = false;
    if (devices.length === 0) {
      setSeriesByDevice({});
      return;
    }
    void Promise.all(
      devices.map(async (dev) => {
        const rows = await getSensorReadings(dev.id, channel, 32).catch(() => []);
        return [dev.id, rows.slice(-24)] as const;
      })
    ).then((entries) => {
      if (cancelled) return;
      const map: Record<string, { value: number; created_at: string }[]> = {};
      for (const [id, rows] of entries) {
        map[id] = rows;
      }
      setSeriesByDevice(map);
    });

    const unsubs = devices.map((dev) =>
      subscribePlcLive(dev.id, (snap) => {
        if (cancelled || !(channel in snap.sensors)) return;
        const val = snap.sensors[channel];
        if (typeof val !== "number" || !Number.isFinite(val)) return;
        const ts = snap.sensorTs[channel] || new Date().toISOString();
        setSeriesByDevice((prev) => {
          const cur = prev[dev.id] ?? [];
          const last = cur[cur.length - 1];
          if (
            last &&
            Math.abs(Date.parse(ts) - Date.parse(last.created_at)) < 800 &&
            Math.abs(last.value - val) < 0.005
          ) {
            return prev;
          }
          return {
            ...prev,
            [dev.id]: [...cur.slice(-27), { value: val, created_at: ts }],
          };
        });
      }),
    );

    return () => {
      cancelled = true;
      for (const u of unsubs) u();
    };
  }, [deviceKey, channel, refreshTick, devices]);

  const activeMeta =
    CHANNELS.find((c) => c.id === channel) ?? CHANNELS[0]!;

  const { chartRows, activeDevices } = useMemo(() => {
    const withData = devices.filter(
      (d) => (seriesByDevice[d.id]?.length ?? 0) > 0
    );
    const bucketMap = new Map<
      number,
      { ts: number; time: string; [devId: string]: number | string }
    >();

    for (const dev of withData) {
      for (const pt of seriesByDevice[dev.id] ?? []) {
        const ms = Date.parse(pt.created_at);
        if (!Number.isFinite(ms)) continue;
        // Bucket within 2-second windows so concurrent reactor logs align.
        const bucket = Math.round(ms / 2000) * 2000;
        let row = bucketMap.get(bucket);
        if (!row) {
          row = { ts: bucket, time: formatTimeShort(pt.created_at) };
          bucketMap.set(bucket, row);
        }
        row[dev.id] = Number(pt.value.toFixed(2));
      }
    }

    const sorted = [...bucketMap.values()]
      .sort((a, b) => a.ts - b.ts)
      .slice(-28);
    return { chartRows: sorted, activeDevices: withData };
  }, [devices, seriesByDevice]);

  const exportCsv = () => {
    if (chartRows.length === 0 || activeDevices.length === 0) return;
    const headers = [
      "timestamp",
      ...activeDevices.map((d) => `${deviceDisplayTag(d)} (${channel})`),
    ];
    const lines = [
      headers.join(","),
      ...chartRows.map((row) =>
        [
          new Date(row.ts).toISOString(),
          ...activeDevices.map((d) =>
            row[d.id] != null ? String(row[d.id]) : ""
          ),
        ].join(",")
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `bioversee-${channel}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section
      className="cp-panel cp-panel--telemetry"
      data-opi="telemetry-chart"
    >
      <div className="cp-panel__head">
        <div className="cp-panel__title-group">
          <h3 className="cp-panel__title">
            {t("controlPanel.dashMultiChart")}
          </h3>
          {activeMeta.unit ? (
            <span className="cp-panel__unit">{activeMeta.unit}</span>
          ) : null}
        </div>
        <div className="cp-panel__tools">
          <div className="cp-panel__chips" role="tablist">
            {CHANNELS.map((ch) => {
              const Icon = ch.Icon;
              const isActive = channel === ch.id;
              return (
                <button
                  key={ch.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`cp-panel__chip${isActive ? " is-active" : ""}`}
                  onClick={() => setChannel(ch.id)}
                >
                  <span className="cp-panel__btn-icon" aria-hidden>
                    <Icon color="currentColor" height="13px" width="13px" />
                  </span>
                  <span>{ch.label}</span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="cp-panel__csv"
            data-opi="export-csv"
            disabled={chartRows.length === 0}
            title={t("controlPanel.dashExportCsv")}
            onClick={exportCsv}
          >
            <span className="cp-panel__btn-icon" aria-hidden>
              <DownloadOutline color="currentColor" height="13.5px" width="13.5px" />
            </span>
            <span>CSV</span>
          </button>
        </div>
      </div>

      {chartRows.length === 0 || activeDevices.length === 0 ? (
        <div className="cp-panel__empty">
          <p>{t("controlPanel.dashNoSeries")}</p>
        </div>
      ) : (
        <div className="cp-panel__chart">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={chartRows}
              margin={{ top: 8, right: 12, left: -12, bottom: 0 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                stroke="var(--bv-line)"
                vertical={false}
              />
              <XAxis
                dataKey="time"
                tick={{ fontSize: 11, fill: "var(--bv-text-secondary)" }}
                axisLine={false}
                tickLine={false}
                minTickGap={22}
              />
              <YAxis
                tick={{ fontSize: 11, fill: "var(--bv-text-secondary)" }}
                axisLine={false}
                tickLine={false}
                width={46}
              />
              <Tooltip
                contentStyle={{
                  background: "var(--bv-card)",
                  border: "1px solid var(--bv-line)",
                  borderRadius: 10,
                  fontSize: 12,
                }}
              />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              {activeDevices.map((dev, index) => (
                <Line
                  key={dev.id}
                  type="monotone"
                  dataKey={dev.id}
                  name={deviceDisplayTag(dev)}
                  stroke={SERIES_COLORS[index % SERIES_COLORS.length]}
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      )}
    </section>
  );
}
