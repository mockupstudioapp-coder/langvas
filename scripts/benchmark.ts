import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { createPairs } from "@/benchmark/blind";
import { brandOf, loadBriefings, loadManifest, repoRoot } from "@/benchmark/catalog";
import { falExecutor, mockExecutor } from "@/benchmark/executors";
import { reviewDrafts } from "@/benchmark/feedback";
import { importResults } from "@/benchmark/importer";
import { buildReport, simulateRatings } from "@/benchmark/report";
import { runBenchmark } from "@/benchmark/run";

/**
 * Blindvergleich mit und ohne Langvas. Aufruf: npm run bench -- <befehl> [optionen]
 *
 *   uebersicht                     Briefings, Medien und Quellenlage je Marke
 *   testlauf                       kostenlos: Testbilder → Paare → simulierte Bewertungen → Bericht
 *   laufen --ausfuehrung mock      alle Briefings mit dem Testgenerator
 *   vorbereiten                    nur Aufträge (ohne/mit) für externe Ausführung schreiben
 *   importieren --quelle DIR       externe Ergebnisse übernehmen
 *   paare [--runde r]              neutrale A/B-Paare und Bewertungsseite erzeugen
 *   simulieren [--runde r]         simulierte Bewertungen (nur Testdaten)
 *   feedback [--runde r]        Vorschau der menschlichen Bewertungen als MCP-Eingaben (JSON)
 *   bericht [--runde r]            Auswertung nach Marke und Medium
 *   pilot [--ja-kostenpflichtig]   kleiner Live-Pilot mit fal, ohne Bestätigung nur Plan und Kosten
 *
 * Optionen: --out DIR (Standard .benchmarks/<befehl>), --home DIR (LANGVAS_HOME), --material DIR,
 *           --nur id,id  --marken id,id  --seed text  --mcp stdio  --limit-usd n
 */

const argv = process.argv.slice(2);
const cmd = argv[0] ?? "hilfe";
const opt = (name: string) => { const i = argv.indexOf("--" + name); return i >= 0 ? argv[i + 1] : undefined; };
const flag = (name: string) => argv.includes("--" + name);
const list = (name: string) => opt(name)?.split(",").map(s => s.trim()).filter(Boolean);

const home = resolve(opt("home") ?? process.env.LANGVAS_HOME ?? join(homedir(), ".langvas"));
const material = resolve(opt("material") ?? join(repoRoot, ".benchmarks", "material"));
const out = (name: string) => resolve(opt("out") ?? join(repoRoot, ".benchmarks", name));
const round = opt("runde") ?? "runde-1";
const transport = opt("mcp") === "stdio" ? "stdio" : "memory";
const say = (s: string) => console.log(s);

async function overview() {
  const brands = await loadManifest();
  const briefings = await loadBriefings();
  for (const b of brands) {
    const own = briefings.filter(x => x.brandId === b.id);
    const media = [...new Set(own.map(x => x.medium + " (" + x.mediumStatus + ")"))];
    let profile = "fehlt";
    try { await readFile(join(home, "kits", b.profile.file)); profile = "gefunden in " + join(home, "kits"); } catch { /* fehlt */ }
    say(`\n## ${b.name} · Identität ${b.identity} · Live ${b.liveAllowed ? "erlaubt" : "gesperrt"}`);
    say(`Markenprofil: ${profile}. ${own.length} Briefings, Medien: ${media.join(", ")}`);
    if (b.productLanguages) say("Produktsprachen: " + [...new Set(own.map(x => x.productLanguage).filter(Boolean))].join(", "));
    say("Quellen: " + b.sources.map(s => s.what + " [" + s.status + "]").join("; "));
    for (const g of b.gaps) say("Lücke: " + g);
  }
}

async function main() {
  switch (cmd) {
    case "uebersicht": return overview();
    case "testlauf": {
      const dir = out("testlauf");
      say("Kostenloser Testlauf nach " + dir + " (Testbilder, keine Netzaufrufe, Markenprofile aus " + home + ")");
      const s = await runBenchmark({ out: dir, home, material, executor: mockExecutor(), only: list("nur"), brands: list("marken"), seed: opt("seed") ?? "testlauf", transport, log: say });
      say(`Läufe: ${s.ok} ok, ${s.failed} Fehler, ${s.skipped} übersprungen`);
      const p = await createPairs({ out: dir, round, seed: opt("seed") ?? "testlauf", material });
      say(`Paare: ${p.pairs}. Bewertungsseite: ${join(p.dir, "index.html")}`);
      await simulateRatings(dir, round, 2, opt("seed") ?? "testlauf");
      const r = await buildReport(dir, round);
      say("\n" + r.markdown.split("\n").slice(0, 14).join("\n"));
      say("\nBericht: " + join(dir, "berichte", round + ".md"));
      return;
    }
    case "laufen": {
      const kind = opt("ausfuehrung") ?? "mock";
      if (kind !== "mock") throw Error("Kostenpflichtige Läufe nur über `pilot` mit --ja-kostenpflichtig.");
      const s = await runBenchmark({ out: out("lauf"), home, material, executor: mockExecutor(), only: list("nur"), brands: list("marken"), seed: opt("seed"), transport, log: say });
      say(JSON.stringify(s, null, 2));
      return;
    }
    case "vorbereiten": {
      const dir = out("extern");
      const s = await runBenchmark({ out: dir, home, material, executor: null, only: list("nur"), brands: list("marken"), seed: opt("seed"), transport, log: say });
      say(`${s.prepared} Aufträge in ${join(dir, "auftraege")}. Zuordnung Briefing → Datei steht in ${join(dir, "protokoll", "laeufe.jsonl")}.`);
      say("Nach der Ausführung: npm run bench -- importieren --out " + dir + " --quelle <ordner>");
      return;
    }
    case "importieren": {
      const src = opt("quelle");
      if (!src) throw Error("--quelle fehlt");
      const r = await importResults(out("extern"), resolve(src));
      say(`${r.imported} Ergebnisse übernommen. Fehlend: ${r.missing.join(", ") || "keine"}. Unbekannte Ordner: ${r.unknown.join(", ") || "keine"}`);
      return;
    }
    case "paare": {
      const p = await createPairs({ out: out(opt("lauf") ?? "lauf"), round, seed: opt("seed"), material });
      say(`${p.pairs} Paare. Unvollständig: ${p.incomplete.join(", ") || "keine"}. Bewertungsseite: ${join(p.dir, "index.html")}`);
      say("Ausgefüllte Bewertungen als JSON nach " + join(out(opt("lauf") ?? "lauf"), "bewertungen") + " legen.");
      return;
    }
    case "simulieren": return simulateRatings(out(opt("lauf") ?? "lauf"), round, Number(opt("bewertende") ?? 2), opt("seed") ?? "simulation");
    case "feedback":
      say(JSON.stringify(await reviewDrafts(out(opt("lauf") ?? "lauf"), round), null, 2));
      return;
    case "bericht": {
      const r = await buildReport(out(opt("lauf") ?? "lauf"), round);
      say(r.markdown);
      return;
    }
    case "pilot": {
      const cfg = JSON.parse(await readFile(join(repoRoot, "benchmarks", "pilot.json"), "utf8")) as { briefings: string[]; limitUsd: number; estimateUsd: number; maxAttempts: number };
      const limitUsd = Number(opt("limit-usd") ?? cfg.limitUsd);
      const brands = await loadManifest();
      const briefings = (await loadBriefings()).filter(b => cfg.briefings.includes(b.id));
      const estimate = briefings.length * 2 * cfg.estimateUsd;
      say(`Pilot: ${briefings.map(b => b.id + " (" + b.medium + ")").join(", ")}`);
      say(`Modell google/nano-banana-3 über fal, 2K, ein Bild je Bedingung, ${cfg.maxAttempts} Versuch(e).`);
      say(`Geschätzt höchstens ${estimate.toFixed(2)} $, hartes Limit ${limitUsd.toFixed(2)} $.`);
      for (const b of briefings) if (!brandOf(brands, b.brandId).liveAllowed) throw Error(b.id + ": Marke für Live-Läufe gesperrt.");
      if (!flag("ja-kostenpflichtig")) { say("\nNicht gestartet. Zum Starten: FAL_KEY setzen und --ja-kostenpflichtig anhängen."); return; }
      const key = process.env.FAL_KEY?.trim();
      if (!key) throw Error("FAL_KEY fehlt.");
      const dir = out("pilot");
      const s = await runBenchmark({ out: dir, home, material, executor: falExecutor(key, { estimateUsd: cfg.estimateUsd }), only: cfg.briefings,
        seed: opt("seed") ?? "pilot", maxAttempts: cfg.maxAttempts, limitUsd, transport, log: say });
      say(JSON.stringify(s, null, 2));
      const p = await createPairs({ out: dir, round, seed: opt("seed"), material });
      say("Bewertungsseite: " + join(p.dir, "index.html"));
      return;
    }
    default:
      say((await readFile(import.meta.filename, "utf8")).split("/**")[1].split("*/")[0].replace(/^ \* ?/gm, ""));
  }
}

main().catch(e => { console.error("Fehler: " + (e as Error).message); process.exitCode = 1; });
