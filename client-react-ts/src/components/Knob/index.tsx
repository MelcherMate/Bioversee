import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  getLatestSliderStateIfPresent,
  insertSliderState,
} from "../../lib/actuators";
import {
  beginActuatorInteraction,
  endActuatorInteraction,
  getActuatorWriteSeq,
  isActuatorBusyLocally,
  subscribeDeviceActuators,
} from "../../lib/actuatorsSync";
import type { AppUser } from "../../lib/user";
import AnimatedNumber from "../AnimatedNumber";
import "./Knob.css";

type KnobProps = {
  deviceId: string;
  name: string;
  label: string;
  val: number;
  setVal: (value: number) => void;
  user: AppUser;
  min?: number;
  max?: number;
  /** Display unit after the value. Defaults to "%". */
  unit?: string;
  /** Decimal places for the readout (charts use 2). */
  decimals?: number;
  /**
   * Snap / tick interval. When set (e.g. 10 for %), dots mark each step
   * and values snap. Omit for free-spinning continuous control.
   */
  step?: number;
  disabled?: boolean;
  /** Tooltip when disabled (e.g. missing utility source). */
  title?: string;
};

/** Sweep from 7 o'clock to 5 o'clock (270° range). */
const START_DEG = -135;
const SWEEP_DEG = 270;

/** Quiet time after the last wheel event before the value is written. */
const WHEEL_IDLE_MS = 250;
/**
 * Wheel events closer together than this come from a trackpad, a
 * smooth-scrolling mouse or a fast spin: they step by scroll distance.
 * Slower events are single wheel notches and always move one step
 * (a slow macOS mouse notch is only about 4 px).
 */
const WHEEL_STREAM_GAP_MS = 50;
/** Scroll distance per step inside a fast event stream (CSS px). */
const WHEEL_PX_PER_STEP = 40;
/** Cap per event so one large accelerated delta can't jump far. */
const WHEEL_MAX_STEPS = 5;
/** Needle glide toward a wheel step; restarts from where the needle is. */
const WHEEL_GLIDE_MS = 260;
/** Glide toward remote / committed values. */
const REMOTE_GLIDE_MS = 480;

function valueToAngle(value: number, min: number, max: number): number {
  const t = max === min ? 0 : (value - min) / (max - min);
  return START_DEG + t * SWEEP_DEG;
}

function angleToValue(deg: number, min: number, max: number): number {
  const clamped = Math.min(SWEEP_DEG, Math.max(0, deg - START_DEG));
  const t = clamped / SWEEP_DEG;
  return min + t * (max - min);
}

function pointerAngle(
  clientX: number,
  clientY: number,
  rect: DOMRect,
): number {
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  // 0° at top, positive clockwise
  return (Math.atan2(clientX - cx, cy - clientY) * 180) / Math.PI;
}

function quantize(value: number, min: number, max: number, step?: number) {
  if (!step || step <= 0) {
    return Math.min(max, Math.max(min, value));
  }
  const snapped = Math.round((value - min) / step) * step + min;
  return Math.min(max, Math.max(min, snapped));
}

function isMultipleOf(value: number, unit: number): boolean {
  const n = value / unit;
  return Math.abs(n - Math.round(n)) < 1e-6;
}

/**
 * Change per wheel notch: about 1% of the range, on a grid the readout can
 * show, so every notch moves by the same amount (0.35 °C at one decimal
 * would read +0.4, +0.4, +0.3 …; it becomes 0.5 °C).
 */
function wheelStepFor(min: number, max: number, decimals: number): number {
  const unit = 10 ** -decimals;
  const raw = Math.max(unit, (max - min) / 100);
  if (isMultipleOf(raw, unit)) return raw;
  const exp = 10 ** Math.floor(Math.log10(raw));
  for (const m of [1, 2, 5, 10]) {
    const candidate = m * exp;
    if (candidate >= raw - 1e-9 && isMultipleOf(candidate, unit)) {
      return candidate;
    }
  }
  return Math.ceil(raw / unit) * unit;
}

/** Wheel delta in CSS px (lines and pages converted). */
function wheelPixels(event: WheelEvent): number {
  if (event.deltaMode === 1) return event.deltaY * 16;
  if (event.deltaMode === 2) return event.deltaY * 400;
  return event.deltaY;
}

function Knob(props: KnobProps) {
  const disabled = Boolean(props.disabled);
  const min = props.min ?? 0;
  const max = props.max ?? 100;
  const unit = props.unit ?? "%";
  const decimals = props.decimals ?? 0;
  const step = props.step;
  const freeSpin = !(step && step > 0);
  const value = Number.isFinite(props.val) ? props.val : min;
  const wheelStep = step && step > 0 ? step : wheelStepFor(min, max, decimals);

  const ticks = useMemo(() => {
    if (freeSpin || !step) return [];
    const marks: number[] = [];
    const count = Math.round((max - min) / step);
    for (let i = 0; i <= count; i += 1) {
      marks.push(min + i * step);
    }
    return marks;
  }, [freeSpin, step, min, max]);

  const [dragging, setDragging] = useState(false);
  const [wheeling, setWheeling] = useState(false);
  const [displayValue, setDisplayValue] = useState(value);
  const setValRef = useRef(props.setVal);
  setValRef.current = props.setVal;
  const valRef = useRef(value);
  valRef.current = value;
  const draggingRef = useRef(false);
  const wheelingRef = useRef(false);
  const interactionLockedRef = useRef(false);
  const dialRef = useRef<HTMLDivElement | null>(null);
  /** Latest value the user set; wheel steps accumulate from here. */
  const liveValueRef = useRef(value);
  const displayValueRef = useRef(value);
  const easeRafRef = useRef(0);
  const wheelAtRef = useRef(0);
  const wheelAccRef = useRef(0);
  const wheelTimerRef = useRef<number | null>(null);
  const wheelStartValueRef = useRef(value);

  const lockInteraction = () => {
    if (interactionLockedRef.current || !props.deviceId) return;
    interactionLockedRef.current = true;
    beginActuatorInteraction(props.deviceId, "slider", props.name);
  };

  const unlockInteraction = () => {
    if (!interactionLockedRef.current || !props.deviceId) return;
    interactionLockedRef.current = false;
    endActuatorInteraction(props.deviceId, "slider", props.name);
  };

  // While the user turns the knob (drag or wheel) it shows their value as is.
  const live = dragging || wheeling;
  if (!draggingRef.current && !wheelingRef.current) {
    liveValueRef.current = value;
  }

  // Ease the dial toward wheel steps and remote / committed values; a drag
  // follows the pointer directly.
  useEffect(() => {
    if (dragging) {
      if (easeRafRef.current) {
        cancelAnimationFrame(easeRafRef.current);
        easeRafRef.current = 0;
      }
      displayValueRef.current = value;
      setDisplayValue(value);
      return;
    }

    const from = displayValueRef.current;
    const to = value;
    if (Math.abs(from - to) < 0.001) {
      displayValueRef.current = to;
      setDisplayValue(to);
      return;
    }

    if (easeRafRef.current) cancelAnimationFrame(easeRafRef.current);
    const start = performance.now();
    const duration = wheeling ? WHEEL_GLIDE_MS : REMOTE_GLIDE_MS;
    const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;

    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / duration);
      const next = from + (to - from) * easeOutCubic(p);
      displayValueRef.current = next;
      setDisplayValue(next);
      if (p < 1) {
        easeRafRef.current = requestAnimationFrame(tick);
      } else {
        easeRafRef.current = 0;
        displayValueRef.current = to;
        setDisplayValue(to);
      }
    };
    easeRafRef.current = requestAnimationFrame(tick);

    return () => {
      if (easeRafRef.current) {
        cancelAnimationFrame(easeRafRef.current);
        easeRafRef.current = 0;
      }
    };
  }, [value, dragging, wheeling]);

  const visualValue = dragging ? value : displayValue;
  const angle = valueToAngle(visualValue, min, max);
  const t =
    max === min ? 0 : (visualValue - min) / (max - min);

  useEffect(() => {
    if (!props.deviceId) return;

    let cancelled = false;
    const turning = () => draggingRef.current || wheelingRef.current;

    const applyIfChanged = (next: number) => {
      if (!Number.isFinite(next)) return;
      if (Math.abs(next - valRef.current) < 1e-6) return;
      valRef.current = next;
      setValRef.current(next);
    };

    const pull = () => {
      if (
        turning() ||
        isActuatorBusyLocally(props.deviceId, "slider", props.name)
      ) {
        return;
      }
      const seqBefore = getActuatorWriteSeq(props.deviceId, "slider", props.name);
      getLatestSliderStateIfPresent(props.deviceId, props.name)
        .then((state) => {
          if (cancelled || state === null || turning()) return;
          if (
            isActuatorBusyLocally(props.deviceId, "slider", props.name) ||
            getActuatorWriteSeq(props.deviceId, "slider", props.name) !== seqBefore
          ) {
            return;
          }
          applyIfChanged(Number(state));
        })
        .catch((error) => console.log(error));
    };

    pull();

    const unsubscribe = subscribeDeviceActuators(props.deviceId, (change) => {
      if (cancelled) return;
      if (turning()) return;

      if (change) {
        if (change.kind !== "slider" || change.name !== props.name) return;
        applyIfChanged(Number(change.state));
        return;
      }

      pull();
    });

    return () => {
      cancelled = true;
      unlockInteraction();
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deviceId / name / user.id only
  }, [props.deviceId, props.name, props.user.id]);

  const roundDisplay = (next: number) => {
    if (step && step > 0) {
      return quantize(next, min, max, step);
    }
    if (decimals > 0) {
      return Number(Math.min(max, Math.max(min, next)).toFixed(decimals));
    }
    return Math.round(Math.min(max, Math.max(min, next)));
  };

  const commit = (next: number) => {
    if (disabled) return;
    const clamped = roundDisplay(next);
    liveValueRef.current = clamped;
    valRef.current = clamped;
    props.setVal(clamped);
    insertSliderState(
      props.deviceId,
      props.name,
      clamped,
      props.user.id,
    ).catch((error) => console.log(error));
  };

  const commitRef = useRef(commit);
  commitRef.current = commit;

  const endWheel = () => {
    if (wheelTimerRef.current != null) {
      window.clearTimeout(wheelTimerRef.current);
      wheelTimerRef.current = null;
    }
    if (!wheelingRef.current) return;
    wheelingRef.current = false;
    setWheeling(false);
    if (liveValueRef.current !== wheelStartValueRef.current) {
      // Commit first so pendingWrites is > 0 before interaction lock releases.
      commitRef.current(liveValueRef.current);
    }
    unlockInteraction();
  };
  const endWheelRef = useRef(endWheel);
  endWheelRef.current = endWheel;

  const applyFromPointer = (clientX: number, clientY: number) => {
    const el = dialRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const dial = pointerAngle(clientX, clientY, rect);
    let along = dial - START_DEG;
    along = Math.min(SWEEP_DEG, Math.max(0, along));
    const next = angleToValue(START_DEG + along, min, max);
    const rounded = roundDisplay(next);
    liveValueRef.current = rounded;
    valRef.current = rounded;
    props.setVal(rounded);
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    event.preventDefault();
    endWheel();
    lockInteraction();
    draggingRef.current = true;
    setDragging(true);
    liveValueRef.current = value;
    event.currentTarget.setPointerCapture(event.pointerId);
    applyFromPointer(event.clientX, event.clientY);
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current || disabled) return;
    applyFromPointer(event.clientX, event.clientY);
  };

  const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (!draggingRef.current) return;
    draggingRef.current = false;
    setDragging(false);
    // Commit first so pendingWrites > 0 before releasing the interaction lock.
    commit(liveValueRef.current);
    unlockInteraction();
  };

  const onWheel = (event: WheelEvent) => {
    // A disabled knob lets the panel scroll past it; ctrl+wheel is pinch-zoom.
    if (disabled || draggingRef.current || event.ctrlKey) return;
    event.preventDefault();
    const px = wheelPixels(event);
    if (px === 0) return;
    const gap = event.timeStamp - wheelAtRef.current;
    wheelAtRef.current = event.timeStamp;
    let steps: number;
    if (gap < WHEEL_STREAM_GAP_MS) {
      wheelAccRef.current += px;
      steps = Math.trunc(wheelAccRef.current / WHEEL_PX_PER_STEP);
      wheelAccRef.current -= steps * WHEEL_PX_PER_STEP;
    } else {
      wheelAccRef.current = 0;
      steps = Math.sign(px) * Math.max(1, Math.round(Math.abs(px) / 100));
    }
    steps = Math.max(-WHEEL_MAX_STEPS, Math.min(WHEEL_MAX_STEPS, steps));

    if (!wheelingRef.current) {
      lockInteraction();
      wheelingRef.current = true;
      wheelStartValueRef.current = liveValueRef.current;
      setWheeling(true);
    }
    if (steps !== 0) {
      // Wheel up (negative deltaY) turns the knob up.
      const next = roundDisplay(liveValueRef.current - steps * wheelStep);
      if (next !== liveValueRef.current) {
        liveValueRef.current = next;
        valRef.current = next;
        props.setVal(next);
      }
    }
    if (wheelTimerRef.current != null) {
      window.clearTimeout(wheelTimerRef.current);
    }
    wheelTimerRef.current = window.setTimeout(
      () => endWheelRef.current(),
      WHEEL_IDLE_MS,
    );
  };
  const onWheelRef = useRef(onWheel);
  onWheelRef.current = onWheel;

  // React attaches wheel listeners as passive, where preventDefault is
  // ignored and the dock scrolls the knob out from under the cursor.
  useEffect(() => {
    const el = dialRef.current;
    if (!el) return;
    const listener = (event: WheelEvent) => onWheelRef.current(event);
    el.addEventListener("wheel", listener, { passive: false });
    return () => {
      el.removeEventListener("wheel", listener);
      // Write a wheel change that was still waiting when the dock closed.
      endWheelRef.current();
    };
  }, []);

  // SVG ring geometry (viewBox 0–100). Stroke starts at 3 o'clock; rotate to match START_DEG.
  // Match stepped-knob dot diameter (5px on a 56px dial → viewBox units).
  const arcR = 42;
  const arcStroke = (5 / 56) * 100;
  const arcC = 2 * Math.PI * arcR;
  const arcTrack = arcC * (SWEEP_DEG / 360);
  const arcProgress = arcTrack * t;
  const arcRotate = START_DEG - 90;

  // Reserve width for the widest readout (e.g. "100" / "300") so % digits don't grow the row
  const maxAbs = Math.max(Math.abs(min), Math.abs(max));
  const valueChars =
    Math.floor(maxAbs).toString().length + (decimals > 0 ? decimals + 1 : 0);

  return (
    <div
      className={`bv-knob${disabled ? " bv-knob--disabled" : ""}${
        dragging ? " is-dragging" : ""
      }${live ? " is-live" : ""}${freeSpin ? " bv-knob--free" : " bv-knob--stepped"}`}
      data-opi-control={props.name}
      title={props.title}
      style={
        {
          ["--bv-knob-value-ch" as string]: String(valueChars),
        } as CSSProperties
      }
    >
      <div className="bv-knob__meta">
        <span className="bv-knob__label">{props.label}</span>
        <div className="bv-knob__reading">
          <AnimatedNumber
            className="bv-knob__value"
            value={value}
            decimals={decimals}
          />
          {unit ? <span className="bv-knob__unit">{unit.trim()}</span> : null}
        </div>
      </div>

      <div
        ref={dialRef}
        className="bv-knob__dial"
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={props.label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-disabled={disabled || undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        {freeSpin ? (
          <svg
            className="bv-knob__arc"
            viewBox="0 0 100 100"
            aria-hidden="true"
          >
            <g transform={`rotate(${arcRotate} 50 50)`}>
              <circle
                className="bv-knob__arc-track"
                cx="50"
                cy="50"
                r={arcR}
                fill="none"
                strokeWidth={arcStroke}
                strokeLinecap="round"
                strokeDasharray={`${arcTrack} ${arcC}`}
              />
              {t > 0.002 ? (
                <circle
                  className="bv-knob__arc-progress"
                  cx="50"
                  cy="50"
                  r={arcR}
                  fill="none"
                  strokeWidth={arcStroke}
                  strokeLinecap="round"
                  strokeDasharray={`${arcProgress} ${arcC}`}
                />
              ) : null}
            </g>
          </svg>
        ) : (
          <div className="bv-knob__ticks" aria-hidden="true">
            {ticks.map((tick) => {
              const tickAngle = valueToAngle(tick, min, max);
              const active =
                Math.abs(tick - visualValue) < (step ?? 0) / 2 + 0.001;
              return (
                <span
                  key={tick}
                  className={`bv-knob__tick${active ? " is-active" : ""}`}
                  style={{
                    transform: `rotate(${tickAngle}deg) translateY(calc(-1 * var(--bv-knob-tick-r))) rotate(${-tickAngle}deg)`,
                  }}
                />
              );
            })}
          </div>
        )}
        <div className="bv-knob__face" aria-hidden="true">
          <div
            className="bv-knob__needle"
            style={{ transform: `rotate(${angle}deg)` }}
          />
          <div className="bv-knob__cap" />
        </div>
      </div>
    </div>
  );
}

Knob.displayName = "Knob";
export default Knob;
