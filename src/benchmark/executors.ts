import sharp from "sharp";
import { falClient, FalFailure, NB3, type FalClient } from "@/design-space/image-layout/fal";
import { sha256 } from "./catalog";
import type { BenchBriefing } from "./schema";

export interface Material { id: string; kind: string; bytes: Buffer; file: string; sha256: string }
export interface GenerateInput { prompt: string; materials: Material[]; aspect: string; seed: number | null }
export interface GenerateOutput { png: Buffer; costUsd: number | null; ms: number }

export interface Executor {
  name: "mock" | "fal";
  paid: boolean;
  model: string;
  modelVersion: string | null;
  endpoint(materials: number): string | null;
  /** Feste Einstellungen, für beide Bedingungen identisch. */
  settings(aspect: string): Record<string, unknown>;
  seedSupported: boolean;
  /** Vorsichtige Schätzung je Bild, für das Kostenlimit. */
  estimateUsd: number;
  maxPromptChars: number;
  generate(input: GenerateInput): Promise<GenerateOutput>;
}

/** Seitenverhältnisse, die nano-banana-3 annimmt. */
export const ASPECTS = ["21:9", "16:9", "3:2", "4:3", "5:4", "1:1", "4:5", "3:4", "2:3", "9:16"] as const;
const ratio = (s: string) => { const [w, h] = s.split(":").map(Number); return w / h; };

export function aspectOf(b: BenchBriefing) {
  const f = b.request.deliverable.format;
  let r = f?.aspectRatio ? ratio(f.aspectRatio) : f?.width && f?.height ? f.width / f.height : null;
  // Doppelseiten zeigen beide Seiten nebeneinander, mehrseitige Falzflyer die Titelseite.
  if (r === null) r = b.request.deliverable.format?.unit === "px" && f?.width === 600 ? 600 / 1400 : 3 / 4;
  return ASPECTS.reduce((best, a) => Math.abs(Math.log(ratio(a) / r!)) < Math.abs(Math.log(ratio(best) / r!)) ? a : best, "1:1" as string);
}

const hex = /#[0-9a-f]{6}\b/gi;
const esc = (s: string) => s.replace(/[<>&"]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c]!));

/**
 * Kostenloser Testlauf. Zeichnet aus dem Auftrag ein deterministisches Testbild:
 * Farben aus im Auftrag genannten Hex-Werten, sonst aus dem Hash. Kein Netz, keine Kosten.
 * Das Bild sagt nichts über Gestaltungsqualität aus.
 */
export function mockExecutor(): Executor {
  return {
    name: "mock", paid: false, model: "langvas-testbild", modelVersion: "1", seedSupported: true, estimateUsd: 0, maxPromptChars: 60_000,
    endpoint: () => null,
    settings: aspect => ({ aspect_ratio: aspect, longSide: 768, output_format: "png" }),
    async generate({ prompt, aspect, seed, materials }) {
      const h = sha256(prompt + "|" + (seed ?? ""));
      const named = [...new Set(prompt.match(hex) ?? [])];
      const fromHash = (i: number) => "#" + h.slice(i * 6, i * 6 + 6);
      const colors = [named[0] ?? fromHash(0), named[1] ?? fromHash(1), named[2] ?? fromHash(2)];
      const r = ratio(aspect), long = 768;
      const width = Math.round(r >= 1 ? long : long * r), height = Math.round(r >= 1 ? long / r : long);
      const title = esc((prompt.match(/Kernbotschaft: (.+)/)?.[1] ?? prompt.split("\n").find(l => l.startsWith("- Medium:"))?.slice(10) ?? "Entwurf").slice(0, 40));
      const n = parseInt(h.slice(20, 22), 16);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
        <rect width="100%" height="100%" fill="${colors[0]}"/>
        <rect x="${(n % 5) * width / 10}" y="${height * 0.45}" width="${width * 0.55}" height="${height * 0.35}" fill="${colors[1]}"/>
        <circle cx="${width * 0.75}" cy="${height * 0.25}" r="${Math.min(width, height) * 0.14}" fill="${colors[2]}"/>
        <text x="${width * 0.06}" y="${height * 0.16}" font-family="Arial, sans-serif" font-size="${Math.round(width / 18)}" font-weight="700" fill="#ffffff">${title}</text>
        ${materials.map((m, i) => `<rect x="${width * 0.06 + i * 26}" y="${height * 0.9}" width="20" height="20" fill="#ffffff" opacity="0.8"/>`).join("")}
      </svg>`;
      return { png: await sharp(Buffer.from(svg)).png().toBuffer(), costUsd: 0, ms: 0 };
    },
  };
}

async function asDataUri(m: Material) {
  // SVG und große Dateien werden einheitlich als PNG übergeben, in beiden Bedingungen gleich.
  const png = await sharp(m.bytes, { density: 200 }).resize({ width: 1536, height: 1536, fit: "inside", withoutEnlargement: true }).png().toBuffer();
  return "data:image/png;base64," + png.toString("base64");
}

/** nano-banana-3 über fal. Kostenpflichtig: nur mit ausdrücklichem Limit und Bestätigung. */
export function falExecutor(key: string, opts: { estimateUsd?: number; client?: FalClient; download?: (url: string) => Promise<Buffer> } = {}): Executor {
  const client = opts.client ?? falClient(key);
  const download = opts.download ?? (async (url: string) => {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.username || u.password) throw new FalFailure("Unerwartete Bildadresse");
    const res = await fetch(u, { redirect: "error" });
    if (!res.ok) throw Error("Bild nicht ladbar: HTTP " + res.status);
    return Buffer.from(await res.arrayBuffer());
  });
  const base = { num_images: 1, resolution: "2K", output_format: "png", limit_generations: true, enable_web_search: false, enable_image_search: false };
  return {
    name: "fal", paid: true, model: "google/nano-banana-3", modelVersion: null, seedSupported: false,
    estimateUsd: opts.estimateUsd ?? 0.25, maxPromptChars: 30_000,
    endpoint: n => (n ? NB3.edit : NB3.generate),
    settings: aspect => ({ ...base, aspect_ratio: aspect }),
    async generate({ prompt, materials, aspect }) {
      const images = await Promise.all(materials.map(asDataUri));
      const endpoint = images.length ? NB3.edit : NB3.generate;
      const outcome = await client.poll<{ images: { url: string }[] }>(
        await client.submit(endpoint, { ...base, aspect_ratio: aspect, prompt, ...(images.length ? { image_urls: images } : {}) }), 240_000);
      if (!outcome.done) throw Error("Zeitüberschreitung: Auftrag läuft bei fal evtl. weiter. Vor einer Wiederholung die fal-Historie prüfen.");
      const url = outcome.data.images?.[0]?.url;
      if (!url) throw new FalFailure("Keine Bildausgabe");
      const png = await sharp(await download(url)).png().toBuffer();
      return { png, costUsd: outcome.costUsd, ms: outcome.ms };
    },
  };
}
