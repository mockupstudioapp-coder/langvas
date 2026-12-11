import { z } from "zod";
import { normalizeUrl } from "@/design-system/extract/measure";
import { newRun } from "@/design-system/extract/run";
import { serverStore } from "@/storage/store";

export const runtime = "nodejs";

const Upload = z.object({
  id: z.string().regex(/^[\w.-]{1,120}$/),
  src: z.string().regex(/^\/api\/assets\/[\w.-]{1,120}$/),
  origin: z.string().max(200),
  from: z.literal("upload"),
  width: z.number(),
  height: z.number(),
  alt: z.string().max(200),
});
const Body = z.object({ url: z.string().min(3).max(500), uploads: z.array(Upload).max(12).default([]) });

/** N1: Einlese-Lauf anlegen (Website plus optionale Bilder und Logos). */
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Bitte eine Website angeben" }, { status: 400 });
  const { store } = serverStore();
  if (!store) return Response.json({ error: "Das Einlesen braucht die Datenbank" }, { status: 503 });
  let url: string;
  try {
    url = normalizeUrl(parsed.data.url);
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Ungültiger Link" }, { status: 400 });
  }
  const run = newRun(`ds-${crypto.randomUUID().slice(0, 12)}`, url, parsed.data.uploads);
  await store.putProbe(run.id, "new", run);
  return Response.json({ run });
}
