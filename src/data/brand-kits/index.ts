import { BrandKitSchema, type BrandKit } from "@/lib/design/brand";
import nordlicht from "./nordlicht.json";

const kits: Record<string, BrandKit> = {
  nordlicht: BrandKitSchema.parse(nordlicht),
};

export function getBrandKit(id: string): BrandKit {
  const kit = kits[id];
  if (!kit) throw new Error(`Brand Kit nicht gefunden: ${id}`);
  return kit;
}
