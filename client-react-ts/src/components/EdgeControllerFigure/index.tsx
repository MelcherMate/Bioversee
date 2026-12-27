import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import "../iso/iso.css";
import "./EdgeControllerFigure.css";
import {
  ART,
  HEIGHT,
  LAMP_OUTPUT,
  MODULES,
  OUTPUTS,
  WIDTH,
  type ModuleId,
} from "./geometry";

/** What the plan does next while nobody points at the board: [output, on]. */
const TOUR: [number, boolean][] = [
  [3, true],
  [0, true],
  [0, false],
  [2, true],
  [1, true],
  [1, false],
  [3, false],
  [2, false],
];
const STEP_MS = 2600;
const READ_KEY: Record<ModuleId, string> = {
  psu: "about.edgeReadPsu",
  dio: "about.edgeReadDio",
  aio: "about.edgeReadAio",
  connect: "about.edgeReadConnect",
  relays: "about.edgeReadRelays",
  terminals: "about.edgeReadTerminals",
};

function Swatch({ mark }: { mark: "lit" | "raised" }) {
  return (
    <svg
      className="iso-swatch"
      data-mark={mark}
      viewBox="0 0 16 10"
      aria-hidden="true"
    >
      <path d="M2 4.5 8 1.5 14 4.5 14 6 8 9 2 6Z" />
      <path className="iso-swatch-crease" d="M2 4.5 8 7.5 14 4.5" />
    </svg>
  );
}

/**
 * Edge controller on a training board, drawn with the isometric kit. The
 * relay LEDs and the pilot lamp follow the outputs of the sample plan; hover
 * a module to light it and read what it does.
 */
function EdgeControllerFigure() {
  const { t } = useTranslation();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const readoutRef = useRef<HTMLSpanElement | null>(null);
  const markup = useMemo(() => ({ __html: ART }), []);

  const outputText = (index: number, on: boolean) => {
    const out = OUTPUTS[index];
    return t("about.edgeReadOut", {
      channel: out.channel,
      tag: out.tag,
      signal: t(out.signalKey),
      state: on ? t("about.edgeOn") : t("about.edgeOff"),
    });
  };
  const restingText = outputText(LAMP_OUTPUT, true);

  useEffect(() => {
    const stage = stageRef.current;
    const readout = readoutRef.current;
    if (!stage || !readout) return;
    const svg = stage.querySelector("svg");
    if (!svg) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");
    const states = OUTPUTS.map(() => false);
    let step = 0;
    let timer = 0;
    let visible = false;
    let pointing: ModuleId | null = null;
    let litRelay: number | null = null;

    const say = (text: string) => {
      if (readout.textContent !== text) readout.textContent = text;
    };
    const setOn = (selector: string, on: boolean) =>
      svg
        .querySelectorAll(selector)
        .forEach((node) => node.toggleAttribute("data-on", on));
    const light = (scope: Element | null, on: boolean) =>
      scope
        ?.querySelectorAll(".iso-solid")
        .forEach((node) => node.toggleAttribute("data-lit", on));
    const relayGroup = (index: number) =>
      svg.querySelector(`[data-relay="${index}"]`);
    const moduleGroup = (id: ModuleId) =>
      svg.querySelector(`[data-module="${id}"]`);

    const apply = (index: number, on: boolean) => {
      states[index] = on;
      setOn(`[data-led="relay-${index}"], [data-glow="relay-${index}"]`, on);
      if (index === LAMP_OUTPUT)
        svg.querySelector("[data-lamp]")?.toggleAttribute("data-on", on);
      if (litRelay !== null) light(relayGroup(litRelay), false);
      litRelay = index;
      if (!pointing) light(relayGroup(index), true);
      if (!pointing) say(outputText(index, on));
    };

    const tick = () => {
      const [index, on] = TOUR[step % TOUR.length];
      step += 1;
      apply(index, on);
    };
    const run = () => {
      window.clearInterval(timer);
      timer = 0;
      if (visible && !pointing && !still.matches)
        timer = window.setInterval(tick, STEP_MS);
    };

    // Resting pose: the feed pump runs, its relay and the lamp are on.
    apply(LAMP_OUTPUT, true);

    const point = (id: ModuleId | null) => {
      if (id === pointing) return;
      if (pointing) light(moduleGroup(pointing), false);
      pointing = id;
      if (id) {
        if (litRelay !== null) light(relayGroup(litRelay), false);
        light(moduleGroup(id), true);
        say(t(READ_KEY[id]));
      } else if (litRelay !== null) {
        light(relayGroup(litRelay), true);
        say(outputText(litRelay, states[litRelay]));
      }
      run();
    };
    const moduleAt = (target: EventTarget | null): ModuleId | null => {
      const node = (target as Element | null)?.closest?.("[data-module]");
      const id = node?.getAttribute("data-module") as ModuleId | undefined;
      return id && MODULES.includes(id) ? id : null;
    };
    const onMove = (event: PointerEvent) => point(moduleAt(event.target));
    const onLeave = () => point(null);
    const onKey = (event: KeyboardEvent) => {
      if (
        !["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown", "Escape"].includes(
          event.key,
        )
      )
        return;
      event.preventDefault();
      if (event.key === "Escape") return point(null);
      const here = pointing ? MODULES.indexOf(pointing) : -1;
      const forward = event.key === "ArrowRight" || event.key === "ArrowDown";
      const next = forward
        ? (here + 1) % MODULES.length
        : (here - 1 + MODULES.length) % MODULES.length;
      point(MODULES[here < 0 && !forward ? MODULES.length - 1 : next]);
    };
    const onBlur = () => point(null);
    stage.addEventListener("pointermove", onMove);
    stage.addEventListener("pointerleave", onLeave);
    stage.addEventListener("keydown", onKey);
    stage.addEventListener("blur", onBlur);
    const observer = new IntersectionObserver(
      (entries) => {
        visible = entries.some((entry) => entry.isIntersecting);
        stage.toggleAttribute("data-inview", visible);
        run();
      },
      { rootMargin: "80px 0px" },
    );
    observer.observe(stage);
    still.addEventListener("change", run);
    return () => {
      window.clearInterval(timer);
      observer.disconnect();
      still.removeEventListener("change", run);
      stage.removeEventListener("pointermove", onMove);
      stage.removeEventListener("pointerleave", onLeave);
      stage.removeEventListener("keydown", onKey);
      stage.removeEventListener("blur", onBlur);
    };
    // The readout strings follow the language; the drawing itself never changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t]);

  return (
    <figure className="iso iso-figure edge-fig" data-theme="light">
      <div className="iso-plate edge-fig__plate">
        <div className="iso-plate-corners" aria-hidden="true">
          <span className="iso-plate-corner" data-corner="fig">
            {t("about.edgeFig")}
          </span>
          <span className="iso-plate-corner" data-corner="title">
            {t("about.edgeFigTitle")}
          </span>
          <span className="iso-plate-corner" data-corner="hint">
            {t("about.edgeFigHint")}
          </span>
          <span
            className="iso-plate-corner"
            data-corner="readout"
            data-readout=""
            ref={readoutRef}
          >
            {restingText}
          </span>
        </div>
        <div
          ref={stageRef}
          className="iso-stage edge-fig__stage"
          tabIndex={0}
          role="group"
          aria-label={t("about.edgeFigHint")}
        >
          <svg
            xmlns="http://www.w3.org/2000/svg"
            className="iso-svg"
            viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
            role="img"
            aria-label={t("about.edgeFigLabel")}
            dangerouslySetInnerHTML={markup}
          />
        </div>
      </div>
      <figcaption className="iso-legend">
        <span className="iso-keys">
          <span className="iso-key">
            <Swatch mark="lit" />
            {t("about.edgeKeyLit")}
          </span>
          <span className="iso-key">
            <Swatch mark="raised" />
            {t("about.edgeKeyModules")}
          </span>
        </span>
        <span className="iso-caption">{t("about.edgeCaption")}</span>
      </figcaption>
    </figure>
  );
}

export default EdgeControllerFigure;
