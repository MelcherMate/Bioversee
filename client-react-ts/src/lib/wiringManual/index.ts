/**
 * Dynamic IKEA-style A4 Hardware Assembly & Wiring Manual PDF builder.
 *
 * Turns a live Bioversee `WiringPlan` into a multi-page vector PDF booklet:
 *   - Page 1: Safety & tools strip, 3D isometric hero assembly of the user's
 *             controller, and illustrated parts inventory (`qty×` silhouettes).
 *   - Middle pages: Numbered step-by-step panels combining 3D isometric scenes,
 *                   circular 2D zoomed magnifier insets, and exact per-step
 *                   terminal checklists tailored to the plant's signals.
 *   - Final page(s): Complete master terminal & loop-check verification table.
 */
import {
  ELECTRICAL_CLASSES,
  type ElectricalClass,
  type PlanRow,
  type WiringPlan,
} from "../plcWiringPlan";
import { MANUAL_COPY, resolveManualLang, type ManualCopy } from "./copy";
import {
  classifyPartIcon,
  drawHeroAssembly3d,
  drawPartSilhouette,
  drawSafetyIsolationIcon,
  drawSafetyPowerOffIcon,
  drawStepIllustration,
  drawToolFerrulesIcon,
  drawToolsCluster,
  type ManualSceneKind,
} from "./hardwareDrawings";
import { A4_H, A4_W, measureText, PdfDoc, truncateText, type PdfPage } from "./pdfWriter";

export interface WiringManualMeta {
  plantName: string;
  plcId: string;
  platformLabel: string;
  language?: string;
  /** Optional i18next translator for localized signal labels and platform hints. */
  t?: (key: string, params?: Record<string, unknown>) => string;
  date?: string;
}

interface StepWireItem {
  left: string; // e.g. "CSTR-101 · pH"
  right: string; // e.g. "ADS1115 #1 (0x48) · A0"
  cls?: ElectricalClass;
}

interface ManualStepSpec {
  title: string;
  body: string;
  scene: ManualSceneKind;
  wires?: StepWireItem[];
  checks?: string[];
}

const MARGIN_X = 34;
const CONTENT_W = A4_W - MARGIN_X * 2; // 527.28 pt

const CLASS_COLORS: Record<ElectricalClass, { bg: string; fg: string }> = {
  do: { bg: "#DBEAFE", fg: "#1D4ED8" },
  di: { bg: "#E0E7FF", fg: "#4338CA" },
  ao: { bg: "#CCFBF1", fg: "#0F766E" },
  ai: { bg: "#FEF3C7", fg: "#B45309" },
  rtd: { bg: "#FCE7F3", fg: "#BE185D" },
};

function signalTitle(
  row: PlanRow,
  t?: (key: string, params?: Record<string, unknown>) => string
): string {
  const sigLabel = t
    ? t(row.signal.labelKey, row.signal.labelParams)
    : row.signal.key;
  return `${row.signal.tag} · ${sigLabel}`;
}

function terminalLocation(row: PlanRow, addrByMod: ReadonlyMap<string, string | null>): string {
  if (row.moduleKey.startsWith("gpio#")) {
    return row.terminal;
  }
  if (row.moduleKey.startsWith("onewire#")) {
    return row.terminal.replace("1-Wire probe", "Probe");
  }
  const shortMod = row.moduleLabel
    .replace(" I/O expander ", "")
    .replace(" ADC ", "")
    .replace(" DAC ", "")
    .replace("RevPi ", "");
  const addr = addrByMod.get(row.moduleKey);
  const modPart = addr ? `${shortMod} (${addr})` : shortMod;
  return `${modPart} · ${row.terminal}`;
}

/**
 * Synthesizes only the assembly steps relevant to the user's actual controller & signals.
 */
function buildStepsForPlan(
  plan: WiringPlan,
  copy: ManualCopy,
  t?: (key: string, params?: Record<string, unknown>) => string
): ManualStepSpec[] {
  const addrByMod = new Map<string, string | null>();
  for (const m of plan.modules) addrByMod.set(m.key, m.address);

  const toItem = (r: PlanRow): StepWireItem => ({
    left: signalTitle(r, t),
    right: terminalLocation(r, addrByMod),
    cls: r.cls,
  });

  const steps: ManualStepSpec[] = [];

  if (plan.platform === "raspberry_pi") {
    // Step 1: Mechanical mount & Pin 1 orientation
    steps.push({
      title: copy.steps.piMountTitle,
      body: copy.steps.piMountBody,
      scene: "pi_mount",
      checks: [...copy.steps.piMountChecks],
    });

    // Step 2 (conditional): I²C bus & ADDR jumpers
    const i2cMods = plan.modules.filter((m) =>
      ["mcp23017", "ads1115", "mcp4728"].includes(m.type)
    );
    if (i2cMods.length > 0) {
      const addrTargets = ["GND", "VDD", "SDA", "SCL"];
      const busItems: StepWireItem[] = [
        { left: "I²C Bus · Power & Ground", right: "Pi Pin 1 (3V3) & Pin 6 (GND) → VDD / GND" },
        { left: "I²C Bus · Data & Clock", right: "Pi Pin 3 (SDA) & Pin 5 (SCL) → SDA / SCL" },
        ...i2cMods.map((m) => {
          const idx = Number(m.key.split("#")[1] ?? 1);
          const rule =
            m.type === "ads1115"
              ? `ADDR → ${addrTargets[(idx - 1) % 4]!}`
              : m.type === "mcp23017"
                ? `A2..A0 → ${((idx - 1) & 7).toString(2).padStart(3, "0")} (1=3V3, 0=GND)`
                : "Factory I²C address";
          return {
            left: `${m.label}`,
            right: `${m.address ?? ""} · ${rule}`,
          };
        }),
      ];
      steps.push({
        title: copy.steps.piI2cTitle,
        body: copy.steps.piI2cBody,
        scene: "pi_i2c",
        wires: busItems,
      });
    }

    // Step (conditional): 1-Wire DS18B20 temperature probes
    const owRows = plan.rows.filter((r) => r.moduleKey.startsWith("onewire#"));
    if (owRows.length > 0) {
      steps.push({
        title: copy.steps.piOwTitle,
        body: copy.steps.piOwBody,
        scene: "pi_onewire",
        wires: [
          {
            left: "4.7 kΩ Pull-up Resistor",
            right: "Bridge Pi Pin 17 (3V3) ↔ Pin 7 (GPIO4)",
          },
          ...owRows.map(toItem),
        ],
      });
    }

    // Step (conditional): 4-20 mA Analog inputs + 150 Ohm shunts
    const aiRows = plan.rows.filter((r) => r.cls === "ai");
    if (aiRows.length > 0) {
      steps.push({
        title: copy.steps.piAiTitle,
        body: copy.steps.piAiBody,
        scene: "pi_ai_shunt",
        wires: aiRows.map(toItem),
      });
    }

    // Step (conditional): Digital outputs (Relays) & Digital feedback inputs
    const dioRows = plan.rows.filter((r) => r.cls === "do" || r.cls === "di");
    if (dioRows.length > 0) {
      steps.push({
        title: copy.steps.piRelayTitle,
        body: copy.steps.piRelayBody,
        scene: "pi_relay_do",
        wires: dioRows.map(toItem),
      });
    }

    // Step (conditional): 0-10 V Analog outputs (PWM / MCP4728 DAC)
    const aoRows = plan.rows.filter((r) => r.cls === "ao");
    if (aoRows.length > 0) {
      steps.push({
        title: copy.steps.piAoTitle,
        body: copy.steps.piAoBody,
        scene: "pi_ao_010v",
        wires: aoRows.map(toItem),
      });
    }
  } else {
    // KUNBUS RevPi Platforms (Connect, Core, Compact)
    const ioMods = plan.modules.filter((m) => m.type.startsWith("revpi_"));
    const railItems: StepWireItem[] = [
      {
        left: "Slot 0 (Leftmost on DIN rail)",
        right: plan.platform.replace("revpi_", "KUNBUS RevPi ").toUpperCase(),
      },
      ...ioMods.map((m, i) => ({
        left: `Slot ${i + 1} · PiBridge right of Slot ${i}`,
        right: `${m.label}${m.extra ? " (+add module)" : ""}`,
      })),
    ];
    steps.push({
      title: copy.steps.revpiRailTitle,
      body: copy.steps.revpiRailBody,
      scene: "revpi_rail",
      wires: railItems,
    });

    // Step 2: 24 V DC PSU & Functional Earth
    steps.push({
      title: copy.steps.revpiPowerTitle,
      body: copy.steps.revpiPowerBody,
      scene: "revpi_power",
      checks: [...copy.steps.revpiPowerChecks],
    });

    // Step (conditional): Digital outputs & inputs
    const dioRows = plan.rows.filter((r) => r.cls === "do" || r.cls === "di");
    if (dioRows.length > 0) {
      steps.push({
        title: copy.steps.revpiDioTitle,
        body: copy.steps.revpiDioBody,
        scene: "revpi_dio",
        wires: dioRows.map(toItem),
      });
    }

    // Step (conditional): 4-20 mA AI & 0-10 V AO
    const analogRows = plan.rows.filter((r) => r.cls === "ai" || r.cls === "ao");
    if (analogRows.length > 0) {
      steps.push({
        title: copy.steps.revpiAnalogTitle,
        body: copy.steps.revpiAnalogBody,
        scene: "revpi_analog",
        wires: analogRows.map(toItem),
      });
    }

    // Step (conditional): 3-wire Pt100 RTD probes
    const rtdRows = plan.rows.filter((r) => r.cls === "rtd");
    if (rtdRows.length > 0) {
      steps.push({
        title: copy.steps.revpiPt100Title,
        body: copy.steps.revpiPt100Body,
        scene: "revpi_pt100",
        wires: rtdRows.map(toItem),
      });
    }
  }

  // Final Step (always): Pre-power check & Bioversee Loop Check
  steps.push({
    title: copy.steps.loopTitle,
    body: copy.steps.loopBody,
    scene: "loop_check",
    checks: [...copy.steps.loopChecks],
  });

  return steps;
}

// ---------------------------------------------------------------------------
// Page Header & Footer Chrome
// ---------------------------------------------------------------------------

function drawRunningHeader(
  page: PdfPage,
  meta: WiringManualMeta,
  copy: ManualCopy,
  totalChannels: number
): void {
  page.bioverseeWordmark(MARGIN_X, 24, 92);
  page.text(copy.kicker, MARGIN_X, 53, {
    size: 6.5,
    font: "bold",
    color: "#0F766E",
  });

  const rightX = A4_W - MARGIN_X;
  page.text(`${meta.plantName} · ${meta.plcId}`, rightX, 34, {
    size: 9.5,
    font: "bold",
    color: "#1D1D1F",
    align: "right",
    maxWidth: 260,
  });
  const sub = `${meta.platformLabel} · ${copy.channelsBadge(totalChannels)}${
    meta.date ? ` · ${meta.date}` : ""
  }`;
  page.text(sub, rightX, 47, {
    size: 7.5,
    font: "regular",
    color: "#64748B",
    align: "right",
    maxWidth: 290,
  });

  page.line(MARGIN_X, 60, A4_W - MARGIN_X, 60, {
    stroke: "#E2E8F0",
    lineWidth: 0.8,
  });
}

function drawFooters(
  pages: readonly PdfPage[],
  meta: WiringManualMeta,
  copy: ManualCopy
): void {
  const total = pages.length;
  pages.forEach((page, i) => {
    const y = A4_H - 24;
    page.line(MARGIN_X, y - 10, A4_W - MARGIN_X, y - 10, {
      stroke: "#E2E8F0",
      lineWidth: 0.65,
    });
    page.text(
      `${copy.footerDoc} · ${meta.plantName} · ${meta.plcId} (${meta.platformLabel})`,
      MARGIN_X,
      y,
      {
        size: 7.2,
        font: "regular",
        color: "#64748B",
        maxWidth: CONTENT_W - 90,
      }
    );
    page.text(copy.pageOf(i + 1, total), A4_W - MARGIN_X, y, {
      size: 7.4,
      font: "bold",
      color: "#1D1D1F",
      align: "right",
    });
  });
}

// ---------------------------------------------------------------------------
// Page 1: Cover, Safety, Hero 3D Assembly & Visual Parts Inventory
// ---------------------------------------------------------------------------

function renderCoverPage(
  doc: PdfDoc,
  plan: WiringPlan,
  meta: WiringManualMeta,
  copy: ManualCopy
): void {
  const page = doc.addPage();
  drawRunningHeader(page, meta, copy, plan.rows.length);

  // Title + signal class summary pills
  page.text(copy.coverTitle, MARGIN_X, 82, {
    size: 16.5,
    font: "bold",
    color: "#1D1D1F",
    maxWidth: CONTENT_W - 165,
  });

  // Class count pills aligned right of title
  let pillRight = A4_W - MARGIN_X;
  for (const cls of [...ELECTRICAL_CLASSES].reverse()) {
    const cnt = plan.counts[cls];
    if (cnt === 0) continue;
    const txt = `${cnt} ${cls.toUpperCase()}`;
    const pw = measureText(txt, 7.0, "bold") + 11;
    const px = pillRight - pw;
    const pal = CLASS_COLORS[cls];
    page.roundRect(px, 71, pw, 14, 7, { fill: pal.bg });
    page.text(txt, px + pw / 2, 80.5, {
      size: 7.0,
      font: "bold",
      color: pal.fg,
      align: "center",
    });
    pillRight = px - 4.5;
  }

  // Safety & Tools Card (y = 94..156, h = 62)
  const sy = 94;
  const sh = 62;
  page.roundRect(MARGIN_X, sy, CONTENT_W, sh, 7, {
    fill: "#FAFBFD",
    stroke: "#CBD5E1",
    lineWidth: 0.8,
  });

  const ruleW = (CONTENT_W - 134) / 3;
  const rules: [
    (p: PdfPage, cx: number, cy: number, r: number) => void,
    string,
  ][] = [
    [drawSafetyPowerOffIcon, copy.safetyPower],
    [drawToolFerrulesIcon, copy.safetyStrip],
    [drawSafetyIsolationIcon, copy.safetyIsolate],
  ];
  rules.forEach(([drawIcon, txt], idx) => {
    const rx = MARGIN_X + 8 + idx * ruleW;
    drawIcon(page, rx + 13, sy + sh / 2, 11.5);
    page.wrappedText(txt, rx + 29, sy + 20, ruleW - 32, {
      size: 6.8,
      font: "regular",
      color: "#1D1D1F",
      lineHeight: 9.0,
      maxLines: 4,
    });
  });

  // Tools divider + tool icons on far right
  const tx = MARGIN_X + CONTENT_W - 122;
  page.line(tx, sy + 8, tx, sy + sh - 8, { stroke: "#E2E8F0", lineWidth: 0.7 });
  page.text(copy.toolsLabel, tx + 8, sy + 14, {
    size: 6.2,
    font: "bold",
    color: "#64748B",
  });
  drawToolsCluster(page, { x: tx + 6, y: sy + 16, w: 96, h: 22 });
  page.wrappedText(copy.toolsList, tx + 8, sy + 46, 108, {
    size: 5.8,
    font: "regular",
    color: "#475569",
    lineHeight: 7.4,
    maxLines: 2,
  });

  // Hero 3D Isometric Overview Plate (y = 166..392, h = 226)
  const hy = 166;
  const hh = 226;
  page.roundRect(MARGIN_X, hy, CONTENT_W, hh, 8, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.0,
  });
  page.text(copy.heroCaption, MARGIN_X + 12, hy + 15, {
    size: 6.8,
    font: "bold",
    color: "#64748B",
  });
  page.text(`${meta.plcId} · ${meta.platformLabel}`, A4_W - MARGIN_X - 12, hy + 15, {
    size: 6.8,
    font: "mono",
    color: "#0F766E",
    align: "right",
  });
  page.line(MARGIN_X, hy + 21, A4_W - MARGIN_X, hy + 21, {
    stroke: "#F1F5F9",
    lineWidth: 0.7,
  });
  page.clipRoundRect(MARGIN_X + 2, hy + 22, CONTENT_W - 4, hh - 24, 6, () => {
    drawHeroAssembly3d(page, plan, {
      x: MARGIN_X + 10,
      y: hy + 24,
      w: CONTENT_W - 20,
      h: hh - 30,
    });
  });

  // Visual Parts Inventory Grid (y = 406..788)
  const py = 408;
  page.text(`${copy.partsTitle} (${plan.parts.length})`, MARGIN_X, py, {
    size: 8.2,
    font: "bold",
    color: "#1D1D1F",
  });

  const cols = 2;
  const gapX = 10;
  const gapY = 8;
  const cardW = (CONTENT_W - gapX) / cols;
  const rowsNeeded = Math.max(1, Math.ceil(plan.parts.length / cols));
  const availH = 788 - (py + 8);
  const cardH = Math.min(50, Math.max(36, Math.floor((availH - (rowsNeeded - 1) * gapY) / rowsNeeded)));

  plan.parts.slice(0, 14).forEach((part, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cx = MARGIN_X + col * (cardW + gapX);
    const cy = py + 8 + row * (cardH + gapY);

    page.roundRect(cx, cy, cardW, cardH, 6, {
      fill: "#FAFBFD",
      stroke: part.add > 0 ? "#99F6E4" : "#E2E8F0",
      lineWidth: 0.8,
    });

    // Left: 3D isometric silhouette of the hardware component
    drawPartSilhouette(page, classifyPartIcon(part.name), {
      x: cx + 4,
      y: cy + 3,
      w: 46,
      h: cardH - 6,
    });

    // Bold IKEA quantity ("1×", "2×", "4×")
    page.text(`${part.qty}×`, cx + 54, cy + cardH / 2 + 4.5, {
      size: 13.5,
      font: "bold",
      color: "#1D1D1F",
    });

    // Wrapped part description + optional "+add n" badge
    const textX = cx + 82;
    const textMaxW = cardW - 88 - (part.add > 0 ? 44 : 0);
    page.wrappedText(part.name, textX, cy + (cardH > 44 ? 17 : 14.5), textMaxW, {
      size: 7.6,
      font: "regular",
      color: "#1D1D1F",
      lineHeight: 9.8,
      maxLines: 3,
    });

    if (part.add > 0) {
      const badge = copy.partsAddBadge(part.add);
      const bw = measureText(badge, 6.2, "bold") + 8;
      page.roundRect(cx + cardW - bw - 6, cy + 6, bw, 12, 6, {
        fill: "#CCFBF1",
      });
      page.text(badge, cx + cardW - bw / 2 - 6, cy + 14.2, {
        size: 6.2,
        font: "bold",
        color: "#0F766E",
        align: "center",
      });
    }
  });
}

// ---------------------------------------------------------------------------
// Step-by-Step Assembly Pages (2 Large IKEA Step Cards per A4 Page)
// ---------------------------------------------------------------------------

function renderStepPages(
  doc: PdfDoc,
  plan: WiringPlan,
  steps: readonly ManualStepSpec[],
  meta: WiringManualMeta,
  copy: ManualCopy
): void {
  const perPage = 2;
  const topY = 72;
  const gapY = 14;
  const cardH = 350;

  for (let i = 0; i < steps.length; i += perPage) {
    const page = doc.addPage();
    drawRunningHeader(page, meta, copy, plan.rows.length);

    const slice = steps.slice(i, i + perPage);
    slice.forEach((step, localIdx) => {
      const stepNum = i + localIdx + 1;
      const cy = topY + localIdx * (cardH + gapY);
      drawSingleStepCard(page, plan, step, stepNum, cy, cardH, copy);
    });
  }
}

function drawSingleStepCard(
  page: PdfPage,
  plan: WiringPlan,
  step: ManualStepSpec,
  stepNum: number,
  y: number,
  h: number,
  copy: ManualCopy
): void {
  page.roundRect(MARGIN_X, y, CONTENT_W, h, 8, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.0,
  });

  // 1. Giant IKEA Step Number Badge + Imperative Title + 2-Sentence Instruction
  page.roundRect(MARGIN_X + 12, y + 11, 32, 32, 6, { fill: "#1D1D1F" });
  page.text(`${stepNum}`, MARGIN_X + 28, y + 33, {
    size: 17,
    font: "bold",
    color: "#FFFFFF",
    align: "center",
  });

  const textX = MARGIN_X + 54;
  const textW = CONTENT_W - 66;
  page.text(step.title, textX, y + 22, {
    size: 11.8,
    font: "bold",
    color: "#1D1D1F",
    maxWidth: textW,
  });
  page.wrappedText(step.body, textX, y + 35, textW, {
    size: 8.0,
    font: "regular",
    color: "#475569",
    lineHeight: 10.4,
    maxLines: 2,
  });

  // 2. 3D Isometric Scene + Circular 2D Magnifier Stage
  const stageY = y + 54;
  const stageH = 186;
  page.roundRect(MARGIN_X + 10, stageY, CONTENT_W - 20, stageH, 6, {
    fill: "#FAFBFD",
    stroke: "#E2E8F0",
    lineWidth: 0.75,
  });
  page.clipRoundRect(MARGIN_X + 11, stageY + 1, CONTENT_W - 22, stageH - 2, 5, () => {
    drawStepIllustration(page, step.scene, plan, {
      x: MARGIN_X + 14,
      y: stageY + 4,
      w: CONTENT_W - 28,
      h: stageH - 8,
    });
  });

  // 3. Bottom Strip: Exact Per-Step Connections or Mechanical Checks
  const stripY = stageY + stageH + 9;
  const wires = step.wires ?? [];
  const checks = step.checks ?? [];

  if (wires.length > 0) {
    page.text(`${copy.connectionsInStep} (${wires.length})`, MARGIN_X + 14, stripY + 7, {
      size: 6.5,
      font: "bold",
      color: "#0F766E",
    });

    const twoCols = wires.length > 4;
    const maxItems = twoCols ? 8 : 4;
    const shown = wires.slice(0, maxItems);
    const colW = twoCols ? (CONTENT_W - 36) / 2 : CONTENT_W - 28;
    const rowH = 16.5;

    shown.forEach((item, idx) => {
      const col = twoCols ? idx % 2 : 0;
      const row = twoCols ? Math.floor(idx / 2) : idx;
      const rx = MARGIN_X + 14 + col * (colW + 8);
      const ry = stripY + 13 + row * rowH;

      // Checkbox square
      page.roundRect(rx, ry, 8.5, 8.5, 1.6, {
        fill: "#FFFFFF",
        stroke: "#64748B",
        lineWidth: 0.75,
      });

      const leftMax = twoCols ? colW * 0.43 : colW * 0.48;
      const rightMax = colW - leftMax - 16;
      page.text(item.left, rx + 12, ry + 7.2, {
        size: twoCols ? 6.9 : 7.2,
        font: "bold",
        color: "#1D1D1F",
        maxWidth: leftMax,
      });
      page.text(`→ ${item.right}`, rx + colW, ry + 7.2, {
        size: twoCols ? 6.3 : 6.8,
        font: "mono",
        color: "#0F766E",
        align: "right",
        maxWidth: rightMax,
      });
    });

    if (wires.length > maxItems) {
      page.text(
        copy.moreOnChecklist(wires.length - maxItems),
        A4_W - MARGIN_X - 14,
        stripY + 7,
        {
          size: 6.4,
          font: "regular",
          color: "#64748B",
          align: "right",
        }
      );
    }
  } else if (checks.length > 0) {
    page.text(copy.checksInStep, MARGIN_X + 14, stripY + 7, {
      size: 6.5,
      font: "bold",
      color: "#0F766E",
    });
    checks.slice(0, 4).forEach((chk, idx) => {
      const ry = stripY + 14 + idx * 16.5;
      page.roundRect(MARGIN_X + 14, ry, 8.5, 8.5, 1.6, {
        fill: "#FFFFFF",
        stroke: "#64748B",
        lineWidth: 0.75,
      });
      page.text(chk, MARGIN_X + 27, ry + 7.2, {
        size: 7.5,
        font: "regular",
        color: "#1D1D1F",
        maxWidth: CONTENT_W - 42,
      });
    });
  }
}

// ---------------------------------------------------------------------------
// Final Page(s): Complete Master Terminal & Loop-Check Checklist Table
// ---------------------------------------------------------------------------

function renderMasterChecklistPages(
  doc: PdfDoc,
  plan: WiringPlan,
  meta: WiringManualMeta,
  copy: ManualCopy,
  t?: (key: string, params?: Record<string, unknown>) => string
): void {
  const activeModules = plan.modules.filter((m) => m.rows.length > 0);
  if (activeModules.length === 0) return;

  let page = doc.addPage();
  drawRunningHeader(page, meta, copy, plan.rows.length);

  page.text(copy.masterTitle, MARGIN_X, 82, {
    size: 14,
    font: "bold",
    color: "#1D1D1F",
  });
  const ledeRes = page.wrappedText(copy.masterLede, MARGIN_X, 96, CONTENT_W, {
    size: 8.0,
    font: "regular",
    color: "#475569",
    lineHeight: 10.5,
    maxLines: 2,
  });

  let curY = ledeRes.endY + 14;
  const bottomLimit = 772;

  const colX = {
    chk: MARGIN_X + 6,
    term: MARGIN_X + 24,
    cls: MARGIN_X + 164,
    unit: MARGIN_X + 202,
    sig: MARGIN_X + 284,
    sym: MARGIN_X + 414,
  };

  const drawTableHeader = (p: PdfPage, y: number): number => {
    p.roundRect(MARGIN_X, y, CONTENT_W, 16, 3, { fill: "#F1F5F9" });
    const opts = { size: 6.4, font: "bold" as const, color: "#475569" };
    p.text(copy.colDone, colX.chk, y + 10.8, opts);
    p.text(copy.colTerminal.toUpperCase(), colX.term, y + 10.8, opts);
    p.text(copy.colType.toUpperCase(), colX.cls, y + 10.8, opts);
    p.text(copy.colUnit.toUpperCase(), colX.unit, y + 10.8, opts);
    p.text(copy.colSignal.toUpperCase(), colX.sig, y + 10.8, opts);
    p.text(copy.colSymbol.toUpperCase(), colX.sym, y + 10.8, opts);
    return y + 18;
  };

  for (const mod of activeModules) {
    if (curY + 46 > bottomLimit) {
      page = doc.addPage();
      drawRunningHeader(page, meta, copy, plan.rows.length);
      curY = 78;
    }

    // Module section bar
    const modTitle = mod.address ? `${mod.label}  ·  I²C ${mod.address}` : mod.label;
    page.text(modTitle, MARGIN_X, curY + 10, {
      size: 9.2,
      font: "bold",
      color: "#0F766E",
    });
    curY += 15;
    curY = drawTableHeader(page, curY);

    for (let rIdx = 0; rIdx < mod.rows.length; rIdx++) {
      const row = mod.rows[rIdx]!;
      if (curY + 17 > bottomLimit) {
        page = doc.addPage();
        drawRunningHeader(page, meta, copy, plan.rows.length);
        curY = 78;
        page.text(`${modTitle} (cont.)`, MARGIN_X, curY + 10, {
          size: 8.8,
          font: "bold",
          color: "#0F766E",
        });
        curY += 15;
        curY = drawTableHeader(page, curY);
      }

      if (rIdx % 2 === 1) {
        page.rect(MARGIN_X, curY, CONTENT_W, 16, { fill: "#FAFBFD" });
      }
      page.line(MARGIN_X, curY + 16, A4_W - MARGIN_X, curY + 16, {
        stroke: "#F1F5F9",
        lineWidth: 0.5,
      });

      // Check-off square
      page.roundRect(colX.chk, curY + 3.8, 8.4, 8.4, 1.5, {
        fill: "#FFFFFF",
        stroke: "#64748B",
        lineWidth: 0.7,
      });

      // Terminal
      page.text(truncateText(row.terminal, 136, 7.0, "mono"), colX.term, curY + 10.8, {
        size: 7.0,
        font: "mono",
        color: "#1D1D1F",
      });

      // Class pill
      const pal = CLASS_COLORS[row.cls];
      page.roundRect(colX.cls, curY + 3, 28, 10.2, 5, { fill: pal.bg });
      page.text(row.cls.toUpperCase(), colX.cls + 14, curY + 10.2, {
        size: 6.2,
        font: "bold",
        color: pal.fg,
        align: "center",
      });

      // Plant unit tag
      page.text(row.signal.tag, colX.unit, curY + 10.8, {
        size: 7.5,
        font: "bold",
        color: "#1D1D1F",
        maxWidth: 82,
      });

      // Signal description
      const sigName = t
        ? t(row.signal.labelKey, row.signal.labelParams)
        : row.signal.key;
      page.text(sigName, colX.sig, curY + 10.8, {
        size: 7.5,
        font: "regular",
        color: "#1D1D1F",
        maxWidth: 134,
      });

      // Symbolic channel name (for piCtory / Bioversee agent)
      page.text(
        truncateText(row.signal.symbol, A4_W - MARGIN_X - colX.sym - 4, 6.8, "mono"),
        colX.sym,
        curY + 10.8,
        {
          size: 6.8,
          font: "mono",
          color: "#475569",
        }
      );

      curY += 16.5;
    }

    curY += 10;
  }

  // Platform commissioning notes box at foot of checklist
  const notes: string[] = [];
  if (t) {
    notes.push(
      plan.platform === "raspberry_pi" ? t("wiring.hint.pi") : t("wiring.hint.revpi")
    );
    notes.push(t("wiring.scaleNote"));
    for (const w of plan.warnings) notes.push(t(w));
  }
  if (notes.length > 0) {
    const boxH = 18 + notes.length * 13;
    if (curY + boxH > bottomLimit) {
      page = doc.addPage();
      drawRunningHeader(page, meta, copy, plan.rows.length);
      curY = 80;
    }
    page.roundRect(MARGIN_X, curY + 4, CONTENT_W, boxH, 6, {
      fill: "#FAFBFD",
      stroke: "#CBD5E1",
      lineWidth: 0.75,
    });
    page.text(copy.notesTitle.toUpperCase(), MARGIN_X + 12, curY + 16, {
      size: 6.6,
      font: "bold",
      color: "#0F766E",
    });
    notes.forEach((n, idx) => {
      page.text(`•  ${n}`, MARGIN_X + 12, curY + 28 + idx * 12, {
        size: 7.4,
        font: "regular",
        color: "#334155",
        maxWidth: CONTENT_W - 24,
      });
    });
  }
}

// ---------------------------------------------------------------------------
// Public Entry Points
// ---------------------------------------------------------------------------

export function buildWiringManualPdf(
  plan: WiringPlan,
  meta: WiringManualMeta
): Uint8Array<ArrayBuffer> {
  const lang = resolveManualLang(meta.language);
  const copy = MANUAL_COPY[lang];
  const date = meta.date ?? new Date().toISOString().slice(0, 10);
  const fullMeta: WiringManualMeta = { ...meta, date };

  const doc = new PdfDoc();
  renderCoverPage(doc, plan, fullMeta, copy);

  const steps = buildStepsForPlan(plan, copy, meta.t);
  renderStepPages(doc, plan, steps, fullMeta, copy);
  renderMasterChecklistPages(doc, plan, fullMeta, copy, meta.t);

  drawFooters(doc.getPages(), fullMeta, copy);

  return doc.toBytes({
    title: `${meta.plantName} - ${meta.plcId} Wiring Manual`,
    author: "Bioversee",
  });
}

export function downloadWiringManualPdf(
  plan: WiringPlan,
  meta: WiringManualMeta
): void {
  const bytes = buildWiringManualPdf(plan, meta);
  const blob = new Blob([bytes], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const safePlc = meta.plcId.replace(/[^A-Za-z0-9_-]+/g, "-") || "controller";
  const a = document.createElement("a");
  a.href = url;
  a.download = `wiring-guide-${safePlc}-${plan.platform}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}
