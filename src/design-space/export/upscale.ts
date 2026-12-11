import sharp from "sharp";
import { NB3, type FalClient, type FalImageFile, type FalOutcome, type FalPending } from "@/design-space/image-layout/fal";
import { bytesToDataUrl, loadBytes } from "@/design-space/image-layout/pixels";
import type { Store } from "@/storage/store";

/**
 * Ein Bild für den Druck hochrechnen. Deckende Bilder (Hintergrund) gehen an Nano Banana 3
 * Upsample in 4K: das ergänzt Details statt nur zu vergrößern. Freigestellte Bilder
 * (Headline als Artwork) behalten ihre Transparenz und werden lokal vergrößert.
 * Wie die Probe-Schritte fortsetzbar: Ist FAL nach `waitMs` nicht fertig, kommt die
 * Anfrage zurück und wird beim nächsten Aufruf weiter abgefragt, statt neu bezahlt.
 */

export type UpscaleResult =
  | { done: true; print: { for: string; src: string; width: number; height: number }; costUsd: number | null; method: "nb3" | "lokal" }
  | { done: false; pending: FalPending };

export interface UpscaleContext {
  /** null = Testbetrieb ohne FAL_KEY: alles lokal. */
  fal: FalClient | null;
  store: Store | null;
  waitMs?: number;
}

/** Was hochgerechnet werden darf: eigene Assets, Design-System-Dateien, FAL-Bilder, data-URLs. */
export function allowedSource(src: string): boolean {
  if (src.startsWith("data:image/")) return true;
  if (/^\/api\/assets\/[\w.-]{1,160}$/.test(src)) return true;
  if (/^\/kits\/[\w-]+\/templates\/[\w-]+(\.[\w-]+)*\.(png|jpe?g)$/.test(src)) return true;
  try {
    const u = new URL(src);
    return u.protocol === "https:" && (u.hostname === "fal.media" || u.hostname.endsWith(".fal.media"));
  } catch {
    return false;
  }
}

/** Ziel: lange Kante mindestens so groß wie bei 4K. */
const TARGET_LONG_EDGE = 4096;
/** Vercel liefert Antworten bis 4,5 MB aus: Druckbilder bleiben darunter. */
const MAX_BYTES = 4_000_000;

export async function upscaleStep(input: { src: string; pending?: FalPending }, ctx: UpscaleContext): Promise<UpscaleResult> {
  const { src } = input;
  if (!allowedSource(src)) throw new Error("Diese Bildquelle kann nicht hochgerechnet werden.");
  const read = (id: string) => (ctx.store ? ctx.store.getAsset(id) : Promise.resolve(null));
  const wait = ctx.waitMs ?? 50_000;

  if (input.pending) {
    if (!ctx.fal) throw new Error("Testbetrieb: keine laufende Anfrage bei FAL.");
    return finish(src, await ctx.fal.poll<{ images: FalImageFile[] }>(input.pending, wait), ctx);
  }

  const bytes = await loadBytes(src, read);
  const meta = await sharp(bytes).metadata();
  const opaque = !meta.hasAlpha || (await sharp(bytes).stats()).isOpaque;
  if (!ctx.fal || !opaque) return local(src, bytes, ctx);

  const image = src.startsWith("https://") || src.startsWith("data:") ? src : bytesToDataUrl(bytes, meta.format === "jpeg" ? "image/jpeg" : "image/png");
  const pending = await ctx.fal.submit(NB3.upsample, { image_urls: [image], resolution: "4K", output_format: "png" });
  return finish(src, await ctx.fal.poll<{ images: FalImageFile[] }>(pending, wait), ctx);
}

async function finish(src: string, out: FalOutcome<{ images: FalImageFile[] }>, ctx: UpscaleContext): Promise<UpscaleResult> {
  if (!out.done) return { done: false, pending: out.pending };
  const file = out.data.images?.[0];
  if (!file?.url) throw new Error("Hochrechnen: FAL hat kein Bild geliefert.");
  const raw = await loadBytes(file.url);
  const jpeg = await printJpeg(raw);
  const stored = await save(src, jpeg.bytes, "image/jpeg", ctx);
  return { done: true, print: { for: src, src: stored, width: jpeg.width, height: jpeg.height }, costUsd: out.costUsd, method: "nb3" };
}

/** Ohne FAL oder bei Transparenz: sauber vergrößern (Lanczos), Transparenz bleibt. */
async function local(src: string, bytes: Buffer, ctx: UpscaleContext): Promise<UpscaleResult> {
  const meta = await sharp(bytes).metadata();
  const w = meta.width ?? 0;
  const h = meta.height ?? 0;
  if (!w || !h) throw new Error("Bildgröße unbekannt");
  const factor = Math.min(4, Math.max(1, TARGET_LONG_EDGE / Math.max(w, h)));
  const width = Math.round(w * factor);
  const height = Math.round(h * factor);
  const resized = sharp(bytes).resize({ width, height, kernel: "lanczos3" });
  const opaque = !meta.hasAlpha || (await sharp(bytes).stats()).isOpaque;
  if (opaque) {
    const jpeg = await printJpeg(await resized.png().toBuffer());
    return { done: true, print: { for: src, src: await save(src, jpeg.bytes, "image/jpeg", ctx), width: jpeg.width, height: jpeg.height }, costUsd: 0, method: "lokal" };
  }
  const png = await resized.png({ compressionLevel: 9 }).toBuffer();
  return { done: true, print: { for: src, src: await save(src, png, "image/png", ctx), width, height }, costUsd: 0, method: "lokal" };
}

/** Druck-JPEG in hoher Qualität, notfalls etwas stärker komprimiert, damit es ausgeliefert werden kann. */
async function printJpeg(buf: Buffer): Promise<{ bytes: Buffer; width: number; height: number }> {
  const meta = await sharp(buf).metadata();
  let bytes = Buffer.alloc(0);
  for (const quality of [92, 86, 80, 72]) {
    bytes = await sharp(buf).flatten({ background: "#ffffff" }).jpeg({ quality, mozjpeg: true, chromaSubsampling: "4:4:4" }).toBuffer();
    if (bytes.length <= MAX_BYTES) break;
  }
  return { bytes, width: meta.width ?? 0, height: meta.height ?? 0 };
}

async function save(src: string, bytes: Buffer, contentType: string, ctx: UpscaleContext): Promise<string> {
  if (!ctx.store) return bytesToDataUrl(bytes, contentType);
  const base = (src.match(/^\/api\/assets\/([\w-]{1,60})/)?.[1] ?? "bild").replace(/\.$/, "");
  const id = `print-${base}-${crypto.randomUUID().slice(0, 8)}.${contentType === "image/png" ? "png" : "jpg"}`;
  await ctx.store.putAsset(id, contentType, bytes);
  return `/api/assets/${id}`;
}
