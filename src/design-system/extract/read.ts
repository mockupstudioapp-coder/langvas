import { z } from "zod";
import { WeightSchema } from "@/contract/brand-essence";
import type { ChatMessage, ContentPart, LlmProvider } from "@/pipeline/providers";
import type { DsImage, MeasuredBrand, SiteMeasure } from "./types";

/**
 * Lesen per Modell. Zwei Aufrufe:
 * 1. „look“ (Vision): Bildschirmfoto, Website-Bilder, Uploads und Logos ansehen →
 *    Bildwelten, wiederkehrende Elemente, Hauptlogo, Titelbau-Eindruck, Farbnamen.
 * 2. „texts“ (Planner): Texte der Startseite und der „Über uns“-Seiten lesen →
 *    Haltung, Prinzipien, Ton. Jede Aussage braucht ein wörtliches Zitat; der Code
 *    prüft das Zitat gegen den Text und stuft ungedeckte Aussagen herunter.
 * Gemessene Werte (Farben, Schriften, Titelmaße) gibt der Code vor, das Modell
 * erfindet keine Hexwerte.
 */

export const LookSchema = z.object({
  logo: z.object({ index: z.number().int().nullable(), description: z.string() }),
  colorNames: z.array(z.object({ hex: z.string(), name: z.string() })),
  imageWorlds: z
    .array(
      z.object({
        name: z.string(),
        kind: z.enum(["photo", "illustration", "product", "pattern", "3d", "type"]),
        weight: WeightSchema,
        look: z.string(),
        when: z.array(z.string()),
        never: z.array(z.string()),
        prompt: z.string(),
        images: z.array(z.number().int()),
      }),
    )
    .max(4),
  elements: z
    .array(
      z.object({
        name: z.string(),
        kind: z.enum(["shape", "mark", "icon", "pattern", "frame", "symbol", "component"]),
        description: z.string(),
        weight: WeightSchema,
      }),
    )
    .max(5),
  title: z.object({
    size: z.string(),
    decoration: WeightSchema,
    accentHow: z.string(),
    accentWeight: WeightSchema,
    wording: z.string(),
  }),
});
export type LookOut = z.infer<typeof LookSchema>;

const Confidence = z.enum(["high", "medium", "low"]);

export const TextsSchema = z.object({
  stance: z
    .object({
      statement: z.string(),
      meaning: z.string(),
      quote: z.string(),
      source: z.string(),
      feels: z.array(z.string()),
      neverFeels: z.array(z.string()),
      confidence: Confidence,
    })
    .nullable(),
  principles: z
    .array(
      z.object({
        name: z.string(),
        visibleAs: z.array(z.string()),
        why: z.string(),
        quote: z.string(),
        weight: WeightSchema,
        confidence: Confidence,
      }),
    )
    .max(5),
  voice: z.object({
    address: z.string(),
    tone: z.array(z.string()),
    toneNot: z.array(z.string()),
    houseMove: z.string(),
    signoff: z.string(),
    sample: z.string(),
  }),
  pairingsNever: z.array(z.object({ background: z.string(), foreground: z.string(), why: z.string() })).max(3),
  questions: z.array(z.object({ question: z.string(), options: z.array(z.string()), defaultChoice: z.string(), evidence: z.array(z.string()) })).max(2),
  notCovered: z.array(z.string()),
  funFact: z.string(),
});
export type TextsOut = z.infer<typeof TextsSchema>;

/** Prüfvermerk pro Zitat: steht es wirklich so in den Texten? */
export interface QuoteCheck {
  stance: boolean;
  principles: boolean[];
}

export function measuredSummary(b: MeasuredBrand): string {
  const lines: string[] = [];
  lines.push(`Marke: ${b.name}`);
  lines.push("Farben (gemessen, Anteil an Fläche ohne Bilder / an Textzeichen):");
  for (const c of b.colors) lines.push(`- ${c.hex} (${c.name}): Fläche ${pct(c.surface)}, Text ${pct(c.text)}, Rollen: ${c.roles.join(", ")}`);
  lines.push(`Bilder bedecken ${pct(b.imageShare)} der Seite.`);
  for (const f of b.fonts) lines.push(`Schrift ${f.role}: ${f.family} (${f.weights.join("/")})${f.loaded ? "" : ", keine Webfont geladen"}${f.alias ? `, im CSS als ${f.alias}` : ""}`);
  if (b.title) {
    const t = b.title;
    lines.push(
      `Überschriften: ${t.family} ${t.weight}, H1 ${t.sizePx}px bei ${t.bodyPx}px Fließtext, Schreibweise ${t.case}, Zeilenabstand ${t.leading}, Ausrichtung ${t.align}.` +
        (t.accentSample ? ` Hervorhebung im Titel: „${t.accentSample.text}“ ${t.accentSample.how}.` : ""),
    );
    lines.push(`Beispiele: ${t.samples.map((s) => `„${s}“`).join(", ")}`);
  }
  if (b.button) lines.push(`Buttons: ${b.button.bg}, Radius ${b.button.radius}`);
  if (b.shapes?.length) lines.push(`Formen großer Flächen und Bilder (gemessen, Anteil der Fläche): ${b.shapes.map((x) => `${x.kind} ${pct(x.share)} (z. B. ${x.sample})`).join("; ")}`);
  else lines.push("Formen: nicht gemessen.");
  return lines.join("\n");
}

function pct(x: number) {
  return `${Math.round(x * 100)} %`;
}

export function lookMessages(input: {
  brand: MeasuredBrand;
  screenshot: string | null;
  images: { dataUrl: string; img: DsImage }[];
  logos: { dataUrl: string; note: string }[];
}): ChatMessage[] {
  const content: ContentPart[] = [];
  content.push({
    type: "text",
    text: [
      "Du bist Art Director und liest eine Marke aus ihrem Material. Schreib auf Deutsch, knapp und konkret.",
      "Gemessen hat der Code schon:",
      measuredSummary(input.brand),
      "",
      "Aufgaben:",
      "1. logo: Welches der Logo-Bilder (Index ab 0) ist das Hauptlogo? null, wenn keins wie ein Logo aussieht. Beschreib es in einem Satz.",
      "2. colorNames: Gib jeder gemessenen Farbe (Hexwert genau so) einen kurzen, sprechenden Namen, wie ihn die Marke nennen würde (z. B. „Waldgrün“, „Kioskgelb“). Keine neuen Farben.",
      "3. imageWorlds: 1 bis 4 Bildwelten. Was ist zu sehen, wie ist es fotografiert oder gezeichnet (Licht, Nähe, Farbe, Stimmung), wann passt sie (when), was gibt es nie (never). prompt: ein kurzer englischer Satz für ein Bildmodell, ohne Marken- oder Personennamen. images: Indizes der Beispielbilder. weight: wie zentral (always/mostly/sometimes/rarely).",
      "4. elements: wiederkehrende Formen oder Zeichen (z. B. abgerundete Ecke, Marker-Strich, Pille). Nur was du wirklich mehrfach siehst. Ecken und Rundungen nur passend zu den gemessenen Formen oben.",
      "5. title: Wie wirken die Überschriften? size: Größe im Verhältnis zur Fläche in einem Satz. decoration: wie oft Deko am Titel. accentHow: wie Wörter hervorgehoben werden (oder „keine Hervorhebung“). wording: wie Überschriften formuliert sind (Länge, Ton).",
      "Gewichte: always, mostly, sometimes, rarely, never. „never“ nur, wenn es klar nicht zur Marke passt.",
    ].join("\n"),
  });
  if (input.screenshot) {
    content.push({ type: "text", text: "Bildschirmfoto der Startseite (1440 × 900):" });
    content.push({ type: "image_url", image_url: { url: input.screenshot } });
  }
  input.images.forEach((x, i) => {
    content.push({ type: "text", text: `Bild ${i} (${x.img.from === "upload" ? "vom Nutzer hochgeladen" : "von der Website"}${x.img.alt ? `, Alt-Text: ${x.img.alt}` : ""}):` });
    content.push({ type: "image_url", image_url: { url: x.dataUrl } });
  });
  input.logos.forEach((x, i) => {
    content.push({ type: "text", text: `Logo-Bild ${i} (${x.note}):` });
    content.push({ type: "image_url", image_url: { url: x.dataUrl } });
  });
  return [{ role: "user", content }];
}

export function textsMessages(input: { brand: MeasuredBrand; look: LookOut | null; measure: SiteMeasure }): ChatMessage[] {
  const pages = [
    { url: input.measure.finalUrl, title: input.measure.title, text: input.measure.mainText },
    ...input.measure.aboutPages,
  ];
  const sources = pages.map((p, i) => `### Quelle ${i + 1}: ${p.title} (${p.url})\n${p.text.slice(0, i === 0 ? 6000 : 5000)}`).join("\n\n");
  const seen = input.look
    ? [
        `Bildwelten: ${input.look.imageWorlds.map((w) => `${w.name} (${w.look})`).join("; ")}`,
        `Elemente: ${input.look.elements.map((e) => e.name).join(", ") || "keine"}`,
        `Titel: ${input.look.title.size}; Hervorhebung: ${input.look.title.accentHow}`,
      ].join("\n")
    : "";
  return [
    {
      role: "system",
      content: [
        "Du liest die Essenz einer Marke aus ihren eigenen Texten und aus dem, was gemessen und gesehen wurde. Schreib auf Deutsch, klar und ohne Marketing-Floskeln.",
        "Regeln:",
        "- Jede Aussage über Haltung und Prinzipien braucht ein wörtliches Zitat aus den Quellen (quote, exakt kopiert, höchstens 200 Zeichen). Ohne passendes Zitat: quote leer lassen und confidence low.",
        "- stance (Haltung): ein, zwei Sätze, wofür die Marke steht und was daraus für Gestaltung folgt. meaning: ein englischer Satz für ein Bildmodell. Nur wenn die Texte es hergeben, sonst null.",
        "- principles: 3 bis 5. Jedes Prinzip nennt in visibleAs mindestens eine SICHTBARE Gestaltungsentscheidung aus dem Gemessenen oder Gesehenen (Farbe, Fläche, Schrift, Titel, Bild, Form). Ein Prinzip ohne sichtbare Entscheidung ist wertlos. why: warum, aus Sicht der Marke.",
        "- voice: address = genau ein Wort: du, Sie, ihr oder you (englische Texte); alles Weitere zur Ansprache gehört in houseMove. Ton (3 bis 5 Wörter), was der Ton nie ist, ein typischer Satzbau (houseMove), Gruß oder Schlussformel falls sichtbar, sample: ein kurzes wörtliches Beispiel aus den Texten.",
        "- pairingsNever: höchstens 3 Farbkombinationen (Hexwerte aus der Messung), die erkennbar nicht zur Marke passen, z. B. weil sie zu wenig Kontrast haben oder nie vorkommen. why: kurz.",
        "- questions: höchstens 2 echte Unklarheiten, die nur ein Mensch der Marke beantworten kann, mit Belegen und 2 bis 3 Antworten.",
        "- notCovered: was sich aus diesem Material NICHT sagen lässt (z. B. Druckfarben, Print-Regeln).",
        "- funFact: eine überraschende, konkrete Beobachtung in einem Satz, z. B. ein Anteil aus der Messung.",
        "- Formen (rund, eckig, Ecken, Pillen) beschreibst du nur so, wie sie unter „Formen“ gemessen sind. Steht dort nichts oder nur wenig, mach keine Formaussage in Haltung und Prinzipien. Eine einzelne Button-Form ist keine Formsprache der Marke.",
      ].join("\n"),
    },
    {
      role: "user",
      content: [`## Gemessen\n${measuredSummary(input.brand)}`, seen ? `## Gesehen\n${seen}` : "", `## Texte\n${sources}`].filter(Boolean).join("\n\n"),
    },
  ];
}

export async function readLook(llm: LlmProvider, input: Parameters<typeof lookMessages>[0]): Promise<LookOut> {
  return llm.json({ role: "vision", messages: lookMessages(input), schema: LookSchema, schemaName: "brand_look" });
}

export async function readTexts(llm: LlmProvider, input: Parameters<typeof textsMessages>[0]): Promise<{ texts: TextsOut; checks: QuoteCheck }> {
  const texts = await llm.json({ role: "planner", messages: textsMessages(input), schema: TextsSchema, schemaName: "brand_texts" });
  return { texts, checks: checkQuotes(texts, input.measure) };
}

function norm(s: string) {
  return s
    .toLowerCase()
    .replace(/[„“”"'‚‘’«»]/g, "")
    .replace(/[–—-]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

/** Steht das Zitat (normalisiert) in einer der gelesenen Seiten? Kurze Zitate zählen nicht. */
export function quoteFound(quote: string, measure: SiteMeasure): boolean {
  const q = norm(quote).replace(/^\.\.\.|\.\.\.$|…/g, "").trim();
  if (q.length < 12) return false;
  const hay = norm([measure.mainText, ...measure.aboutPages.map((p) => p.text)].join("\n"));
  if (hay.includes(q)) return true;
  // erlaubte Auslassung in der Mitte („…“): beide Teile müssen vorkommen
  const parts = norm(quote).split(/…|\.\.\./).map((p) => p.trim()).filter((p) => p.length >= 12);
  return parts.length > 1 && parts.every((p) => hay.includes(p));
}

export function checkQuotes(t: TextsOut, measure: SiteMeasure): QuoteCheck {
  return {
    stance: t.stance ? quoteFound(t.stance.quote, measure) : false,
    principles: t.principles.map((p) => quoteFound(p.quote, measure)),
  };
}

// --- Testbetrieb ohne FAL_KEY ------------------------------------------------

export function mockLook(b: MeasuredBrand, images: DsImage[], logoCount: number): LookOut {
  return {
    logo: { index: logoCount ? 0 : null, description: logoCount ? "Logo aus dem Seitenkopf" : "kein Logo gefunden" },
    colorNames: b.colors.map((c) => ({ hex: c.hex, name: c.name })),
    imageWorlds: [
      {
        name: images.length ? "Fotos von der Website" : "Noch offen",
        kind: "photo",
        weight: "mostly",
        look: images.length ? "Testbetrieb: Bildwelt wird mit echtem Modell beschrieben." : "Keine Bilder gefunden.",
        when: ["Website"],
        never: [],
        prompt: "documentary photo, natural light",
        images: images.map((_, i) => i).slice(0, 3),
      },
    ],
    elements: b.button?.radius && parseFloat(b.button.radius) > 20 ? [{ name: "Pillenform", kind: "shape", description: `Buttons mit Radius ${b.button.radius}`, weight: "mostly" }] : [],
    title: {
      size: b.title ? `H1 etwa ${Math.round(b.title.sizePx / b.title.bodyPx)}-mal so groß wie der Fließtext` : "unbekannt",
      decoration: "rarely",
      accentHow: b.title?.accentSample ? `„${b.title.accentSample.text}“ ${b.title.accentSample.how}` : "keine Hervorhebung",
      accentWeight: b.title?.accentSample ? "sometimes" : "rarely",
      wording: "Testbetrieb",
    },
  };
}

export function mockTexts(b: MeasuredBrand, measure: SiteMeasure): TextsOut {
  const text = [measure.mainText, ...measure.aboutPages.map((p) => p.text)].join("\n");
  const sentence = text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).find((s) => s.length > 40 && s.length < 200) ?? "";
  const surface = b.colors.find((c) => c.roles.includes("Fläche"));
  const du = /\b(du|dich|dein|euch|ihr)\b/i.test(text);
  return {
    stance: sentence ? { statement: sentence, meaning: "Testbetrieb", quote: sentence, source: measure.aboutPages[0]?.title ?? measure.title, feels: [], neverFeels: [], confidence: "low" } : null,
    principles: [
      {
        name: surface ? `${surface.name} als Fläche` : "Ruhige Flächen",
        visibleAs: [surface ? `${surface.name} auf ${Math.round(surface.surface * 100)} % der Fläche` : "viel Weißraum"],
        why: "Testbetrieb: Begründung kommt vom echten Modell.",
        quote: "",
        weight: "mostly",
        confidence: "low",
      },
    ],
    voice: { address: du ? "du" : "Sie", tone: ["Testbetrieb"], toneNot: [], houseMove: "", signoff: "", sample: sentence.slice(0, 120) },
    pairingsNever: [],
    questions: [],
    notCovered: ["Druckfarben (CMYK, Pantone): auf einer Website nicht messbar"],
    funFact: surface ? `${b.name} nutzt ${surface.name} auf ${Math.round(surface.surface * 100)} % der Fläche.` : `${b.name} setzt auf ${b.fonts[0]?.family ?? "eine Schrift"}.`,
  };
}
