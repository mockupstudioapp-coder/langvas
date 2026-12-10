/**
 * Judge-Rubrik für Generierungen. Dieselben Beispiele + "warum typisch" wie beim
 * Planner. Der Judge bewertet das gerenderte Ergebnis (Bild) plus Design-JSON.
 */
export interface Criterion {
  id: string;
  label: string;
  question: string;
  weight: number;
  /** Muss-Kriterium: unter `minScore` ist das Ergebnis nicht sendefähig. */
  must?: { minScore: number };
}

export const RUBRIC: Criterion[] = [
  { id: "facts", label: "Fakten", question: "Stehen alle Fakten aus dem Briefing (Datum, Uhrzeit, Ort, Frist, Kontakt) vollständig, korrekt und lesbar drauf? Nichts erfunden? Programmpunkte und sonstige Details zählen hier nicht.", weight: 3, must: { minScore: 5 } },
  { id: "hierarchy", label: "Hierarchie", question: "Ist in 3 Sekunden klar, worum es geht, wann und wo? Headline > Datum > Ort > Rest?", weight: 2, must: { minScore: 3 } },
  { id: "brand", label: "Markentreue", question: "Wirkt es wie die Beispiele des Design Systems (Farben, Schrift, Kreis-Motiv, Pille)? Nur freigegebene Assets?", weight: 2, must: { minScore: 3 } },
  { id: "format", label: "Format", question: "Passt alles ins Format (Safe Zone der Story, nichts angeschnitten, Druck mit Beschnitt)?", weight: 1, must: { minScore: 4 } },
  { id: "mood", label: "Anlass", question: "Passt die Stimmung zum Anlass Weihnachtsmarkt (warm, einladend), ohne kitschig zu werden?", weight: 1 },
  { id: "sendable", label: "Sendefähig", question: "Würde eine Person ohne Design-Erfahrung das mit höchstens 3 kleinen Änderungen verschicken?", weight: 2, must: { minScore: 3 } },
];

export const SCALE = "1 = unbrauchbar, 2 = schwach, 3 = okay, 4 = gut, 5 = sehr gut";

export interface JudgeScore {
  criterion: string;
  score: number;
  reason: string;
}

export interface JudgeResult {
  scores: JudgeScore[];
  weighted: number;
  pass: boolean;
  failedMusts: string[];
  suggestions: string[];
  judgedBy: string;
}

export function evaluate(scores: JudgeScore[], suggestions: string[], judgedBy: string): JudgeResult {
  let sum = 0, wsum = 0;
  const failedMusts: string[] = [];
  for (const c of RUBRIC) {
    const s = scores.find((x) => x.criterion === c.id)?.score ?? 0;
    sum += s * c.weight;
    wsum += c.weight;
    if (c.must && s < c.must.minScore) failedMusts.push(c.id);
  }
  const weighted = Math.round((sum / wsum) * 100) / 100;
  return { scores, weighted, pass: failedMusts.length === 0 && weighted >= 3.5, failedMusts, suggestions, judgedBy };
}
