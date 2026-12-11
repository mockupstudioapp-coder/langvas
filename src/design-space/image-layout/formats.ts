import type { Design, Page } from "@/contract/design";

/** Formate, die sich aus einem fertigen Bild-Design ableiten lassen (Leiste „Format hinzufügen“). */
export const DERIVED_FORMATS: { format: Page["format"]; label: string; detail: string }[] = [
  { format: "story-9x16", label: "Instagram Story", detail: "9:16 · 1080 × 1920 px" },
];

/** Geschätzte Kosten und Dauer pro abgeleitetem Format (ein Bild in 2K plus Zerlegung). */
export const DERIVE_USD = 0.16;
export const DERIVE_MINUTES = 3;

/**
 * Seite eines abgeleiteten Formats in das laufende Design übernehmen. Texte sind über
 * `contentRef` geteilt: Was im Editor schon steht (auch eigene Änderungen), bleibt; nur
 * Inhalte, die es noch nicht gibt, kommen aus dem neuen Format dazu.
 */
export function addFormatPage(current: Design, derived: Design, format: Page["format"]): { design: Design; pageId: string } {
  const page = derived.pages.find((p) => p.format === format);
  if (!page) throw new Error("Das neue Format fehlt im Ergebnis.");
  const existing = current.pages.find((p) => p.format === format);
  if (existing) return { design: current, pageId: existing.id };
  const ids = new Set(current.pages.map((p) => p.id));
  let id = page.id;
  for (let n = 2; ids.has(id); n++) id = `${page.id}-${n}`;
  const content = { ...current.content };
  for (const [key, field] of Object.entries(derived.content)) if (!content[key]) content[key] = field;
  return { design: { ...current, content, pages: [...current.pages, { ...page, id }] }, pageId: id };
}
