import { z } from "zod";
import { DirectionError } from "./memory";
import { inspectSources, provenance, sourceInput } from "./sources";

const id = z.string().trim().min(1).max(128);
const length = z.number().min(0.001).max(1e6);
const coord = z.number().min(-1e6).max(1e6);
const hex = z.string().regex(/^#[0-9a-f]{6}$/i);
const element = z.strictObject({
  layerId: id, originId: id.optional(), role: id,
  variant: id.optional().describe("Wiederkehrende Variante derselben Rolle, z. B. Sorte oder Artikel. Bei Unsicherheit weglassen."),
  x: coord, y: coord, width: length, height: length,
  rotation: z.number().min(-360).max(360).optional(),
  fill: hex.optional().describe("Nur eindeutig gemessene deckende Vollfarbe. Bei Bild, Verlauf oder Mischfarbe weglassen."),
  stroke: hex.optional(),
  on: id.optional().describe("ID der direkt darunterliegenden Farbfläche, falls eindeutig. Keine Ableitung allein aus Rechtecken."),
});
const layout = z.strictObject({
  frameId: id, context: id, width: length, height: length,
  groundId: id.optional().describe("ID der Grundfläche, sofern in layers enthalten. Von Überlappungen ausnehmen."),
  layers: z.array(element).min(1).max(80).describe("Ausgewählte Ebenen von hinten nach vorn. Achsenparallele Boxen relativ zur untersuchten Fläche, Winkel in Grad."),
});
export const compositionInput = sourceInput.extend({
  layouts: z.array(layout).min(1).max(60),
  notes: z.array(z.strictObject({
    frameId: id, layerId: id, kind: z.enum(["intended", "provisional"]),
    evidence: z.string().trim().min(1).max(360),
  })).max(60).default([]).describe("Aussagen aus Leitfäden separat belegen. Offene Freigaben als provisional kennzeichnen."),
});

type Layout = z.infer<typeof layout>;
type Layer = z.infer<typeof element>;
const percent = (v: number) => Math.round(v * 10000) / 100;
const key = (v: string) => v.toLowerCase().normalize("NFC");
const distinct = <T>(items: T[]) => [...new Set(items)];
function bounds(l: Layer, frame: Layout) {
  const x = Math.max(0, l.x), y = Math.max(0, l.y);
  const right = Math.min(frame.width, l.x + l.width), bottom = Math.min(frame.height, l.y + l.height);
  if (right <= x || bottom <= y) return null;
  return { x, y, right, bottom, area: (right - x) * (bottom - y) };
}

function measure(layout: Layout, bucket: string) {
  const { width, height, frameId, context } = layout;
  if (layout.groundId && layout.groundId !== layout.layers[0].layerId) {
    throw new DirectionError("Die Grundfläche muss die erste Ebene sein.");
  }
  const previous = new Map<string, { box: NonNullable<ReturnType<typeof bounds>>; layer: Layer }>();
  const outside: string[] = [];
  const overlaps = [];
  let overlapCount = 0;
  const relations = new Map<string, { role: string; variant: string; pairs: number; intersecting: number;
    minBackPct: number | null; maxBackPct: number | null }>();
  const samples = [];
  for (const layer of layout.layers) {
    const { role, layerId, originId, on } = layer;
    const box = bounds(layer, layout);
    if (!box) { outside.push(layerId); continue; }
    const under = on ? previous.get(on) : undefined;
    if (on && (!under || under.box.x > box.x || under.box.y > box.y ||
      under.box.right < box.right || under.box.bottom < box.bottom)) {
      throw new DirectionError("Die angegebene Unterlage muss dahinter liegen und die Box im Ausschnitt einschließen.");
    }
    // A label inside a button inside a panel does not create depth with either surface.
    const surfaces = new Set<string>();
    for (let id = on; id; id = previous.get(id)?.layer.on) surfaces.add(id);
    for (const [back, other] of previous) {
      if (surfaces.has(back) || layout.groundId === back) continue;
      const dx = Math.min(box.right, other.box.right) - Math.max(box.x, other.box.x);
      const dy = Math.min(box.bottom, other.box.bottom) - Math.max(box.y, other.box.y);
      if (layer.variant && other.layer.variant && key(role) === key(other.layer.role)) {
        const variant = key(layer.variant) === key(other.layer.variant) ? "same" : "different";
        const group = JSON.stringify([key(role), variant]);
        const stats = relations.get(group) ?? { role, variant, pairs: 0, intersecting: 0, minBackPct: null, maxBackPct: null };
        stats.pairs++;
        if (dx > 0 && dy > 0) {
          const pct = percent(dx * dy / other.box.area);
          stats.intersecting++;
          stats.minBackPct = Math.min(stats.minBackPct ?? pct, pct);
          stats.maxBackPct = Math.max(stats.maxBackPct ?? pct, pct);
        }
        relations.set(group, stats);
      }
      if (dx <= 0 || dy <= 0) continue;
      overlapCount++;
      if (overlaps.length < 80) overlaps.push({ back, front: layerId,
        backPct: percent(dx * dy / other.box.area), frontPct: percent(dx * dy / box.area) });
    }
    previous.set(layerId, { box, layer });
    samples.push({
      frameId, layerId, context, bucket, role, originId, on, variant: layer.variant,
      fill: layer.fill?.toUpperCase(), stroke: layer.stroke?.toUpperCase(),
      surface: under?.layer.fill?.toUpperCase(), surfaceRole: under?.layer.role,
      rotation: layer.rotation, boxAreaPct: percent(box.area / (width * height)),
      widthPct: percent((box.right - box.x) / width), heightPct: percent((box.bottom - box.y) / height),
      centerXPct: percent((box.x + box.right) / (2 * width)), centerYPct: percent((box.y + box.bottom) / (2 * height)),
      clipped: layer.x < 0 || layer.y < 0 || layer.x + layer.width > width || layer.y + layer.height > height,
    });
  }
  return { frameId, context, bucket, samples, outside, overlaps, overlapCount, relations: [...relations.values()], truncated: overlaps.length < overlapCount };
}

type Sample = ReturnType<typeof measure>["samples"][number];
function groupBy<T>(items: T[], get: (row: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const id = get(item);
    const group = groups.get(id) ?? [];
    group.push(item);
    groups.set(id, group);
  }
  return [...groups.values()];
}

export function analyzeComposition(input: z.infer<typeof compositionInput>) {
  const index = inspectSources(input);
  const frames = new Map(index.pages.flatMap(p => p.frames.map(f => [f.id, f.bucket] as const)));
  const copies = new Map(index.possibleCopies.flatMap(ids => ids.map(id => [id, ids[0]] as const)));
  const excluded: { frameId: string; reason: string }[] = [];
  function source(frameId: string, guide: boolean) {
    const bucket = frames.get(frameId);
    if (!bucket) throw new DirectionError("Unbekannter Frame im Quellenverzeichnis.");
    if (guide ? bucket === "guide" : ["unknown", "current", "contextual"].includes(bucket)) return bucket;
    excluded.push({ frameId, reason: bucket });
  }
  const seen = new Set<string>();
  const register = (id: string) => {
    if (seen.has(id)) throw new DirectionError("Ebenen-ID mehrfach belegt.");
    seen.add(id);
  };
  const notes = input.notes.filter(n => { register(n.layerId); return source(n.frameId, true); });
  const layouts = input.layouts.flatMap(l => {
    l.layers.forEach(n => register(n.layerId));
    const bucket = source(l.frameId, false);
    return bucket ? [measure(l, bucket)] : [];
  });
  const samples = layouts.flatMap(l => l.samples);
  const scope = (s: Sample) => [key(s.context), s.bucket];
  const profiles = groupBy(samples, s => JSON.stringify([...scope(s), key(s.role)])).map(rows => {
    const { context, bucket, role } = rows[0];
    const rep = provenance(rows, copies);
    const count = (items: Sample[]) => distinct(items.map(rep)).length;
    const boxes = rows.map(r => r.boxAreaPct);
    const pairs = groupBy(rows.filter(r => r.fill || r.stroke),
      r => JSON.stringify([r.fill, r.stroke, r.surface, r.surfaceRole])).map(group => {
      const { fill, stroke, surface, surfaceRole } = group[0];
      return { fill, stroke, surface, surfaceRole, instances: group.length, independentSources: count(group),
        layers: group.map(r => r.layerId) };
    });
    return { context, bucket, role, instances: rows.length, independentSources: count(rows), pairs,
      boxAreaPct: { min: Math.min(...boxes), max: Math.max(...boxes) } };
  });
  const colors = groupBy(samples.flatMap(s => (["fill", "stroke"] as const).flatMap(channel =>
    s[channel] ? [{ sample: s, channel, color: s[channel] }] : [])),
    r => JSON.stringify([...scope(r.sample), r.color])).map(group => ({
    context: group[0].sample.context, bucket: group[0].sample.bucket, color: group[0].color,
    fills: distinct(group.filter(r => r.channel === "fill").map(r => r.sample.role)),
    strokes: distinct(group.filter(r => r.channel === "stroke").map(r => r.sample.role)),
  }));
  return { notes, layouts, profiles, colors, excluded,
    policy: "Boxen im Ausschnitt, keine Pixelanteile oder nachgewiesenen Verdeckungen. Paarungen sind belegt, Absichten nur aus Leitfaden oder Feedback ableiten. Vorlagen können in mehreren Paarungen vorkommen. Keine Markenfreigabe.",
  };
}
