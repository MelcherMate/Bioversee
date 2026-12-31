import { useEffect, useLayoutEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useIconVariant } from "./iconStem";

const assets = import.meta.glob<string>(
  "../../assets/icons/line-view/*-strip.png",
  { eager: true, import: "default" },
);

type Clip = "rollup" | "unroll";

/**
 * The icon is two sprite strips (frames side by side, see scripts/line-icon-strips.py),
 * both always in the page and stacked; only the one in use is visible. A click plays
 * the other strip with a Web Animations `steps()` transform, which runs on the
 * compositor, so it keeps its pace while the page switches views.
 *
 * Nothing is created, removed or swapped at the start or end of a clip:
 * - a new <img> needs a frame or two to decode, which showed as a white flash;
 * - swapping to a still image at the end waited for the busy main thread (a hitch).
 * At rest a strip simply stays on its last frame, which is the resting picture
 * (unroll ends open, rollup ends rolled).
 */
const FRAMES: Record<Clip, number> = { unroll: 15, rollup: 14 };
const FRAME_MS = 40;
const FRAME_PX = 26;
const CLIPS: Clip[] = ["rollup", "unroll"];

function stripUrl(stem: string, clip: Clip): string {
  return assets[`../../assets/icons/line-view/${stem}-${clip}-strip.png`] ?? "";
}
const endX = (clip: Clip) =>
  `translate3d(${-FRAME_PX * (FRAMES[clip] - 1)}px, 0, 0)`;
const reducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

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
  const strips = useRef<Partial<Record<Clip, HTMLImageElement | null>>>({});
  /** Mirrors `active`; updated before toggle so the sync effect does not replay. */
  const previous = useRef(active);

  /** Show one strip (the other hidden, but kept decoded) and play it, or just rest on its end. */
  const show = (clip: Clip, animate: boolean) => {
    for (const c of CLIPS) {
      const img = strips.current[c];
      if (!img) continue;
      img.style.opacity = c === clip ? "1" : "0";
      if (c !== clip) continue;
      for (const running of img.getAnimations()) running.cancel();
      img.style.transform = endX(c);
      if (animate && !reducedMotion()) {
        img.animate(
          [{ transform: "translate3d(0, 0, 0)" }, { transform: endX(c) }],
          {
            duration: FRAMES[c] * FRAME_MS,
            easing: `steps(${FRAMES[c]}, jump-none)`,
            fill: "backwards",
          },
        );
      }
    }
  };

  // Resting picture on mount and when the accent or theme changes.
  useLayoutEffect(() => {
    show(active ? "unroll" : "rollup", false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stem]);

  // External active changes (e.g. edit-title forcing Overview) still get a clip.
  useEffect(() => {
    if (previous.current === active) return;
    previous.current = active;
    show(active ? "unroll" : "rollup", true);
     
  }, [active]);

  const onClick = () => {
    const next = !active;
    previous.current = next;
    show(next ? "unroll" : "rollup", true);
    // Let the first frame be painted before the heavy view switch starts.
    window.requestAnimationFrame(() => window.requestAnimationFrame(onToggle));
  };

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
        {CLIPS.map((clip) => (
          <img
            key={clip}
            ref={(img) => {
              strips.current[clip] = img;
            }}
            className="cp-line-toggle__strip"
            src={stripUrl(stem, clip)}
            alt=""
            draggable={false}
            decoding="sync"
            style={{ width: FRAME_PX * FRAMES[clip] }}
          />
        ))}
      </span>
    </button>
  );
}
