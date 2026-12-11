import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  canAdminDevice,
  listAccessibleDevices,
  type AccessibleDevice,
} from "../../lib/devices";
import { CONTROLLER_PLATFORM_BY_ID } from "../../lib/edgeController";
import {
  buildWiringPlan,
  cloudPlanSignature,
  collectPlanSignals,
  defaultPlanModules,
  ELECTRICAL_CLASSES,
  isSignalWired,
  PLAN_PLATFORMS,
  PLAN_REVPI_MODULES,
  planToCloud,
  planToCsv,
  type CloudPlan,
  type PlanModuleType,
  type PlanPlatform,
  type PlanSignal,
  type PlantIoReport,
} from "../../lib/plcWiringPlan";
import {
  fetchCloudPlan,
  fetchPlantIoReport,
  isMissingPlanStorage,
  publishCloudPlan,
  requestOutputTest,
} from "../../lib/plantWiringCloud";
import { listMyPlants, type Plant } from "../../lib/plants";

type StoredPlan = {
  platform: PlanPlatform;
  /** Owned RevPi modules, by type. */
  moduleCounts: Partial<Record<PlanModuleType, number>>;
  feedback: string[];
  disabled: string[];
  analogTemp: string[];
  assignments: Record<string, string>;
};

const STORAGE_PREFIX = "bv.wiringPlan.v1.";
const MODULE_NAMES: Record<string, string> = {
  revpi_dio: "RevPi DIO",
  revpi_di: "RevPi DI",
  revpi_do: "RevPi DO",
  revpi_aio: "RevPi AIO",
  revpi_mio: "RevPi MIO",
};

function countsFor(platform: PlanPlatform): StoredPlan["moduleCounts"] {
  const counts: StoredPlan["moduleCounts"] = {};
  for (const m of defaultPlanModules(platform)) {
    counts[m] = (counts[m] ?? 0) + 1;
  }
  return counts;
}

function emptyPlan(): StoredPlan {
  return {
    platform: "revpi_connect",
    moduleCounts: countsFor("revpi_connect"),
    feedback: [],
    disabled: [],
    analogTemp: [],
    assignments: {},
  };
}

function loadStored(plantId: string): StoredPlan {
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + plantId);
    if (!raw) return emptyPlan();
    const o = JSON.parse(raw) as Partial<StoredPlan>;
    const base = emptyPlan();
    const platform = PLAN_PLATFORMS.includes(o.platform as PlanPlatform)
      ? (o.platform as PlanPlatform)
      : base.platform;
    return {
      platform,
      moduleCounts:
        o.moduleCounts && typeof o.moduleCounts === "object"
          ? o.moduleCounts
          : countsFor(platform),
      feedback: Array.isArray(o.feedback) ? o.feedback.map(String) : [],
      disabled: Array.isArray(o.disabled) ? o.disabled.map(String) : [],
      analogTemp: Array.isArray(o.analogTemp) ? o.analogTemp.map(String) : [],
      assignments:
        o.assignments && typeof o.assignments === "object"
          ? (o.assignments as Record<string, string>)
          : {},
    };
  } catch {
    return emptyPlan();
  }
}

function toggle(list: string[], id: string, on: boolean): string[] {
  const next = list.filter((x) => x !== id);
  return on ? [...next, id] : next;
}

function WiringPlan() {
  const { t } = useTranslation();
  const [plants, setPlants] = useState<Plant[]>([]);
  const [devices, setDevices] = useState<AccessibleDevice[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [plantId, setPlantId] = useState("");
  const [stored, setStored] = useState<StoredPlan>(emptyPlan);
  const [anchorId, setAnchorId] = useState("");
  const [cloud, setCloud] = useState<CloudPlan | null>(null);
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [report, setReport] = useState<PlantIoReport | null>(null);
  const [testedSymbol, setTestedSymbol] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([listMyPlants(), listAccessibleDevices()])
      .then(([plantList, deviceList]) => {
        if (!active) return;
        setPlants(plantList);
        setDevices(deviceList);
      })
      .catch(() => {
        // Signed-out visitors see the empty state.
      })
      .finally(() => {
        if (active) setLoaded(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const signalsByPlant = useMemo(() => {
    const byPlant = new Map<string, AccessibleDevice[]>();
    for (const d of devices) {
      const list = byPlant.get(d.plant_id) ?? [];
      list.push(d);
      byPlant.set(d.plant_id, list);
    }
    const out = new Map<string, PlanSignal[]>();
    for (const [id, list] of byPlant) {
      const signals = collectPlanSignals(list);
      if (signals.length > 0) out.set(id, signals);
    }
    return out;
  }, [devices]);

  const planPlants = useMemo(
    () => plants.filter((p) => signalsByPlant.has(p.id)),
    [plants, signalsByPlant]
  );

  useEffect(() => {
    if (plantId && signalsByPlant.has(plantId)) return;
    const first = planPlants[0];
    if (first) setPlantId(first.id);
  }, [plantId, planPlants, signalsByPlant]);

  useEffect(() => {
    if (plantId) setStored(loadStored(plantId));
  }, [plantId]);

  const signals = useMemo(
    () => signalsByPlant.get(plantId) ?? [],
    [signalsByPlant, plantId]
  );

  const moduleList = useMemo(() => {
    if (stored.platform === "raspberry_pi") return [];
    const list: PlanModuleType[] = [];
    for (const type of PLAN_REVPI_MODULES) {
      for (let i = 0; i < (stored.moduleCounts[type] ?? 0); i += 1) list.push(type);
    }
    return list;
  }, [stored.platform, stored.moduleCounts]);

  const includeFeedback = useMemo(() => new Set(stored.feedback), [stored.feedback]);
  const disabled = useMemo(() => new Set(stored.disabled), [stored.disabled]);
  const analogTemp = useMemo(() => new Set(stored.analogTemp), [stored.analogTemp]);

  const plan = useMemo(
    () =>
      buildWiringPlan({
        signals,
        platform: stored.platform,
        modules: moduleList,
        includeFeedback,
        disabled,
        analogTemperature: analogTemp,
        previous: stored.assignments,
      }),
    [
      signals,
      stored.platform,
      moduleList,
      includeFeedback,
      disabled,
      analogTemp,
      stored.assignments,
    ]
  );

  // Remember what has been assigned so wired channels never move.
  const assignmentsJson = JSON.stringify(plan.assignments);
  useEffect(() => {
    if (!plantId || signals.length === 0) return;
    if (assignmentsJson === JSON.stringify(stored.assignments)) return;
    setStored((prev) => ({ ...prev, assignments: JSON.parse(assignmentsJson) }));
  }, [assignmentsJson, plantId, signals.length, stored.assignments]);

  useEffect(() => {
    if (!plantId || signals.length === 0) return;
    try {
      window.localStorage.setItem(STORAGE_PREFIX + plantId, JSON.stringify(stored));
    } catch {
      // Storage may be unavailable (private mode); the plan still works.
    }
  }, [stored, plantId, signals.length]);

  // Devices a controller can be paired with (admin access, not pipe fittings).
  const anchorChoices = useMemo(
    () =>
      devices.filter(
        (d) =>
          d.plant_id === plantId &&
          d.type !== "pipe_fitting" &&
          canAdminDevice(d.role)
      ),
    [devices, plantId]
  );

  useEffect(() => {
    if (!plantId) return;
    let active = true;
    setCloud(null);
    setReport(null);
    setCloudError(null);
    fetchCloudPlan(plantId)
      .then((plan) => {
        if (!active) return;
        setCloud(plan);
        if (plan?.anchor_device_id) setAnchorId(plan.anchor_device_id);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setCloudError(
          isMissingPlanStorage(err) ? t("wiring.storageMissing") : null
        );
      });
    return () => {
      active = false;
    };
  }, [plantId, t]);

  useEffect(() => {
    if (anchorChoices.length === 0) return;
    if (anchorChoices.some((d) => d.id === anchorId)) return;
    const paired =
      anchorChoices.find((d) => "controller" in d.config || "pi" in d.config) ??
      anchorChoices[0]!;
    setAnchorId(paired.id);
  }, [anchorChoices, anchorId]);

  // Poll what the controller reports while a plan is on the controller.
  useEffect(() => {
    if (!cloud || !anchorId) return;
    let active = true;
    const pull = () =>
      fetchPlantIoReport(anchorId)
        .then((r) => active && setReport(r))
        .catch(() => undefined);
    void pull();
    const timer = window.setInterval(pull, 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [cloud, anchorId]);

  const update = (patch: Partial<StoredPlan>) =>
    setStored((prev) => ({ ...prev, ...patch }));

  const setPlatform = (platform: PlanPlatform) =>
    // A different controller needs a fresh channel assignment.
    update({ platform, moduleCounts: countsFor(platform), assignments: {} });

  const feedbackSignals = signals.filter((s) => s.feedback);
  const leftOut = plan.skipped.filter((s) => !s.feedback);
  const rowBySignal = new Map(plan.rows.map((r) => [r.signal.id, r]));

  const downloadCsv = () => {
    const blob = new Blob([planToCsv(plan)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `wiring-plan-${stored.platform}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const plantName = plants.find((p) => p.id === plantId)?.name ?? "";

  const sendPlan = async (active: boolean) => {
    if (!plantId || !anchorId || cloudBusy) return;
    setCloudBusy(true);
    setCloudError(null);
    try {
      const next = planToCloud(plan, anchorId, active);
      await publishCloudPlan(plantId, next);
      setCloud(next);
    } catch (err) {
      setCloudError(
        isMissingPlanStorage(err)
          ? t("wiring.storageMissing")
          : err instanceof Error
            ? err.message
            : String(err)
      );
    } finally {
      setCloudBusy(false);
    }
  };

  const currentCloud = useMemo(
    () => (anchorId ? planToCloud(plan, anchorId, false) : null),
    [plan, anchorId]
  );
  const planChanged =
    cloud !== null &&
    currentCloud !== null &&
    (cloudPlanSignature(cloud.rows) !== cloudPlanSignature(currentCloud.rows) ||
      cloud.anchor_device_id !== anchorId ||
      cloud.platform !== stored.platform);

  const reportAgeS = report?.at
    ? (Date.now() - new Date(report.at).getTime()) / 1000
    : null;
  const online = reportAgeS !== null && reportAgeS < 30;

  const runTest = async (symbol: string, cls: string) => {
    if (!anchorId) return;
    setTestedSymbol(symbol);
    try {
      await requestOutputTest(anchorId, symbol, cls === "do" ? true : 50);
    } catch {
      // The report below shows whether the controller picked it up.
    }
    window.setTimeout(() => setTestedSymbol(null), 6000);
  };

  const formatValue = (v: boolean | number | null | undefined) =>
    v === null || v === undefined
      ? "–"
      : typeof v === "boolean"
        ? v
          ? t("common.on")
          : t("common.off")
        : String(Math.round(v * 10) / 10);

  return (
    <section className="pi-setup__plan" aria-labelledby="wiring-plan-title">
      <h2 id="wiring-plan-title" className="pi-setup__panel-title">
        {t("wiring.title")}
      </h2>
      <p className="pi-setup__panel-lede">{t("wiring.lede")}</p>

      {!loaded ? null : planPlants.length === 0 ? (
        <p className="pi-setup__plan-empty">
          {plants.length === 0 ? t("wiring.noPlants") : t("wiring.noSignals")}
        </p>
      ) : (
        <>
          <div className="pi-setup__plan-controls">
            <label className="pi-setup__plan-field">
              <span>{t("wiring.plant")}</span>
              <select
                className="pi-setup__select"
                value={plantId}
                onChange={(e) => setPlantId(e.target.value)}
              >
                {planPlants.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="pi-setup__plan-field">
              <span>{t("wiring.controller")}</span>
              <select
                className="pi-setup__select"
                value={stored.platform}
                onChange={(e) => setPlatform(e.target.value as PlanPlatform)}
              >
                {PLAN_PLATFORMS.map((p) => (
                  <option key={p} value={p}>
                    {CONTROLLER_PLATFORM_BY_ID[p].label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {stored.platform !== "raspberry_pi" ? (
            <div className="pi-setup__plan-modules">
              <span className="pi-setup__plan-label">{t("wiring.modules")}</span>
              {PLAN_REVPI_MODULES.map((type) => (
                <label key={type} className="pi-setup__plan-count">
                  <span>{MODULE_NAMES[type]}</span>
                  <select
                    value={stored.moduleCounts[type] ?? 0}
                    onChange={(e) =>
                      update({
                        moduleCounts: {
                          ...stored.moduleCounts,
                          [type]: Number(e.target.value),
                        },
                      })
                    }
                  >
                    {[0, 1, 2, 3, 4].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          ) : null}

          <div className="pi-setup__plan-summary">
            <span className="pi-setup__plan-label">{t("wiring.summary")}</span>
            {ELECTRICAL_CLASSES.map((cls) => (
              <span key={cls} className="pi-setup__plan-pill" data-class={cls}>
                <strong>{plan.counts[cls]}</strong> {t(`wiring.class.${cls}`)}
              </span>
            ))}
          </div>

          {plan.warnings.map((w) => (
            <p key={w} className="pi-setup__plan-warn">
              {t(w)}
            </p>
          ))}

          <p className="pi-setup__plan-note">{t("wiring.stable")}</p>

          <h3 className="pi-setup__plan-print-title">
            {plantName} · {CONTROLLER_PLATFORM_BY_ID[stored.platform].label}
          </h3>

          {plan.modules.map((mod) => (
            <div key={mod.key} className="pi-setup__plan-module">
              <div className="pi-setup__plan-module-head">
                <strong>{mod.label}</strong>
                {mod.address ? (
                  <span className="pi-setup__plan-tag">
                    {t("wiring.address")} {mod.address}
                  </span>
                ) : null}
                {mod.extra ? (
                  <span className="pi-setup__plan-tag pi-setup__plan-tag--add">
                    {t("wiring.addModule")}
                  </span>
                ) : null}
              </div>
              {mod.rows.length === 0 ? null : (
                <table className="pi-setup__plan-table">
                  <thead>
                    <tr>
                      <th>{t("wiring.terminal")}</th>
                      <th>{t("wiring.unit")}</th>
                      <th>{t("wiring.signal")}</th>
                      <th>{t("wiring.type")}</th>
                      <th>{t("wiring.symbol")}</th>
                      <th className="pi-setup__plan-noprint" />
                    </tr>
                  </thead>
                  <tbody>
                    {mod.rows.map((row) => (
                      <tr key={row.signal.id}>
                        <td className="pi-setup__plan-mono">{row.terminal}</td>
                        <td className="pi-setup__plan-mono">{row.signal.tag}</td>
                        <td>{t(row.signal.labelKey)}</td>
                        <td>
                          <span
                            className="pi-setup__plan-pill pi-setup__plan-pill--small"
                            data-class={row.cls}
                          >
                            {row.cls.toUpperCase()}
                          </span>
                        </td>
                        <td className="pi-setup__plan-mono">{row.signal.symbol}</td>
                        <td className="pi-setup__plan-noprint pi-setup__plan-actions">
                          {row.signal.cls === "rtd" ? (
                            <label className="pi-setup__plan-inline">
                              <input
                                type="checkbox"
                                checked={analogTemp.has(row.signal.id)}
                                onChange={(e) =>
                                  update({
                                    analogTemp: toggle(
                                      stored.analogTemp,
                                      row.signal.id,
                                      e.target.checked
                                    ),
                                  })
                                }
                              />
                              {t("wiring.analogTemp")}
                            </label>
                          ) : null}
                          {!row.signal.feedback ? (
                            <label className="pi-setup__plan-inline">
                              <input
                                type="checkbox"
                                checked
                                onChange={() =>
                                  update({
                                    disabled: toggle(
                                      stored.disabled,
                                      row.signal.id,
                                      true
                                    ),
                                  })
                                }
                              />
                              {t("wiring.wired")}
                            </label>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          ))}

          {feedbackSignals.length > 0 ? (
            <div className="pi-setup__plan-module pi-setup__plan-noprint">
              <div className="pi-setup__plan-module-head">
                <strong>{t("wiring.optional")}</strong>
                <span className="pi-setup__plan-hint">{t("wiring.optionalHint")}</span>
              </div>
              <ul className="pi-setup__plan-list">
                {feedbackSignals.map((s) => {
                  const wired = isSignalWired(s, { includeFeedback, disabled });
                  const row = rowBySignal.get(s.id);
                  return (
                    <li key={s.id}>
                      <label className="pi-setup__plan-inline">
                        <input
                          type="checkbox"
                          checked={wired}
                          onChange={(e) =>
                            update({
                              feedback: toggle(
                                stored.feedback,
                                s.id,
                                e.target.checked
                              ),
                            })
                          }
                        />
                        <span className="pi-setup__plan-mono">{s.tag}</span>
                        {t(s.labelKey)}
                      </label>
                      {row ? (
                        <span className="pi-setup__plan-hint">
                          {row.moduleLabel} · {row.terminal}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          {leftOut.length > 0 ? (
            <div className="pi-setup__plan-module pi-setup__plan-noprint">
              <div className="pi-setup__plan-module-head">
                <strong>{t("wiring.leftOut")}</strong>
              </div>
              <ul className="pi-setup__plan-list">
                {leftOut.map((s) => (
                  <li key={s.id}>
                    <label className="pi-setup__plan-inline">
                      <input
                        type="checkbox"
                        checked={false}
                        onChange={() =>
                          update({ disabled: toggle(stored.disabled, s.id, false) })
                        }
                      />
                      <span className="pi-setup__plan-mono">{s.tag}</span>
                      {t(s.labelKey)}
                    </label>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="pi-setup__plan-module">
            <div className="pi-setup__plan-module-head">
              <strong>{t("wiring.parts")}</strong>
            </div>
            <ul className="pi-setup__plan-list">
              {plan.parts.map((part) => (
                <li key={part.name}>
                  <span className="pi-setup__plan-qty">{part.qty}×</span> {part.name}
                  {part.add > 0 ? (
                    <span className="pi-setup__plan-tag pi-setup__plan-tag--add">
                      {t("wiring.partsAdd", { n: part.add })}
                    </span>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>

          <div className="pi-setup__plan-module pi-setup__plan-noprint">
            <div className="pi-setup__plan-module-head">
              <strong>{t("wiring.controllerTitle")}</strong>
            </div>
            <label className="pi-setup__plan-field">
              <span>{t("wiring.anchor")}</span>
              <select
                className="pi-setup__select"
                value={anchorId}
                onChange={(e) => setAnchorId(e.target.value)}
              >
                {anchorChoices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
            <p className="pi-setup__plan-hint">{t("wiring.anchorHint")}</p>
            <div className="pi-setup__actions">
              <button
                type="button"
                className="pi-setup__btn"
                disabled={cloudBusy || !anchorId}
                onClick={() => void sendPlan(cloud?.active ?? false)}
              >
                {t("wiring.send")}
              </button>
              <label className="pi-setup__plan-inline">
                <input
                  type="checkbox"
                  checked={cloud?.active ?? false}
                  disabled={cloudBusy || !cloud}
                  onChange={(e) => void sendPlan(e.target.checked)}
                />
                {t("wiring.active")}
              </label>
            </div>
            <p className="pi-setup__plan-hint">{t("wiring.activeHint")}</p>
            {planChanged ? (
              <p className="pi-setup__plan-warn">{t("wiring.changed")}</p>
            ) : null}
            {cloudError ? (
              <p className="pi-setup__plan-warn">{cloudError}</p>
            ) : null}
            <p className="pi-setup__plan-hint">
              {stored.platform === "raspberry_pi"
                ? t("wiring.hint.pi")
                : t("wiring.hint.revpi")}{" "}
              {t("wiring.scaleNote")}
            </p>
          </div>

          {cloud ? (
            <div className="pi-setup__plan-module pi-setup__plan-noprint">
              <div className="pi-setup__plan-module-head">
                <strong>{t("wiring.loopCheck")}</strong>
                <span
                  className={`pi-setup__plan-tag${online ? "" : " pi-setup__plan-tag--add"}`}
                >
                  {online ? t("wiring.online") : t("wiring.offline")}
                </span>
                {report?.simulated ? (
                  <span className="pi-setup__plan-tag">{t("wiring.simulated")}</span>
                ) : null}
              </div>
              {cloud.active ? null : (
                <p className="pi-setup__plan-hint">{t("wiring.loopInactive")}</p>
              )}
              <table className="pi-setup__plan-table">
                <thead>
                  <tr>
                    <th>{t("wiring.terminal")}</th>
                    <th>{t("wiring.unit")}</th>
                    <th>{t("wiring.signal")}</th>
                    <th>{t("wiring.command")}</th>
                    <th>{t("wiring.liveValue")}</th>
                    <th>{t("wiring.status")}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {plan.rows.map((row) => {
                    const st = report?.channels[row.signal.symbol];
                    const isOutput = row.cls === "do" || row.cls === "ao";
                    return (
                      <tr key={row.signal.id}>
                        <td className="pi-setup__plan-mono">{row.terminal}</td>
                        <td className="pi-setup__plan-mono">{row.signal.tag}</td>
                        <td>{t(row.signal.labelKey)}</td>
                        <td className="pi-setup__plan-mono">
                          {isOutput ? formatValue(st?.o) : ""}
                        </td>
                        <td className="pi-setup__plan-mono">{formatValue(st?.v)}</td>
                        <td>
                          {st?.ok === true
                            ? "✓"
                            : st?.ok === false
                              ? t("wiring.check")
                              : "–"}
                          {st?.n ? ` (${st.n})` : ""}
                        </td>
                        <td>
                          {isOutput ? (
                            <button
                              type="button"
                              className="pi-setup__plan-test"
                              disabled={!cloud.active || !online || testedSymbol !== null}
                              title={t("wiring.testHint")}
                              onClick={() => void runTest(row.signal.symbol, row.cls)}
                            >
                              {testedSymbol === row.signal.symbol
                                ? "…"
                                : t("wiring.test")}
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : null}

          <div className="pi-setup__actions pi-setup__plan-noprint">
            <button
              type="button"
              className="pi-setup__btn"
              onClick={() => window.print()}
            >
              {t("wiring.print")}
            </button>
            <button
              type="button"
              className="pi-setup__btn pi-setup__btn--ghost"
              onClick={downloadCsv}
            >
              {t("wiring.csv")}
            </button>
            <button
              type="button"
              className="pi-setup__btn pi-setup__btn--ghost"
              onClick={() => update({ assignments: {} })}
            >
              {t("wiring.reset")}
            </button>
          </div>
          <p className="pi-setup__plan-hint pi-setup__plan-noprint">
            {t("wiring.saved")} {t("wiring.externalPlc")}
          </p>
        </>
      )}
    </section>
  );
}

export default WiringPlan;
