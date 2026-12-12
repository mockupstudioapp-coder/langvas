import { BrandEssenceSchema, checkEssence, type BrandEssence, type Weight } from "@/contract/brand-essence";
import type { BrandKit } from "@/contract/brand-kit";
import { colorName } from "@/design-system/extract/aggregate";
import { essenceToKit } from "@/design-system/extract/to-kit";
import type { Catalog } from "@/headless/creative";
import { brandContext, type Item } from "./context";
import { questions } from "./questions";
import { referenceImage } from "./references";
import { slug, type Kind } from "./schema";
import type { State, Understanding } from "./store";

/**
 * Bridge to the existing brand model, so get_creative_direction, prepare_concept and the
 * canvas can use an onboarded brand. Lossy on purpose: the brand context keeps the full
 * picture with evidence. Only compiles when the minimum is actually known; nothing is invented.
 */

const weightOf: Record<Kind, Weight> = { binding: "always", signature: "mostly", tendency: "mostly", contextual: "sometimes", habit: "sometimes", experiment: "rarely", exception: "rarely", open: "sometimes" };
const methodOf = (i: Omit<Item, "insights">) => (i.basis === "observed" ? "measured" : i.basis === "inferred" ? "inferred" : i.confidence === "high" ? "confirmed" : "read") as "measured" | "read" | "inferred" | "confirmed";
const origin = (i: Omit<Item, "insights">) => ({ source: "Langvas-Markenverständnis: " + i.sources.slice(0, 3).join(", ") + " (" + i.from.scope + ")", method: methodOf(i), confidence: i.confidence, verifiableFrom: [], note: i.kindReason?.slice(0, 300) });
const usableKinds: Kind[] = ["binding", "signature", "tendency", "contextual"];
const aspectOf: Record<string, string> = { "color-use": "color", color: "color", typography: "typography", headline: "typography", photography: "imagery", illustration: "imagery",
  imagery: "imagery", pattern: "imagery", composition: "composition", layout: "composition", "product-staging": "product", product: "product", packaging: "product", mood: "mood", voice: "tone" };

export function compileEssence(state: State, scopeId: string): { ready: boolean; missing: string[]; essence?: BrandEssence } {
  const ctx = brandContext(state, { scopeId });
  type Row = Omit<Item, "insights">;
  const items: Row[] = [...ctx.binding.values, ...ctx.binding.rules, ...ctx.signatures, ...ctx.tendencies, ...ctx.contextual.applies];
  const missing: string[] = [];
  const colors = new Map<string, { id: string; name: string; item: Omit<Item, "insights"> }>();
  for (const i of items.filter(i => i.dimension === "color" && i.value?.hex)) {
    const hex = i.value!.hex!.toUpperCase();
    if (!colors.has(hex)) {
      const named = i.statement.match(/^([\p{L}][\p{L}\s-]{1,30}?)\s+#/u)?.[1];
      colors.set(hex, { id: slug(named ?? colorName(hex) + "-" + hex.slice(1, 4), 24) + "-" + hex.slice(1).toLowerCase(), name: named ?? colorName(hex), item: i });
    }
  }
  const fonts = new Map<string, Omit<Item, "insights">>();
  for (const i of items.filter(i => i.dimension === "typography" && i.value?.family)) if (!fonts.has(i.value!.family!)) fonts.set(i.value!.family!, i);
  const principles = items.filter(i => i.dimension === "principle" || (i.dimension === "philosophy" && !/^Haltung:/.test(i.statement) && usableKinds.includes(i.kind)));
  const worlds = [...items, ...ctx.contextual.elsewhere].filter(i => ["imagery", "photography", "illustration", "pattern", "product", "packaging"].includes(i.dimension));
  if (!colors.size) missing.push("mindestens eine belegte Farbe mit Hexwert");
  if (!fonts.size) missing.push("mindestens eine Schrift");
  if (!principles.length) missing.push("mindestens ein Gestaltungsprinzip oder eine Aussage zur Haltung");
  if (!worlds.length) missing.push("mindestens eine Bildwelt");
  if (missing.length) return { ready: false, missing };

  const title = items.find(i => i.dimension === "typography" && i.value?.family && /titel|title|headline|überschrift|display/i.test(i.role ?? "")) ?? [...fonts.values()][0];
  const stance = ctx.philosophy.stated.find(i => /^Haltung:/.test(i.statement)) ?? ctx.philosophy.stated.find(i => i.dimension === "philosophy" && i.kind === "signature");
  const voice = items.find(i => i.dimension === "voice");
  const share = (a?: number) => a === undefined ? "accent" as const : a >= 0.4 ? "dominant" as const : a >= 0.15 ? "supporting" as const : a >= 0.03 ? "accent" as const : "rare" as const;
  const sig = (i: Omit<Item, "insights">) => i.kind === "signature" ? "signature" as const : i.significance === "core" ? "core" as const : undefined;
  const uses = items.filter(i => i.dimension === "color" && i.value?.hex && i.role).map(i => {
    const c = colors.get(i.value!.hex!.toUpperCase())!;
    return { color: c.id, role: i.role!, share: share(i.frequency?.area ?? i.value?.area), uses: [{ as: i.role!, weight: weightOf[i.kind] }],
      ...(i.conditions?.length ? { context: i.conditions.join(", ") } : {}), ...(sig(i) ? { significance: sig(i) } : {}), origin: origin(i) };
  });
  const placeholder = { source: "nicht belegt", method: "inferred" as const, confidence: "low" as const, verifiableFrom: [], note: "Platzhalter, damit ältere Werkzeuge das Modell lesen können. Siehe get_brand_context." };
  const draft = {
    id: scopeId, name: ctx.scope.name, version: "u" + state.revision,
    stance: stance ? { statement: stance.statement.replace(/^Haltung:\s*/, ""), meaning: stance.why ?? stance.statement, feels: [], neverFeels: [], origin: origin(stance) } : null,
    principles: principles.slice(0, 5).map((p, n) => ({ id: "p" + (n + 1), name: p.statement.split(/(?<=\.)\s/)[0].slice(0, 120), visibleAs: [p.statement.slice(0, 300)],
      why: p.why ?? "Begründung nicht belegt.", weight: weightOf[p.kind], ...(sig(p) ? { significance: sig(p) } : {}), origin: origin(p) })),
    fixed: {
      colors: [...colors.entries()].map(([hex, c]) => ({ id: c.id, name: c.name, hex, ...(c.item.value?.cmyk ? { cmyk: c.item.value.cmyk } : {}), ...(c.item.value?.pantone ? { pantone: c.item.value.pantone } : {}), screenOnly: false, origin: origin(c.item) })),
      fonts: [...fonts.entries()].map(([family, i]) => ({ family, role: i.role ?? "Schrift", weights: i.value?.weights ?? [], origin: origin(i) })),
      logos: items.filter(i => i.dimension === "logo" && i.kind === "binding").slice(0, 6).map((i, n) => ({ id: "logo-" + (n + 1), name: i.statement.slice(0, 120), src: null, origin: origin(i) })),
    },
    color: { uses, pairings: [] },
    title: {
      font: { family: title.value!.family!, weight: title.value?.weights?.[0] ?? 700 },
      size: "nicht belegt",
      treatment: { pure: "sometimes", onSurface: "sometimes", decoration: "sometimes", shadow: "sometimes", outline: "sometimes", gradient: "sometimes" },
      accent: { how: "", weight: "sometimes" }, setting: { case: "mixed", leading: "normal", align: "mixed" }, origin: { ...origin(title), note: "Nur Schrift und Gewicht belegt. Behandlung und Satz offen." },
    },
    imageWorlds: worlds.slice(0, 8).map((w, n) => ({ id: "w" + (n + 1), name: w.statement.split(/[:.]/)[0].slice(0, 80), kind: w.dimension === "illustration" ? "illustration" as const : w.dimension === "pattern" ? "pattern" as const : w.dimension === "product" || w.dimension === "packaging" ? "product" as const : "photo" as const,
      weight: weightOf[w.kind], look: w.statement.slice(0, 400), when: w.conditions?.length ? w.conditions : ["Immer"], never: [], ...(sig(w) ? { significance: sig(w) } : {}), origin: origin(w) })),
    elements: items.filter(i => i.dimension === "graphic-elements" || i.dimension === "pattern").slice(0, 8).map((x, n) => ({ id: "e" + (n + 1), name: x.statement.split(/[:.]/)[0].slice(0, 80), kind: x.dimension === "pattern" ? "pattern" as const : "shape" as const,
      description: x.statement.slice(0, 400), weight: weightOf[x.kind], asset: null, ...(sig(x) ? { significance: sig(x) } : {}), origin: origin(x) })),
    voice: voice ? { address: voice.statement.slice(0, 200), tone: [], toneNot: [], origin: origin(voice) } : { address: "nicht belegt", tone: [], toneNot: [], origin: placeholder },
    media: [],
    exemplars: ctx.references.references.slice(0, 8).map(r => ({ id: r.id, title: r.title.slice(0, 120), medium: r.medium ?? "any", src: "u:" + r.id, why: r.why,
      focus: [...new Set(r.functions.map(f => aspectOf[f]).filter(Boolean))].slice(0, 7) as ("color" | "typography" | "imagery" | "composition" | "product" | "tone" | "mood")[],
      origin: { source: r.title, method: "confirmed" as const, confidence: "medium" as const, verifiableFrom: [] } })).filter(e => e.focus.length),
    subBrands: [],
    openQuestions: questions(state, { scopeId, limit: 5 }).ask.filter(q => q.options.length >= 2).map(q => ({ id: slug(q.key, 60), question: q.question.slice(0, 400),
      evidence: q.evidence.length ? q.evidence.map(e => e.sourceId + (e.locator ? " " + e.locator : "")) : ["Langvas-Auswertung"], options: q.options, defaultChoice: q.assumedMeanwhile, origin: placeholder })),
    notCovered: ["Titelbehandlung und Satz", ...(voice ? [] : ["Tonalität"]), ...ctx.latitude.openDimensions.map(d => "Dimension " + d)],
    notes: [],
  };
  const parsed = BrandEssenceSchema.safeParse(draft);
  if (!parsed.success) return { ready: false, missing: parsed.error.issues.slice(0, 5).map(i => i.path.join(".") + ": " + i.message) };
  const errors = checkEssence(parsed.data);
  if (errors.length) return { ready: false, missing: errors };
  return { ready: true, missing: [], essence: parsed.data };
}

/**
 * Adds published profiles from the brand understanding to an existing catalog. A profile
 * is published when its scope sets profile: true and the model compiles. Existing kit ids win.
 */
export function understandingCatalog(base: Catalog, u: Understanding): Catalog {
  async function profiles() {
    const out = new Map<string, { workspace: string; scopeId: string; name: string }>();
    const taken = new Set((await base.list()).map(b => b.id));
    for (const ws of await u.list()) {
      const state = await u.load(ws);
      for (const s of state.scopes.values()) if (s.profile === true && s.active && !taken.has(s.id) && !out.has(s.id)) out.set(s.id, { workspace: ws, scopeId: s.id, name: s.name });
    }
    return out;
  }
  async function compiled(id: string) {
    const p = (await profiles()).get(id);
    if (!p) return null;
    const state = await u.load(p.workspace);
    const c = compileEssence(state, p.scopeId);
    return c.essence ? { essence: c.essence, state, p } : null;
  }
  return {
    async list() {
      const own = await base.list();
      const extra: { id: string; name: string }[] = [];
      for (const [id, p] of await profiles()) if (await compiled(id)) extra.push({ id, name: p.name });
      return [...own, ...extra];
    },
    async get(id) {
      const kit = await base.get(id);
      if (kit) return kit;
      const c = await compiled(id);
      return c ? { ...essenceToKit(c.essence, id, "brand"), id } as BrandKit : null;
    },
    async essence(id) {
      const e = await base.essence?.(id);
      if (e) return e;
      return (await compiled(id))?.essence ?? null;
    },
    async reference(id, src) {
      if (src.startsWith("u:")) {
        const c = await compiled(id);
        if (!c || !u.files) return null;
        return referenceImage(c.state, u.files.home, src.slice(2));
      }
      return base.reference?.(id, src) ?? null;
    },
  };
}
