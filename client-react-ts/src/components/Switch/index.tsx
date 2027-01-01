import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  getLatestSwitchStateIfPresent,
  insertSwitchState,
} from "../../lib/actuators";
import {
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
  const valRef = useRef(props.val);
  valRef.current = props.val;

  const [interlock, setInterlock] = useState<InterlockReason | undefined>();
  const [awaitingAck, setAwaitingAck] = useState(false);

  useEffect(() => {
    if (!props.deviceId) return;

    let cancelled = false;

    const applyIfChanged = (next: boolean) => {
      if (next === valRef.current) return;
      valRef.current = next;
      setValRef.current(next);
    };

    const pull = () => {
      if (isActuatorBusyLocally(props.deviceId, "switch", props.name)) return;
      const seqBefore = getActuatorWriteSeq(props.deviceId, "switch", props.name);
      getLatestSwitchStateIfPresent(props.deviceId, props.name)
        .then((state) => {
          if (cancelled || state === null) return;
          if (
            isActuatorBusyLocally(props.deviceId, "switch", props.name) ||
            getActuatorWriteSeq(props.deviceId, "switch", props.name) !== seqBefore
          ) {
            return;
          }
          applyIfChanged(Boolean(state));
        })
        .catch((error) => console.log(error));
    };

    pull();

    const unsubscribeDb = subscribeDeviceActuators(props.deviceId, (change) => {
      if (cancelled) return;

      if (change) {
        if (change.kind !== "switch" || change.name !== props.name) return;
        applyIfChanged(Boolean(change.state));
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
        // If PLC safety interlock forced output OFF, snap UI to hardware truth immediately.
        if (reason && hwActual !== valRef.current) {
          applyIfChanged(hwActual);
          return;
        }
        if (!isActuatorBusyLocally(props.deviceId, "switch", props.name)) {
          applyIfChanged(hwActual);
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
    valRef.current = newValue;

    // 1. Durable Postgres persistence (registers local write-lock + optimistic sync immediately)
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

    // 2. Sub-60ms direct WebSocket broadcast to PLC
    void sendLiveActuatorCommand(props.deviceId, {
      kind: "switch",
      name: props.name,
      state: newValue,
    });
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
