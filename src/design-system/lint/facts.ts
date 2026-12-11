import { textOf, type Design, type TextLayer } from "@/contract/design";
import type { LintIssue } from "./lint";

const MONTHS: Record<string, number> = {
  januar: 1, jan: 1, january: 1,
  februar: 2, feb: 2, february: 2,
  märz: 3, maerz: 3, mär: 3, mrz: 3, march: 3, mar: 3,
  april: 4, apr: 4,
  mai: 5, may: 5,
  juni: 6, jun: 6, june: 6,
  juli: 7, jul: 7, july: 7,
  august: 8, aug: 8,
  september: 9, sept: 9, sep: 9,
  oktober: 10, okt: 10, october: 10, oct: 10,
  november: 11, nov: 11,
  dezember: 12, dez: 12, december: 12, dec: 12,
};
const MONTH_RE = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");

const WEEKDAYS: Record<string, string> = {
  montag: "mo", dienstag: "di", mittwoch: "mi", donnerstag: "do", freitag: "fr", samstag: "sa", sonntag: "so",
  monday: "mon", tuesday: "tue", wednesday: "wed", thursday: "thu", friday: "fri", saturday: "sat", sunday: "sun",
};

/**
 * Kanonische Form für den Fakten-Vergleich: „Do, 17. Dezember · ab 16:00 Uhr“ und
 * „Donnerstag 17.12. ab 16 Uhr“ ergeben dasselbe. So darf ein Format eine Frist kürzer
 * schreiben („20.6.“ statt „20. Juni“), ohne dass der Fakt als verändert gilt.
 * Zahlen bleiben dabei immer erhalten: Was hier gleich ist, hat dieselben Fakten.
 */
export function canonical(s: string): string {
  let t = s.replaceAll("­", "").toLowerCase();
  // Uhrzeiten: 16:00 / 16.00 → 16
  t = t.replace(/\b(\d{1,2})[:.]00\b/g, "$1");
  // 17. Dezember / 17 December / December 17 → 17.12
  t = t.replace(new RegExp(`(\\d{1,2})\\.?\\s*(?:st|nd|rd|th)?\\s+(${MONTH_RE})\\b\\.?`, "g"), (_, d: string, m: string) => `${+d}.${MONTHS[m]}`);
  t = t.replace(new RegExp(`\\b(${MONTH_RE})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, "g"), (_, m: string, d: string) => `${+d}.${MONTHS[m]}`);
  // 17.12. / 17.12.2026 → 17.12
  t = t.replace(/\b(\d{1,2})\.(\d{1,2})\.(?:\d{2,4})?/g, (all, d: string, m: string) => (+m >= 1 && +m <= 12 ? `${+d}.${+m}` : all));
  // Wochentage kurz
  t = t.replace(/\b(montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/g, (w) => WEEKDAYS[w]);
  // Satzzeichen weg, Punkte nur zwischen Ziffern behalten
  t = t.replace(/\.(?!\d)/g, " ").replace(/(?<!\d)\./g, " ");
  t = t.replace(/[^\p{L}\p{N}.]+/gu, " ").replace(/\s+/g, " ").trim();
  return t;
}

/** Texte, die wirklich zu sehen sind: alle sichtbaren Textebenen aller Seiten. */
export function visibleTexts(design: Design): string[] {
  return design.pages.flatMap((p) => p.layers.filter((l): l is TextLayer => l.type === "text" && !l.hidden).map((l) => textOf(design, l)));
}

/** Alle Zahlen eines Textes (nach kanonischer Form), z. B. für „keine Zahl verloren“. */
export function numbersOf(s: string): string[] {
  return canonical(s).match(/\d+/g) ?? [];
}

const FACT_NAMES: Record<string, string> = { date: "Datum", place: "Ort", deadline: "Frist", contact: "Kontakt" };

/** Lesbarer Name eines Fakts: date → Datum, sonst das Label des Inhaltsfelds (z. B. „date-2“ → Datum). */
export function factLabel(key: string, design: Design): string {
  return FACT_NAMES[key] ?? design.content[key.replace(/-\d+$/, "")]?.label ?? key;
}

/**
 * Prüft, ob jeder Fakt aus dem Briefing im Design steht und geschützt ist.
 * Muss-Kriterium: ohne vollständige Fakten ist ein Entwurf nie sendefähig.
 */
export function checkFacts(design: Design, facts: Record<string, string | null>): LintIssue[] {
  // Zählt, was wirklich gedruckt wird: sichtbare Textebenen, inklusive „Nur hier“-Texte.
  const all = visibleTexts(design).map(canonical).join(" ¦ ");
  const issues: LintIssue[] = [];
  const firstPage = design.pages[0];
  for (const [key, value] of Object.entries(facts)) {
    if (!value) continue;
    if (!all.includes(canonical(value))) {
      issues.push({
        key: `facts:${key}`,
        ruleId: "facts",
        severity: "block",
        pageId: firstPage.id,
        layerId: "",
        title: `Fakt fehlt: ${factLabel(key, design)}`,
        detail: `„${value}“ steht nicht im Design`,
      });
    }
  }
  for (const f of Object.values(design.content)) {
    const isFact = Object.values(facts).some((v) => v && canonical(f.value).includes(canonical(v)));
    if (isFact && !f.protected) {
      issues.push({
        key: `facts-unprotected:${f.id}`, ruleId: "facts", severity: "block", pageId: firstPage.id, layerId: "",
        title: `${f.label} ist nicht geschützt`, detail: "Fakten müssen gesperrt sein",
      });
    }
  }
  return issues;
}
