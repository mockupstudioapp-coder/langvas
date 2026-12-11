import { ID_RE, serverStore } from "@/storage/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Einen Job wieder öffnen, z. B. auf einem anderen Gerät. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID_RE.test(id)) return Response.json({ error: "ungültige Id" }, { status: 400 });
  const { store } = serverStore();
  if (!store) return Response.json({ mode: "browser", job: null });
  return Response.json({ mode: store.kind, job: await store.getJob(id) });
}
