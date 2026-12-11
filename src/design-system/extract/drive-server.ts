import type { LlmProvider } from "@/pipeline/providers";
import type { DsTarget } from "./feedback";
import { reasonTarget, sharpenText, type DriveRating, type ReasonId } from "./drive";
import { explain, undoCorrection, type DsRun } from "./run";

/** Bewertung eines Pflicht-Entwurfs. „Nachschärfen“ wird pro Grund eine Erklärung im Modell. */
export async function rateDraft(
  run: DsRun,
  input: { briefingId: string; verdict: "fits" | "sharpen"; reasons: ReasonId[]; text?: string },
  deps: { llm?: LlmProvider } = {},
): Promise<DsRun> {
  if (!run.drive || !run.essence) throw new Error("Erst die Probefahrt starten");
  const b = run.drive.briefings.find((x) => x.id === input.briefingId);
  if (!b) throw new Error("Diesen Entwurf gibt es nicht");
  let r = run.drive.ratings[b.id] ? undoRating(run, b.id) : structuredClone(run);
  const rating: DriveRating = { verdict: input.verdict, reasons: input.verdict === "fits" ? [] : input.reasons, ...(input.text?.trim() ? { text: input.text.trim() } : {}), correctionIds: [], learned: [], at: new Date().toISOString() };
  if (input.verdict === "sharpen") {
    const reasons: (ReasonId | null)[] = input.reasons.length ? input.reasons.slice(0, 3) : input.text?.trim() ? [null] : [];
    for (const reason of reasons) {
      const target: DsTarget = reason ? reasonTarget(reason) : { kind: "general", about: "Gesamteindruck" };
      const text = reason ? sharpenText(b, input.reasons, input.text, reason) : `Beim Probe-Entwurf „${b.label}“ passt etwas nicht: ${input.text!.trim()}`;
      const out = await explain(r, { target, text }, deps);
      r = out.run;
      if (out.correction) {
        rating.correctionIds.push(out.correction.id);
        rating.learned.push(out.correction.patch.learned);
      }
    }
  }
  r.drive = { ...r.drive!, ratings: { ...r.drive!.ratings, [b.id]: rating } };
  return r;
}

/** Bewertung zurücknehmen: Erklärungen daraus verschwinden wieder aus dem Modell. */
export function undoRating(run: DsRun, briefingId: string): DsRun {
  const rating = run.drive?.ratings[briefingId];
  if (!rating) return structuredClone(run);
  let r = run;
  for (const id of rating.correctionIds) r = undoCorrection(r, id);
  r = structuredClone(r);
  const { [briefingId]: _gone, ...rest } = r.drive!.ratings;
  void _gone;
  r.drive = { ...r.drive!, ratings: rest };
  return r;
}
