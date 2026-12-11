import { DocumentError, extractDocument, MAX_UPLOAD_BYTES } from "@/design-space/briefing/extract";

export const runtime = "nodejs";

/** Briefing-Dokument hochladen: gibt den Text zurück, gespeichert wird nichts. */
export async function POST(req: Request) {
  let file: File | null = null;
  try {
    const form = await req.formData();
    const f = form.get("file");
    file = f instanceof File ? f : null;
  } catch {
    return Response.json({ error: "Keine Datei erhalten." }, { status: 400 });
  }
  if (!file) return Response.json({ error: "Keine Datei erhalten." }, { status: 400 });
  if (file.size > MAX_UPLOAD_BYTES) return Response.json({ error: "Die Datei ist größer als 4 MB." }, { status: 413 });
  try {
    const doc = await extractDocument(file.name, file.type, new Uint8Array(await file.arrayBuffer()));
    return Response.json(doc);
  } catch (e) {
    if (e instanceof DocumentError) return Response.json({ error: e.message }, { status: 422 });
    throw e;
  }
}
