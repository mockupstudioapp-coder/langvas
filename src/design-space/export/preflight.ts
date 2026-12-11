import type { Design, Measurements } from "@/contract/design";

/**
 * Prüfungen vor dem Export (E3): Bricht der Text im Export genauso um wie im Editor,
 * und sind die Schriften im Druck-PDF eingebettet?
 */

export interface LayoutMismatch {
  pageId: string;
  layerId: string;
  layer: string;
  detail: string;
}

/** Gleicher Umbruch: bedruckte Fläche je Text höchstens eine halbe Zeile höher/niedriger, Breite fast gleich. */
export function compareLayout(design: Design, editor: Measurements, exported: Measurements): LayoutMismatch[] {
  const out: LayoutMismatch[] = [];
  for (const page of design.pages) {
    for (const l of page.layers) {
      if (l.type !== "text" || l.hidden) continue;
      const a = editor[page.id]?.[l.id];
      const b = exported[page.id]?.[l.id];
      if (!a || !b) continue;
      const lineH = l.style.size * l.style.lineHeight;
      const ha = a.ink?.h ?? a.contentH;
      const hb = b.ink?.h ?? b.contentH;
      const wa = a.ink?.w ?? a.contentW;
      const wb = b.ink?.w ?? b.contentW;
      if (Math.abs(ha - hb) > lineH * 0.5) {
        out.push({ pageId: page.id, layerId: l.id, layer: l.name, detail: `${Math.max(1, Math.round(ha / lineH))} Zeilen im Editor, ${Math.max(1, Math.round(hb / lineH))} im Export` });
      } else if (Math.abs(wa - wb) > Math.max(2, 0.03 * Math.max(wa, wb))) {
        out.push({ pageId: page.id, layerId: l.id, layer: l.name, detail: "anderer Zeilenfall" });
      }
    }
  }
  return out;
}

export interface PreflightResult {
  layout: { match: boolean; mismatches: LayoutMismatch[] };
  fonts: Record<string, PdfFontReport>;
  /** Druckseiten: Blattgröße im PDF und daraus der Beschnitt je Seite. */
  print?: Record<string, PrintSize>;
  /** Bildschirmformate: Pixelmaße des PNG-Exports. */
  screen?: Record<string, { width: number; height: number }>;
  ms: number;
}

export interface PrintSize {
  widthMm: number;
  heightMm: number;
  bleedMm: number;
}

const PT_TO_MM = 25.4 / 72;

/** Blattgröße der ersten Seite aus der MediaBox (in mm). */
export function pdfPageSizeMm(pdf: Uint8Array): { widthMm: number; heightMm: number } | null {
  const s = Buffer.from(pdf).toString("latin1");
  const m = s.match(/\/MediaBox\s*\[\s*(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)\s*\]/);
  if (!m) return null;
  const [x0, y0, x1, y1] = m.slice(1).map(Number);
  return { widthMm: round1((x1 - x0) * PT_TO_MM), heightMm: round1((y1 - y0) * PT_TO_MM) };
}

/** Beschnitt = (Blatt − Endformat) / 2, Endformat in pt. Kleinere Seite zählt. */
export function bleedFrom(sheet: { widthMm: number; heightMm: number }, trim: { width: number; height: number }): number {
  const bx = (sheet.widthMm - trim.width * PT_TO_MM) / 2;
  const by = (sheet.heightMm - trim.height * PT_TO_MM) / 2;
  return round1(Math.min(bx, by));
}

/** Pixelmaße aus dem PNG-Kopf. */
export function pngSize(png: Uint8Array): { width: number; height: number } {
  const b = Buffer.from(png);
  return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export interface PdfFontReport {
  embedded: boolean;
  names: string[];
}

/** Liest die Schriften aus dem PDF: Jede braucht eine eingebettete Datei, keine Type-3-Ersatzschrift. */
export function pdfFonts(pdf: Uint8Array): PdfFontReport {
  const s = Buffer.from(pdf).toString("latin1");
  const names = [...new Set([...s.matchAll(/\/BaseFont\s*\/(?:[A-Z]{6}\+)?([^\s/<>[\]()]+)/g)].map((m) => m[1]))];
  const descriptors = (s.match(/\/Type\s*\/FontDescriptor/g) ?? []).length;
  const files = (s.match(/\/FontFile[23]?\b/g) ?? []).length;
  const type3 = /\/Subtype\s*\/Type3/.test(s);
  return { embedded: descriptors > 0 && files >= descriptors && !type3, names };
}
