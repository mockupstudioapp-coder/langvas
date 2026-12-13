import { createHash } from "node:crypto";
import { open, readdir } from "node:fs/promises";
import { join } from "node:path";
import { create } from "fontkit";
import { z } from "zod";
import type { CreativeDirection } from "./creative";
import { brandId, DirectionError } from "./memory";

const maxBytes = 16 * 1024 * 1024;
const label = z.string().trim().min(1).max(120);
export const fontQuery = z.strictObject({
  brandId,
  sample: z.string().max(800).optional(),
  target: z
    .array(z.strictObject({ family: label, style: label }))
    .max(256)
    .optional()
    .describe("Im Ziel tatsächlich verfügbare Schnitte. Ohne Liste bleibt der Status unbekannt."),
});
const weights: Record<string, number> = {
  thin: 100,
  extralight: 200,
  light: 300,
  regular: 400,
  normal: 400,
  book: 400,
  medium: 500,
  semibold: 600,
  demibold: 600,
  bold: 700,
  extrabold: 800,
  black: 900,
  heavy: 900,
};
const norm = (s: string) => s.toLowerCase().replace(/[\s_-]/g, "");
export const styleWeight = (style: string) =>
  weights[norm(style).replace(/(italic|oblique)$/, "") || "regular"] ?? null;
export function readFace(bytes: Buffer, sample = "") {
  if (bytes.length > maxBytes) throw new DirectionError("Schriftdatei zu groß.");
  const face = create(bytes);
  if ("fonts" in face) throw new DirectionError("Einzelschrift erforderlich.");
  const range = face.variationAxes?.wght;
  // OpenType name IDs 16/17 may group multiple legacy family names under one typographic family.
  const records = (face as typeof face & { name?: { records?: Record<string, { en?: string }> } }).name?.records;
  const family = records?.preferredFamily?.en || face.familyName;
  const style = records?.preferredSubfamily?.en || face.subfamilyName;
  const weight = face["OS/2"]?.usWeightClass ?? styleWeight(face.subfamilyName);
  if (!face.familyName || !weight) throw new DirectionError("Familie oder Gewicht fehlt.");
  return {
    family,
    style,
    weight,
    italic: !!face.italicAngle || /italic|oblique/i.test(face.subfamilyName),
    ...(range ? { range: { min: range.min, max: range.max } } : {}),
    sha256: createHash("sha256").update(bytes).digest("hex"),
    missingGlyphs: [
      ...new Set(
        Array.from(sample).filter((c) => !/[\r\n\t]/.test(c) && !face.hasGlyphForCodePoint(c.codePointAt(0)!)),
      ),
    ],
  };
}

async function scanFaces(home: string, brand: string, sample?: string, keepBytes = false) {
  const buffers: Buffer[] = [];
  let total = 0;
  const dir = join(home, "fonts", brandId.parse(brand));
  const files = await readdir(dir, { withFileTypes: true }).catch((e) => {
    if (e.code === "ENOENT") return [];
    throw e;
  });
  const faces: ReturnType<typeof readFace>[] = [];
  let invalid = 0;
  for (const entry of files) {
    if (!entry.isFile() || !/[.](otf|ttf|woff2?)$/i.test(entry.name)) continue;
    if (faces.length + invalid >= 64) throw new DirectionError("Maximal 64 Schriftdateien je Marke einlesen.");
    try {
      const file = await open(join(dir, entry.name), "r");
      try {
        const { size } = await file.stat();
        if (size > maxBytes || (keepBytes && total + size > 64 * 1024 * 1024)) throw Error();
        const bytes = await file.readFile();
        faces.push(readFace(bytes, sample));
        if (keepBytes) {
          buffers.push(bytes);
          total += size;
        }
      } finally {
        await file.close();
      }
    } catch {
      invalid++;
    }
  }
  return { faces, invalid, buffers };
}
export async function localFaces(home: string, brand: string, sample?: string) {
  const { faces, invalid } = await scanFaces(home, brand, sample);
  return { faces, invalid };
}
export async function localPreviewFonts(home: string, brand: string) {
  return (await scanFaces(home, brand, undefined, true)).buffers;
}
export async function fontAudit(core: CreativeDirection, raw: unknown) {
  const { brandId: id, target, sample } = fontQuery.parse(raw);
  const kit = await core.brand(id);
  const inventory = await core.catalog.fonts?.(id, sample);
  const check = (family: string, weight: number) => {
    const files = inventory?.faces.filter(
      (f) =>
        norm(f.family) === norm(family) &&
        !f.italic &&
        (f.range ? weight >= f.range.min && weight <= f.range.max : weight === f.weight),
    );
    const matches = target?.filter(
      (f) => norm(f.family) === norm(family) && !/(italic|oblique)/i.test(f.style) && styleWeight(f.style) === weight,
    );
    return {
      files: files?.map((f) => f.sha256),
      targetFaces: matches,
      local: !files
        ? "unknown"
        : !files.length
          ? "missing"
          : files.some((f) => !f.missingGlyphs.length)
            ? "available"
            : "missing-glyphs",
      target: !matches ? "unknown" : matches.length ? "available" : "missing",
    };
  };
  const requirements = Object.entries(kit.fonts).flatMap(([role, { family, weights }]) =>
    weights.map(weight => ({ role, family, weight, ...check(family, weight) })),
  );
  // Additional families are choices. An unknown weight stays visible without assuming Regular.
  const additionalFonts = kit.additionalFonts?.flatMap(({ role, family, weights }) =>
    (weights.length ? weights : [null]).map(weight => ({
      role, family, weight,
      ...(weight === null ? { local: "unknown", target: "unknown" } : check(family, weight)),
    })),
  );
  return {
    brandId: id,
    requirements,
    ...(additionalFonts?.length ? { additionalFonts } : {}),
    inventory,
    note: "Schriftdateien bleiben lokal. Ziel-Schriften separat laden. Fehlende Schnitte nicht still ersetzen.",
  };
}
