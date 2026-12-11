import { serverStore } from "@/storage/store";

export const runtime = "nodejs";

/** Abgeleitete Bilder aus der Datenbank (unveränderlich, darum lange cachebar). */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!/^[\w.-]{1,120}$/.test(id)) return new Response("Ungültige Id", { status: 400 });
  const { store } = serverStore();
  const asset = store ? await store.getAsset(id) : null;
  if (!asset) return new Response("Nicht gefunden", { status: 404 });
  return new Response(new Uint8Array(asset.bytes), {
    headers: { "content-type": asset.contentType, "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff",
      // SVGs kommen von einem Modell: direkt geöffnet dürfen sie nichts ausführen
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:",
    },
  });
}
