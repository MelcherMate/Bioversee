import { APPLE_DEPTH_COLORS } from "../components/pressure-vessel/apple-depth-style";
import type { JacketMode } from "../components/Canvas/BioreactorCard";

/** Matches the jacket setpoint slider range (°C). */
export const THERMAL_TEMP_MIN_C = 15;
export const THERMAL_TEMP_MAX_C = 50;

/** Cold end of the jacket fluid scale (lowest temperature). */
export const THERMAL_COLOR_COLD = APPLE_DEPTH_COLORS.cyan;
/** Hot end of the jacket fluid scale (highest temperature). */
export const THERMAL_COLOR_HOT = "#e11d48";

/** Cells along one circulation loop (0 = HX outlet → last = HX return). */
export const THERMAL_LOOP_CELLS = 48;

/**
 * Convective loop temperature field. Index 0 is fluid leaving the HX; the
 * last index is fluid returning to the HX inlet.
 */
export type ThermalLoopField = {
  cells: number[];
  /** HX-conditioned outlet temperature (°C), slowly tracks the control target. */
  hxOutletC: number;
  circulating: boolean;
};

/** Inputs that drive the jacket HX + circulation simulation. */
export type ThermalLoopDrive = {
  pumpOn: boolean;
  setpointC: number;
  /** Vessel / process temperature the jacket is trying to reach. */
  vesselTempC: number | null;
};

function hexToRgb(hex: string) {
  const h = hex.replace("#", "");
  return {
    r: parseInt(h.slice(0, 2), 16),
    g: parseInt(h.slice(2, 4), 16),
    b: parseInt(h.slice(4, 6), 16),
  };
}

export function lerpHex(from: string, to: string, t: number) {
  const a = hexToRgb(from);
  const b = hexToRgb(to);
  const u = Math.min(1, Math.max(0, t));
  const r = Math.round(a.r + (b.r - a.r) * u);
  const g = Math.round(a.g + (b.g - a.g) * u);
  const bl = Math.round(a.b + (b.b - a.b) * u);
  return `#${[r, g, bl].map((n) => n.toString(16).padStart(2, "0")).join("")}`;
}

export function clampTempC(tempC: number): number {
  return Math.min(THERMAL_TEMP_MAX_C, Math.max(THERMAL_TEMP_MIN_C, tempC));
}

/** Map °C onto the cyan→crimson temperature color scale. */
export function thermalColorAtTempC(tempC: number): string {
  const span = THERMAL_TEMP_MAX_C - THERMAL_TEMP_MIN_C;
  const heat01 = (clampTempC(tempC) - THERMAL_TEMP_MIN_C) / span;
  return lerpHex(THERMAL_COLOR_COLD, THERMAL_COLOR_HOT, heat01);
}

export function thermalColorAtHeat(heat01: number): string {
  return lerpHex(THERMAL_COLOR_COLD, THERMAL_COLOR_HOT, heat01);
}

export function jacketModeToHeat01(mode: JacketMode): number | null {
  if (mode === "warm") return 1;
  if (mode === "cold") return 0;
  return null;
}

export function jacketModeToThermalColor(mode: JacketMode): string | null {
  const heat = jacketModeToHeat01(mode);
  return heat == null ? null : thermalColorAtHeat(heat);
}

export function createThermalLoopField(seedTempC = 37): ThermalLoopField {
  const t = clampTempC(seedTempC);
  return {
    cells: Array.from({ length: THERMAL_LOOP_CELLS }, () => t),
    hxOutletC: t,
    circulating: false,
  };
}

/**
 * Sample the loop temperature at a normalized station (0 = HX outlet, 1 = return).
 */
export function thermalFieldTempAt(
  field: ThermalLoopField,
  loopPos01: number
): number {
  const n = field.cells.length;
  if (n <= 0) return THERMAL_TEMP_MIN_C;
  if (n === 1) return field.cells[0]!;
  const t = Math.min(1, Math.max(0, loopPos01)) * (n - 1);
  const i = Math.min(n - 2, Math.max(0, Math.floor(t)));
  const f = t - i;
  return field.cells[i]! + (field.cells[i + 1]! - field.cells[i]!) * f;
}

export function thermalFieldColorAt(
  field: ThermalLoopField,
  loopPos01: number
): string {
  return thermalColorAtTempC(thermalFieldTempAt(field, loopPos01));
}

/** Build evenly spaced color samples across a loop span for path painting. */
export function thermalFieldColorStops(
  field: ThermalLoopField,
  start01: number,
  end01: number,
  samples = 10
): Array<{ at01: number; color: string }> {
  const count = Math.max(2, samples);
  const stops: Array<{ at01: number; color: string }> = [];
  for (let i = 0; i < count; i++) {
    const u = i / (count - 1);
    const loopPos = start01 + (end01 - start01) * u;
    stops.push({ at01: u, color: thermalFieldColorAt(field, loopPos) });
  }
  return stops;
}

/**
 * HX outlet set-point: heat when the vessel is below target, cool when above.
 * Overshoots slightly so the return stream can mix toward the vessel target.
 */
export function hxOutletTargetC(drive: ThermalLoopDrive, returnC: number): number {
  const setpoint = clampTempC(drive.setpointC);
  const vessel = clampTempC(drive.vesselTempC ?? returnC);
  if (!drive.pumpOn) return returnC;

  const err = setpoint - vessel;
  const boost = Math.min(8, Math.max(1.2, Math.abs(err) * 0.55));
  if (err > 0.35) return clampTempC(Math.max(returnC, setpoint) + boost * 0.35);
  if (err < -0.35) return clampTempC(Math.min(returnC, setpoint) - boost * 0.35);
  // Hold: nudge the loop toward the setpoint through the HX.
  return setpoint;
}

/**
 * One simulation step: HX thermal inertia, then upwind convection + mild
 * conduction along the loop (CFD-style 1-D energy transport).
 */
export function stepThermalLoopField(
  field: ThermalLoopField,
  drive: ThermalLoopDrive,
  dtSec: number
): ThermalLoopField {
  const dt = Math.min(0.05, Math.max(0, dtSec));
  const n = field.cells.length;
  const cells = field.cells.slice();
  const returnC = cells[n - 1] ?? field.hxOutletC;
  const hxTarget = hxOutletTargetC(drive, returnC);

  // Plate HX thermal mass — outlet temperature ramps, it does not snap.
  const hxTau = drive.pumpOn ? 2.2 : 6;
  const hxAlpha = 1 - Math.exp(-dt / hxTau);
  const hxOutletC = field.hxOutletC + (hxTarget - field.hxOutletC) * hxAlpha;

  const circulating = drive.pumpOn;
  if (circulating) {
    // ~0.42 loop / s → a conditioned slug laps the plant in ~2.4 s.
    const advect = 1 - Math.exp(-dt * 0.42 * n);
    // Neighbor mixing (numerical diffusion ≈ turbulent conduction).
    const diffuse = 1 - Math.exp(-dt * 0.28);

    // Upwind convection from a frozen field so the HX plume travels as a
    // coherent front, then softens by conduction into the return stream.
    const advected = cells.slice();
    advected[0] = hxOutletC;
    for (let i = 1; i < n; i++) {
      advected[i] = cells[i]! + (cells[i - 1]! - cells[i]!) * advect;
    }
    if (n >= 3 && diffuse > 0.001) {
      for (let i = 1; i < n - 1; i++) {
        const lap =
          advected[i - 1]! + advected[i + 1]! - 2 * advected[i]!;
        cells[i] = advected[i]! + lap * (diffuse * 0.5);
      }
      cells[0] = hxOutletC;
      cells[n - 1] = advected[n - 1]!;
    } else {
      for (let i = 0; i < n; i++) cells[i] = advected[i]!;
    }
  } else {
    // Idle: slow equalization toward a still pool (conduction only).
    const diffuse = 1 - Math.exp(-dt * 0.08);
    if (n >= 3 && diffuse > 0.001) {
      const next = cells.slice();
      for (let i = 1; i < n - 1; i++) {
        const lap = cells[i - 1]! + cells[i + 1]! - 2 * cells[i]!;
        next[i] = cells[i]! + lap * (diffuse * 0.5);
      }
      next[0] = cells[0]! + (hxOutletC - cells[0]!) * diffuse;
      for (let i = 0; i < n; i++) cells[i] = next[i]!;
    }
  }

  return { cells, hxOutletC, circulating };
}

/* ---- Legacy wave helpers (kept for any residual call sites) ---- */

/** @deprecated Prefer ThermalLoopField */
export type ThermalColorWave = {
  fromColor: string;
  toColor: string;
  front01: number;
};

export const THERMAL_LOOP_WAVE_SECONDS = 7.5;
export const THERMAL_LOOP_WAVE_BAND = 0.08;

export function thermalWaveColorAt(
  wave: ThermalColorWave,
  loopPos01: number
): string {
  const pos = Math.min(1, Math.max(0, loopPos01));
  const half = THERMAL_LOOP_WAVE_BAND / 2;
  const t =
    (wave.front01 - (pos - half)) / Math.max(1e-6, THERMAL_LOOP_WAVE_BAND);
  return lerpHex(wave.fromColor, wave.toColor, Math.min(1, Math.max(0, t)));
}

export function thermalSegmentLocalFront(
  wave: ThermalColorWave,
  start01: number,
  end01: number
): number {
  const span = Math.max(1e-6, end01 - start01);
  if (wave.front01 <= start01) return 0;
  if (wave.front01 >= end01) return 1;
  return (wave.front01 - start01) / span;
}

export function thermalWaveSettledColor(wave: ThermalColorWave): string {
  return wave.front01 >= 1 - 1e-4 ? wave.toColor : wave.fromColor;
}
