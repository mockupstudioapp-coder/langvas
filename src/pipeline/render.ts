import type { Design, Measurements, TextMeasure } from "@/contract/design";

/**
 * Renderer für die Pipeline: misst Texte und macht Screenshots für den Judge.
 * - browserRenderer: Headless Chrome auf /render, exakt die Engine des Editors.
 * - estimateRenderer: grobe Schätzung ohne Browser (Tests, Notbetrieb).
 */
export interface Renderer {
  name: string;
  measure(design: Design): Promise<Measurements>;
  screenshot?(design: Design, pageId: string): Promise<string>;
  close?(): Promise<void>;
}

export const estimateRenderer: Renderer = {
  name: "estimate",
  async measure(design) {
    const out: Measurements = {};
    for (const page of design.pages) {
      out[page.id] = {};
      for (const l of page.layers) {
        if (l.type !== "text" || l.hidden) continue;
        const raw = l.override ?? design.content[l.contentRef]?.value ?? "";
        const s = l.style;
        const text = s.uppercase ? raw.toUpperCase() : raw;
        const charW = s.size * (s.font === "display" ? 0.6 : 0.54) * (s.uppercase ? 1.12 : 1) + s.letterSpacing * s.size;
        const boxW = l.w - 2 * s.paddingX;
        // Wörter, an weichen Trennstrichen zusätzlich teilbar
        const words = text.split(/\s+/).flatMap((w) => {
          const parts = w.split("­");
          return parts.map((p, i) => (i < parts.length - 1 ? p + "-" : p));
        });
        const lines: number[] = [];
        let cur = 0;
        for (const w of words) {
          const ww = w.length * charW;
          const add = cur === 0 ? ww : cur + charW + ww;
          if (cur > 0 && add > boxW) { lines.push(cur); cur = ww; } else cur = add;
        }
        if (cur > 0) lines.push(cur);
        const contentW = Math.max(boxW, ...lines);
        const contentH = lines.length * s.size * s.lineHeight;
        const boxH = l.h - 2 * s.paddingY;
        const inkW = Math.max(...lines, 0);
        const m: TextMeasure = {
          contentW, contentH, boxW, boxH,
          ink: { x: l.x + s.paddingX, y: l.y + s.paddingY + (s.verticalAlign === "bottom" ? Math.max(0, boxH - contentH) : 0), w: inkW, h: contentH },
        };
        out[page.id][l.id] = m;
      }
    }
    return out;
  },
};

/** Headless Chrome gegen die eigene App (/render). Lokal Chrome, auf Vercel @sparticuz/chromium. */
export async function browserRenderer(origin: string): Promise<Renderer> {
  const { launchBrowser } = await import("@/design-space/export/browser");
  const browser = await launchBrowser();
  const open = async (design: Design, pageId: string) => {
    const tab = await browser.newPage();
    const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
    if (bypass) await tab.setExtraHTTPHeaders({ "x-vercel-protection-bypass": bypass });
    await tab.evaluateOnNewDocument((input) => {
      (window as unknown as { __LANGVAS__: unknown }).__LANGVAS__ = input;
    }, { design, pageId });
    const page = design.pages.find((p) => p.id === pageId)!;
    const scale = page.unit === "pt" ? 96 / 72 : 1;
    await tab.setViewport({ width: Math.ceil((page.width + 2 * page.bleed) * scale), height: Math.ceil((page.height + 2 * page.bleed) * scale) });
    await tab.goto(`${origin}/render`, { waitUntil: "networkidle0", timeout: 30_000 });
    await tab.waitForFunction("window.__LANGVAS_READY__ === true || !!window.__LANGVAS_ERROR__", { timeout: 20_000 });
    return tab;
  };
  return {
    name: "browser",
    async measure(design) {
      const out: Measurements = {};
      for (const p of design.pages) {
        const tab = await open(design, p.id);
        out[p.id] = (await tab.evaluate("window.__LANGVAS_MEASURE__()")) as Record<string, TextMeasure>;
        await tab.close();
      }
      return out;
    },
    async screenshot(design, pageId) {
      const tab = await open(design, pageId);
      const b64 = await tab.screenshot({ type: "jpeg", quality: 80, encoding: "base64" });
      await tab.close();
      return `data:image/jpeg;base64,${b64}`;
    },
    async close() {
      await browser.close();
    },
  };
}
