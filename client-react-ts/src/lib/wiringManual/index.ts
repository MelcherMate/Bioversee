/**
 * Wordless, monochrome IKEA-style A4 Hardware Assembly & Wiring Manual PDF.
 *
 * Raspberry Pi builds use the step cards in manualPages.ts (2D front views,
 * numbered wires, wire lists). The renderer below is still used for RevPi.
 *
 * Keeps the Bioversee company header and footer while making the pages purely
 * visual:
 *   - Page 1: Wordless tool & do/don't pictograms, large monochrome 3D isometric
 *             assembly overview, and `1× / 2×` part drawings with short codes.
 *   - Step pages: Giant step numbers (`1`, `2`, `3`…) with zero prose paragraphs —
 *                 each panel is a full-bleed 3D isometric + 2D circular zoom
 *                 illustration (ghosted context + bold black active parts/wires),
 *                 plus compact `TAG → PIN` chips only where plant signals land.
 */
import type { PlanRow, WiringPlan } from "../plcWiringPlan";
import {
  appendQrLabelsToPdfDoc,
  type QrLabelItem,
  type QrSheetLabelsCopy,
} from "../qrCode";
import {
  classifyPartIcon,
  drawHeroAssembly3d,
  drawIkeaTopPictograms,
  drawPartSilhouette,
  drawStepIllustration,
  shortPartCode,
  type ManualSceneKind,
} from "./hardwareDrawings";
import { buildPiManual } from "./manualPages";
import type { Translate } from "./manualSteps";
import { A4_H, A4_W, measureText, PdfDoc, truncateText, type PdfPage } from "./pdfWriter";

export interface WiringManualMeta {
  plantName: string;
  plcId: string;
  platformLabel: string;
  language?: string;
  t?: (key: string, params?: Record<string, unknown>) => string;
  date?: string;
  qrLabels?: readonly QrLabelItem[];
  qrCopy?: Partial<QrSheetLabelsCopy>;
}

interface PinChip {
  tag: string; // e.g. "CSTR-101 · pH"
  pin: string; // e.g. "0x48 A0"
}

interface IkeaStepSpec {
  scene: ManualSceneKind;
  chips?: PinChip[];
}

const MARGIN_X = 34;
const CONTENT_W = A4_W - MARGIN_X * 2; // 527.28 pt

/** Compact universal engineering symbol for a signal key (avoids wordy labels). */
const SHORT_SIG_CODE: Record<string, string> = {
  rotor: "RPM",
  aerator: "AIR",
  warmPump: "WARM",
  coldPump: "COLD",
  acidPump: "ACID",
  basePump: "BASE",
  temperature: "T",
  ph: "pH",
  pressure: "P",
  dissolvedOxygen: "DO₂",
  orp: "ORP",
  conductivity: "EC",
  ammonia: "NH₄",
  nitrate: "NO₃",
  chlorine: "Cl₂",
  cod: "COD",
  level: "LVL",
  levelHydrostatic: "LVL",
  floatLevel: "FLT",
  uvLamp: "UV",
  uvIntensity: "UV%",
  permeatePump: "PERM",
  backwashValve: "BW",
  tmp: "TMP",
  uvIrradiance: "UV",
  turbidity: "NTU",
  position: "POS",
  positionFb: "POS-FB",
  run: "RUN",
  runFb: "RUN-FB",
  open: "OPEN",
  openFb: "OPEN-FB",
  enable: "EN",
  circPump: "CIRC",
  heating: "HEAT",
  cooling: "COOL",
  doseAcid: "ACID",
  doseBase: "BASE",
};

function shortChipTag(row: PlanRow): string {
  const baseKey = row.signal.key.replace(/_\d+$/, "");
  const suffixMatch = row.signal.key.match(/_(\d+)$/);
  const code = SHORT_SIG_CODE[baseKey] ?? row.signal.key.slice(0, 6).toUpperCase();
  const port = row.signal.labelParams?.port;
  const suffix = port ? `#${port}` : suffixMatch ? `#${suffixMatch[1]!}` : "";
  return `${row.signal.tag} · ${code}${suffix}`;
}

function shortChipPin(row: PlanRow, addrByMod: ReadonlyMap<string, string | null>): string {
  if (row.moduleKey.startsWith("gpio#")) {
    // "GPIO17 (pin 11)" -> "GPIO17 (11)", "GPIO18 (pin 12) PWM0" -> "GPIO18 (12)"
    return row.terminal.replace("pin ", "").replace(/\s+PWM\d$/, "");
  }
  if (row.moduleKey.startsWith("onewire#")) {
    const num = row.channelId.replace("ow", "#");
    return `GPIO4 (7) ${num}`;
  }
  const addr = addrByMod.get(row.moduleKey);
  if (addr) {
    return `${addr} · ${row.terminal}`;
  }
  const shortMod = row.moduleLabel.replace("RevPi ", "").replace(/\s+/g, "");
  return `${shortMod} · ${row.terminal.replace(/\s+/g, "")}`;
}

function buildIkeaSteps(plan: WiringPlan): IkeaStepSpec[] {
  const addrByMod = new Map<string, string | null>();
  for (const m of plan.modules) addrByMod.set(m.key, m.address);

  const toChip = (r: PlanRow): PinChip => ({
    tag: shortChipTag(r),
    pin: shortChipPin(r, addrByMod),
  });

  const steps: IkeaStepSpec[] = [];

  if (plan.platform === "raspberry_pi") {
    // 1. Mount & Pin 1 orientation (pure visual)
    steps.push({ scene: "pi_mount" });

    // 2. I²C bus & ADDR jumpers
    const i2cMods = plan.modules.filter((m) =>
      ["mcp23017", "ads1115", "mcp4728"].includes(m.type)
    );
    if (i2cMods.length > 0) {
      const addrTargets = ["GND", "VDD", "SDA", "SCL"];
      steps.push({
        scene: "pi_i2c",
        chips: i2cMods.map((m) => {
          const idx = Number(m.key.split("#")[1] ?? 1);
          const strap =
            m.type === "ads1115"
              ? `ADDR→${addrTargets[(idx - 1) % 4]!}`
              : m.type === "mcp23017"
                ? `A2..0=${((idx - 1) & 7).toString(2).padStart(3, "0")}`
                : "I²C";
          return {
            tag: `${m.type.toUpperCase()} #${idx}`,
            pin: `${m.address ?? ""} (${strap})`,
          };
        }),
      });
    }

    // 3. 1-Wire probes
    const owRows = plan.rows.filter((r) => r.moduleKey.startsWith("onewire#"));
    if (owRows.length > 0) {
      steps.push({ scene: "pi_onewire", chips: owRows.map(toChip) });
    }

    // 4. 4–20 mA AI + 150 Ohm shunts
    const aiRows = plan.rows.filter((r) => r.cls === "ai");
    if (aiRows.length > 0) {
      steps.push({ scene: "pi_ai_shunt", chips: aiRows.map(toChip) });
    }

    // 5. Relays (DO) & Digital inputs (DI)
    const dioRows = plan.rows.filter((r) => r.cls === "do" || r.cls === "di");
    if (dioRows.length > 0) {
      steps.push({ scene: "pi_relay_do", chips: dioRows.map(toChip) });
    }

    // 6. 0–10 V Analog outputs (AO)
    const aoRows = plan.rows.filter((r) => r.cls === "ao");
    if (aoRows.length > 0) {
      steps.push({ scene: "pi_ao_010v", chips: aoRows.map(toChip) });
    }
  } else {
    // KUNBUS RevPi
    // 1. DIN rail + PiBridge snap (pure visual)
    steps.push({ scene: "revpi_rail" });

    // 2. 24 V DC + FE power plug (pure visual)
    steps.push({ scene: "revpi_power" });

    // 3. DIO / Relay outputs & inputs
    const dioRows = plan.rows.filter((r) => r.cls === "do" || r.cls === "di");
    if (dioRows.length > 0) {
      steps.push({ scene: "revpi_dio", chips: dioRows.map(toChip) });
    }

    // 4. AIO / MIO 4–20 mA & 0–10 V
    const analogRows = plan.rows.filter((r) => r.cls === "ai" || r.cls === "ao");
    if (analogRows.length > 0) {
      steps.push({ scene: "revpi_analog", chips: analogRows.map(toChip) });
    }

    // 5. 3-wire Pt100 RTD probes
    const rtdRows = plan.rows.filter((r) => r.cls === "rtd");
    if (rtdRows.length > 0) {
      steps.push({ scene: "revpi_pt100", chips: rtdRows.map(toChip) });
    }
  }

  // Final visual check sequence (0 words!)
  steps.push({ scene: "final_verify" });

  return steps;
}

// ---------------------------------------------------------------------------
// Company-Style Header & Footer (Matching Bioversee PrintTemplates)
// ---------------------------------------------------------------------------

function drawCompanyHeader(page: PdfPage, meta: WiringManualMeta): void {
  page.bioverseeWordmark(MARGIN_X, 26, 94);

  const rightX = A4_W - MARGIN_X;
  page.text(`${meta.plantName} · ${meta.plcId}`, rightX, 35, {
    size: 9.5,
    font: "bold",
    color: "#1D1D1F",
    align: "right",
    maxWidth: 260,
  });
  page.text(
    `${meta.platformLabel}${meta.date ? ` · ${meta.date}` : ""}`,
    rightX,
    47,
    {
      size: 7.5,
      font: "regular",
      color: "#6E6E73",
      align: "right",
      maxWidth: 260,
    }
  );

  page.line(MARGIN_X, 57, A4_W - MARGIN_X, 57, {
    stroke: "#E8E8ED",
    lineWidth: 0.8,
  });
}

function drawCompanyFooters(pages: readonly PdfPage[], meta: WiringManualMeta): void {
  const total = pages.length;
  pages.forEach((page, i) => {
    const y = A4_H - 23;
    page.line(MARGIN_X, y - 10, A4_W - MARGIN_X, y - 10, {
      stroke: "#E8E8ED",
      lineWidth: 0.7,
    });
    page.text(
      `Bioversee · ${meta.plantName} · ${meta.plcId} (${meta.platformLabel})`,
      MARGIN_X,
      y,
      {
        size: 7.2,
        font: "regular",
        color: "#86868B",
        maxWidth: CONTENT_W - 70,
      }
    );
    page.text(`${i + 1} / ${total}`, A4_W - MARGIN_X, y, {
      size: 7.6,
      font: "bold",
      color: "#1D1D1F",
      align: "right",
    });
  });
}

// ---------------------------------------------------------------------------
// Page 1: Wordless IKEA Cover (Pictograms + 3D Hero + Parts Silhouettes)
// ---------------------------------------------------------------------------

function renderIkeaCoverPage(
  doc: PdfDoc,
  plan: WiringPlan,
  meta: WiringManualMeta
): void {
  const page = doc.addPage();
  drawCompanyHeader(page, meta);

  // 1. Wordless IKEA Tool & Do/Don't Pictogram Strip (y = 70..136, h = 66)
  drawIkeaTopPictograms(page, {
    x: MARGIN_X,
    y: 70,
    w: CONTENT_W,
    h: 66,
  });

  // 2. Large Monochrome 3D Isometric Hero Drawing (y = 148..424, h = 276)
  const hy = 148;
  const hh = 276;
  page.roundRect(MARGIN_X, hy, CONTENT_W, hh, 8, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.05,
  });
  page.clipRoundRect(MARGIN_X + 2, hy + 2, CONTENT_W - 4, hh - 4, 6, () => {
    drawHeroAssembly3d(page, plan, {
      x: MARGIN_X + 12,
      y: hy + 10,
      w: CONTENT_W - 24,
      h: hh - 20,
    });
  });

  // 3. Clean Open IKEA Parts Grid (`1×`, `2×`, `5×` + 3D Part Drawing + Short Code)
  const py = 438;
  const cols = 3;
  const gapX = 12;
  const gapY = 10;
  const cellW = (CONTENT_W - gapX * (cols - 1)) / cols;
  const shownParts = plan.parts.slice(0, 12);
  const rows = Math.max(1, Math.ceil(shownParts.length / cols));
  const availH = 788 - py;
  const cellH = Math.min(82, Math.floor((availH - (rows - 1) * gapY) / rows));

  shownParts.forEach((part, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cx = MARGIN_X + col * (cellW + gapX);
    const cy = py + row * (cellH + gapY);

    page.roundRect(cx, cy, cellW, cellH, 6, {
      fill: "#FFFFFF",
      stroke: "#E8E8ED",
      lineWidth: 0.8,
    });

    // Left: Large monochrome 3D isometric silhouette
    const iconW = Math.min(76, cellW * 0.48);
    drawPartSilhouette(page, classifyPartIcon(part.name), {
      x: cx + 6,
      y: cy + 5,
      w: iconW,
      h: cellH - 10,
    });

    // Right: Giant IKEA quantity ("1×", "2×", "5×") + 1-2 word hardware code
    const tx = cx + iconW + 12;
    page.text(`${part.qty}×`, tx, cy + cellH * 0.48, {
      size: 16.5,
      font: "bold",
      color: "#1D1D1F",
    });
    page.text(shortPartCode(part.name), tx, cy + cellH * 0.74, {
      size: 7.4,
      font: "mono",
      color: "#6E6E73",
      maxWidth: cellW - iconW - 18,
    });

    if (part.add > 0) {
      const badge = `+${part.add}`;
      const bw = measureText(badge, 6.4, "bold") + 8;
      page.roundRect(cx + cellW - bw - 6, cy + 6, bw, 12, 6, {
        fill: "#FFFFFF",
        stroke: "#1D1D1F",
        lineWidth: 0.8,
      });
      page.text(badge, cx + cellW - bw / 2 - 6, cy + 14.3, {
        size: 6.4,
        font: "bold",
        color: "#1D1D1F",
        align: "center",
      });
    }
  });
}

// ---------------------------------------------------------------------------
// Step Pages: 2 Giant Wordless IKEA Step Frames per A4 Sheet
// ---------------------------------------------------------------------------

function renderIkeaStepPages(
  doc: PdfDoc,
  plan: WiringPlan,
  steps: readonly IkeaStepSpec[],
  meta: WiringManualMeta
): void {
  const perPage = 2;
  const topY = 70;
  const gapY = 14;
  const cardH = 352;

  for (let i = 0; i < steps.length; i += perPage) {
    const page = doc.addPage();
    drawCompanyHeader(page, meta);

    steps.slice(i, i + perPage).forEach((step, localIdx) => {
      const stepNum = i + localIdx + 1;
      const cy = topY + localIdx * (cardH + gapY);
      drawIkeaStepFrame(page, plan, step, stepNum, cy, cardH);
    });
  }
}

function drawIkeaStepFrame(
  page: PdfPage,
  plan: WiringPlan,
  step: IkeaStepSpec,
  stepNum: number,
  y: number,
  h: number
): void {
  page.roundRect(MARGIN_X, y, CONTENT_W, h, 8, {
    fill: "#FFFFFF",
    stroke: "#1D1D1F",
    lineWidth: 1.05,
  });

  const chips = step.chips ?? [];
  const chipCols = 3;
  const shownChips = chips.slice(0, 12);
  const chipRows = shownChips.length > 0 ? Math.ceil(shownChips.length / chipCols) : 0;
  const chipBandH = chipRows > 0 ? chipRows * 16 + 14 : 0;

  // Full-bleed visual stage occupying almost the entire step card!
  const stageH = h - chipBandH - 12;
  page.clipRoundRect(MARGIN_X + 2, y + 2, CONTENT_W - 4, stageH, 6, () => {
    drawStepIllustration(page, step.scene, plan, {
      x: MARGIN_X + 12,
      y: y + 8,
      w: CONTENT_W - 24,
      h: stageH - 10,
    });
  });

  // Giant bold IKEA step number in top-left corner (ZERO title or prose!)
  page.text(`${stepNum}`, MARGIN_X + 18, y + 32, {
    size: 24,
    font: "bold",
    color: "#1D1D1F",
  });

  // Compact monochrome `TAG → PIN` badge strip at bottom (only on signal steps)
  if (shownChips.length > 0) {
    const stripTop = y + h - chipBandH;
    page.line(MARGIN_X + 12, stripTop, A4_W - MARGIN_X - 12, stripTop, {
      stroke: "#E8E8ED",
      lineWidth: 0.65,
    });

    const gapX = 8;
    const colW = (CONTENT_W - 28 - gapX * (chipCols - 1)) / chipCols;

    shownChips.forEach((chip, idx) => {
      const col = idx % chipCols;
      const row = Math.floor(idx / chipCols);
      const cx = MARGIN_X + 14 + col * (colW + gapX);
      const cy = stripTop + 6 + row * 15.5;

      // Tiny check square + TAG → PIN
      page.rect(cx, cy + 1.5, 7, 7, {
        fill: "#FFFFFF",
        stroke: "#86868B",
        lineWidth: 0.65,
      });
      page.text(truncateText(chip.tag, colW * 0.5, 6.3, "bold"), cx + 10, cy + 7.3, {
        size: 6.3,
        font: "bold",
        color: "#1D1D1F",
      });
      page.text(
        truncateText(`→ ${chip.pin}`, colW * 0.46, 6.1, "mono"),
        cx + colW,
        cy + 7.3,
        {
          size: 6.1,
          font: "mono",
          color: "#1D1D1F",
          align: "right",
        }
      );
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
  const date = meta.date ?? new Date().toISOString().slice(0, 10);
  const fullMeta: WiringManualMeta = { ...meta, date };
  const title = `${meta.plantName} - ${meta.plcId} Assembly Guide`;

  if (plan.platform === "raspberry_pi") {
    const tr: Translate = (key, fallback, params) => {
      const out = meta.t?.(key, params);
      return out && out !== key ? out : fallback;
    };
    const { plantName, plcId, platformLabel } = meta;
    const piDoc = buildPiManual(
      plan,
      { plantName, plcId, platformLabel, date },
      tr
    );
    if (meta.qrLabels && meta.qrLabels.length > 0) {
      appendQrLabelsToPdfDoc(piDoc, meta.qrLabels, meta.qrCopy);
    }
    return piDoc.toBytes({
      title,
      author: "Bioversee",
    });
  }

  const doc = new PdfDoc();
  renderIkeaCoverPage(doc, plan, fullMeta);

  const steps = buildIkeaSteps(plan);
  renderIkeaStepPages(doc, plan, steps, fullMeta);

  drawCompanyFooters(doc.getPages(), fullMeta);
  if (meta.qrLabels && meta.qrLabels.length > 0) {
    appendQrLabelsToPdfDoc(doc, meta.qrLabels, meta.qrCopy);
  }

  return doc.toBytes({
    title,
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
