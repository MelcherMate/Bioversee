import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  cancelControllerRemoval,
  fetchRemovalAnswers,
  requestControllerRemoval,
  supportsRemoteRemoval,
} from "../../lib/controllerRemoval";
import { listAccessibleDevicesInPlant } from "../../lib/devices";
import {
  fetchPlantDeviceCredentials,
  parseControllerConfig,
  parsePiHostInfo,
} from "../../lib/edgeController";
import { deleteMyPlant, type Plant } from "../../lib/plants";
import { parsePlantTag } from "../../lib/plantTags";
import { plantControllerIds } from "../../lib/plcTags";
import { listPlantRoster } from "../../lib/sharing";
import { useDialogFit } from "../../lib/useDialogFit";
import "./ControllerSpecModal.css";
import { ONLINE_MS } from "./dashboardMetrics";
import "./DeletePlantDialog.css";

const POLL_MS = 1500;
/** The agent syncs every few seconds; after this a controller counts as not answering. */
const ANSWER_TIMEOUT_MS = 45_000;

type Controller = {
  deviceId: string;
  plcId: string;
  unit: string;
  version: string | null;
  /** Why Bioversee can't be removed from here; null when it can. */
  blocker: "offline" | "old" | null;
};

type Progress = "waiting" | "removing" | "failed" | "noAnswer";
/** asking: the removal requests are being sent; removing: waiting for the answers. */
type Phase = "loading" | "ready" | "asking" | "removing" | "stuck" | "deleting";
type Choice = "remove" | "website";

type Info = { units: number; people: number; controllers: Controller[] };

type DeletePlantDialogProps = {
  plant: Plant | null;
  onClose: () => void;
  /** The plant is gone (the parent picks another one and reloads). */
  onDeleted: (plantId: string) => void | Promise<void>;
};

function errorText(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (err && typeof err === "object" && "message" in err) {
    return String((err as { message: unknown }).message);
  }
  return String(err);
}

/**
 * Delete a plant with everything in it. When the plant has edge controllers,
 * the owner chooses: remove Bioversee from them first (they uninstall it, then
 * the plant is deleted), or delete on the website only.
 */
export default function DeletePlantDialog({
  plant,
  onClose,
  onDeleted,
}: DeletePlantDialogProps) {
  const { t } = useTranslation();
  const open = plant !== null;
  const fitRef = useDialogFit({ enabled: open });
  const [phase, setPhase] = useState<Phase>("loading");
  const [info, setInfo] = useState<Info | null>(null);
  const [choice, setChoice] = useState<Choice>("remove");
  const [progress, setProgress] = useState<Record<string, Progress>>({});
  const [failures, setFailures] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** Device id → id of the removal request sent to it. */
  const requestsRef = useRef<Record<string, string>>({});
  const onDeletedRef = useRef(onDeleted);
  onDeletedRef.current = onDeleted;
  const plantId = plant?.id ?? null;
  const ownerId = plant?.owner_id ?? null;

  useEffect(() => {
    if (!plantId) return;
    let active = true;
    setPhase("loading");
    setInfo(null);
    setProgress({});
    setFailures({});
    setError(null);
    setNotice(null);
    requestsRef.current = {};
    (async () => {
      try {
        const devices = await listAccessibleDevicesInPlant(plantId);
        const [creds, roster] = await Promise.all([
          fetchPlantDeviceCredentials(devices.map((d) => d.id)),
          listPlantRoster(plantId).catch(() => []),
        ]);
        if (!active) return;
        const ids = plantControllerIds(devices, creds);
        const controllers: Controller[] = devices
          .filter((d) => creds.some((c) => c.device_id === d.id))
          .map((d) => {
            const seen = creds
              .filter((c) => c.device_id === d.id && c.last_used_at)
              .map((c) => Date.parse(c.last_used_at!));
            const online = seen.some((ms) => Date.now() - ms < ONLINE_MS);
            const version = parsePiHostInfo(d.config).agent_version;
            return {
              deviceId: d.id,
              plcId:
                ids.byDevice.get(d.id)?.id ??
                parseControllerConfig(d.config).unit_id ??
                "PLC",
              unit: parsePlantTag(d.config)?.full || d.name,
              version,
              blocker: !online
                ? "offline"
                : supportsRemoteRemoval(version)
                  ? null
                  : "old",
            };
          });
        setInfo({
          units: devices.length,
          people: roster.filter((m) => m.user_id !== ownerId).length,
          controllers,
        });
        setChoice(controllers.some((c) => !c.blocker) ? "remove" : "website");
        setPhase("ready");
      } catch (err) {
        if (!active) return;
        setError(errorText(err));
        setPhase("ready");
      }
    })();
    return () => {
      active = false;
    };
  }, [plantId, ownerId]);

  const deletePlant = useCallback(async () => {
    if (!plantId) return;
    setPhase("deleting");
    setError(null);
    try {
      await deleteMyPlant(plantId);
      await onDeletedRef.current(plantId);
    } catch (err) {
      setError(errorText(err));
      setPhase("ready");
    }
  }, [plantId]);

  // Wait for the controllers to answer; all removing → delete the plant.
  useEffect(() => {
    if (phase !== "removing") return;
    let active = true;
    const startedAt = Date.now();
    const tick = async () => {
      let answers: Awaited<ReturnType<typeof fetchRemovalAnswers>> = {};
      try {
        answers = await fetchRemovalAnswers(requestsRef.current);
      } catch {
        // Try again on the next tick.
      }
      if (!active) return;
      const timedOut = Date.now() - startedAt > ANSWER_TIMEOUT_MS;
      const next: Record<string, Progress> = {};
      const failed: Record<string, string> = {};
      for (const id of Object.keys(requestsRef.current)) {
        const answer = answers[id];
        next[id] = answer
          ? answer.state
          : timedOut
            ? "noAnswer"
            : "waiting";
        if (answer?.state === "failed") failed[id] = answer.error ?? "";
      }
      setProgress(next);
      setFailures(failed);
      const states = Object.values(next);
      if (states.every((s) => s === "removing")) {
        active = false;
        void deletePlant();
      } else if (states.every((s) => s !== "waiting")) {
        active = false;
        setPhase("stuck");
      }
    };
    void tick();
    const timer = window.setInterval(() => {
      if (active) void tick();
    }, POLL_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [phase, deletePlant]);

  const busy =
    phase === "loading" ||
    phase === "asking" ||
    phase === "removing" ||
    phase === "deleting";

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, busy, onClose]);

  if (!plant) return null;

  const controllers = info?.controllers ?? [];
  const removable = controllers.filter((c) => !c.blocker);
  const removing = choice === "remove" && removable.length > 0;

  const start = async () => {
    if (!info || busy) return;
    setError(null);
    setNotice(null);
    if (!removing) {
      await deletePlant();
      return;
    }
    // Removal first; the plant is deleted once every controller answered.
    // Every request goes out before the answers are read, so one quick answer
    // can't delete the plant while another controller is still being asked.
    setPhase("asking");
    setProgress(Object.fromEntries(removable.map((c) => [c.deviceId, "waiting"])));
    setFailures({});
    requestsRef.current = {};
    try {
      for (const c of removable) {
        requestsRef.current[c.deviceId] = await requestControllerRemoval(c.deviceId);
      }
    } catch (err) {
      await takeBack(Object.keys(requestsRef.current));
      requestsRef.current = {};
      setProgress({});
      setError(errorText(err));
      setPhase("ready");
      return;
    }
    setPhase("removing");
  };

  /** Withdraw requests that weren't carried out, so the controllers keep Bioversee. */
  const takeBack = async (deviceIds: string[]) => {
    await Promise.all(
      deviceIds.map((id) => cancelControllerRemoval(id).catch(() => undefined)),
    );
  };

  /** Keep the plant: controllers that haven't started removing keep Bioversee. */
  const keepPlant = async () => {
    const started = Object.entries(progress)
      .filter(([, s]) => s === "removing")
      .map(([id]) => id);
    await takeBack(
      Object.keys(requestsRef.current).filter((id) => !started.includes(id)),
    );
    requestsRef.current = {};
    setProgress({});
    setPhase("ready");
    if (started.length > 0) {
      const names = controllers
        .filter((c) => started.includes(c.deviceId))
        .map((c) => c.plcId)
        .join(", ");
      setNotice(t("controlPanel.deletePlantKeptRemoved", { list: names }));
    }
  };

  const rowState = (c: Controller): { text: string; tone: string } => {
    const p = progress[c.deviceId];
    if (p === "waiting") return { text: t("controlPanel.deletePlantWaiting"), tone: "" };
    if (p === "removing") return { text: `✓ ${t("controlPanel.deletePlantRemoving")}`, tone: "is-ok" };
    if (p === "failed") {
      return {
        text: t("controlPanel.deletePlantFailed", {
          error: failures[c.deviceId] || t("controlPanel.deletePlantNoAnswer"),
        }),
        tone: "is-bad",
      };
    }
    if (p === "noAnswer") return { text: t("controlPanel.deletePlantNoAnswer"), tone: "is-bad" };
    const version = c.version || t("controlPanel.deletePlantVersionUnknown");
    if (c.blocker === "offline") return { text: t("controlPanel.deletePlantOffline"), tone: "is-warn" };
    if (c.blocker === "old") return { text: t("controlPanel.deletePlantOld", { version }), tone: "is-warn" };
    return { text: t("controlPanel.deletePlantOnline", { version }), tone: "is-ok" };
  };

  const close = () => {
    if (!busy) onClose();
  };

  return createPortal(
    <div className="ctrl-modal" role="presentation">
      <button
        type="button"
        className="ctrl-modal__backdrop bv-backdrop"
        aria-label={t("common.close")}
        onClick={close}
      />
      <div
        ref={fitRef}
        className="ctrl-modal__dialog bv-dialog plant-del"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="plant-del-title"
      >
        <div className="ctrl-modal__head">
          <div className="ctrl-modal__head-left">
            <div>
              <p className="ctrl-modal__eyebrow">{t("controlPanel.deletePlant")}</p>
              <h2 id="plant-del-title" className="ctrl-modal__title">
                {t("controlPanel.deletePlantTitle", { name: plant.name })}
              </h2>
            </div>
          </div>
          <button
            type="button"
            className="ctrl-modal__close"
            aria-label={t("common.close")}
            disabled={busy}
            onClick={close}
          >
            ×
          </button>
        </div>

        <div className="plant-del__body">
          {phase === "loading" ? (
            <p className="plant-del__lead">{t("common.loading")}</p>
          ) : info ? (
            <section className="ctrl-modal__card">
              <p className="plant-del__lead">
                {info.units > 0
                  ? t("controlPanel.deletePlantWhat", { count: info.units })
                  : t("controlPanel.deletePlantEmpty")}
                {info.people > 0
                  ? ` ${t("controlPanel.deletePlantPeople", { count: info.people })}`
                  : ""}
              </p>
              <p className="plant-del__undo">{t("controlPanel.deletePlantUndo")}</p>
            </section>
          ) : null}

          {controllers.length > 0 ? (
            <section className="ctrl-modal__card">
              <span className="ctrl-modal__label">
                {t("controlPanel.deletePlantControllers")}
              </span>
              <ul className="plant-del__list">
                {controllers.map((c) => {
                  const state = rowState(c);
                  return (
                    <li key={c.deviceId} className="plant-del__row">
                      <span className="plant-del__tag">{c.plcId}</span>
                      <span className="plant-del__unit">{c.unit}</span>
                      <span className={`plant-del__state ${state.tone}`}>{state.text}</span>
                    </li>
                  );
                })}
              </ul>
              <div className="plant-del__choices" role="radiogroup">
                <label
                  className={`plant-del__choice${choice === "remove" ? " is-on" : ""}${
                    removable.length === 0 ? " is-disabled" : ""
                  }`}
                >
                  <input
                    type="radio"
                    name="plant-del-choice"
                    checked={choice === "remove"}
                    disabled={busy || phase === "stuck" || removable.length === 0}
                    onChange={() => setChoice("remove")}
                  />
                  <strong>{t("controlPanel.deletePlantRemove")}</strong>
                  <span>
                    {removable.length === 0
                      ? t("controlPanel.deletePlantNoneRemovable")
                      : t("controlPanel.deletePlantRemoveHint")}
                  </span>
                </label>
                <label className={`plant-del__choice${choice === "website" ? " is-on" : ""}`}>
                  <input
                    type="radio"
                    name="plant-del-choice"
                    checked={choice === "website"}
                    disabled={busy || phase === "stuck"}
                    onChange={() => setChoice("website")}
                  />
                  <strong>{t("controlPanel.deletePlantWebOnly")}</strong>
                  <span>{t("controlPanel.deletePlantWebOnlyHint")}</span>
                </label>
              </div>
              {phase === "stuck" ? (
                <p className="plant-del__stuck" role="status">
                  {t("controlPanel.deletePlantStuck")}
                </p>
              ) : null}
            </section>
          ) : null}
        </div>

        <div className="ctrl-modal__foot">
          <div className="ctrl-modal__foot-meta">
            {error ? <p className="ctrl-modal__error">{error}</p> : null}
            {!error && notice ? <p className="ctrl-modal__ok">{notice}</p> : null}
          </div>
          <div className="ctrl-modal__foot-actions">
            {phase === "stuck" ? (
              <>
                <button type="button" className="ctrl-modal__cancel" onClick={() => void keepPlant()}>
                  {t("common.cancel")}
                </button>
                <button type="button" className="plant-del__danger" onClick={() => void deletePlant()}>
                  {t("controlPanel.deletePlantWebOnly")}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  className="ctrl-modal__cancel"
                  disabled={phase === "deleting" || phase === "loading" || phase === "asking"}
                  onClick={() => (phase === "removing" ? void keepPlant() : onClose())}
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="button"
                  className="plant-del__danger"
                  disabled={busy || !info}
                  onClick={() => void start()}
                >
                  {phase === "deleting"
                    ? t("controlPanel.deletePlantDeleting")
                    : phase === "asking" || phase === "removing"
                      ? t("controlPanel.deletePlantWaiting")
                      : removing
                        ? t("controlPanel.deletePlantConfirmRemove")
                        : t("controlPanel.deletePlantConfirm")}
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
