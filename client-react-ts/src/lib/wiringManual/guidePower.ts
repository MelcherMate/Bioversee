/**
 * Supply cards of a RevPi, wired after every device: the PLC, the plugs of its
 * I/O modules and, last of all, the 24 V power supply itself.
 */
import { moduleIndex } from "../boardLayout";
import type { PlanModule, PlanModuleType, PlanPlatform, WiringPlan } from "../plcWiringPlan";
import {
  electricianArea,
  g,
  moduleName,
  PICTURE_H,
  Stage,
  type GuideCard,
  type Translate,
  type WireEnd,
  type WireLine,
} from "./guideCards";
import {
  baseWidth,
  drawBaseFront,
  drawDisc,
  drawEarthTerminal,
  drawLead,
  drawModuleFront,
  drawPsu,
  drawStrip,
  drawTag,
  MODULE_W,
  PSU_W,
  type P2,
  type WireLook,
} from "./guideKit";
import type { PdfPage } from "./pdfWriter";

export function platformName(platform: PlanPlatform): string {
  if (platform === "revpi_core") return "RevPi Core";
  if (platform === "revpi_compact") return "RevPi Compact";
  if (platform === "raspberry_pi") return "Raspberry Pi";
  return "RevPi Connect";
}

const strip = (t: Translate, kind: "strip24" | "strip0"): WireEnd => ({ kind, text: g(t, kind), where: g(t, "anyHole") });
const earth = (t: Translate): WireEnd => ({ kind: "earth", text: g(t, "earth") });
const pole = (t: Translate, plug: "X2" | "X4", label: string, index: number): WireEnd => ({
  kind: "plug",
  text: `${plug}: ${label}`,
  where: g(t, plug === "X2" ? "x2Pole" : "x4Pole", { count: index + 1, ordinal: true }),
});

/** Sources at the left, wires running under the PLC and up into its plug X4. */
function fromBelow(
  page: PdfPage,
  t: Translate,
  s: Stage,
  poles: readonly { at: P2; look: WireLook }[]
): void {
  const y = s.b.y + 58;
  const sources: P2[] = [];
  // The strip whose wire takes the upper lane sits closest to the PLC.
  const place = poles.length > 2 ? [214, 107, 0] : [160, 20];
  poles.forEach((p, i) => {
    const x = s.b.x + place[i]!;
    if (p.look === "earth") sources.push(drawEarthTerminal(page, x, y, g(t, "earth")));
    else {
      const st = drawStrip(page, x, y, {
        look: p.look === "plus" ? "plus" : "minus",
        label: p.look === "plus" ? "+24 V" : "0 V",
        holes: 4,
        entry: "bottom",
        labelAt: "left",
      });
      sources.push(st.hole(1));
    }
  });
  poles.forEach((p, i) => {
    const from = sources[i]!;
    const lane = s.b.y + PICTURE_H - 27 + i * 11;
    drawLead(page, [from, [from[0], lane], [p.at[0], lane], p.at], p.look, { start: true, end: true });
  });
  sources.forEach((from, i) => {
    const lane = s.b.y + PICTURE_H - 27 + i * 11;
    drawDisc(page, [from[0], from[1] + 26], i + 1, 6);
    drawDisc(page, [s.b.x + 330 - i * 14, lane], i + 1, 5.4);
  });
}

function baseCard(t: Translate, plan: WiringPlan): GuideCard {
  const name = platformName(plan.platform);
  return {
    modules: ["base"],
    title: name,
    subtitle: g(t, "power.base"),
    badge: "X4",
    wires: [
      { look: "plus", from: strip(t, "strip24"), to: pole(t, "X4", "24V", 0) },
      { look: "minus", from: strip(t, "strip0"), to: pole(t, "X4", "0V", 1) },
    ],
    note: g(t, "power.baseNote"),
    draw: (page, b) => {
      const s = new Stage(page, b, false);
      const front = drawBaseFront(page, b.x + b.w - baseWidth(plan.platform) - 2, b.y + 4, 178, plan.platform, name);
      fromBelow(page, t, s, [
        { at: front.x4(0), look: "plus" },
        { at: front.x4(1), look: "minus" },
      ]);
    },
  };
}

const list = (mods: readonly PlanModule[]): string => mods.map(moduleName).join(", ");

function modulesCard(t: Translate, mods: readonly PlanModule[]): GuideCard {
  const first = mods[0]!;
  return {
    modules: mods.map((m) => m.key),
    title: list(mods),
    subtitle: g(t, mods.length > 1 ? "power.modules" : "power.module"),
    badge: "X4",
    wires: [
      { look: "plus", from: strip(t, "strip24"), to: pole(t, "X4", "24V", 0) },
      { look: "minus", from: strip(t, "strip0"), to: pole(t, "X4", "0V", 1) },
      { look: "earth", from: earth(t), to: pole(t, "X4", "FE", 3) },
    ],
    ...(mods.length > 1 ? { repeat: mods.map(moduleName) } : {}),
    draw: (page, b) => {
      const s = new Stage(page, b, false);
      const x = b.x + b.w - MODULE_W - 24;
      const front = drawModuleFront(page, x, b.y + 2, first.type, mods.length > 1 ? null : moduleIndex(first.key), 7.8);
      fromBelow(page, t, s, [
        { at: front.pole("x4", 0), look: "plus" },
        { at: front.pole("x4", 1), look: "minus" },
        { at: front.pole("x4", 3), look: "earth" },
      ]);
    },
  };
}

/** X2 of a digital module feeds its inputs (left pair) and outputs (right pair). */
const X2_POLES: Partial<Record<PlanModuleType, (WireLook | null)[]>> = {
  revpi_dio: ["plus", "minus", "minus", "plus"],
  revpi_di: ["plus", "minus", null, null],
  revpi_do: [null, null, "minus", "plus"],
};

function topPlugCard(t: Translate, mods: readonly PlanModule[]): GuideCard {
  const first = mods[0]!;
  const looks = X2_POLES[first.type]!;
  const used = looks.flatMap((look, i) => (look ? [{ look, i }] : []));
  const order = used.map((u) => u.i);
  const wires: WireLine[] = used.map(({ look, i }) => ({
    look,
    from: strip(t, look === "plus" ? "strip24" : "strip0"),
    to: pole(t, "X2", look === "plus" ? "24V" : "0V", i),
  }));
  const both = looks[0] !== null && looks[3] !== null;
  return {
    modules: mods.map((m) => m.key),
    title: list(mods),
    subtitle: g(t, both ? "power.x2both" : looks[0] ? "power.x2in" : "power.x2out"),
    badge: "X2",
    wires,
    ...(mods.length > 1 ? { repeat: mods.map(moduleName) } : {}),
    draw: (page, b) => {
      const x = b.x + b.w - MODULE_W - 24;
      const front = drawModuleFront(page, x, b.y + 52, first.type, mods.length > 1 ? null : moduleIndex(first.key), 6.6);
      const lane = (i: number) => b.y + 40 - i * 11.5;
      // +24 V outside, 0 V inside: no wire has to cross another one.
      const plus = drawStrip(page, b.x + 8, b.y + 96, { look: "plus", label: "+24 V", holes: 5, entry: "top", labelAt: "left" });
      const minus = drawStrip(page, b.x + 168, b.y + 96, { look: "minus", label: "0 V", holes: 5, entry: "top", labelAt: "left" });
      const wire = (i: number) => order.indexOf(i) + 1;
      const put = (i: number, from: P2, look: WireLook) => {
        const at = front.pole("x2", i);
        drawLead(page, [from, [from[0], lane(i)], [at[0], lane(i)], at], look, { start: true, end: true });
        drawDisc(page, [from[0], from[1] - 20], wire(i), 6);
        drawDisc(page, [x - 14 - i * 14, lane(i)], wire(i), 5.4);
      };
      if (looks[3]) put(3, plus.hole(3), "plus");
      if (looks[2]) put(2, minus.hole(3), "minus");
      if (looks[1]) put(1, minus.hole(1), "minus");
      if (looks[0]) {
        // Under the 0 V strip and up again next to the PLC.
        const at = front.pole("x2", 0);
        const from = plus.hole(1);
        if (looks[1]) {
          const up = b.x + 322;
          drawLead(page, [from, [from[0], b.y + 74], [b.x + 152, b.y + 74], [b.x + 152, b.y + 142], [up, b.y + 142], [up, lane(0)], [at[0], lane(0)], at], "plus", {
            start: true,
            end: true,
          });
          drawDisc(page, [up, b.y + 108], 1, 6);
          drawDisc(page, [b.x + 152, b.y + 108], 1, 6);
        } else put(0, from, "plus");
      }
    },
  };
}

/** The 24 V power supply itself. */
export function supplyCard(t: Translate): GuideCard {
  const psu = (p: string): WireEnd => ({ kind: "screw", text: `${g(t, "psu")} ${p}` });
  const mains = (p: string): WireEnd => ({ kind: "mains", text: `${g(t, "mains")} ${p}` });
  return {
    modules: [],
    title: g(t, "power.supply"),
    subtitle: g(t, "power.supplySub"),
    badge: "",
    wires: [
      { look: "plus", from: psu("+V"), to: strip(t, "strip24") },
      { look: "minus", from: psu("−V"), to: strip(t, "strip0") },
      { look: "plus", from: mains("L"), to: psu("L"), electrician: true },
      { look: "minus", from: mains("N"), to: psu("N"), electrician: true },
      { look: "earth", from: mains("PE"), to: psu("PE"), electrician: true },
    ],
    draw: (page, b) => {
      const s = new Stage(page, b, false);
      electricianArea(s, t, 190, PICTURE_H + 2, g(t, "power.mainsNote"));
      const port = drawPsu(page, b.x + 206, b.y + 52);
      s.caption(206 + PSU_W / 2, 218, g(t, "psu"), 130);
      const looks: WireLook[] = ["plus", "minus", "earth"];
      port.mains.forEach((at, i) => {
        const y = at[1];
        drawTag(page, b.x + 24, y, ["L", "N", "PE"][i]!, 9);
        drawLead(page, [[b.x + 36, y], at], looks[i]!, { end: true });
        drawDisc(page, [b.x + 80, y], i + 3, 6);
        drawDisc(page, [b.x + 176, y], i + 3, 6);
      });
      const p24 = drawStrip(page, b.x + 380, b.y + 38, { look: "plus", label: "+24 V", holes: 5, entry: "bottom", labelAt: "right" });
      const p0 = drawStrip(page, b.x + 380, b.y + 176, { look: "minus", label: "0 V", holes: 5, entry: "top", labelAt: "right" });
      const up = p24.hole(1);
      const down = p0.hole(1);
      drawLead(page, [port.plus, [b.x + 344, port.plus[1]], [b.x + 344, b.y + 90], [up[0], b.y + 90], up], "plus", { start: true, end: true });
      drawLead(page, [port.minus, [b.x + 344, port.minus[1]], [b.x + 344, b.y + 154], [down[0], b.y + 154], down], "minus", { start: true, end: true });
      drawDisc(page, [b.x + 326, port.plus[1]], 1, 6);
      drawDisc(page, [up[0] - 14, b.y + 90], 1, 6);
      drawDisc(page, [b.x + 326, port.minus[1]], 2, 6);
      drawDisc(page, [down[0] - 14, b.y + 154], 2, 6);
    },
  };
}

export function powerCards(t: Translate, plan: WiringPlan): GuideCard[] {
  const io = plan.modules.filter((m) => m.type.startsWith("revpi_"));
  const byType = new Map<PlanModuleType, PlanModule[]>();
  for (const m of io) byType.set(m.type, [...(byType.get(m.type) ?? []), m]);
  const cards = [baseCard(t, plan)];
  if (io.length) cards.push(modulesCard(t, io));
  for (const [type, mods] of byType) if (X2_POLES[type]) cards.push(topPlugCard(t, mods));
  cards.push(supplyCard(t));
  return cards;
}
