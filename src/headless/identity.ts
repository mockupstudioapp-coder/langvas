import { meaning } from "./learning-schema";
import { discover, validateMeanings } from "./discovery";
import { visualGroups, visualInput } from "./visual-groups";
import { z } from "zod";
import { brandId, DirectionError } from "./memory";
import { classify } from "./sources";

const label = z.string().trim().min(1).max(160);
export const portfolio = z.array(z.strictObject({
  id: brandId, name: label, aliases: z.array(label).max(12).default([]),
  parentId: brandId.optional().describe("Organisatorische Zugehörigkeit, unabhängig von der Designsprache."),
  brandId: brandId.optional().describe("ID des Designprofils. Mehrere Produkte dürfen dieselbe verwenden. Bei Unklarheit weglassen."),
})).max(250);
export type Portfolio = z.infer<typeof portfolio>;
type Product = Portfolio[number];
const normalize = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export const identityQuery = z.strictObject({
  brief: z.string().trim().min(1).max(4000), productId: brandId.optional(),
});
export const intakeInput = z.strictObject({
  portfolio: portfolio.optional().describe("Optionale vorläufige Zuordnung für diese Vorschau. Ändert keine Konfiguration."),
  parts: z.array(z.strictObject({
    source: z.string().trim().min(1).max(1024), kind: z.enum(["pdf","illustrator","website","figma","image","other"]),
    locator: z.string().trim().min(1).max(512).describe("Seite, URL-Abschnitt, Frame-ID oder Zeichenfläche."),
    path: z.array(z.string().max(512)).max(24).default([]),
    text: z.string().max(4000).default(""),
    productId: brandId.optional().describe("Nur bei ausdrücklich zugeordneter Quelle."),
    visual: visualInput.optional(),
    campaign: label.optional().describe("Explizit belegte Kampagne, begrenzt die Auswertung der Bedeutung."),
    meanings: z.array(meaning).max(12).optional(),
    needsPreview: z.boolean().default(false),
  })).min(1).max(2000),
});

export class Identities {
  private nodes = new Map<string, Product>();
  private ancestors = new Map<string, Set<string>>();
  private names = new Map<string, string[]>();

  constructor(readonly products: Portfolio) {
    for (const p of products) {
      if (this.nodes.has(p.id)) throw new DirectionError("Doppelte Produkt-ID.");
      this.nodes.set(p.id, p);
      const names = [p.name,...p.aliases].map(normalize);
      if (names.some(n => !n)) throw new DirectionError("Produktname oder Alias ohne Buchstaben oder Zahlen.");
      this.names.set(p.id, names);
    }
    for (const p of products) {
      let parent = p.parentId;
      const path = new Set<string>();
      while (parent) {
        const node = this.nodes.get(parent);
        if (!node || path.has(parent) || parent === p.id) throw new DirectionError("Ungültige Produkthierarchie.");
        path.add(parent);
        parent = node.parentId;
      }
      this.ancestors.set(p.id, path);
    }
  }

  resolve(brief: string, productId?: string) {
    const chosen = productId && this.nodes.get(productId);
    if (productId && !chosen) throw new DirectionError("Unbekannte Produkt-ID.");
    const text = " " + normalize(brief) + " ";
    const hits = this.products.filter(p => this.names.get(p.id)!.some(n => text.includes(" " + n + " ")));
    // A documented parent in a masthead can coexist with a more specific product.
    // Siblings with different profiles stay ambiguous until the target is explicit.
    const candidates = chosen ? [chosen] : hits.filter(p =>
      !hits.some(child => this.ancestors.get(child.id)!.has(p.id)));
    const ids = new Set(candidates.map(p => p.brandId));
    const selected = ids.size === 1 ? candidates[0].brandId : undefined;
    return {
      status: selected ? "mapped" : !candidates.length ? "unmatched" : candidates.length > 1 ? "ambiguous" : "unassigned",
      brandId: selected, productIds: candidates.map(p => p.id), mentions: hits.map(p => p.id),
    };
  }

  check(job: { brandId: string; productId?: string; brief: string }) {
    const route = this.resolve(job.brief, job.productId);
    if (route.status === "unmatched") return;
    if (!route.brandId) throw new DirectionError("Designsprache offen. Zielprodukt und Profil mit resolve_brand_identity klären.");
    if (route.brandId !== job.brandId) throw new DirectionError("Das Zielprodukt verwendet ein anderes Designprofil. Zuordnung prüfen.");
    return route.productIds.length === 1 ? route.productIds[0] : undefined;
  }
}

export function configuredIdentities() {
  const raw = process.env.LANGVAS_BRAND_MAP;
  return new Identities(portfolio.parse(raw?.trim() ? JSON.parse(raw) : []));
}

export function inspectBrandSources(input: z.infer<typeof intakeInput>, configured: Identities) {
  const map = input.portfolio ? new Identities(input.portfolio) : configured;
  const seen = new Set<string>();
  const groups = new Map<string, number[]>();
  const review: number[] = [];
  const excluded: number[] = [];
  const parts = input.parts.map((part, index) => {
    const id = JSON.stringify([part.source, part.locator]);
    if (seen.has(id)) throw new DirectionError("Doppelter Quellenabschnitt.");
    seen.add(id);
    validateMeanings(part);
    const origin = classify(part.path);
    if (part.campaign && ["current","unknown","guide"].includes(origin.bucket)) origin.bucket = "contextual";
    const blocked = ["legacy","draft","conflict","external"].includes(origin.bucket);
    const route = map.resolve([...part.path,part.text].join(" "), part.productId);
    if (blocked) excluded.push(index);
    else if (!route.brandId || part.needsPreview) review.push(index);
    else {
      const indices = groups.get(route.brandId) ?? [];
      indices.push(index);
      groups.set(route.brandId, indices);
    }
    return { source: part.source, locator: part.locator, kind: part.kind, ...origin, ...route,
      needsPreview: part.needsPreview };
  });
  const visual = visualGroups(input.parts, parts, excluded);
  const discovery = discover(input.parts,parts,visual,new Map(map.products.map(p => [p.id,p.name])));
  return { parts, groups: [...groups].map(([brandId, indices]) => ({ brandId, indices })), review, excluded,
    visualGroups: visual, discovery,
    policy: "Vorauswahl nach Bezeichnungen. Eine Erwähnung ist kein Stilbeweis. Visuelle Abweichungen und Sammelseiten prüfen. Keine automatische Übernahme." };
}
