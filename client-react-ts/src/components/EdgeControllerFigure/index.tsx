import { useTranslation } from "react-i18next";
import plcOnRail from "./plc-on-rail.webp";
import "./EdgeControllerFigure.css";

/** The Revolution Pi stack as the wiring guide draws it. */
function EdgeControllerFigure() {
  const { t } = useTranslation();
  return (
    <figure className="edge-fig">
      <img
        className="edge-fig__drawing"
        src={plcOnRail}
        alt={t("about.edgeFigLabel")}
        width={798}
        height={1101}
      />
    </figure>
  );
}

export default EdgeControllerFigure;
