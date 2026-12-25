import type { PipeMediaFamily } from "../../../lib/pipeMedia";
import {
  isDoseUtilityKind,
  isJacketUtilityKind,
  type PipeFittingConfig,
  type PipeFittingKind,
} from "../../../lib/pipeFittings";

/**
 * Plant systems the canvas can show or hide on their own: process water,
 * compressed air and the thermal jacket loop. Reactor vessels always stay;
 * only their nozzles / sparger / jacket belonging to a hidden system go.
 */
export type CanvasLayer = "water" | "air" | "thermal";

export const CANVAS_LAYERS: CanvasLayer[] = ["water", "air", "thermal"];

export type CanvasLayerVisibility = Record<CanvasLayer, boolean>;

export const ALL_LAYERS_VISIBLE: CanvasLayerVisibility = {
  water: true,
  air: true,
  thermal: true,
};

/** Layer a pipe belongs to, from its media. Dosing lines are on no layer. */
export function layerForMediaFamily(
  family: PipeMediaFamily
): CanvasLayer | null {
  if (family === "water") return "water";
  if (family === "air") return "air";
  if (family === "thermal") return "thermal";
  return null;
}

/** Layer an inline unit (fitting or equipment) belongs to. */
export function layerForFittingKind(kind: PipeFittingKind): CanvasLayer | null {
  if (kind === "air_compressor") return "air";
  if (isJacketUtilityKind(kind)) return "thermal";
  if (isDoseUtilityKind(kind)) return null;
  // Valves, pumps, sources, drains, forks, crosses, reducers, membrane cells, sensors.
  return "water";
}

export function layerForFittingConfig(
  config: PipeFittingConfig
): CanvasLayer | null {
  if (config.kind === "sensor") {
    if (config.lineMedia === "air") return "air";
    if (config.lineMedia === "thermal") return "thermal";
    if (config.lineMedia === "dose") return null;
    return "water";
  }
  return layerForFittingKind(config.kind);
}

/** Canvas classes that hide reactor parts belonging to hidden layers. */
export function hiddenLayerClasses(layers: CanvasLayerVisibility): string[] {
  return CANVAS_LAYERS.filter((layer) => !layers[layer]).map(
    (layer) => `is-layer-hidden-${layer}`
  );
}
