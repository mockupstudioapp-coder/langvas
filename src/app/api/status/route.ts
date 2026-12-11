import { serverStore } from "@/storage/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Für die Abnahme-Seite: Laufen echte Modelle, und wo wird gespeichert? Nennt nie Schlüssel. */
export async function GET() {
  const { store } = serverStore();
  return Response.json({ models: process.env.FAL_KEY ? "fal" : "test", storage: store ? store.kind : "browser" });
}
