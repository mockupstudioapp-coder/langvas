import { z } from "zod";
import { cssPxPerUnit, DesignSchema } from "@/contract/design";
import { launchBrowser } from "@/design-space/export/browser";
import { openRenderTab, printPdf } from "@/design-space/export/render-tab";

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

  const browser = await launchBrowser();
  try {
    const tab = await openRenderTab(browser, new URL(req.url).origin, design, pageId);
    const name = `${design.id}-${page.id}.${format}`;
    if (format === "pdf") {
      return new Response(Buffer.from(await printPdf(tab)), {
        headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${name}"` },
      });
    }
    const scale = cssPxPerUnit(page);
    const png = await tab.screenshot({ type: "png", clip: { x: 0, y: 0, width: (page.width + 2 * page.bleed) * scale, height: (page.height + 2 * page.bleed) * scale } });
    return new Response(Buffer.from(png), {
      headers: { "content-type": "image/png", "content-disposition": `attachment; filename="${name}"` },
    });
  } catch (e) {
    return new Response(`Export fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`, { status: 500 });
  } finally {
    await browser.close();
  }
}
