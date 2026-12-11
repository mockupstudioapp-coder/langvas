import sharp from "sharp";
import { z } from "zod";
import type { DsImage } from "@/design-system/extract/types";
import { serverStore } from "@/storage/store";

export const runtime = "nodejs";
export const maxDuration = 30;

const Body = z.object({
  dataUrl: z.string().regex(/^data:image\/(png|jpe?g|webp|gif|avif|svg\+xml);base64,/).max(8_000_000),
  name: z.string().max(200),
  logo: z.boolean().default(false),
});

/** N1 „Dateien“: Bild oder Logo hochladen. Logos bleiben PNG mit Transparenz. */
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Bitte ein Bild (PNG, JPG, WebP, SVG) schicken" }, { status: 400 });
  const { store } = serverStore();
  if (!store) return Response.json({ error: "Uploads brauchen die Datenbank" }, { status: 503 });
  const { dataUrl, name, logo } = parsed.data;
  try {
    const raw = Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
    const isLogo = logo || /logo/i.test(name) || dataUrl.startsWith("data:image/svg");
    const img = sharp(raw, { density: 300, animated: false }).rotate().resize(isLogo ? 800 : 1400, isLogo ? 800 : 1400, { fit: "inside", withoutEnlargement: !dataUrl.startsWith("data:image/svg") });
    const out = isLogo ? await img.png().toBuffer({ resolveWithObject: true }) : await img.flatten({ background: "#ffffff" }).jpeg({ quality: 84 }).toBuffer({ resolveWithObject: true });
    const id = `dsu-${crypto.randomUUID().slice(0, 12)}.${isLogo ? "png" : "jpg"}`;
    await store.putAsset(id, isLogo ? "image/png" : "image/jpeg", out.data);
    const image: DsImage = { id, src: `/api/assets/${id}`, origin: isLogo && !/logo/i.test(name) ? `Logo: ${name}` : name, from: "upload", width: out.info.width, height: out.info.height, alt: "" };
    return Response.json({ image });
  } catch {
    return Response.json({ error: "Das ist kein lesbares Bild" }, { status: 422 });
  }
}
