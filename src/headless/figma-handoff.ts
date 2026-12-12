import { z } from "zod";
import type { CreativeDirection } from "./creative";
import { DirectionError } from "./memory";
import { projectKey, inspectProject } from "./projects";

export const figmaInput = projectKey.extend({
  unit: z
    .enum(["mm", "cm", "px", "pt", "in"])
    .describe("Einheit im gespeicherten Entwurf. Vor der Umrechnung klären."),
  viewId: z
    .string()
    .regex(/^[a-zA-Z0-9_-]{1,80}$/)
    .optional(),
  expectedRevision: z.number().int().positive().optional().describe("Geprüfte Revision aus der Vorschau."),
});
export async function figmaHandoff(
  core: CreativeDirection,
  { unit, viewId, expectedRevision, ...key }: z.infer<typeof figmaInput>,
) {
  await core.brand(key.brandId);
  const current = await core.projects?.latest(key);
  if (!current) throw new DirectionError("Kein gespeicherter Stand. Zuerst save_project verwenden.");
  if (expectedRevision !== undefined && expectedRevision !== current.revision)
    throw new DirectionError("Stand geändert. Erneut abrufen und sichten.");
  const hand = await inspectProject(core, key, current.snapshot, true);
  const scale = { px: 1, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, pt: 96 / 72 }[unit];
  const mul = (x: number) => Math.round(x * scale * 1000) / 1000;
  const used = new Set<string>(),
    fonts = new Set<string>();
  const views = hand.snapshot.views
    .filter((v) => !viewId || v.id === viewId)
    .map((v) => ({
      ...v,
      width: mul(v.width),
      height: mul(v.height),
      layers: v.layers.map((l) => {
        const box = { x: mul(l.x), y: mul(l.y), width: mul(l.width), height: mul(l.height) };
        if (l.kind === "image") used.add(l.resource);
        if (l.kind !== "text") return { ...l, ...box };
        fonts.add(l.font + " " + l.style);
        return {
          ...l,
          ...box,
          size: mul(l.size),
          ...(l.outline
            ? { outline: { ...l.outline, width: mul(l.outline.width), offset: mul(l.outline.offset) } }
            : {}),
          ...(l.arc ? { arc: { ...l.arc, radius: mul(l.arc.radius) } } : {}),
        };
      }),
    }));
  if (!views.length) throw new DirectionError("Keine passende Ansicht für Figma.");
  return {
    ...hand,
    snapshot: { ...hand.snapshot, views, resources: hand.snapshot.resources.filter((r) => used.has(r.id)) },
    destination: "Figma",
    sourceRevision: current.revision,
    unit: "px",
    inputUnit: unit,
    scale,
    fonts: [...fonts],
    figmaWritten: false,
    instructions: [
      "In der separaten Figma-App Zieldatei und verfügbare Schriftschnitte prüfen. Fehlende Schriften vor einer Ersetzung melden.",
      "Neuen Frame neben bestehenden Arbeiten anlegen. Ebenen von hinten nach vorn, Texte editierbar, tracking in Prozent. Rotation um die linke obere Ecke.",
      "Bildaufträge über get_visual und jobId auflösen. Vorschauen als Entwurf kennzeichnen. Logos und Produktionsbilder nur aus freigegebenen Originalen einsetzen.",
      "Screenshot der neuen Frames mit Briefing und Markenbildern vergleichen. Erst nach Sichtprüfung den verifizierten Figma-Link nennen.",
    ],
  };
}
