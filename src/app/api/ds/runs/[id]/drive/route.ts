import { z } from "zod";
import { newDrive, ratedCount, REASONS, type ReasonId } from "@/design-system/extract/drive";
import { rateDraft, undoRating } from "@/design-system/extract/drive-server";
import { publishDs } from "@/design-system/extract/kit-store";
import type { DsRun } from "@/design-system/extract/run";
import { serverStore } from "@/storage/store";

export const runtime = "nodejs";
export const maxDuration = 90;

const Reason = z.enum(REASONS.map((r) => r.id) as [ReasonId, ...ReasonId[]]);
const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("init") }),
  z.object({ action: z.literal("briefings"), briefings: z.array(z.object({ id: z.string().max(20), text: z.string().trim().min(10).max(600) })).length(3) }),
  z.object({ action: z.literal("probes"), probes: z.array(z.string().max(60).nullable()).length(3) }),
  z.object({ action: z.literal("rate"), briefingId: z.string().max(20), verdict: z.enum(["fits", "sharpen"]), reasons: z.array(Reason).max(6), text: z.string().max(800).optional() }),
  z.object({ action: z.literal("undo"), briefingId: z.string().max(20) }),
  z.object({ action: z.literal("publish") }),
]);

/** Probefahrt (N5): starten, Entwürfe merken, bewerten, veröffentlichen. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!/^ds-[\w-]{4,40}$/.test(id)) return Response.json({ error: "Ungültige Id" }, { status: 400 });
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Ungültige Angaben" }, { status: 400 });
  const { store } = serverStore();
  if (!store) return Response.json({ error: "Das braucht die Datenbank" }, { status: 503 });
  const run = await store.getProbe<DsRun>(id);
  if (!run || run.kind !== "ds-run") return Response.json({ error: "Nicht gefunden" }, { status: 404 });
  if (!run.essence) return Response.json({ error: "Erst fertig einlesen" }, { status: 409 });
  const b = parsed.data;
  try {
    let next: DsRun = structuredClone(run);
    if (b.action === "init") {
      if (!next.drive) next.drive = newDrive(run.essence);
      // Ohne Eintrag in der Auswahl findet der Generator das Kit nicht über die Liste; laden geht über die Id trotzdem
    } else if (!next.drive) {
      return Response.json({ error: "Erst die Probefahrt starten" }, { status: 409 });
    } else if (b.action === "briefings") {
      if (next.drive.probes.some(Boolean)) return Response.json({ error: "Die Entwürfe laufen schon" }, { status: 409 });
      next.drive.briefings = next.drive.briefings.map((x) => ({ ...x, text: b.briefings.find((y) => y.id === x.id)?.text ?? x.text }));
    } else if (b.action === "probes") {
      next.drive.probes = b.probes;
    } else if (b.action === "rate") {
      next = await rateDraft(next, b);
    } else if (b.action === "undo") {
      next = undoRating(next, b.briefingId);
    } else if (b.action === "publish") {
      if (ratedCount(next.drive) < next.drive.briefings.length) return Response.json({ error: "Erst alle Pflicht-Entwürfe bewerten" }, { status: 409 });
      await publishDs(next, store);
      next.drive.publishedAt = new Date().toISOString();
    }
    next.updatedAt = new Date().toISOString();
    await store.putProbe(id, "drive", next);
    return Response.json({ run: next });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "Hat nicht geklappt" }, { status: 422 });
  }
}
