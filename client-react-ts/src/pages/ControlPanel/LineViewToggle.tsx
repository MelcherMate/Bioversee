import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useIconVariant } from "./iconStem";

const assets = import.meta.glob<string>(
  "../../assets/icons/line-view/*-strip.png",
  { eager: true, import: "default" },
);

type Clip = "rollup" | "unroll";

/**
 * The icon is always one sprite strip (frames side by side, see
 * scripts/line-icon-strips.py), moved with a CSS `steps()` transform animation on
 * the compositor, so it keeps its pace while the page switches views.
 *
 * Nothing is swapped when a clip ends: the strip simply stays on its last frame
 * (`forwards`), which IS the resting picture (unroll ends open, rollup ends rolled).
 * Swapping to a separate still image at the end caused a visible hitch, because the
 * swap waited for the busy main thread and the still was drawn slightly differently.
 */
const FRAMES: Record<Clip, number> = { unroll: 15, rollup: 14 };
const FRAME_MS = 40;

function stripUrl(stem: string, clip: Clip): string {
  return assets[`../../assets/icons/line-view/${stem}-${clip}-strip.png`] ?? "";
}

type LineViewToggleProps = {
  /** True while the Line view is shown (blueprint unrolled). */
  active: boolean;
  onToggle: () => void;
};

export default function LineViewToggle({
  active,
  onToggle,
}: LineViewToggleProps) {
  const { t } = useTranslation();
  const { accent, theme } = useIconVariant();
  const stem = `${accent}-${theme}`;
  /** The clip on screen; `run` 0 means "show its last frame without playing". */
  const [shown, setShown] = useState<{ clip: Clip; run: number }>(() => ({
    clip: active ? "unroll" : "rollup",
    run: 0,
  }));
  const run = useRef(0);
  /** Mirrors `active`; updated before toggle so the sync effect does not replay. */
  const previous = useRef(active);

  // Have both strips decoded before the first click.
  useEffect(() => {
    for (const clip of ["rollup", "unroll"] as const) {
      const img = new Image();
      img.src = stripUrl(stem, clip);
      void img.decode?.().catch(() => {});
    }
  }, [stem]);

  const play = (clip: Clip) => setShown({ clip, run: ++run.current });

  // External active changes (e.g. edit-title forcing Overview) still get a clip.
  useEffect(() => {
    if (previous.current === active) return;
    previous.current = active;
    play(active ? "unroll" : "rollup");
  }, [active]);

  const onClick = () => {
    const next = !active;
    previous.current = next;
    play(next ? "unroll" : "rollup");
    // Let the first frame be painted before the heavy view switch starts.
    window.requestAnimationFrame(() => window.requestAnimationFrame(onToggle));
  };

  const frames = FRAMES[shown.clip];
  const label = active ? t("controlPanel.overview") : t("controlPanel.line");
  return (
    <button
      type="button"
      className={`cp-line-toggle ${active ? "is-active" : ""}`}
      data-tour="line-view-toggle"
      aria-pressed={active}
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <span className="cp-line-toggle__clip" aria-hidden="true">
        <img
          key={`${stem}-${shown.clip}-${shown.run}`}
          className={`cp-line-toggle__strip${shown.run ? " is-playing" : ""}`}
          src={stripUrl(stem, shown.clip)}
          alt=""
          draggable={false}
          style={
            {
              "--frames": frames,
              "--ms": `${frames * FRAME_MS}ms`,
            } as React.CSSProperties
          }
        />
      </span>
    </button>
  );
}
