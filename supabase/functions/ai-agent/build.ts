// Building plants from text: Opi proposes a whole build (a new plant or more units
// for an existing one, plus the pipes between them) as ONE Allow card. The server
// checks the plan here, twice (when proposing and again on Allow); the browser then
// creates it with the same functions the Add Plant button and the device library use,
// so every unit gets the app's normal default settings and its place on the canvas.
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

export const MAX_BUILD_UNITS = 80;
export const MAX_BUILD_PIPES = 160;

const VALID_ROTATIONS = new Set([0, 90, 180, 270]);
const FLIPPABLE_KINDS = new Set([
  "fork2",
  "fork3",
  "pump",
  "water_source",
  "water_sink",
  "air_compressor",
  "jacket_utility",
  "dose_utility",
  "coagulant_utility",
  "membrane_cell",
  "storage_tank",
  "uv_reactor",
  "clarifier",
  "sensor",
]);

/** What Opi can place, with the ports each one has (the same handles the canvas uses). */
export const UNIT_PORTS: Readonly<Record<string, readonly string[]>> = {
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
  storage_tank: ["inlet", "outlet", "dose", "jacket_in", "jacket_out"],
  uv_reactor: ["inlet", "outlet"],
  clarifier: ["inlet", "outlet", "sludge", "dose", "jacket_in", "jacket_out"],
  cross: ["n", "s", "e", "w"],
  fork2: ["stem", "left", "right"],
  fork3: ["stem", "left", "center", "right"],
};
const UNIT_KINDS = Object.keys(UNIT_PORTS);
/** Ports that only take flow in, and ports that only give flow out (pipes run out -> in). */
const IN_ONLY: Readonly<Record<string, readonly string[]>> = {
  bioreactor: ["inlet", "jacket_in", "air", "dose"],
  membrane_bioreactor: ["inlet", "jacket_in"],
  pump: ["inlet"],
  water_sink: ["inlet"],
  storage_tank: ["inlet", "dose", "jacket_in"],
  uv_reactor: ["inlet"],
  clarifier: ["inlet", "dose", "jacket_in"],
};
const OUT_ONLY: Readonly<Record<string, readonly string[]>> = {
  bioreactor: ["outlet", "jacket_out"],
  membrane_bioreactor: ["outlet", "permeate", "jacket_out"],
  pump: ["outlet"],
  water_source: ["outlet"],
  air_compressor: ["outlet"],
  dose_utility: ["outlet"],
  coagulant_utility: ["outlet"],
  storage_tank: ["outlet", "jacket_out"],
  uv_reactor: ["outlet"],
  clarifier: ["outlet", "sludge", "jacket_out"],
};
export const SENSOR_KINDS = [
  "temperature",
  "ph",
  "dissolvedOxygen",
  "orp",
  "conductivity",
  "turbidity",
  "ammonia",
  "nitrate",
  "chlorine",
  "cod",
  "pressure",
  "flow",
  "level",
  "levelHydrostatic",
  "floatLevel",
];
const ARCHITECTURES = ["submerged_hollow_fiber", "submerged_flat_sheet", "slurry_photoreactor", "circular_clarifier", "lamella_clarifier", "flocculating_clarifier"];
const TAG = /^[A-Z0-9][A-Z0-9_/]*(-[A-Z0-9_/]+){0,3}$/;

export const BUILD_TOOLS: ToolDefinition[] = [
  {
    type: "function",
    function: {
      name: "build_plant",
      description:
        "Propose creating a NEW plant and/or placing units on a plant and connecting them with pipes, all in one step. The user sees the whole build and presses Allow; then the app creates it with default settings and opens the Plant view. Use it once the user has said or picked what to build; for a vague request ('create a plant for me') first ask with offer_options. Every unit gets a short ref (r1, p1 ...) that pipes use; pipes can also name existing units of the plant by tag. Pipes run from an outlet to an inlet. Plant owners only for existing plants; anyone may create a new plant.",
      parameters: object(
        {
          new_plant_name: { type: "string", description: "Name of a NEW plant to create (leave out to build on the plant on screen or plant_id)." },
          plant_id: { type: "string", description: "Existing plant to build on (optional; the plant on screen is the default)." },
          units: {
            type: "array",
            maxItems: MAX_BUILD_UNITS,
            items: object(
              {
                ref: { type: "string", description: "Short id inside this build, for example r1, p1, v1." },
                kind: { type: "string", enum: UNIT_KINDS, description: "What to place." },
                tag: { type: "string", description: "Tag, for example BR-101 or 100-P-101. Leave out to number it automatically." },
                service: { type: "string", description: "Short service text, for example 'Seed fermentor'." },
                volume_l: { type: "number", description: "Bioreactors: working volume in liters." },
                shape: { type: "string", enum: ["capsule", "slender"], description: "Bioreactors: vessel shape." },
                sensor_kind: { type: "string", enum: SENSOR_KINDS, description: "Inline sensors: what it measures." },
                architecture: {
                  type: "string",
                  enum: ARCHITECTURES,
                  description: "Membrane bioreactors: membrane type. Clarifiers: circular_clarifier (default), lamella_clarifier (plate pack, ferric dosing), flocculating_clarifier (paddle flocculator, polymer dosing).",
                },
                measure: {
                  type: "array",
                  maxItems: 7,
                  items: { type: "string", enum: SENSOR_KINDS },
                  description: "Bioreactors, storage tanks and clarifiers: the probes in the lid / bridge nozzles (for example temperature, ph, dissolvedOxygen, turbidity, level). Storage tanks hold 0 to 4 sensors and have no stirrer. Leave out for the default.",
                },
                stirrer: { type: "boolean", description: "Bioreactors: with a stirrer (default true)." },
                aerator: { type: "boolean", description: "Bioreactors: with aeration (default true)." },
                thermal_jacket: { type: "boolean", description: "Bioreactors: with a heating/cooling jacket (default true). Storage tanks and clarifiers: default false." },
                dosing: { type: "boolean", description: "Bioreactors: with an acid/base dosing port (default true). Storage tanks: dosing nozzle (default false). Clarifiers: coagulant dosing nozzle (default on for lamella and flocculating)." },
                with_heat_exchanger: { type: "boolean", description: "Set true to automatically add and pipe a dedicated jacket_utility (heat exchanger) loop to this reactor." },
                with_dosing_unit: { type: "boolean", description: "Bioreactors: set true to automatically add and pipe a dedicated dose_utility (dosing pump) to this reactor." },
                with_air_compressor: { type: "boolean", description: "Bioreactors: set true to automatically add and pipe a dedicated air_compressor to this reactor." },
                dose_side: { type: "string", enum: ["left", "right"], description: "Bioreactors: which side of the lid holds the dosing inlet port (default right when dosing is enabled)." },
                inlet_dir: { type: "string", enum: ["left", "straight", "right"], description: "Bioreactors: optional top inlet elbow direction. Leave out for automatic clean routing." },
                outlet_dir: { type: "string", enum: ["left", "straight", "right"], description: "Bioreactors: optional bottom outlet elbow direction. Leave out for automatic clean routing." },
                rotation: { type: "number", enum: [0, 90, 180, 270], description: "Fittings only: optional clockwise rotation in degrees (0, 90, 180, 270). Leave out for automatic orientation." },
                flip: { type: "boolean", description: "Fittings only: optional horizontal mirror (vertical for forks). Leave out for automatic orientation." },
              },
              ["ref", "kind"],
            ),
          },
          pipes: {
            type: "array",
            maxItems: MAX_BUILD_PIPES,
            items: object(
              {
                from: { type: "string", description: "ref of a new unit, or the tag of an existing unit." },
                from_port: { type: "string", description: "Port on 'from' (default outlet). Bioreactor: outlet or jacket_out." },
                to: { type: "string", description: "ref of a new unit, or the tag of an existing unit." },
                to_port: { type: "string", description: "Port on 'to' (default inlet). Bioreactor: inlet, jacket_in, air or dose." },
              },
              ["from", "to"],
            ),
          },
          attach_utilities: object({
            reactors: {
              type: "array",
              items: { type: "string" },
              description: "Tags of existing reactors to equip (e.g. ['FER-BR-01']), or ['all'] for every reactor in the plant.",
            },
            heat_exchanger: { type: "boolean", description: "Add a dedicated jacket_utility loop to each target reactor that does not already have one." },
            dosing_unit: { type: "boolean", description: "Add a dedicated dose_utility to each target bioreactor that does not already have one." },
            air_compressor: { type: "boolean", description: "Add a dedicated air_compressor to each target bioreactor that does not already have one." },
          }),
        },
        [],
      ),
    },
  },
];

export type BuildUnit = {
  ref: string;
  kind: string;
  tag: string | null;
  service?: string;
  volume_l?: number;
  shape?: "capsule" | "slender";
  sensor_kind?: string;
  architecture?: string;
  measure?: string[];
  stirrer?: boolean;
  aerator?: boolean;
  thermal_jacket?: boolean;
  dosing?: boolean;
  with_heat_exchanger?: boolean;
  with_dosing_unit?: boolean;
  with_air_compressor?: boolean;
  dose_side?: "left" | "right";
  inlet_dir?: "left" | "straight" | "right";
  outlet_dir?: "left" | "straight" | "right";
  rotation?: 0 | 90 | 180 | 270;
  flip?: boolean;
};
/** One end of a pipe: a unit of this build, or one that exists already. */
export type BuildEnd = { ref: string } | { device_id: string; kind: string };
export type BuildPipe = { from: BuildEnd; from_port: string; to: BuildEnd; to_port: string };
export type BuildPlan = {
  plant_id: string | null;
  new_plant_name: string | null;
  units: BuildUnit[];
  pipes: BuildPipe[];
};

/** The kind of an existing unit, in the build's words. */
function kindOfDevice(d: Json): string {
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

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");

/** Checks a build. Returns the plan in a clean form, or what is wrong with it (in words the model can fix). */
export async function checkBuild(args: Json, ctx: ToolContext): Promise<{ plan: BuildPlan; plantName: string } | Failure> {
  const newName = clean(args.new_plant_name, 80);
  let plantId: string | null = null;
  let plantName = newName;
  const existing = new Map<string, Json>();
  const usedTags = new Set<string>();
  const busy = new Set<string>();
  if (!newName) {
    const plants = rows(await ctx.db.rpc("list_my_plants"));
    const wanted = typeof args.plant_id === "string" && UUID.test(args.plant_id) ? args.plant_id : ctx.plantId;
    const plant = wanted ? plants.find((p) => p.id === wanted) : plants.length === 1 ? plants[0] : undefined;
    if (!plant) {
      return fail("no_plant", wanted ? "The user has no access to that plant." : "Which plant? Give new_plant_name to create one, or ask which existing plant.");
    }
    if (text(plant.role) !== "owner") {
      return fail("need_owner", "Only the plant's owner can add units to it. A new plant can be created instead.", { role: text(plant.role) });
    }
    plantId = text(plant.id);
    plantName = text(plant.name);
    for (const d of rows(await ctx.db.from("devices").select("id, name, type, plant_id, config").eq("plant_id", plantId).limit(500))) {
      const tag = tagOf(asObject(d.config)).toUpperCase();
      if (tag) {
        usedTags.add(tag);
        existing.set(tag, d);
      }
      existing.set(text(d.name).toUpperCase(), existing.get(text(d.name).toUpperCase()) ?? d);
    }
    // Ports of existing units that already have a pipe.
    for (const c of rows(await ctx.db.from("plant_connections").select("source_device_id, target_device_id, source_handle, target_handle").eq("plant_id", plantId).limit(1000))) {
      busy.add(`${text(c.source_device_id)}::${text(c.source_handle)}`);
      busy.add(`${text(c.target_device_id)}::${text(c.target_handle)}`);
    }
  }

  const rawUnits = Array.isArray(args.units) ? args.units : [];
  const rawPipes = Array.isArray(args.pipes) ? args.pipes : [];
  const rawAttach = asObject(args.attach_utilities);
  const attachTargets = Array.isArray(rawAttach.reactors) ? rawAttach.reactors.map((x) => text(x).trim().toUpperCase()).filter(Boolean) : [];
  const attachHx = rawAttach.heat_exchanger === true;
  const attachDose = rawAttach.dosing_unit === true;
  const attachAir = rawAttach.air_compressor === true;
  const hasAttach = Boolean(plantId && attachTargets.length && (attachHx || attachDose || attachAir));
  if (!rawUnits.length && !rawPipes.length && !newName && !hasAttach) return fail("build_empty", "Give at least one unit, pipe, attach_utilities for existing reactors, or new_plant_name.");
  // Auto forks count on top (they come back in the plan when the user presses Allow).
  if (rawUnits.length > MAX_BUILD_UNITS * 2) return fail("build_too_big", `At most ${MAX_BUILD_UNITS} units in one build.`, { max: MAX_BUILD_UNITS });
  if (rawPipes.length > MAX_BUILD_PIPES) return fail("build_too_big", `At most ${MAX_BUILD_PIPES} pipes in one build.`, { max: MAX_BUILD_PIPES });

  const units: BuildUnit[] = [];
  const byRef = new Map<string, BuildUnit>();
  for (const raw of rawUnits) {
    const u = asObject(raw);
    const ref = clean(u.ref, 24);
    const kind = text(u.kind);
    if (!ref || byRef.has(ref.toLowerCase())) return fail("build_bad_unit", `Every unit needs its own ref; "${ref}" is missing or used twice.`);
    if (!UNIT_PORTS[kind]) return fail("build_bad_unit", `Unknown kind "${kind}" for ${ref}. Allowed: ${UNIT_KINDS.join(", ")}.`, { kind });
    const tag = clean(u.tag, 32).toUpperCase().replace(/\s+/g, "") || null;
    if (tag) {
      if (!TAG.test(tag)) return fail("build_bad_tag", `"${tag}" is not a valid tag (letters, digits and dashes, like BR-101).`, { tag });
      if (usedTags.has(tag)) return fail("build_tag_taken", `The tag ${tag} is already used in this plant.`, { tag });
      usedTags.add(tag);
    }
    const unit: BuildUnit = { ref, kind, tag };
    const service = clean(u.service, 60);
    if (service) unit.service = service;
    if (
      kind === "bioreactor" ||
      kind === "membrane_bioreactor" ||
      kind === "storage_tank" ||
      kind === "clarifier"
    ) {
      if (u.volume_l !== undefined) {
        const v = typeof u.volume_l === "number" ? u.volume_l : NaN;
        if (!Number.isFinite(v) || v < 0.1 || v > 1_000_000) return fail("build_bad_volume", "volume_l must be between 0.1 and 1,000,000 liters.");
        unit.volume_l = Math.round(v * 1000) / 1000;
      }
    }
    if ((kind === "bioreactor" || kind === "storage_tank") && (u.shape === "capsule" || u.shape === "slender")) unit.shape = u.shape;
    if ((kind === "storage_tank" || kind === "clarifier")) {
      if (u.inlet_dir === "left" || u.inlet_dir === "straight" || u.inlet_dir === "right") unit.inlet_dir = u.inlet_dir;
      if (u.outlet_dir === "left" || u.outlet_dir === "straight" || u.outlet_dir === "right") unit.outlet_dir = u.outlet_dir;
    }
    if (kind === "clarifier" && ARCHITECTURES.includes(text(u.architecture))) unit.architecture = text(u.architecture);
    if (kind === "storage_tank" || kind === "clarifier") {
      // Storage tanks hold 0–4 sensor slots (no agitator); clarifiers hold up to 7 probes + dosing on the bridge.
      if (Array.isArray(u.measure)) {
        const m = [...new Set(u.measure.map(String))];
        const bad = m.find((x) => !SENSOR_KINDS.includes(x));
        if (bad) return fail("build_bad_unit", `Unknown measurement "${bad}". Allowed: ${SENSOR_KINDS.join(", ")}.`);
        const maxSensors = kind === "storage_tank" ? 4 : 7;
        if (m.length > maxSensors) {
          return fail(
            "build_bad_unit",
            kind === "storage_tank"
              ? "A storage tank holds at most 4 sensor slots."
              : "A clarifier bridge holds at most 8 nozzles (7 probes plus dosing)."
          );
        }
        unit.measure = m;
      }
      for (const k of ["thermal_jacket", "dosing"] as const) {
        if (typeof u[k] === "boolean") unit[k] = u[k] as boolean;
      }
    }
    if (kind === "bioreactor") {
      if (Array.isArray(u.measure)) {
        const m = [...new Set(u.measure.map(String))];
        const bad = m.find((x) => !SENSOR_KINDS.includes(x));
        if (bad) return fail("build_bad_unit", `Unknown measurement "${bad}". Allowed: ${SENSOR_KINDS.join(", ")}.`);
        if (m.length > 7) return fail("build_bad_unit", "A reactor lid holds at most 8 ports (7 probes plus dosing).");
        unit.measure = m;
      }
      for (const k of ["stirrer", "aerator", "thermal_jacket", "dosing", "with_heat_exchanger", "with_dosing_unit", "with_air_compressor"] as const) {
        if (typeof u[k] === "boolean") unit[k] = u[k] as boolean;
      }
      if (u.dose_side === "left" || u.dose_side === "right") unit.dose_side = u.dose_side;
      if (u.inlet_dir === "left" || u.inlet_dir === "straight" || u.inlet_dir === "right") unit.inlet_dir = u.inlet_dir;
      if (u.outlet_dir === "left" || u.outlet_dir === "straight" || u.outlet_dir === "right") unit.outlet_dir = u.outlet_dir;
    }
    if (kind === "membrane_bioreactor") {
      if (ARCHITECTURES.includes(text(u.architecture))) unit.architecture = text(u.architecture);
      if (typeof u.with_heat_exchanger === "boolean") unit.with_heat_exchanger = u.with_heat_exchanger;
    }
    if (kind === "sensor") {
      const s = text(u.sensor_kind) || "temperature";
      if (!SENSOR_KINDS.includes(s)) return fail("build_bad_unit", `Unknown sensor_kind "${s}". Allowed: ${SENSOR_KINDS.join(", ")}.`);
      unit.sensor_kind = s;
    }
    if (kind !== "bioreactor" && kind !== "membrane_bioreactor" && kind !== "cross") {
      if (typeof u.rotation === "number" && VALID_ROTATIONS.has(u.rotation)) {
        unit.rotation = u.rotation as 0 | 90 | 180 | 270;
      }
    }
    if (FLIPPABLE_KINDS.has(kind) && typeof u.flip === "boolean") {
      unit.flip = u.flip;
    }
    units.push(unit);
    byRef.set(ref.toLowerCase(), unit);
  }

  const resolveEnd = (name: string): { end: BuildEnd; kind: string; key: string; label: string } | null => {
    const unit = byRef.get(name.toLowerCase());
    if (unit) return { end: { ref: unit.ref }, kind: unit.kind, key: `ref:${unit.ref}`, label: unit.tag ?? unit.ref };
    const d = existing.get(name.trim().toUpperCase());
    if (d) return { end: { device_id: text(d.id), kind: kindOfDevice(d) }, kind: kindOfDevice(d), key: text(d.id), label: tagOf(asObject(d.config)) || text(d.name) };
    return null;
  };

  /** Ports a new reactor will not have because the user left that part out. */
  const offPorts = (end: { end: BuildEnd }): string[] => {
    if (!("ref" in end.end)) return [];
    const u = byRef.get(end.end.ref.toLowerCase());
    if (u && (u.kind === "storage_tank" || u.kind === "clarifier")) {
      // These are built without a jacket or dose valve unless asked for (a lamella or
      // flocculating clarifier comes with coagulant dosing).
      const dosingByType = u.kind === "clarifier" && (u.architecture === "lamella_clarifier" || u.architecture === "flocculating_clarifier");
      return [
        ...(u.thermal_jacket === true ? [] : ["jacket_in", "jacket_out"]),
        ...(u.dosing === true || (u.dosing !== false && dosingByType) ? [] : ["dose"]),
      ];
    }
    if (!u || u.kind !== "bioreactor") return [];
    return [
      ...(u.aerator === false ? ["air"] : []),
      ...(u.thermal_jacket === false ? ["jacket_in", "jacket_out"] : []),
      ...(u.dosing === false ? ["dose"] : []),
    ];
  };
  type End = { end: BuildEnd; kind: string; key: string; label: string };
  type Draft = { a: End; pa: string; b: End; pb: string };
  const drafts: Draft[] = [];
  for (const raw of rawPipes) {
    const p = asObject(raw);
    let a = resolveEnd(text(p.from));
    let b = resolveEnd(text(p.to));
    if (!a || !b) return fail("build_bad_pipe", `A pipe names "${!a ? text(p.from) : text(p.to)}", which is neither a unit of this build nor a unit of the plant.`, { name: !a ? text(p.from) : text(p.to) });
    if (a.key === b.key) return fail("build_bad_pipe", "A pipe cannot connect a unit to itself.");
    const portsA = UNIT_PORTS[a.kind] ?? [];
    const portsB = UNIT_PORTS[b.kind] ?? [];
    let pa = text(p.from_port) || (portsA.includes("outlet") ? "outlet" : portsA[0] ?? "");
    let pb = text(p.to_port) || (portsB.includes("inlet") ? "inlet" : portsB[0] ?? "");
    const offA = offPorts(a), offB = offPorts(b);
    if (offA.includes(pa)) return fail("build_bad_port", `${a.label} is built without the part that has the ${pa} port. Switch it on or drop that pipe.`, { unit: a.label, port: pa });
    if (offB.includes(pb)) return fail("build_bad_port", `${b.label} is built without the part that has the ${pb} port. Switch it on or drop that pipe.`, { unit: b.label, port: pb });
    if (!portsA.includes(pa)) return fail("build_bad_port", `${a.label} (${a.kind}) has no port "${pa}". Its ports: ${portsA.join(", ")}.`, { unit: a.label, port: pa });
    if (!portsB.includes(pb)) return fail("build_bad_port", `${b.label} (${b.kind}) has no port "${pb}". Its ports: ${portsB.join(", ")}.`, { unit: b.label, port: pb });
    // Written the wrong way round (into an outlet / out of an inlet): turn it.
    if (IN_ONLY[a.kind]?.includes(pa) || OUT_ONLY[b.kind]?.includes(pb)) {
      [a, b, pa, pb] = [b, a, pb, pa];
    }
    if (IN_ONLY[a.kind]?.includes(pa) || OUT_ONLY[b.kind]?.includes(pb)) {
      return fail("build_bad_pipe", `The pipe ${a.label}.${pa} -> ${b.label}.${pb} joins two inlets or two outlets.`);
    }
    for (const [end, port] of [[a, pa], [b, pb]] as const) {
      if (busy.has(`${end.key}::${port}`)) {
        return fail("build_port_busy", `The ${port} port of ${end.label} already has a pipe. Each port takes one pipe; put a fork or cross in between to split.`, { unit: end.label, port });
      }
    }
    drafts.push({ a, pa, b, pb });
  }

  // Declarative utility expansion: deterministically add requested heat exchangers,
  // dosing units, and air compressors so large plants never miss equipment or pipes.
  const usedPortKeys = new Set<string>(busy);
  for (const d of drafts) {
    usedPortKeys.add(`${d.a.key}::${d.pa}`);
    usedPortKeys.add(`${d.b.key}::${d.pb}`);
  }
  const makeAutoRef = (prefix: string) => {
    let n = 1;
    let candidate = `${prefix}-${n}`;
    while (byRef.has(candidate.toLowerCase())) {
      n++;
      candidate = `${prefix}-${n}`;
    }
    return candidate;
  };
  const addAutoUtil = (
    kind: "jacket_utility" | "dose_utility" | "coagulant_utility" | "air_compressor",
    target: End,
    labelHint: string
  ) => {
    const ref = makeAutoRef(
      kind === "jacket_utility"
        ? "hx"
        : kind === "coagulant_utility"
          ? "coag"
          : kind === "dose_utility"
            ? "dose"
            : "air"
    );
    const utilUnit: BuildUnit = { ref, kind, tag: null };
    units.push(utilUnit);
    byRef.set(ref.toLowerCase(), utilUnit);
    const utilEnd: End = { end: { ref }, kind, key: `ref:${ref}`, label: `${labelHint}-${ref}` };
    if (kind === "jacket_utility") {
      if (!usedPortKeys.has(`${target.key}::jacket_in`) && !usedPortKeys.has(`${target.key}::jacket_out`)) {
        drafts.push({ a: utilEnd, pa: "outlet", b: target, pb: "jacket_in" });
        drafts.push({ a: target, pa: "jacket_out", b: utilEnd, pb: "inlet" });
        usedPortKeys.add(`${target.key}::jacket_in`);
        usedPortKeys.add(`${target.key}::jacket_out`);
      } else {
        units.pop();
        byRef.delete(ref.toLowerCase());
      }
    } else if (kind === "dose_utility" || kind === "coagulant_utility") {
      if (!usedPortKeys.has(`${target.key}::dose`)) {
        drafts.push({ a: utilEnd, pa: "outlet", b: target, pb: "dose" });
        usedPortKeys.add(`${target.key}::dose`);
      } else {
        units.pop();
        byRef.delete(ref.toLowerCase());
      }
    } else {
      if (!usedPortKeys.has(`${target.key}::air`)) {
        drafts.push({ a: utilEnd, pa: "outlet", b: target, pb: "air" });
        usedPortKeys.add(`${target.key}::air`);
      } else {
        units.pop();
        byRef.delete(ref.toLowerCase());
      }
    }
  };
  for (const u of [...units]) {
    if (u.kind !== "bioreactor" && u.kind !== "membrane_bioreactor") continue;
    const target: End = { end: { ref: u.ref }, kind: u.kind, key: `ref:${u.ref}`, label: u.tag ?? u.ref };
    if (u.with_heat_exchanger && u.thermal_jacket !== false) addAutoUtil("jacket_utility", target, u.ref);
    if (u.kind === "bioreactor" && u.with_dosing_unit && u.dosing !== false) addAutoUtil("dose_utility", target, u.ref);
    if (u.kind === "clarifier" && u.with_dosing_unit && u.dosing !== false) addAutoUtil("coagulant_utility", target, u.ref);
    if (u.kind === "bioreactor" && u.with_air_compressor && u.aerator !== false) addAutoUtil("air_compressor", target, u.ref);
    delete u.with_heat_exchanger;
    delete u.with_dosing_unit;
    delete u.with_air_compressor;
  }
  if (hasAttach && plantId) {
    const allDevs = rows(await ctx.db.from("devices").select("id, name, type, plant_id, config").eq("plant_id", plantId).limit(500));
    const wantAll = attachTargets.includes("ALL") || attachTargets.includes("*");
    for (const d of allDevs) {
      const k = kindOfDevice(d);
      if (k !== "bioreactor" && k !== "membrane_bioreactor") continue;
      const dTag = tagOf(asObject(d.config)).toUpperCase();
      const dName = text(d.name).toUpperCase();
      if (!wantAll && !attachTargets.includes(dTag) && !attachTargets.includes(dName)) continue;
      const target: End = { end: { device_id: text(d.id), kind: k }, kind: k, key: text(d.id), label: dTag || text(d.name) };
      if (attachHx) addAutoUtil("jacket_utility", target, dTag || text(d.id).slice(0, 6));
      if (k === "bioreactor" && attachDose) addAutoUtil("dose_utility", target, dTag || text(d.id).slice(0, 6));
      if (k === "bioreactor" && attachAir) addAutoUtil("air_compressor", target, dTag || text(d.id).slice(0, 6));
    }
    if (!units.length && !drafts.length) {
      return fail("build_empty", "Those reactors already have the requested utilities (or no matching reactors were found).");
    }
  }

  // One port, several pipes (one water source feeding four reactors, four drains into one
  // sink): the canvas allows one pipe per port, so forks are put in between automatically.
  let forkNo = 0;
  const addFork = (branches: number) => {
    const kind = branches >= 3 ? "fork3" : "fork2";
    let ref = "";
    do ref = `fork-${++forkNo}`;
    while (byRef.has(ref));
    const unit: BuildUnit = { ref, kind, tag: null };
    units.push(unit);
    byRef.set(ref, unit);
    const end: End = { end: { ref }, kind, key: `ref:${ref}`, label: ref };
    return { end, branches: kind === "fork3" ? ["left", "center", "right"] : ["left", "right"] };
  };
  /** Replaces the pipes in `group` (all sharing one port on `side`) with a fork tree. */
  const split = (group: Draft[], side: "a" | "b"): Draft[] => {
    if (group.length < 2) return group;
    const sharedEnd = side === "a" ? group[0]!.a : group[0]!.b;
    const sharedPort = side === "a" ? group[0]!.pa : group[0]!.pb;
    const fork = addFork(group.length);
    const trunk: Draft =
      side === "a"
        ? { a: sharedEnd, pa: sharedPort, b: fork.end, pb: "stem" }
        : { a: fork.end, pa: "stem", b: sharedEnd, pb: sharedPort };
    const out: Draft[] = [trunk];
    const n = fork.branches.length;
    fork.branches.forEach((branch, i) => {
      const part = group.filter((_, j) => j % n === i);
      if (!part.length) return;
      const moved = part.map((d) => (side === "a" ? { ...d, a: fork.end, pa: branch } : { ...d, b: fork.end, pb: branch }));
      out.push(...split(moved, side));
    });
    return out;
  };
  const groupBy = (list: Draft[], side: "a" | "b") => {
    const m = new Map<string, Draft[]>();
    for (const d of list) {
      const k = side === "a" ? `${d.a.key}::${d.pa}` : `${d.b.key}::${d.pb}`;
      m.set(k, [...(m.get(k) ?? []), d]);
    }
    return [...m.values()];
  };
  let finalDrafts = groupBy(drafts, "a").flatMap((g) => split(g, "a"));
  finalDrafts = groupBy(finalDrafts, "b").flatMap((g) => split(g, "b"));
  if (units.length > MAX_BUILD_UNITS * 2) return fail("build_too_big", `That needs too many units (${units.length}). Build it in parts.`, { max: MAX_BUILD_UNITS });
  const pipes: BuildPipe[] = [];
  for (const d of finalDrafts) {
    for (const k of [`${d.a.key}::${d.pa}`, `${d.b.key}::${d.pb}`]) {
      if (busy.has(k)) return fail("build_port_busy", "Two pipes ended up on one port. Simplify the piping and try again.");
      busy.add(k);
    }
    pipes.push({ from: d.a.end, from_port: d.pa, to: d.b.end, to_port: d.pb });
  }
  return { plan: { plant_id: plantId, new_plant_name: newName || null, units, pipes }, plantName };
}

const PROBE_LABEL: Record<string, string> = {
  temperature: "T",
  ph: "pH",
  dissolvedOxygen: "DO",
  orp: "ORP",
  conductivity: "EC",
  turbidity: "NTU",
  ammonia: "NH4",
  nitrate: "NO3",
  chlorine: "Cl2",
  cod: "COD",
  pressure: "P",
  flow: "Flow",
  level: "Level",
  levelHydrostatic: "Level",
  floatLevel: "Float",
};

function countByKind(plan: BuildPlan): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const u of plan.units) counts[u.kind] = (counts[u.kind] ?? 0) + 1;
  return counts;
}

function linesOf(plan: BuildPlan, plantName: string): ProposalLine[] {
  const lines: ProposalLine[] = [{ key: plan.new_plant_name ? "new_plant" : "plant", text: plantName }];
  // Show every unit category cleanly with exact counts so nothing is hidden on big plants.
  if (plan.units.length <= 12) {
    for (const u of plan.units) {
      const extra =
        u.kind === "sensor"
          ? PROBE_LABEL[u.sensor_kind ?? ""] ?? ""
          : [
              u.volume_l ? `${u.volume_l} L` : "",
              (u.measure ?? []).map((m) => PROBE_LABEL[m] ?? m).join(" "),
              u.dose_side ? `dose:${u.dose_side}` : "",
            ]
              .filter(Boolean)
              .join(" · ");
      lines.push({ key: `kind_${u.kind}`, text: [u.tag, extra].filter(Boolean).join(" · ") });
    }
  } else {
    const groups = new Map<string, BuildUnit[]>();
    for (const u of plan.units) {
      const list = groups.get(u.kind) ?? [];
      list.push(u);
      groups.set(u.kind, list);
    }
    for (const [kind, list] of groups.entries()) {
      const first = list[0]!;
      const vols = [...new Set(list.map((u) => u.volume_l).filter(Boolean))];
      const tags = list.map((u) => u.tag).filter(Boolean) as string[];
      const parts: string[] = [`${list.length}×`];
      if (tags.length === 1) parts.push(tags[0]!);
      else if (tags.length > 1) parts.push(`${tags[0]}…${tags[tags.length - 1]}`);
      if (kind === "bioreactor" || kind === "membrane_bioreactor") {
        if (vols.length === 1) parts.push(`${vols[0]} L`);
        const probes = (first.measure ?? []).map((m) => PROBE_LABEL[m] ?? m).join(" ");
        if (probes) parts.push(probes);
        if (first.dose_side) parts.push(`dose:${first.dose_side}`);
      } else if (kind === "sensor") {
        const sKinds = [...new Set(list.map((u) => PROBE_LABEL[u.sensor_kind ?? ""] ?? u.sensor_kind ?? "").filter(Boolean))];
        if (sKinds.length) parts.push(sKinds.join(", "));
      }
      lines.push({ key: `kind_${kind}`, text: parts.join(" · ") });
    }
  }
  if (plan.pipes.length) lines.push({ key: "pipes", text: String(plan.pipes.length) });
  return lines;
}

export async function proposeBuild(args: Json, ctx: ToolContext): Promise<unknown> {
  if (ctx.proposed) return { error: "One change at a time. The user has to answer the first one before you propose another." };
  try {
    const checked = await checkBuild(args, ctx);
    if ("error" in checked) return checked;
    const { plan, plantName } = checked;
    // A new plant's name must have come up in the chat (the user typed it, or confirmed Opi's suggestion).
    const said = (ctx.userText ?? "").toLowerCase();
    if (plan.new_plant_name && ctx.userText !== undefined && !said.includes(plan.new_plant_name.toLowerCase())) {
      return fail("build_ask_name", "Ask the user what the plant should be called first: offer_options with two or three short names that fit, plus \"I'll type it\". Use the name they pick, exactly.");
    }
    const proposal: Proposal = {
      tool: "build_plant",
      device_id: "",
      unit: plantName,
      name: "build",
      ...(plan.plant_id ? { plant_id: plan.plant_id } : {}),
      lines: linesOf(plan, plantName),
      params: { plan },
    };
    ctx.proposed = true;
    ctx.emit?.({ type: "confirm", proposal });
    const byKind = countByKind(plan);
    return {
      status: "waiting_for_the_user",
      note: "The user now sees the whole build with Allow and Deny. Nothing exists yet. Summarize ONLY the exact units and pipes shown in `build` (never mention equipment that is not in `build.by_kind`), mention layout/auto-orientation briefly if helpful, and stop. Do not say it is done.",
      build: { plant: plantName, new_plant: Boolean(plan.new_plant_name), units: plan.units.length, by_kind: byKind, pipes: plan.pipes.length },
    };
  } catch (err) {
    console.error("ai-agent: build check failed", err);
    return { error: "That could not be checked right now." };
  }
}

/** Allow on a build: the plan is checked again from scratch, then the browser builds it. */
export async function applyBuild(raw: unknown, ctx: ToolContext): Promise<Json> {
  const p = asObject(raw);
  const plan = asObject(asObject(p.params).plan);
  // Back into the tool's own input form, so the very same checks run again.
  const endName = (e: unknown, unitsById: Map<string, string>) => {
    const o = asObject(e);
    return typeof o.ref === "string" ? o.ref : unitsById.get(text(o.device_id)) ?? "";
  };
  const ids = new Map<string, string>();
  if (typeof plan.plant_id === "string" && UUID.test(plan.plant_id)) {
    for (const d of rows(await ctx.db.from("devices").select("id, name, config").eq("plant_id", plan.plant_id).limit(500))) {
      ids.set(text(d.id), tagOf(asObject(d.config)) || text(d.name));
    }
  }
  const args: Json = {
    ...(plan.new_plant_name ? { new_plant_name: plan.new_plant_name } : { plant_id: typeof plan.plant_id === "string" ? plan.plant_id : "-" }),
    units: Array.isArray(plan.units) ? plan.units : [],
    pipes: (Array.isArray(plan.pipes) ? plan.pipes : []).map((x) => {
      const pipe = asObject(x);
      return { from: endName(pipe.from, ids), from_port: pipe.from_port, to: endName(pipe.to, ids), to_port: pipe.to_port };
    }),
  };
  const checked = await checkBuild(args, { ...ctx, plantId: undefined });
  if ("error" in checked) return { ok: false, ...checked };
  await logAction(ctx, {
    tool: "build_plant",
    plant_id: checked.plan.plant_id,
    new_plant: checked.plan.new_plant_name,
    units: checked.plan.units.length,
    pipes: checked.plan.pipes.length,
  });
  return { ok: true, tool: "build_plant", unit: checked.plantName, name: "build", plan: checked.plan as unknown as Json };
}
