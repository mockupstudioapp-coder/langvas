import { z } from "zod";
import type { BrandKit } from "@/contract/brand-kit";
import type { Page } from "@/contract/design";
import type { SlotId } from "@/design-system/skills";
import { kitSummary } from "@/pipeline/prompts";
import type { ChatMessage } from "@/pipeline/providers";
import type { Route } from "@/pipeline/types";

/**
 * Art Direction und Bild-Prompt. Das Bildmodell bekommt einen festen, vorhersagbaren
 * Rahmen (Format, Farben, Schriften, Ränder, Logo-Platz, exakte Texte) und eine kreative
 * Idee vom Art Director. Die Texte im Bild sind nur Layout-Vorlage: Am Ende setzt
 * Langvas echten Text aus dem Briefing an dieselbe Stelle.
 */

export const ArtSchema = z.object({
  concept: z.string().describe("Die Idee in einem Satz, deutsch"),
  scene: z.string().describe("Bildmotiv konkret beschrieben, englisch, 2–3 Sätze"),
  style: z.string().describe("Bildstil, englisch, z. B. 'layered paper-cut illustration with soft shadows'"),
  palette: z.string().describe("Welche DS-Farbe wo, englisch, mit Hex"),
  layout: z.object({
    headline: z.enum(["top", "middle", "bottom"]),
    details: z.enum(["top", "middle", "bottom"]),
    align: z.enum(["left", "center"]),
    logoCorner: z.enum(["top-left", "top-right", "bottom-left", "bottom-right"]),
  }),
  why: z.string().describe("Warum das zur Marke und zum Anlass passt, 1–2 Sätze, deutsch"),
});
export type ArtDirection = z.infer<typeof ArtSchema>;

export function artMessages(briefing: string, route: Route, kit: BrandKit, format: Page["format"]): ChatMessage[] {
  return [
    {
      role: "system",
      content: [
        "Du bist Art Director in einem sehr guten Designstudio. Du entwickelst die Bildidee für ein gedrucktes Event-Plakat (oder eine Instagram-Story).",
        "Ein Bildmodell malt danach das komplette Plakat. Deine Idee muss deshalb konkret und malbar sein: Motiv, Stil, Licht, Komposition.",
        "Ziel: hochwertig, stimmungsvoll, passend zum Anlass. Kein Clipart, kein Stockfoto-Look, keine generische Vorlage.",
        "Halte dich an das Design System: Farben, Charakter und Regeln. Ohne Design System: zurückhaltend und elegant.",
        "Keine Personen mit erkennbaren Gesichtern, keine fremden Marken oder Logos.",
        "Lass Platz für die Texte: Headline groß, ein ruhiger Bereich für Datum, Ort und Anmeldung, eine freie Ecke für das Logo.",
        "",
        kitSummary(kit),
      ].join("\n"),
    },
    {
      role: "user",
      content: `Format: ${format === "story-9x16" ? "Instagram Story 9:16" : "Plakat A4 hoch, Druck"}\nAnlass: ${route.occasion}\nWünsche: ${route.wishes.join("; ") || "keine"}\n\nBriefing:\n${briefing}`,
    },
  ];
}

const SLOT_ROLE: Record<SlotId, string> = {
  eyebrow: "sender line, small, uppercase, letter-spaced",
  headline: "headline, very large and dominant",
  date: "date and time, prominent",
  place: "place",
  program: "program line, medium size",
  cta: "registration call to action, inside a pill-shaped button",
  contact: "contact line, small",
};

export const SLOT_ORDER: SlotId[] = ["eyebrow", "headline", "date", "place", "program", "cta", "contact"];

/** Headline ohne Trennmarken (| und weiche Trennstriche), Rest unverändert. */
export function imageText(slot: SlotId, text: string): string {
  const t = text.replaceAll("|", "").replaceAll("­", "").trim();
  return slot === "eyebrow" ? t.toUpperCase() : t;
}

export function posterPrompt(input: { art: ArtDirection; kit: BrandKit; route: Route; format: Page["format"]; slots: Partial<Record<SlotId, string>>; svg?: boolean }): string {
  const { art, kit, route, format, slots } = input;
  const story = format === "story-9x16";
  const colors = Object.entries(kit.colors).map(([k, v]) => `${k} ${v}`).join(", ");
  const blocks = SLOT_ORDER.filter((s) => slots[s]?.trim()).map((s) => `- ${SLOT_ROLE[s]}: «${imageText(s, slots[s]!)}»`);
  return [
    story
      ? "Design a finished, high-end Instagram story graphic (vertical 9:16) for an event."
      : "Design a finished, high-end printed event poster in portrait format (A4).",
    `Event: ${route.occasion}. Concept: ${art.concept}`,
    `Imagery: ${art.scene}`,
    `Style: ${art.style}. It must feel festive and premium, like a poster from a top design studio: not clip art, not a template, not stock.`,
    `Colors: ${art.palette}. Brand colors: ${colors}. Use them for all large areas and all text.`,
    `Typography: all text in a clean sans-serif typeface: "${kit.fonts.display.family}" in black weight for the headline, "${kit.fonts.body.family}" for all other text. Every text line is flat, straight and horizontal: no curved, rotated, 3D, outlined, glowing, shadowed or textured lettering, no script fonts.`,
    `Layout: headline in the ${art.layout.headline} part, details block in the ${art.layout.details} part, text aligned ${art.layout.align}. Keep a calm, empty area in the ${art.layout.logoCorner} corner, about 22% of the width, for a logo that is added later. Do not draw any logo, emblem, monogram, signature or brand mark.`,
    story
      ? "Margins: keep all text away from the top 14% and the bottom 15% (app interface) and at least 7% from the sides."
      : "Margins: keep all text at least 7% of the width away from every edge. The outer 2% are trimmed in print, so the background must run to the very edge.",
    "Render exactly these text blocks, each exactly once, spelled exactly as given (keep umlauts, dots and dashes):",
    ...blocks,
    "No other text of any kind: no extra words, numbers, years, hashtags, URLs, QR codes, captions or labels.",
    ...(input.svg
      ? ["Build it as a layered SVG: every text block is a real <text> element (not outlined paths) in its own group named after its role; background and imagery are separate groups."]
      : []),
    route.language === "en" ? "" : "The text is German.",
  ]
    .filter(Boolean)
    .join("\n");
}

/** Auftrag an Nano Banana 3, Text in der Maske zu entfernen. */
export const REMOVE_TEXT_PROMPT = [
  "Remove all text, letters, numbers and buttons inside the white masked areas.",
  "Rebuild the background there so it continues seamlessly: same colors, textures, illustration, light and grain.",
  "Do not add any new text, objects or shapes. Keep everything outside the mask exactly as it is.",
].join(" ");

export const DECOMPOSE_PROMPT =
  "Layer 0 is the complete background and imagery with every text, letter, number and button removed and cleanly filled. Put all text and buttons on the foreground layers.";
