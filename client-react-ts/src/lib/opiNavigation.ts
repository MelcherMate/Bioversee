/**
 * Client-side navigation & spotlight bus for Opi.
 *
 * When Opi calls `navigate_ui`, the edge function validates plant/device access
 * and streams `{ type: "navigate", action }`. `dispatchOpiNavigation(action)`
 * coordinates view switches, tab changes, modal/wizard openings and spotlight
 * highlighting across Navbar, ControlPanel, Overview, PlcWizard and Plant View.
 */

export type UiDestination =
  | "app_settings"
  | "notifications"
  | "account_menu"
  | "plants_sidebar"
  | "plant_team"
  | "guided_tour"
  | "dashboard_summary"
  | "dashboard_process"
  | "dashboard_controllers"
  | "plc_wizard"
  | "plc_service"
  | "plc_terminal"
  | "qr_labels"
  | "dashboard_alarms"
  | "plant_view"
  | "unit_controls"
  | "unit_charts"
  | "unit_settings";

export type PlcWizardStepKey = "controller" | "wiring" | "install" | "send";

export type AgentUiNavigation = {
  destination: UiDestination;
  plant_id?: string;
  plant_name?: string;
  device_id?: string;
  unit_tag?: string;
  controller_device_id?: string | null;
  controller_tag?: string;
  wizard_step?: PlcWizardStepKey;
  signal?: string;
  channel?: string;
  target?: string;
  edit_mode?: boolean;
  label?: string;
};

export type OpiNavigationEvent = AgentUiNavigation & {
  seq: number;
};

export type OpiSpotlightSpec = {
  id: number;
  selectors: string[];
  fallbackSelectors?: string[];
  label?: string;
  pad?: number;
  radius?: number;
  /** Delay before first scroll/measure so view or modal transitions can start. */
  delayMs?: number;
};

type NavListener = (event: OpiNavigationEvent) => void;
type SpotlightListener = (spec: OpiSpotlightSpec | null) => void;

const navListeners = new Set<NavListener>();
const spotlightListeners = new Set<SpotlightListener>();

let nextSeq = 1;
let currentSpotlight: OpiSpotlightSpec | null = null;

export function subscribeOpiNavigation(listener: NavListener): () => void {
  navListeners.add(listener);
  return () => {
    navListeners.delete(listener);
  };
}

export function subscribeOpiSpotlight(listener: SpotlightListener): () => void {
  spotlightListeners.add(listener);
  listener(currentSpotlight);
  return () => {
    spotlightListeners.delete(listener);
  };
}

export function setOpiSpotlight(
  spec: Omit<OpiSpotlightSpec, "id"> | null,
): void {
  currentSpotlight = spec ? { ...spec, id: nextSeq++ } : null;
  for (const listener of spotlightListeners) {
    listener(currentSpotlight);
  }
}

export function clearOpiSpotlight(): void {
  setOpiSpotlight(null);
}

const SIGNAL_SYNONYMS: Readonly<Record<string, readonly string[]>> = {
  temp: ["temperature"],
  temperature: ["temperature"],
  temperatureprobe: ["temperature"],
  ph: ["ph"],
  phprobe: ["ph"],
  do: ["dissolvedOxygen"],
  oxygen: ["dissolvedOxygen"],
  dissolvedoxygen: ["dissolvedOxygen"],
  orp: ["orp"],
  ec: ["conductivity"],
  conductivity: ["conductivity"],
  turbidity: ["turbidity"],
  ntu: ["turbidity"],
  nh4: ["ammonia"],
  ammonia: ["ammonia"],
  no3: ["nitrate"],
  nitrate: ["nitrate"],
  cl: ["chlorine"],
  chlorine: ["chlorine"],
  cod: ["cod"],
  pressure: ["pressure"],
  tmp: ["tmp"],
  waterlevel: ["level", "levelHydrostatic", "floatLevel"],
  level: ["level", "levelHydrostatic", "floatLevel"],
  levelhydrostatic: ["levelHydrostatic", "level"],
  hydrostaticlevel: ["levelHydrostatic", "level"],
  floatlevel: ["floatLevel", "level"],
  levelswitch: ["floatLevel", "level"],
  uv: ["uvIrradiance", "uvLamp", "uvIntensity"],
  uvirradiance: ["uvIrradiance"],
  uvsensor: ["uvIrradiance"],
  uvlamp: ["uvLamp"],
  uvintensity: ["uvIntensity"],
  rotor: ["rotor"],
  stirrer: ["rotor"],
  mixer: ["rotor"],
  agitator: ["rotor"],
  aerator: ["aerator"],
  air: ["aerator"],
  airscour: ["aerator"],
  sparger: ["aerator"],
  permeate: ["permeatePump"],
  permeatepump: ["permeatePump"],
  backwash: ["backwashValve"],
  backwashvalve: ["backwashValve"],
  valve: ["position", "positionFb"],
  position: ["position"],
  positionfb: ["positionFb"],
  valveposition: ["position"],
  pump: ["run", "runFb"],
  compressor: ["run", "runFb"],
  run: ["run"],
  runfb: ["runFb"],
  open: ["open"],
  openfb: ["openFb"],
  jacket: ["circPump", "heating", "cooling"],
  jacketpump: ["circPump"],
  circulation: ["circPump"],
  circpump: ["circPump"],
  heat: ["heating"],
  heater: ["heating"],
  heating: ["heating"],
  cool: ["cooling"],
  chiller: ["cooling"],
  cooling: ["cooling"],
  acid: ["doseAcid"],
  acidpump: ["doseAcid"],
  doseacid: ["doseAcid"],
  base: ["doseBase"],
  basepump: ["doseBase"],
  dosebase: ["doseBase"],
};

export function candidateSignalKeys(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const norm = trimmed.toLowerCase().replace(/[\s\-_]+/g, "");
  const mapped = SIGNAL_SYNONYMS[norm] ?? [];
  return [...new Set([...mapped, trimmed, norm])];
}

/** True when destination opens a portal modal above the page (so mobile Opi overlay doesn't obscure it). */
export function isModalDestination(dest: UiDestination): boolean {
  return (
    dest === "plant_team" ||
    dest === "plc_wizard" ||
    dest === "plc_service" ||
    dest === "plc_terminal" ||
    dest === "qr_labels" ||
    dest === "unit_settings"
  );
}

export function buildSpotlightSpec(
  action: AgentUiNavigation,
): Omit<OpiSpotlightSpec, "id"> {
  const { destination, target, device_id, controller_device_id, signal, channel, label } =
    action;
  const ctrlId = controller_device_id || device_id || undefined;

  switch (destination) {
    case "app_settings": {
      const sub =
        target === "theme"
          ? '[data-opi="app-settings-theme"]'
          : target === "accent"
            ? '[data-opi="app-settings-accent"]'
            : target === "language"
              ? '[data-opi="app-settings-language"]'
              : null;
      return {
        selectors: sub ? [sub] : ['[data-opi="app-settings"]'],
        fallbackSelectors: ['[data-opi="app-settings"]', '[data-opi="nav-settings-btn"]'],
        label,
        pad: 6,
        radius: 14,
        delayMs: 80,
      };
    }

    case "notifications":
      return {
        selectors: [".notif-panel"],
        fallbackSelectors: ['[data-opi="nav-notifications-btn"]'],
        label,
        pad: 6,
        radius: 16,
        delayMs: 80,
      };

    case "account_menu":
      return {
        selectors: [".topbar__menu"],
        fallbackSelectors: ['[data-opi="nav-account-btn"]'],
        label,
        pad: 6,
        radius: 16,
        delayMs: 80,
      };

    case "plants_sidebar":
      if (target === "add_plant") {
        return {
          selectors: ['[data-tour="new-plant"]'],
          fallbackSelectors: ['[data-opi="plants-sidebar"]'],
          label,
          pad: 6,
          radius: 12,
          delayMs: 120,
        };
      }
      return {
        selectors: action.plant_id
          ? [`[data-plant-id="${action.plant_id}"]`, '[data-opi="plants-sidebar"]']
          : ['[data-opi="plants-sidebar"]'],
        label,
        pad: 6,
        radius: 16,
        delayMs: 120,
      };

    case "plant_team":
      return {
        selectors: [".share-panel"],
        fallbackSelectors: ['[data-tour="share-team"]'],
        label,
        pad: 6,
        radius: 18,
        delayMs: 120,
      };

    case "guided_tour":
      return {
        selectors: ['[data-opi="tour-btn"]'],
        label,
        pad: 6,
        radius: 999,
      };

    case "dashboard_summary": {
      const kpiMap: Record<string, string> = {
        units: '[data-opi="kpi-units"]',
        holdup: '[data-opi="kpi-holdup"]',
        diagnostics: '[data-opi="kpi-diagnostics"]',
        lines: '[data-opi="kpi-lines"]',
        team_button: '[data-tour="share-team"]',
        plant_view_button: '[data-tour="open-blueprint"]',
      };
      const picked = target ? kpiMap[target] : undefined;
      return {
        selectors: picked ? [picked] : ['[data-tour="kpi-strip"]'],
        fallbackSelectors: ['[data-tour="kpi-strip"]'],
        label,
        pad: 6,
        radius: 14,
        delayMs: 120,
      };
    }

    case "dashboard_process": {
      if (device_id && (!target || target === "scada_table" || target === "unit")) {
        return {
          selectors: [`[data-scada-device="${device_id}"]`],
          fallbackSelectors: ['[data-opi="scada-table"]'],
          label,
          pad: 4,
          radius: 10,
          delayMs: 140,
        };
      }
      if (target === "show_inline") {
        return {
          selectors: ['[data-opi="scada-show-inline"]'],
          fallbackSelectors: ['[data-opi="scada-table"]'],
          label,
          pad: 6,
          radius: 10,
          delayMs: 120,
        };
      }
      if (target === "export_csv") {
        return {
          selectors: ['[data-opi="export-csv"]'],
          fallbackSelectors: ['[data-opi="telemetry-chart"]'],
          label,
          pad: 6,
          radius: 11,
          delayMs: 120,
        };
      }
      if (target === "flow_streams") {
        return {
          selectors: ['[data-opi="flow-streams"]'],
          label,
          pad: 6,
          radius: 16,
          delayMs: 120,
        };
      }
      if (target === "telemetry_chart" || channel) {
        return {
          selectors: ['[data-opi="telemetry-chart"]'],
          label,
          pad: 6,
          radius: 16,
          delayMs: 120,
        };
      }
      return {
        selectors: ['[data-opi="scada-table"]', '[data-tour="tab-process"]'],
        label,
        pad: 6,
        radius: 16,
        delayMs: 120,
      };
    }

    case "dashboard_controllers": {
      if (target === "add_plc") {
        return {
          selectors: ['[data-tour="add-plc"]'],
          fallbackSelectors: ['[data-tour="plc-panel"]'],
          label,
          pad: 6,
          radius: 11,
          delayMs: 140,
        };
      }
      if (ctrlId) {
        const btnMap: Record<string, string> = {
          wiring_button: "wiring",
          service_button: "service",
          qr_button: "qr",
          shell_button: "shell",
        };
        const btn = target ? btnMap[target] : undefined;
        return {
          selectors: btn
            ? [`[data-plc-device="${ctrlId}"] [data-opi-plc-btn="${btn}"]`]
            : [`[data-plc-device="${ctrlId}"]`],
          fallbackSelectors: [`[data-plc-device="${ctrlId}"]`, '[data-tour="plc-panel"]'],
          label,
          pad: 6,
          radius: btn ? 11 : 16,
          delayMs: 140,
        };
      }
      return {
        selectors: ['[data-tour="plc-panel"]'],
        label,
        pad: 6,
        radius: 16,
        delayMs: 140,
      };
    }

    case "plc_wizard": {
      const sigSelectors: string[] = [];
      if (signal && device_id) {
        for (const key of candidateSignalKeys(signal)) {
          sigSelectors.push(`[data-wire-sig="${device_id}:${key}"]`);
        }
      } else if (signal) {
        for (const key of candidateSignalKeys(signal)) {
          sigSelectors.push(`[data-wire-sig-key="${key}"]`);
        }
      }

      if (sigSelectors.length > 0) {
        return {
          selectors: sigSelectors,
          fallbackSelectors: device_id
            ? [`[data-wire-group="${device_id}"]`, '[data-opi="plc-signals"]', ".plc-wiz"]
            : ['[data-opi="plc-signals"]', ".plc-wiz"],
          label,
          pad: 5,
          radius: 12,
          delayMs: 220,
        };
      }

      if (
        action.wizard_step === "wiring" &&
        device_id &&
        (!target || target === "unit_signals" || target === "signal")
      ) {
        return {
          selectors: [`[data-wire-group="${device_id}"]`],
          fallbackSelectors: ['[data-opi="plc-signals"]', ".plc-wiz"],
          label,
          pad: 6,
          radius: 14,
          delayMs: 220,
        };
      }

      const targetMap: Record<string, string> = {
        plc_tag: '[data-opi="plc-tag"]',
        controlled_units: device_id
          ? `[data-plc-unit="${device_id}"]`
          : '[data-opi="plc-units"]',
        platform: '[data-opi="plc-platform"]',
        modules: '[data-opi="plc-modules"]',
        advanced: '[data-opi="plc-advanced"]',
        board: '[data-opi="plc-board"]',
        setups: '[data-opi="plc-setups"]',
        conflicts: '[data-opi="plc-conflicts"]',
        parts: '[data-opi="plc-parts"]',
        pdf_guide: '[data-opi="plc-pdf-guide"]',
        print_sheet: '[data-opi="plc-print-sheet"]',
        qr_labels: '[data-opi="plc-qr-labels"]',
        install_command: '[data-opi="plc-install-cmd"]',
        pairing_status: '[data-opi="plc-install-status"]',
        send_plan: '[data-opi="plc-send-card"]',
        loop_check: '[data-opi="plc-loop-check"]',
      };
      const picked = target ? targetMap[target] : undefined;
      return {
        selectors: picked ? [picked] : [".plc-wiz"],
        fallbackSelectors: ['[data-opi="plc-units"]', ".plc-wiz"],
        label,
        pad: 6,
        radius: 16,
        delayMs: 220,
      };
    }

    case "plc_service":
    case "plc_terminal":
      return {
        selectors: [".ctrl-modal__dialog"],
        label,
        pad: 6,
        radius: 18,
        delayMs: 160,
      };

    case "qr_labels":
      return {
        selectors: [".qr-modal__dialog"],
        label,
        pad: 6,
        radius: 18,
        delayMs: 160,
      };

    case "dashboard_alarms": {
      if (channel) {
        return {
          selectors: [`[data-alarm-channel="${channel}"]`],
          fallbackSelectors: ['[data-tour="limits-sliders"]'],
          label,
          pad: 5,
          radius: 12,
          delayMs: 140,
        };
      }
      const alarmMap: Record<string, string> = {
        limits: '[data-tour="limits-sliders"]',
        save_limits: '[data-opi="alarms-save-actions"]',
        webhooks: '[data-opi="alarms-webhooks"]',
        recipients: '[data-opi="alarms-recipients"]',
      };
      const picked = target ? alarmMap[target] : undefined;
      return {
        selectors: picked ? [picked] : ['[data-tour="limits-sliders"]'],
        fallbackSelectors: ['[data-tour="limits-sliders"]'],
        label,
        pad: 6,
        radius: 16,
        delayMs: 140,
      };
    }

    case "plant_view": {
      if (target === "device_library" || target?.startsWith("library_")) {
        return {
          selectors: ['[data-tour="device-library"]'],
          fallbackSelectors: ['[data-tour="blueprint-workspace"]'],
          label,
          pad: 6,
          radius: 18,
          delayMs: 260,
        };
      }
      if (target === "canvas_toolbar") {
        return {
          selectors: [".bp-canvas-toolbar"],
          fallbackSelectors: ['[data-tour="blueprint-workspace"]'],
          label,
          pad: 6,
          radius: 14,
          delayMs: 260,
        };
      }
      if (target === "edit_toggle") {
        return {
          selectors: ['[data-tour="edit-toggle"]'],
          label,
          pad: 6,
          radius: 999,
          delayMs: 200,
        };
      }
      if (device_id) {
        return {
          selectors: [`.react-flow__node[data-id="${device_id}"]`],
          fallbackSelectors: ['[data-tour="blueprint-workspace"]'],
          label,
          pad: 10,
          radius: 18,
          delayMs: 460,
        };
      }
      return {
        selectors: ['[data-tour="blueprint-workspace"]'],
        label,
        pad: 4,
        radius: 18,
        delayMs: 220,
      };
    }

    case "unit_controls": {
      const ctrlTarget = target
        ? `.bp-dock--controls [data-opi-control="${target}"]`
        : null;
      return {
        selectors: ctrlTarget ? [ctrlTarget] : [".bp-dock--controls"],
        fallbackSelectors: [".bp-dock--controls", '[data-tour="blueprint-workspace"]'],
        label,
        pad: 6,
        radius: 16,
        delayMs: 360,
      };
    }

    case "unit_charts":
      return {
        selectors: [".bp-dock--charts"],
        fallbackSelectors: [".bp-dock--controls", '[data-tour="blueprint-workspace"]'],
        label,
        pad: 6,
        radius: 16,
        delayMs: 360,
      };

    case "unit_settings": {
      const secMap: Record<string, string> = {
        tag: '[data-opi="unit-settings-tag"]',
        volume: '[data-opi="unit-settings-tag"]',
        shape: '[data-opi="unit-settings-shape"]',
        sensor_kind: '[data-opi="unit-settings-sensor"]',
        equipment: '[data-opi="unit-settings-equipment"]',
        ports: '[data-opi="unit-settings-ports"]',
        piping: '[data-opi="unit-settings-piping"]',
        qr: '[data-opi="unit-settings-qr"]',
      };
      const picked = target ? secMap[target] : undefined;
      return {
        selectors: picked ? [picked] : [".device-settings__dialog"],
        fallbackSelectors: [".device-settings__dialog"],
        label,
        pad: 6,
        radius: 16,
        delayMs: 180,
      };
    }
  }
}

export function dispatchOpiNavigation(action: AgentUiNavigation): void {
  const event: OpiNavigationEvent = {
    ...action,
    seq: nextSeq++,
  };
  for (const listener of navListeners) {
    listener(event);
  }
  setOpiSpotlight(buildSpotlightSpec(action));
}
