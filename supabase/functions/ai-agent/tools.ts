// Tools of the agent. Every call goes through the signed-in user's own
// Supabase client, so row level security decides what exists for the agent:
// it sees what the user sees and can write only where the user may write.

export type Json = Record<string, unknown>;

export interface QueryResult {
  data: unknown;
  error: { message: string } | null;
}

/** The small part of the Supabase query builder the tools use (also easy to fake in tests). */
export interface Query extends PromiseLike<QueryResult> {
  select(columns?: string): Query;
  eq(column: string, value: unknown): Query;
  in(column: string, values: unknown[]): Query;
  order(column: string, options?: { ascending?: boolean }): Query;
  limit(count: number): Query;
  insert(row: Json): Query;
}

export interface AgentDb {
  from(table: string): Query;
  rpc(fn: string, args?: Json): PromiseLike<QueryResult>;
}

export interface ToolContext {
  db: AgentDb;
  userId: string;
}

export interface ToolDefinition {
  type: "function";
  function: { name: string; description: string; parameters: Json };
}

const OPERATE_ROLES = new Set(["owner", "admin", "operator"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Sliders the agent may move, with the range the app's own controls allow. */
export const SLIDER_LIMITS: Readonly<Record<string, { min: number; max: number; unit: string }>> = {
  rotor: { min: 0, max: 300, unit: "rpm" },
  aerator: { min: 0, max: 100, unit: "%" },
  uvIntensity: { min: 0, max: 100, unit: "%" },
  temperature_setpoint: { min: 15, max: 50, unit: "°C" },
  ph_setpoint: { min: 4, max: 10, unit: "pH" },
};

const object = (properties: Json, required: string[] = []): Json => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

export const TOOLS: ToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "list_plants",
      description: "List the plants the user belongs to, with the user's role in each (owner, admin, operator or viewer).",
      parameters: object({}),
    },
  },
  {
    type: "function",
    function: {
      name: "list_devices",
      description:
        "List the units (bioreactors, vessels, pumps, valves and other fittings) the user can see, with tag, type, plant and the user's role on each. Pass plant_id to list one plant only.",
      parameters: object({ plant_id: { type: "string", description: "Plant id from list_plants (optional)." } }),
    },
  },
  {
    type: "function",
    function: {
      name: "get_device_state",
      description:
        "Latest sensor readings, switch states and slider values of one unit. Use it to answer questions about what a unit is doing now, and to find the exact switch and slider names before changing one.",
      parameters: object({ device_id: { type: "string", description: "Unit id from list_devices." } }, ["device_id"]),
    },
  },
  {
    type: "function",
    function: {
      name: "get_device_config",
      description: "Settings of one unit (geometry, ports, piping, controller platform and similar), without the wiring plan.",
      parameters: object({ device_id: { type: "string", description: "Unit id from list_devices." } }, ["device_id"]),
    },
  },
  {
    type: "function",
    function: {
      name: "get_wiring_plan",
      description:
        "The wiring plan saved on a unit that has a PLC (which signal goes to which module and terminal). Use it for wiring questions about this plant.",
      parameters: object({ device_id: { type: "string", description: "Unit id of the unit with the controller." } }, ["device_id"]),
    },
  },
  {
    type: "function",
    function: {
      name: "list_alarms",
      description: "Active alarms of one plant, with severity, unit, when they were raised and whether they are acknowledged.",
      parameters: object({ plant_id: { type: "string", description: "Plant id from list_plants." } }, ["plant_id"]),
    },
  },
  {
    type: "function",
    function: {
      name: "set_switch",
      description:
        "Switch an actuator on or off (for example a pump). Only after the user said yes to exactly this change; then pass confirmed=true. Only works for operators and above.",
      parameters: object(
        {
          device_id: { type: "string", description: "Unit id." },
          name: { type: "string", description: "Switch name exactly as listed by get_device_state." },
          on: { type: "boolean", description: "true = on, false = off." },
          confirmed: { type: "boolean", description: "true only after the user confirmed this change." },
        },
        ["device_id", "name", "on", "confirmed"],
      ),
    },
  },
  {
    type: "function",
    function: {
      name: "set_slider",
      description: `Move a setpoint or speed slider of a unit. Allowed names: ${Object.entries(SLIDER_LIMITS)
        .map(([name, l]) => `${name} (${l.min}-${l.max} ${l.unit})`)
        .join(", ")}. Only after the user said yes to exactly this change; then pass confirmed=true. Only works for operators and above.`,
      parameters: object(
        {
          device_id: { type: "string", description: "Unit id." },
          name: { type: "string", description: "Slider name." },
          value: { type: "number", description: "New value in the unit shown above." },
          confirmed: { type: "boolean", description: "true only after the user confirmed this change." },
        },
        ["device_id", "name", "value", "confirmed"],
      ),
    },
  },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function rows(result: QueryResult): Json[] {
  if (result.error) throw new Error(result.error.message);
  return Array.isArray(result.data) ? (result.data as Json[]) : [];
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asObject(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
}

/** "101-BR-101A" from a tag object, or the tag string as it is. */
export function tagOf(config: Json): string {
  const tag = config.tag;
  if (typeof tag === "string") return tag;
  const t = asObject(tag);
  if (text(t.full)) return text(t.full);
  const core = `${text(t.type)}${text(t.number) ? `-${text(t.number)}` : ""}${text(t.suffix)}`;
  return [text(t.area), core].filter(Boolean).join("-");
}

function limitText(value: unknown, max: number): { text: string; truncated: boolean } {
  const json = JSON.stringify(value) ?? "";
  return json.length > max ? { text: json.slice(0, max), truncated: true } : { text: json, truncated: false };
}

async function loadUnit(ctx: ToolContext, id: unknown): Promise<{ unit: Json; role: string } | null> {
  if (typeof id !== "string" || !UUID.test(id)) return null;
  const found = rows(await ctx.db.from("devices").select("id, name, type, plant_id, config").eq("id", id).limit(1));
  const unit = found[0];
  if (!unit) return null;
  const mine = rows(
    await ctx.db.from("device_members").select("role").eq("device_id", id).eq("user_id", ctx.userId).limit(1),
  );
  return { unit, role: text(mine[0]?.role) || "viewer" };
}

/** Newest row per name; `list` is ordered newest first. */
function latestByName(list: Json[]): Json[] {
  const seen = new Set<string>();
  const out: Json[] = [];
  for (const row of list) {
    const name = text(row.name);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push(row);
  }
  return out;
}

const NO_UNIT = { error: "There is no such unit, or the user has no access to it." };

// ---------------------------------------------------------------------------
// Executors
// ---------------------------------------------------------------------------

async function listPlants(ctx: ToolContext): Promise<unknown> {
  const result = await ctx.db.rpc("list_my_plants");
  return { plants: rows(result).map((p) => ({ id: p.id, name: p.name, my_role: p.role })) };
}

async function listDevices(args: Json, ctx: ToolContext): Promise<unknown> {
  let query = ctx.db.from("devices").select("id, name, type, plant_id, config").order("name", { ascending: true });
  if (args.plant_id !== undefined) {
    if (typeof args.plant_id !== "string" || !UUID.test(args.plant_id)) return { error: "plant_id is not a valid id." };
    query = query.eq("plant_id", args.plant_id);
  }
  const devices = rows(await query.limit(200));
  const ids = devices.map((d) => d.id);
  const roles = new Map<string, string>();
  if (ids.length) {
    const members = rows(await ctx.db.from("device_members").select("device_id, role").eq("user_id", ctx.userId).in("device_id", ids));
    for (const m of members) roles.set(text(m.device_id), text(m.role));
  }
  return {
    units: devices.map((d) => {
      const config = asObject(d.config);
      const controller = asObject(config.controller);
      return {
        id: d.id,
        name: d.name,
        type: d.type,
        kind: text(config.kind) || undefined,
        tag: tagOf(config) || undefined,
        plant_id: d.plant_id,
        my_role: roles.get(text(d.id)) ?? "viewer",
        controller: text(controller.platform) ? { platform: controller.platform, plc: controller.unit_id } : undefined,
      };
    }),
  };
}

async function getDeviceState(args: Json, ctx: ToolContext): Promise<unknown> {
  const loaded = await loadUnit(ctx, args.device_id);
  if (!loaded) return NO_UNIT;
  const id = text(loaded.unit.id);
  const recent = (table: string, column: string) =>
    ctx.db.from(table).select(`name, ${column}, created_at`).eq("device_id", id).order("created_at", { ascending: false }).limit(300);
  const [sensors, switches, sliders] = await Promise.all([
    recent("sensors", "value"),
    recent("actuator_switches", "state"),
    recent("actuator_sliders", "state"),
  ]);
  const config = asObject(loaded.unit.config);
  return {
    unit: { id, name: loaded.unit.name, type: loaded.unit.type, tag: tagOf(config) || undefined, my_role: loaded.role },
    sensors: latestByName(rows(sensors)).map((r) => ({ name: r.name, value: r.value, at: r.created_at })),
    switches: latestByName(rows(switches)).map((r) => ({ name: r.name, on: r.state, at: r.created_at })),
    sliders: latestByName(rows(sliders)).map((r) => ({ name: r.name, value: r.state, at: r.created_at })),
  };
}

async function getDeviceConfig(args: Json, ctx: ToolContext): Promise<unknown> {
  const loaded = await loadUnit(ctx, args.device_id);
  if (!loaded) return NO_UNIT;
  const { plc_plan: _plan, ...config } = asObject(loaded.unit.config);
  const limited = limitText(config, 6000);
  return { unit: { id: loaded.unit.id, name: loaded.unit.name, type: loaded.unit.type }, config_json: limited.text, truncated: limited.truncated };
}

async function getWiringPlan(args: Json, ctx: ToolContext): Promise<unknown> {
  const loaded = await loadUnit(ctx, args.device_id);
  if (!loaded) return NO_UNIT;
  const plan = asObject(loaded.unit.config).plc_plan;
  if (!plan) return { error: "No wiring plan is saved on this unit. The plan lives on the unit that has the PLC." };
  const limited = limitText(plan, 10000);
  return { unit: { id: loaded.unit.id, name: loaded.unit.name }, plan_json: limited.text, truncated: limited.truncated };
}

async function listAlarms(args: Json, ctx: ToolContext): Promise<unknown> {
  if (typeof args.plant_id !== "string" || !UUID.test(args.plant_id)) return { error: "plant_id is not a valid id." };
  const result = await ctx.db.rpc("list_plant_alarms", { p_plant_id: args.plant_id });
  return {
    alarms: rows(result).map((a) => ({
      device_id: a.device_id,
      kind: a.kind,
      signal: a.signal,
      severity: a.severity,
      value: a.value_label,
      raised_at: a.raised_at,
      acknowledged: Boolean(a.acked_at),
      acknowledged_by: a.acked_by_name,
    })),
  };
}

/** Shared checks of set_switch and set_slider; returns the unit or an error to hand back. */
async function writableUnit(args: Json, ctx: ToolContext): Promise<{ unit: Json; role: string } | { error: string }> {
  if (args.confirmed !== true) {
    return { error: "Not confirmed. Tell the user exactly what you will change and ask for a yes first." };
  }
  const loaded = await loadUnit(ctx, args.device_id);
  if (!loaded) return NO_UNIT;
  if (!OPERATE_ROLES.has(loaded.role)) {
    return { error: `The user is only a ${loaded.role} on this unit, so nothing can be changed here. Operators, admins and owners can.` };
  }
  return loaded;
}

async function lastState(ctx: ToolContext, table: string, deviceId: string, name: string): Promise<Json | null> {
  const found = rows(
    await ctx.db.from(table).select("state").eq("device_id", deviceId).eq("name", name).order("created_at", { ascending: false }).limit(1),
  );
  return found[0] ?? null;
}

async function logAction(ctx: ToolContext, detail: Json): Promise<void> {
  try {
    await ctx.db.rpc("ai_agent_log_action", { p_detail: detail });
  } catch (err) {
    console.error("ai-agent: could not log action", err);
  }
}

async function setSwitch(args: Json, ctx: ToolContext): Promise<unknown> {
  const checked = await writableUnit(args, ctx);
  if ("error" in checked) return checked;
  const name = text(args.name);
  if (typeof args.on !== "boolean") return { error: "on must be true or false." };
  const id = text(checked.unit.id);
  const before = await lastState(ctx, "actuator_switches", id, name);
  if (!before) return { error: `This unit has no switch called "${name}". Read the unit with get_device_state for the real names.` };
  const written = await ctx.db.from("actuator_switches").insert({ device_id: id, name, state: args.on, user_id: ctx.userId });
  if (written.error) return { error: "The change was not allowed or could not be saved." };
  await logAction(ctx, { tool: "set_switch", device_id: id, name, from: before.state, to: args.on });
  return { ok: true, unit: checked.unit.name, switch: name, was: before.state, now: args.on };
}

async function setSlider(args: Json, ctx: ToolContext): Promise<unknown> {
  const checked = await writableUnit(args, ctx);
  if ("error" in checked) return checked;
  const name = text(args.name);
  const limits = SLIDER_LIMITS[name];
  if (!limits) return { error: `"${name}" cannot be changed by the agent. Allowed: ${Object.keys(SLIDER_LIMITS).join(", ")}.` };
  const value = args.value;
  if (typeof value !== "number" || !Number.isFinite(value)) return { error: "value must be a number." };
  if (value < limits.min || value > limits.max) {
    return { error: `${name} must be between ${limits.min} and ${limits.max} ${limits.unit}.` };
  }
  const id = text(checked.unit.id);
  const before = await lastState(ctx, "actuator_sliders", id, name);
  if (!before) return { error: `This unit has no slider called "${name}". Read the unit with get_device_state for the real names.` };
  const written = await ctx.db.from("actuator_sliders").insert({ device_id: id, name, state: value, user_id: ctx.userId });
  if (written.error) return { error: "The change was not allowed or could not be saved." };
  await logAction(ctx, { tool: "set_slider", device_id: id, name, from: before.state, to: value });
  return { ok: true, unit: checked.unit.name, slider: name, unit_of_measure: limits.unit, was: before.state, now: value };
}

export async function runTool(name: string, args: Json, ctx: ToolContext): Promise<unknown> {
  try {
    switch (name) {
      case "list_plants":
        return await listPlants(ctx);
      case "list_devices":
        return await listDevices(args, ctx);
      case "get_device_state":
        return await getDeviceState(args, ctx);
      case "get_device_config":
        return await getDeviceConfig(args, ctx);
      case "get_wiring_plan":
        return await getWiringPlan(args, ctx);
      case "list_alarms":
        return await listAlarms(args, ctx);
      case "set_switch":
        return await setSwitch(args, ctx);
      case "set_slider":
        return await setSlider(args, ctx);
      default:
        return { error: `Unknown tool ${name}.` };
    }
  } catch (err) {
    console.error(`ai-agent: tool ${name} failed`, err);
    return { error: "That could not be read right now." };
  }
}
