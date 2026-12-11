import { z } from "zod";
import { decompose, layerCount } from "@/design-space/image-layout/decompose";
import { falClient } from "@/design-space/image-layout/fal";
import { normalizeRef } from "@/design-space/image-layout/refs";

export const maxDuration = 60;

export async function POST(req: Request) {
  const key = process.env.FAL_KEY;
  if (!key || process.env.LANGVAS_LAYER_LAB !== "1") return Response.json({ error: "Live-Test deaktiviert" }, { status: 403 });
  const body = await req.formData().catch(() => null);
  const ticket = body?.get("ticket");
  const file = body?.get("image");
  const count = layerCount.safeParse(Number(body?.get("count")));
  const invalid = () => Response.json({ error: "Bild oder Auftrag ungültig" }, { status: 400 });
  let input;
  if (typeof ticket === "string" && ticket.length <= 8192) {
    input = { ticket };
  } else {
    if (!(file instanceof File) || file.size > 4000000 || !count.success) return invalid();
    const ref = await normalizeRef(Buffer.from(await file.arrayBuffer())).catch(() => null);
    if (!ref) return invalid();
    input = { image: "data:image/jpeg;base64," + ref.bytes.toString("base64"), count: count.data };
  }
  try {
    return Response.json(await decompose(falClient(key), key, input));
  } catch {
    return Response.json({ error: "Auftrag ungültig, abgelaufen oder bei FAL fehlgeschlagen." }, { status: 502 });
  }
}
