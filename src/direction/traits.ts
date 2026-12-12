import { z } from "zod";

/**
 * Wahrnehmungseigenschaften. Jedes Medium, auch ein unbekanntes, lässt sich damit beschreiben.
 * Die Architektur hängt an diesen Eigenschaften, nicht an einer Liste von Medien.
 */
export const traitValues = {
  attention: ["glance", "scan", "read", "interact", "watch", "immerse"],
  time: ["static", "sequential", "timed", "live"],
  space: ["flat", "object", "environment"],
  distance: ["hand", "screen", "room", "far"],
  output: ["print", "screen", "physical", "projection", "mixed"],
  canvas: ["fixed", "adaptive"],
  text: ["minimal", "short", "long"],
  sound: ["none", "present"],
  surroundings: ["own", "competitive"],
} as const;

export type TraitName = keyof typeof traitValues;
export type Traits = { [K in TraitName]: (typeof traitValues)[K][number] };
export const traitNames = Object.keys(traitValues) as TraitName[];

export const traitLabels: Record<TraitName, string> = {
  attention: "Aufmerksamkeit", time: "Zeit", space: "Raum", distance: "Entfernung", output: "Ausgabe",
  canvas: "Fläche", text: "Textmenge", sound: "Ton", surroundings: "Umfeld",
};

export const traitsSchema = z.strictObject(Object.fromEntries(
  traitNames.map(k => [k, z.enum(traitValues[k] as unknown as [string, ...string[]]).optional()]),
) as { [K in TraitName]: z.ZodOptional<z.ZodEnum<{ [V in Traits[K]]: V }>> }).describe(
  "Wie das Medium wahrgenommen wird. Nur bekannte Werte angeben. Fehlende Werte leitet Langvas ab und kennzeichnet sie als Annahme.");

export type TraitSource = "briefing" | "module" | "context" | "default";

/** Vorsichtige Standardwerte. Jede Nutzung wird als Annahme ausgewiesen. */
export const defaultTraits: Traits = {
  attention: "scan", time: "static", space: "flat", distance: "screen", output: "screen",
  canvas: "fixed", text: "short", sound: "none", surroundings: "own",
};

/** Abstand zweier Medien über ihre Eigenschaften (0 = gleich, 1 = in nichts gleich). */
export function traitDistance(a: Partial<Traits>, b: Partial<Traits>) {
  let total = 0, compared = 0;
  for (const k of traitNames) {
    const x = a[k], y = b[k];
    if (!x || !y) continue;
    compared++;
    if (x === y) continue;
    const values = traitValues[k] as readonly string[];
    // Geordnete Skalen: Nachbarn sind ähnlicher als Gegenpole.
    const ordered = k === "distance" || k === "text" || k === "attention";
    total += ordered ? Math.min(1, Math.abs(values.indexOf(x) - values.indexOf(y)) / 2) : 1;
  }
  return compared ? total / compared : 1;
}
