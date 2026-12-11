import testset from "@/data/testset/weihnachtsmarkt.json";
import { ProbeView } from "./ProbeView";

export const metadata = { title: "Probe: Plakat aus dem Bild · Open Canvas" };

/** Die drei Briefings des Prototyps (Plan „Plakate aus dem Bild nachbauen“). */
const IDS = ["wm-01", "wm-03", "wm-08"];

export default function ProbePage() {
  const briefings = testset.briefings.filter((b) => IDS.includes(b.id)).map((b) => ({ id: b.id, title: b.title, kit: b.kit, text: b.text }));
  return <ProbeView briefings={briefings} />;
}
