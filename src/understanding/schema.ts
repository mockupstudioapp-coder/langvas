import { z } from "zod";

/**
 * Brand understanding: what Langvas knows about a brand family, built from sources and
 * conversations. Every entry is an event in an append-only journal per workspace, so
 * every finding stays traceable, correctable and revocable.
 *
 * A workspace is the organisation (e.g. a publisher). Scopes inside it are masterbrand,
 * subbrands, product lines, campaigns, products. Organisational parenthood and design
 * inheritance are separate: inheritance is declared per dimension.
 */

export const UNDERSTANDING_SCHEMA = "langvas.brand-understanding/v1";
export const CONTEXT_SCHEMA = "langvas.brand-context/v1";

export const workspaceId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/);
export const itemId = z.string().regex(/^[a-z0-9][a-z0-9_.:-]{0,79}$/);
const label = z.string().trim().min(1).max(160);
const text = z.string().trim().min(1).max(1200);

/**
 * Design dimensions. Open vocabulary: the listed keys are suggestions that tools know
 * how to group. Any other lower-case key is accepted (e.g. "sound", "material").
 */
export const knownDimensions = {
  philosophy: "Haltung und Philosophie", principle: "Gestaltungsprinzip", voice: "Tonalität", color: "Farbe",
  typography: "Typografie", logo: "Logo", imagery: "Bildwelt", photography: "Fotografie", illustration: "Illustration",
  pattern: "Muster und Texturen", "graphic-elements": "Gestaltungselemente", composition: "Komposition", layout: "Layout und Raster",
  hierarchy: "Hierarchie", product: "Produktinszenierung", packaging: "Verpackung", space: "Raum und Tiefe", motion: "Bewegung",
  people: "Menschen", production: "Produktion",
} as const;
export const dimension = z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9-]{1,39}$/)
  .describe("Gestalterische Dimension. Bekannte Werte: " + Object.keys(knownDimensions).join(", ") + ". Andere Werte sind erlaubt.");

/**
 * Kinds of knowledge. Frequency is not part of the kind: a rare element can be a
 * signature, a frequent one a mere habit.
 */
export const kinds = {
  binding: "Verbindliche Vorgabe",
  signature: "Charakteristische Signatur",
  tendency: "Starke Tendenz",
  contextual: "Kontextabhängige Entscheidung",
  habit: "Wiederkehrende Gewohnheit",
  experiment: "Experimenteller Ansatz",
  exception: "Einzelne Ausnahme",
  open: "Unbekannt oder widersprüchlich",
} as const;
export type Kind = keyof typeof kinds;
export const kind = z.enum(Object.keys(kinds) as [Kind, ...Kind[]]);

/** observed = measured or seen in material. stated = a person or a document says so. inferred = interpretation. */
export const basis = z.enum(["observed", "stated", "inferred"]);
export type Basis = z.infer<typeof basis>;

export const sourceStatus = z.enum(["current", "legacy", "draft", "external", "reference", "unknown"])
  .describe("current = gilt heute. legacy = alter Stand. draft = Entwurf oder Experiment. external = fremdes Material (Wettbewerb, Moodboard). reference = Leitfaden oder Design System.");
export type SourceStatus = z.infer<typeof sourceStatus>;

export const sourceKinds = ["pdf", "illustrator", "indesign", "figma", "website", "image", "svg", "font", "document", "presentation",
  "tokens", "essence", "kit", "interview", "video", "other"] as const;
export const sourceKind = z.enum(sourceKinds);

const region = z.strictObject({
  x: z.number().min(0).max(1), y: z.number().min(0).max(1),
  width: z.number().gt(0).max(1), height: z.number().gt(0).max(1),
}).refine(r => r.x + r.width <= 1.0001 && r.y + r.height <= 1.0001, "Ausschnitt liegt außerhalb des Bildes.")
  .describe("Ausschnitt relativ zur Bildgröße, 0 bis 1.");
export type Region = z.infer<typeof region>;

export const evidence = z.strictObject({
  sourceId: itemId,
  locator: z.string().trim().min(1).max(256).optional().describe("Seite, Frame-ID, Abschnitt oder Zeitpunkt in der Quelle."),
  region: region.optional(),
  quote: z.string().trim().min(1).max(600).optional().describe("Wörtliches Zitat aus Leitfaden oder Gespräch."),
  example: z.string().trim().min(1).max(160).optional()
    .describe("Kennung des Beispiels (Motiv). Mehrere Teile desselben Motivs zählen einmal. Standard: Quelle plus Fundstelle."),
});
export type Evidence = z.infer<typeof evidence>;

export const condition = z.strictObject({
  medium: label.optional(), application: label.optional(), campaign: label.optional(), audience: label.optional(),
  note: z.string().trim().min(1).max(300).optional(),
}).describe("Wann die Erkenntnis gilt. Leer bedeutet: ohne Einschränkung.");

export const value = z.strictObject({
  hex: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  cmyk: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
  pantone: label.optional(),
  family: label.optional(), weights: z.array(z.number().int().min(1).max(1000)).max(12).optional(), style: label.optional(),
  /** Share of the visible area, 0..1. Describes quantity, never importance. */
  area: z.number().min(0).max(1).optional(),
  number: z.number().optional(), unit: z.string().trim().max(20).optional(),
  assetId: itemId.optional().describe("Originaldatei aus den Quellen, z. B. Logo oder Packshot."),
}).describe("Präziser Wert. Feste Werte (Hex, Schriftfamilie, Datei) werden nie umformuliert.");

/** Scope = a node in the brand architecture. */
export const inherit = z.enum(["yes", "partial", "no", "unknown"]);
export type Inherit = z.infer<typeof inherit>;
export const scopeData = z.strictObject({
  id: workspaceId.describe("Stabile Kennung aus Kleinbuchstaben, Ziffern, - und _."), name: label, aliases: z.array(label).max(12).default([]),
  category: label.default("Marke").describe("Freie Bezeichnung: Dachmarke, Subbrand, Produktlinie, Sendung, Kampagne, Produkt, Zielgruppe …"),
  parentId: workspaceId.optional().describe("Organisatorische Zugehörigkeit. Sagt nichts über gestalterische Vererbung."),
  inherits: z.record(z.string(), inherit).default({})
    .describe("Gestalterische Vererbung vom Parent je Dimension, Schlüssel '*' für alle übrigen. Fehlt ein Wert, gilt unknown."),
  profile: z.boolean().optional().describe("Eigenes Designprofil für die Creative Direction. Standard: nur Wurzel und Scopes mit eigener Identität."),
  active: z.boolean().default(true).describe("false für eingestellte Produkte oder abgeschlossene Kampagnen."),
  note: z.string().trim().max(600).optional(),
});
export type Scope = z.infer<typeof scopeData>;

export const sourceData = z.strictObject({
  id: itemId, kind: sourceKind, title: label,
  locator: z.string().trim().min(1).max(1024).describe("Pfad, URL oder Kennung. Keine Zugangsdaten."),
  scopeIds: z.array(itemId).max(12).default([]),
  status: sourceStatus.default("unknown"),
  statusBasis: z.enum(["name", "person", "document", "default"]).default("default"),
  date: z.string().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/).optional(),
  dateBasis: z.enum(["metadata", "filename", "person", "content"]).optional(),
  support: z.enum(["full", "partial", "metadata", "unsupported"]).default("partial")
    .describe("Wie vollständig Langvas die Quelle selbst lesen konnte."),
  readNote: z.string().trim().max(600).optional(),
  parts: z.number().int().nonnegative().max(100000).default(0),
  /** Local file for previews and crops. Only set by the local importer. */
  file: z.string().max(1024).optional(),
  pages: z.array(z.strictObject({ locator: label, file: z.string().max(1024) })).max(400).optional(),
});
export type Source = z.infer<typeof sourceData>;

export const insightData = z.strictObject({
  id: itemId.optional().describe("Optional. Gleiche ID ersetzt nichts: zum Korrigieren review mit supersede verwenden."),
  scopeIds: z.array(itemId).min(1).max(12),
  dimension,
  subject: z.string().trim().min(1).max(120).optional()
    .describe("Worauf sich die Erkenntnis bezieht, normalisiert, z. B. 'color:#c8f000', 'font:futura pt', 'element:ecke'. Gleiche Subjekte werden zusammengeführt."),
  role: label.optional().describe("Rolle des Elements, z. B. Handlungsaufforderung, Grundfläche, Titel, Akzent."),
  statement: text,
  why: z.string().trim().min(1).max(800).optional().describe("Begründung. Erst das Warum macht eine Erkenntnis auf neue Aufgaben übertragbar."),
  kind: kind.optional().describe("Nur bei ausdrücklicher Aussage. Sonst schlägt Langvas die Art aus den Belegen vor."),
  basis,
  by: z.enum(["person", "document", "agent", "langvas"]),
  context: condition.optional(),
  value: value.optional(),
  significance: z.enum(["signature", "core", "supporting"]).optional(),
  confidence: z.enum(["high", "medium", "low"]).default("medium"),
  evidence: z.array(evidence).max(40).default([]),
  options: z.array(label).min(2).max(6).optional().describe("Nur bei kind open: mögliche Antworten, damit Langvas die Frage stellen kann."),
});
export type InsightInput = z.input<typeof insightData>;
export type InsightData = z.infer<typeof insightData>;

/** Visual memory: a reference for a specific design function, optionally a crop. */
export const referenceData = z.strictObject({
  id: itemId.optional(),
  sourceId: itemId,
  locator: z.string().trim().min(1).max(256).optional(),
  region: region.optional(),
  functions: z.array(z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9-]{1,39}$/)).min(1).max(8)
    .describe("Wofür die Referenz taugt, z. B. packaging, typography, pattern, product-staging, photography, color-use, composition, spatial-depth, signature-detail."),
  notFor: z.array(z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9-]{1,39}$/)).max(8).default([])
    .describe("Wofür sie ausdrücklich nicht taugt."),
  scopeIds: z.array(itemId).min(1).max(12),
  medium: label.optional(),
  quality: z.enum(["exemplary", "typical", "counterexample"]).default("typical"),
  why: z.string().trim().min(1).max(600),
  by: z.enum(["person", "agent", "langvas"]),
  layers: z.array(z.strictObject({ name: label, region: region.optional(), role: label.optional() })).max(40).optional()
    .describe("Optional: zerlegte Ebenen aus Figma, Segmentierung oder Layer Decomposition."),
});
export type ReferenceData = z.infer<typeof referenceData>;

export const reviewData = z.strictObject({
  target: itemId.describe("ID einer Erkenntnis, Referenz oder Quelle."),
  action: z.enum(["confirm", "reject", "revoke", "supersede"]),
  reason: z.string().trim().min(1).max(600).describe("Worte der Person oder Begründung."),
  by: z.enum(["person", "document"]),
  replacement: itemId.optional().describe("Bei supersede: ID der neuen Erkenntnis."),
});

export const answerData = z.strictObject({
  question: z.string().trim().min(1).max(120).describe("Schlüssel der Frage aus get_brand_understanding."),
  answer: z.string().trim().min(1).max(1200).describe("Die Antwort der Person, möglichst wörtlich."),
  choice: z.string().trim().max(200).optional(),
});

/** Journal events. `at` is set by the server. */
export const event = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("workspace"), at: z.iso.datetime(), data: z.strictObject({ name: label }) }),
  z.strictObject({ type: z.literal("scope"), at: z.iso.datetime(), data: scopeData }),
  z.strictObject({ type: z.literal("source"), at: z.iso.datetime(), data: sourceData }),
  z.strictObject({ type: z.literal("insight"), at: z.iso.datetime(), data: insightData.extend({ id: itemId }) }),
  z.strictObject({ type: z.literal("reference"), at: z.iso.datetime(), data: referenceData.extend({ id: itemId }) }),
  z.strictObject({ type: z.literal("review"), at: z.iso.datetime(), data: reviewData }),
  z.strictObject({ type: z.literal("answer"), at: z.iso.datetime(), data: answerData.extend({ insightId: itemId.optional() }) }),
]);
export type UnderstandingEvent = z.infer<typeof event>;

export const normalize = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}#]+/gu, " ").trim();
export const slug = (s: string, max = 48) => normalize(s).replace(/#/g, "").replace(/ /g, "-").slice(0, max).replace(/-+$/, "") || "x";
