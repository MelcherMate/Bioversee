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
      // Expand any closed <details> ancestor or self so hidden rows become visible.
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

function isScrollableSurface(el: HTMLElement): boolean {
  return (
    !el.classList.contains("plc-wiz") &&
    !el.classList.contains("ctrl-modal__dialog") &&
    !el.classList.contains("device-settings__dialog") &&
    !el.classList.contains("share-panel") &&
    !el.classList.contains("qr-modal__dialog") &&
    el.getAttribute("data-tour") !== "blueprint-workspace"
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
    let scrolledOnce = false;
    let rafId = 0;
    let dismissTimer: number | null = null;
    let resizeObs: ResizeObserver | null = null;
    const startedAt = performance.now();
    const delayMs = spec.delayMs ?? 80;

    const computeBox = (el: HTMLElement) => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const rect = el.getBoundingClientRect();
      if (rect.width < 2 || rect.height < 2) return;
      const pad = spec.pad ?? 6;
      const x = clamp(rect.left - pad, 4, Math.max(4, vw - 12));
      const y = clamp(rect.top - pad, 4, Math.max(4, vh - 12));
      const right = clamp(rect.right + pad, x + 8, vw - 4);
      const bottom = clamp(rect.bottom + pad, y + 8, vh - 4);
      const width = right - x;
      const height = bottom - y;
      const large = width > vw * 0.58 && height > vh * 0.58;
      setBox((prev) => {
        if (
          prev &&
          Math.abs(prev.x - x) < 0.5 &&
          Math.abs(prev.y - y) < 0.5 &&
          Math.abs(prev.width - width) < 0.5 &&
          Math.abs(prev.height - height) < 0.5 &&
          prev.large === large
        ) {
          return prev;
        }
        return {
          x,
          y,
          width,
          height,
          radius: spec.radius ?? 14,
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

    const tick = () => {
      if (cancelled) return;
      const elapsed = performance.now() - startedAt;
      if (!targetEl || !targetEl.isConnected) {
        const next = resolveTarget();
        if (next) {
          targetEl = next;
          if (!scrolledOnce && isScrollableSurface(next)) {
            scrolledOnce = true;
            try {
              next.scrollIntoView({
                block: "center",
                inline: "nearest",
                behavior: "smooth",
              });
            } catch {
              /* ignore */
            }
          }
          resizeObs?.disconnect();
          resizeObs = new ResizeObserver(() => {
            if (targetEl && targetEl.isConnected) computeBox(targetEl);
          });
          resizeObs.observe(next);
        }
      }

      if (targetEl && targetEl.isConnected) {
        computeBox(targetEl);
      }

      // Keep smooth rAF tracking while animations/transitions settle, then rely on observers/events.
      if (elapsed < 2200 || !targetEl) {
        if (elapsed < 4500) {
          rafId = window.requestAnimationFrame(tick);
        }
      }
    };

    rafId = window.requestAnimationFrame(tick);

    const onScrollOrResize = () => {
      if (targetEl && targetEl.isConnected) {
        computeBox(targetEl);
      }
    };

    const mutObs = new MutationObserver(() => {
      if (!targetEl || !targetEl.isConnected) {
        const next = resolveTarget();
        if (next) {
          targetEl = next;
          computeBox(next);
        }
      }
    });
    mutObs.observe(document.body, { childList: true, subtree: true });

    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);

    // Dismiss smoothly once the user clicks to interact (ignoring clicks inside Opi's own chat panel).
    const onPointerDown = (e: PointerEvent) => {
      if (performance.now() - startedAt < 450) return;
      const node = e.target instanceof Node ? e.target : null;
      if (!node) return;
      const agentPanel = document.getElementById(AI_AGENT_PANEL_ID);
      if (agentPanel?.contains(node)) return;
      if (node instanceof Element && node.closest(".opi-spot-badge")) return;

      if (targetEl?.contains(node)) {
        // Let the user's click operate the highlighted control and fade the ring shortly after.
        if (dismissTimer === null) {
          dismissTimer = window.setTimeout(() => {
            clearOpiSpotlight();
          }, 550);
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
    }, 16_000);

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      if (dismissTimer !== null) window.clearTimeout(dismissTimer);
      window.clearTimeout(autoClear);
      resizeObs?.disconnect();
      mutObs.disconnect();
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [spec]);

  if (!spec || !box) return null;

  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const badgeH = 30;
  const gap = 8;
  const badgeTop =
    box.y >= badgeH + gap + 8
      ? box.y - badgeH - gap
      : box.y + box.height + badgeH + gap <= vh - 8
        ? box.y + box.height + gap
        : Math.max(10, box.y + 10);
  const badgeLeft = clamp(box.x, 12, Math.max(12, vw - 260));

  return createPortal(
    <div className="opi-spot-layer" aria-hidden="false">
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
          <AiAgentIcon size={14} />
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
