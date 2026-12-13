import { useCallback, useLayoutEffect, useState, type MutableRefObject } from "react";

/**
 * Popups size themselves to their content and glide to a new size when the
 * content changes (a tab switch, a toggle, rows loading), like the PLC wiring
 * wizard. The dialog keeps its own CSS width and max-height; this hook only
 * drives the height. Give the element the `bv-dialog` class for the easing.
 *
 * How: when something inside changes, the dialog is measured once at
 * `height: auto` (clamped by its max-height), put back at the height it shows
 * right now, and then set to the new height so CSS transitions it.
 */
export function useDialogFit<T extends HTMLElement = HTMLDivElement>({
  enabled = true,
  ref,
}: {
  enabled?: boolean;
  /** A ref the component already uses for the same element (focus, click-outside). */
  ref?: MutableRefObject<T | null>;
} = {}): (el: T | null) => void {
  const [dialog, setDialog] = useState<T | null>(null);
  const attach = useCallback(
    (el: T | null) => {
      if (ref) ref.current = el;
      setDialog(el);
    },
    [ref]
  );

  useLayoutEffect(() => {
    if (!dialog) return;
    if (!enabled) {
      dialog.style.height = "";
      return;
    }

    let target: number | null = null;
    let frame = 0;
    let settleTimer = 0;
    let busyUntil = 0;

    const durationMs = () => {
      const raw = getComputedStyle(dialog).transitionDuration.split(",")[0] ?? "0s";
      const n = parseFloat(raw);
      return raw.endsWith("ms") ? n : n * 1000;
    };

    const measure = () => {
      frame = 0;
      if (!dialog.isConnected) return;
      // Measuring mid-glide would restart it from where it is; wait for it to land.
      const wait = busyUntil - performance.now();
      if (wait > 0) {
        window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(schedule, wait + 16);
        return;
      }
      const shown = dialog.getBoundingClientRect().height;
      const prevTransition = dialog.style.transition;
      dialog.style.transition = "none";
      dialog.style.height = "auto";
      const next = Math.ceil(dialog.getBoundingClientRect().height);
      if (target === null) {
        // First layout: take the size straight away, no glide from zero.
        dialog.style.height = `${next}px`;
        void dialog.offsetHeight;
        dialog.style.transition = prevTransition;
        target = next;
        return;
      }
      dialog.style.height = `${shown}px`;
      void dialog.offsetHeight;
      dialog.style.transition = prevTransition;
      if (Math.abs(next - shown) < 1) {
        target = next;
        return;
      }
      target = next;
      dialog.style.height = `${next}px`;
      busyUntil = performance.now() + durationMs();
    };

    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(measure);
    };

    // Content whose size does not depend on the dialog's own height: the
    // children of scrolling areas, plus the dialog's direct children when
    // nothing inside scrolls.
    const sizes = new ResizeObserver(schedule);
    const watchContent = () => {
      sizes.disconnect();
      const scrollers = [dialog, ...Array.from(dialog.querySelectorAll<HTMLElement>("*"))].filter(
        (el) => {
          const oy = getComputedStyle(el).overflowY;
          return oy === "auto" || oy === "scroll";
        }
      );
      for (const box of scrollers) {
        for (const child of Array.from(box.children)) sizes.observe(child);
      }
    };
    const changes = new MutationObserver(() => {
      watchContent();
      schedule();
    });
    changes.observe(dialog, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["class", "hidden", "open", "src"],
    });
    const onLoad = () => schedule();
    dialog.addEventListener("load", onLoad, true);
    window.addEventListener("resize", schedule);

    watchContent();
    measure();
    // Web fonts can change text height after the first layout.
    void document.fonts?.ready.then(schedule);

    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      window.clearTimeout(settleTimer);
      sizes.disconnect();
      changes.disconnect();
      dialog.removeEventListener("load", onLoad, true);
      window.removeEventListener("resize", schedule);
      dialog.style.height = "";
    };
  }, [dialog, enabled]);

  return attach;
}
