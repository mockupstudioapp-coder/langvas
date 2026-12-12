import { aspectSchema } from "./exemplars";
import { z } from "zod";

/**
 * Marken-Modell („Essenz“): wie Langvas eine Marke speichert, damit ihr Kern beim
 * Herausziehen, beim Speichern und als Eingabe für die Generierung trägt.
 *
 * Zwei Arten von Angaben:
 * - FEST: setzt der Code durch, nie die KI (exakte Farbwerte, Logo-Dateien, Schriften).
 * - GEWICHTET: alles andere. Die KI bekommt es als Tendenz mit Vorbild, nicht als Regel.
 *
 * Ebenen: Haltung → Prinzipien → Ausdruck (Farbe, Titelbau, Bildwelten, Elemente, Ton)
 * → Medien → Vorbilder. Teilmarken erben und speichern nur, was abweicht.
 * Jede Angabe trägt ihre Herkunft. Plan: langvas-mvp/plan-ds-extraktion.md (v2).
 *
 * Dieses Format ist neu und steht neben dem Brand Kit (brand-kit.ts). Ein Übersetzer
 * macht später daraus ein Brand Kit, das der Design Space schon versteht.
 */

/** Wie stark eine Tendenz gilt. „never“ ersetzt Verbote, „always“ Pflichten. */
export const WeightSchema = z.enum(["always", "mostly", "sometimes", "rarely", "never"]);
export type Weight = z.infer<typeof WeightSchema>;

/**
 * Bedeutung für die Wiedererkennung, unabhängig von der Häufigkeit (Gewicht).
 * signature = trägt die Marke, auch wenn es selten vorkommt. Optional; fehlt sie, leitet
 * die universelle Creative Direction sie aus Belegen ab, nie aus dem Gewicht.
 */
export const SignificanceSchema = z.enum(["signature", "core", "supporting"]);

export const WEIGHT_LABEL: Record<Weight, string> = {
  always: "immer",
  mostly: "meist",
  sometimes: "manchmal",
  rarely: "selten",
  never: "nie",
};

/** Arten von Quellen. Damit lässt sich zählen, was aus welchem Material belegbar ist. */
export const SourceKindSchema = z.enum(["styleguide", "print", "website", "images", "logos", "figma", "person"]);
export type SourceKind = z.infer<typeof SourceKindSchema>;

/** Herkunft einer Angabe. */
export const ProvenanceSchema = z.object({
  /** Woher genau, z. B. „Styleguide S. 12“, „heukelbach.org, CSS“, „13 Druckdateien“. */
  source: z.string(),
  /** gemessen (Code), gelesen (Text mit Zitat), geschlossen (vermutet), bestätigt (Mensch). */
  method: z.enum(["measured", "read", "inferred", "confirmed"]),
  confidence: z.enum(["high", "medium", "low"]),
  quote: z.string().optional(),
  /** In welchen Quellarten sich die Angabe nachprüfen lässt (für den Antwortschlüssel). */
  verifiableFrom: z.array(SourceKindSchema).default([]),
  /** Hinweis, z. B. warum etwas unsicher ist. */
  note: z.string().optional(),
});
export type Provenance = z.infer<typeof ProvenanceSchema>;

const withOrigin = { origin: ProvenanceSchema };

/** Haltung: ein, zwei Sätze. Entscheidet die Fälle, für die es nichts Genaueres gibt. Optional. */
export const StanceSchema = z.object({
  statement: z.string(),
  meaning: z.string(),
  feels: z.array(z.string()).default([]),
  neverFeels: z.array(z.string()).default([]),
  ...withOrigin,
});

/** Prinzip: nur gültig, wenn es mindestens eine sichtbare Entscheidung nennt. */
export const PrincipleSchema = z.object({
  id: z.string(),
  name: z.string(),
  visibleAs: z.array(z.string()).min(1, "Ein Prinzip ohne sichtbare Entscheidung fliegt raus."),
  why: z.string(),
  weight: WeightSchema,
  significance: SignificanceSchema.optional(),
  ...withOrigin,
});

export const FixedColorSchema = z.object({
  id: z.string(),
  name: z.string(),
  hex: z.string().regex(/^#[0-9A-Fa-f]{6}$/),
  cmyk: z.tuple([z.number(), z.number(), z.number(), z.number()]).optional(),
  pantone: z.string().optional(),
  /** Nur Bildschirm: kein Druckaufbau bekannt, also nie für Druck umrechnen. */
  screenOnly: z.boolean().default(false),
  ...withOrigin,
});

export const FixedFontSchema = z.object({
  /** Feste Kennung, bleibt auch nach einer Umbenennung gleich. */
  id: z.string().optional(),
  family: z.string(),
  role: z.string(),
  weights: z.array(z.number()).default([]),
  license: z.string().optional(),
  ...withOrigin,
});

export const LogoSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** Datei aus dem freigegebenen Bestand. null = beschrieben, aber nicht vorhanden. */
  src: z.string().nullable().default(null),
  minWidthMm: z.number().optional(),
  note: z.string().optional(),
  ...withOrigin,
});

/** Wofür eine Farbe verwendet wird, mit Gewicht. Hier steckt die Rolle, nicht im Wert. */
export const ColorUseSchema = z.object({
  color: z.string(),
  role: z.string(),
  share: z.enum(["dominant", "supporting", "accent", "rare"]),
  uses: z.array(z.object({ as: z.string(), weight: WeightSchema })).min(1),
  /** Wann die Farbe gilt, z. B. „nur saisonal, für Sommer-Sorten“. Fehlt = immer. */
  context: z.string().optional(),
  significance: SignificanceSchema.optional(),
  ...withOrigin,
});

/** Kombination Fläche → Schrift/Akzent. weight "never" = geht nicht zusammen. */
export const PairingSchema = z.object({
  background: z.string(),
  foreground: z.string(),
  weight: WeightSchema,
  why: z.string().optional(),
  ...withOrigin,
});

/** Titelbau: wie Überschriften gebaut sind. H1 bis H3 ergeben sich daraus. */
export const TitleBuildSchema = z.object({
  font: z.object({ family: z.string(), weight: z.number() }),
  /** Größe im Verhältnis zur Fläche, frei formuliert, gern pro Medium. */
  size: z.string(),
  treatment: z.object({
    pure: WeightSchema,
    onSurface: WeightSchema,
    decoration: WeightSchema,
    shadow: WeightSchema,
    outline: WeightSchema,
    gradient: WeightSchema,
  }),
  accent: z.object({ how: z.string(), weight: WeightSchema, element: z.string().optional() }),
  setting: z.object({
    case: z.enum(["sentence", "upper", "title", "mixed"]),
    leading: z.enum(["tight", "normal", "loose"]),
    align: z.enum(["left", "center", "right", "mixed"]),
  }),
  /** Was Überschriften inhaltlich auszeichnet (Länge, Fragen …). */
  wording: z.string().optional(),
  ...withOrigin,
});

export const ImageWorldSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(["photo", "illustration", "product", "pattern", "3d", "type"]),
  /** Wie zentral diese Welt für die Marke ist. */
  weight: WeightSchema,
  look: z.string(),
  when: z.array(z.string()).min(1),
  never: z.array(z.string()).default([]),
  /** Kurze Bildbeschreibung für das Bildmodell. Bewusst knapp. */
  prompt: z.string().optional(),
  significance: SignificanceSchema.optional(),
  ...withOrigin,
});

export const ElementSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(["shape", "mark", "icon", "pattern", "frame", "symbol", "component"]),
  description: z.string(),
  weight: WeightSchema,
  /** Feste Datei: wird nie nachgezeichnet. */
  asset: z.string().nullable().default(null),
  significance: SignificanceSchema.optional(),
  ...withOrigin,
});

export const VoiceSchema = z.object({
  address: z.string(),
  tone: z.array(z.string()),
  toneNot: z.array(z.string()).default([]),
  houseMove: z.string().optional(),
  signoff: z.string().optional(),
  ...withOrigin,
});

export const MediumSchema = z.object({
  id: z.enum(["print", "email", "social", "product", "presentation", "web"]),
  /** source = aus Quellen belegt; derived = abgeleitet, bis die Marke es vorgibt; missing = nicht abgedeckt. */
  status: z.enum(["source", "derived", "missing"]),
  differences: z.array(z.string()),
  ...withOrigin,
});

/** Vorbild: ein echtes Stück, das der Nutzer als optimal markiert. */
export const ExemplarSchema = z.object({
  focus: z.array(aspectSchema).optional(),
  scope: z.string().optional(),
  id: z.string(),
  title: z.string(),
  medium: z.string(),
  src: z.string().nullable().default(null),
  why: z.string(),
  ...withOrigin,
});

/** Widerspruch oder Lücke: wird im Assistenten eine Frage mit beiden Belegen. */
export const OpenQuestionSchema = z.object({
  id: z.string(),
  question: z.string(),
  evidence: z.array(z.string()).min(1),
  options: z.array(z.string()).min(2),
  /** Was gilt, solange niemand antwortet. */
  defaultChoice: z.string(),
  ...withOrigin,
});

export const SubBrandSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** own-cd = eigenes Erscheinungsbild; endorsed = eigene Welt mit Absender; format = Dachmarken-CI; mode = Modus der Dachmarke. */
  relation: z.enum(["own-cd", "endorsed", "format", "mode"]),
  audience: z.string().optional(),
  /** Nur das Abweichende, kurz. Fehlt etwas, gilt die Dachmarke. */
  differs: z.array(z.string()).min(1),
  colors: z.array(FixedColorSchema).default([]),
  fonts: z.array(FixedFontSchema).default([]),
  imageWorlds: z.array(ImageWorldSchema).default([]),
  ...withOrigin,
});

/** Ein Satz, den die Marke selbst erklärt hat, mit Bezug. */
export const NoteSchema = z.object({
  about: z.string(),
  text: z.string(),
  weight: WeightSchema.optional(),
  ...withOrigin,
});

export const BrandEssenceSchema = z.object({
  id: z.string(),
  name: z.string(),
  version: z.string(),
  stance: StanceSchema.nullable().default(null),
  principles: z.array(PrincipleSchema).min(1).max(5),
  fixed: z.object({
    colors: z.array(FixedColorSchema).min(1),
    fonts: z.array(FixedFontSchema).min(1),
    logos: z.array(LogoSchema).default([]),
  }),
  color: z.object({
    uses: z.array(ColorUseSchema),
    pairings: z.array(PairingSchema).default([]),
  }),
  title: TitleBuildSchema,
  imageWorlds: z.array(ImageWorldSchema).min(1),
  elements: z.array(ElementSchema).default([]),
  voice: VoiceSchema,
  media: z.array(MediumSchema),
  exemplars: z.array(ExemplarSchema).default([]),
  subBrands: z.array(SubBrandSchema).default([]),
  openQuestions: z.array(OpenQuestionSchema).default([]),
  /** Was das Modell ausdrücklich nicht abdeckt. Ehrlich statt vollständig. */
  notCovered: z.array(z.string()).default([]),
  /** Was die Marke selbst erklärt hat („Gemerkt“-Sätze). Geht als Hinweis in jede Generierung. */
  notes: z.array(NoteSchema).default([]),
});
export type BrandEssence = z.infer<typeof BrandEssenceSchema>;
export type Principle = z.infer<typeof PrincipleSchema>;
export type ImageWorld = z.infer<typeof ImageWorldSchema>;

/** Prüft Querverweise, die zod allein nicht sieht. Gibt Fehlermeldungen zurück (leer = gut). */
export function checkEssence(e: BrandEssence): string[] {
  const errors: string[] = [];
  const colorIds = new Set(e.fixed.colors.map((c) => c.id));
  for (const u of e.color.uses) if (!colorIds.has(u.color)) errors.push(`Farbrolle verweist auf unbekannte Farbe „${u.color}“`);
  for (const p of e.color.pairings) {
    for (const id of [p.background, p.foreground]) if (!colorIds.has(id)) errors.push(`Kombination verweist auf unbekannte Farbe „${id}“`);
  }
  const elementIds = new Set(e.elements.map((x) => x.id));
  if (e.title.accent.element && !elementIds.has(e.title.accent.element)) errors.push(`Titel-Akzent verweist auf unbekanntes Element „${e.title.accent.element}“`);
  const ids = [...e.principles.map((p) => p.id), ...e.imageWorlds.map((w) => w.id), ...e.elements.map((x) => x.id)];
  const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dup.length) errors.push(`Doppelte Ids: ${[...new Set(dup)].join(", ")}`);
  return errors;
}

/** Alle Angaben mit Herkunft, flach, für Antwortschlüssel und Zählungen. */
export function essenceFacts(e: BrandEssence): { area: string; id: string; label: string; origin: Provenance }[] {
  const out: { area: string; id: string; label: string; origin: Provenance }[] = [];
  if (e.stance) out.push({ area: "Haltung", id: "stance", label: e.stance.statement, origin: e.stance.origin });
  for (const p of e.principles) out.push({ area: "Prinzip", id: p.id, label: p.name, origin: p.origin });
  for (const c of e.fixed.colors) out.push({ area: "Farbwert", id: c.id, label: `${c.name} ${c.hex}`, origin: c.origin });
  for (const f of e.fixed.fonts) out.push({ area: "Schrift", id: f.family, label: `${f.family} (${f.role})`, origin: f.origin });
  for (const l of e.fixed.logos) out.push({ area: "Logo", id: l.id, label: l.name, origin: l.origin });
  for (const u of e.color.uses) out.push({ area: "Farbrolle", id: u.color, label: `${u.color}: ${u.role}`, origin: u.origin });
  for (const p of e.color.pairings) out.push({ area: "Kombination", id: `${p.background}>${p.foreground}`, label: `${p.foreground} auf ${p.background}: ${WEIGHT_LABEL[p.weight]}`, origin: p.origin });
  out.push({ area: "Titelbau", id: "title", label: `${e.title.font.family} ${e.title.font.weight}`, origin: e.title.origin });
  for (const w of e.imageWorlds) out.push({ area: "Bildwelt", id: w.id, label: w.name, origin: w.origin });
  for (const x of e.elements) out.push({ area: "Element", id: x.id, label: x.name, origin: x.origin });
  out.push({ area: "Ton", id: "voice", label: e.voice.address, origin: e.voice.origin });
  for (const m of e.media) out.push({ area: "Medium", id: m.id, label: m.id, origin: m.origin });
  for (const s of e.subBrands) out.push({ area: "Teilmarke", id: s.id, label: s.name, origin: s.origin });
  for (const q of e.openQuestions) out.push({ area: "Widerspruch", id: q.id, label: q.question, origin: q.origin });
  return out;
}

/**
 * Ausschnitt für einen Auftrag. Das Bildmodell bekommt nur Stimmung und Bildwelt,
 * keine Listen. Schrift, Logo und Textfarbe setzt Langvas selbst (Teil „setByLangvas“).
 */
export function essenceSlice(
  e: BrandEssence,
  opts: { medium: z.infer<typeof MediumSchema>["id"]; occasion?: string; imageWorld?: string },
): { forImage: string; setByLangvas: string[]; checkAfter: string[] } {
  const world = e.imageWorlds.find((w) => w.id === opts.imageWorld) ?? [...e.imageWorlds].sort((a, b) => rank(a.weight) - rank(b.weight))[0];
  const lines: string[] = [];
  if (e.stance) lines.push(`Brand stance: ${e.stance.meaning}`);
  lines.push(`Image world: ${world.prompt ?? world.look}`);
  const quiet = e.color.uses.filter((u) => u.share === "dominant" || u.share === "supporting").map((u) => e.fixed.colors.find((c) => c.id === u.color)?.name).filter(Boolean);
  if (quiet.length) lines.push(`Colour mood: ${quiet.join(", ")}.`);
  if (world.never.length) lines.push(`Avoid: ${world.never.slice(0, 4).join("; ")}.`);
  if (opts.occasion) lines.push(`Occasion: ${opts.occasion}`);

  const setByLangvas = [
    `Titel: ${e.title.font.family} ${e.title.font.weight}, ${e.title.accent.how}`,
    `Fließtext: ${e.fixed.fonts.find((f) => /fließtext|body|lesen/i.test(f.role))?.family ?? e.fixed.fonts[0].family}`,
    `Farbwerte: ${e.fixed.colors.filter((c) => !c.screenOnly).map((c) => c.hex).join(", ")}`,
    ...(e.fixed.logos.length ? [`Logo: ${e.fixed.logos[0].name} aus dem Bestand`] : []),
  ];
  const medium = e.media.find((m) => m.id === opts.medium);
  const colorName = (id: string) => e.fixed.colors.find((c) => c.id === id)?.name ?? id;
  const checkAfter = [
    ...e.color.uses.flatMap((u) => u.uses.filter((x) => x.weight === "never").map((x) => `${colorName(u.color)} nie als ${x.as}`)),
    ...e.color.pairings.filter((p) => p.weight === "never").map((p) => `${colorName(p.foreground)} nie auf ${colorName(p.background)}`),
    ...(medium ? medium.differences.slice(0, 3) : []),
  ];
  return { forImage: lines.join("\n"), setByLangvas, checkAfter };
}

function rank(w: Weight): number {
  return WeightSchema.options.indexOf(w);
}
