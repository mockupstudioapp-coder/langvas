/**
 * Freie Headline-Schriften für den Modus ohne Design System. Die Art Direction wählt
 * eine davon passend zum Anlass, Nano Banana malt die Headline in diesem Look, und
 * Langvas setzt sie danach als echten Text in genau dieser Schrift. Fließtext bleibt Inter.
 * Jede Schrift liegt als ein statischer Schnitt in public/fonts (OFL) und ist in
 * globals.css für jedes Gewicht registriert.
 */
export const FREE_FONTS = [
  { id: "inter-display", family: "Inter Display", weight: 900, look: "a neutral, modern grotesque sans-serif in black weight", label: "Inter Display: neutral, modern" },
  { id: "oswald", family: "Oswald", weight: 700, look: "a bold, condensed sans-serif", label: "Oswald: schmal und kräftig" },
  { id: "archivo-black", family: "Archivo Black", weight: 400, look: "a heavy, wide grotesque sans-serif", label: "Archivo Black: breit und laut" },
  { id: "space-grotesk", family: "Space Grotesk", weight: 700, look: "a contemporary grotesque with geometric, slightly quirky letters", label: "Space Grotesk: zeitgemäß, technisch" },
  { id: "fraunces", family: "Fraunces", weight: 900, look: "a warm, soft display serif with chunky, friendly letters", label: "Fraunces: warme Serifenschrift" },
  { id: "playfair", family: "Playfair Display", weight: 900, look: "an elegant high-contrast serif", label: "Playfair Display: elegante Serifenschrift" },
] as const;

export type FreeFont = (typeof FREE_FONTS)[number];
export type FreeFontId = FreeFont["id"];
export const FREE_FONT_IDS = FREE_FONTS.map((f) => f.id) as [FreeFontId, ...FreeFontId[]];

export function freeFont(id: string | null | undefined): FreeFont | null {
  return FREE_FONTS.find((f) => f.id === id) ?? null;
}
