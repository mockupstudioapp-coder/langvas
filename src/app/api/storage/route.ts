import { serverStore } from "@/storage/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Wo gespeichert wird: Datenbank (Neon) oder nur im Browser. Nennt nie Zugangsdaten. */
export async function GET() {
  const { store, variable } = serverStore();
  if (!store) return Response.json({ mode: "browser", ok: true, note: "Keine Datenbank verbunden: Designs bleiben im Browser." });
  try {
    await store.health();
    return Response.json({ mode: store.kind, ok: true, variable });
  } catch (e) {
    return Response.json({ mode: store.kind, ok: false, variable, error: e instanceof Error ? e.message.slice(0, 300) : "unbekannter Fehler" }, { status: 503 });
  }
}
