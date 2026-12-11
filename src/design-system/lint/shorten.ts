import { canonical, numbersOf } from "./facts";

/**
 * Kürzungsvorschläge für Texte, die bei Mindestschrift nicht in ihren Rahmen passen.
 * Jede Stufe lässt die Fakten in ihrer kanonischen Form gleich (Datum, Uhrzeit, Zahlen):
 * Aus „Jetzt anmelden bis 20. Juni →“ wird „Anmelden bis 20.6. →“, nie ein anderes Datum.
 * Langvas wendet einen Vorschlag nie selbst an. Er braucht die Zustimmung der Person.
 */

const MONTH_NUM: Record<string, number> = {
  Januar: 1, Februar: 2, März: 3, April: 4, Mai: 5, Juni: 6, Juli: 7, August: 8, September: 9, Oktober: 10, November: 11, Dezember: 12,
};
const WEEKDAY_SHORT: Record<string, string> = {
  Montag: "Mo", Dienstag: "Di", Mittwoch: "Mi", Donnerstag: "Do", Freitag: "Fr", Samstag: "Sa", Sonntag: "So",
};

type Step = (s: string) => string;

const STEPS: Step[] = [
  // Füllwort am Anfang weglassen: „Jetzt anmelden“ → „Anmelden“
  (s) => s.replace(/^(jetzt|bitte|gleich)\s+(\p{L})/iu, (_, _w: string, c: string) => c.toUpperCase()),
  // Monat als Zahl: „20. Juni“ → „20.6.“
  (s) => s.replace(new RegExp(`(\\d{1,2})\\.\\s*(${Object.keys(MONTH_NUM).join("|")})\\b`, "g"), (_, d: string, m: string) => `${d}.${MONTH_NUM[m]}.`),
  // Wochentag kurz: „Donnerstag“ → „Do“
  (s) => s.replace(/\b(Montag|Dienstag|Mittwoch|Donnerstag|Freitag|Samstag|Sonntag)\b/g, (w) => WEEKDAY_SHORT[w]),
  // Volle Stunde: „16:00 Uhr“ → „16 Uhr“
  (s) => s.replace(/\b(\d{1,2}):00\b/g, "$1"),
  // Pfeil am Ende weglassen
  (s) => s.replace(/\s*→\s*$/, ""),
];

/** Immer kürzere Varianten, jede Stufe baut auf der vorigen auf. */
export function shortenCandidates(text: string): string[] {
  const out: string[] = [];
  let cur = text.replaceAll("­", "");
  for (const step of STEPS) {
    const next = step(cur).replace(/\s+/g, " ").trim();
    if (next !== cur && next.length < cur.length && keepsFacts(text, next)) {
      out.push(next);
      cur = next;
    }
  }
  return out;
}

/** Keine Zahl darf verloren gehen, und Datumsangaben müssen kanonisch gleich bleiben. */
export function keepsFacts(original: string, candidate: string): boolean {
  const a = numbersOf(original);
  const b = numbersOf(candidate);
  if (a.join(",") !== b.join(",")) return false;
  const dates = canonical(original).match(/\d{1,2}\.\d{1,2}/g) ?? [];
  const cand = canonical(candidate);
  return dates.every((d) => cand.includes(d));
}

/** Erste Variante, die höchstens `maxChars` Zeichen hat. Sonst null. */
export function proposeShorter(text: string, maxChars: number): string | null {
  return shortenCandidates(text).find((c) => c.length <= maxChars) ?? null;
}
