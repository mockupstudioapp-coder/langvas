import type { Browser } from "puppeteer-core";
import { z } from "zod";
import { createProbe, deriveProbe, FREE_BRIEFING, PROBE_CLIENT, MAX_REFS, MAX_VARIANTS, nextProbeStep, probeContext, recomposeProbe, REF_SRC_RE, runProbeStep, type Probe } from "@/design-space/image-layout/probe";
import { MAX_DOC_CHARS } from "@/design-space/briefing/extract-config";
import { listBrandKits } from "@/design-system/kits";
import { ensureDsKit, isDsKitId } from "@/design-system/extract/kit-store";
import { browserRenderer, estimateRenderer, type Renderer } from "@/pipeline/render";
import { ID_RE, serverStore } from "@/storage/store";

export const runtime = "nodejs";
export const maxDuration = 300;

const Ref = z.object({ src: z.string().regex(REF_SRC_RE), width: z.number().positive().max(10000), height: z.number().positive().max(10000), source: z.string().max(500).optional() });

const Doc = z.object({ name: z.string().min(1).max(200), text: z.string().min(1).max(MAX_DOC_CHARS), truncated: z.boolean().optional() });

const Start = {
  document: Doc.optional(),
  wish: z.string().max(2000).optional(),
  refs: z.array(Ref).max(MAX_REFS).optional(),
  variant: z.object({ index: z.number().int().min(1).max(MAX_VARIANTS), of: z.number().int().min(1).max(MAX_VARIANTS) }).optional(),
  batchId: z.string().regex(/^[\w-]{1,60}$/).optional(),
};

const Body = z.union([
  // Eigener Text des Nutzers ist das Briefing (oder ein angehängtes Dokument)
  z
    .object({ client: z.number().int().optional(), text: z.string().trim().max(4000), kitId: z.string().max(40), ...Start })
    .refine((b) => b.text.length >= 8 || !!b.document, "Schreib kurz, was entstehen soll, oder häng ein Dokument an"),
  // Weiteres Format aus einem fertigen Plakat (mit Datenbank per Id, sonst schickt der Browser das Plakat)
  z.object({
    client: z.number().int().optional(),
    derive: z.object({ format: z.literal("story-9x16"), from: z.string().regex(ID_RE).optional(), parent: z.custom<Probe>((v) => !!v && typeof v === "object" && "steps" in (v as object)).optional() }),
  }),
  // Start von einer alten Seite (mit festen Briefings): nur noch Hinweis zum Neuladen
  z.object({ briefingId: z.string().max(40) }),
  // Fertigen Lauf neu zusammensetzen, ohne neue Bilder zu bezahlen
  z.object({ id: z.string().regex(ID_RE), recompose: z.literal(true) }),
  z.object({ id: z.string().regex(ID_RE) }),
  // Ohne Datenbank (lokal): der Browser hält den Lauf
  z.object({ probe: z.custom<Probe>((v) => !!v && typeof v === "object" && "steps" in (v as object) && "routes" in (v as object)) }),
]);

const STALE = "Diese Seite ist eine ältere Version. Bitte neu laden (Cmd+Shift+R), dann erneut erzeugen.";

const BROWSER_STEPS = new Set(["map", "compose", "verify"]);

/** Ein Schritt der Bild-Probe pro Aufruf (zustandslos, fortsetzbar). */
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return Response.json({ error: parsed.error.message }, { status: 400 });
  const { store } = serverStore();
  const body = parsed.data;

  if ("text" in body) {
    if (body.client !== PROBE_CLIENT) return Response.json({ error: STALE }, { status: 409 });
    const known = isDsKitId(body.kitId) ? await ensureDsKit(body.kitId, store) : listBrandKits().some((k) => k.id === body.kitId);
    if (!known) return Response.json({ error: "Design System unbekannt" }, { status: 400 });
    const probe = createProbe({ briefingId: FREE_BRIEFING, title: "Eigener Text", briefing: body.text, document: body.document, kitId: body.kitId, wish: body.wish, refs: body.refs, variant: body.variant, batchId: body.batchId });
    await store?.putProbe(probe.id, probe.status, probe);
    return Response.json({ probe });
  }

  if ("derive" in body) {
    if (body.client !== PROBE_CLIENT) return Response.json({ error: STALE }, { status: 409 });
    const parent = body.derive.from ? await store?.getProbe<Probe>(body.derive.from) : body.derive.parent;
    if (!parent) return Response.json({ error: "Plakat nicht gefunden" }, { status: 404 });
    await ensureDsKit(parent.kitId, store ?? null);
    try {
      const probe = deriveProbe(parent, body.derive.format);
      await store?.putProbe(probe.id, probe.status, probe);
      return Response.json({ probe });
    } catch (e) {
      return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 409 });
    }
  }

  if ("briefingId" in body) return Response.json({ error: STALE }, { status: 409 });

  const loaded = "id" in body ? await store?.getProbe<Probe>(body.id) : body.probe;
  if (!loaded) return Response.json({ error: "Probe nicht gefunden" }, { status: 404 });
  // Design System aus dem Einlesen frisch laden (Korrekturen gelten sofort)
  await ensureDsKit(loaded.kitId, store ?? null);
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
