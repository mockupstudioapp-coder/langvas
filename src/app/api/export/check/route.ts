import { z } from "zod";
import { cssPxPerUnit, DesignSchema, type Measurements } from "@/contract/design";
import { launchBrowser } from "@/design-space/export/browser";
import { bleedFrom, compareLayout, pdfFonts, pdfPageSizeMm, pngSize, type PdfFontReport, type PreflightResult, type PrintSize } from "@/design-space/export/preflight";
import { measureTab, openRenderTab, printPdf } from "@/design-space/export/render-tab";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({
  design: DesignSchema,
  /** Messwerte aus dem Editor, in Seiteneinheiten. */
  measurements: z.record(z.string(), z.record(z.string(), z.any())),
});

/**
 * Prüfung vor dem Export: rendert jede Seite wie der Export, misst die Texte und
 * vergleicht sie mit dem Editor. Für Druck-PDFs wird zusätzlich geprüft, ob alle
 * Schriften eingebettet sind.
 */
export async function POST(req: Request) {
  const started = Date.now();
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return Response.json({ error: parsed.error.message }, { status: 400 });
  const { design } = parsed.data;
  const editor = parsed.data.measurements as Measurements;
  const origin = new URL(req.url).origin;
  const browser = await launchBrowser();
  try {
    const exported: Measurements = {};
    const fonts: Record<string, PdfFontReport> = {};
    const print: Record<string, PrintSize> = {};
    const screen: Record<string, { width: number; height: number }> = {};
    for (const page of design.pages) {
      const tab = await openRenderTab(browser, origin, design, page.id);
      exported[page.id] = await measureTab(tab);
      if (page.format === "poster-a4") {
        const pdf = await printPdf(tab);
        fonts[page.id] = pdfFonts(pdf);
        const sheet = pdfPageSizeMm(pdf);
        if (sheet) print[page.id] = { ...sheet, bleedMm: bleedFrom(sheet, page) };
      } else {
        // Wie der PNG-Export: gleicher Ausschnitt, gleiche Pixel
        const scale = cssPxPerUnit(page);
        const png = await tab.screenshot({ type: "png", clip: { x: 0, y: 0, width: (page.width + 2 * page.bleed) * scale, height: (page.height + 2 * page.bleed) * scale } });
        screen[page.id] = pngSize(png);
      }
      await tab.close();
    }
    const mismatches = compareLayout(design, editor, exported);
    const result: PreflightResult = { layout: { match: mismatches.length === 0, mismatches }, fonts, print, screen, ms: Date.now() - started };
    return Response.json(result);
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  } finally {
    await browser.close();
  }
}
