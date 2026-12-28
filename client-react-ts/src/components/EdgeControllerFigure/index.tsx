import { useEffect, useId, useRef } from "react";
import { useTranslation } from "react-i18next";
import { CabinetFrame, CabinetInterior } from "./Cabinet";
import {
  bundlePoint,
  CABLES,
  CHARTS,
  chartTrace,
  CLOUD,
  IMPELLER_PHASE,
  IMPELLER_Y,
  MIXER,
  PLANT_TRANSFORM,
  ROUTE_AIR,
  ROUTE_COAX,
  ROUTE_WEB,
  rushtonBlades,
  TIES,
  VIEW,
  WATER_BOTTOM,
  WATER_LEFT,
  waterSurfacePath,
} from "./layout";
import { Plant } from "./Plant";
import { Website } from "./Website";
import "./EdgeControllerFigure.css";

/**
 * How Bioversee reaches the plant: the bioreactor page in the browser, a
 * secure link through the cloud, the control cabinet with the edge
 * controller, and TEST PLANT 1's reactor wired to it. One loop lasts 12 s.
 * The visitor turns the mixer knob up and later back to zero; each command
 * travels to the controller, whose output starts or stops the stirrer. Every
 * 1.5 s one of the reactor's sensors sends a reading back to the website's
 * charts.
 */

const LOOP_S = 12;
/** Mixer commands: the knob is turned during the DRAG_S before `at`. */
const COMMANDS = [
  { at: 2.2, rpm: 120 },
  { at: 8.2, rpm: 0 },
];
const DRAG_S = 0.7;
/** Readings: which sensor cable they leave on and which chart they update. */
const READINGS: { at: number; cable: string; chart: "temp" | "ph" | "pres" }[] = [
  { at: 0.3, cable: "tt1", chart: "temp" },
  { at: 1.8, cable: "ph", chart: "ph" },
  { at: 3.3, cable: "pt", chart: "pres" },
  { at: 4.8, cable: "tt2", chart: "temp" },
  { at: 6.3, cable: "ph", chart: "ph" },
  { at: 7.8, cable: "tt1", chart: "temp" },
  { at: 9.3, cable: "pt", chart: "pres" },
  { at: 10.8, cable: "tt2", chart: "temp" },
];
/** Seconds per hop. `bus` is the hop inside the controller (no cable). */
const HOP = { web: 0.65, air: 0.45, coax: 0.35, bus: 0.3, field: 0.9 };
const TRIP = HOP.web + HOP.air + HOP.coax + HOP.bus + HOP.field;
/** Which analog module each sensor is wired to. */
const MODULE_OF: Record<string, "ai1" | "ai2"> = { pt: "ai1", ntu: "ai1", tt1: "ai2", ph: "ai2", tt2: "ai2" };
const CURSOR_REST: [number, number] = [116, 266];
/** Impeller speed at full power (rad/s) and spin-up / coast-down times. */
const OMEGA = 2 * Math.PI * 1.1;
const TAU_UP = 0.45;
const TAU_DOWN = 0.9;

const ease = (u: number) => (u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2);
const clamp01 = (u: number) => Math.min(1, Math.max(0, u));
/** Is `t` inside [start, end) of the loop, counting wrap-around? */
const within = (t: number, start: number, end: number) => {
  const a = ((start % LOOP_S) + LOOP_S) % LOOP_S;
  const b = a + (end - start);
  return (t >= a && t < b) || (t + LOOP_S >= a && t + LOOP_S < b);
};
/** Mixer speed shown by the knob at loop time `t`. */
function rpmAt(t: number) {
  let rpm = COMMANDS[COMMANDS.length - 1].rpm;
  for (const c of COMMANDS) {
    if (t >= c.at) rpm = c.rpm;
  }
  for (let i = 0; i < COMMANDS.length; i++) {
    const c = COMMANDS[i];
    const from = COMMANDS[(i + COMMANDS.length - 1) % COMMANDS.length].rpm;
    const u = (t - (c.at - DRAG_S)) / DRAG_S;
    if (u >= 0 && u < 1) rpm = from + (c.rpm - from) * ease(u);
  }
  return rpm;
}

function cloudPath(cx: number, cy: number) {
  return `M${cx - 50} ${cy + 26} A17 17 0 0 1 ${cx - 44} ${cy - 6} A34 34 0 0 1 ${cx + 18} ${cy - 20} A26 26 0 0 1 ${cx + 56} ${cy + 12} A14 14 0 0 1 ${cx + 46} ${cy + 26} Z`;
}

function Cloud({ shadowFilter }: { shadowFilter: string }) {
  const { cx, cy } = CLOUD;
  const ly = cy + 4;
  return (
    <g className="ev-cloud">
      <path className="ev-shadow" d={cloudPath(cx + 2, cy + 10)} filter={shadowFilter} />
      <path className="ev-cloud__body" d={cloudPath(cx, cy)} />
      <circle className="ev-lock__ring" cx={cx} cy={ly} r={13} />
      <path className="ev-lock__shackle" d={`M${cx - 4.6} ${ly - 2} V${ly - 5.6} A4.6 4.6 0 0 1 ${cx + 4.6} ${ly - 5.6} V${ly - 2}`} />
      <rect className="ev-lock__body" x={cx - 8} y={ly - 2.4} width={16} height={12.4} rx={2.6} />
      <circle className="ev-lock__hole" cx={cx} cy={ly + 2.6} r={1.6} />
      <rect className="ev-lock__hole" x={cx - 0.7} y={ly + 3} width={1.4} height={3.4} rx={0.6} />
    </g>
  );
}

/** The six field cables from the reactor to the controller, tied into one bundle. */
function FieldCables() {
  return (
    <g className="ev-cables">
      {CABLES.map((c) => (
        <g key={c.id} className={`ev-cable ev-cable--${c.kind}`}>
          <path className="ev-cable__edge" d={c.d} />
          <path className="ev-cable__body" d={c.d} />
        </g>
      ))}
      {TIES.map((t) => {
        const [x0, y0] = bundlePoint(0, t);
        const [x1, y1] = bundlePoint(5, t);
        return <line key={t} className="ev-tie" x1={x0} y1={y0 - 1.6} x2={x1} y2={y1 + 1.6} />;
      })}
    </g>
  );
}

function Packet({ kind, name }: { kind: "command" | "reading"; name: string }) {
  return (
    <g className={`ev-packet ev-packet--${kind}`} data-ev={name} style={{ opacity: 0 }}>
      <circle className="ev-packet__halo" r={8} />
      <circle className="ev-packet__core" r={3.8} />
      <circle className="ev-packet__glint" cx={-1.1} cy={-1.2} r={1.1} />
    </g>
  );
}

type Hop = { path: SVGPathElement | null; reverse: boolean; dur: number };

function EdgeControllerFigure() {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLElement | null>(null);
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const ids = { blur: `${uid}-blur`, twin: `${uid}-twin` };
  const shadowFilter = `url(#${ids.blur})`;

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const q = <T extends Element>(name: string) => root.querySelector<T>(`[data-ev="${name}"]`);
    const qa = <T extends Element>(name: string) => [...root.querySelectorAll<T>(`[data-ev="${name}"]`)];
    const net = {
      web: q<SVGPathElement>("route-web"),
      air: q<SVGPathElement>("route-air"),
      coax: q<SVGPathElement>("route-coax"),
    };
    const cables = Object.fromEntries(CABLES.map((c) => [c.id, q<SVGPathElement>(`route-${c.id}`)]));
    const paths = [...Object.values(net), ...Object.values(cables)];
    if (paths.some((p) => !p)) return;
    const lengths = new Map<SVGPathElement, number>();
    for (const p of paths) lengths.set(p!, p!.getTotalLength());

    const cmdEl = q<SVGGElement>("cmd");
    const readEls = [0, 1, 2].map((i) => q<SVGGElement>(`read-${i}`));
    const cursorEl = q<SVGGElement>("cursor");
    const needleEl = q<SVGLineElement>("mixer-needle");
    const arcEl = q<SVGPathElement>("mixer-arc");
    const rpmEl = q<SVGTSpanElement>("mixer-value");
    const charts = CHARTS.map((spec) => ({
      spec,
      trace: q<SVGPathElement>(`${spec.id}-trace`),
      dot: q<SVGCircleElement>(`${spec.id}-dot`),
      value: q<SVGTSpanElement>(`${spec.id}-value`),
      shown: Number.NaN,
    }));
    const waters = qa<SVGPathElement>("water");
    const surfaces = qa<SVGPathElement>("surface");
    // Blades per reactor drawing (the plant one and the website's), per impeller.
    const rotors = [...root.querySelectorAll<SVGGElement>(".ev-rx")].map((rx) =>
      IMPELLER_Y.map((_, level) => [...rx.querySelectorAll<SVGRectElement>(`[data-ev="blade"][data-level="${level}"]`)]),
    );
    const still = window.matchMedia("(prefers-reduced-motion: reduce)");

    const cmdHops: Hop[] = [
      { path: net.web, reverse: false, dur: HOP.web },
      { path: net.air, reverse: false, dur: HOP.air },
      { path: net.coax, reverse: false, dur: HOP.coax },
      { path: null, reverse: false, dur: HOP.bus },
      { path: cables.motor, reverse: true, dur: HOP.field },
    ];
    const readHops = (cable: string): Hop[] => [
      { path: cables[cable], reverse: false, dur: HOP.field },
      { path: null, reverse: false, dur: HOP.bus },
      { path: net.coax, reverse: true, dur: HOP.coax },
      { path: net.air, reverse: true, dur: HOP.air },
      { path: net.web, reverse: true, dur: HOP.web },
    ];
    const readRoutes = READINGS.map((r) => readHops(r.cable));

    const setFlag = (name: string, on: boolean) => {
      if (root.hasAttribute(`data-${name}`) !== on) root.toggleAttribute(`data-${name}`, on);
    };
    const pointOn = (path: SVGPathElement, u: number, reverse: boolean) =>
      path.getPointAtLength((reverse ? 1 - u : u) * (lengths.get(path) ?? 0));
    const place = (el: SVGGElement | null, x: number, y: number, alpha: number) => {
      if (!el) return;
      el.setAttribute("transform", `translate(${x.toFixed(1)} ${y.toFixed(1)})`);
      el.style.opacity = alpha.toFixed(2);
    };
    /** Where a packet on `hops` is `dt` seconds after it left, or null. */
    const onRoute = (dt: number, hops: Hop[]) => {
      let start = 0;
      for (let i = 0; i < hops.length; i++) {
        const hop = hops[i];
        if (dt >= start && dt < start + hop.dur) {
          if (!hop.path) return { x: 0, y: 0, hop: i, hidden: true };
          const p = pointOn(hop.path, ease((dt - start) / hop.dur), hop.reverse);
          return { x: p.x, y: p.y, hop: i, hidden: false };
        }
        start += hop.dur;
      }
      return null;
    };
    const inFlight = (tl: number, at: number, hops: Hop[]) => onRoute(tl - at, hops) ?? onRoute(tl - at + LOOP_S, hops);

    let speed = 0;
    let angle = 0.35;
    let phase = 0;
    let lastT = 0;

    const drawStirrer = (dt: number, running: boolean) => {
      const target = running ? 1 : 0;
      speed += (target - speed) * (1 - Math.exp(-dt / (running ? TAU_UP : TAU_DOWN)));
      if (speed < 0.002) speed = 0;
      angle += OMEGA * speed * dt;
      phase += dt * (1.5 + 2.2 * speed);
      for (const levels of rotors) {
        levels.forEach((rects, level) => {
          rushtonBlades(angle + IMPELLER_PHASE[level]).forEach((b, k) => {
            const rect = rects[k];
            if (!rect) return;
            rect.setAttribute("x", b.x.toFixed(1));
            rect.setAttribute("width", b.width.toFixed(1));
          });
        });
      }
      const surface = waterSurfacePath(18 * speed * speed, 2 + 1.6 * speed, phase);
      for (const s of surfaces) s.setAttribute("d", surface);
      for (const w of waters) w.setAttribute("d", `${surface} V${WATER_BOTTOM} H${WATER_LEFT} Z`);
    };

    const drawKnob = (rpm: number) => {
      const u = rpm / MIXER.maxRpm;
      needleEl?.setAttribute("transform", `rotate(${(-135 + 270 * u).toFixed(1)} ${MIXER.cx} ${MIXER.cy})`);
      arcEl?.setAttribute("stroke-dasharray", `${(u * 100).toFixed(2)} 100`);
      if (rpmEl) rpmEl.textContent = String(Math.round(rpm));
      return u;
    };

    const draw = (elapsed: number, motion = true) => {
      const loop = Math.floor(elapsed / LOOP_S);
      const tl = elapsed - loop * LOOP_S;
      const dt = motion ? Math.min(0.05, Math.max(0, elapsed - lastT)) : 0;
      lastT = elapsed;
      const on = (delay: number) => within(tl, COMMANDS[0].at + delay, COMMANDS[1].at + delay);

      // Stirrer state along the chain: controller output, motor.
      setFlag("dio", on(HOP.web + HOP.air + HOP.coax + HOP.bus));
      const running = on(TRIP);
      setFlag("motor", running);
      drawStirrer(dt, running);
      const knob = drawKnob(rpmAt(tl));

      // Packets.
      let cmd = null;
      for (const c of COMMANDS) cmd = cmd ?? inFlight(tl, c.at, cmdHops);
      place(cmdEl, cmd?.x ?? 0, cmd?.y ?? 0, cmd && !cmd.hidden ? 1 : 0);
      let slot = 0;
      let air = Boolean(cmd && cmd.hop === 1);
      READINGS.forEach((r, i) => {
        const hit = inFlight(tl, r.at, readRoutes[i]);
        if (!hit || slot >= readEls.length) return;
        place(readEls[slot++], hit.x, hit.y, hit.hidden ? 0 : 1);
        air ||= hit.hop === 3;
      });
      for (; slot < readEls.length; slot++) place(readEls[slot], 0, 0, 0);
      setFlag("air", air);

      // Lamps: controller network LED, analog input LEDs, padlock.
      let netLed = false;
      let lock = false;
      const ai = { ai1: false, ai2: false };
      for (const c of COMMANDS) {
        const reach = c.at + HOP.web + HOP.air + HOP.coax;
        netLed ||= within(tl, reach, reach + HOP.bus);
        lock ||= within(tl, c.at + HOP.web - 0.2, c.at + HOP.web + 0.25);
      }
      for (const r of READINGS) {
        ai[MODULE_OF[r.cable]] ||= within(tl, r.at + HOP.field, r.at + HOP.field + 0.45);
        const reach = r.at + HOP.field + HOP.bus;
        netLed ||= within(tl, reach - 0.1, reach + 0.25);
        const cloud = reach + HOP.coax + HOP.air;
        lock ||= within(tl, cloud - 0.2, cloud + 0.25);
      }
      setFlag("net", netLed);
      setFlag("ai1", ai.ai1);
      setFlag("ai2", ai.ai2);
      setFlag("lock", lock);

      // Charts: readings that reached the website so far (counting across loops).
      for (const c of charts) {
        const mine = READINGS.filter((r) => r.chart === c.spec.id);
        const arrived = mine.filter((r) => tl >= r.at + TRIP).length + loop * mine.length;
        setFlag(`fresh-${c.spec.id}`, mine.some((r) => within(tl, r.at + TRIP, r.at + TRIP + 0.6)));
        if (arrived === c.shown) continue;
        c.shown = arrived;
        const line = chartTrace(c.spec, arrived);
        c.trace?.setAttribute("d", line.d);
        c.dot?.setAttribute("cx", line.end[0].toFixed(1));
        c.dot?.setAttribute("cy", line.end[1].toFixed(1));
        if (c.value) c.value.textContent = c.spec.format(line.value);
      }

      // The visitor's pointer turns the mixer knob.
      const [kx, ky] = MIXER.fig;
      const grip = MIXER.needle * 0.9;
      const a = ((-135 + 270 * knob) * Math.PI) / 180;
      const gx = kx + grip * Math.sin(a);
      const gy = ky - grip * Math.cos(a);
      let cx = CURSOR_REST[0];
      let cy = CURSOR_REST[1];
      let press = 1;
      for (const c of COMMANDS) {
        const go = clamp01((tl - (c.at - DRAG_S - 0.75)) / 0.65);
        const back = clamp01((tl - (c.at + 0.3)) / 0.7);
        const u = ease(go) - ease(back);
        if (u > 0) {
          cx = CURSOR_REST[0] + (gx - CURSOR_REST[0]) * u;
          cy = CURSOR_REST[1] + (gy - CURSOR_REST[1]) * u;
        }
        if (tl > c.at - DRAG_S && tl < c.at + 0.15) press = 0.88;
      }
      cursorEl?.setAttribute("transform", `translate(${cx.toFixed(1)} ${cy.toFixed(1)}) scale(${press})`);
    };

    if (still.matches) {
      // One still frame: the stirrer runs, a command and a reading on their way.
      speed = 1;
      draw(6.9, false);
      const c = pointOn(cables.motor!, 0.3, false);
      const r = pointOn(net.web!, 0.45, true);
      place(cmdEl, c.x, c.y, 1);
      place(readEls[0], r.x, r.y, 1);
      place(readEls[1], 0, 0, 0);
      if (cursorEl) cursorEl.style.opacity = "0";
      return;
    }

    let frame = 0;
    let started = 0;
    let pausedAt = 0;
    let visible = false;
    const tick = (now: number) => {
      draw((now - started) / 1000);
      frame = window.requestAnimationFrame(tick);
    };
    const play = () => {
      if (frame || !visible || document.hidden) return;
      started = performance.now() - pausedAt * 1000;
      lastT = pausedAt;
      root.toggleAttribute("data-playing", true);
      frame = window.requestAnimationFrame(tick);
    };
    const pause = () => {
      root.toggleAttribute("data-playing", false);
      if (!frame) return;
      window.cancelAnimationFrame(frame);
      frame = 0;
      pausedAt = (performance.now() - started) / 1000;
    };
    draw(0, false);
    const observer = new IntersectionObserver(
      (entries) => {
        visible = entries.some((entry) => entry.isIntersecting);
        if (visible) play();
        else pause();
      },
      { rootMargin: "80px 0px" },
    );
    observer.observe(root);
    const onVisibility = () => (document.hidden ? pause() : play());
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
      pause();
    };
  }, []);

  return (
    <figure className="edge-viz" ref={rootRef}>
      <svg className="edge-viz__svg" viewBox={`0 0 ${VIEW.w} ${VIEW.h}`} role="img" aria-label={t("about.edgeFigLabel")}>
        <defs>
          <filter id={ids.blur} x="-30%" y="-30%" width="160%" height="160%">
            <feGaussianBlur stdDeviation="6" />
          </filter>
        </defs>

        <g transform={PLANT_TRANSFORM}>
          <Plant />
        </g>
        <CabinetInterior shadowFilter={shadowFilter} />
        <FieldCables />
        <CabinetFrame />

        <path className="ev-link" d={ROUTE_WEB} />
        <path className="ev-link" d={ROUTE_AIR} />
        <Cloud shadowFilter={shadowFilter} />
        <Website shadowFilter={shadowFilter} clipId={ids.twin} />

        <path className="ev-route" data-ev="route-web" d={ROUTE_WEB} />
        <path className="ev-route" data-ev="route-air" d={ROUTE_AIR} />
        <path className="ev-route" data-ev="route-coax" d={ROUTE_COAX} />
        {CABLES.map((c) => (
          <path key={c.id} className="ev-route" data-ev={`route-${c.id}`} d={c.d} />
        ))}

        <Packet kind="command" name="cmd" />
        {[0, 1, 2].map((i) => (
          <Packet key={i} kind="reading" name={`read-${i}`} />
        ))}
        <g className="ev-cursor" data-ev="cursor" transform={`translate(${CURSOR_REST[0]} ${CURSOR_REST[1]})`}>
          <path d="M0 0 L0 12.6 L3.2 9.6 L5.7 15 L7.9 14 L5.6 8.8 L9.7 8.8 Z" />
        </g>
      </svg>
      <figcaption className="edge-viz__legend">
        <span className="edge-viz__key">
          <span className="edge-viz__dot edge-viz__dot--command" />
          {t("about.edgeLegendCommand")}
        </span>
        <span className="edge-viz__key">
          <span className="edge-viz__dot edge-viz__dot--reading" />
          {t("about.edgeLegendReading")}
        </span>
      </figcaption>
    </figure>
  );
}

export default EdgeControllerFigure;
