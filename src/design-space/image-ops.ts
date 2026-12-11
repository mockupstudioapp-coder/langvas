import { layerChange, type Change } from "@/contract/changes";
import type { Design, ImageLayer, Layer, Page } from "@/contract/design";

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

/**
 * Hintergrundbild: deckt die ganze Seite (bis in den Beschnitt). Verschieben bewegt dann
 * das Bild im Rahmen (Ausschnitt), nicht den Rahmen, sonst entstehen Lücken am Rand.
 */
export function isBackdropImage(page: Pick<Page, "width" | "height">, layer: Layer): layer is ImageLayer {
  const EPS = 0.5;
  return layer.type === "image" && layer.x <= EPS && layer.y <= EPS && layer.x + layer.w >= page.width - EPS && layer.y + layer.h >= page.height - EPS;
}

/**
 * Neuer Ausschnitt beim Ziehen eines Hintergrundbilds um (dx, dy) Seiteneinheiten. Mit
 * object-fit: cover und Zoom um den Fokuspunkt liegt die linke Bildkante bei -x · Überstand;
 * also verschiebt sich der Fokuspunkt um -dx / Überstand. Ohne Überstand bleibt er stehen.
 */
export function panCrop(layer: Pick<ImageLayer, "w" | "h" | "crop">, natural: { width: number; height: number }, dx: number, dy: number): { x: number; y: number; zoom: number } {
  const c = layer.crop ?? { x: 0.5, y: 0.5, zoom: 1 };
  const s = Math.max(layer.w / natural.width, layer.h / natural.height) * c.zoom;
  const ox = natural.width * s - layer.w;
  const oy = natural.height * s - layer.h;
  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  return { x: ox > 0.5 ? clamp(c.x - dx / ox) : c.x, y: oy > 0.5 ? clamp(c.y - dy / oy) : c.y, zoom: c.zoom };
}

/** Gleichmäßig an einer Ecke skalieren, die gegenüberliegende Ecke bleibt stehen. */
export function scaleFromCorner(o: { x: number; y: number; w: number; h: number }, handle: string, dx: number, dy: number) {
  const sx = handle.includes("e") ? (o.w + dx) / o.w : handle.includes("w") ? (o.w - dx) / o.w : 1;
  const sy = handle.includes("s") ? (o.h + dy) / o.h : handle.includes("n") ? (o.h - dy) / o.h : 1;
  const s = Math.max(Math.max(sx, sy), 8 / Math.min(o.w, o.h));
  const w = o.w * s, h = o.h * s;
  return { x: handle.includes("w") ? o.x + o.w - w : o.x, y: handle.includes("n") ? o.y + o.h - h : o.y, w, h };
}
