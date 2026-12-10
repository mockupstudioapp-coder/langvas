import { listBrandKits } from "@/design-system/kits";
import testset from "@/data/testset/weihnachtsmarkt.json";
import { BriefingFlow } from "./BriefingFlow";

export default function NewPage() {
  return <BriefingFlow kits={listBrandKits()} examples={testset.briefings.map((b) => ({ id: b.id, title: b.title, text: b.text, kit: b.kit, formats: (b as { formats?: string[] }).formats ?? null }))} />;
}
