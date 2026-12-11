import type { ObjectRole } from "@/contract/object-info";

export interface Mask {
  id: string;
  role: ObjectRole;
  alpha: Uint8Array;
}

export function measureMask(alpha: Uint8Array, width: number, height: number) {
  if (alpha.length !== width * height || !alpha.length) throw Error("Ungültiges Maskenraster");
  let left = width, right = -1, top = height, bottom = -1, sum = 0;
  for (let i = 0; i < alpha.length; i++) {
    sum += alpha[i];
    if (alpha[i] < 16) continue;
    const x = i % width, y = Math.floor(i / width);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  return {
    coverage: sum / (alpha.length * 255),
    bounds: right < 0 ? null : {
      x: left / width, y: top / height, w: (right + 1 - left) / width, h: (bottom + 1 - top) / height,
    },
  };
}

/** Back to front, already transformed and clipped to the page. No semantic guesses. */
export function composition(stack: Mask[], width: number, height: number) {
  const subjects = stack.filter(m => m.role !== "background");
  const objects = subjects.map(({id, role, alpha}) => ({ id, role, ...measureMask(alpha, width, height) }));
  const overlaps = [];
  for (let j = 1; j < subjects.length; j++) {
    for (let i = 0; i < j; i++) {
      const back = subjects[i], front = subjects[j];
      let shared = 0;
      for (let k = 0; k < back.alpha.length; k++) shared += back.alpha[k] * front.alpha[k];
      if (shared) overlaps.push({ back: back.id, front: front.id, coverage: shared / (255 * 255 * width * height) });
    }
  }
  return { objects, overlaps };
}
export type Composition = ReturnType<typeof composition>;

/** One vote per campaign, irrespective of how many products it contains. */
export function summarizeComposition(samples: Composition[]) {
  const pairs = samples.filter(s => ["type", "product"].every(role => s.objects.some(o => o.role === role && o.bounds)));
  const hits = pairs.filter(s => s.overlaps.some(pair => {
    const role = (id: string) => s.objects.find(o => o.id === id)?.role;
    return role(pair.back) === "type" && role(pair.front) === "product";
  }));
  return { samples: samples.length, eligible: pairs.length, productOverType: pairs.length ? hits.length / pairs.length : null };
}
