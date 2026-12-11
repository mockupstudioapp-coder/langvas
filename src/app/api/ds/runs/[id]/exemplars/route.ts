import { saveSelections } from "@/design-system/extract/exemplars";
import { isDsKitId } from "@/design-system/extract/kit-store";
import type { DsRun } from "@/design-system/extract/run";
import { serverStore } from "@/storage/store";

export async function PUT(req: Request, ctx: { params: Promise<{id:string}> }) {
  const { id } = await ctx.params;
  if (!isDsKitId(id)) return Response.json({ error: "Ungültige Id" }, { status: 400 });
  const { store } = serverStore();
  if (!store) return Response.json({ error: "Datenbank nicht verfügbar" }, { status: 503 });
  const body = await req.json().catch(() => null);
  const run = await store.getProbe<DsRun>(id);
  if (!run?.essence || run.kind !== "ds-run") return Response.json({ error: "Marke fehlt" }, { status: 404 });
  if (body?.updatedAt !== run.updatedAt) return Response.json({ error: "Die Marke wurde inzwischen geändert. Bitte neu laden." }, { status: 409 });
  let next: DsRun;
  try {
    next = saveSelections(run, body.selections);
  } catch {
    return Response.json({ error: "Bitte Auswahl, Merkmale und Begründung prüfen." }, { status: 400 });
  }
  await store.putProbe(id, "exemplars", next);
  return Response.json({ updatedAt: next.updatedAt });
}
