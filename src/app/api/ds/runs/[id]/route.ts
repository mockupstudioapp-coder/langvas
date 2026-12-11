import type { DsRun } from "@/design-system/extract/run";
import { serverStore } from "@/storage/store";

export const runtime = "nodejs";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!/^ds-[\w-]{4,40}$/.test(id)) return Response.json({ error: "Ungültige Id" }, { status: 400 });
  const { store } = serverStore();
  const run = store ? await store.getProbe<DsRun>(id) : null;
  if (!run || run.kind !== "ds-run") return Response.json({ error: "Nicht gefunden" }, { status: 404 });
  return Response.json({ run });
}
