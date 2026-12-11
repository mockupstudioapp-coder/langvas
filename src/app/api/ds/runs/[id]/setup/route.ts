import { z } from "zod";
import type { DsRun } from "@/design-system/extract/run";
import { SetupSchema, setupStoreId } from "@/design-system/setup/skills-rules";
import { serverStore } from "@/storage/store";

export const runtime = "nodejs";

const ok = (id: string) => /^ds-[\w-]{4,40}$/.test(id);

/** N4 Skills & Regeln: gespeicherte Abweichungen von der Vorauswahl lesen. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ok(id)) return Response.json({ error: "Ungültige Id" }, { status: 400 });
  const { store } = serverStore();
  if (!store) return Response.json({ setup: null });
  const raw = await store.getProbe<unknown>(setupStoreId(id));
  const parsed = SetupSchema.safeParse(raw);
  return Response.json({ setup: parsed.success ? parsed.data : null });
}

const Body = SetupSchema.omit({ kind: true, runId: true, updatedAt: true }).extend({ skills: z.record(z.string().max(40), z.boolean()), rules: SetupSchema.shape.rules });

/** N4: Auswahl speichern. Der Lauf selbst bleibt unverändert. */
export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ok(id)) return Response.json({ error: "Ungültige Id" }, { status: 400 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Auswahl fehlt" }, { status: 400 });
  const { store } = serverStore();
  if (!store) return Response.json({ error: "Speichern braucht die Datenbank" }, { status: 503 });
  const run = await store.getProbe<DsRun>(id);
  if (!run || run.kind !== "ds-run") return Response.json({ error: "Nicht gefunden" }, { status: 404 });
  const setup = SetupSchema.parse({ kind: "ds-setup", runId: id, ...parsed.data, updatedAt: new Date().toISOString() });
  await store.putProbe(setupStoreId(id), "saved", setup);
  return Response.json({ setup });
}
