import { z } from "zod";
import { DsTargetSchema } from "@/design-system/extract/feedback";
import { explain, undoCorrection, type DsRun } from "@/design-system/extract/run";
import { serverStore } from "@/storage/store";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.union([
  z.object({ target: DsTargetSchema, text: z.string().trim().min(3).max(1200), replaceId: z.string().max(40).nullable().optional() }),
  z.object({ undo: z.string().max(40) }),
]);

/** Korrigieren mit eigener Erklärung (oder eine Korrektur zurücknehmen). */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!/^ds-[\w-]{4,40}$/.test(id)) return Response.json({ error: "Ungültige Id" }, { status: 400 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Bitte kurz erklären, was nicht stimmt" }, { status: 400 });
  const { store } = serverStore();
  if (!store) return Response.json({ error: "Das braucht die Datenbank" }, { status: 503 });
  const run = await store.getProbe<DsRun>(id);
  if (!run || run.kind !== "ds-run") return Response.json({ error: "Nicht gefunden" }, { status: 404 });
  try {
    if ("undo" in parsed.data) {
      const next = undoCorrection(run, parsed.data.undo);
      await store.putProbe(id, "corrected", next);
      return Response.json({ run: next, correction: null, question: null });
    }
    const out = await explain(run, parsed.data);
    await store.putProbe(id, "corrected", out.run);
    return Response.json(out);
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Hat nicht geklappt" }, { status: 422 });
  }
}
