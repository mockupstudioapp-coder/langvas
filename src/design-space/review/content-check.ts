import type { HistoryEntry } from "@/contract/changes";
import type { Design } from "@/contract/design";
import { canonical, checkFacts, factLabel } from "@/design-system/lint/facts";
import type { LintIssue } from "@/design-system/lint/lint";
import { keepsFacts } from "@/design-system/lint/shorten";

/**
 * „Inhalt unverändert“ (E3): Vergleicht den aktuellen Stand mit der Fassung aus der
 * Generierung. Geschützte Inhalte dürfen sich nur mit Zustimmung der Person ändern.
 */
export interface ContentCheck {
  /** Keine geschützte Angabe verändert, alle Fakten stehen drin. */
  unchanged: boolean;
  /** Labels der geschützten Inhalte, z. B. Datum, Ort. */
  protectedLabels: string[];
  /** Geschützte Inhalte, die die Person bewusst geändert hat. */
  changed: string[];
  /** Kürzungen nur auf einer Seite, von der Person freigegeben. */
  shortened: string[];
  /** Fakten, die nicht mehr im Design stehen. */
  missing: string[];
}

export function contentCheck(baseline: Design, design: Design, facts: Record<string, string | null>): ContentCheck {
  const prot = Object.values(baseline.content).filter((f) => f.protected);
  const changed = prot.filter((f) => design.content[f.id]?.value !== f.value).map((f) => f.label);
  const shortened: string[] = [];
  for (const p of design.pages) {
    for (const l of p.layers) {
      if (l.type !== "text" || l.override === null || l.hidden || !baseline.content[l.contentRef]?.protected) continue;
      const original = design.content[l.contentRef]?.value ?? "";
      if (l.override === original) continue;
      // Kürzung nur, wenn alle Fakten bleiben (Zahlen, Datum, Namen aus dem Briefing). Sonst ist es eine Änderung.
      (keepsFactsOf(original, l.override, facts) ? shortened : changed).push(`${l.name} (${p.name})`);
    }
  }
  const missing = checkFacts(design, facts)
    .filter((i) => i.key.startsWith("facts:"))
    .map((i) => factLabel(i.key.slice("facts:".length), design));
  return { unchanged: changed.length === 0 && missing.length === 0, protectedLabels: prot.map((f) => f.label), changed, shortened, missing };
}

export interface Consent {
  /** Fakten, die weiter geprüft werden (ohne die bewusst geänderten). */
  facts: Record<string, string | null>;
  /** Fakten, die die Person selbst geändert hat: kein Block, nur ein Hinweis. */
  hints: LintIssue[];
}

/**
 * Die Person darf Fakten ändern (Schloss öffnen, Text ändern). Das ist ihre Zustimmung:
 * Der alte Wert gilt dann nicht mehr als „fehlt“, sondern als bewusst geändert. Zählt nur,
 * was die Person selbst geändert hat, nie KI oder Auto-Fix, und nur solange es nicht
 * rückgängig gemacht ist.
 */
export function consentedFacts(baseline: Design, design: Design, history: HistoryEntry[], facts: Record<string, string | null>): Consent {
  const refOf = (pageId: string, layerId: string) => {
    const l = (design.pages.find((p) => p.id === pageId) ?? baseline.pages.find((p) => p.id === pageId))?.layers.find((x) => x.id === layerId);
    return l?.type === "text" ? l.contentRef : null;
  };
  const edited = new Set(
    history
      .filter((h) => !h.undone && h.source === "user")
      .flatMap((h) => h.changes.flatMap((c) => (c.kind === "content" && "value" in c.after ? [c.contentId] : c.kind === "layer" && "override" in c.after ? [refOf(c.pageId, c.layerId)] : [])))
      .filter((id): id is string => !!id),
  );
  if (!edited.size) return { facts, hints: [] };
  const out = { ...facts };
  const hints: LintIssue[] = [];
  for (const issue of checkFacts(design, facts)) {
    if (!issue.key.startsWith("facts:")) continue;
    const key = issue.key.slice("facts:".length);
    const was = facts[key];
    if (!was) continue;
    const field = [...edited].find((id) => canonical(baseline.content[id]?.value ?? "").includes(canonical(was)));
    if (!field) continue;
    delete out[key];
    const label = factLabel(key, design);
    hints.push({
      key: `facts-consent:${key}`, ruleId: "facts", severity: "hint", pageId: design.pages[0].id, layerId: "",
      title: `${label} von dir geändert`,
      detail: `Im Briefing stand „${was}“. Bewusst so? Dann passt es.`,
    });
  }
  return { facts: out, hints };
}

/** Behält die kürzere Fassung alle Fakten des Originals? Ganze Feldwerte (ohne Job) zählen nur über Zahlen und Datum. */
function keepsFactsOf(original: string, short: string, facts: Record<string, string | null>): boolean {
  if (!keepsFacts(original, short)) return false;
  const o = canonical(original);
  const s = canonical(short);
  return Object.values(facts).every((v) => !v || canonical(v) === o || !o.includes(canonical(v)) || s.includes(canonical(v)));
}

const MONTH = "Januar|Februar|März|April|Mai|Juni|Juli|August|September|Oktober|November|Dezember|January|February|March|May|June|July|October|December";
const DATE_RE = new RegExp(`\\b\\d{1,2}\\.\\s*(?:${MONTH})\\b|\\b\\d{1,2}\\.\\d{1,2}\\.(?:\\d{2,4})?`, "g");
const TIME_RE = /\b\d{1,2}(?:[:.]\d{2})?\s*Uhr\b/g;

/**
 * Fakten aus den geschützten Inhalten, wenn es keinen Job (Router) dazu gibt: Datum,
 * Uhrzeit und Zahlen einzeln, Felder ohne Zahl (Ort) als Ganzes. So bleibt eine
 * Kürzung wie „Anmelden bis 10.12.“ derselbe Fakt wie „Jetzt anmelden bis 10. Dezember →“.
 */
export function factsFromDesign(design: Design): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of Object.values(design.content)) {
    if (!f.protected) continue;
    const v = f.value.replaceAll("\u00AD", "");
    const dates = v.match(DATE_RE) ?? [];
    const rest = v.replace(DATE_RE, " ");
    const times = rest.match(TIME_RE) ?? [];
    const numbers = (rest.replace(TIME_RE, " ").match(/\d{2,}/g) ?? []);
    const tokens = [...dates, ...times, ...numbers];
    if (!tokens.length) out[f.id] = v;
    tokens.forEach((t, i) => (out[i ? `${f.id}-${i + 1}` : f.id] = t));
  }
  return out;
}
