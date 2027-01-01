import { useTranslation } from "react-i18next";
import type { BioreactorPiping } from "../../lib/bioreactorGeometry";
import {
  PIPE_STANDARD_LIST,
  PIPE_STANDARDS,
  findPipeSize,
  pipeSizesForStandard,
  type PipeStandardId,
} from "../../lib/pipeStandards";
import "./ReactorPipingFields.css";

type ReactorPipingFieldsProps = {
  value: BioreactorPiping;
  onChange: (next: BioreactorPiping) => void;
  showPermeate?: boolean;
  isMembraneReactor?: boolean;
  disabled?: boolean;
  compact?: boolean;
  /** Own words for the three sizes (a clarifier: feed, sludge underflow, clarified effluent). */
  labels?: { inlet?: string; outlet?: string; permeate?: string };
};

export function ReactorPipingFields({
  value,
  onChange,
  showPermeate = false,
  isMembraneReactor = false,
  disabled = false,
  compact = false,
  labels,
}: ReactorPipingFieldsProps) {
  const { t } = useTranslation();
  const standard: PipeStandardId = value.standard ?? "DIN";
  const stdMeta = PIPE_STANDARDS[standard];
  const sizes = pipeSizesForStandard(standard);

  const resolvedInlet = findPipeSize(standard, value.inletSize)?.size ?? stdMeta.defaultSmall;
  const resolvedOutlet = findPipeSize(standard, value.outletSize)?.size ?? stdMeta.defaultLarge;
  const resolvedPermeate =
    findPipeSize(standard, value.permeateSize)?.size ?? stdMeta.defaultSmall;

  const handleStandardChange = (nextStd: PipeStandardId) => {
    const nextMeta = PIPE_STANDARDS[nextStd];
    onChange({
      ...value,
      standard: nextStd,
      inletSize: nextMeta.defaultSmall,
      outletSize: nextMeta.defaultLarge,
      ...(showPermeate ? { permeateSize: nextMeta.defaultSmall } : {}),
    });
  };

  const formatOption = (size: string, odMm: number) =>
    standard === "LAB" ? size : `${size} (${odMm} mm)`;

  return (
    <div className={`reactor-piping${compact ? " reactor-piping--compact" : ""}`}>
      <div className="reactor-piping__head">
        <span className="reactor-piping__title">{t("pipingSpec.title")}</span>
        <div
          className="reactor-piping__chips"
          role="group"
          aria-label={t("reducerSpec.standard")}
        >
          {PIPE_STANDARD_LIST.map((std) => (
            <button
              key={std.id}
              type="button"
              title={std.label}
              className={`reactor-piping__chip${standard === std.id ? " is-active" : ""}`}
              disabled={disabled}
              onClick={() => handleStandardChange(std.id)}
            >
              {std.shortLabel}
            </button>
          ))}
        </div>
      </div>

      <div
        className={`reactor-piping__grid${showPermeate ? " reactor-piping__grid--3" : ""}`}
      >
        <label className="reactor-piping__field">
          <span>{labels?.inlet ?? t("pipingSpec.inlet")}</span>
          <select
            className="reactor-piping__select"
            value={resolvedInlet}
            disabled={disabled}
            onChange={(e) => onChange({ ...value, standard, inletSize: e.target.value })}
          >
            {sizes.map((opt) => (
              <option key={opt.size} value={opt.size}>
                {formatOption(opt.size, opt.odMm)}
              </option>
            ))}
          </select>
        </label>

        <label className="reactor-piping__field">
          <span>
            {labels?.outlet ??
              (isMembraneReactor ? t("pipingSpec.retentate") : t("pipingSpec.outlet"))}
          </span>
          <select
            className="reactor-piping__select"
            value={resolvedOutlet}
            disabled={disabled}
            onChange={(e) => onChange({ ...value, standard, outletSize: e.target.value })}
          >
            {sizes.map((opt) => (
              <option key={opt.size} value={opt.size}>
                {formatOption(opt.size, opt.odMm)}
              </option>
            ))}
          </select>
        </label>

        {showPermeate ? (
          <label className="reactor-piping__field">
            <span>{labels?.permeate ?? t("pipingSpec.permeate")}</span>
            <select
              className="reactor-piping__select"
              value={resolvedPermeate}
              disabled={disabled}
              onChange={(e) =>
                onChange({ ...value, standard, permeateSize: e.target.value })
              }
            >
              {sizes.map((opt) => (
                <option key={opt.size} value={opt.size}>
                  {formatOption(opt.size, opt.odMm)}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>
    </div>
  );
}

export default ReactorPipingFields;
