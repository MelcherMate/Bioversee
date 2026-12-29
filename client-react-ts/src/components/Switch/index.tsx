import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  getLatestSwitchState,
  insertSwitchState,
} from "../../lib/actuators";
import { subscribeDeviceActuators } from "../../lib/actuatorsSync";
import {
  formatInterlockLabel,
  nudgePlcDbWake,
  sendLiveActuatorCommand,
  subscribePlcLive,
  type InterlockReason,
} from "../../lib/plcLive";
import type { AppUser } from "../../lib/user";
import "./Switch.css";

type SwitchProps = {
  deviceId: string;
  name: string;
  label: string;
  val: boolean;
  setVal: (value: boolean) => void;
  user: AppUser;
  disabled?: boolean;
  /** Tooltip when disabled (e.g. missing utility source). */
  title?: string;
};

function Switch(props: SwitchProps) {
  const { t } = useTranslation();
  const disabled = Boolean(props.disabled);
  const setValRef = useRef(props.setVal);
  setValRef.current = props.setVal;
  const localWriteUntilRef = useRef(0);
  const lastLocalValueRef = useRef(props.val);

  const [interlock, setInterlock] = useState<InterlockReason | undefined>();
  const [awaitingAck, setAwaitingAck] = useState(false);

  useEffect(() => {
    if (!props.deviceId) return;

    let cancelled = false;

    const pull = () => {
      getLatestSwitchState(props.deviceId, props.name)
        .then((state) => {
          if (cancelled) return;
          const next = Boolean(state);
          if (
            Date.now() < localWriteUntilRef.current &&
            next === lastLocalValueRef.current
          ) {
            return;
          }
          setValRef.current(next);
        })
        .catch((error) => console.log(error));
    };

    pull();

    const unsubscribeDb = subscribeDeviceActuators(props.deviceId, (change) => {
      if (cancelled) return;

      if (change) {
        if (change.kind !== "switch" || change.name !== props.name) return;
        const next = Boolean(change.state);
        const fromSelf =
          change.userId != null &&
          change.userId.toLowerCase() === props.user.id.toLowerCase();
        if (
          fromSelf &&
          Date.now() < localWriteUntilRef.current &&
          next === lastLocalValueRef.current
        ) {
          return;
        }
        setValRef.current(next);
        return;
      }

      pull();
    });

    // Closed-loop hardware readback & safety-interlock override from PLC
    const unsubscribePlc = subscribePlcLive(props.deviceId, (snap) => {
      if (cancelled) return;
      const pending = Boolean(snap.pendingCmds[props.name]);
      setAwaitingAck(pending);
      const reason = snap.interlocks[props.name];
      setInterlock(reason);

      if (!snap.online) return;
      if (props.name in snap.actualSwitches && !pending) {
        const hwActual = Boolean(snap.actualSwitches[props.name]);
        // If PLC safety interlock forced output OFF, snap UI & DB to truth immediately!
        if (reason && hwActual !== lastLocalValueRef.current) {
          localWriteUntilRef.current = 0;
          lastLocalValueRef.current = hwActual;
          setValRef.current(hwActual);
          return;
        }
        if (Date.now() >= localWriteUntilRef.current) {
          setValRef.current(hwActual);
        }
      }
    });

    return () => {
      cancelled = true;
      unsubscribeDb();
      unsubscribePlc();
    };
  }, [props.deviceId, props.name, props.user.id]);

  const sendSwitchState = (newValue: boolean) => {
    if (disabled) return;
    lastLocalValueRef.current = newValue;
    localWriteUntilRef.current = Date.now() + 1400;

    // 1. Sub-60ms direct WebSocket broadcast to PLC
    void sendLiveActuatorCommand(props.deviceId, {
      kind: "switch",
      name: props.name,
      state: newValue,
    });

    // 2. Durable Postgres persistence (+ fallback wake nudge once committed)
    insertSwitchState(
      props.deviceId,
      props.name,
      newValue,
      props.user.id,
    )
      .then(() => {
        void nudgePlcDbWake(props.deviceId);
      })
      .catch((error) => console.log(error));
  };

  const interlockLabel = formatInterlockLabel(interlock);

  return (
    <label
      className={`bv-switch${props.val ? " bv-switch--on" : ""}${
        disabled ? " bv-switch--disabled" : ""
      }${interlockLabel ? " bv-switch--interlocked" : ""}`}
      data-opi-control={props.name}
      htmlFor={`${props.deviceId}-${props.name}`}
      title={interlockLabel ?? props.title}
    >
      <span className="bv-switch__head">
        <span className="bv-switch__title">{props.label}</span>
        {interlockLabel ? (
          <span className="bv-switch__interlock">{interlockLabel}</span>
        ) : null}
      </span>
      <span className="bv-switch__row">
        <span className="bv-switch__status">
          <span
            className={`bv-switch__dot${awaitingAck ? " is-syncing" : ""}`}
            aria-hidden="true"
          />
          <span className="bv-switch__state">
            {props.val ? t("common.on") : t("common.off")}
          </span>
        </span>
        <input
          type="checkbox"
          className="bv-switch__input"
          checked={props.val}
          id={`${props.deviceId}-${props.name}`}
          disabled={disabled}
          onChange={(event) => {
            if (disabled) return;
            const newValue = event.target.checked;
            props.setVal(newValue);
            sendSwitchState(newValue);
          }}
        />
        <span className="bv-switch__track" aria-hidden="true">
          <span className="bv-switch__thumb" />
        </span>
      </span>
    </label>
  );
}

Switch.displayName = "Switch";
export default Switch;
