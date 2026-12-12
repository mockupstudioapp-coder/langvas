import { provenance } from "./sources";
import { z } from "zod";

const hex = z.string().regex(/^#[0-9a-f]{6}$/i);
export const visualInput = z.strictObject({
  family: z.string().trim().min(1).max(160).optional(),
  weight: z.number().min(1).max(1000).optional(),
  leadingPct: z.number().positive().max(1000).optional(),
  trackingPct: z.number().min(-100).max(1000).optional(),
  outline: z.boolean().optional(),
  ground: hex.optional(), foreground: hex.optional(), accent: hex.optional(),
  palette: z.array(hex).max(6).optional(),
  grid: z.array(z.number().min(0).max(255)).length(16).optional()
    .describe("Mittlere Helligkeit je Feld im 4×4-Raster, zeilenweise."),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  originId: z.string().trim().min(1).max(256).optional()
    .describe("Gemeinsame Vorlage innerhalb der Quelle. Keine IDs einzelner wiederverwendeter Buttons."),
}).describe("Sichtbare Messwerte pro Motiv. Schrift und Vordergrund beziehen sich auf die prägende Überschrift. Unbekannte Werte auslassen.");
export type Visual = z.infer<typeof visualInput>;

type Route = { source: string; brandId?: string; productIds: string[]; bucket: string };
const rgb = (c: string) => [1,3,5].map(i => parseInt(c.slice(i,i+2),16));
function prepare(v: Visual) {
  const colors = [v.ground,v.foreground,v.accent,...v.palette ?? []].flatMap((hex,role) => {
    if (!hex) return [];
    const c = rgb(hex);
    return Math.max(...c) - Math.min(...c) >= 32 ? [{ role, c }] : [];
  });
  const family = v.family?.normalize("NFKC").toLowerCase();
  const grid = v.grid && Math.max(...v.grid) - Math.min(...v.grid) >= 32 ? v.grid : undefined;
  return { family, colors, grid, weight:v.weight, leading:v.leadingPct, tracking:v.trackingPct, outline:v.outline };
}
type Features = ReturnType<typeof prepare>;
function near(a: number[], b: number[]) {
  return Math.abs(a[0]-b[0]) + Math.abs(a[1]-b[1]) + Math.abs(a[2]-b[2]) <= 48;
}

// Each dimension votes once. Unknown measurements contribute no agreement.
function compare(a: Features, b: Features) {
  const evidence: string[] = [];
  if (a.family && b.family) {
    if (a.family !== b.family) return [];
    evidence.push("family");
  }
  if (a.outline !== undefined && b.outline !== undefined) {
    if (a.outline !== b.outline) return [];
    if (a.outline) evidence.push("outline");
  }
  if (a.weight && b.weight && Math.abs(a.weight-b.weight) <= 50 &&
      a.leading && b.leading && Math.abs(a.leading-b.leading) <= 4 &&
      a.tracking !== undefined && b.tracking !== undefined && Math.abs(a.tracking-b.tracking) <= 0.6) {
    evidence.push("type-setting");
  }
  if (a.colors.some(x => b.colors.some(y =>
    (x.role >= 3 || y.role >= 3 || x.role === y.role) && near(x.c,y.c)))) evidence.push("color");
  if (a.grid && b.grid && a.grid.reduce((s,n,i) => s+Math.abs(n-b.grid![i]),0)/16 <= 12) {
    evidence.push("layout");
  }
  return evidence;
}

// Separate encoders can shift edge pixels slightly, even for the same artwork.
// Only collapse measured rasters with nearly identical grids and dominant colors.
function similarExport(a: Visual, b: Visual) {
  if (!a.grid || !b.grid || !a.palette?.length || !b.palette?.length) return false;
  if (!a.grid.every((n,i) => Math.abs(n-b.grid![i]) <= 2)) return false;
  const colors = (v: Visual) => v.palette!.slice(0,2).sort();
  const left = colors(a), right = colors(b);
  return left.length === right.length && left.every((c,i) =>
    rgb(c).every((n,j) => Math.abs(n-rgb(right[i])[j]) <= 5));
}

type Item = { index: number; features: Features; key: string };
type Cluster = { items: Item[]; evidence: string[] };

export function visualGroups(inputs: { visual?: Visual }[], routes: Route[], excluded: number[]) {
  const blocked = new Set(excluded);
  const missing: number[] = [];
  const items: Item[] = [];
  inputs.forEach(({ visual }, index) => {
    if (blocked.has(index)) return;
    if (!visual) { missing.push(index); return; }
    const features = prepare(visual);
    items.push({ index, features, key: JSON.stringify(features) });
  });
  // Stable order, independent of source labels. Require the same two or more
  // dimensions across every pair, so an intermediary can't bridge two styles.
  items.sort((a,b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const clusters: Cluster[] = [];
  for (const item of items) {
    let best: { cluster: Cluster; common: string[] } | undefined;
    for (const cluster of clusters) {
      let common = cluster.evidence;
      for (const other of cluster.items) {
        const match = compare(item.features,other.features);
        common = common.filter(key => match.includes(key));
        if (common.length < 2) break;
      }
      if (common.length >= 2 && common.length > (best?.common.length ?? 0)) best = { cluster, common };
    }
    if (best) {
      best.cluster.items.push(item);
      best.cluster.evidence = best.common;
    } else clusters.push({ items:[item], evidence:compare(item.features,item.features) });
  }

  const candidates = clusters.filter(c => c.items.length > 1).map(({ items, evidence }) => {
    const indices = items.map(i => i.index).sort((a,b) => a-b);
    const brandIds = [...new Set(indices.flatMap(i => routes[i].brandId ?? []))].sort();
    const productIds = [...new Set(indices.flatMap(i => routes[i].productIds))].sort();
    const sources = new Set(indices.map(i => routes[i].source)).size;
    const rows = indices.map(i => {
      const { fingerprint, originId } = inputs[i].visual!;
      const frameId = fingerprint ?? JSON.stringify([routes[i].source,inputs[i].visual]);
      return { frameId, layerId:String(i), originId:originId ? JSON.stringify([routes[i].source,originId]) : undefined };
    });
    const representatives: number[] = [];
    const copies = new Map<string,string>();
    for (const [pos,row] of rows.entries()) {
      const current = inputs[indices[pos]].visual!;
      if (!current.grid || copies.has(row.frameId)) continue;
      const same = representatives.find(j => similarExport(current, inputs[indices[j]].visual!));
      if (same === undefined) representatives.push(pos);
      else copies.set(row.frameId,rows[same].frameId);
    }
    const trace = provenance(rows,copies);
    const byExample = new Map<string,number[]>();
    for (const row of rows) {
      const key = trace(row);
      const list = byExample.get(key) ?? [];
      list.push(Number(row.layerId));
      byExample.set(key,list);
    }
    const exampleIndices = [...byExample.values()];
    return { indices, evidence, brandIds, productIds, sources, examples:exampleIndices.length, exampleIndices,
      contextual: indices.filter(i => routes[i].bucket === "contextual") };
  });
  const groups = candidates.map(group => ({
    ...group,
    flags: [
      ...(group.examples === 1 ? ["possible-copies"] : []),
      ...(group.contextual.length ? ["campaign-context"] : []),
      ...(group.productIds.length > 1 ? ["multiple-products"] : []),
      ...(candidates.some(other => other !== group && other.productIds.some(id => group.productIds.includes(id)))
        ? ["product-has-other-styles"] : []),
      ...(group.brandIds.length > 1 ? ["multiple-profiles"] : []),
      ...(candidates.some(other => other !== group && other.brandIds.some(id => group.brandIds.includes(id)))
        ? ["profile-has-other-styles"] : []),
    ],
  }));
  return { groups, missing, isolated: clusters.filter(c => c.items.length === 1).map(c => c.items[0].index).sort((a,b) => a-b),
    policy: "Ähnlichkeiten sind Vorschläge. Kopien, Kampagnen und gemeinsame Profile prüfen. Keine Zuordnung oder Freigabe durch Ähnlichkeit." };
}
