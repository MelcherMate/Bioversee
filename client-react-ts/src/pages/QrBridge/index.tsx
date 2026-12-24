import { useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import { buildNativeAppQrUrl, type QrDeepLinkTarget } from "../../lib/qrCode";
import { APP_HOME_PATH } from "../../lib/sharing";

function isIosBrowser(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1)
  );
}

/**
 * Universal HTTPS bridge for physical equipment & PLC cabinet QR labels (`/qr`).
 * When scanned with the native iPhone Camera app, launches `com.bioversee.app://open`
 * straight into Unit Controls or I/O Loop Check, with a clean web dashboard fallback.
 */
export default function QrBridge() {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();

  const deviceId = (
    searchParams.get("d") ??
    searchParams.get("device") ??
    ""
  ).trim();
  const rawTarget = (
    searchParams.get("t") ??
    searchParams.get("target") ??
    "controls"
  )
    .trim()
    .toLowerCase();
  const target: QrDeepLinkTarget =
    rawTarget === "loopcheck" || rawTarget === "loop" ? "loopcheck" : "controls";

  const appHref = useMemo(() => {
    if (!deviceId) return null;
    return buildNativeAppQrUrl(deviceId, target);
  }, [deviceId, target]);

  const webFallbackPath = useMemo(() => {
    if (!deviceId) return APP_HOME_PATH;
    return `${APP_HOME_PATH}?qrDevice=${encodeURIComponent(deviceId)}&qrTarget=${target}`;
  }, [deviceId, target]);

  useEffect(() => {
    if (!appHref || !isIosBrowser()) return;
    const timer = window.setTimeout(() => {
      window.location.href = appHref;
    }, 120);
    return () => window.clearTimeout(timer);
  }, [appHref]);

  return (
    <div
      style={{
        minHeight: "100dvh",
        display: "grid",
        placeItems: "center",
        padding: 24,
        background: "var(--bv-surface, #f5f6f8)",
        color: "var(--bv-text, #111315)",
        textAlign: "center",
      }}
    >
      <div
        style={{
          maxWidth: 400,
          width: "100%",
          padding: "28px 24px",
          borderRadius: 20,
          background: "var(--bv-card, #ffffff)",
          border: "1px solid var(--bv-border, rgba(17,19,21,0.09))",
          boxShadow: "0 18px 44px rgba(15, 23, 42, 0.08)",
        }}
      >
        <p
          style={{
            margin: "0 0 8px",
            fontSize: 11,
            fontWeight: 700,
            letterSpacing: "0.1em",
            textTransform: "uppercase",
            color: "var(--bv-text-tertiary, #6b7280)",
          }}
        >
          Bioversee Field Tag
        </p>
        <h1 style={{ margin: "0 0 10px", fontSize: 22, fontWeight: 650 }}>
          {target === "loopcheck"
            ? t("qrBridge.titleLoopCheck")
            : t("qrBridge.titleControls")}
        </h1>
        <p
          style={{
            margin: "0 0 20px",
            color: "var(--bv-text-secondary, #4b5563)",
            fontSize: 14,
            lineHeight: 1.5,
          }}
        >
          {appHref ? t("qrBridge.body") : t("qrBridge.missing")}
        </p>

        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {appHref ? (
            <a
              href={appHref}
              style={{
                display: "inline-block",
                padding: "12px 16px",
                borderRadius: 12,
                background: "var(--bv-cta, #111315)",
                color: "#fff",
                fontWeight: 600,
                fontSize: 14,
                textDecoration: "none",
              }}
            >
              {t("qrBridge.openIosApp")}
            </a>
          ) : null}

          <Link
            to={webFallbackPath}
            style={{
              display: "inline-block",
              padding: "11px 16px",
              borderRadius: 12,
              background: "var(--bv-surface, #f3f4f6)",
              color: "var(--bv-text, #111315)",
              border: "1px solid var(--bv-border, rgba(17,19,21,0.1))",
              fontWeight: 600,
              fontSize: 13.5,
              textDecoration: "none",
            }}
          >
            {t("qrBridge.openWeb")}
          </Link>
        </div>
      </div>
    </div>
  );
}
