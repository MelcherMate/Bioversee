import { useMemo } from "react";
import { MEMBRANE_ARCHITECTURE_PRESETS, type MembraneArchitecture } from "../../lib/membraneReactorConfig";

type MembraneShapeSkeletonProps = {
  architecture: MembraneArchitecture;
  height?: number;
  className?: string;
};

/** Outline-only PMR / MBR silhouette for the Blueprint Device Library & Add dialog. */
export default function MembraneShapeSkeleton({
  architecture,
  height = 68,
  className = "",
}: MembraneShapeSkeletonProps) {
  const isSlurry = architecture === "slurry_photoreactor";
  const hasMembrane =
    MEMBRANE_ARCHITECTURE_PRESETS[architecture].hasInternalMembrane;
  const rx = isSlurry ? 20 : 6;
  const stroke = "currentColor";

  const slurryDots = useMemo(
    () => [
      [25, 38],
      [34, 52],
      [28, 60],
      [48, 42],
      [54, 56],
    ],
    []
  );

  return (
    <svg
      className={`vessel-shape-skel${className ? ` ${className}` : ""}`}
      viewBox="0 0 88 80"
      width="100%"
      height={height}
      aria-hidden="true"
      focusable="false"
    >
      {/* Vessel outline */}
      <rect
        x="16"
        y="16"
        width="56"
        height="54"
        rx={rx}
        ry={rx}
        className="vessel-shape-skel__outline"
        strokeWidth="3.2"
      />
      {/* UV Quartz Lamp */}
      <rect
        x={isSlurry ? 29 : 24}
        y="13"
        width="5.5"
        height="38"
        rx="2.75"
        fill="none"
        stroke={stroke}
        strokeWidth="1.6"
        opacity="0.85"
      />
      {/* Shield baffle + Membrane cassettes or overhead stirrer + slurry */}
      {hasMembrane ? (
        <>
          <line
            x1="37"
            y1="18"
            x2="37"
            y2="58"
            stroke={stroke}
            strokeWidth="1.6"
            opacity="0.6"
          />
          <line x1="44" y1="25" x2="64" y2="25" stroke={stroke} strokeWidth="1.8" />
          <path d="M47 25v3M54 25v3M61 25v3" stroke={stroke} strokeWidth="1.4" opacity="0.7" />
          {architecture === "submerged_flat_sheet" ? (
            <>
              <rect x="45" y="28" width="4" height="29" rx="1" stroke={stroke} strokeWidth="1.3" fill="none" />
              <rect x="52" y="28" width="4" height="29" rx="1" stroke={stroke} strokeWidth="1.3" fill="none" />
              <rect x="59" y="28" width="4" height="29" rx="1" stroke={stroke} strokeWidth="1.3" fill="none" />
            </>
          ) : (
            <path d="M47 28v29M54 28v29M61 28v29" stroke={stroke} strokeWidth="2.4" strokeLinecap="round" opacity="0.75" />
          )}
        </>
      ) : (
        <>
          {/* Overhead stirrer motor + shaft + impeller */}
          <rect x="40" y="5" width="8" height="7" rx="1.5" stroke={stroke} strokeWidth="1.5" fill="none" />
          <line x1="44" y1="12" x2="44" y2="56" stroke={stroke} strokeWidth="1.6" />
          <line x1="37" y1="56" x2="51" y2="56" stroke={stroke} strokeWidth="2" strokeLinecap="round" />
          {slurryDots.map(([cx, cy], idx) => (
            <circle
              key={idx}
              cx={cx}
              cy={cy}
              r="1.6"
              fill={stroke}
              opacity="0.65"
            />
          ))}
        </>
      )}
    </svg>
  );
}
