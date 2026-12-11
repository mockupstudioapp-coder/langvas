import testset from "@/data/testset/weihnachtsmarkt.json";
import type { TestBriefing } from "@/design-space/review/acceptance";
import { AbnahmeView } from "./AbnahmeView";

export const metadata = { title: "Abnahme Etappe 1 · Open Canvas" };

export default function AbnahmePage() {
  return <AbnahmeView briefings={testset.briefings as TestBriefing[]} />;
}
