import { OUTFLOW_PIPE_OD } from "../components/Canvas/bioreactorLayout";
import { PIPE_FITTING_TILES, type PipeFittingKind } from "./pipeFittings";

void PIPE_FITTING_TILES;

/** Gravitational acceleration (m/s²). */
export const GRAVITY_M_S2 = 9.81;

/** Canvas units per physical meter on the 2× plant blueprint (`REACTOR_SCALE = 0.6`). */
export const PX_PER_METER = 115;

/** Nominal DN50 inner hydraulic diameter (m) for wide reactor outflow pipe (`od = 30`). */
export const WIDE_PIPE_ID_M = 0.05;

/** Shutoff pressure head added by one running centrifugal water pump (m of H₂O ≈ 1.4 bar). */
export const PUMP_HEAD_M = 14.0;

/** Mains pressure head supplied by an open utility Water Source (m of H₂O ≈ 1.4 bar). */
export const WATER_SOURCE_HEAD_M = 14.0;

/**
 * Accelerated lab-time multiplier so 1,000 L transfers play out over ~7–15 s on
 * screen while preserving exact physical ratios from Bernoulli / Darcy / Poiseuille.
 */
export const SIM_TIME_SCALE = 22;

/** Darcy turbulent friction factor for drawn stainless-steel process tubing. */
const DARCY_F_TURB = 0.022;

/** Minor head-loss coefficients (K) for inline fittings & transitions. */
const K_ENTRANCE = 0.5;
const K_EXIT = 1.0;
const K_ELBOW_90 = 0.9;
const K_GLOBE_VALVE_OPEN = 4.0;
const K_PUMP_CASING = 1.2;
const K_FORK_TEE = 1.1;
const K_REDUCER = 0.45;
const K_CROSS_RUN = 0.35;

export type FluidPhysicalProps = {
  densityKgM3: number;
  viscosityCp: number;
};

export const DEFAULT_WATER_PROPS: FluidPhysicalProps = {
  densityKgM3: 998,
  viscosityCp: 1.0,
};

export type HydraulicLegInput = {
  /** Canvas length of this section. */
  lengthPx: number;
  /** Drawing outside diameter (`30` wide, `16` thin). */
  od: number;
  /** Number of 90° bends in this leg. */
  elbows?: number;
  /** Fitting kind if this leg crosses a fitting/equipment body. */
  fittingKind?: PipeFittingKind;
  /** Control valve opening (0–1) when the leg crosses a valve. */
  valveOpening01?: number;
};

export type HydraulicRouteInput = {
  /** Driving static head before pipe losses (meters of fluid column). */
  staticHeadM: number;
  /** Number of running centrifugal pumps in series on this route. */
  runningPumps: number;
  fluid: FluidPhysicalProps;
  legs: HydraulicLegInput[];
};

export type HydraulicRouteResult = {
  /** Net driving head ΔH = staticHeadM + pumpHeadM (m). ≤ 0 means blocked by gravity. */
  netHeadM: number;
  /** Real physical volumetric flow rate (L/s) before simulation time scaling. */
  realLitersPerSec: number;
  /** Simulation volumetric flow rate (L/s) for vessel/pipe visual progression. */
  simLitersPerSec: number;
  /** Characteristic pipe velocity in canvas units/s for slug & pulse animation. */
  pipeSpeedPxPerS: number;
};

/** Physical inner hydraulic diameter (m) from drawing OD. */
export function pipeInnerDiameterM(od: number): number {
  const ratio = Math.max(0.25, od / OUTFLOW_PIPE_OD);
  return WIDE_PIPE_ID_M * ratio;
}

/** Nominal full-tank liquid column height (m) for a vessel of `capacityL` liters. */
export function vesselLiquidColumnHeightM(capacityL: number): number {
  const cbrt = Math.cbrt(Math.max(50, capacityL) / 1000);
  return 2.0 * Math.min(2.2, Math.max(0.55, cbrt));
}

/**
 * Linear-characteristic control valve: the flow coefficient scales with the
 * opening, so the loss coefficient grows with 1 / opening² (K_open at 100 %).
 */
function valveThrottleFactor(
  kind: PipeFittingKind | undefined,
  opening01: number | undefined
): number {
  if (kind !== "valve" || opening01 === undefined) return 1;
  const opening = Math.min(1, Math.max(0.02, opening01));
  return 1 / (opening * opening);
}

function fittingMinorK(kind: PipeFittingKind | undefined): number {
  switch (kind) {
    case "valve":
      return K_GLOBE_VALVE_OPEN;
    case "pump":
      return K_PUMP_CASING;
    case "fork2":
    case "fork3":
      return K_FORK_TEE;
    case "reducer":
      return K_REDUCER;
    case "cross":
      return K_CROSS_RUN;
    case "storage_tank":
      return 1.5;
    case "uv_reactor":
      return 0.85;
    case "clarifier":
      return 1.35;
    default:
      return 0;
  }
}

/**
 * Solve steady incompressible pipe hydraulics along a single source → sink route:
 *
 *   ΔH_drive = staticHeadM + runningPumps * PUMP_HEAD_M
 *   ΔH_loss(Q) = b * Q + a * Q²
 *
 * where:
 *   - `b * Q` is Hagen–Poiseuille laminar viscous head loss: 128 μ L / (π ρ g D⁴)
 *   - `a * Q²` is Darcy–Weisbach turbulent friction + fitting minor losses:
 *     (f L / D + ΣK) * 8 / (π² g D⁴)
 */
export function solveRouteHydraulics(
  input: HydraulicRouteInput
): HydraulicRouteResult {
  const density = Math.max(400, input.fluid.densityKgM3 || 998);
  const muPaS = Math.max(0.0003, (input.fluid.viscosityCp || 1) * 1e-3);
  // Higher fluid density requires proportionally more pump pressure per meter of column.
  const pumpHeadM =
    input.runningPumps * PUMP_HEAD_M * (998 / density);
  const netHeadM = input.staticHeadM + pumpHeadM;

  if (!(netHeadM > 1e-4) || input.legs.length === 0) {
    return {
      netHeadM,
      realLitersPerSec: 0,
      simLitersPerSec: 0,
      pipeSpeedPxPerS: 0,
    };
  }

  let a = 0;
  let b = 0;
  let weightedArea = 0;
  let totalLenM = 0;

  const firstDiam = pipeInnerDiameterM(input.legs[0]!.od);
  const lastDiam = pipeInnerDiameterM(input.legs[input.legs.length - 1]!.od);
  // Entrance + exit kinetic head losses at the end nozzles.
  a +=
    K_ENTRANCE *
      (8 / (Math.PI * Math.PI * GRAVITY_M_S2 * Math.pow(firstDiam, 4))) +
    K_EXIT *
      (8 / (Math.PI * Math.PI * GRAVITY_M_S2 * Math.pow(lastDiam, 4)));

  for (const leg of input.legs) {
    const d = pipeInnerDiameterM(leg.od);
    const d4 = Math.pow(d, 4);
    const lenM = Math.max(0.08, leg.lengthPx / PX_PER_METER);
    const kMinor =
      (leg.elbows ?? 0) * K_ELBOW_90 +
      fittingMinorK(leg.fittingKind) *
        valveThrottleFactor(leg.fittingKind, leg.valveOpening01);

    b += (128 * muPaS * lenM) / (Math.PI * density * GRAVITY_M_S2 * d4);
    a +=
      ((DARCY_F_TURB * lenM) / d + kMinor) *
      (8 / (Math.PI * Math.PI * GRAVITY_M_S2 * d4));

    const area = (Math.PI * d * d) / 4;
    weightedArea += area * lenM;
    totalLenM += lenM;
  }

  // Exact positive root of a Q² + b Q - netHeadM = 0 (m³/s).
  const disc = Math.max(0, b * b + 4 * a * netHeadM);
  const qM3S = a > 1e-9 ? (-b + Math.sqrt(disc)) / (2 * a) : netHeadM / Math.max(1e-6, b);
  const realLitersPerSec = Math.max(0, qM3S * 1000);
  const simLitersPerSec = realLitersPerSec * SIM_TIME_SCALE;

  const meanArea = totalLenM > 0 ? weightedArea / totalLenM : (Math.PI * firstDiam * firstDiam) / 4;
  const realVelMS = meanArea > 1e-6 ? qM3S / meanArea : 0;
  // Map physical velocity (m/s) onto comfortable visual front travel (canvas px/s).
  const pipeSpeedPxPerS = Math.min(
    520,
    Math.max(48, realVelMS * PX_PER_METER * 0.78)
  );

  return {
    netHeadM,
    realLitersPerSec,
    simLitersPerSec,
    pipeSpeedPxPerS,
  };
}
