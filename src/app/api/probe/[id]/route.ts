import type { Probe } from "@/design-space/image-layout/probe";
import { ID_RE, serverStore } from "@/storage/store";

export const runtime = "nodejs";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID_RE.test(id)) return Response.json({ error: "Ungültige Id" }, { status: 400 });
  const { store } = serverStore();
  const probe = store ? await store.getProbe<Probe>(id) : null;
  return Response.json({ probe }, { status: probe ? 200 : 404 });
}
