import { z } from "zod";
import { answer, type DsRun } from "@/design-system/extract/run";
import { serverStore } from "@/storage/store";

export const runtime = "nodejs";

const Body = z.object({ questionId: z.string().max(120), optionId: z.string().max(120) });

/** N3: Antwort auf eine Entscheidungskarte speichern und das Marken-Modell neu bauen. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!/^ds-[\w-]{4,40}$/.test(id)) return Response.json({ error: "Ungültige Id" }, { status: 400 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Antwort fehlt" }, { status: 400 });
  const { store } = serverStore();
  if (!store) return Response.json({ error: "Das Einlesen braucht die Datenbank" }, { status: 503 });
  const run = await store.getProbe<DsRun>(id);
  if (!run || run.kind !== "ds-run") return Response.json({ error: "Nicht gefunden" }, { status: 404 });
  try {
    const next = answer(run, parsed.data.questionId, parsed.data.optionId);
    await store.putProbe(id, "answered", next);
    return Response.json({ run: next });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
