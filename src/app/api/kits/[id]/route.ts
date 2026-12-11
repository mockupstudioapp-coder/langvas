import { getBrandKit, hasBrandKit } from "@/design-system/kits";
import { loadDsKit } from "@/design-system/extract/kit-store";
import { serverStore } from "@/storage/store";

export const runtime = "nodejs";

/** Ein Brand Kit als JSON. Feste Kits aus dem Code, Design Systems aus dem Einlesen aus der Datenbank. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (hasBrandKit(id) && !id.startsWith("ds-")) return Response.json({ kit: getBrandKit(id) });
  const kit = await loadDsKit(id, serverStore().store).catch(() => null);
  if (!kit) return Response.json({ error: "Design System nicht gefunden" }, { status: 404 });
  return Response.json({ kit });
}
