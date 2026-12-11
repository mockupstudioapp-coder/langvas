import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import type { Backdrop } from "@/contract/design";
import { BACKDROP_COLS, BACKDROP_SUPERSAMPLE, backdropRows, encodeGrid, lumaGrid } from "@/design-system/lint/backdrop";
import { boxToPixels, type Box } from "./geometry";

/**
 * Bildarbeit auf dem Server (sharp): Maske für „Text wegmalen“, Vergleich außerhalb der
 * Maske, Schriftvergleich für die Headline, Ausschnitte. Alles rechnet auf kleinen
 * Kopien, damit ein Schritt in wenigen Sekunden durch ist.
 */

export type AssetReader = (id: string) => Promise<{ contentType: string; bytes: Buffer } | null>;

/** Bild laden: data-URL, eigenes Asset (/api/assets/…) oder https (FAL-CDN). */
const KIT_FILE_RE = /^\/kits\/[\w-]+\/templates\/[\w-]+(\.[\w-]+)*\.(png|jpe?g)$/;

export async function loadBytes(src: string, readAsset?: AssetReader): Promise<Buffer> {
  if (src.startsWith("data:")) {
    const comma = src.indexOf(",");
    const meta = src.slice(5, comma);
    const body = src.slice(comma + 1);
    return meta.endsWith(";base64") ? Buffer.from(body, "base64") : Buffer.from(decodeURIComponent(body));
  }
  // Grundvorlagen der Design Systems liegen im Repo (public/kits/<kit>/templates)
  if (KIT_FILE_RE.test(src)) return readFile(path.join(process.cwd(), "public", src));
  const m = src.match(/^\/api\/assets\/([\w.-]+)$/);
  if (m) {
    const a = await readAsset?.(m[1]);
    if (!a) throw new Error(`Asset fehlt: ${m[1]}`);
    return a.bytes;
  }
  const res = await fetch(src);
  if (!res.ok) throw new Error(`Bild laden: HTTP ${res.status} ${src.slice(0, 80)}`);
  return Buffer.from(await res.arrayBuffer());
}

export async function imageSize(buf: Buffer): Promise<{ width: number; height: number }> {
  const m = await sharp(buf).metadata();
  if (!m.width || !m.height) throw new Error("Bildgröße unbekannt");
  return { width: m.width, height: m.height };
}

/** Verkleinerte Kopie als data-URL (für Vision-Modelle und Vorschauen). */
export async function toDataUrl(buf: Buffer, maxW = 1024, format: "jpeg" | "png" = "jpeg"): Promise<string> {
  const img = sharp(buf).flatten({ background: "#ffffff" }).resize({ width: maxW, withoutEnlargement: true });
  const out = format === "jpeg" ? await img.jpeg({ quality: 82 }).toBuffer() : await img.png().toBuffer();
  return `data:image/${format};base64,${out.toString("base64")}`;
}

/** Puffer als data-URL ohne Umrechnung. */
export function bytesToDataUrl(buf: Buffer, contentType: string): string {
  return `data:${contentType};base64,${buf.toString("base64")}`;
}

/** Wie weit die Maske über eine Textbox hinausgeht (px). */
export function maskPad(box: Box, w: number, h: number): number {
  const boxH = ((box.ymax - box.ymin) / 1000) * h;
  return Math.round(Math.max(6, 0.012 * Math.min(w, h)) + 0.12 * boxH);
}

/** Weiß = darf sich ändern (Text und Buttons), schwarz = bleibt. Gleiche Größe wie das Bild. */
export async function buildMask(boxes: Box[], w: number, h: number): Promise<Buffer> {
  const rects = boxes
    .map((b) => {
      const p = boxToPixels(b, w, h, maskPad(b, w, h));
      return `<rect x="${p.left}" y="${p.top}" width="${p.width}" height="${p.height}" fill="#fff"/>`;
    })
    .join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#000"/>${rects}</svg>`;
  return sharp(Buffer.from(svg)).greyscale().png().toBuffer();
}

async function grey(buf: Buffer, width: number, height: number): Promise<Uint8Array> {
  const { data } = await sharp(buf).flatten({ background: "#ffffff" }).resize(width, height, { fit: "fill" }).greyscale().raw().toBuffer({ resolveWithObject: true });
  return new Uint8Array(data);
}

/**
 * Mittlere Helligkeitsabweichung (0–100 %) zwischen Original und Hintergrund, getrennt
 * nach außerhalb und innerhalb der Maske. Außerhalb soll fast nichts passieren.
 */
export async function diffByMask(original: Buffer, plate: Buffer, mask: Buffer | null): Promise<{ outside: number; inside: number | null }> {
  const W = 384;
  const { width, height } = await imageSize(original);
  const H = Math.max(1, Math.round((height / width) * W));
  const [a, b] = await Promise.all([grey(original, W, H), grey(plate, W, H)]);
  const m = mask ? await grey(mask, W, H) : null;
  let outSum = 0, outN = 0, inSum = 0, inN = 0;
  for (let i = 0; i < a.length; i++) {
    const d = Math.abs(a[i] - b[i]);
    if (m && m[i] > 127) { inSum += d; inN++; } else { outSum += d; outN++; }
  }
  return { outside: outN ? (outSum / outN / 255) * 100 : 0, inside: inN ? (inSum / inN / 255) * 100 : null };
}

/** Helligkeitsraster für die Kontrastprüfung (gleiche Kodierung wie im Editor). */
export async function backdropOf(buf: Buffer, src: string): Promise<Backdrop> {
  const { width, height } = await imageSize(buf);
  const cols = BACKDROP_COLS, rows = backdropRows(width, height, cols);
  const k = BACKDROP_SUPERSAMPLE;
  const { data, info } = await sharp(buf).ensureAlpha().resize(cols * k, rows * k, { fit: "fill" }).raw().toBuffer({ resolveWithObject: true });
  return { src, w: width, h: height, cols, rows, luma: encodeGrid(lumaGrid(data, info.width, info.height, cols, rows)) };
}

/** Durchschnittsfarbe (ganzes Bild oder eine Box) als Hex. */
export async function meanColor(buf: Buffer, box?: Box): Promise<string> {
  let img = sharp(buf).flatten({ background: "#ffffff" });
  if (box) {
    const { width, height } = await imageSize(buf);
    img = img.extract(boxToPixels(box, width, height));
  }
  const { channels } = await img.stats();
  const hex = (v: number) => Math.round(v).toString(16).padStart(2, "0");
  return `#${hex(channels[0].mean)}${hex(channels[1].mean)}${hex(channels[2].mean)}`.toUpperCase();
}

function otsu(lum: Uint8Array): number {
  const hist = new Array<number>(256).fill(0);
  for (const v of lum) hist[v]++;
  const total = lum.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, thr = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; thr = t; }
  }
  return thr;
}

export interface InkShape {
  /** Weichgezeichnete Tinte, 0–1, Größe PW × PH. */
  values: Float32Array;
  /** Seitenverhältnis der Tinte (Breite / Höhe). */
  aspect: number;
}

const PW = 160, PH = 48;

/**
 * Tinte eines Textbereichs: Schwellwert nach Otsu, Schrift = die seltenere Seite
 * (hell auf dunkel oder dunkel auf hell). `dark`: Schrift ist dunkel auf hell (Render).
 */
export async function inkShape(buf: Buffer, region: { left: number; top: number; width: number; height: number }, mode: "auto" | "dark" = "auto"): Promise<InkShape | null> {
  const { data, info } = await sharp(buf).flatten({ background: "#ffffff" }).extract(region).greyscale().raw().toBuffer({ resolveWithObject: true });
  const lum = new Uint8Array(data);
  const w = info.width, h = info.height;
  let thr = 128, darkInk = true;
  if (mode === "auto") {
    thr = otsu(lum);
    let below = 0;
    for (const v of lum) if (v < thr) below++;
    darkInk = below / lum.length < 0.5;
  }
  const ink = new Uint8Array(lum.length);
  let x1 = w, y1 = h, x2 = -1, y2 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const v = lum[y * w + x];
      if (darkInk ? v < thr : v >= thr) {
        ink[y * w + x] = 255;
        if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y;
      }
    }
  if (x2 < 0) return null;
  const cw = x2 - x1 + 1, ch = y2 - y1 + 1;
  const { data: small } = await sharp(Buffer.from(ink), { raw: { width: w, height: h, channels: 1 } })
    .extract({ left: x1, top: y1, width: cw, height: ch })
    .resize(PW, PH, { fit: "fill" })
    .blur(1.2)
    .raw()
    .toBuffer({ resolveWithObject: true });
  const values = new Float32Array(PW * PH);
  for (let i = 0; i < values.length; i++) values[i] = small[i] / 255;
  return { values, aspect: cw / ch };
}

/** Wie ähnlich zwei Schriftbilder sind (0–1): weiche Überdeckung × Seitenverhältnis. */
export function shapeSimilarity(a: InkShape, b: InkShape): number {
  let mn = 0, mx = 0;
  for (let i = 0; i < a.values.length; i++) {
    mn += Math.min(a.values[i], b.values[i]);
    mx += Math.max(a.values[i], b.values[i]);
  }
  const overlap = mx > 0 ? mn / mx : 0;
  const aspect = Math.min(a.aspect, b.aspect) / Math.max(a.aspect, b.aspect);
  return overlap * Math.sqrt(aspect);
}

/** Transparente Ränder abschneiden. Gibt den Ausschnitt und seine Lage im Original zurück. */
export async function trimAlpha(png: Buffer): Promise<{ png: Buffer; left: number; top: number; width: number; height: number; fullW: number; fullH: number } | null> {
  const { width: fullW, height: fullH } = await imageSize(png);
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let x1 = info.width, y1 = info.height, x2 = -1, y2 = -1;
  for (let y = 0; y < info.height; y++)
    for (let x = 0; x < info.width; x++) {
      if (data[(y * info.width + x) * 4 + 3] > 16) {
        if (x < x1) x1 = x; if (x > x2) x2 = x; if (y < y1) y1 = y; if (y > y2) y2 = y;
      }
    }
  if (x2 < 0) return null;
  const region = { left: x1, top: y1, width: x2 - x1 + 1, height: y2 - y1 + 1 };
  return { png: await sharp(png).extract(region).png().toBuffer(), ...region, fullW, fullH };
}

/**
 * Ausschnitt ohne FAL: Schrift per Schwellwert freistellen (für einfarbige Headlines auf
 * ruhigem Grund und für den Testbetrieb). Gibt ein PNG mit Transparenz zurück.
 */
export async function localCutout(buf: Buffer, box: Box): Promise<{ png: Buffer; region: { left: number; top: number; width: number; height: number } }> {
  const { width, height } = await imageSize(buf);
  const region = boxToPixels(box, width, height, Math.round(0.006 * width));
  const rgb = await sharp(buf).flatten({ background: "#ffffff" }).extract(region).removeAlpha().raw().toBuffer();
  const lum = new Uint8Array(region.width * region.height);
  for (let i = 0; i < lum.length; i++) lum[i] = Math.round(0.299 * rgb[i * 3] + 0.587 * rgb[i * 3 + 1] + 0.114 * rgb[i * 3 + 2]);
  const thr = otsu(lum);
  let below = 0;
  for (const v of lum) if (v < thr) below++;
  const darkInk = below / lum.length < 0.5;
  const alpha = Buffer.alloc(lum.length);
  for (let i = 0; i < lum.length; i++) alpha[i] = (darkInk ? lum[i] < thr : lum[i] >= thr) ? 255 : 0;
  const soft = await sharp(alpha, { raw: { width: region.width, height: region.height, channels: 1 } }).blur(0.6).raw().toBuffer();
  const png = await sharp(rgb, { raw: { width: region.width, height: region.height, channels: 3 } }).joinChannel(soft, { raw: { width: region.width, height: region.height, channels: 1 } }).png().toBuffer();
  return { png, region };
}
