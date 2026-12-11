import { z } from "zod";
import { imageFromLink, normalizeRef } from "@/design-space/image-layout/refs";
import { serverStore } from "@/storage/store";

export const runtime = "nodejs";
export const maxDuration = 30;

const Body = z.union([
  z.object({ dataUrl: z.string().regex(/^data:image\/(png|jpe?g|webp|gif|avif);base64,/).max(6_000_000), name: z.string().max(200).optional() }),
  z.object({ url: z.string().url().max(2000) }),
]);

/** Referenzbild anhängen: Datei (als data-URI) oder Link. Antwort: gespeichertes, verkleinertes Bild. */
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Bitte ein Bild (PNG, JPG, WebP) oder einen Link schicken" }, { status: 400 });
  const { store } = serverStore();
  if (!store) return Response.json({ error: "Referenzen brauchen die Datenbank" }, { status: 503 });
  const body = parsed.data;
  try {
    const raw = "dataUrl" in body ? Buffer.from(body.dataUrl.slice(body.dataUrl.indexOf(",") + 1), "base64") : await imageFromLink(body.url);
    const img = await normalizeRef(raw).catch(() => {
      throw new Error("Das ist kein lesbares Bild");
    });
    const id = `ref-${crypto.randomUUID()}.jpg`;
    await store.putAsset(id, "image/jpeg", img.bytes);
    return Response.json({ src: `/api/assets/${id}`, width: img.width, height: img.height, source: "dataUrl" in body ? body.name : body.url });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 422 });
  }
}
