import { useTranslation } from "react-i18next";
import AiAgentIcon from "./AiAgentIcon";
import { AI_AGENT_PANEL_ID, AI_AGENT_TOGGLE_ID } from "./AiAgentPanel";
import "./AiAgentPanel.css";

type AiAgentToggleProps = {
  open: boolean;
  onToggle: () => void;
};

/** Header button that opens and closes the AI agent panel. */
export default function AiAgentToggle({ open, onToggle }: AiAgentToggleProps) {
  const { t } = useTranslation();
  const label = open ? t("aiAgent.close") : t("aiAgent.open");
  return (
    <button
      type="button"
      id={AI_AGENT_TOGGLE_ID}
      className={`cp-ai-toggle ${open ? "is-active" : ""}`}
      aria-expanded={open}
      aria-controls={AI_AGENT_PANEL_ID}
      aria-label={label}
      title={label}
      onClick={onToggle}
    >
      <AiAgentIcon size={26} />
    </button>
  );
}
