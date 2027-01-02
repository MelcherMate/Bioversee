export type PipeStandardId = "DIN" | "ASME" | "LAB";

export type ReducerType = "concentric" | "eccentric";

export type PipeSizeOption = {
  /** Nominal label, e.g. "DN50", '2"', "12 mm". */
  size: string;
  /** Outside diameter in millimeters (EN 10220 / ASME B36.10 / lab tubing). */
  odMm: number;
  /** Proportional drawing outside diameter in Bioversee canvas px (pre-scale). */
  drawOd: number;
};

export type PipeStandardMeta = {
  id: PipeStandardId;
  label: string;
  shortLabel: string;
  defaultLarge: string;
  defaultSmall: string;
  sizes: PipeSizeOption[];
};

export const PIPE_STANDARDS: Record<PipeStandardId, PipeStandardMeta> = {
  DIN: {
    id: "DIN",
    label: "DIN / EN (DN)",
    shortLabel: "DIN",
    defaultLarge: "DN50",
    defaultSmall: "DN15",
    sizes: [
      { size: "DN6", odMm: 10.2, drawOd: 10 },
      { size: "DN10", odMm: 17.2, drawOd: 13 },
      { size: "DN15", odMm: 21.3, drawOd: 16 },
      { size: "DN20", odMm: 26.9, drawOd: 19 },
      { size: "DN25", odMm: 33.7, drawOd: 22 },
      { size: "DN32", odMm: 42.4, drawOd: 25 },
      { size: "DN40", odMm: 48.3, drawOd: 28 },
      { size: "DN50", odMm: 60.3, drawOd: 30 },
      { size: "DN65", odMm: 76.1, drawOd: 34 },
      { size: "DN80", odMm: 88.9, drawOd: 38 },
      { size: "DN100", odMm: 114.3, drawOd: 40 },
      { size: "DN125", odMm: 139.7, drawOd: 42 },
      { size: "DN150", odMm: 168.3, drawOd: 44 },
      { size: "DN200", odMm: 219.1, drawOd: 46 },
      { size: "DN250", odMm: 273.0, drawOd: 48 },
      { size: "DN300", odMm: 323.9, drawOd: 50 },
    ],
  },
  ASME: {
    id: "ASME",
    label: "ASME B36.10 (NPS)",
    shortLabel: "ASME",
    defaultLarge: '2"',
    defaultSmall: '1/2"',
    sizes: [
      { size: '1/4"', odMm: 13.7, drawOd: 11 },
      { size: '3/8"', odMm: 17.1, drawOd: 13 },
      { size: '1/2"', odMm: 21.3, drawOd: 16 },
      { size: '3/4"', odMm: 26.7, drawOd: 19 },
      { size: '1"', odMm: 33.4, drawOd: 22 },
      { size: '1-1/4"', odMm: 42.2, drawOd: 25 },
      { size: '1-1/2"', odMm: 48.3, drawOd: 28 },
      { size: '2"', odMm: 60.3, drawOd: 30 },
      { size: '2-1/2"', odMm: 73.0, drawOd: 34 },
      { size: '3"', odMm: 88.9, drawOd: 38 },
      { size: '4"', odMm: 114.3, drawOd: 40 },
      { size: '5"', odMm: 141.3, drawOd: 42 },
      { size: '6"', odMm: 168.3, drawOd: 44 },
      { size: '8"', odMm: 219.1, drawOd: 46 },
      { size: '10"', odMm: 273.0, drawOd: 48 },
      { size: '12"', odMm: 323.8, drawOd: 50 },
    ],
  },
  LAB: {
    id: "LAB",
    label: "Lab Tubing (OD mm)",
    shortLabel: "Lab mm",
    defaultLarge: "16 mm",
    defaultSmall: "6 mm",
    sizes: [
      { size: "3 mm", odMm: 3, drawOd: 9 },
      { size: "4 mm", odMm: 4, drawOd: 11 },
      { size: "6 mm", odMm: 6, drawOd: 14 },
      { size: "8 mm", odMm: 8, drawOd: 16 },
      { size: "10 mm", odMm: 10, drawOd: 19 },
      { size: "12 mm", odMm: 12, drawOd: 22 },
      { size: "16 mm", odMm: 16, drawOd: 26 },
      { size: "20 mm", odMm: 20, drawOd: 30 },
      { size: "25 mm", odMm: 25, drawOd: 34 },
    ],
  },
};

export const PIPE_STANDARD_LIST: PipeStandardMeta[] = [
  PIPE_STANDARDS.DIN,
  PIPE_STANDARDS.ASME,
  PIPE_STANDARDS.LAB,
];

export function isPipeStandardId(value: unknown): value is PipeStandardId {
  return value === "DIN" || value === "ASME" || value === "LAB";
}

export function isReducerType(value: unknown): value is ReducerType {
  return value === "concentric" || value === "eccentric";
}

export function pipeSizesForStandard(
  standard: PipeStandardId
): PipeSizeOption[] {
  return PIPE_STANDARDS[standard].sizes;
}

export function findPipeSize(
  standard: PipeStandardId | undefined,
  size: string | undefined
): PipeSizeOption | null {
  if (!standard || !size) return null;
  return (
    PIPE_STANDARDS[standard]?.sizes.find((opt) => opt.size === size) ?? null
  );
}

export function pipeSizeDrawOd(
  standard: PipeStandardId | undefined,
  size: string | undefined,
  fallback: number
): number {
  return findPipeSize(standard, size)?.drawOd ?? fallback;
}

export function defaultReducerSpec(standard: PipeStandardId = "DIN"): {
  standard: PipeStandardId;
  largeSize: string;
  smallSize: string;
  reducerType: ReducerType;
} {
  const meta = PIPE_STANDARDS[standard];
  return {
    standard,
    largeSize: meta.defaultLarge,
    smallSize: meta.defaultSmall,
    reducerType: "concentric",
  };
}

export function formatReducerCallout(spec: {
  standard?: PipeStandardId;
  largeSize?: string;
  smallSize?: string;
}): string | null {
  if (!spec.largeSize || !spec.smallSize) return null;
  return `${spec.largeSize} × ${spec.smallSize}`;
}
