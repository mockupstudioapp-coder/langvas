import type { Page } from "@/contract/design";

/** Darstellungshöhe je Format im Editor bei 100 % (in CSS-Pixeln). */
export const BASE_HEIGHT: Record<Page["format"], number> = { "poster-a4": 520, "story-9x16": 460 };

/** Maßstab Seiteneinheit → CSS-Pixel im Editor. Die Abnahme misst mit demselben Maßstab. */
export function pageScale(page: Page, zoom: number) {
  return (zoom * BASE_HEIGHT[page.format]) / page.height;
}
