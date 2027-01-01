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

import type { UiNavigation } from "./navigate.ts";

/** What the agent shows the user besides text: buttons to pick from, a change to allow or deny, or live UI navigation & spotlighting. */
export type UiEvent =
  | { type: "options"; options: string[]; multi?: boolean }
  | { type: "confirm"; proposal: Proposal }
  | { type: "navigate"; action: UiNavigation };

/** A change the agent proposes. Nothing is written until the user presses Allow. */
export type ProposalTool =
  | "set_switch"
  | "set_slider"
  | "fill_tank"
  | "drain_tank"
  | "set_alarm_limit"
  | "reset_alarm_limits"
  | "ack_alarms"
  | "save_webhook"
  | "test_webhook"
  | "delete_webhook"
  | "set_plc_active"
  | "run_shell_command"
  | "build_plant"
  | "delete_devices"
  | "update_device_settings"
  | "arrange_canvas";

/** One row on a proposal card, for actions that are more than one value: the website words the label. */
export interface ProposalLine {
  /** Label key (low, high, enabled, alarm, webhook ...), worded by the website in the user's language. */
  key: string;
  from?: string | number | boolean | null;
  to?: string | number | boolean | null;
  uom?: string;
  /** Plain text instead of from and to (an alarm, a webhook). */
  text?: string;
}

export interface Proposal {
  tool: ProposalTool;
  /** Unit id; empty for actions on a plant. */
  device_id: string;
  /** Title of the card: the tag of the unit (or its name), or the plant's name. */
  unit: string;
  /** What changes: a switch or slider name, "fill" or "drain", a rule kind, "webhook" ... */
  name: string;
  /** The new value; for a transfer the level in liters afterwards. */
  to?: boolean | number;
  from?: boolean | number | null;
  uom?: string;
  /** Liters to fill or drain (transfers only). The browser runs the procedure. */
  liters?: number;
  /** Plant the action belongs to. */
  plant_id?: string;
  /** More rows for the card. */
  lines?: ProposalLine[];
  /** What Allow sends back to the function for this action (never secrets). */
  params?: Json;
}

export interface ToolContext {
  db: AgentDb;
  userId: string;
  /** The plant the user is looking at; units there win when a tag exists twice. */
  plantId?: string;
  emit?: (event: UiEvent) => void;
  /** Set once a change was proposed in this question: one at a time. */
  proposed?: boolean;
  /** The chat so far, both sides (only while chatting, not on Allow). */
  userText?: string;
}

export interface ToolDefinition {
  type: "function";
  function: { name: string; description: string; parameters: Json };
}

export const OPERATE_ROLES = new Set(["owner", "admin", "operator"]);
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Sliders the agent may move, with the range the app's own controls allow. */
export const SLIDER_LIMITS: Readonly<Record<string, { min: number; max: number; unit: string }>> = {
  rotor: { min: 0, max: 300, unit: "rpm" },
  aerator: { min: 0, max: 100, unit: "%" },
  uvIntensity: { min: 0, max: 100, unit: "%" },
  temperature_setpoint: { min: 15, max: 50, unit: "°C" },
  ph_setpoint: { min: 4, max: 10, unit: "pH" },
};

/** Every unit tool takes the unit's tag; the id is optional. Tags survive a conversation, ids do not. */
export const UNIT_PROPS: Json = {
  unit: {
    type: "string",
    description:
      "Tag of the unit, for example 101-BR-101A (its name works too). Use the tag the user gave or list_devices showed.",
  },
  device_id: { type: "string", description: "Unit id from list_devices (optional; the tag is enough)." },
};

/** How much to move: exactly one of these. The tool does the arithmetic, so the model never has to. */
const AMOUNT_PROPS = (verb: string, _bound: string): Json => ({
  liters: { type: "number", description: `Liters to ${verb}.` },
  percent: {
    type: "number",
    description: `Share of the tank's CAPACITY to ${verb}: 20 means 20 % of the whole tank (300 L in a 1500 L tank), not 20 % of the current level.`,
  },
  to_percent: {
    type: "number",
    description: `Level to end at, in % of the capacity (0-100). "Fill it up" = 100, "empty it" = 0, "half full" = 50.`,
  },
});

export const object = (properties: Json, required: string[] = []): Json => ({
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
      parameters: object(UNIT_PROPS),
    },
  },
  {
    type: "function",
    function: {
      name: "get_device_config",
      description: "Settings of one unit (geometry, ports, piping, controller platform and similar), without the wiring plan.",
      parameters: object(UNIT_PROPS),
    },
  },
  {
    type: "function",
    function: {
      name: "get_wiring_plan",
      description:
        "The wiring plan saved on a unit that has a PLC (which signal goes to which module and terminal). Use it for wiring questions about this plant.",
      parameters: object(UNIT_PROPS),
    },
  },
  {
    type: "function",
    function: {
      name: "list_alarms",
      description: "Active alarms of one plant, with severity, unit, when they were raised and whether they are acknowledged.",
      parameters: object({ plant_id: { type: "string", description: "Plant id from list_plants (default: the plant on screen)." } }),
    },
  },
  {
    type: "function",
    function: {
      name: "set_switch",
      description:
        "Propose switching an actuator on or off (for example a pump). Nothing changes yet: the user sees Allow and Deny buttons and decides. Only works for operators and above. Afterwards say in one short sentence what you propose, then stop.",
      parameters: object(
        {
          ...UNIT_PROPS,
          name: { type: "string", description: "Switch name exactly as listed by get_device_state." },
          on: { type: "boolean", description: "true = on, false = off." },
        },
        ["name", "on"],
      ),
    },
  },
  {
    type: "function",
    function: {
      name: "set_slider",
      description: `Propose moving a setpoint or speed slider of a unit. Nothing changes yet: the user sees Allow and Deny buttons and decides. Allowed names: ${Object.entries(SLIDER_LIMITS)
        .map(([name, l]) => `${name} (${l.min}-${l.max} ${l.unit})`)
        .join(", ")}. Only works for operators and above. Afterwards say in one short sentence what you propose, then stop.`,
      parameters: object(
        {
          ...UNIT_PROPS,
          name: { type: "string", description: "Slider name." },
          value: { type: "number", description: "New value in the unit shown above." },
        },
        ["name", "value"],
      ),
    },
  },
  {
    type: "function",
    function: {
      name: "fill_tank",
      description:
        "Propose filling a bioreactor with water through its pipes by this many liters. After the user presses Allow, the app runs the real fill (pipes, pumps, water animation). Only bioreactors, only operators and above. Afterwards say in one short sentence what you propose, then stop. Never say it is done or that it worked: the app may find a closed valve or a stopped pump.",
      parameters: object({ ...UNIT_PROPS, ...AMOUNT_PROPS("add", "at least") }),
    },
  },
  {
    type: "function",
    function: {
      name: "drain_tank",
      description:
        "Propose draining a bioreactor by this many liters through its outlet pipes. After the user presses Allow, the app runs the real drain (pipes, valves, water animation). Only bioreactors, only operators and above. Afterwards say in one short sentence what you propose, then stop. Never say it is done or that it worked.",
      parameters: object({ ...UNIT_PROPS, ...AMOUNT_PROPS("drain", "at most") }),
    },
  },
  {
    type: "function",
    function: {
      name: "offer_options",
      description:
        "Show the user clickable choices instead of typing a bulleted list in text. Set multi: true whenever the user may pick one or MORE items (for example fixes to apply, missing utilities to add, sensors/probes to measure, or equipment to remove) so they get checkboxes and a Send button. Short labels (at most 8). Afterwards stop and wait: their selection comes back as the next message.",
      parameters: object(
        {
          options: { type: "array", items: { type: "string" }, maxItems: 8, description: "Choice labels." },
          multi: { type: "boolean", description: "True for multi-select checkboxes with a Send button; false (default) for single-click pills." },
        },
        ["options"],
      ),
    },
  },
];

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

export function rows(result: QueryResult): Json[] {
  if (result.error) throw new Error(result.error.message);
  return Array.isArray(result.data) ? (result.data as Json[]) : [];
}

export function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function asObject(value: unknown): Json {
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

export async function loadUnit(ctx: ToolContext, id: unknown): Promise<{ unit: Json; role: string } | null> {
  if (typeof id !== "string" || !UUID.test(id)) return null;
  const found = rows(await ctx.db.from("devices").select("id, name, type, plant_id, config").eq("id", id).limit(1));
  const unit = found[0];
  if (!unit) return null;
  const mine = rows(
    await ctx.db.from("device_members").select("role").eq("device_id", id).eq("user_id", ctx.userId).limit(1),
  );
  return { unit, role: text(mine[0]?.role) || "viewer" };
}

/** A refusal: `error` is for the model, `code` and `params` let the website word it kindly in the user's language. */
export type Failure = { error: string; code: string; params?: Json };
export const fail = (code: string, error: string, params?: Json): Failure => ({ error, code, ...(params ? { params } : {}) });

const normalise = (value: string): string => value.trim().toUpperCase().replace(/\s+/g, "");

/**
 * The unit a tool call means: by id when the id is valid and visible, otherwise by
 * tag or name. Tags are what the user says and what stays in the chat; ids are not
 * kept between questions, so the model often has none.
 */
export async function findUnit(ctx: ToolContext, args: Json): Promise<{ unit: Json; role: string } | { error: string }> {
  if (typeof args.device_id === "string" && UUID.test(args.device_id)) {
    const byId = await loadUnit(ctx, args.device_id);
    if (byId) return byId;
  }
  const query = typeof args.unit === "string" ? args.unit : typeof args.device_id === "string" ? args.device_id : "";
  const want = normalise(query);
  if (!want) return { error: `${NO_UNIT.error} Pass the unit's tag, for example 101-BR-101A.` };

  const devices = rows(await ctx.db.from("devices").select("id, name, type, plant_id, config").limit(500));
  const label = (d: Json) => ({ tag: tagOf(asObject(d.config)) || undefined, name: d.name, type: d.type, plant_id: d.plant_id });
  // A PLC is called by its own tag (101-PLC-101A); it belongs to the unit that carries it.
  const plcOf = (d: Json) => normalise(text(asObject(asObject(d.config).controller).unit_id));
  const exact = devices.filter((d) => normalise(tagOf(asObject(d.config))) === want || normalise(text(d.name)) === want || plcOf(d) === want);
  let hits = exact;
  if (!hits.length && want.length >= 3) {
    hits = devices.filter((d) => normalise(tagOf(asObject(d.config))).includes(want) || normalise(text(d.name)).includes(want));
  }
  if (!hits.length) {
    return { error: `${NO_UNIT.error} No unit with the tag or name "${query}". Use list_devices to see the user's units.` };
  }
  if (hits.length > 1 && ctx.plantId) {
    const here = hits.filter((d) => d.plant_id === ctx.plantId);
    if (here.length) hits = here;
  }
  if (hits.length > 1) {
    return { error: `More than one unit matches "${query}". Ask the user which one.`, candidates: hits.slice(0, 8).map(label) } as { error: string };
  }
  const found = await loadUnit(ctx, text(hits[0]!.id));
  return found ?? { error: NO_UNIT.error };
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

export const NO_UNIT = { error: "There is no such unit, or the user has no access to it." };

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
      const bio = asObject(config.bioreactor);
      const rawPorts = Array.isArray(bio.ports)
        ? bio.ports
        : Array.isArray(config.ports)
          ? config.ports
          : [];
      const portSensors = rawPorts
        .map((p) => (typeof p === "string" ? p : text(asObject(p).kind)))
        .filter((k) => Boolean(k) && k !== "dose");
      return {
        id: d.id,
        name: d.name,
        type: d.type,
        kind: text(config.kind) || undefined,
        sensor_kind: text(config.sensorKind) || undefined,
        sensors: portSensors.length ? portSensors : undefined,
        tag: tagOf(config) || undefined,
        plant_id: d.plant_id,
        my_role: roles.get(text(d.id)) ?? "viewer",
        controller: text(controller.platform) ? { platform: controller.platform, plc: controller.unit_id } : undefined,
      };
    }),
  };
}

async function getDeviceState(args: Json, ctx: ToolContext): Promise<unknown> {
  const loaded = await findUnit(ctx, args);
  if ("error" in loaded) return loaded;
  const id = text(loaded.unit.id);
  const recent = (table: string, column: string) =>
    ctx.db.from(table).select(`name, ${column}, created_at`).eq("device_id", id).order("created_at", { ascending: false }).limit(300);
  const [sensors, switches, sliders] = await Promise.all([
    recent("sensors", "value"),
    recent("actuator_switches", "state"),
    recent("actuator_sliders", "state"),
  ]);
  const config = asObject(loaded.unit.config);
  const sliderList = latestByName(rows(sliders));
  const waterLevel = sliderList.find((r) => r.name === "water_level");
  const capacity = tankCapacityL(config);
  return {
    unit: { id, name: loaded.unit.name, type: loaded.unit.type, tag: tagOf(config) || undefined, my_role: loaded.role },
    // Water in the tank (bioreactors): what fill_tank and drain_tank work with.
    water: waterLevel
      ? { capacity_l: capacity, level_l: Math.round((Number(waterLevel.state) / 100) * capacity), level_percent: Number(waterLevel.state) }
      : undefined,
    sensors: latestByName(rows(sensors)).map((r) => ({ name: r.name, value: r.value, at: r.created_at })),
    switches: latestByName(rows(switches)).map((r) => ({ name: r.name, on: r.state, at: r.created_at })),
    sliders: sliderList.map((r) => ({ name: r.name, value: r.state, at: r.created_at })),
  };
}

async function getDeviceConfig(args: Json, ctx: ToolContext): Promise<unknown> {
  const loaded = await findUnit(ctx, args);
  if ("error" in loaded) return loaded;
  const { plc_plan: _plan, ...config } = asObject(loaded.unit.config);
  const limited = limitText(config, 6000);
  return { unit: { id: loaded.unit.id, name: loaded.unit.name, type: loaded.unit.type }, config_json: limited.text, truncated: limited.truncated };
}

async function getWiringPlan(args: Json, ctx: ToolContext): Promise<unknown> {
  const loaded = await findUnit(ctx, args);
  if ("error" in loaded) return loaded;
  const plan = asObject(loaded.unit.config).plc_plan;
  if (!plan) return { error: "No wiring plan is saved on this unit. The plan lives on the unit that has the PLC." };
  const limited = limitText(plan, 10000);
  return { unit: { id: loaded.unit.id, name: loaded.unit.name }, plan_json: limited.text, truncated: limited.truncated };
}

async function listAlarms(args: Json, ctx: ToolContext): Promise<unknown> {
  const plantId = typeof args.plant_id === "string" ? args.plant_id : ctx.plantId;
  if (!plantId || !UUID.test(plantId)) return { error: "plant_id is missing or not a valid id." };
  const result = await ctx.db.rpc("list_plant_alarms", { p_plant_id: plantId });
  const list = rows(result);
  const ids = [...new Set(list.map((a) => text(a.device_id)).filter(Boolean))];
  const tags = new Map<string, string>();
  if (ids.length) {
    for (const d of rows(await ctx.db.from("devices").select("id, name, config").in("id", ids))) {
      tags.set(text(d.id), tagOf(asObject(d.config)) || text(d.name));
    }
  }
  return {
    alarms: list.map((a) => ({
      alarm_id: a.id,
      unit: tags.get(text(a.device_id)),
      can_acknowledge: Boolean(a.can_ack),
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

async function lastState(ctx: ToolContext, table: string, deviceId: string, name: string): Promise<Json | null> {
  const found = rows(
    await ctx.db.from(table).select("state").eq("device_id", deviceId).eq("name", name).order("created_at", { ascending: false }).limit(1),
  );
  return found[0] ?? null;
}

export async function logAction(ctx: ToolContext, detail: Json): Promise<void> {
  try {
    await ctx.db.rpc("ai_agent_log_action", { p_detail: detail });
  } catch (err) {
    console.error("ai-agent: could not log action", err);
  }
}

/** What a change needs: operator rights, a switch or slider that exists, and a value in range. */
async function checkChange(
  ctx: ToolContext,
  loaded: { unit: Json; role: string },
  tool: "set_switch" | "set_slider",
  name: string,
  to: unknown,
): Promise<{ from: boolean | number; uom?: string } | Failure> {
  if (!OPERATE_ROLES.has(loaded.role)) {
    return fail("viewer", `The user is only a ${loaded.role} on this unit, so nothing can be changed here. Operators, admins and owners can.`, { role: loaded.role });
  }
  const id = text(loaded.unit.id);
  if (tool === "set_switch") {
    if (typeof to !== "boolean") return fail("bad_value", "on must be true or false.");
    const before = await lastState(ctx, "actuator_switches", id, name);
    if (!before) return fail("unknown_name", `This unit has no switch called "${name}". Read the unit with get_device_state for the real names.`, { name });
    return { from: Boolean(before.state) };
  }
  const limits = SLIDER_LIMITS[name];
  if (!limits) return fail("name_not_allowed", `"${name}" cannot be changed by the agent. Allowed: ${Object.keys(SLIDER_LIMITS).join(", ")}.`, { name });
  if (typeof to !== "number" || !Number.isFinite(to)) return fail("bad_value", "value must be a number.");
  if (to < limits.min || to > limits.max) {
    return fail("out_of_range", `${name} must be between ${limits.min} and ${limits.max} ${limits.unit}.`, { name, min: limits.min, max: limits.max, uom: limits.unit });
  }
  const before = await lastState(ctx, "actuator_sliders", id, name);
  if (!before) return fail("unknown_name", `This unit has no slider called "${name}". Read the unit with get_device_state for the real names.`, { name });
  return { from: Number(before.state), uom: limits.unit };
}

/** set_switch / set_slider: checks the change and hands it to the user. Nothing is written here. */
async function proposeChange(tool: "set_switch" | "set_slider", args: Json, ctx: ToolContext): Promise<unknown> {
  if (ctx.proposed) return { error: "One change at a time. The user has to answer the first one before you propose another." };
  const loaded = await findUnit(ctx, args);
  if ("error" in loaded) return loaded;
  const name = text(args.name);
  const to = tool === "set_switch" ? args.on : args.value;
  const checked = await checkChange(ctx, loaded, tool, name, to);
  if ("error" in checked) return checked;
  const proposal: Proposal = {
    tool,
    device_id: text(loaded.unit.id),
    unit: tagOf(asObject(loaded.unit.config)) || text(loaded.unit.name),
    name,
    to: to as boolean | number,
    from: checked.from,
    ...(checked.uom ? { uom: checked.uom } : {}),
  };
  ctx.proposed = true;
  ctx.emit?.({ type: "confirm", proposal });
  return {
    status: "waiting_for_the_user",
    note: "The user now sees Allow and Deny buttons. Nothing has changed yet. Say in one short sentence what you propose (unit, setting, from, to) and stop. Do not say it is done.",
    proposal: { unit: proposal.unit, name, from: proposal.from, to: proposal.to },
  };
}

/**
 * The user pressed Allow. Everything is checked again with the user's own login (the
 * role, the limits, the current value), so a forged request can do no more than the
 * user could do anyway.
 */
export async function applyProposal(raw: unknown, ctx: ToolContext): Promise<Json> {
  const p = asObject(raw);
  const tool = p.tool;
  if (tool === "fill_tank" || tool === "drain_tank") return await applyTransfer(tool, p, ctx);
  if ((tool !== "set_switch" && tool !== "set_slider") || typeof p.device_id !== "string" || typeof p.name !== "string") {
    return { ok: false, error: "bad_request" };
  }
  const loaded = await loadUnit(ctx, p.device_id);
  if (!loaded) return { ok: false, ...fail("no_unit", NO_UNIT.error) };
  const checked = await checkChange(ctx, loaded, tool, p.name, p.to);
  if ("error" in checked) return { ok: false, ...checked };
  const table = tool === "set_switch" ? "actuator_switches" : "actuator_sliders";
  const id = text(loaded.unit.id);
  const written = await ctx.db.from(table).insert({ device_id: id, name: p.name, state: p.to, user_id: ctx.userId });
  if (written.error) return { ok: false, ...fail("not_saved", "The change was not allowed or could not be saved.") };
  const unit = tagOf(asObject(loaded.unit.config)) || text(loaded.unit.name);
  await logAction(ctx, { tool, device_id: id, name: p.name, from: checked.from, to: p.to });
  return { ok: true, tool, unit, name: p.name, from: checked.from, to: p.to, ...(checked.uom ? { uom: checked.uom } : {}) };
}

/**
 * Tank size in liters, read the way the app reads it (parseBioreactorConfig): the settings
 * are saved under `config.bioreactor` (older units: at the top of the config), 1000 L when
 * there is no volume.
 */
function tankCapacityL(config: Json): number {
  const nested = asObject(config.bioreactor);
  const m3 = typeof nested.volume_m3 === "number" ? nested.volume_m3 : config.volume_m3;
  return typeof m3 === "number" && Number.isFinite(m3) && m3 > 0 ? m3 * 1000 : 1000;
}

type TransferTool = "fill_tank" | "drain_tank";

/** What a fill or drain needs: a bioreactor, operator rights, and an amount that fits the tank. */
async function checkTransfer(
  ctx: ToolContext,
  loaded: { unit: Json; role: string },
  tool: TransferTool,
  amount: Json,
): Promise<{ from: number; to: number; liters: number } | Failure> {
  if (loaded.unit.type !== "bioreactor") {
    return fail("not_bioreactor", "Filling and draining works on bioreactors only.");
  }
  if (!OPERATE_ROLES.has(loaded.role)) {
    return fail("viewer", `The user is only a ${loaded.role} on this unit, so nothing can be changed here. Operators, admins and owners can.`, { role: loaded.role });
  }
  const capacity = tankCapacityL(asObject(loaded.unit.config));
  const level = await lastState(ctx, "actuator_sliders", text(loaded.unit.id), "water_level");
  const from = level ? Math.round((Number(level.state) / 100) * capacity) : 0;
  // The amount comes as liters, as a share of the tank, or as the level to end at.
  let liters: number | null = null;
  if (typeof amount.liters === "number") liters = amount.liters;
  else if (typeof amount.percent === "number") liters = (capacity * amount.percent) / 100;
  else if (typeof amount.to_percent === "number" && amount.to_percent >= 0 && amount.to_percent <= 100) {
    const target = (capacity * amount.to_percent) / 100;
    liters = tool === "fill_tank" ? target - from : from - target;
    if (liters < 0.5) {
      return fail("already_there", `The tank is already ${tool === "fill_tank" ? "at or above" : "at or below"} ${amount.to_percent} % (${from} of ${capacity} L).`, { percent: amount.to_percent });
    }
  }
  if (liters === null || !Number.isFinite(liters) || Math.round(liters) <= 0) {
    return fail("bad_amount", "Give liters, percent or to_percent as a number above 0.");
  }
  liters = Math.round(liters);
  if (liters > capacity) return fail("too_much", `The tank holds ${capacity} L, so ${liters} L is too much.`, { capacity, liters });
  const to = tool === "fill_tank" ? Math.min(capacity, from + liters) : Math.max(0, from - liters);
  if (tool === "fill_tank" && to <= from) return fail("already_full", `The tank is already full (${from} of ${capacity} L).`);
  if (tool === "drain_tank" && to >= from) return fail("already_empty", "The tank is already empty.");
  return { from, to, liters: Math.round(Math.abs(to - from)) };
}

/** fill_tank / drain_tank: checks the request and hands it to the user. The browser runs it after Allow. */
async function proposeTransfer(tool: TransferTool, args: Json, ctx: ToolContext): Promise<unknown> {
  if (ctx.proposed) return { error: "One change at a time. The user has to answer the first one before you propose another." };
  const loaded = await findUnit(ctx, args);
  if ("error" in loaded) return loaded;
  const checked = await checkTransfer(ctx, loaded, tool, args);
  if ("error" in checked) return checked;
  const proposal: Proposal = {
    tool,
    device_id: text(loaded.unit.id),
    unit: tagOf(asObject(loaded.unit.config)) || text(loaded.unit.name),
    name: tool === "fill_tank" ? "fill" : "drain",
    to: checked.to,
    from: checked.from,
    uom: "L",
    liters: checked.liters,
  };
  ctx.proposed = true;
  ctx.emit?.({ type: "confirm", proposal });
  return {
    status: "waiting_for_the_user",
    note: "The user now sees Allow and Deny buttons. Nothing has happened yet. Say in one short sentence what you propose (unit, fill or drain, how many liters, level before and after) and stop. Do not say it is done.",
    proposal: { unit: proposal.unit, action: proposal.name, liters: proposal.liters, level_before_l: checked.from, level_after_l: checked.to },
  };
}

/** Allow on a fill or drain: checked again and logged here, then the browser runs the procedure. */
async function applyTransfer(tool: TransferTool, p: Json, ctx: ToolContext): Promise<Json> {
  if (typeof p.device_id !== "string") return { ok: false, error: "bad_request" };
  const loaded = await loadUnit(ctx, p.device_id);
  if (!loaded) return { ok: false, ...fail("no_unit", NO_UNIT.error) };
  // The browser sends the liters the user saw on the card.
  const checked = await checkTransfer(ctx, loaded, tool, { liters: p.liters });
  if ("error" in checked) return { ok: false, ...checked };
  const unit = tagOf(asObject(loaded.unit.config)) || text(loaded.unit.name);
  await logAction(ctx, { tool, device_id: text(loaded.unit.id), liters: checked.liters, from: checked.from, to: checked.to });
  return { ok: true, tool, unit, name: tool === "fill_tank" ? "fill" : "drain", liters: checked.liters, from: checked.from, to: checked.to, uom: "L" };
}

function offerOptions(args: Json, ctx: ToolContext): unknown {
  const raw = Array.isArray(args.options) ? args.options : [];
  const options = [...new Set(raw.filter((o): o is string => typeof o === "string").map((o) => o.trim().slice(0, 60)).filter(Boolean))].slice(0, 8);
  if (options.length < 2) return { error: "Give at least two options." };
  const multi = args.multi === true;
  ctx.emit?.({ type: "options", options, ...(multi ? { multi: true } : {}) });
  return {
    status: "shown",
    note: multi
      ? "The user now sees checkboxes and a Send button. Stop now and do NOT repeat the options as a text list."
      : "The user now sees the options as buttons. Stop now and do NOT repeat the options as a text list.",
  };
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
      case "set_slider":
        return await proposeChange(name, args, ctx);
      case "fill_tank":
      case "drain_tank":
        return await proposeTransfer(name, args, ctx);
      case "offer_options":
        return offerOptions(args, ctx);
      default:
        return { error: `Unknown tool ${name}.` };
    }
  } catch (err) {
    console.error(`ai-agent: tool ${name} failed`, err);
    return { error: "That could not be read right now." };
  }
}
