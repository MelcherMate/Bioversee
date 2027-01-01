import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ChangeEvent,
  type PointerEvent,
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
import {
  formatInterlockLabel,
  nudgePlcDbWake,
  sendLiveActuatorCommand,
  subscribePlcLive,
  type InterlockReason,
} from "../../lib/plcLive";
import type { AppUser } from "../../lib/user";
import AnimatedNumber from "../AnimatedNumber";
import "./Slider.css";

type SliderProps = {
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
  disabled?: boolean;
};

function Slider(props: SliderProps) {
  const [isSliding, setIsSliding] = useState(false);
  const [interlock, setInterlock] = useState<InterlockReason | undefined>();
  const disabled = Boolean(props.disabled);
  const min = props.min ?? 0;
  const max = props.max ?? 100;
  const unit = props.unit ?? "%";
  const value = Number.isFinite(props.val) ? props.val : min;
  const percent = max === min ? 0 : ((value - min) / (max - min)) * 100;

  const setValRef = useRef(props.setVal);
  setValRef.current = props.setVal;
  const valRef = useRef(value);
  valRef.current = value;
  const slidingRef = useRef(false);
  const interactionLockedRef = useRef(false);
  const lastLivePushAtRef = useRef(0);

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

  useEffect(() => {
    if (!props.deviceId) return;

    let cancelled = false;

    const applyIfChanged = (next: number) => {
      if (!Number.isFinite(next) || next === valRef.current) return;
      valRef.current = next;
      setValRef.current(next);
    };

    const pull = () => {
      if (
        slidingRef.current ||
        isActuatorBusyLocally(props.deviceId, "slider", props.name)
      ) {
        return;
      }
      const seqBefore = getActuatorWriteSeq(props.deviceId, "slider", props.name);
      getLatestSliderStateIfPresent(props.deviceId, props.name)
        .then((state) => {
          if (cancelled || state === null || slidingRef.current) return;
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

    const unsubscribeDb = subscribeDeviceActuators(props.deviceId, (change) => {
      if (cancelled) return;
      if (slidingRef.current) return;

      if (change) {
        if (change.kind !== "slider" || change.name !== props.name) return;
        applyIfChanged(Number(change.state));
        return;
      }

      pull();
    });

    const unsubscribePlc = subscribePlcLive(props.deviceId, (snap) => {
      if (cancelled) return;
      const reason = snap.interlocks[props.name];
      setInterlock(reason);

      if (!snap.online || slidingRef.current) return;
      const pending = Boolean(snap.pendingCmds[props.name]);
      if (props.name in snap.actualSliders && !pending) {
        const hwVal = Number(snap.actualSliders[props.name]);
        if (!Number.isFinite(hwVal)) return;
        if (reason) {
          applyIfChanged(hwVal);
          return;
        }
        if (!isActuatorBusyLocally(props.deviceId, "slider", props.name)) {
          applyIfChanged(hwVal);
        }
      }
    });

    return () => {
      cancelled = true;
      unlockInteraction();
      unsubscribeDb();
      unsubscribePlc();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deviceId / name / user.id only
  }, [props.deviceId, props.name, props.user.id]);

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    if (disabled) return;
    const newValue = parseInt(event.target.value, 10);
    lockInteraction();
    slidingRef.current = true;
    setIsSliding(true);
    valRef.current = newValue;
    props.setVal(newValue);

    // Stream smooth ~16 Hz analog updates directly to PLC while dragging!
    const now = Date.now();
    if (now - lastLivePushAtRef.current >= 60) {
      lastLivePushAtRef.current = now;
      void sendLiveActuatorCommand(props.deviceId, {
        kind: "slider",
        name: props.name,
        state: newValue,
      });
    }
  };

  const commitValue = (raw: string) => {
    slidingRef.current = false;
    setIsSliding(false);
    if (disabled) {
      unlockInteraction();
      return;
    }

    const newValue = parseInt(raw, 10);
    if (!Number.isFinite(newValue)) {
      unlockInteraction();
      return;
    }

    valRef.current = newValue;
    props.setVal(newValue);

    insertSliderState(
      props.deviceId,
      props.name,
      newValue,
      props.user.id,
    )
      .then(() => {
        void nudgePlcDbWake(props.deviceId);
      })
      .catch((error) => console.log(error));

    unlockInteraction();

    void sendLiveActuatorCommand(props.deviceId, {
      kind: "slider",
      name: props.name,
      state: newValue,
    });
  };

  const handlePointerDown = (event: PointerEvent<HTMLInputElement>) => {
    if (disabled) return;
    lockInteraction();
    slidingRef.current = true;
    setIsSliding(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const handlePointerUp = (event: PointerEvent<HTMLInputElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    commitValue(event.currentTarget.value);
  };

  const interlockLabel = formatInterlockLabel(interlock);

  return (
    <div className={`bv-slider${disabled ? " bv-slider--disabled" : ""}`}>
      <div className="bv-slider__meta">
        <span className="bv-slider__label-group">
          <span className="bv-slider__label">{props.label}</span>
          {interlockLabel ? (
            <span className="bv-slider__interlock">{interlockLabel}</span>
          ) : null}
        </span>
        {isSliding ? (
          <span className="bv-slider__value bv-slider__value--live">
            {Math.round(value)}
            {unit}
          </span>
        ) : (
          <AnimatedNumber
            className="bv-slider__value"
            value={value}
            decimals={0}
            suffix={unit}
          />
        )}
      </div>
      <input
        type="range"
        className="bv-slider__input"
        min={min}
        max={max}
        value={value}
        disabled={disabled}
        onChange={handleChange}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        id={`${props.deviceId}-${props.name}`}
        style={{ "--bv-slider-progress": `${percent}%` } as CSSProperties}
        aria-label={props.label}
      />
    </div>
  );
}

Slider.displayName = "Slider";
export default Slider;
