import { z } from "zod";
import { aspectSchema } from "@/contract/exemplars";
import { visualInput } from "@/headless/visual-groups";

/**
 * Brand onboarding: a resumable case file per organisation ("workspace").
 *
 * The case file holds sources, observations, the proposed brand architecture and the
 * human decisions made while onboarding. It is a working state, not a brand memory:
 * confirmed knowledge is published into the existing BrandMemory (proposals, review,
 * revocation) and, for a new design profile, into the catalog. Nothing in here is
 * read by get_creative_direction directly.
 */
export const ONBOARDING_SCHEMA = "langvas.brand-onboarding/v1";

export const workspaceId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/)
  .describe("Stabile Kennung der Organisation, z. B. stiftung-nord. Getrennte Organisationen nie zusammenlegen.");
export const localId = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9_.:;/-]{0,127}$/)
  .describe("Stabile Kennung innerhalb der Quelle, z. B. Frame-ID, Seitenzahl oder Dateiname.");
export const nodeId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/);
const label = z.string().trim().min(1).max(160);
const sentence = z.string().trim().min(1).max(600);

/** Only dates that were read somewhere. Langvas never estimates a date. */
export const dateValue = z.string().regex(/^\d{4}(-\d{2}(-\d{2}(T[\d:.]+Z?)?)?)?$/);
export const dated = z.strictObject({
  value: dateValue,
  basis: z.enum(["file-metadata", "version-history", "filename", "content", "person"])
    .describe("Woher das Datum stammt. Ohne belegbare Quelle das Datum weglassen."),
  meaning: z.enum(["created", "modified", "published", "valid-from", "valid-until"]).default("modified"),
});

/**
 * Open vocabulary. The listed keys are the ones the analysis and creative direction know;
 * any other lower-case key is accepted and kept.
 */
export const knownDimensions = [
  "philosophy", "color", "typography", "composition", "space", "product", "pattern", "graphic-elements",
  "imagery", "voice", "logo", "motion", "hierarchy", "layout", "material",
] as const;
export const dimension = z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9-]{1,39}$/)
  .describe("Gestalterische Dimension, z. B. " + knownDimensions.join(", ") + ". Andere Werte sind erlaubt.");

/**
 * An element seen in one part. The subject is the thing (a colour value, a font, a
 * pattern), the role is what it does there. Frequency is counted per example, never
 * per element.
 */
export const element = z.strictObject({
  subject: z.string().trim().toLowerCase().min(2).max(120)
    .describe("Normalisierter Gegenstand, z. B. color:#c8f000, font:archivo black, pattern:holzmaserung, element:abgerundete-ecke."),
  dimension,
  role: z.string().trim().toLowerCase().min(1).max(80).optional()
    .describe("Funktion an dieser Stelle, z. B. ground, accent, cta, headline, body, product-surface, background-surface."),
  area: z.number().min(0).max(1).optional().describe("Sichtbarer Flächenanteil 0 bis 1. Beschreibt Menge, nie Bedeutung."),
  basis: z.enum(["measured", "observed"]).default("observed")
    .describe("measured = aus Datei oder Pixeln gemessen. observed = vom Agenten im Bild gesehen."),
  detail: z.string().trim().max(200).optional(),
});
export type Element = z.infer<typeof element>;

/** A relationship between elements: where something is used and where it is not. */
export const relation = z.strictObject({
  subject: element.shape.subject,
  relation: z.string().trim().toLowerCase().regex(/^[a-z][a-z-]{1,39}$/)
    .describe("z. B. applied-to, layered-over, framed-by, combined-with, contrasts-with, casts-shadow-on."),
  object: z.string().trim().toLowerCase().min(1).max(120).describe("z. B. background-surface, product, packaging, headline."),
  polarity: z.enum(["does", "never"]).default("does")
    .describe("never nur, wenn eine Quelle oder Person das ausdrücklich ausschließt."),
});
export type Relation = z.infer<typeof relation>;

/** A statement read in a guideline or interpreted by the agent. */
export const statement = z.strictObject({
  dimension,
  text: sentence,
  why: z.string().trim().max(600).optional(),
  basis: z.enum(["stated", "inferred"]).describe("stated = steht so in der Quelle (Zitat angeben). inferred = Deutung des Agenten."),
  quote: z.string().trim().max(600).optional(),
  binding: z.boolean().default(false).describe("Nur true, wenn die Quelle es ausdrücklich verbindlich macht."),
});

export const partInput = z.strictObject({
  id: localId,
  locator: z.string().trim().min(1).max(512).describe("Für Menschen auffindbar: Seite, Frame-Name, URL-Abschnitt, Zeichenfläche."),
  path: z.array(z.string().max(512)).max(24).default([]).describe("Ordner, Figma-Abschnitte und Seitennamen, außen nach innen."),
  text: z.string().max(4000).default(""),
  dates: z.array(dated).max(4).default([]),
  visual: visualInput.optional().describe("Gemessene Werte. Unbekanntes weglassen."),
  styles: z.array(z.string().trim().min(1).max(160)).max(60).default([])
    .describe("Verwendete Styles, Variablen oder Komponenten-Schlüssel der Quelle. Verbindet Motive mit dem System."),
  elements: z.array(element).max(60).default([]),
  relations: z.array(relation).max(30).default([]),
  statements: z.array(statement).max(20).default([]),
  context: z.strictObject({
    medium: label.optional(), application: label.optional(), campaign: label.optional(),
  }).default({}).describe("Nur belegte Angaben aus Benennung, Datei oder Gespräch."),
  nodeIds: z.array(nodeId).max(6).default([]).describe("Nur bei ausdrücklicher Zuordnung in der Quelle."),
  foreignBrand: label.optional().describe("Name einer fremden Marke, falls das Motiv erkennbar nicht von dieser Organisation stammt."),
  image: z.string().max(400_000).optional()
    .describe("Optionale Vorschau als Base64 (PNG, JPEG oder WebP, ohne data:-Präfix, höchstens etwa 300 KB). Wird gemessen und für Fragen und Vorbilder archiviert."),
});
export type PartInput = z.input<typeof partInput>;

export const sourceKinds = ["figma", "pdf", "illustrator", "indesign", "website", "image", "presentation", "document",
  "font", "logo", "video", "archive", "tokens", "other"] as const;
export const sourceInput = z.strictObject({
  id: localId.describe("Stabile ID der Quelle, z. B. figma/ABC123 oder ein Dateipfad ohne Benutzername."),
  kind: z.enum(sourceKinds),
  title: label,
  format: z.string().trim().toLowerCase().regex(/^[a-z0-9.+/-]{1,40}$/).optional()
    .describe("Dateiendung oder MIME-Typ, z. B. pdf, indd, image/png."),
  locator: z.string().trim().max(1024).optional().describe("URL oder Pfad. Keine Zugangsdaten."),
  dates: z.array(dated).max(4).default([]),
  role: z.enum(["guideline", "application", "archive", "moodboard", "asset", "unknown"]).default("unknown")
    .describe("Nur nach Benennung, Inhalt oder Aussage. guideline = Leitfaden oder Design System."),
  parts: z.array(partInput).max(300).default([]),
  complete: z.boolean().default(true).describe("false, wenn weitere Teile der Quelle in späteren Aufrufen folgen."),
});
export type SourceInput = z.input<typeof sourceInput>;

/** Brand architecture. Organisation and design language are separate axes. */
export const inheritValue = z.enum(["yes", "partial", "no", "unknown"]);
export const nodeInput = z.strictObject({
  id: nodeId,
  name: label,
  aliases: z.array(label).max(12).default([]),
  kind: z.string().trim().toLowerCase().regex(/^[a-z][a-z-]{1,39}$/)
    .describe("Freie Art, z. B. organisation, identity, product-family, variant, campaign, context, generation."),
  parentId: nodeId.optional().describe("Organisatorische oder fachliche Zugehörigkeit. Sagt nichts über Gestaltung."),
  inherits: z.record(z.union([dimension, z.literal("*")]), inheritValue).default({})
    .describe("Gestalterische Übernahme vom Parent je Dimension. '*' für alle übrigen. Fehlend = unknown."),
  ownIdentity: z.boolean().optional().describe("true, wenn der Knoten eine eigenständige visuelle Identität hat."),
  active: z.boolean().optional().describe("false für abgeschlossene Kampagnen oder frühere Stände."),
});
export type NodeInput = z.infer<typeof nodeInput>;

const partRef = z.strictObject({ sourceId: localId, partId: localId });
export type PartRef = z.infer<typeof partRef>;

/** Human answers. Each one is attributable, can be revoked and only the newest per key counts. */
export const decisionInput = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("node"), node: nodeInput }),
  z.strictObject({ type: z.literal("assign"), parts: z.array(partRef).min(1).max(200), nodeId }),
  z.strictObject({ type: z.literal("inherit"), nodeId, dimension: z.union([dimension, z.literal("*")]), value: inheritValue }),
  z.strictObject({
    type: z.literal("status"), parts: z.array(partRef).max(200).default([]), sourceIds: z.array(localId).max(50).default([]),
    status: z.enum(["current", "legacy", "draft", "rejected", "external", "reference"]),
  }),
  z.strictObject({ type: z.literal("same-identity"), a: partRef, b: partRef,
    answer: z.enum(["same", "variant", "separate", "earlier-generation"]) }),
  z.strictObject({
    type: z.literal("significance"), nodeId, subject: element.shape.subject, role: element.shape.role,
    significance: z.enum(["signature", "core", "supporting", "exception", "unclear"]),
    strength: z.enum(["fixed", "strong", "lean", "option", "avoid"]).optional(),
  }),
  z.strictObject({ type: z.literal("prefer"), better: partRef, over: z.array(partRef).min(1).max(5), aspect: aspectSchema.optional() }),
  z.strictObject({
    type: z.literal("reference"), part: partRef, nodeId,
    take: z.array(aspectSchema).min(1).max(7).describe("Welche Qualitäten künftig übernommen werden sollen."),
    notFor: z.array(aspectSchema).max(7).default([]).describe("Wofür dieses Motiv ausdrücklich kein Vorbild ist."),
    takeNote: sentence.describe("Was genau übernommen werden soll."),
    avoid: sentence.describe("Was aus diesem konkreten Motiv nicht verallgemeinert werden darf."),
    medium: label.optional(), allowModel: z.boolean().default(false),
  }),
  z.strictObject({
    type: z.literal("statement"), nodeId, dimension, text: sentence, why: z.string().trim().min(1).max(600),
    kind: z.enum(["value", "principle", "freedom"]).describe("value = fester Markenwert, principle = gestalterisches Prinzip, freedom = bewusster kreativer Spielraum."),
  }),
  z.strictObject({ type: z.literal("relation"), nodeId, relation }),
  z.strictObject({ type: z.literal("dismiss"), questionId: z.string().regex(/^q-[a-f0-9]{12}$/) }),
]);
export type DecisionInput = z.infer<typeof decisionInput>;

export const decisionMeta = z.strictObject({
  by: z.enum(["person", "guideline"]).describe("person = Antwort eines Menschen im Gespräch. guideline = ausdrücklich im Leitfaden belegt."),
  reason: z.string().trim().min(1).max(800).describe("Wörtliche Antwort oder Zitat, keine Zusammenfassung des Agenten."),
  questionId: z.string().regex(/^q-[a-f0-9]{12}$/).optional(),
});

export const eventSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("open"), at: z.iso.datetime(), data: z.strictObject({ name: label }) }),
  z.strictObject({
    type: z.literal("source"), at: z.iso.datetime(),
    data: sourceInput.omit({ parts: true }).extend({ digest: z.string().regex(/^[a-f0-9]{64}$/) }),
  }),
  z.strictObject({
    type: z.literal("parts"), at: z.iso.datetime(),
    data: z.strictObject({
      sourceId: localId,
      parts: z.array(partInput.omit({ image: true }).extend({
        digest: z.string().regex(/^[a-f0-9]{64}$/), image: z.string().regex(/^[a-f0-9]{64}$/).optional(),
      })).max(300),
    }),
  }),
  z.strictObject({
    type: z.literal("decision"), at: z.iso.datetime(),
    data: decisionMeta.extend({ id: z.string().regex(/^d-[a-f0-9]{12}$/), decision: decisionInput }),
  }),
  z.strictObject({
    type: z.literal("revoke"), at: z.iso.datetime(),
    data: z.strictObject({ decisionId: z.string().regex(/^d-[a-f0-9]{12}$/), by: decisionMeta.shape.by, reason: decisionMeta.shape.reason }),
  }),
  z.strictObject({
    type: z.literal("publish"), at: z.iso.datetime(),
    data: z.strictObject({
      nodeId, brandId: workspaceId, productId: workspaceId.optional(), revision: z.number().int().nonnegative(),
      memoryIds: z.array(z.string().regex(/^[a-f0-9]{24}$/)).max(500), profile: z.enum(["created", "unchanged", "skipped"]),
    }),
  }),
]);
export type OnboardingEvent = z.infer<typeof eventSchema>;

export const normalizeText = (s: string) =>
  s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}#]+/gu, " ").trim();
