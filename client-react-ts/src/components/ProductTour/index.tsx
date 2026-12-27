import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useTranslation } from "react-i18next";
import WebAppPreview from "../WebAppPreview";
import "./ProductTour.css";
import { AlarmsScreen, PlantScreen, WiringScreen } from "./screens";

type TourId = "plant" | "wiring" | "control" | "alarms";

const STOPS: { id: TourId; path: string }[] = [
  { id: "plant", path: "/dashboard?view=blueprint" },
  { id: "wiring", path: "/dashboard" },
  { id: "control", path: "/dashboard/bioreactor" },
  { id: "alarms", path: "/dashboard" },
];

/** Logical size every screen is drawn at; the frame scales it to fit. */
const SCREEN_W = 680;
const SCREEN_H = 400;
/** Seconds each stop stays on screen while the tour plays by itself. */
const DWELL_S = 7;

const TITLE_KEY: Record<TourId, string> = {
  plant: "about.tourPlantTitle",
  wiring: "about.tourWiringTitle",
  control: "about.tourControlTitle",
  alarms: "about.tourAlarmsTitle",
};
const BODY_KEY: Record<TourId, string> = {
  plant: "about.tourPlantBody",
  wiring: "about.tourWiringBody",
  control: "about.tourControlBody",
  alarms: "about.tourAlarmsBody",
};

function prefersStillness(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Landing tour of the web app: a browser window showing skeletons of the
 * plant view, the wiring wizard, a unit's control page and the alarm limits.
 * It steps through them on its own until the visitor picks one.
 */
function ProductTour() {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const [index, setIndex] = useState(0);
  const [scale, setScale] = useState(1);
  /** The visitor stopped the tour (picked a tab or pressed pause). */
  const [stopped, setStopped] = useState(prefersStillness);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [visible, setVisible] = useState(false);
  const playing = !stopped && !hovered && !focused && visible;

  useLayoutEffect(() => {
    const node = viewportRef.current;
    if (!node) return;
    const fit = () => setScale(Math.min(1, node.clientWidth / SCREEN_W) || 1);
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const node = rootRef.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => setVisible(entries.some((entry) => entry.isIntersecting)),
      { threshold: 0.35 },
    );
    observer.observe(node);
    const onVisibility = () => {
      if (document.hidden) setVisible(false);
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  const pick = useCallback((next: number, focus = false) => {
    const wrapped = (next + STOPS.length) % STOPS.length;
    setStopped(true);
    setIndex(wrapped);
    if (focus) tabRefs.current[wrapped]?.focus();
  }, []);

  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>) => {
    const moves: Record<string, number> = {
      ArrowDown: index + 1,
      ArrowRight: index + 1,
      ArrowUp: index - 1,
      ArrowLeft: index - 1,
      Home: 0,
      End: STOPS.length - 1,
    };
    if (!(event.key in moves)) return;
    event.preventDefault();
    pick(moves[event.key], true);
  };

  const active = STOPS[index];

  return (
    <div
      ref={rootRef}
      className={`tour${playing ? " is-playing" : ""}${stopped ? " is-stopped" : ""}`}
      style={{ ["--tour-dwell" as string]: `${DWELL_S}s` }}
      onPointerEnter={() => setHovered(true)}
      onPointerLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setFocused(false);
      }}
    >
      <div
        className="tour__window"
        role="tabpanel"
        id="tour-panel"
        aria-labelledby={`tour-tab-${active.id}`}
      >
        <div className="tour__chrome" aria-hidden="true">
          <span className="tour__lights">
            <span />
            <span />
            <span />
          </span>
          <span className="tour__url">
            <span className="tour__lock" />
            bioversee.com{active.path}
          </span>
        </div>
        <div
          ref={viewportRef}
          className="tour__viewport"
          style={{ height: `${SCREEN_H * scale}px` }}
        >
          <div
            className="tour__screens"
            style={{
              width: `${SCREEN_W}px`,
              height: `${SCREEN_H}px`,
              transform: `scale(${scale})`,
            }}
          >
            {STOPS.map((stop, i) => (
              <div
                key={stop.id}
                className={`tour__screen tour__screen--${stop.id}${i === index ? " is-active" : ""}`}
                aria-hidden="true"
              >
                {stop.id === "plant" ? <PlantScreen /> : null}
                {stop.id === "wiring" ? <WiringScreen /> : null}
                {stop.id === "control" ? <WebAppPreview embedded /> : null}
                {stop.id === "alarms" ? <AlarmsScreen /> : null}
              </div>
            ))}
          </div>
        </div>
        <p className="tour__sr">{t(BODY_KEY[active.id])}</p>
      </div>

      <div className="tour__copy">
        <p className="landing-kicker">{t("about.tourKicker")}</p>
        <h2 id="product-title" className="landing-title">
          {t("about.tourTitle")}
        </h2>
        <p className="landing-lede tour__lede">{t("about.tourBody")}</p>
      </div>

      <div className="tour__controls">
        <div
          className="tour__tabs"
          role="tablist"
          aria-label={t("about.tourTabsLabel")}
          aria-orientation="vertical"
        >
          {STOPS.map((stop, i) => (
            <button
              key={stop.id}
              ref={(node) => {
                tabRefs.current[i] = node;
              }}
              type="button"
              role="tab"
              id={`tour-tab-${stop.id}`}
              aria-selected={i === index}
              aria-controls="tour-panel"
              tabIndex={i === index ? 0 : -1}
              className={`tour__tab${i === index ? " is-active" : ""}`}
              onClick={() => pick(i)}
              onKeyDown={onTabKey}
            >
              <span className="tour__tab-title">{t(TITLE_KEY[stop.id])}</span>
              <span className="tour__tab-body" aria-hidden="true">
                <span>{t(BODY_KEY[stop.id])}</span>
              </span>
              {i === index && !stopped ? (
                <span
                  key={`progress-${index}`}
                  className="tour__tab-progress"
                  aria-hidden="true"
                  onAnimationEnd={() =>
                    setIndex((current) => (current + 1) % STOPS.length)
                  }
                />
              ) : null}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="tour__toggle"
          onClick={() => setStopped((value) => !value)}
          aria-pressed={!stopped}
        >
          <span
            className="tour__toggle-icon"
            data-state={stopped ? "paused" : "playing"}
            aria-hidden="true"
          />
          {stopped ? t("about.tourPlay") : t("about.tourPause")}
        </button>
      </div>
    </div>
  );
}

export default ProductTour;
