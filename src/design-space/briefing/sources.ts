import { canonical } from "@/design-system/lint/facts";

/**
 * Briefing + angehängtes Dokument. Die KI liest beides; die Fakten bekommen danach eine
 * Quelle, die Langvas selbst nachprüft (nicht die KI): Steht der Wert im Briefing, im
 * Dokument oder nirgends? Was nirgends steht, ist ein Hinweis zum Prüfen, kein Abbruch.
 */

export interface BriefingDocument {
  name: string;
  text: string;
  /** Text wurde gekürzt, weil das Dokument sehr lang ist. */
  truncated?: boolean;
}

export const FACT_KEYS = ["date", "place", "deadline", "contact"] as const;
export type FactKey = (typeof FACT_KEYS)[number];
export const FACT_LABEL: Record<FactKey, string> = { date: "Datum", place: "Ort", deadline: "Anmeldefrist", contact: "Kontakt" };

export interface FactSource {
  from: "briefing" | "document" | null;
  /** „Briefing“, der Dateiname oder „nicht gefunden“. */
  label: string;
  /** Die Stelle in der Quelle, an der der Wert steht. */
  quote?: string;
}
export type FactSources = Partial<Record<FactKey, FactSource>>;

/** Was die Modelle lesen: Briefing, darunter das Dokument. Bei Widerspruch gilt das Briefing. */
export function briefingInput(job: { briefing: string; document?: BriefingDocument }): string {
  if (!job.document) return job.briefing;
  const head = job.briefing.trim() ? `${job.briefing.trim()}\n\n` : "";
  return `${head}Angehängtes Dokument „${job.document.name}“:\n${job.document.text}`;
}

const STOP = new Set([
  "und", "oder", "der", "die", "das", "den", "dem", "des", "ein", "eine", "einer", "einem", "im", "in", "am", "an", "auf", "ab",
  "bis", "von", "vom", "zum", "zur", "für", "mit", "bei", "uhr", "the", "and", "from", "at", "on", "of", "to", "by", "until",
  "fragen", "questions", "mon", "tue", "wed", "thu", "fri", "sat", "sun",
]);

function tokens(value: string): { numbers: string[]; words: string[] } {
  const parts = canonical(value).split(" ").filter(Boolean);
  return {
    numbers: parts.filter((p) => /\d/.test(p)),
    words: parts.filter((p) => !/\d/.test(p) && p.length >= 3 && !STOP.has(p)),
  };
}

/**
 * Steht der Wert in der Quelle? Jede Zahl (Datum, Uhrzeit, Durchwahl) muss vorkommen,
 * dazu die meisten Wörter. Schreibweisen zählen nicht: „Do, 17. Dezember · ab 16 Uhr“
 * steht auch in „Donnerstag, 17.12., ab 16:00 Uhr“. Ein vom Router ergänzter Wochentag
 * zählt nicht als Inhalt.
 */
export function factSupport(value: string, source: string): boolean {
  const { numbers, words } = tokens(value);
  if (!numbers.length && !words.length) return false;
  const src = canonical(source);
  const srcTokens = new Set(src.split(" "));
  if (!numbers.every((n) => srcTokens.has(n))) return false;
  if (!words.length) return true;
  const found = words.filter((w) => src.includes(w)).length;
  return found / words.length >= 0.6;
}

/** Die Zeile der Quelle, die am besten zum Wert passt (für „Aus … : ‚…‘“). */
export function quoteFor(value: string, source: string): string | undefined {
  const { numbers, words } = tokens(value);
  let best: { line: string; score: number } | null = null;
  for (const raw of source.split(/\n+/)) {
    const line = raw.trim();
    if (!line) continue;
    const c = canonical(line);
    const set = new Set(c.split(" "));
    const score = numbers.filter((n) => set.has(n)).length * 3 + words.filter((w) => c.includes(w)).length;
    if (score > 0 && (!best || score > best.score)) best = { line, score };
  }
  if (!best) return undefined;
  return best.line.length > 140 ? `${best.line.slice(0, 139).trimEnd()}…` : best.line;
}

export function factSources(facts: Partial<Record<FactKey, string | null>>, briefing: string, doc?: BriefingDocument): FactSources {
  const out: FactSources = {};
  for (const key of FACT_KEYS) {
    const value = facts[key];
    if (!value?.trim()) continue;
    if (briefing.trim() && factSupport(value, briefing)) out[key] = { from: "briefing", label: "Briefing", quote: quoteFor(value, briefing) };
    else if (doc && factSupport(value, doc.text)) out[key] = { from: "document", label: doc.name, quote: quoteFor(value, doc.text) };
    else out[key] = { from: null, label: "nicht gefunden" };
  }
  return out;
}

/** Fakten ohne Quelle: Die KI hat sie so weder im Briefing noch im Dokument gefunden. */
export function unsupportedFacts(sources: FactSources | undefined): FactKey[] {
  return FACT_KEYS.filter((k) => sources?.[k] && sources[k]!.from === null);
}
