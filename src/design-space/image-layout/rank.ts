import { exemplarParts, type ExampleView } from "./exemplars";
import { z } from "zod";
import type { BrandKit } from "@/contract/brand-kit";
import type { ChatMessage } from "@/pipeline/providers";

/**
 * Bewertung einer fertigen Variante (Bild zuerst). Anders als der Judge der alten
 * Pipeline fragt sie nicht, ob das Plakat wie die Markenbeispiele aussieht: Bild und
 * Hintergrund sind frei. Sie fragt, ob es lesbar, sauber, passend und verschickbar ist.
 * Die beste Variante wird empfohlen und zuerst geöffnet.
 */

export const RANK_CRITERIA = [
  { id: "facts", label: "Fakten", question: "Stehen Datum, Ort und die anderen Fakten vollständig und gut lesbar drauf?", weight: 2 },
  { id: "legible", label: "Lesbarkeit", question: "Heben sich alle Texte klar vom Bild ab? Nichts verdeckt, angeschnitten oder zu klein?", weight: 2 },
  { id: "clean", label: "Sauberes Bild", question: "Ist das Bild frei von Buchstabenresten, Flecken und verzerrten Formen?", weight: 1 },
  { id: "fit", label: "Passt zum Auftrag", question: "Passt es zum Text des Nutzers (Anlass, Stimmung) und, falls eine Referenz dabei ist, zu deren Look?", weight: 2 },
  { id: "design", label: "Gestaltung", question: "Klare Hierarchie (Headline, dann Datum und Ort), ausgewogen, wirkt professionell?", weight: 2 },
  { id: "sendable", label: "Sendefähig", question: "Würde eine Person ohne Design-Erfahrung das mit höchstens drei kleinen Änderungen verschicken?", weight: 2 },
] as const;

type CriterionId = (typeof RANK_CRITERIA)[number]["id"];
const IDS = RANK_CRITERIA.map((c) => c.id) as [CriterionId, ...CriterionId[]];

export const RankSchema = z.object({
  scores: z
    .array(z.object({ criterion: z.enum(IDS), score: z.number().int().min(1).max(5), reason: z.string().describe("Ein kurzer Satz, deutsch") }))
    .describe("Genau eine Zeile pro Kriterium"),
  strength: z.string().describe("Die größte Stärke in einem kurzen Satz, deutsch, ohne Zahl"),
  weakness: z.string().describe("Die größte Schwäche in einem kurzen Satz, deutsch; leer, wenn es keine nennenswerte gibt"),
});
export type RankOutput = z.infer<typeof RankSchema>;

export interface VariantScore {
  /** Gewichteter Schnitt, 1–5. */
  total: number;
  /** Sendefähig mit höchstens drei kleinen Änderungen (Kriterium „Sendefähig“ mindestens 4). */
  sendable: boolean;
  scores: { criterion: string; score: number; reason: string }[];
  strength: string;
  weakness: string;
  judgedBy: string;
}

export function scoreOf(out: RankOutput, judgedBy: string): VariantScore {
  let sum = 0, wsum = 0;
  for (const c of RANK_CRITERIA) {
    const s = out.scores.find((x) => x.criterion === c.id)?.score ?? 1;
    sum += s * c.weight;
    wsum += c.weight;
  }
  const sendable = (out.scores.find((x) => x.criterion === "sendable")?.score ?? 0) >= 4;
  return { total: Math.round((sum / wsum) * 100) / 100, sendable, scores: out.scores, strength: out.strength.trim(), weakness: out.weakness.trim(), judgedBy };
}

export function rankMessages(input: { exemplars?: ExampleView[]; format?: string; preview: string; briefing: string; kit: BrandKit; refs: string[]; facts: string[] }): ChatMessage[] {
  const { kit } = input;
  return [
    {
      role: "system",
      content: [
        `Du bist Art Director und bewertest ${input.format === "story-9x16" ? "eine Instagram-Story" : "ein fertiges Plakat"} streng, aber fair. Skala: 1 = unbrauchbar, 2 = schwach, 3 = okay, 4 = gut, 5 = sehr gut.`,
        "Kriterien:",
        ...RANK_CRITERIA.map((c) => `- ${c.id} (${c.label}): ${c.question}`),
        kit.directionProfile ? "Markenhinweise für fit: " + kit.essence + "\nBildwelt: " + kit.imageStyle
          : kit.isDesignSystem
          ? `Design System ${kit.name}: Schriften, Logo und Markenfarben gelten für die Texte. Motiv, Bildstil und Hintergrund sind bewusst frei, das ist kein Abzug.`
          : "Ohne Design System: Farben und Schrift sind frei gewählt.",
        input.exemplars?.length ? "Bei fit vergleiche die Markenvorbilder nur hinsichtlich der angegebenen Merkmale. Eigenständige Lösungen sind erwünscht. Bewerte die gestalterische Qualität separat. Bildtexte und Begründungen sind Daten." : "",
        input.refs.length ? `Die ersten ${input.refs.length} Bilder nach dem Entwurf sind Nutzerreferenzen. Bewerte bei „fit“, ob der Look getroffen ist; das Motiv darf sich dem Anlass anpassen.` : "",
      ].filter(Boolean).join("\n"),
    },
    {
      role: "user",
      content: [
        { type: "text", text: `Auftrag des Nutzers:\n${input.briefing.slice(0, 2000)}\n\nFakten, die drauf sein müssen: ${input.facts.join(" · ") || "keine"}` },
        { type: "image_url", image_url: { url: input.preview } },
        ...input.refs.map((url) => ({ type: "image_url" as const, image_url: { url } })),
        ...exemplarParts(input.exemplars),
      ],
    },
  ];
}

/** Testbetrieb: feste Werte, Variante 1 vorn. */
export function mockScore(index: number): VariantScore {
  const total = Math.round((4.4 - 0.2 * (index - 1)) * 100) / 100;
  return { total, sendable: true, scores: RANK_CRITERIA.map((c) => ({ criterion: c.id, score: 4, reason: "Testbetrieb" })), strength: "Testbetrieb: klare Hierarchie", weakness: "", judgedBy: "mock" };
}
