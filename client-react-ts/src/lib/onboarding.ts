import {
  insertSensorReadingsBulk,
  insertSliderStatesBulk,
  insertSwitchStatesBulk,
} from "./actuators";
import type { DeviceType } from "./devices";
import { listMyDevices } from "./devices";
import { mergeUserPreferences } from "./userSettings";

const LOCAL_KEY_PREFIX = "bv.onboarding.v1:";

export const DEVICES_CHANGED_EVENT = "bioversee:devices-changed";
export const OPEN_ADD_DEVICE_EVENT = "bioversee:open-add-device";

export function notifyDevicesChanged() {
  window.dispatchEvent(new Event(DEVICES_CHANGED_EVENT));
}

export function requestOpenAddDevice(type?: DeviceType) {
  window.dispatchEvent(
    new CustomEvent(OPEN_ADD_DEVICE_EVENT, { detail: { type } })
  );
}

export function isOnboardingDoneLocal(userId: string): boolean {
  try {
    return localStorage.getItem(`${LOCAL_KEY_PREFIX}${userId}`) === "1";
  } catch {
    return false;
  }
}

export function markOnboardingDoneLocal(userId: string) {
  try {
    localStorage.setItem(`${LOCAL_KEY_PREFIX}${userId}`, "1");
  } catch {
    /* ignore */
  }
}

export async function markOnboardingCompleted(userId: string): Promise<void> {
  markOnboardingDoneLocal(userId);
  await mergeUserPreferences(userId, { onboardingCompleted: true });
}

/** True when the user already owns a device (skip intro). */
export async function userOwnsAnyDevice(): Promise<boolean> {
  const devices = await listMyDevices();
  return devices.length > 0;
}

type SensorSeries = {
  name: string;
  base: number;
  jitter: number;
  decimals?: number;
};

const SENSOR_SERIES: Record<DeviceType, SensorSeries[]> = {
  bioreactor: [
    { name: "temperature", base: 36.8, jitter: 0.7, decimals: 1 },
    { name: "ph", base: 6.95, jitter: 0.14, decimals: 2 },
    { name: "pressure", base: 14.7, jitter: 0.8, decimals: 1 },
    { name: "water_level", base: 78, jitter: 2, decimals: 0 },
  ],
  pressure_vessel: [{ name: "vesselLevel", base: 52, jitter: 8, decimals: 0 }],
  membrane_bioreactor: [
    { name: "tmp", base: 18.5, jitter: 2.4, decimals: 1 },
    { name: "uvIrradiance", base: 19.2, jitter: 1.1, decimals: 1 },
    { name: "turbidity", base: 11.5, jitter: 1.8, decimals: 1 },
    { name: "temperature", base: 25.4, jitter: 0.6, decimals: 1 },
    { name: "ph", base: 7.05, jitter: 0.12, decimals: 2 },
    { name: "water_level", base: 85, jitter: 2, decimals: 0 },
    { name: "mbrTankLevel", base: 85, jitter: 2, decimals: 0 },
  ],
  water_purifier: [{ name: "pufferwtlvl", base: 58, jitter: 10, decimals: 0 }],
  pipe_fitting: [],
};

function roundValue(value: number, decimals = 1): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

/**
 * Writes 10 sensor samples per primary metric, spaced 1 minute apart
 * over the last 10 minutes, plus a sensible starting actuator state.
 */
export async function seedOnboardingSampleData(
  deviceId: string,
  type: DeviceType,
  userId: string
): Promise<void> {
  const now = Date.now();
  const series = SENSOR_SERIES[type];
  const rows: Array<{
    device_id: string;
    name: string;
    value: number;
    user_id: string | null;
    created_at: string;
    updated_at: string;
  }> = [];

  for (let i = 9; i >= 0; i -= 1) {
    const createdAt = new Date(now - i * 60_000).toISOString();
    for (const metric of series) {
      const drift = (Math.random() * 2 - 1) * metric.jitter;
      const value = roundValue(metric.base + drift, metric.decimals ?? 1);
      rows.push({
        device_id: deviceId,
        name: metric.name,
        value,
        user_id: userId,
        created_at: createdAt,
        updated_at: createdAt,
      });
    }
  }

  await insertSensorReadingsBulk(rows);

  // One-shot actuator baseline so controls are not empty.
  if (type === "bioreactor") {
    await insertSliderStatesBulk([
      { device_id: deviceId, name: "rotor", state: 135, user_id: userId },
      { device_id: deviceId, name: "aerator", state: 55, user_id: userId },
      { device_id: deviceId, name: "temperature_setpoint", state: 37, user_id: userId },
      { device_id: deviceId, name: "ph_setpoint", state: 7, user_id: userId },
      { device_id: deviceId, name: "water_level", state: 78, user_id: userId },
    ]);
    await insertSwitchStatesBulk([
      { device_id: deviceId, name: "switchJacketPump", state: false, user_id: userId },
      { device_id: deviceId, name: "switchDoseControl", state: false, user_id: userId },
      { device_id: deviceId, name: "switchAcidPump", state: false, user_id: userId },
      { device_id: deviceId, name: "switchBasePump", state: false, user_id: userId },
    ]);
  } else if (type === "pressure_vessel") {
    const level = rows[rows.length - 1]?.value ?? 50;
    await insertSliderStatesBulk([
      { device_id: deviceId, name: "vesselLevel", state: level, user_id: userId },
    ]);
  } else if (type === "membrane_bioreactor") {
    await insertSliderStatesBulk([
      { device_id: deviceId, name: "uvIntensity", state: 75, user_id: userId },
      { device_id: deviceId, name: "aerator", state: 55, user_id: userId },
      { device_id: deviceId, name: "rotor", state: 90, user_id: userId },
      { device_id: deviceId, name: "water_level", state: 85, user_id: userId },
      { device_id: deviceId, name: "mbrAerationLevel", state: 50, user_id: userId },
    ]);
    await insertSwitchStatesBulk([
      { device_id: deviceId, name: "uvLamp", state: true, user_id: userId },
      { device_id: deviceId, name: "permeatePump", state: true, user_id: userId },
      { device_id: deviceId, name: "backwashValve", state: false, user_id: userId },
      { device_id: deviceId, name: "mbrFlow", state: true, user_id: userId },
      { device_id: deviceId, name: "mbrAeration", state: true, user_id: userId },
    ]);
  } else if (type === "water_purifier") {
    await insertSliderStatesBulk([
      { device_id: deviceId, name: "agitator", state: 40, user_id: userId },
    ]);
    await insertSwitchStatesBulk([
      { device_id: deviceId, name: "switchPump1", state: false, user_id: userId },
    ]);
  }
  notifyDevicesChanged();
}
