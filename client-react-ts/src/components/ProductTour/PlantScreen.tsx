import plantShot from "./plant-view-test-plant-1.webp";
import "./PlantScreen.css";
import { Bar } from "./screens";

/**
 * Plant view of TEST PLANT 1 at 680 × 400, nothing selected. The canvas is a
 * picture of the real blueprint canvas (the app's own drawing and pipe
 * routing), with the tag plates and readings turned into skeleton bars; the
 * header is a skeleton like the other tour screens. The canvas itself is never
 * mounted on the landing page.
 */

function HeaderIcon({ kind }: { kind: "help" | "edit" | "dock" }) {
  return (
    <span
      className={`tsk-round psk-icon${kind === "dock" ? " tsk-round--accent" : ""}`}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        {kind === "help" ? (
          <>
            <circle cx={8} cy={8} r={5.6} />
            <path d="M6.4 6.6 Q6.4 5 8 5 Q9.6 5 9.6 6.4 Q9.6 7.4 8 8 V9" />
            <circle className="psk-icon__dot" cx={8} cy={11} r={0.7} />
          </>
        ) : null}
        {kind === "edit" ? (
          <>
            <rect x={2.4} y={5} width={11.2} height={4.6} rx={0.8} />
            <path d="M4.6 5 L7 9.6 M8.2 5 L10.6 9.6 M11.8 5 L13.4 8" />
            <path d="M4.2 9.6 V13 M11.8 9.6 V13 M3 13 H5.4 M10.6 13 H13" />
          </>
        ) : null}
        {kind === "dock" ? (
          <>
            <rect x={2.4} y={3} width={11.2} height={10} rx={1.6} />
            <path d="M6.4 3 V13 M8.6 6 H11.6 M8.6 8 H11.6 M8.6 10 H10.6" />
          </>
        ) : null}
      </svg>
    </span>
  );
}

export function PlantScreen() {
  return (
    <div className="tsk psk">
      <div className="tsk-head">
        <Bar px={70} tone="dark" />
        <span className="tsk-head__tools">
          <HeaderIcon kind="help" />
          <HeaderIcon kind="edit" />
          <HeaderIcon kind="dock" />
        </span>
      </div>
      <div className="psk-canvas">
        <img
          className="psk-shot"
          src={plantShot}
          alt=""
          width={1328}
          height={680}
          decoding="async"
        />
      </div>
    </div>
  );
}
