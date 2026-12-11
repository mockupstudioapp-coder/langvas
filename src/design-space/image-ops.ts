import { layerChange, type Change } from "@/contract/changes";
import type { Design, ImageLayer } from "@/contract/design";

/**
 * Bilder im Design Space. Wie bei Texten gilt: Inhalt geteilt, Layout pro Format.
 * Bild tauschen trifft alle Formate (ein Schritt), jedes Format bekommt den Zuschnitt
 * seines Archetyps. Zuschneiden betrifft nur die eine Seite.
 */

/** Schlüssel des Bildplatzes: `shared`, sonst die Rolle aus der Id (p-visual / s-visual → visual). */
export function imageKey(layer: ImageLayer): string {
  return layer.shared ?? layer.id.replace(/^[a-z]+-/, "");
}

/** Alle Bild-Ebenen, die dasselbe Bild zeigen (über alle Formate). */
export function imageGroup(design: Design, pageId: string, layerId: string): { pageId: string; layer: ImageLayer }[] {
  const page = design.pages.find((p) => p.id === pageId);
  const layer = page?.layers.find((l) => l.id === layerId);
  if (!layer || layer.type !== "image") return [];
  const key = imageKey(layer);
  return design.pages.flatMap((p) => p.layers.filter((l): l is ImageLayer => l.type === "image" && imageKey(l) === key).map((l) => ({ pageId: p.id, layer: l })));
}

export interface NewImage {
  src: string;
  assetRef?: string | null;
  alt?: string;
  /** Fotos füllen den Rahmen (cover), Freisteller und Produkte bleiben ganz sichtbar (contain). */
  fit?: "cover" | "contain";
}

/** Bild tauschen: neues Bild in allen Formaten, Zuschnitt zurück auf den Archetyp der jeweiligen Seite. */
export function swapImageChanges(design: Design, pageId: string, layerId: string, img: NewImage): Change[] {
  return imageGroup(design, pageId, layerId).map(({ pageId: pid, layer }) =>
    layerChange(design, pid, layer.id, {
      src: img.src,
      assetRef: img.assetRef ?? null,
      alt: img.alt ?? "",
      fit: img.fit ?? layer.fit,
      crop: null,
      hidden: false,
    }),
  );
}

/** Ausschnitt nur auf dieser Seite. Mittig ohne Zoom heißt: Zuschnitt des Archetyps. */
export function cropChange(design: Design, pageId: string, layerId: string, crop: { x: number; y: number; zoom: number }): Change {
  const r = (n: number) => Math.round(n * 1000) / 1000;
  const c = { x: r(Math.min(1, Math.max(0, crop.x))), y: r(Math.min(1, Math.max(0, crop.y))), zoom: r(Math.min(4, Math.max(1, crop.zoom))) };
  const isDefault = Math.abs(c.x - 0.5) < 0.001 && Math.abs(c.y - 0.5) < 0.001 && c.zoom <= 1.001;
  return layerChange(design, pageId, layerId, { crop: isDefault ? null : c });
}

/** Eigenes Foto für den Browser verkleinern (lange Seite höchstens `max` px, JPEG). */
export async function downscaleImage(file: File, max = 1600): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale), h = Math.round(bitmap.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();
  const isPng = file.type === "image/png";
  return canvas.toDataURL(isPng ? "image/png" : "image/jpeg", 0.86);
}
