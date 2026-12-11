import { z } from "zod";
import { DS_STEPS, nextStep, runStep, type DsRun } from "@/design-system/extract/run";
import { serverStore } from "@/storage/store";

export const runtime = "nodejs";
export const maxDuration = 120;

const Body = z.object({ step: z.enum(DS_STEPS) });

/** Einen Schritt ausführen. Läuft er schon (andere Registerkarte), kommt 409 und der Browser fragt nach. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!/^ds-[\w-]{4,40}$/.test(id)) return Response.json({ error: "Ungültige Id" }, { status: 400 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Unbekannter Schritt" }, { status: 400 });
  const { store } = serverStore();
  if (!store) return Response.json({ error: "Das Einlesen braucht die Datenbank" }, { status: 503 });
  const run = await store.getProbe<DsRun>(id);
  if (!run || run.kind !== "ds-run") return Response.json({ error: "Nicht gefunden" }, { status: 404 });
  const step = parsed.data.step;
  if (run.steps[step].status === "done") return Response.json({ run });
  const due = nextStep(run);
  if (due !== step) return Response.json({ error: `Erst „${due}“`, run }, { status: 409 });
  const st = run.steps[step];
  if (st.status === "running" && st.startedAt && Date.now() - Date.parse(st.startedAt) < 130_000) return Response.json({ error: "läuft schon", run }, { status: 409 });
  run.steps[step] = { status: "running", startedAt: new Date().toISOString() };
  await store.putProbe(id, `running:${step}`, run);
  const next = await runStep(run, step, store);
  await store.putProbe(id, next.steps[step].status === "failed" ? `failed:${step}` : `done:${step}`, next);
  return Response.json({ run: next }, { status: next.steps[step].status === "failed" ? 502 : 200 });
}
