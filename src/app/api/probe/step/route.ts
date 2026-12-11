import type { Browser } from "puppeteer-core";
import { z } from "zod";
import testset from "@/data/testset/weihnachtsmarkt.json";
import { createProbe, FREE_BRIEFING, MAX_REFS, MAX_VARIANTS, nextProbeStep, probeContext, recomposeProbe, REF_SRC_RE, runProbeStep, type Probe } from "@/design-space/image-layout/probe";
import { listBrandKits } from "@/design-system/kits";
import { browserRenderer, estimateRenderer, type Renderer } from "@/pipeline/render";
import { ID_RE, serverStore } from "@/storage/store";

export const runtime = "nodejs";
export const maxDuration = 300;

const Ref = z.object({ src: z.string().regex(REF_SRC_RE), width: z.number().positive().max(10000), height: z.number().positive().max(10000), source: z.string().max(500).optional() });

const Start = {
  wish: z.string().max(2000).optional(),
  refs: z.array(Ref).max(MAX_REFS).optional(),
  variant: z.object({ index: z.number().int().min(1).max(MAX_VARIANTS), of: z.number().int().min(1).max(MAX_VARIANTS) }).optional(),
  batchId: z.string().regex(/^[\w-]{1,60}$/).optional(),
  routes: z.array(z.enum(["A", "B", "C"])).min(1).max(3).optional(),
};

const Body = z.union([
  // Eigener Text des Nutzers ist das Briefing
  z.object({ text: z.string().trim().min(8).max(4000), kitId: z.string().max(40), ...Start }),
  // Briefing aus dem Testset (Tests und Abnahme)
  z.object({
    briefingId: z.string().max(40),
    /** Design System für diesen Lauf; ohne Angabe das des Briefings. */
    kitId: z.string().max(40).optional(),
    ...Start,
  }),
  // Fertigen Lauf neu zusammensetzen, ohne neue Bilder zu bezahlen
  z.object({ id: z.string().regex(ID_RE), recompose: z.literal(true) }),
  z.object({ id: z.string().regex(ID_RE) }),
  // Ohne Datenbank (lokal): der Browser hält den Lauf
  z.object({ probe: z.custom<Probe>((v) => !!v && typeof v === "object" && "steps" in (v as object) && "routes" in (v as object)) }),
]);

const BROWSER_STEPS = new Set(["map", "compose", "verify"]);

/** Ein Schritt der Bild-Probe pro Aufruf (zustandslos, fortsetzbar). */
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return Response.json({ error: parsed.error.message }, { status: 400 });
  const { store } = serverStore();
  const body = parsed.data;

  if ("text" in body) {
    if (!listBrandKits().some((k) => k.id === body.kitId)) return Response.json({ error: "Design System unbekannt" }, { status: 400 });
    const probe = createProbe({ briefingId: FREE_BRIEFING, title: "Eigener Text", briefing: body.text, kitId: body.kitId, wish: body.wish, refs: body.refs, variant: body.variant, batchId: body.batchId, routes: body.routes });
    await store?.putProbe(probe.id, probe.status, probe);
    return Response.json({ probe });
  }

  if ("briefingId" in body) {
    const b = testset.briefings.find((x) => x.id === body.briefingId);
    if (!b) return Response.json({ error: "Briefing nicht im Testset" }, { status: 404 });
    if (body.kitId && !listBrandKits().some((k) => k.id === body.kitId)) return Response.json({ error: "Design System unbekannt" }, { status: 400 });
    const probe = createProbe({ briefingId: b.id, title: b.title, briefing: b.text, kitId: body.kitId ?? b.kit, wish: body.wish, refs: body.refs, variant: body.variant, batchId: body.batchId, routes: body.routes });
    await store?.putProbe(probe.id, probe.status, probe);
    return Response.json({ probe });
  }

  const loaded = "id" in body ? await store?.getProbe<Probe>(body.id) : body.probe;
  if (!loaded) return Response.json({ error: "Probe nicht gefunden" }, { status: 404 });
  if ("recompose" in body) {
    if (loaded.status === "running") return Response.json({ error: "Lauf ist noch nicht fertig" }, { status: 409 });
    const fresh = recomposeProbe(loaded);
    await store?.putProbe(fresh.id, fresh.status, fresh);
    return Response.json({ probe: fresh });
  }
  const probe = loaded;
  const step = nextProbeStep(probe);
  if (!step || probe.status === "failed") return Response.json({ probe });

  let browser: Browser | undefined;
  let renderer: Renderer = estimateRenderer;
  if (BROWSER_STEPS.has(step) && process.env.LANGVAS_RENDERER !== "estimate") {
    try {
      const { launchBrowser } = await import("@/design-space/export/browser");
      browser = await launchBrowser();
      renderer = await browserRenderer(new URL(req.url).origin, browser);
    } catch (e) {
      probe.log.push(`Browser nicht verfügbar, Schätzung genutzt: ${e instanceof Error ? e.message : e}`);
    }
  }
  try {
    const ctx = await probeContext(probe, { renderer, browser, store });
    const next = await runProbeStep(probe, ctx);
    try {
      await store?.putProbe(next.id, next.status, next);
    } catch (e) {
      next.log.push(`Speichern fehlgeschlagen: ${e instanceof Error ? e.message.slice(0, 160) : e}`);
    }
    return Response.json({ probe: next });
  } finally {
    await browser?.close();
  }
}
