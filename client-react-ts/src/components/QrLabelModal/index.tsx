import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { LOGO_MARK_SMALL } from "../BrandLogo/logoSvgs";
import {
  buildPhysicalQrUrl,
  downloadQrLabelsPdf,
  generateQrMatrix,
  printQrLabelsPdf,
  qrMatrixToSvgData,
  type QrDeepLinkTarget,
  type QrLabelItem,
  type QrSheetLabelsCopy,
} from "../../lib/qrCode";
import "./QrLabelModal.css";

type QrLabelModalProps = {
  open: boolean;
  items: QrLabelItem[];
  sheetStem?: string;
  onClose: () => void;
};

export default function QrLabelModal({
  open,
  items,
  sheetStem,
  onClose,
}: QrLabelModalProps) {
  const { t } = useTranslation();
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [targetOverride, setTargetOverride] =
    useState<QrDeepLinkTarget | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open) {
      setSelectedIndex(0);
      setTargetOverride(null);
      setCopied(false);
    }
  }, [open, items]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  const activeBase = items[selectedIndex] ?? items[0] ?? null;
  const activeTarget: QrDeepLinkTarget =
    targetOverride ?? activeBase?.target ?? "controls";

  const activeItem: QrLabelItem | null = useMemo(() => {
    if (!activeBase) return null;
    return { ...activeBase, target: activeTarget };
  }, [activeBase, activeTarget]);

  const qrData = useMemo(() => {
    if (!activeItem) return null;
    const url = buildPhysicalQrUrl(activeItem.deviceId, activeItem.target);
    const matrix = generateQrMatrix(url);
    const svg = qrMatrixToSvgData(matrix, 3);
    return { url, svg };
  }, [activeItem]);

  if (!open || !activeItem || !qrData) return null;

  const sheetCopy: Partial<QrSheetLabelsCopy> = {
    sheetTitle: t("qrLabel.pdfTitle"),
    sheetSubtitle: t("qrLabel.pdfSubtitle"),
    controlsBadge: t("qrLabel.badgeControls"),
    loopCheckBadge: t("qrLabel.badgeLoopCheck"),
    scanHintControls: t("qrLabel.scanControls"),
    scanHintLoopCheck: t("qrLabel.scanLoopCheck"),
  };

  const resolvedAllItems = items.map((it, idx) =>
    idx === selectedIndex ? activeItem : it
  );

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(qrData.url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard blocked in non-secure contexts
    }
  };

  return createPortal(
    <div className="qr-modal" role="presentation">
      <button
        type="button"
        className="qr-modal__backdrop bv-backdrop"
        aria-label={t("common.close")}
        onClick={onClose}
      />
      <div
        className="qr-modal__dialog bv-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={t("qrLabel.title")}
      >
        <header className="qr-modal__head">
          <div>
            <p className="qr-modal__eyebrow">{t("qrLabel.eyebrow")}</p>
            <h2 className="qr-modal__title">{t("qrLabel.title")}</h2>
          </div>
          <button
            type="button"
            className="qr-modal__close"
            aria-label={t("common.close")}
            onClick={onClose}
          >
            ×
          </button>
        </header>

        <div className="qr-modal__body">
          <p className="qr-modal__lede">{t("qrLabel.lede")}</p>

          {items.length > 1 ? (
            <div className="qr-modal__chips" role="tablist">
              {items.map((item, idx) => {
                const isSelected = idx === selectedIndex;
                return (
                  <button
                    key={`${item.deviceId}-${item.target}-${idx}`}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    className={`qr-modal__chip${isSelected ? " is-active" : ""}`}
                    onClick={() => {
                      setSelectedIndex(idx);
                      setTargetOverride(null);
                      setCopied(false);
                    }}
                  >
                    <span className="qr-modal__chip-tag">{item.tag}</span>
                    <span>
                      {item.target === "loopcheck"
                        ? t("qrLabel.targetLoopCheck")
                        : t("qrLabel.targetControls")}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}

          <div className="qr-modal__target-row">
            <span className="qr-modal__target-label">
              {t("qrLabel.destinationLabel")}
            </span>
            <div className="qr-modal__segmented" role="group">
              <button
                type="button"
                className={`qr-modal__seg-btn${
                  activeTarget === "controls" ? " is-active" : ""
                }`}
                onClick={() => setTargetOverride("controls")}
              >
                {t("qrLabel.targetControls")}
              </button>
              <button
                type="button"
                className={`qr-modal__seg-btn${
                  activeTarget === "loopcheck" ? " is-active" : ""
                }`}
                onClick={() => setTargetOverride("loopcheck")}
              >
                {t("qrLabel.targetLoopCheck")}
              </button>
            </div>
          </div>

          {/* Physical industrial sticker preview */}
          <div className="qr-sticker">
            <div className="qr-sticker__inner">
              <div className="qr-sticker__info">
                <span
                  className={`qr-sticker__badge${
                    activeTarget === "loopcheck" ? " is-loop" : ""
                  }`}
                >
                  {activeTarget === "loopcheck"
                    ? t("qrLabel.badgeLoopCheck")
                    : t("qrLabel.badgeControls")}
                </span>
                <div className="qr-sticker__tag">{activeItem.tag}</div>
                <div className="qr-sticker__name">{activeItem.title}</div>
                {activeItem.plantName || activeItem.subtitle ? (
                  <div className="qr-sticker__meta">
                    {[activeItem.plantName, activeItem.subtitle]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                ) : null}
                <div className="qr-sticker__hint">
                  {activeTarget === "loopcheck"
                    ? t("qrLabel.scanLoopCheck")
                    : t("qrLabel.scanControls")}
                </div>
              </div>

              <div className="qr-sticker__code">
                <svg
                  viewBox={`0 0 ${qrData.svg.viewBoxSize} ${qrData.svg.viewBoxSize}`}
                  shapeRendering="crispEdges"
                  role="img"
                  aria-label={`QR ${activeItem.tag}`}
                >
                  <rect
                    width={qrData.svg.viewBoxSize}
                    height={qrData.svg.viewBoxSize}
                    fill="#ffffff"
                  />
                  <path d={qrData.svg.path} fill="#111315" />
                </svg>
                <span
                  className="qr-sticker__logo"
                  aria-hidden
                  dangerouslySetInnerHTML={{ __html: LOGO_MARK_SMALL }}
                />
              </div>
            </div>
          </div>

          <div className="qr-modal__url-bar">
            <code className="qr-modal__url">{qrData.url}</code>
            <button
              type="button"
              className="qr-modal__copy-btn"
              onClick={() => void copyLink()}
            >
              {copied ? t("qrLabel.copied") : t("qrLabel.copyLink")}
            </button>
          </div>
        </div>

        <footer className="qr-modal__foot">
          <div className="qr-modal__foot-left">
            {items.length > 1 ? (
              <button
                type="button"
                className="qr-modal__btn"
                onClick={() =>
                  downloadQrLabelsPdf(
                    resolvedAllItems,
                    sheetStem ?? activeItem.tag,
                    sheetCopy
                  )
                }
              >
                {t("qrLabel.downloadAllPdf", { count: items.length })}
              </button>
            ) : null}
          </div>

          <div className="qr-modal__foot-actions">
            <button
              type="button"
              className="qr-modal__btn"
              onClick={() => printQrLabelsPdf([activeItem], sheetCopy)}
            >
              {t("qrLabel.printSingle")}
            </button>
            <button
              type="button"
              className="qr-modal__btn qr-modal__btn--primary"
              onClick={() =>
                downloadQrLabelsPdf(
                  [activeItem],
                  `${activeItem.tag}-${activeItem.target}`,
                  sheetCopy
                )
              }
            >
              {t("qrLabel.downloadSinglePdf")}
            </button>
          </div>
        </footer>
      </div>
    </div>,
    document.body
  );
}
