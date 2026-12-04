import { isEmpty } from "lodash";
import React, { useEffect, useId, useMemo, useState } from "react";
import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { getSensorReadings } from "../../lib/actuators";
import AnimatedNumber from "../AnimatedNumber";
import "./Chart.css";

interface ChartProps {
  deviceId: string;
  name: string;
  label: string;
  /** Optional unit shown beside the latest value (e.g. psi). */
  unit?: string;
  /**
   * Control setpoint overlaid on the sensor series (same channel the
   * jacket / dosing loops read — temperature or pH).
   */
  setpoint?: number | null;
  /** Short label for the setpoint chip / reference line (e.g. "SP"). */
  setpointLabel?: string;
}

type ChartPoint = {
  time: string;
  value: number;
  fullTime: string;
};

const Chart: React.FC<ChartProps> = (props) => {
  const gradientId = useId().replace(/:/g, "");
  const [data, setData] = useState<
    { name: string; value: number; created_at: string }[]
  >([]);

  const fetchData = () => {
    if (!props.deviceId) return;
    getSensorReadings(props.deviceId, props.name)
      .then((rows) => setData(rows as any))
      .catch((error) => console.error("Fetch error:", error));
  };

  useEffect(() => {
    fetchData();
    const interval = setInterval(fetchData, 5000);
    return () => clearInterval(interval);
  }, [props.deviceId, props.name]);

  const formattedData = useMemo<ChartPoint[]>(() => {
    if (isEmpty(data)) return [];

    const lastSixData = data.slice(-6);
    const times = lastSixData.map((item) =>
      formatClock(item.created_at, false),
    );
    const needsSeconds = new Set(times).size < times.length;

    return lastSixData.map((item) => ({
      time: formatClock(item.created_at, needsSeconds),
      fullTime: formatClock(item.created_at, true),
      value: round2(Number(item.value)),
    }));
  }, [data]);

  const setpoint =
    props.setpoint != null && Number.isFinite(props.setpoint)
      ? round2(props.setpoint)
      : null;
  const setpointLabel = props.setpointLabel ?? "Setpoint";

  const { minValue, maxValue, latest } = useMemo(() => {
    if (formattedData.length === 0 && setpoint == null) {
      return { minValue: 0, maxValue: 1, latest: null as number | null };
    }

    const values = formattedData.map((item) => item.value);
    if (setpoint != null) values.push(setpoint);
    if (values.length === 0) {
      return { minValue: 0, maxValue: 1, latest: null as number | null };
    }

    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min;
    const pad = span === 0 ? Math.max(Math.abs(max) * 0.05, 0.5) : span * 0.18;

    return {
      minValue: round2(min - pad),
      maxValue: round2(max + pad),
      latest:
        formattedData.length > 0
          ? (formattedData[formattedData.length - 1]?.value ?? null)
          : null,
    };
  }, [formattedData, setpoint]);

  return (
    <div className="bv-chart">
      <div className="bv-chart__meta">
        <h3 className="bv-chart__label">{props.label}</h3>
        <div className="bv-chart__meta-values">
          {setpoint != null ? (
            <div className="bv-chart__setpoint" title={setpointLabel}>
              <span className="bv-chart__setpoint-tag">SP</span>
              <AnimatedNumber
                className="bv-chart__setpoint-value"
                value={setpoint}
                decimals={2}
              />
              {props.unit ? (
                <span className="bv-chart__unit">{props.unit}</span>
              ) : null}
            </div>
          ) : null}
          {latest !== null && (
            <div className="bv-chart__reading">
              <AnimatedNumber
                className="bv-chart__value"
                value={latest}
                decimals={2}
              />
              {props.unit ? (
                <span className="bv-chart__unit">{props.unit}</span>
              ) : null}
            </div>
          )}
        </div>
      </div>

      <div className="bv-chart__plot">
        {formattedData.length === 0 ? (
          <div className="bv-chart__empty">Waiting for readings…</div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart
              data={formattedData}
              margin={{ top: 8, right: 6, left: 0, bottom: 0 }}
            >
              <defs>
                <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="0%"
                    stopColor="var(--bv-accent)"
                    stopOpacity={0.28}
                  />
                  <stop
                    offset="100%"
                    stopColor="var(--bv-accent)"
                    stopOpacity={0.02}
                  />
                </linearGradient>
              </defs>
              <CartesianGrid
                stroke="var(--bv-line)"
                strokeDasharray="0"
                vertical={false}
              />
              <XAxis
                dataKey="time"
                axisLine={false}
                tickLine={false}
                tickMargin={8}
                minTickGap={28}
                tick={{
                  fill: "var(--bv-text-tertiary)",
                  fontSize: 11,
                  fontWeight: 500,
                }}
              />
              <YAxis
                domain={[minValue, maxValue]}
                width={44}
                axisLine={false}
                tickLine={false}
                tickMargin={6}
                tickCount={5}
                tickFormatter={(value: number) => round2(value).toFixed(2)}
                tick={{
                  fill: "var(--bv-text-tertiary)",
                  fontSize: 11,
                  fontWeight: 500,
                }}
              />
              <Tooltip
                cursor={{
                  stroke: "var(--bv-accent-bright)",
                  strokeWidth: 1,
                  strokeDasharray: "4 4",
                }}
                content={
                  <ChartTooltip
                    labelName={props.label}
                    unit={props.unit}
                    setpoint={setpoint}
                    setpointLabel={setpointLabel}
                  />
                }
              />
              {setpoint != null ? (
                <ReferenceLine
                  y={setpoint}
                  stroke="var(--bv-text-secondary)"
                  strokeDasharray="5 4"
                  strokeWidth={1.5}
                  ifOverflow="extendDomain"
                />
              ) : null}
              <Area
                type="monotone"
                dataKey="value"
                stroke="var(--bv-accent)"
                strokeWidth={2.25}
                fill={`url(#${gradientId})`}
                activeDot={{
                  r: 5,
                  strokeWidth: 2,
                  stroke: "#fff",
                  fill: "var(--bv-accent-hover)",
                }}
                dot={{
                  r: 3,
                  strokeWidth: 1.5,
                  stroke: "var(--bv-accent)",
                  fill: "#fff",
                }}
                isAnimationActive
                animationDuration={450}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>
    </div>
  );
};

function ChartTooltip({
  active,
  payload,
  labelName,
  unit,
  setpoint,
  setpointLabel,
}: {
  active?: boolean;
  payload?: Array<{ value?: number | string; payload?: ChartPoint }>;
  labelName: string;
  unit?: string;
  setpoint?: number | null;
  setpointLabel?: string;
}) {
  if (!active || !payload?.length) return null;

  const point = payload[0];
  const value = Number(point.value);
  const time = point.payload?.fullTime ?? "";

  return (
    <div className="bv-chart__tooltip">
      <div className="bv-chart__tooltip-label">{labelName}</div>
      <div className="bv-chart__tooltip-reading">
        <AnimatedNumber
          className="bv-chart__tooltip-value"
          value={value}
          decimals={2}
        />
        {unit ? <span className="bv-chart__unit">{unit}</span> : null}
      </div>
      {setpoint != null ? (
        <div className="bv-chart__tooltip-setpoint">
          {setpointLabel ?? "SP"}{" "}
          <span className="bv-chart__tooltip-setpoint-value">
            {setpoint.toFixed(2)}
            {unit ? ` ${unit}` : ""}
          </span>
        </div>
      ) : null}
      {time && <div className="bv-chart__tooltip-time">{time}</div>}
    </div>
  );
}

function formatClock(timestamp: string, withSeconds: boolean) {
  const date = new Date(timestamp);
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, "0");
  if (!withSeconds) return `${hours}:${minutes}`;
  const seconds = String(date.getSeconds()).padStart(2, "0");
  return `${hours}:${minutes}:${seconds}`;
}

function round2(value: number) {
  return Math.round(value * 100) / 100;
}

export default Chart;
