import { templatesFor } from "@/contract/brand-kit";
import { getBrandKit, listBrandKits } from "@/design-system/kits";
import { ProbeView } from "./ProbeView";

export const metadata = { title: "Werkstatt: Bild-Pipeline · Open Canvas" };

export default function ProbePage() {
  const kits = listBrandKits().map((k) => ({ ...k, templates: templatesFor(getBrandKit(k.id), "poster-a4").length }));
  return <ProbeView kits={kits} />;
}
