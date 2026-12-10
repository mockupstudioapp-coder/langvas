import type { Page } from "../design/schema";
import type { TextMeasure } from "./lint";

/**
 * Misst alle Text-Ebenen einer gerenderten Seite. Läuft im Browser auf dem DOM des
 * PageRenderers, also mit exakt der Engine, die auch das PDF erzeugt.
 */
export function measurePage(pageEl: HTMLElement, page: Page, scale: number, bleed = 0): Record<string, TextMeasure> {
  const out: Record<string, TextMeasure> = {};
  const origin = pageEl.getBoundingClientRect();
  for (const layer of page.layers) {
    if (layer.type !== "text" || layer.hidden) continue;
    const inner = pageEl.querySelector<HTMLElement>(`[data-text-for="${CSS.escape(layer.id)}"]`);
    if (!inner) continue;
    const range = document.createRange();
    range.selectNodeContents(inner);
    const rects = Array.from(range.getClientRects()).filter((r) => r.width > 0 && r.height > 0);
    let ink: TextMeasure["ink"] = null;
    if (rects.length) {
      const l = Math.min(...rects.map((r) => r.left));
      const t = Math.min(...rects.map((r) => r.top));
      const r = Math.max(...rects.map((r) => r.right));
      const b = Math.max(...rects.map((r) => r.bottom));
      ink = {
        x: (l - origin.left) / scale - bleed,
        y: (t - origin.top) / scale - bleed,
        w: (r - l) / scale,
        h: (b - t) / scale,
      };
    }
    const padY = layer.style.paddingY;
    out[layer.id] = {
      contentW: inner.scrollWidth,
      contentH: inner.scrollHeight,
      boxW: inner.clientWidth,
      boxH: layer.h - 2 * padY,
      ink,
    };
  }
  return out;
}
