import { z } from "zod";
import type { SlotId } from "@/design-system/skills";
import type { ChatMessage } from "@/pipeline/providers";
import { BoxSchema, type Box } from "./geometry";
import { imageText, SLOT_ORDER } from "./prompt";

/**
 * Mapping: Wo steht was im Bild? Die Vision-KI liefert pro Textblock eine Box, dazu
 * Ausrichtung, Farbe, Gewicht und ob die Schrift schlicht oder gestaltet ist.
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

/**
 * Eine Endprüfung des Bilds statt mehrerer: Reste vom Wegmalen, Bildfehler und schwacher
 * Kontrast im Motiv in einem Blick. Was sie findet, bessert Nano Banana einmal in einer
 * Maske nach; danach geht es weiter, ohne zweite Runde.
 */
const FindingSchema = z.object({
  label: z.string().describe("Kurz auf Deutsch für den Bericht, z. B. 'Buchstabenrest unten links'"),
  boxes: z.array(BoxSchema).min(1).max(8).describe("Eine enge Box (0–1000) pro betroffener Stelle"),
});

export const ImageCheckSchema = z.object({
  leftovers: z.array(FindingSchema).max(6).describe("Reste von Text: Buchstaben, Ziffern, Geisterbilder davon, leere Buttons oder Kästen, in denen Text stand. Leer, wenn nichts davon zu sehen ist."),
  artifacts: z.array(FindingSchema).max(4).describe("Sichtbare Bildfehler: Flecken, verschmierte Stellen, Brüche oder verzerrte Formen im Motiv. Leer, wenn keine."),
  weak: MotifCheckSchema.shape.weak,
});
export type ImageCheck = z.infer<typeof ImageCheckSchema>;

export function imageCheckMessages(imageUrl: string, colors: string, rules: string): ChatMessage[] {
  return [
    {
      role: "system",
      content: [
        "Du prüfst einen Plakat-Hintergrund, aus dem alle Texte entfernt wurden. Später kommen echte Texte darauf. Drei Fragen, eine Antwort:",
        "1. Reste: Ist irgendwo noch Text, ein Buchstabe, eine Ziffer, ein Geisterbild davon oder ein leerer Button? Eine bewusst ruhige, leere Fläche ist kein Fehler.",
        "2. Bildfehler: Flecken, verschmierte Stellen, Brüche oder verzerrte Formen im Motiv?",
        "3. Kontrast im Motiv: Wichtige Details, die man aus normaler Entfernung kaum erkennt, weil sie sich farblich fast nicht von ihrem Untergrund abheben (hell auf hell, dunkel auf dunkel), z. B. Augen, Nasen, Sterne, Symbole.",
        "Melde nur, was ein Betrachter wirklich bemerken oder vermissen würde. Gewollt und kein Fehler: feine Linien einer Strichzeichnung, zarte Flächen, Verläufe, Schatten, Papier- und Hintergrundtexturen.",
        `Schlage für jeden Kontrast-Fund eine neue Farbe vor, die sich klar abhebt. Bevorzugt eine dieser Farben: ${colors}.${rules ? ` Regeln: ${rules}` : ""}`,
        "Ist alles in Ordnung: drei leere Listen.",
      ].join(" "),
    },
    { role: "user", content: [{ type: "image_url", image_url: { url: imageUrl } }] },
  ];
}

/** Aus SVG gelesene Textelemente (Boxen schon in 0–1000). */
