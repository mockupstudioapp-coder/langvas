import { z } from "zod";
import { brandId, DirectionError } from "./memory";

const id = z.string().trim().min(1).max(100);
const size = z.number().positive().max(100000);
const snapshot = z.strictObject({
  version: id, width: size, height: size,
  layers: z.array(z.strictObject({
    id: id.describe("In beiden Versionen dieselbe logische ID verwenden, z. B. product."),
    x: z.number(), y: z.number(), width: size, height: size,
    family: id.optional(), fontSize: size.optional(), weight: z.number().int().min(1).max(1000).optional(),
    color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
  })).max(150),
});

export const comparison = z.strictObject({ brandId, designId: id, draft: snapshot, final: snapshot });
type Snapshot = z.infer<typeof snapshot>;

function measure(frame: Snapshot) {
  const layers = new Map<string, Record<string, string | number | undefined>>();
  for (const l of frame.layers) {
    if (layers.has(l.id)) throw new DirectionError("Ebenen-IDs müssen pro Fassung eindeutig sein.");
    // Bounding boxes relative to the frame, not pixel masks or a judgement of salience.
    const pct = (v: number) => Math.round(v * 10000) / 100;
    layers.set(l.id, {
      xPct: pct(l.x / frame.width), yPct: pct(l.y / frame.height),
      widthPct: pct(l.width / frame.width), heightPct: pct(l.height / frame.height),
      family: l.family, fontSizePctOfWidth: l.fontSize === undefined ? undefined : pct(l.fontSize / frame.width),
      weight: l.weight, color: l.color?.toUpperCase(),
    });
  }
  return layers;
}

/** Pure observation. Only a separate, user-requested record_feedback can start a proposal. */
export function compareDesigns(input: z.infer<typeof comparison>) {
  if (input.draft.version === input.final.version) throw new DirectionError("Zwei unterschiedliche Fassungen angeben.");
  const a = measure(input.draft), b = measure(input.final);
  const added = [...b.keys()].filter(k => !a.has(k));
  const removed = [...a.keys()].filter(k => !b.has(k));
  const changes = [...a].flatMap(([id, before]) => {
    const after = b.get(id);
    if (!after) return [];
    return Object.keys(before).flatMap(field => {
      const from = before[field], to = after[field];
      if (from === undefined || to === undefined || from === to) return [];
      return [{ id, field, from, to }];
    });
  });
  return {
    brandId: input.brandId, designId: input.designId, draft: input.draft.version, final: input.final.version,
    added, removed, changes,
    interpretation: "Geometrie in Prozent des jeweiligen Frames. Nur gemeinsame Eigenschaften derselben Ebenen-ID verglichen. Welche Änderung war beabsichtigt und wo soll sie künftig gelten?",
  };
}
