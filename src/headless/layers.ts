import { createHash } from "node:crypto";
import { z } from "zod";
import { NB3 } from "@/design-space/image-layout/fal";
import { brandId, DirectionError } from "./memory";
import type { VisualRecord } from "./visual-store";
import { visualId } from "./visual-id";

const layer = z.string().trim().min(1).max(240);
export const splitSpec = z.strictObject({
  brandId: brandId.optional(),
  sourceJobId: visualId,
  method: z.enum(["layers", "svg", "clean"]).default("layers"),
  layers: z
    .array(layer)
    .min(3)
    .max(6)
    .optional()
    .describe("Von hinten nach vorne. Erste Ebene ist der rekonstruierte Hintergrund."),
  prompt: z.string().trim().min(1).max(1200).optional(),
});
export const splitOrder = z.strictObject({
  request: splitSpec,
  jobId: visualId,
  allowPaid: z.boolean().default(false),
});
export function planSplit(raw: unknown, source: VisualRecord, mode: "mock" | "fal") {
  const request = splitSpec.parse(raw);
  if (source.status !== "ready") throw new DirectionError("Zuerst ein fertiges Einzelbild mit get_visual prüfen.");
  const { method, layers, prompt } = request;
  if (method !== "layers" && layers) throw new DirectionError("Ebenenliste nur für PNG-Zerlegung verwenden.");
  const base = { aspect_ratio: "auto", resolution: "2K" };
  const endpoint = method === "layers" ? NB3.decompose : method === "svg" ? NB3.svg : NB3.edit;
  const settings =
    method === "layers"
      ? { ...base, ...(layers ? { layers } : { num_layers: 4 }), prompt: prompt ?? "", thinking_level: "high" }
      : method === "svg"
        ? {
            ...base,
            prompt:
              prompt ??
              "Reconstruct the reference composition as layered SVG with named groups and editable live text. Preserve all wording.",
          }
        : {
            ...base,
            prompt:
              prompt ??
              "Remove all lettering and its outlines and shadows. Restore covered artwork. Preserve composition, scale and all other details.",
            num_images: 1,
            output_format: "png",
            limit_generations: true,
          };
  const payload =
    method === "layers" ? { ...settings, image_url: source.url } : { ...settings, image_urls: [source.url] };
  const jobId = createHash("sha256").update(JSON.stringify({ mode, request, endpoint, payload })).digest("hex");
  return {
    preview: {
      jobId,
      request,
      mode,
      endpoint,
      settings,
      source: { width: source.width, height: source.height },
      note:
        method === "svg"
          ? "SVG ist eine Neuinterpretation. Vor Import prüfen."
          : "Text separat setzen. Deckung und Reste visuell prüfen.",
    },
    payload,
  };
}

const file = z.object({
  url: z.string().min(1),
  width: z.number().int().positive().nullish(),
  height: z.number().int().positive().nullish(),
});
export const splitOutput = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("layers"), files: z.array(file).min(3).max(6) }),
  z.object({ kind: z.literal("svg"), svg: file, preview: file.nullish() }),
]);
export function parseSplit(endpoint: string, data: unknown, mode: "mock" | "fal", count?: number) {
  const raw = data as { layers?: unknown; svg?: unknown; preview_image?: unknown } | null;
  const parsed = splitOutput.safeParse(
    endpoint === NB3.decompose
      ? { kind: "layers", files: raw?.layers }
      : { kind: "svg", svg: raw?.svg, preview: raw?.preview_image },
  );
  if (!parsed.success) return null;
  const result = parsed.data;
  const files = result.kind === "layers" ? result.files : [result.svg, ...(result.preview ? [result.preview] : [])];
  for (const f of files) {
    if (mode === "mock" && f.url.startsWith("mock:")) continue;
    const url = URL.parse(f.url);
    if (!url || url.protocol !== "https:" || url.username || url.password) return null;
  }
  if (
    result.kind === "layers" &&
    ((count && count !== files.length) ||
      new Set(files.map((f) => f.url)).size !== files.length ||
      new Set(files.map((f) => f.width).filter(Boolean)).size > 1 ||
      new Set(files.map((f) => f.height).filter(Boolean)).size > 1)
  )
    return null;
  return result;
}

// Each resource is an independent layer. The provider may omit dimensions.
export function layerStack(jobId: string, result: z.infer<typeof splitOutput>) {
  if (result.kind !== "layers") return undefined;
  const width = result.files.find((f) => f.width)?.width;
  const height = result.files.find((f) => f.height)?.height;
  if (!width || !height) return { needsDimensions: true };
  const ids = result.files.map((_, i) => "layer-" + jobId.slice(0, 12) + "-" + i);
  return {
    resources: ids.map((id, i) => ({
      id,
      name: i === 0 ? "Hintergrund" : "Ebene " + i,
      source: "concept",
      jobId,
      layerIndex: i,
    })),
    view: {
      id: "stack-" + jobId.slice(0, 12),
      medium: "Layered artwork",
      width,
      height,
      layers: ids.map((id) => ({ id, kind: "image", resource: id, x: 0, y: 0, width, height, fit: "contain" })),
    },
  };
}
