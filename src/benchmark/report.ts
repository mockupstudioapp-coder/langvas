import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadBriefings, loadManifest, rng } from "./catalog";
import { readKey } from "./blind";
import { paths, readRuns } from "./run";
import { criteria, ratingFile, type Criterion, type PairKey, type Rating, type RatingFile, type RunRecord } from "./schema";

/** Eine Bewertung, aus Sicht von „mit Langvas“ gegen „ohne“. */
export interface Row {
  pairId: string; briefingId: string; brandId: string; medium: string; scope: string; mediumStatus: string; rater: string;
  diff: Record<Criterion, number>; mit: Record<Criterion, number>; ohne: Record<Criterion, number>; preference: "mit" | "ohne" | "gleich"; reason: string;
}

const crit = Object.keys(criteria) as Criterion[];
/** Darunter ist ein Bootstrap-Intervall nicht aussagekräftig und wird nicht gezeigt. */
export const MIN_PAIRS = 5;

export function toRows(ratings: Rating[], keys: PairKey[], runs: RunRecord[]) {
  const key = new Map(keys.map(k => [k.pairId, k]));
  const scope = new Map(runs.filter(r => r.condition === "mit").map(r => [r.briefingId, r.direction?.scope ?? "offen"]));
  const status = new Map(runs.map(r => [r.briefingId, r.mediumStatus]));
  const rows: Row[] = [];
  const unknown: string[] = [];
  for (const r of ratings) {
    const k = key.get(r.pairId);
    if (!k) { unknown.push(r.pairId); continue; }
    const mitSide = k.conditionA === "mit" ? "A" : "B";
    const mit = r[mitSide], ohne = r[mitSide === "A" ? "B" : "A"];
    rows.push({
      pairId: r.pairId, briefingId: k.briefingId, brandId: k.brandId, medium: k.medium, scope: scope.get(k.briefingId) ?? "offen",
      mediumStatus: status.get(k.briefingId) ?? "offen", rater: r.rater,
      mit, ohne, diff: Object.fromEntries(crit.map(c => [c, mit[c] - ohne[c]])) as Record<Criterion, number>,
      preference: r.preference === "gleich" ? "gleich" : r.preference === mitSide ? "mit" : "ohne", reason: r.reason,
    });
  }
  return { rows, unknown };
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/** 95-%-Intervall per Bootstrap über Paare (mehrere Bewertende pro Paar bleiben zusammen). */
export function bootstrap(rows: Row[], value: (r: Row) => number, seed: string, iterations = 2000) {
  const pairs = [...new Set(rows.map(r => r.pairId))];
  const byPair = new Map(pairs.map(p => [p, rows.filter(r => r.pairId === p).map(value)]));
  const random = rng(seed);
  const stats: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const sample: number[] = [];
    for (let j = 0; j < pairs.length; j++) sample.push(...byPair.get(pairs[Math.floor(random() * pairs.length)])!);
    stats.push(mean(sample));
  }
  stats.sort((a, b) => a - b);
  return [stats[Math.floor(iterations * 0.025)], stats[Math.ceil(iterations * 0.975) - 1]] as const;
}

/** Wilson-Intervall für einen Anteil. */
export function wilson(k: number, n: number, z = 1.96) {
  if (!n) return [0, 1] as const;
  const p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), m = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return [Math.max(0, (c - m) / d), Math.min(1, (c + m) / d)] as const;
}

/** Zweiseitiger Vorzeichentest, Gleichstände ausgenommen. */
export function signTest(k: number, n: number) {
  if (!n) return 1;
  const lgamma = (x: number) => { let s = 0; for (let i = 2; i < x; i++) s += Math.log(i); return s; };
  const binom = (i: number) => Math.exp(lgamma(n + 1) - lgamma(i + 1) - lgamma(n - i + 1) - n * Math.log(2));
  const lo = Math.min(k, n - k);
  let p = 0;
  for (let i = 0; i <= lo; i++) p += binom(i);
  return Math.min(1, 2 * p);
}

export function summarize(rows: Row[], seed: string) {
  const pairs = new Set(rows.map(r => r.pairId)).size;
  const mit = rows.filter(r => r.preference === "mit").length, ohne = rows.filter(r => r.preference === "ohne").length, ties = rows.length - mit - ohne;
  const decisive = mit + ohne;
  // Vorzeichentest auf Paarebene: Mehrheit der Bewertenden je Paar, damit Bewertungen desselben Paars nicht doppelt zählen.
  const pairWins = { mit: 0, ohne: 0, gleich: 0 };
  for (const id of new Set(rows.map(r => r.pairId))) {
    const own = rows.filter(r => r.pairId === id);
    const net = own.filter(r => r.preference === "mit").length - own.filter(r => r.preference === "ohne").length;
    pairWins[net > 0 ? "mit" : net < 0 ? "ohne" : "gleich"]++;
  }
  return {
    ratings: rows.length, pairs, raters: new Set(rows.map(r => r.rater)).size,
    criteria: Object.fromEntries(crit.map(c => {
      const values = rows.map(r => r.diff[c]);
      const ci = rows.length ? bootstrap(rows, r => r.diff[c], seed + c) : [NaN, NaN];
      return [c, { meanDiff: rows.length ? mean(values) : NaN, ci95: ci, mit: rows.length ? mean(rows.map(r => r.mit[c])) : NaN, ohne: rows.length ? mean(rows.map(r => r.ohne[c])) : NaN }];
    })) as Record<Criterion, { meanDiff: number; ci95: readonly [number, number]; mit: number; ohne: number }>,
    preference: { mit, ohne, ties, shareMit: decisive ? mit / decisive : NaN, ci95: wilson(mit, decisive), pSignTest: signTest(pairWins.mit, pairWins.mit + pairWins.ohne), pairs: pairWins },
  };
}

export async function readRatings(out: string) {
  const dir = paths(out).ratings;
  const files = (await readdir(dir).catch(() => [] as string[])).filter(f => f.endsWith(".json")).sort();
  const parsed: (RatingFile & { file: string })[] = [];
  const invalid: string[] = [];
  for (const f of files) {
    try { parsed.push({ ...ratingFile.parse(JSON.parse(await readFile(join(dir, f), "utf8"))), file: f }); }
    catch (e) { invalid.push(f + ": " + (e as Error).message.slice(0, 200)); }
  }
  return { files: parsed, invalid };
}

const n2 = (x: number) => (Number.isFinite(x) ? (x >= 0 ? "+" : "") + x.toFixed(2).replace(".", ",") : "–");
const pct = (x: number) => (Number.isFinite(x) ? Math.round(x * 100) + " %" : "–");

export async function buildReport(out: string, round = "runde-1", dir?: string) {
  const key = await readKey(out, round);
  const { latest, all } = await readRuns(out);
  const { files, invalid } = await readRatings(out);
  const own = files.filter(f => f.round === round);
  const simulated = own.some(f => f.simulated);
  const ratings = own.flatMap(f => f.ratings);
  // Doppelte Bewertung desselben Paars durch dieselbe Person: die letzte Datei gilt.
  const dedup = new Map(ratings.map(r => [r.pairId + "|" + r.rater, r]));
  const { rows, unknown } = toRows([...dedup.values()], key.pairs, latest);
  const briefings = await loadBriefings(dir);
  const brands = new Map((await loadManifest(dir)).map(b => [b.id, b]));
  const planned = new Set(latest.map(r => r.briefingId));
  const seed = "report|" + round;

  const group = (by: (r: Row) => string) => {
    const keys = [...new Set(rows.map(by))].sort();
    return Object.fromEntries(keys.map(k => [k, summarize(rows.filter(r => by(r) === k), seed + k)]));
  };
  const ratedPairs = new Set(rows.map(r => r.pairId));
  const missing = {
    runsFailed: latest.filter(r => r.status === "fehler").map(r => ({ briefingId: r.briefingId, condition: r.condition, errors: r.errors })),
    runsSkipped: latest.filter(r => r.status === "uebersprungen").map(r => ({ briefingId: r.briefingId, condition: r.condition, errors: r.errors })),
    runsPrepared: latest.filter(r => r.status === "vorbereitet").length,
    notRun: briefings.filter(b => !planned.has(b.id)).map(b => b.id),
    pairsIncomplete: key.incomplete,
    pairsUnrated: key.pairs.filter(p => !ratedPairs.has(p.pairId)).map(p => p.briefingId),
    unknownPairIds: unknown, invalidFiles: invalid,
  };
  const costs = latest.reduce((s, r) => s + (r.costUsd ?? 0), 0);
  const report = {
    round, createdAt: new Date().toISOString(), simulated,
    executors: [...new Set(latest.filter(r => r.status === "ok").map(r => r.executor.name + " · " + r.executor.model))],
    costs: { totalUsd: costs, estimated: latest.some(r => r.costEstimated), attempts: all.reduce((s, r) => s + r.attempts.length, 0) },
    overall: summarize(rows, seed), byBrand: group(r => r.brandId), byMedium: group(r => r.brandId + " · " + r.medium),
    byScope: group(r => r.scope), byMediumStatus: group(r => r.mediumStatus), missing,
    reasons: rows.map(r => ({ briefingId: r.briefingId, rater: r.rater, preference: r.preference, reason: r.reason })),
  };

  const table = (g: Record<string, ReturnType<typeof summarize>>, label: string) => [
    `| ${label} | Paare | Bewertungen | ${crit.map(c => criteria[c]).join(" | ")} | Präferenz mit : ohne : gleich | Anteil „mit“ (95 %) |`,
    `| --- | --- | --- | ${crit.map(() => "---").join(" | ")} | --- | --- |`,
    ...Object.entries(g).map(([k, s]) => `| ${k} | ${s.pairs} | ${s.ratings} | ${crit.map(c => `${n2(s.criteria[c].meanDiff)} ${s.pairs >= MIN_PAIRS ? `(${n2(s.criteria[c].ci95[0])} bis ${n2(s.criteria[c].ci95[1])})` : "(zu wenige Paare)"}`).join(" | ")} | ${s.preference.mit} : ${s.preference.ohne} : ${s.preference.ties} | ${pct(s.preference.shareMit)} (${pct(s.preference.ci95[0])}–${pct(s.preference.ci95[1])}) |`),
  ].join("\n");
  const o = report.overall;
  const md = [
    `# Blindvergleich ${round}: mit und ohne Langvas`,
    simulated ? "> **SIMULIERTE BEWERTUNGEN.** Dieser Bericht prüft nur die Technik und sagt nichts über Langvas aus." : "",
    report.executors.some(e => e.startsWith("mock")) ? "> **Testbilder.** Die Entwürfe stammen vom kostenlosen Testgenerator, nicht von einem Bildmodell." : "",
    `Erstellt ${report.createdAt}. Ausführung: ${report.executors.join(", ") || "keine"}. Kosten: ${report.costs.totalUsd.toFixed(2).replace(".", ",")} $${report.costs.estimated ? " (teils geschätzt)" : ""}.`,
    "Werte sind „mit“ minus „ohne“ auf der Skala 1–5, in Klammern das 95-%-Intervall (Bootstrap über Paare). Ein Intervall, das 0 enthält, zeigt keinen belastbaren Unterschied. Unter " + MIN_PAIRS + " Paaren steht kein Intervall. Mehrere Bewertende pro Paar sind nicht unabhängig; Intervalle und Vorzeichentest berücksichtigen das (Vorzeichentest über die Mehrheit je Paar).",
    "## Gesamt",
    `${o.pairs} Paare, ${o.ratings} Bewertungen, ${o.raters} Bewertende. Präferenz: ${o.preference.mit}× mit, ${o.preference.ohne}× ohne, ${o.preference.ties}× gleich. Paare nach Mehrheit: ${o.preference.pairs.mit} mit, ${o.preference.pairs.ohne} ohne, ${o.preference.pairs.gleich} unentschieden. Vorzeichentest p = ${o.preference.pSignTest.toFixed(3).replace(".", ",")}.`,
    table({ Gesamt: o }, "Gruppe"),
    "## Nach Marke", table(report.byBrand, "Marke"),
    "## Nach Medium", table(report.byMedium, "Marke · Medium"),
    "## Nach Quelle der Richtung", "„marke“: Markenprofil vorhanden. „nur-medium“: kein Profil, die Richtung enthält nur Medien- und Gestaltungswissen.", table(report.byScope, "Umfang"),
    "## Nach Belegung des Mediums", table(report.byMediumStatus, "Medium in den Quellen"),
    "## Fehlende Ergebnisse",
    `- Nicht gelaufen: ${missing.notRun.join(", ") || "keine"}`,
    `- Fehlgeschlagen: ${missing.runsFailed.map(r => r.briefingId + "/" + r.condition + " (" + r.errors.join("; ").slice(0, 120) + ")").join(", ") || "keine"}`,
    `- Übersprungen: ${missing.runsSkipped.map(r => r.briefingId + "/" + r.condition + " (" + r.errors.join("; ").slice(0, 120) + ")").join(", ") || "keine"}`,
    `- Nur vorbereitet, Ergebnis fehlt: ${missing.runsPrepared}`,
    `- Paare unvollständig: ${missing.pairsIncomplete.join(", ") || "keine"}`,
    `- Paare ohne Bewertung: ${missing.pairsUnrated.join(", ") || "keine"}`,
    missing.invalidFiles.length ? `- Ungültige Bewertungsdateien: ${missing.invalidFiles.join("; ")}` : "",
    "## Hinweise",
    ...[...new Set(briefings.filter(b => planned.has(b.id)).map(b => b.brandId))].map(id => `- ${brands.get(id)?.name ?? id}: ${brands.get(id)?.gaps.join(" ") ?? ""}`),
    "- Bewertungen werden nicht ins Markengedächtnis geschrieben. Übernahme nur über record_feedback und confirm_learning durch einen Menschen.",
  ].filter(Boolean).join("\n\n");
  await mkdir(join(out, "berichte"), { recursive: true });
  await writeFile(join(out, "berichte", round + ".json"), JSON.stringify(report, null, 2));
  await writeFile(join(out, "berichte", round + ".md"), md);
  return { report, markdown: md };
}

/** Testdaten: zufällige, deutlich als simuliert markierte Bewertungen. */
export async function simulateRatings(out: string, round = "runde-1", raters = 2, seed = "simulation") {
  const key = await readKey(out, round);
  const random = rng(seed + "|" + round);
  const s = () => 1 + Math.floor(random() * 5);
  await mkdir(paths(out).ratings, { recursive: true });
  for (let i = 1; i <= raters; i++) {
    const rater = "sim-" + i;
    const ratings: Rating[] = key.pairs.filter(() => random() > 0.1).map(p => {
      const A = { markentreue: s(), qualitaet: s(), eigenstaendigkeit: s(), medium: s() };
      const B = { markentreue: s(), qualitaet: s(), eigenstaendigkeit: s(), medium: s() };
      const sum = (x: typeof A) => x.markentreue + x.qualitaet + x.eigenstaendigkeit + x.medium;
      return { pairId: p.pairId, rater, A, B, preference: sum(A) > sum(B) ? "A" : sum(B) > sum(A) ? "B" : "gleich", reason: "Simulierte Bewertung (Testdaten)." };
    });
    await writeFile(join(paths(out).ratings, `sim-${round}-${i}.json`), JSON.stringify({ schema: "langvas.creative-benchmark/v1", round, rater, simulated: true, ratings }, null, 2));
  }
}
