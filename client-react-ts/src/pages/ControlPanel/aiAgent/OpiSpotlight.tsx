import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  clearOpiSpotlight,
  subscribeOpiSpotlight,
  type OpiSpotlightSpec,
} from "../../../lib/opiNavigation";
import { AI_AGENT_PANEL_ID } from "./AiAgentPanel";
import AiAgentIcon from "./AiAgentIcon";
import "./OpiSpotlight.css";

type Box = {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  large: boolean;
};

function findVisibleElement(selectors: readonly string[]): HTMLElement | null {
  if (typeof document === "undefined") return null;
  for (const sel of selectors) {
    let nodes: NodeListOf<HTMLElement>;
    try {
      nodes = document.querySelectorAll<HTMLElement>(sel);
    } catch {
      continue;
    }
    for (const el of nodes) {
      let cur: HTMLElement | null = el;
      while (cur) {
        if (cur instanceof HTMLDetailsElement && !cur.open) {
          cur.open = true;
        }
        cur = cur.parentElement;
      }
      if (el.closest('[aria-hidden="true"]')) continue;
      const style = window.getComputedStyle(el);
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        Number(style.opacity) === 0
      ) {
        continue;
      }
      const rect = el.getBoundingClientRect();
      if (rect.width > 4 && rect.height > 4) {
        return el;
      }
    }
  }
  return null;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function isWholeModalOrCanvas(el: HTMLElement): boolean {
  return (
    el.classList.contains("plc-wiz") ||
    el.classList.contains("ctrl-modal__dialog") ||
    el.classList.contains("device-settings__dialog") ||
    el.classList.contains("share-panel") ||
    el.classList.contains("qr-modal__dialog") ||
    el.getAttribute("data-tour") === "blueprint-workspace"
  );
}

/**
 * Scrolls every scrollable ancestor pane (e.g. `.plc-wiz__pane--signals`,
 * `.cp-alarms__ranges`, `.cp-overview__content`) so `el` sits comfortably in view.
 */
function scrollElementIntoPanes(el: HTMLElement, smooth: boolean): void {
  if (isWholeModalOrCanvas(el)) return;
  let parent = el.parentElement;
  while (parent && parent !== document.body && parent !== document.documentElement) {
    const style = window.getComputedStyle(parent);
    const oy = style.overflowY;
    if (
      (oy === "auto" || oy === "scroll") &&
      parent.scrollHeight > parent.clientHeight + 2
    ) {
      const elRect = el.getBoundingClientRect();
      const pRect = parent.getBoundingClientRect();
      const margin = Math.min(44, pRect.height * 0.16);
      if (
        elRect.top < pRect.top + margin ||
        elRect.bottom > pRect.bottom - margin
      ) {
        const targetTop =
          parent.scrollTop +
          (elRect.top - pRect.top) -
          pRect.height / 2 +
          Math.min(elRect.height, pRect.height * 0.6) / 2;
        parent.scrollTo({
          top: Math.max(0, targetTop),
          behavior: smooth ? "smooth" : "auto",
        });
      }
    }
    parent = parent.parentElement;
  }
}

/** Rounded rectangle as an SVG sub-path (for the clip-path of the dimmed page). */
function roundedRectPath(x: number, y: number, w: number, h: number, r: number): string {
  const k = Math.max(0, Math.min(r, w / 2, h / 2));
  return (
    `M${x + k} ${y}H${x + w - k}A${k} ${k} 0 0 1 ${x + w} ${y + k}V${y + h - k}` +
    `A${k} ${k} 0 0 1 ${x + w - k} ${y + h}H${x + k}A${k} ${k} 0 0 1 ${x} ${y + h - k}` +
    `V${y + k}A${k} ${k} 0 0 1 ${x + k} ${y}Z`
  );
}

export default function OpiSpotlight() {
  const { t } = useTranslation();
  const [spec, setSpec] = useState<OpiSpotlightSpec | null>(null);
  const [box, setBox] = useState<Box | null>(null);

  useEffect(() => subscribeOpiSpotlight(setSpec), []);

  useEffect(() => {
    if (!spec) {
      setBox(null);
      return;
    }

    let cancelled = false;
    let targetEl: HTMLElement | null = null;
    let scrolledCount = 0;
    let userScrolled = false;
    let rafId = 0;
    // Load first, highlight second: nothing is drawn until the target exists, has
    // stopped moving (page, tab or wizard transitions, scrolling) and a short
    // minimum time has passed since the request.
    let ready = false;
    let stableKey = "";
    let stableSince = performance.now();
    let settleScrollTimer: number | null = null;
    let dismissTimer: number | null = null;
    let resizeObs: ResizeObserver | null = null;
    const startedAt = performance.now();
    const delayMs = spec.delayMs ?? 80;

    const computeBox = (el: HTMLElement) => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const rect = el.getBoundingClientRect();
      if (!ready) {
        const now = performance.now();
        const key = `${Math.round(rect.left)},${Math.round(rect.top)},${Math.round(rect.width)},${Math.round(rect.height)}`;
        if (key !== stableKey) {
          stableKey = key;
          stableSince = now;
        }
        if (now - startedAt >= 450 && now - stableSince >= 240 && rect.width >= 2 && rect.height >= 2) ready = true;
        else return;
      }
      if (rect.width < 2 || rect.height < 2) {
        setBox(null);
        return;
      }

      const pad = spec.pad ?? 5;
      let left = rect.left - pad;
      let top = rect.top - pad;
      let right = rect.right + pad;
      let bottom = rect.bottom + pad;

      // Clip against any clipping/scrolling ancestor so scrolling the pane never
      // leaves the highlight ring floating over modal headers or footers.
      let parent = el.parentElement;
      while (
        parent &&
        parent !== document.body &&
        parent !== document.documentElement
      ) {
        const st = window.getComputedStyle(parent);
        const clipsY =
          st.overflowY === "auto" ||
          st.overflowY === "scroll" ||
          st.overflowY === "hidden" ||
          st.overflowY === "clip";
        const clipsX =
          st.overflowX === "auto" ||
          st.overflowX === "scroll" ||
          st.overflowX === "hidden" ||
          st.overflowX === "clip";
        if (clipsY || clipsX) {
          const pr = parent.getBoundingClientRect();
          if (clipsY) {
            top = Math.max(top, pr.top + 1);
            bottom = Math.min(bottom, pr.bottom - 1);
          }
          if (clipsX) {
            left = Math.max(left, pr.left + 1);
            right = Math.min(right, pr.right - 1);
          }
        }
        parent = parent.parentElement;
      }

      left = Math.max(4, left);
      top = Math.max(4, top);
      right = Math.min(vw - 4, right);
      bottom = Math.min(vh - 4, bottom);

      const width = right - left;
      const height = bottom - top;
      if (width < 10 || height < 10) {
        setBox(null);
        return;
      }

      const large = width > vw * 0.58 && height > vh * 0.58;
      setBox((prev) => {
        if (
          prev &&
          Math.abs(prev.x - left) < 0.5 &&
          Math.abs(prev.y - top) < 0.5 &&
          Math.abs(prev.width - width) < 0.5 &&
          Math.abs(prev.height - height) < 0.5 &&
          prev.large === large
        ) {
          return prev;
        }
        return {
          x: left,
          y: top,
          width,
          height,
          radius: spec.radius ?? 12,
          large,
        };
      });
    };

    const resolveTarget = (): HTMLElement | null => {
      const elapsed = performance.now() - startedAt;
      if (elapsed < delayMs) return null;
      const primary = findVisibleElement(spec.selectors);
      if (primary) return primary;
      if (elapsed >= delayMs + 950 && spec.fallbackSelectors?.length) {
        return findVisibleElement(spec.fallbackSelectors);
      }
      return null;
    };

    const attachTarget = (next: HTMLElement) => {
      targetEl = next;
      if (scrolledCount === 0 && !userScrolled) {
        scrolledCount = 1;
        scrollElementIntoPanes(next, true);
        // Re-center once modal height/width transitions settle (e.g. PlcWizard 0.45s resize).
        settleScrollTimer = window.setTimeout(() => {
          if (!cancelled && !userScrolled && targetEl && targetEl.isConnected) {
            scrollElementIntoPanes(targetEl, true);
            computeBox(targetEl);
          }
        }, 480);
      }
      resizeObs?.disconnect();
      resizeObs = new ResizeObserver(() => {
        if (targetEl && targetEl.isConnected) computeBox(targetEl);
      });
      resizeObs.observe(next);
      computeBox(next);
    };

    const tick = () => {
      if (cancelled) return;
      const elapsed = performance.now() - startedAt;
      if (!targetEl || !targetEl.isConnected) {
        const next = resolveTarget();
        if (next) attachTarget(next);
      } else {
        computeBox(targetEl);
      }

      if ((elapsed < 1600 || !targetEl || !ready) && elapsed < 4200) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    rafId = window.requestAnimationFrame(tick);

    const onScrollOrResize = () => {
      if (targetEl && targetEl.isConnected) {
        computeBox(targetEl);
      }
    };

    const onUserWheelOrTouch = () => {
      userScrolled = true;
    };

    const mutObs = new MutationObserver(() => {
      if (!targetEl || !targetEl.isConnected) {
        const next = resolveTarget();
        if (next) attachTarget(next);
      }
    });
    mutObs.observe(document.body, { childList: true, subtree: true });

    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    window.addEventListener("wheel", onUserWheelOrTouch, {
      capture: true,
      passive: true,
    });
    window.addEventListener("touchmove", onUserWheelOrTouch, {
      capture: true,
      passive: true,
    });

    const onPointerDown = (e: PointerEvent) => {
      if (performance.now() - startedAt < 450) return;
      const node = e.target instanceof Node ? e.target : null;
      if (!node) return;
      const agentPanel = document.getElementById(AI_AGENT_PANEL_ID);
      if (agentPanel?.contains(node)) return;
      if (node instanceof Element && node.closest(".opi-spot-badge")) return;

      // Ignore native scrollbar drags on an ancestor scroll pane of the target.
      if (
        node instanceof HTMLElement &&
        targetEl &&
        node.contains(targetEl) &&
        node !== targetEl
      ) {
        const r = node.getBoundingClientRect();
        const onVerticalScrollbar =
          node.scrollHeight > node.clientHeight &&
          e.clientX >= r.left + node.clientWidth;
        const onHorizontalScrollbar =
          node.scrollWidth > node.clientWidth &&
          e.clientY >= r.top + node.clientHeight;
        if (onVerticalScrollbar || onHorizontalScrollbar) {
          userScrolled = true;
          return;
        }
      }

      if (targetEl?.contains(node)) {
        if (dismissTimer === null) {
          dismissTimer = window.setTimeout(() => {
            clearOpiSpotlight();
          }, 420);
        }
      } else {
        clearOpiSpotlight();
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        clearOpiSpotlight();
      }
    };

    const autoClear = window.setTimeout(() => {
      clearOpiSpotlight();
    }, 15_000);

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      if (settleScrollTimer !== null) window.clearTimeout(settleScrollTimer);
      if (dismissTimer !== null) window.clearTimeout(dismissTimer);
      window.clearTimeout(autoClear);
      resizeObs?.disconnect();
      mutObs.disconnect();
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("wheel", onUserWheelOrTouch, true);
      window.removeEventListener("touchmove", onUserWheelOrTouch, true);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [spec]);

  if (!spec || !box) return null;

  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const badgeH = 25;
  const gap = 6;
  const badgeTop =
    box.y >= badgeH + gap + 8
      ? box.y - badgeH - gap
      : box.y + box.height + badgeH + gap <= vh - 8
        ? box.y + box.height + gap
        : Math.max(10, box.y + 8);
  const badgeLeft = clamp(box.x, 12, Math.max(12, vw - 240));

  // Shade the rest of the page like the tutorial does, but keep the highlighted
  // spot and Opi's own panel clear so the answer stays readable. A full-screen
  // modal already has its own backdrop.
  let dimPath: string | null = null;
  if (!box.large) {
    dimPath = `M0 0H${vw}V${vh}H0Z${roundedRectPath(box.x, box.y, box.width, box.height, box.radius)}`;
    const panel = document.getElementById("cp-ai")?.getBoundingClientRect();
    // Only when the panel is really on top: a modal (the wiring wizard) can cover it.
    const topNode =
      panel && panel.width > 40 && panel.height > 40
        ? document.elementFromPoint(panel.left + panel.width / 2, panel.top + Math.min(40, panel.height / 2))
        : null;
    if (panel && topNode && document.getElementById("cp-ai")?.contains(topNode)) {
      const apart =
        panel.right <= box.x || panel.left >= box.x + box.width || panel.bottom <= box.y || panel.top >= box.y + box.height;
      if (apart) dimPath += roundedRectPath(panel.left, panel.top, panel.width, panel.height, 18);
    }
  }

  return createPortal(
    <div className="opi-spot-layer" aria-hidden="false">
      {dimPath ? <div className="opi-spot-dim" style={{ clipPath: `path(evenodd, "${dimPath}")` }} /> : null}
      <div
        className={`opi-spot-ring${box.large ? " is-large-surface" : ""}`}
        style={{
          left: box.x,
          top: box.y,
          width: box.width,
          height: box.height,
          borderRadius: box.radius,
        }}
      />
      <div
        className="opi-spot-badge"
        style={{
          left: badgeLeft,
          top: badgeTop,
        }}
      >
        <span className="opi-spot-badge__icon" aria-hidden="true">
          <AiAgentIcon size={13} />
        </span>
        <span className="opi-spot-badge__text">
          {spec.label || t("aiAgent.spotlightDefault")}
        </span>
        <button
          type="button"
          className="opi-spot-badge__close"
          aria-label={t("common.close")}
          title={t("common.close")}
          onClick={clearOpiSpotlight}
        >
          ×
        </button>
      </div>
    </div>,
    document.body,
  );
}
