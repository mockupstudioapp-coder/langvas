import { z } from "zod";
import { WEIGHT_LABEL, WeightSchema, type BrandEssence, type Provenance, type Weight } from "@/contract/brand-essence";
import type { ChatMessage, LlmProvider } from "@/pipeline/providers";

/**
 * Korrigieren mit eigener Erklärung: Der Mensch der Marke sagt in eigenen Worten, was an
 * einer Angabe nicht stimmt („Das Grün ist nur saisonal“). Ein Modell macht daraus eine
 * kleine Änderung (Name, Gewicht, wann es gilt, raus) und einen „Gemerkt“-Satz.
 * Korrekturen liegen getrennt im Lauf und werden bei jedem Neubau des Modells angewendet;
 * der Satz geht als Hinweis (essence.notes) in jede Generierung.
 */

export type DsTarget =
  | { kind: "name" }
  | { kind: "color"; id: string }
  | { kind: "font"; id: string }
  | { kind: "logo"; id: string }
  | { kind: "title" }
  | { kind: "stance" }
  | { kind: "principle"; id: string }
  | { kind: "world"; id: string }
  | { kind: "element"; id: string }
  | { kind: "voice" }
  | { kind: "question"; id: string }
  | { kind: "general"; about: string };

export const DsTargetSchema: z.ZodType<DsTarget> = z.union([
  z.object({ kind: z.literal("name") }),
  z.object({ kind: z.literal("color"), id: z.string().max(40) }),
  z.object({ kind: z.literal("font"), id: z.string().max(40) }),
  z.object({ kind: z.literal("logo"), id: z.string().max(40) }),
  z.object({ kind: z.literal("title") }),
  z.object({ kind: z.literal("stance") }),
  z.object({ kind: z.literal("principle"), id: z.string().max(40) }),
  z.object({ kind: z.literal("world"), id: z.string().max(40) }),
  z.object({ kind: z.literal("element"), id: z.string().max(40) }),
  z.object({ kind: z.literal("voice") }),
  z.object({ kind: z.literal("question"), id: z.string().max(40) }),
  z.object({ kind: z.literal("general"), about: z.string().max(80) }),
]);

export const FeedbackSchema = z.object({
  /** false, wenn die Erklärung mehrdeutig ist: dann eine kurze Rückfrage statt einer Änderung. */
  understood: z.boolean(),
  /** Er weiß es selbst nicht, ist unsicher oder müsste es erst sehen: dann nichts ändern. */
  unsure: z.boolean(),
  question: z.string().nullable(),
  action: z.enum(["keep", "change", "remove"]),
  /** Neuer Name (Farbe, Schrift, Marke, Bildwelt, Prinzip) oder null. */
  name: z.string().nullable(),
  /** Wie oft oder wie wichtig, als Gewicht. null = unverändert. */
  weight: WeightSchema.nullable(),
  /** Wann es gilt, z. B. „nur saisonal, für Sommer-Sorten“. null = immer. */
  context: z.string().nullable(),
  /** Neuer Wortlaut (Haltung, Begründung, Beschreibung) oder null. */
  text: z.string().nullable(),
  /** Ein Satz, was Open Canvas sich merkt. Deutsch, höchstens 25 Wörter. */
  learned: z.string(),
});
export type FeedbackOut = z.infer<typeof FeedbackSchema>;

export interface DsCorrection {
  id: string;
  target: DsTarget;
  /** Was korrigiert wurde, lesbar, z. B. „Farbe Pine Green #347847“. */
  label: string;
  text: string;
  patch: FeedbackOut;
  /** Kam die Erklärung von einer Entscheidungskarte, steht hier deren Id. */
  questionId?: string;
  /** Weitere offene Karten zur selben Angabe, die diese Erklärung mit beantwortet hat. */
  alsoAnswers?: string[];
  at: string;
}

/** Lesbarer Name und aktueller Stand der Angabe (für Modell und Oberfläche). */
export function describeTarget(e: BrandEssence, t: DsTarget, questions: { id: string; title: string; options: { label: string }[] }[] = []): { label: string; current: string } | null {
  const w = (x: Weight) => WEIGHT_LABEL[x];
  switch (t.kind) {
    case "name":
      return { label: "Markenname", current: e.name };
    case "color": {
      const c = e.fixed.colors.find((x) => x.id === t.id);
      if (!c) return null;
      const u = e.color.uses.find((x) => x.color === t.id);
      return { label: `Farbe ${c.name} ${c.hex}`, current: `${c.name} ${c.hex}. Rolle: ${u?.role ?? "?"}. Anteil: ${u?.share ?? "?"}. Verwendung: ${u?.uses.map((x) => `${x.as} ${w(x.weight)}`).join(", ") ?? "?"}${u?.context ? `. Gilt: ${u.context}` : ""}` };
    }
    case "font": {
      const f = e.fixed.fonts.find((x) => x.id === t.id);
      if (!f) return null;
      return { label: `Schrift ${f.family}`, current: `${f.family}, Rolle ${f.role}, Schnitte ${f.weights.join("/") || "?"}${f.origin.note ? ` (${f.origin.note})` : ""}` };
    }
    case "logo": {
      const l = e.fixed.logos.find((x) => x.id === t.id);
      return l ? { label: `Logo „${l.name}“`, current: `${l.name}${l.note ? `, ${l.note}` : ""}` } : null;
    }
    case "title":
      return { label: "Titelbau", current: `${e.title.font.family} ${e.title.font.weight}, ${e.title.size}. Schreibweise ${e.title.setting.case}, ${e.title.setting.align}. Hervorhebung: ${e.title.accent.how} (${w(e.title.accent.weight)})` };
    case "stance":
      return { label: "Haltung", current: e.stance ? e.stance.statement : "keine Haltung" };
    case "principle": {
      const p = e.principles.find((x) => x.id === t.id);
      return p ? { label: `Prinzip „${p.name}“`, current: `${p.name}: ${p.why} Sichtbar als: ${p.visibleAs.join("; ")}. Gewicht ${w(p.weight)}` } : null;
    }
    case "world": {
      const x = e.imageWorlds.find((y) => y.id === t.id);
      return x ? { label: `Bildwelt „${x.name}“`, current: `${x.name}: ${x.look} Wann: ${x.when.join(", ")}. Gewicht ${w(x.weight)}` } : null;
    }
    case "element": {
      const x = e.elements.find((y) => y.id === t.id);
      return x ? { label: `Element „${x.name}“`, current: `${x.name}: ${x.description}. Gewicht ${w(x.weight)}` } : null;
    }
    case "voice":
      return { label: "Tonalität", current: `Ansprache ${e.voice.address}. Ton: ${e.voice.tone.join(", ")}. Nicht: ${e.voice.toneNot.join(", ")}${e.voice.houseMove ? `. Hausgriff: ${e.voice.houseMove}` : ""}` };
    case "question": {
      const q = questions.find((x) => x.id === t.id);
      return q ? { label: q.title, current: `Frage: ${q.title} Angebotene Antworten: ${q.options.map((o) => o.label).join(" / ")}` } : null;
    }
    case "general":
      return { label: t.about || "Allgemein", current: "" };
  }
}

export function feedbackMessages(input: { brand: string; label: string; current: string; text: string; earlier: string[]; kind: DsTarget["kind"] }): ChatMessage[] {
  const can: Record<DsTarget["kind"], string> = {
    name: "name = richtiger Markenname",
    color: "name = Farbname, weight = wie oft die Farbe vorkommen soll, context = wann sie gilt (z. B. saisonal, nur für ein Produkt), remove = gehört nicht zur Marke",
    font: "name = richtiger Schriftname (so wie die Marke sie nennt), context = wofür sie gilt, remove = keine Markenschrift",
    logo: "name = Bezeichnung, context = wofür es gilt, remove = kein Logo der Marke",
    title: "name = Schrift der Überschriften, text = wie Titel gebaut sind, weight = wie oft",
    stance: "text = neue Haltung in 1 bis 2 Sätzen in den Worten der Marke, remove = lieber ohne Haltung",
    principle: "name = neuer Name, text = neue Begründung, weight = wie wichtig, remove = stimmt nicht",
    world: "name = neuer Name, text = neue Beschreibung des Looks, weight = wie oft, context = wann sie gilt, remove = gehört nicht dazu",
    element: "name = neuer Name, text = neue Beschreibung, weight = wie oft, remove = gehört nicht dazu",
    voice: "text = Hausgriff oder Beispielsatz, context = wo der Ton anders ist",
    question: "context = was gilt, weight = wie oft; die Frage ist damit beantwortet",
    general: "nur learned; keine strukturelle Änderung",
  };
  return [
    {
      role: "user",
      content: [
        `Du pflegst das Marken-Modell von „${input.brand}“. Ein Mensch der Marke korrigiert eine Angabe in eigenen Worten. Übersetze das in eine kleine Änderung. Erfinde nichts dazu, übernimm Namen genau so, wie er sie schreibt.`,
        "",
        `Angabe: ${input.label}`,
        input.current ? `Aktueller Stand: ${input.current}` : "",
        input.earlier.length ? `Frühere Erklärungen dazu: ${input.earlier.map((e) => `„${e}“`).join(" ")}` : "",
        `Seine Erklärung: „${input.text}“`,
        "",
        `Was du ändern kannst: ${can[input.kind]}. Alles andere null lassen.`,
        "Gewichte statt Regeln: always = immer, mostly = meist, sometimes = manchmal, rarely = selten, never = nie. Saisonal oder nur zu einem Anlass heißt meist rarely plus context.",
        "action: change, wenn sich etwas ändert; remove, wenn es nicht zur Marke gehört; keep, wenn es nur eine Ergänzung ist.",
        "learned: ein deutscher Satz, höchstens 25 Wörter, was Open Canvas sich ab jetzt merkt, konkret und in seinen Worten. Ohne „Gemerkt:“ am Anfang.",
        "unsure=true, wenn er sagt, dass er es nicht weiß, unsicher ist, es erst sehen oder nachschauen muss. Dann action=keep, alles andere null, learned leer. Lies daraus nie eine Entscheidung ab.",
        "Nur wenn die Erklärung wirklich zweideutig ist: understood=false und eine kurze Rückfrage in question. Sonst question=null.",
      ]
        .filter(Boolean)
        .join("\n"),
    },
  ];
}

export async function readFeedback(llm: LlmProvider, input: Parameters<typeof feedbackMessages>[0]): Promise<FeedbackOut> {
  const out = await llm.json({ role: "planner", messages: feedbackMessages(input), schema: FeedbackSchema, schemaName: "brand_feedback" });
  return { ...out, learned: out.learned.replace(/^gemerkt:\s*/i, "").trim() };
}

/** Ohne Modell (Testmodus): einfache Regeln, damit der Ablauf prüfbar bleibt. */
export function mockFeedback(input: { label: string; text: string; kind: DsTarget["kind"] }): FeedbackOut {
  const t = input.text.trim();
  const named = t.match(/(?:heißt|heisst|name ist|nennen (?:sie|wir sie|es))(?:\s+bei\s+uns)?(?:\s+richtig)?:?\s+[„"]?([^„“".,\n]{2,40})/i)?.[1]?.trim() ?? null;
  const remove = /gehört nicht|nicht unsere|falsch erkannt|raus damit|weglassen|keine (?:marken)?farbe/i.test(t);
  const seasonal = /saison|sommer|winter|weihnacht|aktion|limited|nur für/i.test(t);
  const unsure = /weiß (?:es |ich )?(?:gerade )?nicht|weiss nicht|keine ahnung|unsicher|bräuchte ein bild|muss (?:ich )?(?:erst )?(?:nach)?schauen|zeig mir/i.test(t);
  return {
    understood: true,
    unsure,
    question: null,
    action: unsure ? "keep" : remove ? "remove" : named || seasonal ? "change" : "keep",
    name: named,
    weight: seasonal ? "rarely" : null,
    context: seasonal ? t.slice(0, 120) : null,
    text: null,
    learned: `${input.label}: ${t.slice(0, 140)}`,
  };
}

/** Wendet Korrekturen der Reihe nach an. Spätere gewinnen. Die letzte Schrift, das letzte Prinzip bleiben. */
export function applyCorrections(e: BrandEssence, corrections: DsCorrection[]): BrandEssence {
  const x: BrandEssence = structuredClone(e);
  for (const c of corrections) {
    const p = c.patch;
    const origin: Provenance = { source: "Erklärt in der Einrichtung", method: "confirmed", confidence: "high", quote: c.text.slice(0, 300), verifiableFrom: ["person"] };
    const t = c.target;
    if (t.kind === "name" && p.name) x.name = p.name.trim().slice(0, 60);
    if (t.kind === "color") {
      if (p.action === "remove" && x.fixed.colors.length > 1) {
        x.fixed.colors = x.fixed.colors.filter((k) => k.id !== t.id);
        x.color.uses = x.color.uses.filter((u) => u.color !== t.id);
        x.color.pairings = x.color.pairings.filter((q) => q.background !== t.id && q.foreground !== t.id);
      } else {
        const col = x.fixed.colors.find((k) => k.id === t.id);
        const use = x.color.uses.find((u) => u.color === t.id);
        if (col && p.name) col.name = p.name.trim();
        if (use) {
          if (p.weight) {
            use.uses = use.uses.map((u) => ({ ...u, weight: p.weight! }));
            if (p.weight === "rarely" || p.weight === "never") use.share = "rare";
          }
          if (p.context) use.context = p.context;
          if (p.weight || p.context) use.origin = origin;
        }
      }
    }
    if (t.kind === "font") {
      if (p.action === "remove" && x.fixed.fonts.length > 1) x.fixed.fonts = x.fixed.fonts.filter((f) => f.id !== t.id);
      else {
        const f = x.fixed.fonts.find((k) => k.id === t.id);
        if (f && p.name) {
          if (x.title.font.family === f.family) x.title.font.family = p.name.trim();
          f.family = p.name.trim();
          f.origin = { ...origin, note: "Name von der Marke" };
        }
      }
    }
    if (t.kind === "logo") {
      if (p.action === "remove") x.fixed.logos = x.fixed.logos.filter((l) => l.id !== t.id);
      else {
        const l = x.fixed.logos.find((k) => k.id === t.id);
        if (l && p.name) l.name = p.name.trim();
        if (l && p.context) l.note = p.context;
      }
    }
    if (t.kind === "title") {
      if (p.name) x.title.font.family = p.name.trim();
      if (p.text) x.title.size = p.text;
      x.title.origin = origin;
    }
    if (t.kind === "stance") {
      if (p.action === "remove") x.stance = null;
      else if (p.text) x.stance = { statement: p.text, meaning: x.stance?.meaning ?? p.text, feels: x.stance?.feels ?? [], neverFeels: x.stance?.neverFeels ?? [], origin };
    }
    if (t.kind === "principle") {
      if (p.action === "remove" && x.principles.length > 1) x.principles = x.principles.filter((k) => k.id !== t.id);
      else {
        const k = x.principles.find((y) => y.id === t.id);
        if (k) {
          if (p.name) k.name = p.name.trim();
          if (p.text) k.why = p.text;
          if (p.weight) k.weight = p.weight;
          k.origin = origin;
        }
      }
    }
    if (t.kind === "world") {
      if (p.action === "remove" && x.imageWorlds.length > 1) x.imageWorlds = x.imageWorlds.filter((k) => k.id !== t.id);
      else {
        const k = x.imageWorlds.find((y) => y.id === t.id);
        if (k) {
          if (p.name) k.name = p.name.trim();
          if (p.text) k.look = p.text;
          if (p.weight) k.weight = p.weight;
          if (p.context) k.when = [p.context];
          k.origin = origin;
        }
      }
    }
    if (t.kind === "element") {
      if (p.action === "remove") x.elements = x.elements.filter((k) => k.id !== t.id);
      else {
        const k = x.elements.find((y) => y.id === t.id);
        if (k) {
          if (p.name) k.name = p.name.trim();
          if (p.text) k.description = p.text;
          if (p.weight) k.weight = p.weight;
          k.origin = origin;
        }
      }
    }
    if (t.kind === "voice" && p.text) x.voice = { ...x.voice, houseMove: p.text, origin };
    if (p.learned) x.notes = [...x.notes.filter((n) => n.about !== c.label || n.text !== p.learned), { about: c.label, text: p.learned, ...(p.weight ? { weight: p.weight } : {}), origin }];
  }
  return x;
}
