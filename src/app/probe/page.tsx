import { templatesFor } from "@/contract/brand-kit";
import testset from "@/data/testset/weihnachtsmarkt.json";
import { getBrandKit, listBrandKits } from "@/design-system/kits";
import { ProbeView } from "./ProbeView";

export const metadata = { title: "Probe: Plakat aus dem Bild · Open Canvas" };

/** Die drei Briefings des Prototyps (Plan „Plakate aus dem Bild nachbauen“). */
const IDS = ["wm-01", "wm-03", "wm-08"];

export default function ProbePage() {
  const briefings = testset.briefings.filter((b) => IDS.includes(b.id)).map((b) => ({ id: b.id, title: b.title, kit: b.kit, text: b.text }));
  const kits = listBrandKits().map((k) => ({ ...k, templates: templatesFor(getBrandKit(k.id), "poster-a4").length }));
  return <ProbeView briefings={briefings} kits={kits} />;
}
