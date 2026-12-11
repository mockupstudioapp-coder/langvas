import type { Design, Layer, Page } from "@/contract/design";

/**
 * Papiergrößen für das Plakat. Die Skills bauen A4; A3 und A2 haben dasselbe
 * Seitenverhältnis (√2), also wird die fertige Vorlage nur hochskaliert.
 * Der Beschnitt bleibt 3 mm, er wächst nicht mit dem Papier.
 */
export type Paper = "A4" | "A3" | "A2";

export const PAPER_FACTOR: Record<Paper, number> = { A4: 1, A3: Math.SQRT2, A2: 2 };
export const PAPER_MM: Record<Paper, [number, number]> = { A4: [210, 297], A3: [297, 420], A2: [420, 594] };

/** Ein Plakat (pt-Seite) auf eine andere Papiergröße bringen; Story-Seiten bleiben unberührt. */
export function scalePosterPage(page: Page, paper: Paper): Page {
  const f = PAPER_FACTOR[paper];
  if (page.unit !== "pt" || page.format !== "poster-a4" || f === 1) return page;
  const W = page.width, H = page.height;
  const W2 = W * f, H2 = H * f;
  // Kanten im Beschnitt oder außerhalb bleiben relativ zum Rand, alles dazwischen skaliert mit.
  const edge = (v: number, size: number, size2: number) => (v <= 0 ? v : v >= size ? size2 + (v - size) : v * f);
  const layers = page.layers.map((l): Layer => {
    const x = edge(l.x, W, W2), y = edge(l.y, H, H2);
    const r = edge(l.x + l.w, W, W2), b = edge(l.y + l.h, H, H2);
    const geo = { x, y, w: Math.max(1, r - x), h: Math.max(1, b - y) };
    if (l.type === "text") {
      return { ...l, ...geo, style: { ...l.style, size: l.style.size * f, paddingX: l.style.paddingX * f, paddingY: l.style.paddingY * f, radius: l.style.radius * f } };
    }
    if (l.type === "shape") return { ...l, ...geo, strokeWidth: l.strokeWidth * f, radius: l.radius * f };
    return { ...l, ...geo };
  });
  const s = page.safeZone;
  return {
    ...page,
    name: page.name.replace(/\bA[2-4]\b/, paper),
    width: W2,
    height: H2,
    ...(s ? { safeZone: { top: s.top * f, right: s.right * f, bottom: s.bottom * f, left: s.left * f } } : {}),
    layers,
  };
}

export function withPaper(design: Design, paper: Paper | null | undefined): Design {
  if (!paper || paper === "A4") return design;
  return { ...design, pages: design.pages.map((p) => scalePosterPage(p, paper)) };
}

/** Welche Papiergröße eine Plakatseite hat (über die Breite, auf 5 mm genau). */
export function paperOf(page: Pick<Page, "unit" | "width" | "format">): Paper | null {
  if (page.unit !== "pt" || page.format !== "poster-a4") return null;
  const mm = (page.width * 25.4) / 72;
  return (Object.keys(PAPER_MM) as Paper[]).find((p) => Math.abs(PAPER_MM[p][0] - mm) < 5) ?? null;
}
