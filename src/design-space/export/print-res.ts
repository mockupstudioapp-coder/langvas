import { printSource, type Design, type ImageLayer, type Page } from "@/contract/design";

/**
 * Druckauflösung: Wie viele Bildpunkte pro Zoll hat ein Bild auf dem gedruckten Plakat?
 * Nano Banana liefert Entwürfe in 2K (lange Kante etwa 2000 px), das sind auf A4 rund
 * 165 ppi. Für den Druck sind 300 ppi gut; ab 240 ppi sieht man auf A4 keinen Unterschied.
 * Hochgerechnet wird erst beim Export und nur das gewählte Plakat.
 */

export const PRINT_PPI = 300;
export const MIN_PRINT_PPI = 240;
/** Geschätzter Preis für ein Bild in 4K (Nano Banana 3 Upsample, Bild-Token). */
export const UPSCALE_USD = 0.08;

/** Eine fertige Druckfassung, Schlüssel ist die Quelle im Editor. */
export interface PrintVersionInput {
  src: string;
  width: number;
  height: number;
}

export interface ImageSize {
  width: number;
  height: number;
}

/** Bildpunkte pro Zoll eines Bildes in seinem Rahmen. Nur für Druckseiten (Einheit pt). */
export function effectivePpi(layer: Pick<ImageLayer, "w" | "h" | "fit" | "crop">, page: Pick<Page, "unit">, img: ImageSize): number | null {
  if (page.unit !== "pt" || img.width <= 0 || img.height <= 0) return null;
  const sx = layer.w / img.width;
  const sy = layer.h / img.height;
  // pt pro Bildpunkt: cover füllt den Rahmen (größerer Faktor), Zoom vergrößert weiter
  const ptPerPx = (layer.fit === "contain" ? Math.min(sx, sy) : Math.max(sx, sy)) * (layer.crop?.zoom ?? 1);
  return 72 / ptPerPx;
}

export interface PrintImage {
  /** Das Bild, wie der Editor es zeigt (Schlüssel für die hochgerechnete Fassung). */
  src: string;
  /** Kleinste Auflösung über alle Stellen, an denen das Bild vorkommt. */
  ppi: number;
  /** Schon hochgerechnet (die Druckfassung gilt für dieses Bild). */
  upgraded: boolean;
  layers: { pageId: string; layerId: string; name: string }[];
}

/**
 * Alle Bilder der Druckseiten mit ihrer Auflösung. `sizes` sind die Pixelmaße der
 * Bilder (Schlüssel: die Quelle, die gedruckt wird). Bilder ohne bekannte Größe fehlen.
 */
export function printImages(design: Design, sizes: Record<string, ImageSize>, pageIds?: string[]): PrintImage[] {
  const out = new Map<string, PrintImage>();
  for (const page of design.pages) {
    if (page.unit !== "pt" || (pageIds && !pageIds.includes(page.id))) continue;
    for (const layer of page.layers) {
      if (layer.type !== "image" || layer.hidden) continue;
      const source = printSource(layer);
      const upgraded = source !== layer.src;
      const size = upgraded ? { width: layer.print!.width, height: layer.print!.height } : sizes[source];
      if (!size) continue;
      const ppi = effectivePpi(layer, page, size);
      if (ppi === null) continue;
      const cur = out.get(layer.src) ?? { src: layer.src, ppi, upgraded, layers: [] };
      cur.ppi = Math.min(cur.ppi, ppi);
      cur.upgraded = cur.upgraded && upgraded;
      cur.layers.push({ pageId: page.id, layerId: layer.id, name: layer.name });
      out.set(layer.src, cur);
    }
  }
  return [...out.values()];
}

/** Die Quellen, die vor dem Druck größer werden sollten. */
export function needsUpscale(images: PrintImage[]): PrintImage[] {
  return images.filter((i) => !i.upgraded && i.ppi < MIN_PRINT_PPI);
}

/** Hochgerechnete Fassungen in alle Bildebenen mit derselben Quelle eintragen (alle Seiten). */
export function withPrintVersions(design: Design, versions: Record<string, PrintVersionInput>): Design {
  return {
    ...design,
    pages: design.pages.map((page) => ({
      ...page,
      layers: page.layers.map((layer) => {
        if (layer.type !== "image") return layer;
        const v = versions[layer.src];
        return v ? { ...layer, print: { for: layer.src, src: v.src, width: v.width, height: v.height } } : layer;
      }),
    })),
  };
}
