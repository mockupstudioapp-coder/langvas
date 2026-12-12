import { z } from "zod";
import { snapshot, projectKey, inspectProject } from "./projects";
import { DirectionError } from "./memory";
import type { CreativeDirection } from "./creative";

const viewId = snapshot.shape.views.unwrap().element.shape.id;
export const critiqueSpec = projectKey.extend({
  snapshot,
  compare: z.array(viewId).min(2).max(8).describe("Nur echte Alternativen für denselben Zweck vergleichen."),
});
type View = z.infer<typeof snapshot>["views"][number];

// Compare geometry independent of text content, IDs, colours and resource identity.
// Full-frame images alone give no evidence about the layout inside the pixels.
function geometry(v: View) {
  return v.layers
    .filter((l) => l.kind !== "fill")
    .map((l) => ({
      kind: l.kind,
      rotation: l.rotation ?? 0,
      rect: [l.x / v.width, l.y / v.height, l.width / v.width, l.height / v.height],
    }))
    .sort((a, b) => a.kind.localeCompare(b.kind) || a.rect[1] - b.rect[1] || a.rect[0] - b.rect[0]);
}
function compare(a: View, b: View) {
  const x = geometry(a),
    y = geometry(b);
  const pair = { views: [a.id, b.id] };
  if ([x, y].some((ls) => ls.length === 0 || (ls.length === 1 && ls[0].kind === "image")))
    return { ...pair, layout: "unknown", next: "Flache oder fehlende Ebenen. Beide Motive im Bild ansehen." };
  const aligned = x.length === y.length && x.every((l, i) => y[i].kind === l.kind);
  if (!aligned)
    return {
      ...pair,
      layout: "different-structure",
      next: "Andere Ebenenstruktur. Prüfe, ob sich auch der erste Eindruck ändert.",
    };
  const delta = Math.max(...x.flatMap((l, i) => l.rect.map((n, j) => Math.abs(n - y[i].rect[j]))));
  const angle = Math.max(
    ...x.map((l, i) => {
      const a = Math.abs(l.rotation - y[i].rotation);
      return Math.min(a, 360 - a);
    }),
  );
  const same = delta <= 0.02 + Number.EPSILON && angle <= 2;
  return {
    ...pair,
    layout: same ? "similar" : "different-bounds",
    maxRotationDegrees: angle,
    maxDeltaPct: Math.round(delta * 1000) / 10,
    next: same
      ? "Bei gewünschter Vielfalt auch Größenverhältnis, Blickführung oder Text-Bild-Beziehung öffnen."
      : "Prüfe, ob die Verschiebung die inhaltliche Idee verändert.",
  };
}
export async function critique(core: CreativeDirection, input: unknown) {
  const { snapshot, compare: ids, ...key } = critiqueSpec.parse(input);
  const checked = await inspectProject(core, key, snapshot);
  const views = ids.map((id) => snapshot.views.find((v) => v.id === id));
  if (new Set(ids).size !== ids.length || views.some((v) => !v))
    throw new DirectionError("Verschiedene vorhandene Ansichten wählen.");
  const pairs = views.flatMap((v, i) => views.slice(i + 1).map((w) => compare(v!, w!)));
  return {
    intent: snapshot.intent,
    issues: checked.issues,
    pairs,
    method:
      "Vergleich normierter Ebenenrahmen mit zwei Prozent und zwei Grad Toleranz. Keine Pixelanalyse oder Bewertung der Idee.",
    observations: snapshot.critique?.filter((o) => ids.includes(o.view)) ?? [],
    next: "Sichte alle Varianten. Begründe getrennt Zweck, Markenpassung, Idee, Komposition und Ausführung. Bewahre funktionierende Teile. Speichere eigene Beobachtungen als Projektkritik. Menschliches Feedback separat erfassen.",
  };
}
