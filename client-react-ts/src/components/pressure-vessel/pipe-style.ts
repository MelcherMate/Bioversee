/** Pipe metal tokens — shared by CSS nozzles/flanges, fittings, equipment, and SVG runs. */
export const PIPE_METAL = {
  dark: "#474c57",
  mid: "#787f8d",
  base: "#9fa5b2",
  core: "#c2c7d2",
  light: "#d4d8e0",
  highlight: "#e7eaf0",
  flange: "#848b99",
  bolt: "#3e434d",
  stroke: "#474c57",
} as const;

export const PIPE_OD = 16;

/** Flat pipe body — brushed industrial stainless base. */
export const PIPE_FILL = PIPE_METAL.base;

export const PIPE_CSS = {
  stroke: PIPE_METAL.stroke,
  strokeWidth: 2,
  od: PIPE_OD,
  gradNozzle: "linear-gradient(to bottom, #d8dce4 0%, #9fa5b2 54%, #727987 100%)",
  insetHighlight: "inset 0 1px 3px rgba(255, 255, 255, 0.34)",
  dropShadow: "1px 2px 5px rgba(15, 23, 42, 0.2)",
} as const;
