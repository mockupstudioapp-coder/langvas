import { createHash } from "node:crypto";
import { listAssets, type BrandKit } from "@/contract/brand-kit";
import type { UniversalDirection } from "./compose";
import type { Decision } from "./schema";

// Nothing here is automatically sent to a provider. Expose only reusable design
// values and the kit's purpose-written image prompts, never the source material.
export function imageCues(d: UniversalDirection, kit: BrandKit | null) {
  if (!kit || !d.brand) return [];
  const cues: { id: string; label: string; text: string }[] = [];
  function add(id: string, label: string, text: string) {
    if (id.length <= 120 && !cues.some(c => c.id === id) && text.trim() && text.length <= 600 && !/https?:\/\/|data:|file:\/\//i.test(text))
      cues.push({ id, label, text });
  }
  function palette(id: string, label: string, colors: Record<string, string>) {
    const values = Object.entries(colors)
      .filter(([, color]) => /^#[0-9a-f]{6}$/i.test(color))
      .map(([role, color]) => role + " " + color);
    if (values.length) add(id, label, "Farbauswahl · " + values.join(", "));
  }
  palette("palette", "Kernmarke", kit.colors);
  for (const c of kit.colorContexts ?? []) palette("palette:" + c.id, c.name, c.colors);
  for (const role of ["display", "body"] as const) {
    const font = kit.fonts[role];
    const label = role === "display" ? "Titel" : "Lesetext";
    add("type:" + role, label, label + " · " + [font.family, font.weights.join("/")].filter(Boolean).join(" "));
  }
  for (const { role, family, weights } of kit.additionalFonts ?? []) {
    const key = createHash("sha256").update(JSON.stringify([role, family, weights])).digest("hex").slice(0, 16);
    add("type:" + key, role, role + " · " + [family, weights.join("/")].filter(Boolean).join(" "));
  }
  for (const w of kit.directionProfile?.worlds ?? []) {
    if (w.prompt && d.decisions.some(a => a.id === "b-world-" + w.id && a.strength !== "avoid"))
      add("world:" + w.id, w.name, w.prompt);
  }
  return cues;
}

export function projectReferences(d: UniversalDirection) {
  return d.briefing.given.references.map(({ note, use, url }) => ({
    use, note, url, attachedToModel: false,
  }));
}

// Already scoped by composeDirection. A signature can be rare and optional.
// Keep learning provenance separate from the literal text of any image prompt.
function signal(a: Decision) {
  return {
    id: a.id, dimension: a.dimension, statement: a.statement, strength: a.strength,
    significance: a.significance, confidence: a.confidence, transfer: a.transfer,
    frequency: a.frequency, insight: a.insight,
    ...(a.review || a.insight || a.learning ? { why: a.rationale } : {}),
  };
}

export function creativeComponents(d: UniversalDirection, kit: BrandKit | null, full = false) {
  const b = d.briefing.given;
  const brand = d.decisions.filter(a => a.layer === "brand" || a.layer === "context");
  const fromMemory = (a: Decision) => a.evidence.some(e => e.kind === "memory");
  const memory = brand.filter(fromMemory);
  const values = new Set(["b-palette", "b-fonts", "b-logo", "b-stance", "b-essence", "b-voice"]);
  const patterns = brand.filter(a => !fromMemory(a) && !values.has(a.id));
  const order = (a: Decision) => a.strength === "avoid" || a.strength === "fixed" ? 0
    : a.layer === "context" ? 1 : a.significance === "signature" ? 2 : a.strength === "strong" ? 3 : 4;
  const select = (items: Decision[], count: number) =>
    items.sort((a, b) => order(a) - order(b)).slice(0, full ? items.length : count).map(signal);
  const required = new Set(b.content?.assets);
  const assets = kit ? listAssets(kit).filter(a => a.approval === "approved" && a.src) : [];
  return {
    schema: "langvas.creative-components/v1",
    mode: d.mode,
    task: {
      brief: b.brief, medium: d.medium.label, objective: b.objective, audience: b.audience,
      format: b.deliverable.format, context: b.context, constraints: b.constraints,
      content: b.content, references: projectReferences(d),
    },
    brand: d.brand && kit ? {
      id: d.brand.id, name: d.brand.name, productId: d.brand.productId,
      essence: brand.find(a => a.id === "b-stance" || a.id === "b-essence")?.statement,
      voice: brand.find(a => a.id === "b-voice")?.statement,
      identity: {
        colors: kit.colors, fonts: kit.fonts, additionalFonts: kit.additionalFonts,
        logo: brand.find(a => a.id === "b-logo")?.statement,
      },
      ...(full ? {
        // The recorded usage of a style is context, not a prescribed layout.
        worlds: kit.directionProfile?.worlds.filter(w => w.weight !== "never").map(({ id, name, look, when, never }) => ({
          id: "b-world-" + id, name, look, when, never,
        })),
        colorRoles: kit.directionProfile?.colors,
        pairings: kit.pairings,
        mediaExamples: kit.directionProfile?.media.filter(m => m.status !== "missing"),
      } : {}),
      patterns: select(patterns, 6),
      learnings: select(memory, 4),
      more: { patterns: full ? 0 : Math.max(0, patterns.length - 6), learnings: full ? 0 : Math.max(0, memory.length - 4) },
      originals: assets.filter(a => full || required.has(a.id) || a.kind === "logo").map(({id, name, kind}) => ({id, name, kind})),
      missing: [...required].filter(id => !assets.some(a => a.id === id)),
      references: d.references,
      visualMemory: d.visualMemory.map(({ id, take, avoid, notFor, allowModel }) => ({ id, take, avoid, notFor, allowModel })),
      brandCues: imageCues(d, kit),
    } : null,
    use: [
      "Die Nutzerreferenz kann den Aufbau vorgeben. Externe Bilder im Client öffnen. Links sind keine Bildanhänge.",
      ...(d.brand ? [
        "Wähle passende Merkmale. Exakte Werte bei Verwendung beibehalten. Ohne Produktauftrag keine Variante ergänzen.",
        "Für Bildaufträge nur gewählte brandCues-IDs und Bildreferenzen mit take übergeben. Die Idee und die Übertragung liegen bei dir.",
        "Mit view=repertoire alle zugänglichen Merkmale und Vorbilder durchsuchen. Bis zu drei Bilder pro Abruf mit previewIds ansehen. Belege über view=json abrufen.",
      ] : []),
    ],
  };
}
