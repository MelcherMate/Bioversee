import { type FormEvent, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  PIPE_FILL,
  PIPE_METAL,
} from "../../../components/pressure-vessel/pipe-style";
import {
  defaultReducerSpec,
  findPipeSize,
  formatReducerCallout,
  PIPE_STANDARD_LIST,
  pipeSizesForStandard,
  type PipeStandardId,
  type ReducerType,
} from "../../../lib/pipeStandards";
import "./ReducerSpecModal.css";
import { useDialogFit } from "../../../lib/useDialogFit";

export type ReducerSpecValue = {
  standard: PipeStandardId;
  largeSize: string;
  smallSize: string;
  reducerType: ReducerType;
};

type ReducerSpecModalProps = {
  open: boolean;
  initialSpec?: Partial<ReducerSpecValue>;
  mode?: "create" | "edit";
  onClose: () => void;
  onSave: (spec: ReducerSpecValue) => void;
};

export default function ReducerSpecModal({
  open,
  initialSpec,
  mode = "create",
  onClose,
  onSave,
}: ReducerSpecModalProps) {
  const { t } = useTranslation();
  const fitRef = useDialogFit({ enabled: open });
  const [standard, setStandard] = useState<PipeStandardId>("DIN");
  const [largeSize, setLargeSize] = useState("DN50");
  const [smallSize, setSmallSize] = useState("DN15");
  const [reducerType, setReducerType] = useState<ReducerType>("concentric");

  useEffect(() => {
    if (!open) return;
    const def = defaultReducerSpec(initialSpec?.standard ?? "DIN");
    setStandard(def.standard);
    setLargeSize(initialSpec?.largeSize ?? def.largeSize);
    setSmallSize(initialSpec?.smallSize ?? def.smallSize);
    setReducerType(initialSpec?.reducerType ?? def.reducerType);
  }, [open, initialSpec]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const sizes = pipeSizesForStandard(standard);
  const largeMeta = findPipeSize(standard, largeSize) ?? sizes[sizes.length - 1]!;
  const smallMeta = findPipeSize(standard, smallSize) ?? sizes[0]!;
  const validSmallSizes = sizes.filter((s) => s.odMm <= largeMeta.odMm);
  const callout = formatReducerCallout({ standard, largeSize, smallSize });

  const onStandardChange = (nextStd: PipeStandardId) => {
    const def = defaultReducerSpec(nextStd);
    setStandard(nextStd);
    setLargeSize(def.largeSize);
    setSmallSize(def.smallSize);
  };

  const onLargeChange = (nextLarge: string) => {
    setLargeSize(nextLarge);
    const nextLargeMeta = findPipeSize(standard, nextLarge);
    if (nextLargeMeta && smallMeta.odMm > nextLargeMeta.odMm) {
      const fallback = sizes.find((s) => s.odMm <= nextLargeMeta.odMm) ?? sizes[0]!;
      setSmallSize(fallback.size);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onSave({ standard, largeSize, smallSize, reducerType });
    onClose();
  };

  // Live SVG preview coordinates
  const cy = 54;
  const wide = largeMeta.drawOd;
  const thin = smallMeta.drawOd;
  const topY1 = cy - wide / 2;
  const botY1 = cy + wide / 2;
  const topY2 =
    reducerType === "eccentric" ? botY1 - thin : cy - thin / 2;
  const botY2 = reducerType === "eccentric" ? botY1 : cy + thin / 2;

  return createPortal(
    <div className="reducer-modal" role="presentation">
      <button
        type="button"
        className="reducer-modal__backdrop bv-backdrop"
        aria-label={t("common.close")}
        onClick={onClose}
      />
      <div
        className="reducer-modal__dialog bv-dialog"
        ref={fitRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("piping.nameReducer")}
      >
        <form onSubmit={handleSubmit}>
          <div className="reducer-modal__head">
            <div>
              <p className="reducer-modal__eyebrow">{t("reducerSpec.eyebrow")}</p>
              <h2 className="reducer-modal__title">{t("piping.nameReducer")}</h2>
            </div>
            <button
              type="button"
              className="reducer-modal__close"
              onClick={onClose}
              aria-label={t("common.close")}
            >
              ×
            </button>
          </div>

          <div className="reducer-modal__body">
            <div className="reducer-modal__preview">
              <svg width="144" height="108" viewBox="0 0 144 108" aria-hidden="true">
                {/* Wide stub */}
                <rect x="6" y={topY1 - 1.5} width="46" height={wide + 3} fill={PIPE_METAL.stroke} />
                <rect x="6" y={topY1} width="46" height={wide} fill={PIPE_FILL} />
                <rect x="6" y={cy - wide * 0.18} width="46" height={wide * 0.36} fill={PIPE_METAL.core} opacity={0.78} />

                {/* Tapered cone */}
                <polygon
                  points={`52,${topY1 - 1.5} 92,${topY2 - 1.5} 92,${botY2 + 1.5} 52,${botY1 + 1.5}`}
                  fill={PIPE_METAL.stroke}
                />
                <polygon
                  points={`52,${topY1} 92,${topY2} 92,${botY2} 52,${botY1}`}
                  fill={PIPE_FILL}
                />

                {/* Small stub */}
                <rect x="92" y={topY2 - 1.5} width="46" height={thin + 3} fill={PIPE_METAL.stroke} />
                <rect x="92" y={topY2} width="46" height={thin} fill={PIPE_FILL} />
                <rect
                  x="92"
                  y={(topY2 + botY2) / 2 - thin * 0.18}
                  width="46"
                  height={thin * 0.36}
                  fill={PIPE_METAL.core}
                  opacity={0.78}
                />

                {/* Weld collars */}
                <rect x="49" y={topY1 - 4} width="5" height={wide + 8} rx="1.5" fill={PIPE_METAL.flange} stroke={PIPE_METAL.stroke} strokeWidth="1.2" />
                <rect x="90" y={topY2 - 4} width="5" height={thin + 8} rx="1.5" fill={PIPE_METAL.flange} stroke={PIPE_METAL.stroke} strokeWidth="1.2" />
              </svg>
              <span className="reducer-modal__callout">{callout}</span>
              <span className="reducer-modal__od-note">
                Ø {largeMeta.odMm} → Ø {smallMeta.odMm} mm
              </span>
            </div>

            <div className="reducer-modal__controls">
              <div>
                <p className="reducer-modal__label">{t("reducerSpec.standard")}</p>
                <div className="reducer-modal__chips">
                  {PIPE_STANDARD_LIST.map((std) => (
                    <button
                      key={std.id}
                      type="button"
                      className={`reducer-modal__chip${standard === std.id ? " is-active" : ""}`}
                      onClick={() => onStandardChange(std.id)}
                    >
                      {std.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="reducer-modal__sizes">
                <label>
                  <span className="reducer-modal__label">{t("reducerSpec.largeEnd")}</span>
                  <select
                    className="reducer-modal__select"
                    value={largeSize}
                    onChange={(e) => onLargeChange(e.target.value)}
                  >
                    {sizes.map((opt) => (
                      <option key={opt.size} value={opt.size}>
                        {opt.size} (OD {opt.odMm} mm)
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className="reducer-modal__label">{t("reducerSpec.smallEnd")}</span>
                  <select
                    className="reducer-modal__select"
                    value={smallSize}
                    onChange={(e) => setSmallSize(e.target.value)}
                  >
                    {validSmallSizes.map((opt) => (
                      <option key={opt.size} value={opt.size}>
                        {opt.size} (OD {opt.odMm} mm)
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <div>
                <p className="reducer-modal__label">{t("reducerSpec.type")}</p>
                <div className="reducer-modal__chips">
                  <button
                    type="button"
                    className={`reducer-modal__chip${reducerType === "concentric" ? " is-active" : ""}`}
                    onClick={() => setReducerType("concentric")}
                  >
                    {t("reducerSpec.concentric")}
                  </button>
                  <button
                    type="button"
                    className={`reducer-modal__chip${reducerType === "eccentric" ? " is-active" : ""}`}
                    onClick={() => setReducerType("eccentric")}
                  >
                    {t("reducerSpec.eccentric")}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="reducer-modal__foot">
            <button
              type="button"
              className="reducer-modal__cancel"
              onClick={onClose}
            >
              {t("common.close")}
            </button>
            <button type="submit" className="reducer-modal__primary">
              {mode === "edit" ? t("common.save") : t("reducerSpec.place")}
            </button>
          </div>
        </form>
      </div>
    </div>,
    document.body
  );
}
