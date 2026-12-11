import { resolveColor, type BrandKit } from "@/contract/brand-kit";
import type { Backdrop, Design, ImageLayer, Layer, Page } from "@/contract/design";
import { luminance, parseHex } from "./color";

/**
 * Was hinter einem Text wirklich liegt. Ein Bild bekommt ein grobes Helligkeitsraster
 * (48 Spalten über die Bildbreite), damit die Kontrastprüfung den Text gegen die Pixel
 * darunter misst und nicht gegen eine Seitenfarbe, die man gar nicht sieht.
 *
 * Kodierung pro Zelle: 0 = durchsichtig (darunter weiterschauen), sonst
 * 1 + round(sqrt(L) · 254) mit L = relative Luminanz (0–1). Die Wurzel hält dunkle Töne genau.
 */
export const BACKDROP_COLS = 48;
/** Pixel pro Zelle und Achse, mit denen das Raster gemittelt wird. */
export const BACKDROP_SUPERSAMPLE = 4;

const lin = (c: number) => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const LIN = Array.from({ length: 256 }, (_, i) => lin(i));

export function backdropRows(w: number, h: number, cols = BACKDROP_COLS): number {
  return Math.max(1, Math.round((h / w) * cols));
}

/** Raster aus RGBA-Pixeln: Luminanz linear gemittelt, Transparenz auf Weiß gerechnet. */
export function lumaGrid(data: ArrayLike<number>, width: number, height: number, cols: number, rows: number): Uint8Array {
  const sum = new Float64Array(cols * rows);
  const alpha = new Float64Array(cols * rows);
  const n = new Float64Array(cols * rows);
  for (let y = 0; y < height; y++) {
    const r = Math.min(rows - 1, Math.floor((y * rows) / height));
    for (let x = 0; x < width; x++) {
      const c = Math.min(cols - 1, Math.floor((x * cols) / width));
      const i = (y * width + x) * 4;
      const a = data[i + 3] / 255;
      const L = 0.2126 * LIN[data[i]] + 0.7152 * LIN[data[i + 1]] + 0.0722 * LIN[data[i + 2]];
      const k = r * cols + c;
      sum[k] += L * a;
      alpha[k] += a;
      n[k]++;
    }
  }
  const out = new Uint8Array(cols * rows);
  for (let k = 0; k < out.length; k++) {
    if (!n[k] || alpha[k] / n[k] < 0.5) continue; // überwiegend durchsichtig
    out[k] = 1 + Math.round(Math.sqrt(sum[k] / alpha[k]) * 254);
  }
  return out;
}

export function encodeGrid(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 4096) s += String.fromCharCode(...bytes.subarray(i, i + 4096));
  return btoa(s);
}

const decoded = new Map<string, Uint8Array>();
function decodeGrid(b64: string): Uint8Array {
  let d = decoded.get(b64);
  if (!d) {
    const s = atob(b64);
    d = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) d[i] = s.charCodeAt(i);
    if (decoded.size > 32) decoded.delete(decoded.keys().next().value!);
    decoded.set(b64, d);
  }
  return d;
}

/** Gilt das Raster noch? Nur für genau dieses Bild. */
export function validBackdrop(l: ImageLayer): Backdrop | null {
  const b = l.backdrop;
  return b && b.src === l.src && b.luma && decodeGrid(b.luma).length === b.cols * b.rows ? b : null;
}

/** Seitenpunkt → Bildpunkt (0–1), so wie der Renderer das Bild zeigt (cover/contain, Ausschnitt, Zoom). */
export function imagePoint(l: ImageLayer, b: Pick<Backdrop, "w" | "h">, px: number, py: number): { u: number; v: number } | null {
  const W = l.w, H = l.h;
  const lx = px - l.x, ly = py - l.y;
  if (lx < 0 || ly < 0 || lx > W || ly > H) return null;
  const s = l.fit === "contain" ? Math.min(W / b.w, H / b.h) : Math.max(W / b.w, H / b.h);
  const dw = b.w * s, dh = b.h * s;
  const fx = l.crop?.x ?? 0.5, fy = l.crop?.y ?? 0.5, z = l.crop?.zoom ?? 1;
  const ux = fx * W + (lx - fx * W) / z, uy = fy * H + (ly - fy * H) / z;
  const u = (ux - (W - dw) * fx) / dw, v = (uy - (H - dh) * fy) / dh;
  return u < 0 || u >= 1 || v < 0 || v >= 1 ? null : { u, v };
}

type Hit = { kind: "lum"; L: number } | { kind: "through" } | { kind: "unknown" };

function hitLayer(kit: BrandKit, l: Layer, px: number, py: number): Hit {
  if (l.hidden) return { kind: "through" };
  if (l.type === "shape") {
    const fill = l.fill ? resolveColor(kit, l.fill) : undefined;
    if (!fill) return { kind: "through" };
    const c = parseHex(fill);
    if (c.a < 0.5) return { kind: "through" };
    const inside = l.shape === "ellipse"
      ? ((px - l.x - l.w / 2) / (l.w / 2)) ** 2 + ((py - l.y - l.h / 2) / (l.h / 2)) ** 2 <= 1
      : px >= l.x && px <= l.x + l.w && py >= l.y && py <= l.y + l.h;
    return inside ? { kind: "lum", L: luminance(c) } : { kind: "through" };
  }
  if (l.type !== "image") return { kind: "through" };
  const inFrame = px >= l.x && px <= l.x + l.w && py >= l.y && py <= l.y + l.h;
  if (!inFrame) return { kind: "through" };
  const b = validBackdrop(l);
  if (!b) return { kind: "unknown" };
  const p = imagePoint(l, b, px, py);
  if (!p) return { kind: "through" };
  const g = decodeGrid(b.luma);
  const v = g[Math.min(b.rows - 1, Math.floor(p.v * b.rows)) * b.cols + Math.min(b.cols - 1, Math.floor(p.u * b.cols))];
  return v === 0 ? { kind: "through" } : { kind: "lum", L: ((v - 1) / 254) ** 2 };
}

/**
 * Luminanz der Fläche hinter einem Kasten, aus allen Ebenen unter der Ebene `below`.
 * null, wenn dort kein vermessenes Bild liegt (dann gilt wie bisher die Seitenfarbe).
 */
export function backdropLuminances(kit: BrandKit, page: Page, below: number, box: { x: number; y: number; w: number; h: number }): number[] | null {
  if (box.w <= 0 || box.h <= 0) return null;
  const nx = Math.max(3, Math.min(40, Math.ceil(box.w / 4)));
  const ny = Math.max(2, Math.min(16, Math.ceil(box.h / 4)));
  const pageL = luminance(parseHex(resolveColor(kit, page.background) ?? "#FFFFFF"));
  const out: number[] = [];
  let fromImage = false;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const px = box.x + ((i + 0.5) / nx) * box.w, py = box.y + ((j + 0.5) / ny) * box.h;
      let L = pageL;
      for (let k = below - 1; k >= 0; k--) {
        const l = page.layers[k];
        const h = hitLayer(kit, l, px, py);
        if (h.kind === "through") continue;
        if (h.kind === "unknown") return null;
        L = h.L;
        if (l.type === "image") fromImage = true;
        break;
      }
      out.push(L);
    }
  }
  return fromImage ? out : null;
}

const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/** Kontrast, den 90 % der Fläche hinter dem Text mindestens schaffen (kleine Details zählen kaum). */
export function contrastOnBackdrop(fg: number, lums: number[], share = 0.9): number {
  const r = lums.map((L) => ratio(fg, L)).sort((a, b) => a - b);
  return r[Math.min(r.length - 1, Math.floor((1 - share) * r.length))];
}

/** Design mit Rastern für Bilder, die noch keines (oder ein veraltetes) haben. */
export function withBackdrops(design: Design, known: Record<string, Backdrop>): Design {
  let changed = false;
  const pages = design.pages.map((p) => {
    let touched = false;
    const layers = p.layers.map((l) => {
      if (l.type !== "image" || validBackdrop(l) || !known[l.src]) return l;
      touched = changed = true;
      return { ...l, backdrop: known[l.src] };
    });
    return touched ? { ...p, layers } : p;
  });
  return changed ? { ...design, pages } : design;
}
