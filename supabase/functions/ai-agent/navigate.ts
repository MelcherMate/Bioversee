// UI navigation and spotlight guidance tool for Opi ("Grok in Tesla" mode).
// Validates every plant and unit through the user's own RLS-scoped Supabase
// client and emits a structured, non-destructive `navigate` event that the
// browser executes (opening tabs, wizards or popups and spotlighting the
// exact sensor, signal row, slider or button).

import {
  asObject,
  findUnit,
  object,
  rows,
  tagOf,
  text,
  UUID,
  type Json,
  type ToolContext,
  type ToolDefinition,
} from "./tools.ts";

export const UI_DESTINATIONS = [
  "app_settings",
  "notifications",
  "account_menu",
  "plants_sidebar",
  "plant_team",
  "guided_tour",
  "dashboard_summary",
  "dashboard_process",
  "dashboard_controllers",
  "plc_wizard",
  "plc_service",
  "plc_terminal",
  "qr_labels",
  "dashboard_alarms",
  "plant_view",
  "unit_controls",
  "unit_charts",
  "unit_settings",
] as const;

export type UiDestination = (typeof UI_DESTINATIONS)[number];

export const WIZARD_STEPS = ["controller", "wiring", "install", "send"] as const;
export type PlcWizardStepKey = (typeof WIZARD_STEPS)[number];

export const TELEMETRY_CHANNELS = [
  "temperature",
  "ph",
  "water_level",
  "tmp",
  "uvIrradiance",
  "turbidity",
] as const;

export interface UiNavigation {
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
}

export const NAVIGATE_TOOLS: ToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "navigate_ui",
      description:
        "Navigate the Bioversee UI on the user's screen — switch views or tabs, open popups, modals, the PLC wiring wizard or unit controls/settings, and draw a glowing spotlight highlight around the exact sensor, signal row, slider or button. Does not modify or save any data. Call this whenever the user asks where something is, how to configure or wire something, or asks you to open, bring up, show or highlight any function.",
      parameters: object(
        {
          destination: {
            type: "string",
            enum: [...UI_DESTINATIONS],
            description:
              "Screen or popup to open: app_settings (theme/accent/language), notifications, account_menu, plants_sidebar, plant_team (collaborators/sharing), guided_tour, dashboard_summary (top KPIs/diagnostics), dashboard_process (SCADA table, multi-unit telemetry chart, flow streams), dashboard_controllers (PLC cards, + Add new PLC), plc_wizard (PLC setup & sensor/actuator wiring wizard), plc_service (.service systemd settings), plc_terminal (Remote Shell), qr_labels (printable QR tags), dashboard_alarms (alarm limit sliders, webhooks, recipients), plant_view (P&ID canvas & device library), unit_controls (live reactor controls on canvas), unit_charts (live unit charts on canvas), unit_settings (unit tag, volume, shape, equipment, lid ports, piping).",
          },
          plant_id: {
            type: "string",
            description: "Plant UUID from list_plants (optional; defaults to current plant).",
          },
          plant: {
            type: "string",
            description: "Plant name if switching plants by name (optional).",
          },
          unit: {
            type: "string",
            description:
              "Tag or name of the unit (e.g. 101-BR-101A, 101-P-101, 101-TE-101). In plc_wizard, identifies which unit's sensor/actuator signal row to highlight.",
          },
          controller_unit: {
            type: "string",
            description:
              "PLC tag (e.g. 101-PLC-101A) or tag of the unit carrying the PLC (optional; auto-resolved from unit when omitted).",
          },
          wizard_step: {
            type: "string",
            enum: [...WIZARD_STEPS],
            description:
              "Step inside plc_wizard: controller (tag, controlled units, platform, RevPi modules, advanced offline/host/poll), wiring (sensor & actuator channel rows, probe type, terminal board diagram, PDF guide, print sheet, QR labels), install (Pi install command & pairing), send (send plan, active toggle & Loop Check).",
          },
          signal: {
            type: "string",
            description:
              "Sensor or actuator signal key to highlight in plc_wizard (e.g. temperature, ph, level, dissolvedOxygen, orp, conductivity, turbidity, tmp, uvIrradiance, pressure, rotor, aerator, uvLamp, uvIntensity, permeatePump, backwashValve, position, run, circPump, heating, cooling, doseAcid, doseBase).",
          },
          channel: {
            type: "string",
            enum: [...TELEMETRY_CHANNELS],
            description:
              "Parameter channel to select/highlight on dashboard_alarms (parameter limit sliders) or dashboard_process (multi-unit telemetry chart).",
          },
          target: {
            type: "string",
            description:
              "Specific control or section to spotlight inside destination. Examples — app_settings: theme | accent | language; plants_sidebar: add_plant | plant_list; dashboard_summary: units | holdup | diagnostics | lines | team_button | plant_view_button; dashboard_process: scada_table | show_inline | telemetry_chart | export_csv | flow_streams; dashboard_controllers: add_plc | wiring_button | service_button | qr_button | shell_button; plc_wizard: plc_tag | controlled_units | platform | modules | advanced | signal | unit_signals | board | setups | conflicts | parts | pdf_guide | print_sheet | qr_labels | install_command | pairing_status | send_plan | loop_check; dashboard_alarms: limits | save_limits | webhooks | recipients; plant_view: unit | device_library | library_reactors | library_equipment | library_piping | library_sensors | canvas_toolbar | edit_toggle; unit_controls: rotor | aerator | temperature_setpoint | ph_setpoint | switchJacketPump | switchDoseControl | uvLamp | uvIntensity | permeatePump | backwashValve | water_level; unit_settings: tag | volume | shape | equipment | ports | piping | sensor_kind | qr.",
          },
          edit_mode: {
            type: "boolean",
            description:
              "For plant_view: true turns on canvas Edit Mode so the Device Library and Canvas Toolbar appear.",
          },
          label: {
            type: "string",
            description:
              "Short friendly badge text (max 60 chars, in the user's language) naming what is highlighted, e.g. '101-BR-101A · pH wiring'.",
          },
        },
        ["destination"],
      ),
    },
  },
];

export const NAVIGATE_TOOL_NAMES = new Set(
  NAVIGATE_TOOLS.map((t) => t.function.name),
);

function isControllerCarrier(device: Json): boolean {
  const cfg = asObject(device.config);
  return Boolean(cfg.plc_plan) || Boolean(text(asObject(cfg.controller).platform));
}

function plcTagOf(device: Json): string {
  const cfg = asObject(device.config);
  return (
    text(asObject(cfg.controller).unit_id) ||
    tagOf(cfg) ||
    text(device.name)
  );
}

function planClaimsDevice(carrier: Json, deviceId: string): boolean {
  const plan = asObject(asObject(carrier.config).plc_plan);
  const planRows = Array.isArray(plan.rows) ? plan.rows : [];
  const prefix = `${deviceId}:`;
  return planRows.some((raw) => {
    const row = asObject(raw);
    return (
      text(row.device_id) === deviceId ||
      text(row.signal_id).startsWith(prefix)
    );
  });
}

export async function runNavigateTool(
  name: string,
  args: Json,
  ctx: ToolContext,
): Promise<unknown> {
  if (name !== "navigate_ui") return { error: `Unknown tool ${name}.` };

  const rawDest = text(args.destination);
  if (!(UI_DESTINATIONS as readonly string[]).includes(rawDest)) {
    return {
      error: `Unknown destination "${rawDest}". Choose one of: ${UI_DESTINATIONS.join(", ")}.`,
    };
  }
  const destination = rawDest as UiDestination;

  const plants = rows(await ctx.db.rpc("list_my_plants")).map((p) => ({
    id: text(p.id),
    name: text(p.name),
    role: text(p.role) || "viewer",
  }));

  let plant =
    typeof args.plant_id === "string" && UUID.test(args.plant_id)
      ? plants.find((p) => p.id === args.plant_id)
      : undefined;

  if (typeof args.plant_id === "string" && UUID.test(args.plant_id) && !plant) {
    return { error: "The user has no access to that plant." };
  }

  if (!plant && typeof args.plant === "string" && args.plant.trim()) {
    const wanted = args.plant.trim().toLowerCase();
    const exact = plants.filter((p) => p.name.toLowerCase() === wanted);
    const hits = exact.length
      ? exact
      : plants.filter((p) => p.name.toLowerCase().includes(wanted));
    if (hits.length === 0) {
      return {
        error: `No plant named "${args.plant}". Use list_plants to see the user's plants.`,
      };
    }
    if (hits.length > 1) {
      return {
        error: `More than one plant matches "${args.plant}". Ask which one with offer_options.`,
        candidates: hits.map((p) => p.name),
      };
    }
    plant = hits[0];
  }

  if (!plant && ctx.plantId) {
    plant = plants.find((p) => p.id === ctx.plantId);
  }
  if (!plant && plants.length === 1) {
    plant = plants[0];
  }

  let deviceId: string | undefined;
  let unitTag: string | undefined;
  let loadedUnitObj: Json | undefined;

  if (
    (typeof args.unit === "string" && args.unit.trim()) ||
    (typeof args.device_id === "string" && args.device_id.trim())
  ) {
    const found = await findUnit(
      { ...ctx, plantId: plant?.id ?? ctx.plantId },
      { unit: args.unit, device_id: args.device_id },
    );
    if ("error" in found) return found;
    loadedUnitObj = found.unit;
    deviceId = text(found.unit.id);
    unitTag = tagOf(asObject(found.unit.config)) || text(found.unit.name);
    const unitPlantId = text(found.unit.plant_id);
    if (unitPlantId && (!plant || plant.id !== unitPlantId)) {
      plant = plants.find((p) => p.id === unitPlantId) ?? plant;
    }
  }

  const target = typeof args.target === "string" && args.target.trim()
    ? args.target.trim().slice(0, 60)
    : undefined;

  // Auto-resolve sole unit when unit_settings / unit_controls / unit_charts omits unit.
  if (
    !deviceId &&
    plant &&
    (destination === "unit_settings" ||
      destination === "unit_controls" ||
      destination === "unit_charts")
  ) {
    const plantUnits = rows(
      await ctx.db
        .from("devices")
        .select("id, name, type, plant_id, config")
        .eq("plant_id", plant.id)
        .limit(50),
    );
    const candidates =
      destination === "unit_controls" || destination === "unit_charts"
        ? plantUnits.filter(
            (u) =>
              u.type === "bioreactor" || u.type === "membrane_bioreactor",
          )
        : plantUnits;
    if (candidates.length === 1) {
      const only = candidates[0]!;
      loadedUnitObj = only;
      deviceId = text(only.id);
      unitTag = tagOf(asObject(only.config)) || text(only.name);
    } else {
      return {
        error:
          candidates.length === 0
            ? "There is no matching unit in this plant yet."
            : "Multiple units exist in this plant. Call list_devices or offer_options to pick which unit.",
      };
    }
  }

  // Resolve PLC controller carrier device for controller / wiring destinations.
  let controllerDeviceId: string | null | undefined;
  let controllerTag: string | undefined;

  const isPlcDest =
    destination === "plc_wizard" ||
    destination === "plc_service" ||
    destination === "plc_terminal" ||
    destination === "dashboard_controllers" ||
    destination === "qr_labels";

  if (isPlcDest) {
    if (typeof args.controller_unit === "string" && args.controller_unit.trim()) {
      const ctrlFound = await findUnit(
        { ...ctx, plantId: plant?.id ?? ctx.plantId },
        { unit: args.controller_unit },
      );
      if ("error" in ctrlFound) return ctrlFound;
      controllerDeviceId = text(ctrlFound.unit.id);
      controllerTag = plcTagOf(ctrlFound.unit);
      const ctrlPlantId = text(ctrlFound.unit.plant_id);
      if (ctrlPlantId && (!plant || plant.id !== ctrlPlantId)) {
        plant = plants.find((p) => p.id === ctrlPlantId) ?? plant;
      }
    } else if (target === "add_plc") {
      controllerDeviceId = null;
    } else if (plant) {
      const plantUnits = rows(
        await ctx.db
          .from("devices")
          .select("id, name, type, plant_id, config")
          .eq("plant_id", plant.id)
          .limit(200),
      );
      const carriers = plantUnits.filter(isControllerCarrier);
      if (loadedUnitObj && isControllerCarrier(loadedUnitObj)) {
        controllerDeviceId = deviceId;
        controllerTag = plcTagOf(loadedUnitObj);
      } else if (deviceId) {
        const owner = carriers.find((c) => planClaimsDevice(c, deviceId!));
        if (owner) {
          controllerDeviceId = text(owner.id);
          controllerTag = plcTagOf(owner);
        }
      }
      if (controllerDeviceId === undefined) {
        if (carriers.length === 1) {
          controllerDeviceId = text(carriers[0]!.id);
          controllerTag = plcTagOf(carriers[0]!);
        } else if (destination === "plc_wizard") {
          controllerDeviceId = null;
        } else if (
          destination === "plc_service" ||
          destination === "plc_terminal"
        ) {
          if (carriers.length === 0) {
            return {
              error:
                "This plant has no PLC controller yet. Call navigate_ui with destination 'plc_wizard' to open the PLC setup wizard.",
            };
          }
          return {
            error:
              "Multiple PLC controllers exist in this plant. Ask which one with offer_options.",
            candidates: carriers.map(plcTagOf),
          };
        }
      }
    }
  }

  const rawStep = text(args.wizard_step);
  let wizardStep: PlcWizardStepKey | undefined;
  if (destination === "plc_wizard") {
    if ((WIZARD_STEPS as readonly string[]).includes(rawStep)) {
      wizardStep = rawStep as PlcWizardStepKey;
    } else if (
      typeof args.signal === "string" ||
      (target &&
        [
          "signal",
          "unit_signals",
          "board",
          "setups",
          "conflicts",
          "parts",
          "pdf_guide",
          "print_sheet",
          "qr_labels",
        ].includes(target))
    ) {
      wizardStep = "wiring";
    } else if (
      target &&
      ["install_command", "pairing_status"].includes(target)
    ) {
      wizardStep = "install";
    } else if (target && ["send_plan", "loop_check"].includes(target)) {
      wizardStep = "send";
    } else {
      wizardStep = controllerDeviceId ? "wiring" : "controller";
    }
  }

  const signal =
    typeof args.signal === "string" && args.signal.trim()
      ? args.signal.trim().slice(0, 60)
      : undefined;

  const rawChannel = text(args.channel);
  const channel = (TELEMETRY_CHANNELS as readonly string[]).includes(rawChannel)
    ? rawChannel
    : undefined;

  const editMode =
    destination === "plant_view"
      ? typeof args.edit_mode === "boolean"
        ? args.edit_mode
        : target === "device_library" ||
            Boolean(target?.startsWith("library_")) ||
            target === "canvas_toolbar"
          ? true
          : undefined
      : undefined;

  const customLabel =
    typeof args.label === "string" && args.label.trim()
      ? args.label.trim().slice(0, 60)
      : undefined;
  const fallbackParts = [
    unitTag || controllerTag || plant?.name,
    signal || channel || (target ? target.replace(/_/g, " ") : wizardStep),
  ].filter(Boolean);
  const label =
    customLabel ||
    (fallbackParts.length > 0 ? fallbackParts.join(" · ").slice(0, 60) : undefined);

  const action: UiNavigation = {
    destination,
    ...(plant ? { plant_id: plant.id, plant_name: plant.name } : {}),
    ...(deviceId ? { device_id: deviceId } : {}),
    ...(unitTag ? { unit_tag: unitTag } : {}),
    ...(controllerDeviceId !== undefined
      ? { controller_device_id: controllerDeviceId }
      : {}),
    ...(controllerTag ? { controller_tag: controllerTag } : {}),
    ...(wizardStep ? { wizard_step: wizardStep } : {}),
    ...(signal ? { signal } : {}),
    ...(channel ? { channel } : {}),
    ...(target ? { target } : {}),
    ...(editMode !== undefined ? { edit_mode: editMode } : {}),
    ...(label ? { label } : {}),
  };

  ctx.emit?.({ type: "navigate", action });
  return {
    status: "navigated",
    opened: action,
    note: "The app has already opened the destination and highlighted the target area on the user's screen. Explain in 1-2 short sentences what you opened and what they can do in the highlighted area.",
  };
}
