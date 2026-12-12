import { readFile } from "node:fs/promises";
import { isAbsolute, join, resolve, sep } from "node:path";
import sharp from "sharp";
import { DirectionError } from "@/headless/memory";
import { contributors } from "./analyze";
import { normalize } from "./schema";
import type { Reference, State } from "./store";

/** Which design dimension a reference function belongs to, for inheritance checks. */
const functionDimension: Record<string, string> = {
  packaging: "packaging", typography: "typography", headline: "typography", lettering: "typography",
  pattern: "pattern", texture: "pattern", "product-staging": "product", product: "product", ingredients: "product",
  photography: "photography", illustration: "illustration", "color-use": "color", color: "color",
  composition: "composition", layout: "composition", hierarchy: "composition", "spatial-depth": "space", space: "space",
  "signature-detail": "graphic-elements", "graphic-elements": "graphic-elements", iconography: "graphic-elements",
  "logo-use": "logo", people: "people", mood: "imagery", imagery: "imagery", motion: "motion", voice: "voice",
};
export const referenceFunctions = Object.keys(functionDimension);
export const dimensionOfFunction = (f: string) => functionDimension[f] ?? "imagery";

export interface FoundReference {
  id: string; sourceId: string; title: string; locator?: string; region?: Reference["region"];
  functions: string[]; matched: string[]; why: string; quality: Reference["quality"]; medium?: string;
  scope: string; via: string; era: string; score: number; image: boolean; layers?: Reference["layers"];
}

export function findReferences(state: State, q: {
  scopeId: string; functions: string[]; medium?: string; text?: string; limit?: number; counterexamples?: boolean; includeDrafts?: boolean;
}) {
  const wanted = [...new Set(q.functions.map(f => f.trim().toLowerCase()))];
  const words = new Set(normalize(q.text ?? "").split(" ").filter(w => w.length > 3));
  const viaScore = { self: 3, yes: 2, partial: 1, unknown: 0.5, no: 0 } as const;
  const found: FoundReference[] = [];
  const avoid: FoundReference[] = [];
  for (const r of state.references.values()) {
    if (r.status !== "active" && r.status !== "confirmed") continue;
    const source = state.sources.get(r.sourceId);
    if (!source) continue;
    const era = source.status;
    if (era === "legacy" || era === "external") continue;
    if (era === "draft" && !q.includeDrafts) continue;
    const matched = wanted.filter(f => r.functions.includes(f) && !r.notFor.includes(f));
    if (wanted.length && !matched.length) continue;
    // A reference applies only if its scope contributes the dimension of the function.
    let best = -1; let via = ""; let scopeName = "";
    for (const f of matched.length ? matched : r.functions) {
      for (const c of contributors(state, q.scopeId, dimensionOfFunction(f))) {
        if (!r.scopeIds.includes(c.scope.id)) continue;
        const s = viaScore[c.via] - c.depth * 0.25;
        if (s > best) { best = s; via = c.via; scopeName = c.scope.name; }
      }
    }
    if (best < 0) continue;
    let score = best + matched.length * 4 + (r.quality === "exemplary" ? 2 : 0) + (r.status === "confirmed" ? 1 : 0) + (era === "draft" ? -2 : 0);
    if (q.medium && r.medium && normalize(r.medium).split(" ").some(w => normalize(q.medium!).includes(w))) score += 1;
    score += Math.min(2, normalize(r.why).split(" ").filter(w => words.has(w)).length * 0.5);
    const item: FoundReference = {
      id: r.id, sourceId: r.sourceId, title: source.title, locator: r.locator, region: r.region, functions: r.functions, matched,
      why: r.why, quality: r.quality, medium: r.medium, scope: scopeName, via, era, score: Math.round(score * 100) / 100,
      image: !!(source.file || source.pages?.length), ...(r.layers ? { layers: r.layers } : {}),
    };
    (r.quality === "counterexample" ? avoid : found).push(item);
  }
  const perSource = new Map<string, number>();
  const pick = found.sort((a, b) => b.score - a.score).filter(r => {
    const n = perSource.get(r.sourceId) ?? 0;
    perSource.set(r.sourceId, n + 1);
    return n < 2;
  }).slice(0, q.limit ?? 6);
  // Which requested functions have no reference at all: tell the agent instead of guessing.
  const missing = wanted.filter(f => !pick.some(r => r.matched.includes(f)));
  return { references: pick, counterexamples: q.counterexamples ? avoid.sort((a, b) => b.score - a.score).slice(0, 3) : [], missing };
}

/** Local preview, cropped to the reference region. Paths stay inside the importer's folder. */
export async function referenceImage(state: State, home: string, id: string, max = 768) {
  const r = state.references.get(id);
  const source = r && state.sources.get(r.sourceId);
  if (!r || !source) throw new DirectionError("Referenz unbekannt.");
  const file = (r.locator && source.pages?.find(p => p.locator === r.locator)?.file) ?? source.file;
  if (!file) return null;
  const root = resolve(home);
  const path = isAbsolute(file) ? resolve(file) : resolve(join(root, file));
  if (!path.startsWith(root + sep)) return null;
  const bytes = await readFile(path).catch(() => null);
  if (!bytes) return null;
  let img = sharp(bytes, { limitInputPixels: 64_000_000 }).rotate();
  if (r.region) {
    const meta = await sharp(bytes).rotate().metadata();
    const w = meta.width ?? 0, h = meta.height ?? 0;
    if (w && h) {
      const left = Math.floor(r.region.x * w), top = Math.floor(r.region.y * h);
      img = img.extract({ left, top, width: Math.max(1, Math.min(w - left, Math.round(r.region.width * w))), height: Math.max(1, Math.min(h - top, Math.round(r.region.height * h))) });
    }
  }
  return img.resize(max, max, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#fff" }).jpeg({ quality: 82 }).toBuffer();
}
