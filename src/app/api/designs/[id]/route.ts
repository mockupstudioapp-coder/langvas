import { z } from "zod";
import { DesignSchema } from "@/contract/design";
import { ID_RE, serverStore } from "@/storage/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_DB = () => Response.json({ mode: "browser" }, { status: 503 });

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID_RE.test(id)) return Response.json({ error: "ungültige Id" }, { status: 400 });
  const { store } = serverStore();
  // Immer 200: „keine Datenbank“ und „noch nicht gespeichert“ sind normale Zustände
  if (!store) return Response.json({ mode: "browser", stored: null });
  return Response.json({ mode: store.kind, stored: await store.getDesign(id) });
}

const Body = z.object({
  design: DesignSchema,
  history: z.array(z.any()).max(2000),
  dismissed: z.array(z.string()).max(500).default([]),
  baseVersion: z.number().int().min(0),
});

/** Speichern mit Versionsprüfung: Hat jemand anderes inzwischen gespeichert, kommt 409 mit der aktuellen Fassung. */
export async function PUT(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!ID_RE.test(id)) return Response.json({ error: "ungültige Id" }, { status: 400 });
  const { store } = serverStore();
  if (!store) return NO_DB();
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: parsed.error.message }, { status: 400 });
  if (parsed.data.design.id !== id) return Response.json({ error: "Id passt nicht zum Design" }, { status: 400 });
  const { baseVersion, ...record } = parsed.data;
  const r = await store.putDesign(id, record, baseVersion);
  return r.ok ? Response.json({ version: r.version, updatedAt: r.updatedAt }) : Response.json({ conflict: true, current: r.current }, { status: 409 });
}
