import type { DsRun } from "@/design-system/extract/run";
import { publishDs } from "@/design-system/extract/kit-store";
import { serverStore } from "@/storage/store";

export const runtime = "nodejs";

/** „In Open Canvas nutzen“: das Design System erscheint in der Auswahl auf /new. */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const { store } = serverStore();
  if (!store || !/^ds-[\w-]{4,40}$/.test(id)) return Response.json({ error: "Ungültig" }, { status: 400 });
  const run = await store.getProbe<DsRun>(id);
  if (!run || run.kind !== "ds-run") return Response.json({ error: "Nicht gefunden" }, { status: 404 });
  try {
    return Response.json({ entries: await publishDs(run, store) });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Hat nicht geklappt" }, { status: 422 });
  }
}
