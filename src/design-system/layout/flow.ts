import { layerChange, type Change } from "@/contract/changes";
import type { Design, Layer, Page, TextLayer } from "@/contract/design";

/**
 * Der Archetyp hilft beim Bearbeiten weiter: Wird ein Text länger (z. B. die Headline
 * zweizeilig), bekommt sein Rahmen die nötige Höhe, und was darunter steht, rückt nach.
 * Bewusst platzierte Ebenen (pinned) bleiben stehen. Text ändert sich dabei nie.
 *
 * Unten ausgerichtete Texte (Headline auf der Linie) wachsen zuerst nach oben, solange
 * darüber Platz ist; sonst wächst der Rahmen nach unten und die Ebenen darunter rücken nach.
 * Passt das nicht mehr auf die Seite, gibt es keine Flow-Variante (dann greifen die anderen).
 */

const EPS = 0.5;
const GAP = { pt: 10, px: 28 };
/** Weißraum zwischen Blöcken wird beim Nachrücken höchstens bis auf diesen Abstand aufgebraucht. */
const MIN_GAP = { pt: 16, px: 40 };

const overlapsX = (a: Layer, b: Layer) => a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS;
/** Flächen, die als Hintergrund dienen (Kreis, Ring, Vollflächen), ziehen nicht mit. */
const isBackdrop = (page: Page, l: Layer) => l.type === "shape" && (l.h >= page.height * 0.25 || l.w >= page.width * 0.9 || l.y < 0);
/** Hindernis nach oben: alles Sichtbare außer reinen Konturen (Ring) und seitenfüllenden Flächen. Weiß auf Lime wäre unlesbar. */
const blocksAbove = (page: Page, l: Layer) => !(l.type === "shape" && (!l.fill || (l.w >= page.width * 0.9 && l.h >= page.height * 0.9)));

export interface FlowResult {
  label: string;
  changes: Change[];
  /** Ebenen, die nachgerückt sind (Namen), und bewusst platzierte, die stehen blieben. */
  moved: string[];
  kept: string[];
}

export function flowGrow(design: Design, page: Page, layer: TextLayer, needH: number): FlowResult | null {
  // Pillen und Etiketten (Text mit Fläche) wachsen nicht: dort hilft nur kleiner oder kürzer
  if (layer.pinned || needH <= EPS || layer.style.background) return null;
  const need = Math.ceil(needH + 1);
  const all = page.layers.filter((l) => l.id !== layer.id && !l.hidden);
  const visible = all.filter((l) => !isBackdrop(page, l));
  const topLimit = page.safeZone?.top ?? 0;
  const bottomLimit = page.height - (page.safeZone?.bottom ?? 0);
  const gap = GAP[page.unit];

  // 1. Unten ausgerichtet: nach oben wachsen, wenn darüber Platz ist
  if (layer.style.verticalAlign === "bottom") {
    // Alles, was oberhalb beginnt und seitlich überlappt (auch der Akzent-Kreis), begrenzt das Wachstum
    const above = all.filter((l) => l.y < layer.y - EPS && overlapsX(l, layer) && blocksAbove(page, l));
    const ceiling = Math.max(topLimit, ...above.map((l) => l.y + l.h + gap));
    if (layer.y - need >= ceiling - EPS) {
      return {
        label: `${layer.name}: Rahmen wächst nach oben`,
        changes: [layerChange(design, page.id, layer.id, { y: round1(layer.y - need), h: round1(layer.h + need) })],
        moved: [],
        kept: [],
      };
    }
  }

  // 2. Nach unten wachsen. Darunter rückt nach, was sonst zu nah käme: Weißraum fängt zuerst
  //    auf (bis auf einen Mindestabstand), bewusst Platziertes bleibt stehen und schiebt nicht weiter.
  const bottom = layer.y + layer.h;
  if (bottom + need > bottomLimit + EPS) return null;
  const minGap = MIN_GAP[page.unit];
  type Pusher = { x: number; w: number; origBottom: number; newBottom: number };
  const pushers: Pusher[] = [{ x: layer.x, w: layer.w, origBottom: bottom, newBottom: bottom + need }];
  const candidates = visible.filter((l) => l.y >= bottom - EPS).sort((a, b) => a.y - b.y);
  const delta = new Map<string, number>();
  const kept: Layer[] = [];
  for (const f of candidates) {
    let req = f.y;
    for (const m of pushers) {
      if (!(m.x < f.x + f.w - EPS && f.x < m.x + m.w - EPS) || f.y < m.origBottom - EPS) continue;
      req = Math.max(req, m.newBottom + Math.min(f.y - m.origBottom, minGap));
    }
    const d = req - f.y;
    if (d <= EPS) continue;
    if (f.pinned) {
      kept.push(f);
      continue;
    }
    delta.set(f.id, d);
    pushers.push({ x: f.x, w: f.w, origBottom: f.y + f.h, newBottom: f.y + f.h + d });
  }
  // Was in derselben Zeile steht wie ein Nachrückender (z. B. Logo neben Kontakt), rückt mit
  for (const f of candidates) {
    if (delta.has(f.id) || f.pinned) continue;
    const row = candidates.filter((m) => delta.has(m.id) && m.y < f.y + f.h - EPS && f.y < m.y + m.h - EPS);
    if (row.length) delta.set(f.id, Math.max(...row.map((m) => delta.get(m.id)!)));
  }
  const moving = candidates.filter((l) => delta.has(l.id));
  if (moving.some((l) => l.y + l.h + delta.get(l.id)! > bottomLimit + EPS)) return null;

  const changes = [
    layerChange(design, page.id, layer.id, { h: round1(layer.h + need) }),
    ...moving.map((l) => layerChange(design, page.id, l.id, { y: round1(l.y + delta.get(l.id)!) })),
  ];
  const names = moving.filter((l) => l.type !== "shape").map((l) => l.name);
  return {
    label: names.length ? `${layer.name} höher, ${names.join(", ")} ${names.length === 1 ? "rückt" : "rücken"} nach` : `${layer.name}: Rahmen höher`,
    changes,
    moved: moving.map((l) => l.name),
    kept: kept.map((l) => l.name),
  };
}

const round1 = (n: number) => Math.round(n * 10) / 10;
