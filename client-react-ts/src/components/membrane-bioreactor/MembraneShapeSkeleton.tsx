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
        y="12"
        width="56"
        height="56"
        rx={rx}
        ry={rx}
        className="vessel-shape-skel__outline"
        strokeWidth="3.2"
      />
      {/* UV Quartz Lamp */}
      <rect
        x={isSlurry ? 41 : 25}
        y="10"
        width="6"
        height="38"
        rx="3"
        fill="none"
        stroke={stroke}
        strokeWidth="1.6"
        opacity="0.85"
      />
      {/* Shield baffle + Membrane cassettes */}
      {hasMembrane ? (
        <>
          <line
            x1="38"
            y1="16"
            x2="38"
            y2="54"
            stroke={stroke}
            strokeWidth="1.6"
            opacity="0.6"
          />
          {architecture === "submerged_flat_sheet" ? (
            <>
              <rect x="45" y="24" width="4" height="30" rx="1" stroke={stroke} strokeWidth="1.3" fill="none" />
              <rect x="53" y="24" width="4" height="30" rx="1" stroke={stroke} strokeWidth="1.3" fill="none" />
              <rect x="61" y="24" width="4" height="30" rx="1" stroke={stroke} strokeWidth="1.3" fill="none" />
            </>
          ) : (
            <>
              <path d="M46 24v30M54 24v30M62 24v30" stroke={stroke} strokeWidth="2.4" strokeLinecap="round" opacity="0.75" />
              <line x1="44" y1="22" x2="64" y2="22" stroke={stroke} strokeWidth="1.8" />
            </>
          )}
        </>
      ) : (
        slurryDots.map(([cx, cy], idx) => (
          <circle
            key={idx}
            cx={cx}
            cy={cy}
            r="1.6"
            fill={stroke}
            opacity="0.65"
          />
        ))
      )}
    </svg>
  );
}
