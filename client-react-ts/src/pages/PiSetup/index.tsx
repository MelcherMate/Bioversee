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
import "./PiSetup.css";

const SETUP_HREF = "/downloads/bioversee-pi-setup.sh";
const SETUP_FILENAME = "bioversee-pi-setup.sh";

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
  const [copied, setCopied] = useState(false);
  const [downloaded, setDownloaded] = useState(false);

  // Optional one-line headless PLC / SSH pairing for signed-in admins
  const [adminDevices, setAdminDevices] = useState<AccessibleDevice[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>("");
  const [pairKey, setPairKey] = useState<string | null>(null);
  const [pairBusy, setPairBusy] = useState(false);
  const [pairError, setPairError] = useState<string | null>(null);
  const [pairCopied, setPairCopied] = useState(false);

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
        // Signed-out visitors still get the standard installer
      });
    return () => {
      active = false;
    };
  }, []);

  const publicOrigin = useMemo(() => resolvePublicSetupOrigin(), []);

  const command = useMemo(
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

  const copyToClipboard = async (
    text: string,
    elementId: string,
    onDone: () => void,
  ) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        throw new Error("clipboard unavailable");
      }
      onDone();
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

  const copyCommand = () =>
    copyToClipboard(command, "pi-setup-cmd", () => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    });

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
      await copyToClipboard(nextCmd, "pi-setup-pair-cmd", () => {
        setPairCopied(true);
        window.setTimeout(() => setPairCopied(false), 2600);
      });
    } catch (err) {
      setPairError(err instanceof Error ? err.message : String(err));
    } finally {
      setPairBusy(false);
    }
  };

  return (
    <div className="pi-setup" data-theme="light">
      <div className="pi-setup__card">
        <img
          className="pi-setup__logo"
          src="/assets/logo/d-mark-light.svg"
          alt="Bioversee"
          width={64}
          height={64}
        />
        <p className="pi-setup__kicker">{t("piSetup.kicker")}</p>
        <h1 className="pi-setup__title">{t("piSetup.title")}</h1>
        <p className="pi-setup__lede">{t("piSetup.lede")}</p>

        <button
          type="button"
          className={`pi-setup__btn${downloaded ? " is-copied" : ""}`}
          onClick={triggerDownload}
        >
          {downloaded ? t("piSetup.downloaded") : t("piSetup.download")}
        </button>

        <button
          type="button"
          className={`pi-setup__btn pi-setup__btn--ghost${copied ? " is-copied" : ""}`}
          onClick={() => void copyCommand()}
        >
          {copied ? t("piSetup.copied") : t("piSetup.copyCommand")}
        </button>

        {adminDevices.length > 0 ? (
          <section className="pi-setup__headless">
            <h2 className="pi-setup__headless-title">
              {t("piSetup.headlessTitle")}
            </h2>
            <p className="pi-setup__headless-body">
              {t("piSetup.headlessBody")}
            </p>
            <div className="pi-setup__headless-row">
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
                className={`pi-setup__pair-btn${pairCopied ? " is-copied" : ""}`}
                disabled={pairBusy}
                onClick={() => void handleMintHeadlessKey()}
              >
                {pairBusy
                  ? "…"
                  : pairCopied
                    ? t("piSetup.copied")
                    : t("piSetup.headlessMintBtn")}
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
          </section>
        ) : null}

        <ol className="pi-setup__steps">
          <li>
            <strong>{t("piSetup.step1Title")}</strong>
            <span>{t("piSetup.step1Body")}</span>
          </li>
          <li>
            <strong>{t("piSetup.step2Title")}</strong>
            <span>{t("piSetup.step2Body")}</span>
          </li>
          <li>
            <strong>{t("piSetup.step3Title")}</strong>
            <span>{t("piSetup.step3Body")}</span>
          </li>
        </ol>

        <pre className="pi-setup__cmd" id="pi-setup-cmd" tabIndex={0}>
          {command}
        </pre>

        <p className="pi-setup__hint">{t("piSetup.hint")}</p>
        <Link className="pi-setup__back" to="/about">
          {t("piSetup.back")}
        </Link>
      </div>
    </div>
  );
}

export default PiSetup;
