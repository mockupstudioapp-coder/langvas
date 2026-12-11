import { z } from "zod";
import { falClient } from "@/design-space/image-layout/fal";
import { allowedSource, upscaleStep } from "@/design-space/export/upscale";
import { serverStore } from "@/storage/store";

export const runtime = "nodejs";
export const maxDuration = 120;

const Body = z.object({
  /** Das Bild, wie der Editor es zeigt. data-URLs nur bis etwa 12 MB. */
  src: z.string().min(1).max(16_000_000).refine(allowedSource, "Diese Bildquelle kann nicht hochgerechnet werden."),
  pending: z.object({ endpoint: z.string(), statusUrl: z.string().url(), responseUrl: z.string().url(), submittedAt: z.number() }).optional(),
});

/**
 * Druckfassung eines Bildes (Schritt für Schritt wie die Probe): Antwortet mit der
 * fertigen Fassung oder mit der laufenden FAL-Anfrage, die der Client erneut schickt.
 * Kostet nur mit FAL_KEY Geld (Nano Banana 3 Upsample, 4K); der Nutzer startet es per Klick.
 */
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: parsed.error.issues[0]?.message ?? "Ungültige Anfrage" }, { status: 400 });
  const { pending } = parsed.data;
  // Laufende Anfragen nur bei FAL selbst abfragen (der Schlüssel geht mit)
  if (pending && ![pending.statusUrl, pending.responseUrl].every((u) => u.startsWith("https://queue.fal.run/"))) return Response.json({ error: "Unbekannte Anfrage" }, { status: 400 });
  const key = process.env.FAL_KEY;
  const { store } = serverStore();
  try {
    const out = await upscaleStep(parsed.data, { fal: key ? falClient(key) : null, store });
    return Response.json(out);
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
