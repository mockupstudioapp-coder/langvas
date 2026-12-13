import { configuredIdentities } from "./identity";
import { z } from "zod";
import type { BrandEssence } from "@/contract/brand-essence";
import { findAsset, listAssets, type BrandKit } from "@/contract/brand-kit";
import { mmToPt } from "@/contract/design";
import { aspects } from "@/contract/exemplars";
import { asExemplars, selectDirection, withDirection } from "@/design-system/direction";
import { contrastRatio, parseHex } from "@/design-system/lint/color";
import { assignment, BrandMemory, DirectionError, relevant, type Assignment } from "./memory";

export interface Catalog {
  previewFonts?: (brand:string)=>Promise<Buffer[]>;
  assetImage?: (brand:string,src:string)=>Promise<Buffer|null>;
  fonts?: (brand:string,sample?:string)=>ReturnType<typeof import("./fonts").localFaces>;
  list(): Promise<{ id: string; name: string }[]>;
  get(id: string): Promise<BrandKit | null>;
  reference?(brand: string, src: string): Promise<Buffer | null>;
  /** Optional: das vollständige Marken-Modell, wenn die Marke aus einer Extraktion stammt. */
  essence?(brand: string): Promise<BrandEssence | null>;
  /** Optional: ein neues Designprofil anlegen. Überschreibt nie ein bestehendes. */
  install?(kit: BrandKit): Promise<"created" | "unchanged" | "conflict">;
}

export class CreativeDirection {
  constructor(readonly catalog: Catalog, readonly memory: BrandMemory, public identities = configuredIdentities(), readonly projects?: import("./projects").Projects,
    readonly onboarding?: import("@/onboarding/store").OnboardingJournal) { this.baseIdentities = identities; }
  readonly baseIdentities: typeof this.identities;

  async brand(id: string) {
    const kit = await this.catalog.get(id);
    if (!kit?.isDesignSystem || kit.id !== id) throw new DirectionError("Marke unbekannt oder nicht freigegeben.");
    return kit;
  }

  async direct(job: Assignment) {
    const productId = this.identities.check(job);
    const base = await this.brand(job.brandId);
    const selection = selectDirection(base.directionProfile, asExemplars(base), "print", job.brief, job.application);
    const kit = withDirection(base, selection);
    const { entries, revision } = await this.memory.load(base.id);
    const learnings = relevant([...entries.values()], { ...job, productId });
    const references = selection.exemplars.map(({ id, title, focus, scope, why, medium }) => ({ id, title, focus, scope, why, medium }));

    // Prefer a decision for this application over a global one. Keep evidence visible to the agent.
    const priority = { brand: 1, application: 2, campaign: 3 };
    learnings.sort((a, b) => priority[b.scope.level] - priority[a.scope.level] || (b.approvedAt ?? "").localeCompare(a.approvedAt ?? ""));
    const byAspect = Object.keys(aspects) as (keyof typeof aspects)[];
    const decisions = byAspect.flatMap(aspect => {
      const confirmed = learnings.filter(e => e.aspect === aspect);
      const evidence = references.filter(e => e.focus.includes(aspect));
      if (!confirmed.length && !evidence.length) return [];
      return [{
        aspect, label: aspects[aspect],
        direction: confirmed[0]?.proposal ?? evidence[0].why,
        rationale: confirmed[0]?.why ?? "Vom Team für dieses Merkmal ausgewählt.",
        source: confirmed[0]?.id ?? evidence[0].id,
        related: [...confirmed.slice(1).map(e => e.id), ...evidence.slice(confirmed.length ? 0 : 1).map(e => e.id)],
      }];
    });
    const assets = listAssets(kit).filter(a => a.approval === "approved").map(({ id, name, kind, src }) => ({ id, name, kind, hasFile: !!src }));
    const style = base.directionProfile ? selection.style : base.imageStyle;
    const lead = references[0]?.focus[0] ?? decisions.find(d => d.aspect === "product")?.aspect;
    const product = lead === "product";
    const hierarchy = product
      ? ["Produkt und Erkennungsmerkmale", "Kernaussage", "Details zum Angebot, falls angegeben"]
      : lead === "mood" || lead === "imagery"
      ? ["Atmosphäre und Hauptmotiv", "Kernaussage", "Zeit und Ort, falls angegeben"]
      : ["Kernaussage", "Visueller Beleg", "Ergänzende Informationen"];
    const anchor = decisions.find(d => d.aspect === lead);
    const direction = {
      assignment: job, memoryRevision: revision,
      brand: { name: kit.name, voice: kit.voice, principles: base.essence, colors: kit.colors, fonts: kit.fonts,
        pairings: kit.pairings, wordmark: kit.logo.wordmark, assets },
      artDirection: {
        hierarchy,
        firstReadReason: anchor ? [anchor.direction, anchor.rationale].join(" ") : "Vorschlag ohne belegtes Vorbild. Am Briefing überprüfen.",
        visualLanguage: style || null,
        medium: selection.guidance,
        decisions, references, learnings,
        open: [
          ...(!style && !references.length ? ["Bildwelt offen. Neue Bildidee als Vorschlag kennzeichnen."] : []),
          ...(product && !assets.some(a => a.kind === "product-variant" && a.hasFile) ? ["Für das finale Layout die echte Produktdatei anfordern."] : []),
        ],
      },
      handoff: {
        format: job.format, width: mmToPt(210), height: mmToPt(297), unit: "pt", safeInset: mmToPt(5), bleed: mmToPt(3),
        layers: ["Hintergrund", product ? "Originalprodukt" : "Hauptmotiv", "Headline", "Details", "Original-Logo"],
        instructions: [
          "Baue in Figma einen eigenen Frame mit editierbaren Texten und separaten Motiven. Die vorgeschlagene Blickfolge ist eine Hypothese. Prüfe sie am Briefing und an den freigegebenen Hinweisen.",
          "Prüfe die Verfügbarkeit der Markenschriften im Zielprogramm. Lege Ersatzschriften zur Entscheidung vor.",
          "Pro Vorbild nur die genannten Merkmale übertragen. Bei Konflikten haben bestätigte Hinweise für die Kampagne Vorrang vor allgemeinen Tendenzen.",
          "Fehlende Originale als Platzhalter kennzeichnen. Kein Logo und keine Produktverpackung nachzeichnen.",
        ],
      },
    };
    return { direction, kit, exemplars: selection.exemplars };
  }

  async evaluate(input: z.infer<typeof evaluation>) {
    const { direction, kit } = await this.direct(input.assignment);
    const { width, height, layers } = input.frame;
    const findings: { layer: string; code: string; note: string }[] = [];
    function issue(layer: string, code: string, note: string) {
      findings.push({ layer, code, note });
    }
    const scale = width / direction.handoff.width;
    const inset = direction.handoff.safeInset * scale;
    const colors = new Set(Object.values(kit.colors).map(c => c.toUpperCase()));
    if (Math.abs(width / height - 210 / 297) > 0.002) issue("frame", "ratio", "A4 hoch hat das Verhältnis 210 zu 297.");
    if (!layers.some(l => l.type === "text")) issue("frame", "no-text", "Keine editierbare Textebene übermittelt.");
    for (const l of layers) {
      if (l.type === "asset") {
        const a = findAsset(kit, l.assetId);
        if (!a || a.approval !== "approved") issue(l.id, "asset", "Freigabe der angegebenen Asset-ID fehlt.");
        continue;
      }
      const families = [kit.fonts[l.role], ...(kit.additionalFonts ?? [])]
        .filter(f => f.family.toLowerCase() === l.family.toLowerCase());
      const font = families.find(f => f.weights.includes(l.weight)) ?? families[0] ?? kit.fonts[l.role];
      if (l.family.toLowerCase() !== font.family.toLowerCase()) issue(l.id, "font", "Vorgesehene Familie · " + font.family);
      if (font.weights.length && !font.weights.includes(l.weight)) issue(l.id, "weight", "Verfügbare Schnitte · " + font.weights.join(", "));
      if (!colors.has(l.color.toUpperCase())) issue(l.id, "color", "Textfarbe liegt außerhalb der aktiven Markenpalette.");
      if (Math.min(l.x, l.y, width - l.x - l.width, height - l.y - l.height) < inset - 0.01) issue(l.id, "margin", "Text liegt näher als 5 mm am Rand.");
      if (l.background) {
        const ratio = contrastRatio(parseHex(l.color), parseHex(l.background));
        const large = l.size / scale >= (l.weight >= 700 ? 14 : 18);
        if (ratio < (large ? 3 : 4.5)) issue(l.id, "contrast", "Geringer Kontrast auf der angegebenen Fläche · " + ratio.toFixed(2));
      }
    }
    return {
      findings, checkedLayers: layers.length,
      unmeasuredContrast: layers.filter(l => l.type === "text" && !l.background).map(l => l.id),
      review: direction.artDirection.decisions.map(d => ({ aspect: d.label, intent: d.direction, why: d.rationale, source: d.source })),
      limits: "Metadatenprüfung. Bildwirkung, Markentreue und Gestaltungsqualität separat am sichtbaren Entwurf beurteilen. Keine automatische Freigabe.",
    };
  }
}

const size = z.number().positive().max(100000);
const hex = z.string().regex(/^#[0-9A-Fa-f]{6}$/);
const id = z.string().trim().min(1).max(100);
export const evaluation = z.strictObject({
  assignment,
  frame: z.strictObject({
    width: size, height: size,
    layers: z.array(z.discriminatedUnion("type", [
      z.strictObject({ type: z.literal("asset"), id, assetId: id }),
      z.strictObject({
        type: z.literal("text"), id, role: z.enum(["display", "body"]), family: id,
        weight: z.number().int().min(1).max(1000), size, color: hex, background: hex.optional(),
        x: z.number(), y: z.number(), width: size, height: size,
      }),
    ])).min(1).max(150),
  }),
});
