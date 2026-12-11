import type { Browser, Page as Tab } from "puppeteer-core";
import { cssPxPerUnit, type Design, type TextMeasure } from "@/contract/design";

/**
 * Öffnet /render in Headless Chrome mit dem Design-JSON. Dieselbe Seite nutzen Export,
 * Export-Prüfung und Pipeline (Messen, Screenshots für den Judge).
 */
export async function openRenderTab(browser: Browser, origin: string, design: Design, pageId: string): Promise<Tab> {
  const page = design.pages.find((p) => p.id === pageId);
  if (!page) throw new Error(`Seite nicht gefunden: ${pageId}`);
  const tab = await browser.newPage();
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  if (bypass) await tab.setExtraHTTPHeaders({ "x-vercel-protection-bypass": bypass });
  // Nur die eigene App und eingebettete Daten laden, nichts von außen
  await tab.setRequestInterception(true);
  tab.on("request", (r) => (r.url().startsWith(origin) || r.url().startsWith("data:") || isAllowedAsset(r.url()) ? r.continue() : r.abort()));
  await tab.evaluateOnNewDocument((input) => {
    (window as unknown as { __LANGVAS__: unknown }).__LANGVAS__ = input;
  }, { design, pageId });
  const scale = cssPxPerUnit(page);
  await tab.setViewport({ width: Math.ceil((page.width + 2 * page.bleed) * scale), height: Math.ceil((page.height + 2 * page.bleed) * scale), deviceScaleFactor: 1 });
  await tab.goto(`${origin}/render`, { waitUntil: "networkidle0", timeout: 30_000 });
  await tab.waitForFunction("window.__LANGVAS_READY__ === true || !!window.__LANGVAS_ERROR__", { timeout: 20_000 });
  const err = await tab.evaluate(() => (window as unknown as { __LANGVAS_ERROR__?: string }).__LANGVAS_ERROR__);
  if (err) {
    await tab.close();
    throw new Error(`Render-Fehler: ${err}`);
  }
  return tab;
}

/** Bilder aus dem Design System und generierte Bilder liegen bei FAL. */
function isAllowedAsset(url: string): boolean {
  try {
    const host = new URL(url).hostname;
    return host.endsWith(".fal.media") || host === "fal.media";
  } catch {
    return false;
  }
}

export async function measureTab(tab: Tab): Promise<Record<string, TextMeasure>> {
  return (await tab.evaluate("window.__LANGVAS_MEASURE__()")) as Record<string, TextMeasure>;
}

/** Druck-PDF: Seitengröße kommt aus @page in mm (A4 + 2 × 3 mm = 216 × 303 mm). */
export async function printPdf(tab: Tab): Promise<Uint8Array> {
  return tab.pdf({ preferCSSPageSize: true, printBackground: true, margin: { top: 0, right: 0, bottom: 0, left: 0 }, pageRanges: "1" });
}
