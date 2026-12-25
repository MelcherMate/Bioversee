/**
 * Wiring guide of a PLC as a black-and-white A4 PDF: one card per device with
 * its wires from end to end, for people who have never wired anything. The
 * labels with the QR codes follow at the end.
 */
import type { WiringPlan } from "../plcWiringPlan";
import { appendQrLabelsToPdfDoc, type QrLabelItem, type QrSheetLabelsCopy } from "../qrCode";
import type { Translate } from "./guideCards";
import { buildGuide, drawFooters } from "./guidePages";

export interface WiringManualMeta {
  plantName: string;
  plcId: string;
  platformLabel: string;
  t: Translate;
  date?: string;
  qrLabels?: readonly QrLabelItem[];
  qrCopy?: Partial<QrSheetLabelsCopy>;
}

export function buildWiringManualPdf(plan: WiringPlan, meta: WiringManualMeta): Uint8Array<ArrayBuffer> {
  const { plantName, plcId, platformLabel } = meta;
  const guideMeta = { plantName, plcId, platformLabel, date: meta.date ?? new Date().toISOString().slice(0, 10) };
  const doc = buildGuide(plan, guideMeta, meta.t);
  drawFooters(doc.getPages(), guideMeta);
  if (meta.qrLabels?.length) appendQrLabelsToPdfDoc(doc, meta.qrLabels, meta.qrCopy);
  return doc.toBytes({ title: `${plantName} - ${plcId} wiring guide`, author: "Bioversee" });
}

export function downloadWiringManualPdf(plan: WiringPlan, meta: WiringManualMeta): void {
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
