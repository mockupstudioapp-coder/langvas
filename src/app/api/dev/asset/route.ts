import { z } from "zod";
import { getBrandKit } from "@/design-system/kits";

export const maxDuration = 300;

/**
 * Vorübergehendes Werkzeug: erzeugt Lumi-Posen fürs Nordlicht-Kit mit Nano Banana 3.
 * Kein freier Prompt (nur Posen aus dem Kit), wird nach dem Befüllen wieder entfernt.
 */
const Body = z.object({ poseId: z.string().optional(), refUrl: z.string().url().optional() });

const STYLE =
  "Flat vector mascot illustration, clean rounded shapes, no outlines, soft simple shading, limited palette: navy #0B1B4D, blue #2447F5, lime #D7FF3A, white. Full body, centered, no text, no letters, transparent background.";

export async function POST(req: Request) {
  const key = process.env.FAL_KEY;
  if (!key || process.env.LANGVAS_DEV_TOOLS === "off") return Response.json({ error: "nicht verfügbar" }, { status: 404 });
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return Response.json({ error: parsed.error.message }, { status: 400 });
  const { poseId, refUrl } = parsed.data;
  const lumi = getBrandKit("nordlicht").assets.mascots.find((m) => m.id === "lumi");
  if (!lumi) return Response.json({ error: "Lumi fehlt im Kit" }, { status: 500 });

  let endpoint = "google/nano-banana-3";
  let prompt = `Lumi, a friendly small polar fox mascot for the company Nordlicht: white fur, navy details, big kind eyes, a lime scarf. Standing, neutral friendly pose, front view. ${STYLE}`;
  const body: Record<string, unknown> = { aspect_ratio: "1:1", resolution: "1K", output_format: "png", background: "transparent", num_images: 1 };
  if (poseId) {
    const pose = lumi.poses.find((p) => p.id === poseId);
    if (!pose || !refUrl) return Response.json({ error: "Pose oder Referenz fehlt" }, { status: 400 });
    endpoint = "google/nano-banana-3/edit";
    prompt = `Exactly the same character as in the reference image, same proportions, colors and drawing style. New pose: ${pose.pose}. Emotion: ${pose.emotion}. ${STYLE}`;
    body.image_urls = [refUrl];
  }
  const res = await fetch(`https://fal.run/${endpoint}`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Key ${key}` },
    body: JSON.stringify({ ...body, prompt }),
  });
  if (!res.ok) return Response.json({ error: `HTTP ${res.status} ${(await res.text()).slice(0, 300)}` }, { status: 502 });
  const out = (await res.json()) as { images?: { url: string }[] };
  return Response.json({ url: out.images?.[0]?.url ?? null });
}
