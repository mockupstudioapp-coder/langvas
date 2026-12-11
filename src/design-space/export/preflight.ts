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
  ms: number;
}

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
