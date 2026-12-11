import type { Backdrop } from "@/contract/design";
import { BACKDROP_COLS, BACKDROP_SUPERSAMPLE, backdropRows, encodeGrid, lumaGrid } from "@/design-system/lint/backdrop";

/**
 * Helligkeitsraster eines Bildes im Browser (gleiche Kodierung wie auf dem Server). So prüft
 * der Editor den Kontrast auch bei älteren Entwürfen, getauschten Bildern und Uploads am
 * Bild hinter dem Text. Fremde Bilder ohne CORS lassen sich nicht auslesen: dann null.
 */
export async function measureBackdrop(src: string): Promise<Backdrop | null> {
  try {
    const img = new Image();
    if (/^https?:/i.test(src)) img.crossOrigin = "anonymous";
    img.src = src;
    await img.decode();
    const w = img.naturalWidth, h = img.naturalHeight;
    if (!w || !h) return null;
    const cols = BACKDROP_COLS, rows = backdropRows(w, h, cols), k = BACKDROP_SUPERSAMPLE;
    const canvas = document.createElement("canvas");
    canvas.width = cols * k;
    canvas.height = rows * k;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { src, w, h, cols, rows, luma: encodeGrid(lumaGrid(data, canvas.width, canvas.height, cols, rows)) };
  } catch {
    return null;
  }
}
