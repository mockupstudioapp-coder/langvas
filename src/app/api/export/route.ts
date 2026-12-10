import { z } from "zod";
import { cssPxPerUnit, DesignSchema } from "@/contract/design";
import { launchBrowser } from "@/design-space/export/browser";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({
  design: DesignSchema,
  pageId: z.string(),
  format: z.enum(["pdf", "png"]),
});

/**
 * Export: Headless Chrome öffnet /render, bekommt das Design-JSON injiziert und
 * druckt mit exakt derselben Render-Komponente wie der Editor.
 */
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return new Response(`Ungültiges Design: ${parsed.error.message}`, { status: 400 });
  const { design, pageId, format } = parsed.data;
  const page = design.pages.find((p) => p.id === pageId);
  if (!page) return new Response("Seite nicht gefunden", { status: 404 });

  const scale = cssPxPerUnit(page);
  const widthPx = (page.width + 2 * page.bleed) * scale;
  const heightPx = (page.height + 2 * page.bleed) * scale;
  const origin = new URL(req.url).origin;

  const browser = await launchBrowser();
  try {
    const tab = await browser.newPage();
    const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
    if (bypass) await tab.setExtraHTTPHeaders({ "x-vercel-protection-bypass": bypass });
    // Nur die eigene App laden, nichts von außen.
    await tab.setRequestInterception(true);
    tab.on("request", (r) => (r.url().startsWith(origin) || r.url().startsWith("data:") ? r.continue() : r.abort()));
    await tab.evaluateOnNewDocument((input) => {
      (window as unknown as { __LANGVAS__: unknown }).__LANGVAS__ = input;
    }, { design, pageId });
    await tab.setViewport({ width: Math.ceil(widthPx), height: Math.ceil(heightPx), deviceScaleFactor: 1 });
    await tab.goto(`${origin}/render`, { waitUntil: "networkidle0", timeout: 30_000 });
    await tab.waitForFunction("window.__LANGVAS_READY__ === true || !!window.__LANGVAS_ERROR__", { timeout: 20_000 });
    const err = await tab.evaluate(() => (window as unknown as { __LANGVAS_ERROR__?: string }).__LANGVAS_ERROR__);
    if (err) return new Response(`Render-Fehler: ${err}`, { status: 500 });

    const name = `${design.id}-${page.id}.${format}`;
    if (format === "pdf") {
      const pdf = await tab.pdf({
        // Seitengröße kommt aus @page in mm (A4 + 2 × 3 mm = 216 × 303 mm)
        preferCSSPageSize: true,
        printBackground: true,
        margin: { top: 0, right: 0, bottom: 0, left: 0 },
        pageRanges: "1",
      });
      return new Response(Buffer.from(pdf), {
        headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${name}"` },
      });
    }
    const png = await tab.screenshot({ type: "png", clip: { x: 0, y: 0, width: widthPx, height: heightPx } });
    return new Response(Buffer.from(png), {
      headers: { "content-type": "image/png", "content-disposition": `attachment; filename="${name}"` },
    });
  } catch (e) {
    return new Response(`Export fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`, { status: 500 });
  } finally {
    await browser.close();
  }
}
