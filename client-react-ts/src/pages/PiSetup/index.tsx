import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import {
  canAdminDevice,
  listAccessibleDevices,
  type AccessibleDevice,
} from "../../lib/devices";
import { isInlineFittingDevice } from "../../lib/pipeFittings";
import { mintHeadlessPairingKey } from "../../lib/plcLive";
import WiringPlan from "./WiringPlan";
import "./PiSetup.css";

const SETUP_HREF = "/downloads/bioversee-pi-setup.sh";
const SETUP_FILENAME = "bioversee-pi-setup.sh";
const PAIR_LOGIN_CMD = "sudo /opt/bioversee-pi/.venv/bin/bioversee-pair login";

type SetupPath = "shell" | "desktop" | null;

function resolvePublicSetupOrigin(): string {
  const origin = window.location.origin;
  if (
    origin.includes("localhost") ||
    origin.includes("127.0.0.1") ||
    origin.includes("vercel.app")
  ) {
    return "https://www.bioversee.com";
  }
  return origin;
}

function PiSetup() {
  const { t } = useTranslation();
  const [path, setPath] = useState<SetupPath>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [downloaded, setDownloaded] = useState(false);

  const [adminDevices, setAdminDevices] = useState<AccessibleDevice[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState("");
  const [pairKey, setPairKey] = useState<string | null>(null);
  const [pairBusy, setPairBusy] = useState(false);
  const [pairError, setPairError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    listAccessibleDevices()
      .then((list) => {
        if (!active) return;
        const eligible = list.filter(
          (d) => !isInlineFittingDevice(d) && canAdminDevice(d.role),
        );
        setAdminDevices(eligible);
        if (eligible.length > 0) {
          setSelectedDeviceId((prev) => prev || eligible[0]!.id);
        }
      })
      .catch(() => {
        // Signed-out visitors still get the standard installer paths.
      });
    return () => {
      active = false;
    };
  }, []);

  const publicOrigin = useMemo(() => resolvePublicSetupOrigin(), []);

  const installCommand = useMemo(
    () => `curl -fsSL ${publicOrigin}${SETUP_HREF} | sudo bash`,
    [publicOrigin],
  );

  const headlessPairCommand = useMemo(
    () =>
      pairKey
        ? `curl -fsSL ${publicOrigin}${SETUP_HREF} | sudo bash -s -- --pair ${pairKey}`
        : "",
    [publicOrigin, pairKey],
  );

  const flashCopied = (id: string) => {
    setCopiedId(id);
    window.setTimeout(() => setCopiedId(null), 2500);
  };

  const copyToClipboard = async (
    text: string,
    elementId: string,
    copyId: string,
  ) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        throw new Error("clipboard unavailable");
      }
      flashCopied(copyId);
    } catch {
      const pre = document.getElementById(elementId);
      if (pre) {
        const range = document.createRange();
        range.selectNodeContents(pre);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
      }
      window.prompt(t("piSetup.copyFallback"), text);
    }
  };

  const triggerDownload = () => {
    const a = document.createElement("a");
    a.href = SETUP_HREF;
    a.download = SETUP_FILENAME;
    a.rel = "noopener";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setDownloaded(true);
    window.setTimeout(() => setDownloaded(false), 2500);
  };

  const handleMintHeadlessKey = async () => {
    if (!selectedDeviceId || pairBusy) return;
    setPairBusy(true);
    setPairError(null);
    try {
      const target = adminDevices.find((d) => d.id === selectedDeviceId);
      const minted = await mintHeadlessPairingKey(
        selectedDeviceId,
        target ? `${target.name} PLC` : "Headless PLC",
      );
      setPairKey(minted.api_key);
      const nextCmd = `curl -fsSL ${publicOrigin}${SETUP_HREF} | sudo bash -s -- --pair ${minted.api_key}`;
      await copyToClipboard(nextCmd, "pi-setup-pair-cmd", "pair");
    } catch (err) {
      setPairError(err instanceof Error ? err.message : String(err));
    } finally {
      setPairBusy(false);
    }
  };

  return (
    <div className="pi-setup" data-theme="light">
      <div className="pi-setup__shell">
        <header className="pi-setup__hero">
          <img
            className="pi-setup__logo"
            src="/assets/logo/d-mark-light.svg"
            alt="Bioversee"
            width={56}
            height={56}
          />
          <p className="pi-setup__kicker">{t("piSetup.kicker")}</p>
          <h1 className="pi-setup__title">{t("piSetup.title")}</h1>
          <p className="pi-setup__lede">{t("piSetup.lede")}</p>
        </header>

        {!path ? (
          <div className="pi-setup__chooser" role="list">
            <button
              type="button"
              className="pi-setup__option"
              role="listitem"
              onClick={() => setPath("shell")}
            >
              <span className="pi-setup__option-kicker">
                {t("piSetup.shellBadge")}
              </span>
              <span className="pi-setup__option-title">
                {t("piSetup.shellTitle")}
              </span>
              <span className="pi-setup__option-body">
                {t("piSetup.shellBody")}
              </span>
              <span className="pi-setup__option-cta">
                {t("piSetup.shellCta")}
              </span>
            </button>

            <button
              type="button"
              className="pi-setup__option"
              role="listitem"
              onClick={() => setPath("desktop")}
            >
              <span className="pi-setup__option-kicker">
                {t("piSetup.desktopBadge")}
              </span>
              <span className="pi-setup__option-title">
                {t("piSetup.desktopTitle")}
              </span>
              <span className="pi-setup__option-body">
                {t("piSetup.desktopBody")}
              </span>
              <span className="pi-setup__option-cta">
                {t("piSetup.desktopCta")}
              </span>
            </button>
          </div>
        ) : null}

        {path === "shell" ? (
          <section className="pi-setup__panel" aria-labelledby="pi-shell-title">
            <button
              type="button"
              className="pi-setup__back-path"
              onClick={() => setPath(null)}
            >
              {t("piSetup.backToOptions")}
            </button>
            <h2 id="pi-shell-title" className="pi-setup__panel-title">
              {t("piSetup.shellTitle")}
            </h2>
            <p className="pi-setup__panel-lede">{t("piSetup.shellPanelLede")}</p>

            <ol className="pi-setup__steps">
              <li>
                <strong>{t("piSetup.shellStep1Title")}</strong>
                <span>{t("piSetup.shellStep1Body")}</span>
              </li>
              <li>
                <strong>{t("piSetup.shellStep2Title")}</strong>
                <span>{t("piSetup.shellStep2Body")}</span>
              </li>
              <li>
                <strong>{t("piSetup.shellStep3Title")}</strong>
                <span>{t("piSetup.shellStep3Body")}</span>
              </li>
              <li>
                <strong>{t("piSetup.shellStep4Title")}</strong>
                <span>{t("piSetup.shellStep4Body")}</span>
              </li>
            </ol>

            <div className="pi-setup__cmd-block">
              <div className="pi-setup__cmd-label">
                {t("piSetup.installCommandLabel")}
              </div>
              <pre className="pi-setup__cmd" id="pi-setup-cmd" tabIndex={0}>
                {installCommand}
              </pre>
              <button
                type="button"
                className={`pi-setup__btn${copiedId === "install" ? " is-copied" : ""}`}
                onClick={() =>
                  void copyToClipboard(installCommand, "pi-setup-cmd", "install")
                }
              >
                {copiedId === "install"
                  ? t("piSetup.copied")
                  : t("piSetup.copyInstallCommand")}
              </button>
            </div>

            <div className="pi-setup__cmd-block">
              <div className="pi-setup__cmd-label">
                {t("piSetup.loginCommandLabel")}
              </div>
              <pre className="pi-setup__cmd" id="pi-setup-login-cmd" tabIndex={0}>
                {PAIR_LOGIN_CMD}
              </pre>
              <button
                type="button"
                className={`pi-setup__btn pi-setup__btn--ghost${copiedId === "login" ? " is-copied" : ""}`}
                onClick={() =>
                  void copyToClipboard(
                    PAIR_LOGIN_CMD,
                    "pi-setup-login-cmd",
                    "login",
                  )
                }
              >
                {copiedId === "login"
                  ? t("piSetup.copied")
                  : t("piSetup.copyLoginCommand")}
              </button>
            </div>

            {adminDevices.length > 0 ? (
              <div className="pi-setup__power">
                <h3 className="pi-setup__power-title">
                  {t("piSetup.powerTitle")}
                </h3>
                <p className="pi-setup__power-body">
                  {t("piSetup.powerBody")}
                </p>
                <div className="pi-setup__power-row">
                  <select
                    className="pi-setup__select"
                    value={selectedDeviceId}
                    onChange={(e) => {
                      setSelectedDeviceId(e.target.value);
                      setPairKey(null);
                    }}
                  >
                    {adminDevices.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.type.replace(/_/g, " ")})
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className={`pi-setup__pair-btn${copiedId === "pair" ? " is-copied" : ""}`}
                    disabled={pairBusy}
                    onClick={() => void handleMintHeadlessKey()}
                  >
                    {pairBusy
                      ? "…"
                      : copiedId === "pair"
                        ? t("piSetup.copied")
                        : t("piSetup.powerMintBtn")}
                  </button>
                </div>
                {pairError ? (
                  <p className="pi-setup__error">{pairError}</p>
                ) : null}
                {headlessPairCommand ? (
                  <pre
                    className="pi-setup__cmd pi-setup__cmd--pair"
                    id="pi-setup-pair-cmd"
                    tabIndex={0}
                  >
                    {headlessPairCommand}
                  </pre>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}

        {path === "desktop" ? (
          <section
            className="pi-setup__panel"
            aria-labelledby="pi-desktop-title"
          >
            <button
              type="button"
              className="pi-setup__back-path"
              onClick={() => setPath(null)}
            >
              {t("piSetup.backToOptions")}
            </button>
            <h2 id="pi-desktop-title" className="pi-setup__panel-title">
              {t("piSetup.desktopTitle")}
            </h2>
            <p className="pi-setup__panel-lede">
              {t("piSetup.desktopPanelLede")}
            </p>

            <ol className="pi-setup__steps">
              <li>
                <strong>{t("piSetup.desktopStep1Title")}</strong>
                <span>{t("piSetup.desktopStep1Body")}</span>
              </li>
              <li>
                <strong>{t("piSetup.desktopStep2Title")}</strong>
                <span>{t("piSetup.desktopStep2Body")}</span>
              </li>
              <li>
                <strong>{t("piSetup.desktopStep3Title")}</strong>
                <span>{t("piSetup.desktopStep3Body")}</span>
              </li>
              <li>
                <strong>{t("piSetup.desktopStep4Title")}</strong>
                <span>{t("piSetup.desktopStep4Body")}</span>
              </li>
            </ol>

            <div className="pi-setup__actions">
              <button
                type="button"
                className={`pi-setup__btn${downloaded ? " is-copied" : ""}`}
                onClick={triggerDownload}
              >
                {downloaded ? t("piSetup.downloaded") : t("piSetup.download")}
              </button>
              <button
                type="button"
                className={`pi-setup__btn pi-setup__btn--ghost${copiedId === "desktop-install" ? " is-copied" : ""}`}
                onClick={() =>
                  void copyToClipboard(
                    installCommand,
                    "pi-setup-desktop-cmd",
                    "desktop-install",
                  )
                }
              >
                {copiedId === "desktop-install"
                  ? t("piSetup.copied")
                  : t("piSetup.copyInstallCommand")}
              </button>
            </div>

            <pre
              className="pi-setup__cmd"
              id="pi-setup-desktop-cmd"
              tabIndex={0}
            >
              {installCommand}
            </pre>
          </section>
        ) : null}

        <WiringPlan />
        <footer className="pi-setup__footer">
          <p className="pi-setup__hint">{t("piSetup.hint")}</p>
          <p className="pi-setup__hint">{t("piSetup.hintFollowup")}</p>
          <Link className="pi-setup__back" to="/dashboard">
            {t("piSetup.back")}
          </Link>
        </footer>
      </div>
    </div>
  );
}

export default PiSetup;
