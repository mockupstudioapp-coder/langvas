import { z } from "zod";
import type { SlotId } from "@/design-system/skills";
import type { ChatMessage } from "@/pipeline/providers";
import { BoxSchema, union, type Box } from "./geometry";
import { imageText, SLOT_ORDER } from "./prompt";

/**
 * Mapping: Wo steht was im Bild? Die Vision-KI liefert pro Textblock eine Box, dazu
 * Ausrichtung, Farbe, Gewicht und ob die Schrift schlicht oder gestaltet ist. Für den
 * SVG-Weg kommen die Boxen direkt aus den <text>-Elementen (siehe svg-dom.ts).
 */

export const MAP_SLOTS = ["eyebrow", "headline", "date", "place", "program", "cta", "contact", "other"] as const;
export type MapSlot = (typeof MAP_SLOTS)[number];

export const BlockSchema = z.object({
  slot: z.enum(MAP_SLOTS),
  text: z.string().describe("Text, wie er im Bild steht"),
  box: BoxSchema.describe("Eng um die sichtbaren Buchstaben aller Zeilen dieses Blocks"),
  lines: z.number().int().min(1),
  align: z.enum(["left", "center", "right"]),
  color: z.string().describe("Textfarbe als #RRGGBB"),
  weight: z.enum(["regular", "medium", "bold", "black"]),
  uppercase: z.boolean(),
  style: z.enum(["plain", "decorative"]).describe("plain = flache, waagerechte Schrift ohne Effekte (Grotesk oder Serifenschrift); decorative = Schreibschrift, verziert, 3D, gebogen, Effekte, Textur"),
  pill: z.object({ box: BoxSchema, color: z.string().describe("#RRGGBB") }).nullable().describe("Button, Pille oder Fläche direkt hinter diesem Text, sonst null"),
});
export type Block = z.infer<typeof BlockSchema>;

export const MappingSchema = z.object({
  blocks: z.array(BlockSchema),
  logoArea: BoxSchema.nullable().describe("Ruhige freie Fläche für ein Logo, sonst null"),
});
export type Mapping = z.infer<typeof MappingSchema>;

export function mappingMessages(imageUrl: string, width: number, height: number, slots: Partial<Record<SlotId, string>>): ChatMessage[] {
  const expected = SLOT_ORDER.filter((s) => slots[s]?.trim()).map((s) => `- ${s}: «${imageText(s, slots[s]!)}»`);
  return [
    {
      role: "system",
      content: [
        "Du vermisst Text in einem Plakatbild für ein Layout-Programm. Genauigkeit ist wichtiger als alles andere.",
        "Boxen: oben, links, unten, rechts auf einer Skala von 0 bis 1000 relativ zu Bildhöhe und Bildbreite.",
        "Jede Box liegt eng um die sichtbaren Buchstaben (Tinte) eines Blocks, über alle seine Zeilen. Kein Rand, keine Hintergrundfläche.",
        "Ordne jeden sichtbaren Textblock einem erwarteten Slot zu. Text, der zu keinem Slot passt (auch einzelne Zeichen, Jahreszahlen, Logos mit Schrift), bekommt slot = other.",
        "Steht ein Slot auf mehreren Zeilen, ist das ein Block mit lines > 1. Fehlt ein Slot im Bild, lass ihn weg.",
        "pill: nur wenn der Text auf einem Button, einer Pille oder einer abgesetzten Fläche steht. Dann die Box dieser Fläche und ihre Farbe.",
        "logoArea: eine ruhige freie Fläche, in die ein kleines Logo passt, möglichst in einer Ecke.",
      ].join("\n"),
    },
    {
      role: "user",
      content: [
        { type: "text", text: `Bildgröße: ${width} × ${height} Pixel.\nErwartete Textblöcke:\n${expected.join("\n")}` },
        { type: "image_url", image_url: { url: imageUrl } },
      ],
    },
  ];
}

export const PlateCheckSchema = z.object({
  clean: z.boolean().describe("true, wenn nirgends Text, Buchstaben, Ziffern oder Reste davon zu sehen sind"),
  leftovers: z.array(z.string()).describe("Was noch an Text oder Buchstabenresten zu sehen ist, mit Lage"),
  artifacts: z.array(z.string()).describe("Sichtbare Fehler: Flecken, verschmierte Stellen, leere Kästen, Brüche im Motiv"),
});
export type PlateCheck = z.infer<typeof PlateCheckSchema>;

export function plateCheckMessages(imageUrl: string): ChatMessage[] {
  return [
    {
      role: "system",
      content:
        "Du prüfst einen Plakat-Hintergrund, aus dem alle Texte entfernt wurden. Sieh genau hin: Ist irgendwo noch Text, ein Buchstabe, eine Ziffer oder ein Geisterbild davon? Gibt es Flecken, verschmierte Flächen, leere Buttons oder Brüche im Motiv? Eine bewusst leere Fläche ist kein Fehler.",
    },
    { role: "user", content: [{ type: "image_url", image_url: { url: imageUrl } }] },
  ];
}

export const MotifCheckSchema = z.object({
  weak: z
    .array(
      z.object({
        label: z.string().describe("Kurz auf Deutsch für den Bericht, z. B. 'Möhrennasen auf weißen Köpfen'"),
        detail: z.string().describe("Welches Detail, auf Englisch, z. B. 'the carrot noses of the snowmen'"),
        on: z.string().describe("Worauf es sitzt, auf Englisch, z. B. 'the white snowman heads'"),
        boxes: z.array(BoxSchema).min(1).max(12).describe("Eine enge Box (0–1000) pro betroffener Stelle, z. B. pro Nase"),
        color: z.string().describe("Neue Farbe als #RRGGBB, die sich klar abhebt und zur Marke passt"),
      }),
    )
    .max(4)
    .describe("Wichtige Motiv-Details, die sich kaum von ihrem Untergrund abheben. Leer, wenn alles gut zu sehen ist."),
});
export type MotifCheck = z.infer<typeof MotifCheckSchema>;

/** Vision prüft den textfreien Hintergrund auf Details, die im Untergrund verschwinden (z. B. Lime-Nasen auf weißen Köpfen). */
export function motifCheckMessages(imageUrl: string, colors: string, rules: string): ChatMessage[] {
  return [
    {
      role: "system",
      content: [
        "Du prüfst ein Plakat-Motiv auf Kontrast im Bild selbst (nicht auf Text, der ist entfernt).",
        "Finde wichtige Details, die man aus normaler Entfernung kaum erkennt, weil sie sich farblich fast nicht von dem abheben, worauf sie sitzen: hell auf hell (z. B. Lime oder Gelb auf Weiß), dunkel auf dunkel.",
        "Melde nur, was ein Betrachter vermissen würde (Augen, Nasen, Münder, Sterne, Ornamente, Symbole). Bewusst zarte Flächen, Verläufe, Schatten und Hintergrundtexturen sind kein Fehler. Wenn alles gut zu sehen ist: leere Liste.",
        `Schlage pro Fund eine neue Farbe vor, die sich klar abhebt. Bevorzugt eine dieser Farben: ${colors}.${rules ? ` Regeln: ${rules}` : ""}`,
      ].join(" "),
    },
    { role: "user", content: [{ type: "image_url", image_url: { url: imageUrl } }] },
  ];
}

/** Aus SVG gelesene Textelemente (Boxen schon in 0–1000). */
export interface SvgText {
  text: string;
  box: Box;
  color: string;
  weight: number;
  anchor: "start" | "middle" | "end";
  /** Form direkt hinter dem Text (Button), aus dem Hintergrund entfernt. */
  pill?: { box: Box; color: string } | null;
}

const norm = (s: string) => s.toLowerCase().replaceAll("­", "").replace(/[^\p{L}\p{N}]+/gu, "");

/** Ähnlichkeit zweier Texte über Buchstabenpaare (Dice, 0–1). */
export function textSimilarity(a: string, b: string): number {
  const x = norm(a), y = norm(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.includes(y) || y.includes(x)) return Math.min(x.length, y.length) / Math.max(x.length, y.length) * 0.5 + 0.5;
  const pairs = (s: string) => {
    const m = new Map<string, number>();
    for (let i = 0; i < s.length - 1; i++) m.set(s.slice(i, i + 2), (m.get(s.slice(i, i + 2)) ?? 0) + 1);
    return m;
  };
  const px = pairs(x), py = pairs(y);
  let hit = 0;
  for (const [k, n] of px) hit += Math.min(n, py.get(k) ?? 0);
  return (2 * hit) / (x.length - 1 + y.length - 1);
}

/**
 * SVG-Texte den Slots zuordnen. Ein Slot kann aus mehreren Elementen bestehen (eine
 * Zeile pro <text>): Dann zählt, ob der Slottext die Zeile enthält.
 */
export function mapSvgTexts(texts: SvgText[], slots: Partial<Record<SlotId, string>>): Mapping {
  const wanted = SLOT_ORDER.filter((s) => slots[s]?.trim()).map((s) => ({ slot: s, text: imageText(s, slots[s]!) }));
  const assigned = new Map<SlotId, SvgText[]>();
  const other: SvgText[] = [];
  for (const t of texts) {
    if (!norm(t.text)) continue;
    let best: { slot: SlotId; score: number } | null = null;
    for (const w of wanted) {
      const whole = textSimilarity(t.text, w.text);
      const part = norm(w.text).includes(norm(t.text)) && norm(t.text).length >= 3 ? 0.9 : 0;
      const score = Math.max(whole, part);
      if (score >= 0.6 && (!best || score > best.score)) best = { slot: w.slot, score };
    }
    if (best) assigned.set(best.slot, [...(assigned.get(best.slot) ?? []), t]);
    else other.push(t);
  }
  const block = (slot: MapSlot, parts: SvgText[]): Block => {
    const first = parts[0];
    return {
      slot,
      text: parts.map((p) => p.text).join(" "),
      box: union(parts.map((p) => p.box)),
      lines: parts.length,
      align: first.anchor === "middle" ? "center" : first.anchor === "end" ? "right" : "left",
      color: first.color,
      weight: first.weight >= 850 ? "black" : first.weight >= 650 ? "bold" : first.weight >= 500 ? "medium" : "regular",
      uppercase: first.text === first.text.toUpperCase() && /\p{L}/u.test(first.text),
      style: "plain",
      pill: parts.find((p) => p.pill)?.pill ?? null,
    };
  };
  return {
    blocks: [...[...assigned.entries()].map(([slot, parts]) => block(slot, parts)), ...other.map((o) => block("other", [o]))],
    logoArea: null,
  };
}
