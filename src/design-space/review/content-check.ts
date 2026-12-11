import type { Design } from "@/contract/design";
import { canonical, checkFacts } from "@/design-system/lint/facts";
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
    .map((i) => i.key.slice("facts:".length));
  return { unchanged: changed.length === 0 && missing.length === 0, protectedLabels: prot.map((f) => f.label), changed, shortened, missing };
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
