import { z } from "zod";
import type { Page } from "@/contract/design";

/**
 * Koordinaten zwischen Bild und Seite. Vision-Modelle liefern Boxen auf einer Skala von
 * 0 bis 1000 (Gemini-Konvention: oben, links, unten, rechts). Das Bild füllt die Seite
 * samt Beschnitt wie `object-fit: cover`, mittig. Genau so zeichnet der Renderer die
 * Hintergrundebene, deshalb landen umgerechnete Boxen an derselben Stelle.
 */

export const BoxSchema = z.object({
  ymin: z.number().describe("oben, 0–1000"),
  xmin: z.number().describe("links, 0–1000"),
  ymax: z.number().describe("unten, 0–1000"),
  xmax: z.number().describe("rechts, 0–1000"),
});
export type Box = z.infer<typeof BoxSchema>;

/** Rechteck in Seiteneinheiten (Ursprung = Endformat oben links). */
export interface Frame {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Cover {
  s: number;
  x0: number;
  y0: number;
}

export function coverTransform(page: Pick<Page, "width" | "height" | "bleed">, imgW: number, imgH: number): Cover {
  const fullW = page.width + 2 * page.bleed;
  const fullH = page.height + 2 * page.bleed;
  const s = Math.max(fullW / imgW, fullH / imgH);
  return { s, x0: -page.bleed + (fullW - imgW * s) / 2, y0: -page.bleed + (fullH - imgH * s) / 2 };
}

export function clampBox(b: Box): Box {
  const c = (v: number) => Math.min(1000, Math.max(0, v));
  const ymin = c(Math.min(b.ymin, b.ymax)), ymax = c(Math.max(b.ymin, b.ymax));
  const xmin = c(Math.min(b.xmin, b.xmax)), xmax = c(Math.max(b.xmin, b.xmax));
  return { ymin, xmin, ymax, xmax };
}

/** Box (0–1000 vom Bild) → Rahmen auf der Seite. */
export function boxToFrame(box: Box, t: Cover, imgW: number, imgH: number): Frame {
  const b = clampBox(box);
  return {
    x: t.x0 + (b.xmin / 1000) * imgW * t.s,
    y: t.y0 + (b.ymin / 1000) * imgH * t.s,
    w: ((b.xmax - b.xmin) / 1000) * imgW * t.s,
    h: ((b.ymax - b.ymin) / 1000) * imgH * t.s,
  };
}

/** Rahmen auf der Seite → Box (0–1000 vom Bild). */
export function frameToBox(f: Frame, t: Cover, imgW: number, imgH: number): Box {
  return clampBox({
    xmin: ((f.x - t.x0) / (imgW * t.s)) * 1000,
    ymin: ((f.y - t.y0) / (imgH * t.s)) * 1000,
    xmax: ((f.x + f.w - t.x0) / (imgW * t.s)) * 1000,
    ymax: ((f.y + f.h - t.y0) / (imgH * t.s)) * 1000,
  });
}

/** Box → Pixelrechteck im Bild (ganzzahlig, im Bild). */
export function boxToPixels(box: Box, imgW: number, imgH: number, pad = 0): { left: number; top: number; width: number; height: number } {
  const b = clampBox(box);
  const left = Math.max(0, Math.floor((b.xmin / 1000) * imgW - pad));
  const top = Math.max(0, Math.floor((b.ymin / 1000) * imgH - pad));
  const right = Math.min(imgW, Math.ceil((b.xmax / 1000) * imgW + pad));
  const bottom = Math.min(imgH, Math.ceil((b.ymax / 1000) * imgH + pad));
  return { left, top, width: Math.max(1, right - left), height: Math.max(1, bottom - top) };
}

export function union(boxes: Box[]): Box {
  return {
    ymin: Math.min(...boxes.map((b) => b.ymin)),
    xmin: Math.min(...boxes.map((b) => b.xmin)),
    ymax: Math.max(...boxes.map((b) => b.ymax)),
    xmax: Math.max(...boxes.map((b) => b.xmax)),
  };
}

/** Überdeckung zweier Rahmen (0–1). */
export function iou(a: Frame, b: Frame): number {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const all = a.w * a.h + b.w * b.h - inter;
  return all > 0 ? inter / all : 0;
}

/** Seitenverhältnis von FAL, das dem Format am nächsten kommt. */
export function aspectFor(format: Page["format"]): "2:3" | "9:16" {
  return format === "story-9x16" ? "9:16" : "2:3";
}
