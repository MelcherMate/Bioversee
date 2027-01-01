// Device management tools for Opi: removing devices (and their connected pipes)
// and modifying device settings (tags, service, volume, shape, lid probes, dose_side,
// nozzle directions, equipment switches, fitting rotation/flip/bore/sensor_kind).
// Both tools only PROPOSE a change; the user presses Allow, the server re-checks
// permissions and parameters, and the browser executes with the app's normal RPCs
// and config helpers so canvas state stays in sync.
import { SENSOR_KINDS } from "./build.ts";
import {
  asObject,
  fail,
  logAction,
  object,
  rows,
  tagOf,
  text,
  UUID,
  type Failure,
  type Json,
  type Proposal,
  type ProposalLine,
  type ToolContext,
  type ToolDefinition,
} from "./tools.ts";

const VALID_ROTATIONS = new Set([0, 90, 180, 270]);
const TAG = /^[A-Z0-9][A-Z0-9_/]*(-[A-Z0-9_/]+){0,3}$/;
const ARCHITECTURES = [
  "submerged_hollow_fiber",
  "submerged_flat_sheet",
  "slurry_photoreactor",
  "circular_clarifier",
  "lamella_clarifier",
  "flocculating_clarifier",
];
const MAX_MANAGE_UNITS = 40;
const ADMIN_ROLES = new Set(["owner", "admin"]);

export const MANAGE_TOOL_NAMES = new Set(["inspect_plant_pipes", "delete_devices", "update_device_settings", "arrange_canvas"]);

export const MANAGE_TOOLS: ToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "inspect_plant_pipes",
      description:
        "Inspect the live plant topology on the canvas: every device (tag, kind, connected ports, open ports), every pipe connection, unconnected devices, and reactors missing utilities (heat exchanger, dosing unit, air compressor). Call this BEFORE answering questions about what is missing, fixing/reconnecting pipes, or cleaning up a plant.",
      parameters: object({
        plant_id: { type: "string", description: "Plant id (optional; the plant on screen is the default)." },
      }),
    },
  },
  {
    type: "function",
    function: {
      name: "delete_devices",
      description:
        "Propose deleting one or more devices (and any pipes connected to them) from the plant on screen. Plant owners only. Always list the exact tags/names from list_devices. Nothing is deleted until the user presses Allow.",
      parameters: object(
        {
          plant_id: { type: "string", description: "Plant id (optional; the plant on screen is the default)." },
          units: {
            type: "array",
            minItems: 1,
            maxItems: MAX_MANAGE_UNITS,
            items: { type: "string" },
            description: "Tags, names or ids of the devices to remove (from list_devices).",
          },
        },
        ["units"],
      ),
    },
  },
  {
    type: "function",
    function: {
      name: "update_device_settings",
      description:
        "Propose changing configuration settings on one or more existing devices in the plant (tag, service, volume, shape, stirrer/aerator/jacket/dosing flags, lid probes, dose_side, inlet_dir/outlet_dir, fitting rotation/flip/bore, inline sensor_kind). Owners and admins only. Nothing is saved until the user presses Allow.",
      parameters: object(
        {
          plant_id: { type: "string", description: "Plant id (optional; the plant on screen is the default)." },
          units: {
            type: "array",
            minItems: 1,
            maxItems: MAX_MANAGE_UNITS,
            items: { type: "string" },
            description: "Tags, names or ids of devices to update, or ['all_reactors'] for every reactor in the plant.",
          },
          settings: object({
            tag: { type: "string", description: "Single device only: new P&ID tag, e.g. BR-101." },
            service: { type: "string", description: "Short service text, e.g. 'Seed fermentor'." },
            name: { type: "string", description: "Single device only: new display name." },
            volume_l: { type: "number", description: "Bioreactors / MBRs: working volume in liters." },
            shape: { type: "string", enum: ["capsule", "slender"], description: "Bioreactors: vessel shape." },
            measure: {
              type: "array",
              maxItems: 7,
              items: { type: "string", enum: SENSOR_KINDS },
              description: "Bioreactors: lid probes to mount.",
            },
            stirrer: { type: "boolean", description: "Bioreactors: stirrer on/off." },
            aerator: { type: "boolean", description: "Bioreactors: aeration on/off." },
            thermal_jacket: { type: "boolean", description: "Bioreactors, storage tanks and clarifiers: heating/cooling jacket on/off." },
            dosing: { type: "boolean", description: "Bioreactors: dosing port on/off. Storage tanks: dosing nozzle. Clarifiers: coagulant dosing nozzle." },
            dose_side: { type: "string", enum: ["left", "right"], description: "Bioreactors: move dosing inlet to left or right side of the lid." },
            inlet_dir: { type: "string", enum: ["left", "straight", "right"], description: "Bioreactors: top inlet elbow direction." },
            outlet_dir: { type: "string", enum: ["left", "straight", "right"], description: "Bioreactors: bottom outlet elbow direction." },
            architecture: { type: "string", enum: ARCHITECTURES, description: "Membrane bioreactors: membrane type. Clarifiers: circular_clarifier, lamella_clarifier or flocculating_clarifier." },
            rotation: { type: "number", enum: [0, 90, 180, 270], description: "Pipe fittings: clockwise rotation in degrees." },
            flip: { type: "boolean", description: "Pipe fittings: mirror horizontally (vertical for forks)." },
            bore: { type: "string", enum: ["wide", "thin"], description: "Pipe fittings: pipe bore." },
            sensor_kind: { type: "string", enum: SENSOR_KINDS, description: "Inline sensors: measured parameter." },
          }),
        },
        ["units", "settings"],
      ),
    },
  },
  {
    type: "function",
    function: {
      name: "arrange_canvas",
      description:
        "Propose moving units on the Plant view canvas (the user presses Allow). Either re-arrange the whole plant with a style (cascade = each stage lower than the last; row = all reactors side by side; column = all reactors stacked; grid = rows of `columns` reactors), where every reactor keeps its own heat exchanger, compressor and dosing unit next to it and fittings are turned to face their pipes; and/or move single units: to exact canvas coordinates, or next to another unit (left, right, above, below). Pipes follow the units automatically. Plant owners and admins only.",
      parameters: object({
        plant_id: { type: "string", description: "Plant (optional; the plant on screen is the default)." },
        style: {
          type: "string",
          enum: ["auto", "cascade", "row", "column", "grid"],
          description: "Re-arrange the whole plant. auto (the usual choice) tries the horizontal styles (row, cascade, wide grids) and keeps the tidiest; column only when the user asks for a vertical stack.",
        },
        columns: { type: "number", description: "grid only: reactors per row (1-8)." },
        reorient: { type: "boolean", description: "With a style: also turn/flip valves, pumps and fittings to face their pipes (default true)." },
        moves: {
          type: "array",
          maxItems: MAX_MANAGE_UNITS,
          description: "Single units to move (after the style, if both are given).",
          items: object(
            {
              unit: { type: "string", description: "Tag of the unit to move." },
              next_to: { type: "string", description: "Tag of the unit to place it beside." },
              side: { type: "string", enum: ["left", "right", "above", "below"], description: "Which side of next_to (default right)." },
              gap: { type: "number", description: "Space to next_to in canvas px (default 100)." },
              dx: { type: "number", description: "Shift by this many canvas px to the right (negative = left), from where it is now." },
              dy: { type: "number", description: "Shift down (negative = up), from where it is now." },
              x: { type: "number", description: "Absolute canvas x (left edge)." },
              y: { type: "number", description: "Absolute canvas y (top edge)." },
            },
            ["unit"],
          ),
        },
      }),
    },
  },
];

export type ArrangeMove = {
  id: string;
  label: string;
  next_to?: { id: string; label: string };
  side?: "left" | "right" | "above" | "below";
  gap?: number;
  dx?: number;
  dy?: number;
  x?: number;
  y?: number;
};
export type ArrangePlan = {
  plant_id: string;
  style: "auto" | "cascade" | "row" | "column" | "grid" | null;
  columns?: number;
  reorient: boolean;
  moves: ArrangeMove[];
};

export type DeletePlan = {
  plant_id: string;
  devices: { id: string; label: string; type: string }[];
  pipe_count: number;
};

export type DeviceSettingsPatch = {
  tag?: string;
  service?: string;
  name?: string;
  volume_l?: number;
  shape?: "capsule" | "slender";
  measure?: string[];
  stirrer?: boolean;
  aerator?: boolean;
  thermal_jacket?: boolean;
  dosing?: boolean;
  dose_side?: "left" | "right";
  inlet_dir?: "left" | "straight" | "right";
  outlet_dir?: "left" | "straight" | "right";
  architecture?: string;
  rotation?: 0 | 90 | 180 | 270;
  flip?: boolean;
  bore?: "wide" | "thin";
  sensor_kind?: string;
};

export type UpdateSettingsPlan = {
  plant_id: string;
  devices: { id: string; label: string; type: string }[];
  settings: DeviceSettingsPatch;
};

async function loadPlantAndDevices(args: Json, ctx: ToolContext, requireOwner: boolean) {
  const plants = rows(await ctx.db.rpc("list_my_plants"));
  const wanted = typeof args.plant_id === "string" && UUID.test(args.plant_id) ? args.plant_id : ctx.plantId;
  const plant = wanted ? plants.find((p) => p.id === wanted) : plants.length === 1 ? plants[0] : undefined;
  if (!plant) return fail("no_plant", wanted ? "The user has no access to that plant." : "Which plant should I modify?");
  const role = text(plant.role);
  if (requireOwner && role !== "owner") {
    return fail("need_owner", "Only the plant's owner can delete devices from it.", { role });
  }
  if (!requireOwner && !ADMIN_ROLES.has(role)) {
    return fail("need_admin", "Only plant owners and admins can change device settings.", { role });
  }
  const plantId = text(plant.id);
  const plantName = text(plant.name);
  const devices = rows(await ctx.db.from("devices").select("id, name, type, plant_id, config").eq("plant_id", plantId).limit(500));
  return { plantId, plantName, devices };
}

function matchDevices(rawUnits: unknown, devices: Json[], allowAllReactors: boolean): { matched: Json[]; missing: string[] } {
  const list = Array.isArray(rawUnits) ? rawUnits.map((x) => text(x).trim()).filter(Boolean) : [];
  const matched: Json[] = [];
  const seen = new Set<string>();
  const missing: string[] = [];
  for (const key of list.slice(0, MAX_MANAGE_UNITS)) {
    const upper = key.toUpperCase();
    if (allowAllReactors && (upper === "ALL_REACTORS" || upper === "ALL" || upper === "*")) {
      for (const d of devices) {
        const t = text(d.type);
        if ((t === "bioreactor" || t === "membrane_bioreactor") && !seen.has(text(d.id))) {
          seen.add(text(d.id));
          matched.push(d);
        }
      }
      continue;
    }
    const found = devices.find(
      (d) =>
        text(d.id).toUpperCase() === upper ||
        tagOf(asObject(d.config)).toUpperCase() === upper ||
        text(d.name).toUpperCase() === upper,
    );
    if (found) {
      if (!seen.has(text(found.id))) {
        seen.add(text(found.id));
        matched.push(found);
      }
    } else {
      missing.push(key);
    }
  }
  return { matched, missing };
}

const labelOf = (d: Json) => tagOf(asObject(d.config)) || text(d.name) || text(d.id).slice(0, 6);

export function isManageProposal(raw: unknown): boolean {
  const tool = text(asObject(raw).tool);
  return MANAGE_TOOL_NAMES.has(tool);
}

async function checkDelete(args: Json, ctx: ToolContext): Promise<{ plan: DeletePlan; plantName: string } | Failure> {
  const loaded = await loadPlantAndDevices(args, ctx, true);
  if ("error" in loaded) return loaded;
  const { matched, missing } = matchDevices(args.units, loaded.devices, false);
  if (missing.length) {
    return fail("no_unit", `Could not find: ${missing.join(", ")}. Call list_devices first and pass exact tags.`);
  }
  if (!matched.length) return fail("no_unit", "Give at least one device tag to remove.");
  const ids = new Set(matched.map((d) => text(d.id)));
  const conns = rows(
    await ctx.db
      .from("plant_connections")
      .select("id, source_device_id, target_device_id")
      .eq("plant_id", loaded.plantId)
      .limit(1000),
  );
  const pipeCount = conns.filter((c) => ids.has(text(c.source_device_id)) || ids.has(text(c.target_device_id))).length;
  return {
    plantName: loaded.plantName,
    plan: {
      plant_id: loaded.plantId,
      devices: matched.map((d) => ({ id: text(d.id), label: labelOf(d), type: text(d.type) })),
      pipe_count: pipeCount,
    },
  };
}

function cleanSettings(raw: unknown, count: number): DeviceSettingsPatch | Failure {
  const s = asObject(raw);
  const out: DeviceSettingsPatch = {};
  if (typeof s.tag === "string" && s.tag.trim()) {
    if (count > 1) return fail("manage_multi_tag", "Cannot set the same tag on multiple devices. Update one device at a time when changing tag.");
    const tag = s.tag.trim().toUpperCase().replace(/\s+/g, "").slice(0, 32);
    if (!TAG.test(tag)) return fail("build_bad_tag", `"${tag}" is not a valid tag (letters, digits and dashes, like BR-101).`, { tag });
    out.tag = tag;
  }
  if (typeof s.service === "string") out.service = s.service.trim().slice(0, 60);
  if (typeof s.name === "string" && s.name.trim()) {
    if (count > 1) return fail("manage_multi_tag", "Cannot set the same display name on multiple devices.");
    out.name = s.name.trim().slice(0, 80);
  }
  if (s.volume_l !== undefined) {
    const v = typeof s.volume_l === "number" ? s.volume_l : NaN;
    if (!Number.isFinite(v) || v < 0.1 || v > 1_000_000) return fail("build_bad_volume", "volume_l must be between 0.1 and 1,000,000 liters.");
    out.volume_l = Math.round(v * 1000) / 1000;
  }
  if (s.shape === "capsule" || s.shape === "slender") out.shape = s.shape;
  if (Array.isArray(s.measure)) {
    const m = [...new Set(s.measure.map(String))];
    const bad = m.find((x) => !SENSOR_KINDS.includes(x));
    if (bad) return fail("build_bad_unit", `Unknown measurement "${bad}".`);
    if (m.length > 7) return fail("build_bad_unit", "A reactor lid holds at most 7 probes plus dosing.");
    out.measure = m;
  }
  for (const k of ["stirrer", "aerator", "thermal_jacket", "dosing", "flip"] as const) {
    if (typeof s[k] === "boolean") out[k] = s[k] as boolean;
  }
  if (s.dose_side === "left" || s.dose_side === "right") out.dose_side = s.dose_side;
  if (s.inlet_dir === "left" || s.inlet_dir === "straight" || s.inlet_dir === "right") out.inlet_dir = s.inlet_dir;
  if (s.outlet_dir === "left" || s.outlet_dir === "straight" || s.outlet_dir === "right") out.outlet_dir = s.outlet_dir;
  if (typeof s.architecture === "string" && ARCHITECTURES.includes(s.architecture)) out.architecture = s.architecture;
  if (typeof s.rotation === "number" && VALID_ROTATIONS.has(s.rotation)) out.rotation = s.rotation as 0 | 90 | 180 | 270;
  if (s.bore === "wide" || s.bore === "thin") out.bore = s.bore;
  if (typeof s.sensor_kind === "string" && SENSOR_KINDS.includes(s.sensor_kind)) out.sensor_kind = s.sensor_kind;
  if (!Object.keys(out).length) return fail("manage_empty", "Specify at least one setting to change.");
  return out;
}

async function checkUpdate(args: Json, ctx: ToolContext): Promise<{ plan: UpdateSettingsPlan; plantName: string } | Failure> {
  const loaded = await loadPlantAndDevices(args, ctx, false);
  if ("error" in loaded) return loaded;
  const { matched, missing } = matchDevices(args.units, loaded.devices, true);
  if (missing.length) {
    return fail("no_unit", `Could not find: ${missing.join(", ")}. Call list_devices first and pass exact tags.`);
  }
  if (!matched.length) return fail("no_unit", "Give at least one device tag (or ['all_reactors']).");
  const settings = cleanSettings(args.settings, matched.length);
  if ("error" in settings) return settings;
  if (settings.tag) {
    const targetId = text(matched[0]!.id);
    const conflict = loaded.devices.find(
      (d) => text(d.id) !== targetId && tagOf(asObject(d.config)).toUpperCase() === settings.tag,
    );
    if (conflict) return fail("build_tag_taken", `The tag ${settings.tag} is already used in this plant.`, { tag: settings.tag });
  }
  return {
    plantName: loaded.plantName,
    plan: {
      plant_id: loaded.plantId,
      devices: matched.map((d) => ({ id: text(d.id), label: labelOf(d), type: text(d.type) })),
      settings,
    },
  };
}

function summarizeSettings(s: DeviceSettingsPatch): ProposalLine[] {
  const lines: ProposalLine[] = [];
  if (s.tag) lines.push({ key: "setting_tag", text: s.tag });
  if (s.service !== undefined) lines.push({ key: "setting_service", text: s.service || "—" });
  if (s.name) lines.push({ key: "setting_name", text: s.name });
  if (s.volume_l !== undefined) lines.push({ key: "setting_volume", text: `${s.volume_l} L` });
  if (s.shape) lines.push({ key: "setting_shape", text: s.shape });
  if (s.measure) lines.push({ key: "setting_measure", text: s.measure.join(", ") });
  if (s.dose_side) lines.push({ key: "setting_dose_side", text: s.dose_side });
  if (s.inlet_dir) lines.push({ key: "setting_inlet_dir", text: s.inlet_dir });
  if (s.outlet_dir) lines.push({ key: "setting_outlet_dir", text: s.outlet_dir });
  if (s.rotation !== undefined) lines.push({ key: "setting_rotation", text: `${s.rotation}°` });
  if (s.flip !== undefined) lines.push({ key: "setting_flip", text: s.flip ? "on" : "off" });
  if (s.bore) lines.push({ key: "setting_bore", text: s.bore });
  if (s.sensor_kind) lines.push({ key: "setting_sensor_kind", text: s.sensor_kind });
  if (s.architecture) lines.push({ key: "setting_architecture", text: s.architecture });
  for (const k of ["stirrer", "aerator", "thermal_jacket", "dosing"] as const) {
    if (s[k] !== undefined) lines.push({ key: `setting_${k}`, text: s[k] ? "on" : "off" });
  }
  return lines;
}

const PORT_MAP: Readonly<Record<string, readonly string[]>> = {
  bioreactor: ["inlet", "outlet", "jacket_in", "jacket_out", "air", "dose"],
  membrane_bioreactor: ["inlet", "outlet", "permeate", "jacket_in", "jacket_out"],
  pump: ["inlet", "outlet"],
  valve: ["inlet", "outlet"],
  sensor: ["inlet", "outlet"],
  jacket_utility: ["inlet", "outlet"],
  water_source: ["outlet"],
  air_compressor: ["outlet"],
  dose_utility: ["outlet"],
  coagulant_utility: ["outlet"],
  water_sink: ["inlet"],
  membrane_cell: ["inlet", "outlet", "retentate"],
  storage_tank: ["inlet", "outlet"],
  uv_reactor: ["inlet", "outlet"],
  clarifier: ["inlet", "outlet", "sludge"],
  cross: ["n", "s", "e", "w"],
  fork2: ["stem", "left", "right"],
  fork3: ["stem", "left", "center", "right"],
};

function deviceKindOf(d: Json): string {
  const type = text(d.type);
  if (type === "bioreactor" || type === "membrane_bioreactor") return type;
  if (type === "pipe_fitting") {
    const cfg = asObject(d.config);
    const k = text(asObject(cfg.fitting).kind) || text(cfg.kind);
    if (k === "hot_water_source" || k === "cold_water_source") return "jacket_utility";
    if (k === "acid_source" || k === "base_source") return "dose_utility";
    return k;
  }
  return type;
}

async function inspectPlantPipes(args: Json, ctx: ToolContext): Promise<Json | Failure> {
  const plants = rows(await ctx.db.rpc("list_my_plants"));
  const wanted = typeof args.plant_id === "string" && UUID.test(args.plant_id) ? args.plant_id : ctx.plantId;
  const plant = wanted ? plants.find((p) => p.id === wanted) : plants.length === 1 ? plants[0] : undefined;
  if (!plant) return fail("no_plant", wanted ? "The user has no access to that plant." : "Which plant should I inspect?");
  const plantId = text(plant.id);
  const devices = rows(await ctx.db.from("devices").select("id, name, type, plant_id, config").eq("plant_id", plantId).limit(500));
  const conns = rows(
    await ctx.db
      .from("plant_connections")
      .select("source_device_id, target_device_id, source_handle, target_handle")
      .eq("plant_id", plantId)
      .limit(1000),
  );
  const byId = new Map(devices.map((d) => [text(d.id), d]));
  const usedPorts = new Map<string, Set<string>>();
  const mark = (id: string, handle: string) => {
    const s = usedPorts.get(id) ?? new Set<string>();
    if (handle) s.add(handle);
    usedPorts.set(id, s);
  };
  const pipes: string[] = [];
  for (const c of conns) {
    const sid = text(c.source_device_id);
    const tid = text(c.target_device_id);
    const sh = text(c.source_handle);
    const th = text(c.target_handle);
    mark(sid, sh);
    mark(tid, th);
    const sDev = byId.get(sid);
    const tDev = byId.get(tid);
    pipes.push(`${sDev ? labelOf(sDev) : sid.slice(0, 6)}.${sh} -> ${tDev ? labelOf(tDev) : tid.slice(0, 6)}.${th}`);
  }
  const summaryDevices: Json[] = [];
  const unconnected: string[] = [];
  const reactorsMissing: Json[] = [];
  for (const d of devices) {
    const id = text(d.id);
    const kind = deviceKindOf(d);
    const label = labelOf(d);
    const allPorts = PORT_MAP[kind] ?? [];
    const connected = [...(usedPorts.get(id) ?? new Set<string>())];
    const open = allPorts.filter((p) => !connected.includes(p));
    if (connected.length === 0) unconnected.push(label);
    summaryDevices.push({ tag: label, kind, connected_ports: connected, open_ports: open });
    if (kind === "bioreactor" || kind === "membrane_bioreactor") {
      const missing: string[] = [];
      if (open.includes("jacket_in") || open.includes("jacket_out")) missing.push("heat_exchanger");
      if (kind === "bioreactor" && open.includes("dose")) missing.push("dosing_unit");
      if (kind === "bioreactor" && open.includes("air")) missing.push("air_compressor");
      if (missing.length) reactorsMissing.push({ tag: label, missing });
    }
  }
  return {
    plant: text(plant.name),
    device_count: devices.length,
    pipe_count: pipes.length,
    unconnected_devices: unconnected,
    reactors_missing_utilities: reactorsMissing,
    devices: summaryDevices.slice(0, 80),
    pipes: pipes.slice(0, 120),
  };
}

export async function runManageTool(name: string, args: Json, ctx: ToolContext): Promise<unknown> {
  if (name === "inspect_plant_pipes") {
    try {
      return await inspectPlantPipes(args, ctx);
    } catch (err) {
      console.error("ai-agent: inspect_plant_pipes failed", err);
      return { error: "Could not inspect the plant connections right now." };
    }
  }
  if (ctx.proposed) return { error: "One change at a time. The user has to answer the first one before you propose another." };
  try {
    if (name === "arrange_canvas") {
      const checked = await checkArrange(args, ctx);
      if ("error" in checked) return checked;
      const { plan, plantName } = checked;
      const proposal: Proposal = {
        tool: "arrange_canvas",
        device_id: "",
        unit: plantName,
        name: "arrange",
        plant_id: plan.plant_id,
        lines: arrangeLines(plan, plantName),
        params: { plan },
      };
      ctx.proposed = true;
      ctx.emit?.({ type: "confirm", proposal });
      return {
        status: "waiting_for_the_user",
        note: "The user now sees the rearrangement with Allow and Deny. Nothing has moved yet. Say in one short sentence how you will arrange it and stop.",
        style: plan.style,
        moves: plan.moves.map((m) => m.label),
      };
    }
    if (name === "delete_devices") {
      const checked = await checkDelete(args, ctx);
      if ("error" in checked) return checked;
      const { plan, plantName } = checked;
      const lines: ProposalLine[] = [
        { key: "plant", text: plantName },
        { key: "remove_units", text: plan.devices.map((d) => d.label).join(", ") },
      ];
      if (plan.pipe_count) lines.push({ key: "pipes", text: String(plan.pipe_count) });
      const proposal: Proposal = {
        tool: "delete_devices",
        device_id: plan.devices[0]?.id ?? "",
        unit: plan.devices.length === 1 ? plan.devices[0]!.label : `${plan.devices.length} units`,
        name: "delete",
        plant_id: plan.plant_id,
        lines,
        params: { plan },
      };
      ctx.proposed = true;
      ctx.emit?.({ type: "confirm", proposal });
      return {
        status: "waiting_for_the_user",
        note: "The user now sees the deletion proposal with Allow and Deny. Nothing is deleted yet. Say in one short sentence which units will be removed and stop.",
        remove: plan.devices.map((d) => d.label),
        pipes: plan.pipe_count,
      };
    }
    if (name === "update_device_settings") {
      const checked = await checkUpdate(args, ctx);
      if ("error" in checked) return checked;
      const { plan, plantName } = checked;
      const lines: ProposalLine[] = [
        { key: "plant", text: plantName },
        { key: "target_units", text: plan.devices.map((d) => d.label).join(", ") },
        ...summarizeSettings(plan.settings),
      ];
      const proposal: Proposal = {
        tool: "update_device_settings",
        device_id: plan.devices[0]?.id ?? "",
        unit: plan.devices.length === 1 ? plan.devices[0]!.label : `${plan.devices.length} units`,
        name: "settings",
        plant_id: plan.plant_id,
        lines,
        params: { plan },
      };
      ctx.proposed = true;
      ctx.emit?.({ type: "confirm", proposal });
      return {
        status: "waiting_for_the_user",
        note: "The user now sees the settings proposal with Allow and Deny. Nothing is saved yet. Say in one short sentence what will change and stop.",
        units: plan.devices.map((d) => d.label),
        settings: plan.settings,
      };
    }
    return { error: "Unknown tool." };
  } catch (err) {
    console.error("ai-agent: manage tool failed", err);
    return { error: "That could not be checked right now." };
  }
}

const ARRANGE_STYLES = new Set(["auto", "cascade", "row", "column", "grid"]);
const SIDES = new Set(["left", "right", "above", "below"]);
const coord = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= 100_000 ? Math.round(v) : undefined);

async function checkArrange(args: Json, ctx: ToolContext): Promise<{ plan: ArrangePlan; plantName: string } | Failure> {
  const loaded = await loadPlantAndDevices(args, ctx, false);
  if ("error" in loaded) return fail(loaded.code === "need_admin" ? "need_admin" : loaded.code, loaded.code === "need_admin" ? "Only plant owners and admins can rearrange the canvas." : loaded.error, loaded.params);
  const style = typeof args.style === "string" && ARRANGE_STYLES.has(args.style) ? (args.style as ArrangePlan["style"]) : null;
  if (args.style !== undefined && !style) return fail("arrange_bad", `Unknown style "${text(args.style)}". Use auto, cascade, row, column or grid.`);
  const rawMoves = Array.isArray(args.moves) ? args.moves.slice(0, MAX_MANAGE_UNITS) : [];
  if (!style && !rawMoves.length) return fail("arrange_bad", "Give a style for the whole plant, or the units to move.");
  if (!loaded.devices.length) return fail("arrange_empty", "This plant has no units on the canvas yet.");
  const find = (key: unknown) => matchDevices([key], loaded.devices, false).matched[0];
  const moves: ArrangeMove[] = [];
  for (const raw of rawMoves) {
    const m = asObject(raw);
    const d = find(m.unit);
    if (!d) return fail("no_unit", `There is no unit "${text(m.unit)}" on this plant. Call list_devices for the tags.`);
    const move: ArrangeMove = { id: text(d.id), label: labelOf(d) };
    if (m.next_to !== undefined) {
      const n = find(m.next_to);
      if (!n) return fail("no_unit", `There is no unit "${text(m.next_to)}" on this plant.`);
      if (text(n.id) === move.id) return fail("arrange_bad", "A unit cannot be placed next to itself.");
      move.next_to = { id: text(n.id), label: labelOf(n) };
      move.side = SIDES.has(text(m.side)) ? (text(m.side) as ArrangeMove["side"]) : "right";
      const gap = coord(m.gap);
      if (gap !== undefined) move.gap = Math.max(0, Math.min(2000, gap));
    }
    for (const k of ["dx", "dy", "x", "y"] as const) {
      const v = coord(m[k]);
      if (v !== undefined) move[k] = v;
    }
    if (!move.next_to && move.x === undefined && move.y === undefined && move.dx === undefined && move.dy === undefined) {
      return fail("arrange_bad", `Say where ${move.label} should go: next_to with a side, dx/dy, or x/y.`);
    }
    moves.push(move);
  }
  const columns = coord(args.columns);
  return {
    plantName: loaded.plantName,
    plan: {
      plant_id: loaded.plantId,
      style,
      ...(style === "grid" && columns ? { columns: Math.max(1, Math.min(8, columns)) } : {}),
      reorient: args.reorient !== false,
      moves,
    },
  };
}

function arrangeLines(plan: ArrangePlan, plantName: string): ProposalLine[] {
  const lines: ProposalLine[] = [{ key: "plant", text: plantName }];
  if (plan.style) lines.push({ key: `arrange_${plan.style}`, text: plan.columns ? String(plan.columns) : "" });
  for (const m of plan.moves.slice(0, 8)) {
    const where = m.next_to
      ? `${m.side} · ${m.next_to.label}`
      : m.x !== undefined || m.y !== undefined
        ? `${m.x ?? "·"}, ${m.y ?? "·"}`
        : `${m.dx ? `${m.dx > 0 ? "+" : ""}${m.dx}` : "0"} / ${m.dy ? `${m.dy > 0 ? "+" : ""}${m.dy}` : "0"}`;
    lines.push({ key: "move_unit", text: `${m.label} → ${where}` });
  }
  if (plan.moves.length > 8) lines.push({ key: "more_units", text: String(plan.moves.length - 8) });
  return lines;
}

export async function applyManageProposal(raw: unknown, ctx: ToolContext): Promise<Json> {
  const p = asObject(raw);
  const tool = text(p.tool);
  const plan = asObject(asObject(p.params).plan);
  if (tool === "delete_devices") {
    const devs = Array.isArray(plan.devices) ? plan.devices.map((d) => text(asObject(d).id)).filter(Boolean) : [];
    const checked = await checkDelete({ plant_id: plan.plant_id, units: devs }, { ...ctx, plantId: undefined });
    if ("error" in checked) return { ok: false, ...checked };
    await logAction(ctx, {
      tool: "delete_devices",
      plant_id: checked.plan.plant_id,
      count: checked.plan.devices.length,
    });
    return {
      ok: true,
      tool: "delete_devices",
      unit: checked.plan.devices.length === 1 ? checked.plan.devices[0]!.label : `${checked.plan.devices.length} units`,
      name: "delete",
      delete_plan: checked.plan as unknown as Json,
    };
  }
  if (tool === "arrange_canvas") {
    const moves = Array.isArray(plan.moves)
      ? plan.moves.map((raw) => {
          const m = asObject(raw);
          return { ...m, unit: text(m.id), next_to: m.next_to ? text(asObject(m.next_to).id) : undefined };
        })
      : [];
    const checked = await checkArrange(
      { plant_id: plan.plant_id, style: plan.style ?? undefined, columns: plan.columns, reorient: plan.reorient, moves },
      { ...ctx, plantId: undefined },
    );
    if ("error" in checked) return { ok: false, ...checked };
    await logAction(ctx, { tool: "arrange_canvas", plant_id: checked.plan.plant_id, style: checked.plan.style, moves: checked.plan.moves.length });
    return { ok: true, tool: "arrange_canvas", unit: checked.plantName, name: "arrange", arrange_plan: checked.plan as unknown as Json };
  }
  if (tool === "update_device_settings") {
    const devs = Array.isArray(plan.devices) ? plan.devices.map((d) => text(asObject(d).id)).filter(Boolean) : [];
    const checked = await checkUpdate({ plant_id: plan.plant_id, units: devs, settings: plan.settings }, { ...ctx, plantId: undefined });
    if ("error" in checked) return { ok: false, ...checked };
    await logAction(ctx, {
      tool: "update_device_settings",
      plant_id: checked.plan.plant_id,
      count: checked.plan.devices.length,
    });
    return {
      ok: true,
      tool: "update_device_settings",
      unit: checked.plan.devices.length === 1 ? checked.plan.devices[0]!.label : `${checked.plan.devices.length} units`,
      name: "settings",
      update_plan: checked.plan as unknown as Json,
    };
  }
  return { ok: false, error: "bad_request" };
}
