import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { composeDirection } from "@/direction/compose";
import { renderDirection } from "@/direction/render";
import { localCore } from "@/mcp/local";

/**
 * Zeigt die universelle Creative Direction für dieselbe fiktive Marke in mehreren Medien,
 * darunter eines ohne Modul. Kein Modellaufruf, keine Kosten. Aufruf: npm run direction:demo [-- --full]
 */
const briefs = [
  { title: "Landingpage", deliverable: { medium: "Landingpage" }, brief: "Neue Winterröstung vorstellen und zum Bestellen im Shop führen.", context: { application: "Shop" } },
  { title: "Instagram-Reel", deliverable: { medium: "Instagram Reel", format: { aspectRatio: "9:16", durationSeconds: 15 } }, brief: "Winterröstung: 15 Sekunden Röstprozess." },
  { title: "Verpackung", deliverable: { medium: "Kaffeebeutel 250 g" }, brief: "Beutel für die Winterröstung im Feinkostregal." },
  { title: "E-Mail", deliverable: { medium: "Newsletter" }, brief: "Bestandskunden über die Winterröstung informieren." },
  { title: "Unbekanntes Medium", deliverable: { medium: "Duftspur im Hotelfoyer mit Lichtprojektion" }, brief: "Gäste beim Ankommen auf den Hafenkaffee aufmerksam machen." },
  { title: "Explore", mode: "explore", deliverable: { medium: "Messestand" }, brief: "Auftritt auf einer Gastro-Messe, 6 × 4 m.", context: { viewingDistance: "aus 20 m sichtbar" } },
];

async function main() {
  const home = await mkdtemp(join(tmpdir(), "langvas-direction-"));
  try {
    await mkdir(join(home, "kits"), { recursive: true });
    await copyFile(join(import.meta.dirname, "../examples/hafenkaffee.essence.json"), join(home, "kits", "hafenkaffee.json"));
    const core = await localCore(home);
    for (const { title, ...b } of briefs) {
      const d = await composeDirection(core, { brandId: "hafenkaffee", ...b });
      if (process.argv.includes("--full")) { console.log(renderDirection(d) + "\n\n---\n"); continue; }
      const signature = d.decisions.filter(x => x.significance === "signature").map(x => x.statement);
      console.log("\n## " + title + " (" + d.medium.label + ")");
      console.log("Eigenschaften: " + Object.entries(d.medium.traits).map(([k, v]) => k + "=" + v).join(", "));
      console.log("Module: " + (d.medium.modules.map(m => m.id).join(", ") || "keins") + (d.medium.nearestEvidence ? " · verwandt mit " + d.medium.nearestEvidence.medium : ""));
      console.log("Entscheidungen: " + d.decisions.length + " · Signaturen: " + (signature.join(" | ") || "keine"));
      console.log("Erster Eindruck: " + d.intent.firstImpression);
      if (d.freedom.explore.length) console.log("Erkunden: " + d.freedom.explore.join(", "));
      for (const q of d.questions) console.log("Frage [" + q.priority + "]: " + q.question);
    }
  } finally { await rm(home, { recursive: true, force: true }); }
}
main();
