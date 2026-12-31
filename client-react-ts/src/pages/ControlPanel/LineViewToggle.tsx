import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useIconVariant } from "./iconStem";

const assets = import.meta.glob<string>("../../assets/icons/line-view/*.png", {
  eager: true,
  import: "default",
});

type Still = "open" | "rolled";
type Clip = "rollup" | "unroll";

/**
 * The roll/unroll motion is a sprite strip (frames side by side, see
 * scripts/line-icon-strips.py) moved with a CSS `steps()` transform animation.
 * That runs on the compositor, so it keeps its pace while the page is busy
 * switching to the blueprint. (An animated WebP is decoded on the main thread and
 * stuttered right then.) 40 ms per frame, then the crisp PNG still takes over.
 */
const FRAMES: Record<Clip, number> = { unroll: 15, rollup: 14 };
const FRAME_MS = 40;

function stillUrl(stem: string, variant: Still): string {
  return assets[`../../assets/icons/line-view/${stem}-${variant}.png`] ?? "";
}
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
  const [playing, setPlaying] = useState<{
    clip: Clip;
    url: string;
    run: number;
    /** The strip's first frame is on screen, so the still underneath can be hidden. */
    covered: boolean;
    done: boolean;
  } | null>(null);
  const timer = useRef<number | null>(null);
  const run = useRef(0);
  /** The clip whose strip is already being waited for (the ref runs on every render). */
  const covering = useRef(0);
  /** Mirrors `active`; updated before toggle so the sync effect does not replay. */
  const previous = useRef(active);
  const stemRef = useRef(stem);
  stemRef.current = stem;

  // Have the pictures decoded before the first click.
  useEffect(() => {
    for (const url of [
      stillUrl(stem, "open"),
      stillUrl(stem, "rolled"),
      stripUrl(stem, "rollup"),
      stripUrl(stem, "unroll"),
    ]) {
      const img = new Image();
      img.src = url;
      void img.decode?.().catch(() => {});
    }
  }, [stem]);

  const playClip = (clip: Clip) => {
    const url = stripUrl(stemRef.current, clip);
    if (timer.current) window.clearTimeout(timer.current);
    if (!url) {
      setPlaying(null);
      return;
    }
    setPlaying({ clip, url, run: ++run.current, covered: false, done: false });
    // The strip holds its last frame. When the motion is over, the still underneath is made
    // visible first and the strip is removed two frames later, so there is never a gap.
    timer.current = window.setTimeout(
      () => {
        setPlaying((p) => (p ? { ...p, done: true } : p));
        window.requestAnimationFrame(() =>
          window.requestAnimationFrame(() =>
            setPlaying((p) => (p?.done ? null : p)),
          ),
        );
      },
      FRAMES[clip] * FRAME_MS + 20,
    );
  };

  // External active changes (e.g. edit-title forcing Overview) still get a clip.
  useEffect(() => {
    if (previous.current === active) return;
    previous.current = active;
    playClip(active ? "unroll" : "rollup");
  }, [active]);

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );

  const onClick = () => {
    const next = !active;
    previous.current = next;
    playClip(next ? "unroll" : "rollup");
    // Let the first frame be painted before the heavy view switch starts.
    window.requestAnimationFrame(() => window.requestAnimationFrame(onToggle));
  };

  /** Called when the strip is in the page: hide the still only after the strip has been painted. */
  const onStripMounted = (img: HTMLImageElement | null, runId: number) => {
    if (!img || covering.current === runId) return;
    covering.current = runId;
    const cover = () =>
      window.requestAnimationFrame(() =>
        window.requestAnimationFrame(() =>
          setPlaying((p) => (p && p.run === runId && !p.covered ? { ...p, covered: true } : p)),
        ),
      );
    if (img.decode) void img.decode().then(cover, cover);
    else cover();
  };
  // While a clip plays the still stays on the picture the clip starts from, so the
  // destination never shows early; it switches to the destination when the clip ends.
  const motion = playing && !playing.done ? playing.clip : null;
  const stillState: Still = motion ? (motion === "unroll" ? "rolled" : "open") : active ? "open" : "rolled";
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
      <img
        className="cp-line-toggle__still"
        src={stillUrl(stem, stillState)}
        alt=""
        width={26}
        height={26}
        draggable={false}
        style={{ opacity: playing?.covered && !playing.done ? 0 : 1 }}
      />
      {playing ? (
        <span className="cp-line-toggle__clip" aria-hidden="true">
          <img
            key={playing.run}
            ref={(img) => onStripMounted(img, playing.run)}
            className="cp-line-toggle__strip"
            src={playing.url}
            alt=""
            draggable={false}
            style={
              {
                "--frames": FRAMES[playing.clip],
                "--ms": `${FRAMES[playing.clip] * FRAME_MS}ms`,
              } as React.CSSProperties
            }
          />
        </span>
      ) : null}
    </button>
  );
}
