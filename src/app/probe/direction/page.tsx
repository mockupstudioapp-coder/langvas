import Link from "next/link";
import { References } from "@/app/design-system/skills/References";
import s from "@/app/design-system/skills/references.module.css";
import type { BrandKit } from "@/contract/brand-kit";
import type { Selection } from "@/contract/exemplars";

export const metadata = { title: "Vorbilder testen · Open Canvas" };

const sources = [
  ["limonade", "Limette"], ["abend", "Späti Disco"], ["schrift", "Bis gleich"], ["archiv", "Eröffnung"],
].map(([id, title]) => ({ id, title, src: "/direction/" + id + ".svg" }));

const initial: Selection[] = [
  { id: "limonade", focus: ["product"], medium: "print", scope: "Retail", why: "Die schräge Dose ist schon von weitem als Silhouette erkennbar. Ein harter Schatten gibt ihr Halt." },
  { id: "abend", focus: ["mood", "imagery"], medium: "print", scope: "Event", why: "Eine einzige große Form und schräge Zeilen bringen Bewegung in den Abend." },
  { id: "schrift", focus: ["typography"], medium: "any", scope: "", why: "Die fetten Buchstaben stehen so dicht, dass die Wörter eigene Formen bilden." },
];

const profile: BrandKit["directionProfile"] = {
  worlds: [
    { id: "object", name: "Ein Objekt im Fokus", kind: "product", weight: "sometimes", when: ["Retail"], look: "Klare Silhouette und harter Schatten", never: [] },
    { id: "night", name: "Nacht im Kiez", kind: "illustration", weight: "sometimes", when: ["Event"], look: "Leuchtende Flächen auf dunklem Grund", never: [] },
    { id: "type", name: "Schrift als Motiv", kind: "type", weight: "mostly", when: ["Immer"], look: "Kompakte, schwere Lettern", never: [] },
  ],
  media: [
    { id: "print", status: "source", differences: ["Aus ein paar Metern muss das Motiv erkennbar bleiben."] },
    { id: "social", status: "derived", differences: ["Die wichtigste Zeile bleibt außerhalb der Story-Bedienelemente."] },
  ],
  colors: [{ name: "Limette", color: "lime", share: "rare", role: "Signal", confidence: "high", uses: [{ as: "Blickfang", weight: "mostly" }] }],
};

export default function DirectionsPage() {
  return <main className={s.demo}>
    <header><Link href="/probe"><span className="lv-logo-dot" />Open Canvas</Link><span>Werkstatt &nbsp; / &nbsp; Demo</span></header>
    <div className={s.wrap}>
      <div className={s.kicker}>Kiosk am Eck &nbsp; / &nbsp; Testmarke</div>
      <h1>Was macht die Marke aus?</h1>
      <p>Wähle ein Vorbild und lege fest, was davon zählt. Wechsle dann das Briefing und sieh, was die Art Direction bekommt.</p>
      <References sources={sources} initial={initial} profile={profile} />
    </div>
  </main>;
}
