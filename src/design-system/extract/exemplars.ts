import { selectionSchema, selectionsSchema, type Candidate, type Selection } from "@/contract/exemplars";
import type { DsRun } from "./run";

export function candidates(run: DsRun): Candidate[] {
  const seen = new Set<string>();
  const result: Candidate[] = [];
  for (const img of [...run.input.uploads, ...(run.measure?.images ?? [])]) {
    if (seen.has(img.id) || !/^[\w-]+\.(jpg|jpeg|png|webp)$/i.test(img.id) || img.src !== "/api/assets/" + img.id) continue;
    if (img.from === "upload" && /logo/i.test(img.origin)) continue;
    seen.add(img.id);
    const title = img.from === "upload" ? img.origin : img.alt || "Website · Bild " + (result.length + 1);
    result.push({ id: img.id, src: img.src, title: title.slice(0, 120) });
  }
  return result;
}

export function currentSelections(run: DsRun): Selection[] {
  return (run.essence?.exemplars ?? []).flatMap(e => {
    if (e.origin.method !== "confirmed") return [];
    const item = selectionSchema.safeParse({ ...e, scope: e.scope ?? "" });
    return item.success ? [item.data] : [];
  });
}

/** Nur Bilder dieses Laufs zulassen. Der Client kann keine Bild-URLs vorgeben. */
export function saveSelections(run: DsRun, input: unknown): DsRun {
  if (!run.essence) throw Error("Erst die Marke einlesen.");
  const source = new Map(candidates(run).map(c => [c.id, c]));
  const exemplars = selectionsSchema.parse(input).map(item => {
    const image = source.get(item.id);
    if (!image) throw Error("Bild gehört nicht zur Auswahl.");
    return {
      ...image, ...item,
      origin: { method: "confirmed" as const, confidence: "high" as const, source: "Auswahl in Schritt 4", verifiableFrom: ["person" as const] },
    };
  });
  return { ...run, updatedAt: new Date(Math.max(Date.now(), Date.parse(run.updatedAt) + 1)).toISOString(), essence: { ...run.essence, exemplars } };
}
