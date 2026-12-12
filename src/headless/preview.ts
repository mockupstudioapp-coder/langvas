import { readFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { z } from "zod";
import { listAssets, type BrandKit } from "@/contract/brand-kit";
import { asExemplars } from "@/design-system/direction";
import { mentions } from "@/direction/brand";
import type { CreativeDirection } from "./creative";
import { readFace, styleWeight } from "./fonts";
import { DirectionError } from "./memory";
import { outlineText } from "./outline";
import { inspectProject, projectKey, snapshot } from "./projects";

export const previewSpec = projectKey.extend({
  snapshot: snapshot
    .optional()
    .describe("Aktueller Entwurf. Ohne snapshot wird der letzte gespeicherte Stand geladen."),
  viewId: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,80}$/)
    .optional()
    .describe("Bei mehreren Ansichten erforderlich."),
  longEdge: z.number().int().min(256).max(2048).default(1485),
});
type View = z.infer<typeof snapshot>["views"][number];
type TextLayer = Extract<View["layers"][number], { kind: "text" }>;
type Resource = z.infer<typeof snapshot>["resources"][number];
type Report = {
  placeholders: string[];
  referenceLayers: string[];
  fontSubstitutions: string[];
  warnings: string[];
};

const bundled = [
  "Inter-Regular",
  "Inter-Medium",
  "Inter-SemiBold",
  "Inter-Bold",
  "Fraunces-Black",
  "ArchivoBlack-Regular",
];
async function fontLibrary(core: CreativeDirection, brand: string) {
  const local = (await core.catalog.previewFonts?.(brand)) ?? [];
  const folder = process.env.LANGVAS_PROOF_FONTS || join(process.cwd(), "public/fonts");
  const fallback = await Promise.all(
    bundled.map((name) => readFile(join(folder, name + ".woff2")).catch(() => null)),
  );
  return [...local, ...fallback].flatMap((bytes) => (bytes ? [{ ...readFace(bytes), bytes }] : []));
}
type Fonts = Awaited<ReturnType<typeof fontLibrary>>;

function textPaths(l: TextLayer, fonts: Fonts, report: Report) {
  const candidates = [
    { family: l.font, style: l.style },
    ...(l.fallback ? [l.fallback] : []),
    ...(l.role === "display" ? [{ family: "Fraunces", style: "Black" }] : []),
    { family: "Inter", style: "Regular" },
  ];
  const lines = l.text.split(/\r\n?|\n/);
  if (lines.length > 64 || (l.arc && lines.length > 1))
    throw new DirectionError("Zeilenanzahl oder Bogen prüfen · " + l.id);
  for (const { family, style } of candidates) {
    const w = styleWeight(style);
    if (!w) continue;
    const f = fonts.find(
      (f) =>
        f.family === family &&
        f.italic === /italic|oblique/i.test(style) &&
        (f.range ? w >= f.range.min && w <= f.range.max : w === f.weight),
    );
    if (!f) continue;
    try {
      const drawn = lines.map((text, i) =>
        text
          ? outlineText({ ...l, text, font: family, style, x: 0, y: i * l.size * 1.2, rotation: 0 }, f.bytes)
          : null,
      );
      if (family !== l.font || style !== l.style)
        report.fontSubstitutions.push(l.id + " · " + l.font + " " + l.style + " → " + family + " " + style);
      if (
        drawn.some((d) => d?.overflow) ||
        (!l.arc && (1 + 1.2 * (lines.length - 1)) * l.size > l.height + 1e-5)
      )
        report.warnings.push("Textrahmen prüfen · " + l.id);
      return drawn.map((d) => d?.paths ?? "").join("");
    } catch {
      continue;
    }
  }
  report.warnings.push("Schrift oder Zeichen nicht darstellbar · " + l.id);
  return marker(l.width, l.height, l.id, fonts);
}

// Never put user text, font names, markup, paths or URL locators into SVG.
function marker(w: number, h: number, name: string, fonts: Fonts) {
  const turn = h > w * 2;
  const a = turn ? h : w,
    b = turn ? w : h;
  const stroke = Math.min(a, b) * 0.012;
  const face = fonts.find((f) => f.family === "Inter" && f.weight === 600 && !f.italic);
  const text = name.slice(0, 34);
  const size = Math.min(b * 0.27, a / (Math.max(4, text.length) * 0.7));
  let label = "";
  if (face)
    try {
      label = outlineText(
        {
          id: "mark",
          kind: "text",
          x: 0,
          y: b / 2 - size * 0.61,
          width: a,
          height: b,
          text,
          font: "Inter",
          style: "SemiBold",
          size,
          color: "#502D3C",
          tracking: 0,
          align: "center",
        },
        face.bytes,
      ).paths;
    } catch {
      /* The box still indicates missing content. */
    }
  return (
    '<g transform="' +
    (turn ? "translate(0 " + h + ") rotate(-90)" : "translate(0 0)") +
    '"><rect width="' +
    a +
    '" height="' +
    b +
    '" fill="#fff" fill-opacity="0.5" stroke="#502D3C" stroke-width="' +
    stroke +
    '" stroke-dasharray="' +
    stroke * 5 +
    " " +
    stroke * 3 +
    '"/>' +
    label +
    "</g>"
  );
}

type ResolveConcept = (brandId: string, jobId: string, layerIndex?: number) => Promise<Buffer | undefined>;
async function imageFor(
  core: CreativeDirection,
  kit: BrandKit,
  r: Resource,
  context: string,
  resolve?: ResolveConcept,
) {
  let buf: Buffer | null | undefined;
  if (r.source === "pending" && r.previewId) {
    const ref = asExemplars(kit).find((e) => e.id === r.previewId);
    if (!ref || (ref.scope && !mentions(ref.scope, context))) return null;
    buf = await core.catalog.reference?.(kit.id, ref.src);
  } else if (r.source === "concept" && r.jobId) {
    buf = await resolve?.(kit.id, r.jobId, r.layerIndex);
  } else if (r.source === "original") {
    const asset = listAssets(kit).find((a) => a.id === r.assetId && a.approval === "approved");
    if (asset?.src) buf = await core.catalog.assetImage?.(kit.id, asset.src);
  }
  if (!buf || buf.length > 24 * 1024 * 1024) return null;
  const img = sharp(buf, { limitInputPixels: 32000000 });
  const meta = await img.metadata();
  if (!["png", "jpeg", "webp", "svg"].includes(meta.format)) return null;
  return img.rotate().resize(1440, 1440, { fit: "inside", withoutEnlargement: true }).png().toBuffer();
}

export async function renderPreview(core: CreativeDirection, input: unknown, resolve?: ResolveConcept) {
  const { snapshot: given, viewId, longEdge, ...key } = previewSpec.parse(input);
  const kit = await core.brand(key.brandId);
  const stored = given ? null : await core.projects?.latest(key);
  const data = given ?? stored?.snapshot;
  if (!data) throw new DirectionError("Kein gespeicherter Stand. Den vollständigen snapshot mitgeben.");
  const check = await inspectProject(core, key, data, true);
  const v = viewId
    ? check.snapshot.views.find((x) => x.id === viewId)
    : check.snapshot.views.length === 1
      ? check.snapshot.views[0]
      : undefined;
  if (!v) throw new DirectionError("Eine vorhandene Ansicht per viewId auswählen.");
  const scale = longEdge / Math.max(v.width, v.height);
  const width = Math.max(1, Math.round(v.width * scale)),
    height = Math.max(1, Math.round(v.height * scale));
  if (
    !Number.isFinite(scale) ||
    Math.min(v.width, v.height) < 0.01 ||
    v.layers.reduce((n, l) => n + (l.kind === "text" ? l.text.length : 0), 0) > 5000
  )
    throw new DirectionError("Ansicht für eine Vorschau zu komplex oder zu klein.");
  const fontSet = await fontLibrary(core, key.brandId);
  const report: Report = { placeholders: [], referenceLayers: [], fontSubstitutions: [], warnings: [] };
  const context = [data.intent, v.medium, kit.colorContexts?.find((c) => c.id === v.colorContext)?.name]
    .filter(Boolean)
    .join(" ");
  const parts: string[] = [];
  const images = new Map<string, Buffer | null>();
  let length = 0;
  for (const l of v.layers) {
    const w = l.width,
      h = l.height;
    let part: string;
    if (l.kind === "fill") part = '<rect width="' + w + '" height="' + h + '" fill="' + l.color + '"/>';
    else if (l.kind === "text") part = textPaths(l, fontSet, report);
    else {
      const r = check.snapshot.resources.find((r) => r.id === l.resource)!;
      if (!images.has(r.id))
        images.set(r.id, await imageFor(core, kit, r, context, resolve).catch(() => null));
      const bytes = images.get(r.id);
      if (bytes) {
        if (r.previewId) report.referenceLayers.push(l.id + " · " + r.previewId + " · nur Vorschau");
        part =
          '<image width="' +
          w +
          '" height="' +
          h +
          '" preserveAspectRatio="xMidYMid ' +
          (l.fit === "cover" ? "slice" : "meet") +
          '" xlink:href="data:image/png;base64,' +
          bytes.toString("base64") +
          '"/>';
      } else {
        report.placeholders.push(l.id + " · " + r.name);
        part = marker(w, h, r.name, fontSet);
      }
    }
    length += part.length;
    if (length > 24 * 1024 * 1024)
      throw new DirectionError("Vorschau zu groß. Ansicht oder Bilder vereinfachen.");
    parts.push(
      '<g transform="translate(' + l.x + " " + l.y + ") rotate(" + -(l.rotation ?? 0) + ')">' + part + "</g>",
    );
  }
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' +
    width +
    '" height="' +
    height +
    '" viewBox="0 0 ' +
    v.width +
    " " +
    v.height +
    '">' +
    parts.join("") +
    "</svg>";
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  return {
    png,
    snapshot: check.snapshot,
    info: {
      ...key,
      viewId: v.id,
      width,
      height,
      sourceRevision: stored?.revision ?? null,
      operation: "preview",
      saved: false,
      status: "draft",
      ...report,
      issues: check.issues,
      note: "Bildvorschau ohne Projektänderung. Platzhalter, Ersatzschriften und fehlende Originale prüfen. Keine Druckfreigabe.",
    },
  };
}

export type PreviewWriter = (
  p: Awaited<ReturnType<typeof renderPreview>>,
) => Promise<{ png: string; json: string }>;
