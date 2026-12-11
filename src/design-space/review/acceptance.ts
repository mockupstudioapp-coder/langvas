import { textOf, type Design, type TextLayer } from "@/contract/design";
import { findAsset, type BrandKit } from "@/contract/brand-kit";
import { canonical, checkFacts, numbersOf } from "@/design-system/lint/facts";
import type { CheckResult, Job, RepairOutput, Route } from "@/pipeline/types";

/**
 * Abnahme Etappe 1 (FigJam 14): prüft einen fertigen Testlauf gegen die Muss-Kriterien.
 * Alles hier ist nachgerechnet, nicht vom Judge behauptet: Fakten, Formate, Freigaben,
 * Laufzeit, Prüfrunden. Die Export-Prüfung (Editor = Export, 3 mm Beschnitt) kommt
 * aus /api/export/check und wird hier nur bewertet.
 */

export type FactKey = "date" | "place" | "deadline" | "contact";
export const FACT_KEYS: FactKey[] = ["date", "place", "deadline", "contact"];
export const FACT_NAME: Record<FactKey, string> = { date: "Datum", place: "Ort", deadline: "Frist", contact: "Kontakt" };

export interface TestBriefing {
  id: string;
  title: string;
  kit: string;
  text: string;
  formats?: string[];
  facts: Partial<Record<FactKey, string>>;
  expect: { visual?: string; language?: "de" | "en"; notes?: string };
}

export interface FactResult {
  key: FactKey;
  expected: string | null;
  /** Was im Design steht (Inhaltsfeld), oder null. */
  got: string | null;
  ok: boolean;
  note: string;
}

export interface CheckLine {
  id: string;
  label: string;
  ok: boolean;
  detail: string;
}

export interface ExportCheck {
  layoutMatch: boolean;
  mismatches: string[];
  fontsEmbedded: boolean | null;
  /** Beschnitt je Druckseite in mm (gemessen im PDF). */
  bleedMm: number[];
  /** Pixelmaße der Bildschirmformate, z. B. 1080 × 1920. */
  screen: string[];
  ok: boolean;
  error?: string;
}

export interface RunReport {
  briefingId: string;
  title: string;
  jobId: string;
  provider: string;
  status: Job["status"];
  delivered: boolean;
  /** Laufzeit vom Start bis zum fertigen Entwurf (ms). */
  ms: number | null;
  judge: number | null;
  firstJudge: number | null;
  pass: boolean | null;
  repairs: number;
  checkRounds: number;
  openBlocks: number;
  openHints: number;
  facts: FactResult[];
  factsOk: boolean;
  checks: CheckLine[];
  usage: Job["usage"] | null;
  resumed: boolean;
  export: ExportCheck | null;
  error: string | null;
}

const MAX_REPAIRS = 2;

/** Sichtbare Texte je Seite (das, was gedruckt bzw. gepostet wird). */
function pageTexts(design: Design): { pageId: string; texts: string[] }[] {
  return design.pages.map((p) => ({
    pageId: p.id,
    texts: p.layers.filter((l): l is TextLayer => l.type === "text" && !l.hidden).map((l) => textOf(design, l)),
  }));
}

/** Gleicher Fakt: alle Zahlen gleich (keine verloren, keine dazu) und die Wörter stimmen weitgehend. */
export function sameFact(expected: string, got: string): boolean {
  const a = canonical(expected);
  const b = canonical(got);
  if (b.includes(a)) return true;
  const na = numbersOf(expected).sort().join(",");
  const nb = numbersOf(got).sort().join(",");
  if (na !== nb) return false;
  const words = a.split(" ").filter((w) => /\p{L}{3,}/u.test(w));
  if (!words.length) return true;
  const found = words.filter((w) => b.includes(w)).length;
  return found / words.length >= 0.6;
}

/** Enthält einer der Texte den Fakt? (Teilstring, z. B. Frist in „Jetzt anmelden bis 10. Dezember →“) */
function containsFact(texts: string[], expected: string): boolean {
  const a = canonical(expected);
  const nums = numbersOf(expected);
  return texts.some((t) => {
    const b = canonical(t);
    if (b.includes(a)) return true;
    // Zahlen müssen alle drinstehen, Wörter zu 60 %
    const nb = numbersOf(t);
    if (!nums.every((n) => nb.includes(n))) return false;
    const words = a.split(" ").filter((w) => /\p{L}{3,}/u.test(w));
    return !words.length ? nums.length > 0 : words.filter((w) => b.includes(w)).length / words.length >= 0.6;
  });
}

const SLOT: Record<FactKey, string> = { date: "date", place: "place", deadline: "cta", contact: "contact" };

export function checkFactsAgainstTestset(design: Design, route: Route | undefined, briefing: TestBriefing): FactResult[] {
  const pages = pageTexts(design);
  const all = pages.flatMap((p) => p.texts);
  return FACT_KEYS.map((key) => {
    const expected = briefing.facts[key] ?? null;
    const field = design.content[SLOT[key]]?.value?.trim() || null;
    const fromRouter = route?.facts[key] ?? null;
    if (expected) {
      // Datum und Ort gehören auf jedes Format, Frist und Kontakt mindestens einmal
      const perPage = key === "date" || key === "place";
      const missing = perPage ? pages.filter((p) => !containsFact(p.texts, expected)).map((p) => design.pages.find((x) => x.id === p.pageId)!.name) : containsFact(all, expected) ? [] : ["Design"];
      const ok = missing.length === 0;
      return {
        key, expected, got: field ?? fromRouter, ok,
        note: ok ? (field && canonical(field).includes(canonical(expected)) ? "wie im Briefing" : "gleich, anders geschrieben") : `fehlt oder verändert (${missing.join(", ")})`,
      };
    }
    // Steht nicht im Briefing: darf nicht erfunden werden
    let invented: string | null = null;
    if (fromRouter) invented = fromRouter;
    else if (key === "contact" && field) invented = field;
    else if (key === "deadline" && field && numbersOf(field).length) invented = field;
    return { key, expected: null, got: invented, ok: !invented, note: invented ? `erfunden: „${invented}“` : "nicht im Briefing, nicht erfunden" };
  });
}

/** Wie lange ein Job lief: erster Schritt-Start bis letzter Schritt-Ende. */
export function jobDuration(job: Job): number | null {
  const steps = Object.values(job.steps);
  const starts = steps.map((s) => s.startedAt).filter((n): n is number => !!n);
  const ends = steps.map((s) => s.finishedAt).filter((n): n is number => !!n);
  if (!starts.length || !ends.length) return null;
  return Math.max(...ends) - Math.min(...starts);
}

export function checkRun(job: Job, briefing: TestBriefing, kit: BrandKit, extra: { resumed?: boolean; exportCheck?: ExportCheck | null; error?: string | null } = {}): RunReport {
  const design = job.result?.design ?? null;
  const route = job.steps.route.output as Route | undefined;
  const check = job.steps.check.output as CheckResult | undefined;
  const repair = job.steps.repair?.output as RepairOutput | undefined;
  const delivered = !!design && (job.status === "done" || job.status === "needs_review");
  const facts = design ? checkFactsAgainstTestset(design, route, briefing) : [];
  const issues = job.result?.issues ?? [];
  const checks: CheckLine[] = [];

  if (design) {
    // Pipeline hat nichts an den erkannten Fakten verändert (Router → fertiges Design)
    const changed = route ? checkFacts(design, route.facts).filter((i) => i.ruleId === "facts") : [];
    checks.push({ id: "content", label: "Inhalt unverändert", ok: changed.length === 0, detail: changed.length ? changed.map((i) => i.title).join(", ") : "Fakten wie vom Router erkannt, geschützt" });

    const want = briefing.formats?.length ? briefing.formats : ["poster-a4", "story-9x16"];
    const got = design.pages.map((p) => p.format);
    const formatsOk = want.length === got.length && want.every((f) => got.includes(f as never));
    checks.push({ id: "formats", label: "Formate", ok: formatsOk, detail: design.pages.map((p) => p.name).join(" + ") });

    const images = design.pages.flatMap((p) => p.layers).filter((l) => l.type === "image" && l.assetRef && !l.hidden);
    const blocked = images.map((l) => (l.type === "image" && l.assetRef ? findAsset(kit, l.assetRef) : undefined)).filter((a) => a && a.approval !== "approved");
    checks.push({ id: "assets", label: "Nur freigegebene Bilder", ok: blocked.length === 0, detail: blocked.length ? blocked.map((a) => a!.name).join(", ") : images.length ? `${images.length} Bild(er), alle freigegeben` : "keine Bilder aus dem Design System" });

    if (briefing.expect.language && route) {
      checks.push({ id: "language", label: "Sprache", ok: route.language === briefing.expect.language, detail: route.language === "en" ? "Englisch" : "Deutsch" });
    }
  }
  const repairs = repair?.rounds.length ?? 0;
  checks.push({ id: "loop", label: "Prüfschleife ≤ 2 Runden", ok: repairs <= MAX_REPAIRS, detail: repairs ? `${repairs} Reparaturrunde${repairs === 1 ? "" : "n"}` : "ohne Reparatur" });

  return {
    briefingId: briefing.id,
    title: briefing.title,
    jobId: job.id,
    provider: job.provider,
    status: job.status,
    delivered,
    ms: jobDuration(job),
    judge: job.result?.judge?.weighted ?? null,
    firstJudge: job.result?.firstJudge?.weighted ?? null,
    pass: job.result?.judge?.pass ?? null,
    repairs,
    checkRounds: check?.rounds ?? 0,
    openBlocks: issues.filter((i) => i.severity === "block").length,
    openHints: issues.filter((i) => i.severity === "hint").length,
    facts,
    factsOk: facts.length > 0 && facts.every((f) => f.ok),
    checks,
    usage: job.usage ?? null,
    resumed: !!extra.resumed,
    export: extra.exportCheck ?? null,
    error: extra.error ?? (job.status === "failed" ? Object.values(job.steps).find((s) => s.error)?.error ?? "Job abgebrochen" : null),
  };
}

export type Verdict = "ok" | "fail" | "open";

export interface Criterion {
  id: string;
  label: string;
  target: string;
  value: string;
  verdict: Verdict;
  must: boolean;
}

/** Zusammenfassung gegen FigJam 14 (Etappe 1): Muss-Kriterien und Ziele. */
export function summarize(runs: RunReport[], total: number): Criterion[] {
  const done = runs.length;
  const open = done < total;
  const v = (ok: boolean): Verdict => (ok ? "ok" : open ? "open" : "fail");
  const delivered = runs.filter((r) => r.delivered);
  const factsOk = runs.filter((r) => r.delivered && r.factsOk && r.checks.find((c) => c.id === "content")?.ok !== false).length;
  const withExport = runs.filter((r) => r.export);
  const exportOk = withExport.filter((r) => r.export!.ok).length;
  const resumed = runs.filter((r) => r.resumed);
  const maxRepairs = runs.reduce((m, r) => Math.max(m, r.repairs), 0);
  const judged = runs.filter((r) => r.judge !== null);
  const avgJudge = judged.length ? judged.reduce((s, r) => s + r.judge!, 0) / judged.length : null;
  const timed = delivered.filter((r) => r.ms !== null);
  const maxMs = timed.length ? Math.max(...timed.map((r) => r.ms!)) : null;
  const avgMs = timed.length ? timed.reduce((s, r) => s + r.ms!, 0) / timed.length : null;
  const costed = runs.filter((r) => r.usage?.costUsd != null);
  const avgCost = costed.length ? costed.reduce((s, r) => s + r.usage!.costUsd!, 0) / costed.length : null;
  const images = runs.reduce((n, r) => n + (r.usage?.images ?? 0), 0);

  return [
    { id: "facts", must: true, label: "Fakten unverändert (Datum, Ort, Frist, Kontakt), nichts erfunden", target: `${total}/${total}`, value: `${factsOk}/${done}`, verdict: v(factsOk === total) },
    { id: "export", must: true, label: "Editor = Export, Druck-PDF mit 3 mm Beschnitt", target: `${total}/${total}`, value: `${exportOk}/${withExport.length}`, verdict: v(exportOk === total) },
    { id: "deliver", must: true, label: "Jobs liefern einen Entwurf", target: `≥ ${Math.ceil(total * 0.9)}/${total}`, value: `${delivered.length}/${done}`, verdict: delivered.length >= Math.ceil(total * 0.9) ? "ok" : open ? "open" : "fail" },
    { id: "resume", must: true, label: "Abgebrochener Job läuft weiter", target: "ja", value: resumed.length ? (resumed.every((r) => r.delivered) ? "ja" : "nein") : "noch nicht getestet", verdict: resumed.length ? (resumed.every((r) => r.delivered) ? "ok" : "fail") : "open" },
    { id: "loop", must: true, label: "Prüfschleife höchstens 2 Runden", target: "≤ 2", value: done ? String(maxRepairs) : "–", verdict: done ? (maxRepairs <= MAX_REPAIRS ? "ok" : "fail") : "open" },
    { id: "judge", must: false, label: "Judge-Bewertung im Schnitt", target: "≥ 4,0 von 5", value: avgJudge !== null ? avgJudge.toFixed(2).replace(".", ",") : "–", verdict: avgJudge === null ? "open" : avgJudge >= 4 ? "ok" : open ? "open" : "fail" },
    { id: "time", must: false, label: "Erster Entwurf in unter 4 Minuten", target: "< 4:00", value: maxMs !== null ? `längster ${fmtMs(maxMs)}, Ø ${fmtMs(avgMs!)}` : "–", verdict: maxMs === null ? "open" : maxMs < 240_000 ? "ok" : "fail" },
    { id: "cost", must: false, label: "Kosten pro Lauf unter 1 €", target: "< 1 €", value: avgCost !== null ? `Ø ${avgCost.toFixed(3).replace(".", ",")} $ Text-KI${images ? ` + ${images} Bild${images === 1 ? "" : "er"}` : ""}` : !runs.length ? "–" : runs.every((r) => r.provider !== "fal") ? "Testprovider, kostenlos" : "nicht gemeldet, siehe FAL", verdict: avgCost !== null && !images ? (avgCost < 1 ? "ok" : "fail") : "open" },
  ];
}

export function fmtMs(ms: number): string {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** Bericht als Markdown, zum Teilen (z. B. mit GPT zum Gegenprüfen). */
export function reportMarkdown(runs: RunReport[], total: number, when: Date): string {
  const crit = summarize(runs, total);
  const mark = (v: Verdict) => (v === "ok" ? "✓" : v === "fail" ? "✗" : "…");
  const lines = [
    `# Abnahme Etappe 1 · ${when.toLocaleString("de-DE", { timeZone: "Europe/Berlin" })}`,
    "",
    `Testset Weihnachtsmarkt, ${runs.length}/${total} Läufe, Anbieter: ${[...new Set(runs.map((r) => r.provider))].join(", ") || "–"}`,
    "",
    "## Kriterien (FigJam 14)",
    "",
    ...crit.map((c) => `- ${mark(c.verdict)} ${c.must ? "Muss" : "Ziel"}: ${c.label}: ${c.value} (Ziel ${c.target})`),
    "",
    "## Läufe",
    "",
    "| Briefing | Ergebnis | Zeit | Judge | Reparaturen | Fakten | Export | Offen |",
    "|---|---|---|---|---|---|---|---|",
    ...runs.map((r) =>
      `| ${r.briefingId} ${r.title} | ${r.delivered ? (r.status === "needs_review" ? "Entwurf, offene Stelle" : "fertig") : `Fehler${r.error ? `: ${r.error.slice(0, 80)}` : ""}`}${r.resumed ? " (nach Abbruch fortgesetzt)" : ""} | ${r.ms !== null ? fmtMs(r.ms) : "–"} | ${r.judge?.toFixed(2) ?? "–"} | ${r.repairs} | ${r.factsOk ? "ok" : r.facts.filter((f) => !f.ok).map((f) => `${FACT_NAME[f.key]} ${f.note}`).join("; ") || "–"} | ${r.export ? (r.export.ok ? "ok" : r.export.error ?? [r.export.layoutMatch ? "" : "Umbruch anders", r.export.fontsEmbedded === false ? "Schrift nicht eingebettet" : "", r.export.bleedMm.some((b) => Math.abs(b - 3) > 0.2) ? `Beschnitt ${r.export.bleedMm.join("/")} mm` : ""].filter(Boolean).join(", ")) : "–"} | ${r.openBlocks + r.openHints} |`,
    ),
  ];
  return lines.join("\n");
}
