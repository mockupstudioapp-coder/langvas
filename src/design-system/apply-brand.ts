import { findAsset, resolveColor, type BrandKit } from "@/contract/brand-kit";
import { layerChange, type Change, type LayerPatch } from "@/contract/changes";
import type { Design, Layer, Page } from "@/contract/design";
import { getBrandKit } from "@/design-system/kits";
import { parseHex } from "@/design-system/lint/color";

/**
 * „Marke anwenden“ (Screen I): ein fertiges Design nachträglich auf ein Design System
 * bringen. Texte und Aufbau bleiben, es ändern sich nur Farben, Logo und Bilder.
 * Jede Gruppe lässt sich einzeln an- und abwählen. Übernommen wird alles als EIN
 * Verlaufsschritt, also auch mit einem Klick wieder rückgängig.
 */

export type BrandGroupId = "colors" | "logo";

export interface BrandSwatch {
  from: string;
  to: string;
}

export interface BrandGroup {
  id: BrandGroupId;
  label: string;
  detail: string;
  swatches: BrandSwatch[];
  /** Wie viele Stellen sich ändern. */
  count: number;
  /** false: in diesem Layout nicht möglich (z. B. kein Platz fürs Logo). */
  available: boolean;
}

/** Was nicht zum Design System passt und vorerst ausgeblendet wird. „Behalten“ lässt es stehen. */
export interface BrandOpenItem {
  key: string;
  pageId: string;
  layerId: string;
  title: string;
  detail: string;
}

export interface BrandApplyPlan {
  fromKitId: string;
  toKitId: string;
  toName: string;
  groups: BrandGroup[];
  open: BrandOpenItem[];
  /** Was gleich bleibt, in Worten. */
  keeps: string[];
  /** Abweichungen vom Design System insgesamt (für „gegen Nordlicht geprüft · n Abweichungen“). */
  deviations: number;
}

export interface BrandChoice {
  groups: Record<BrandGroupId, boolean>;
  /** Keys offener Punkte, die trotzdem bleiben sollen. */
  keep: string[];
}

type ColorRef = { pageId: string; layerId: string | null; field: "background" | "color" | "fill" | "stroke"; value: string };

/** Alle Farbangaben eines Designs: Seitenhintergründe und Farben der Ebenen. */
function colorRefs(design: Design): ColorRef[] {
  const out: ColorRef[] = [];
  for (const p of design.pages) {
    out.push({ pageId: p.id, layerId: null, field: "background", value: p.background });
    for (const l of p.layers) {
      if (l.type === "text") {
        out.push({ pageId: p.id, layerId: l.id, field: "color", value: l.style.color });
        if (l.style.background) out.push({ pageId: p.id, layerId: l.id, field: "background", value: l.style.background });
      } else if (l.type === "shape") {
        if (l.fill) out.push({ pageId: p.id, layerId: l.id, field: "fill", value: l.fill });
        if (l.stroke) out.push({ pageId: p.id, layerId: l.id, field: "stroke", value: l.stroke });
      } else if (l.type === "logo") out.push({ pageId: p.id, layerId: l.id, field: "color", value: l.color });
    }
  }
  return out;
}

const rgbKey = (hex: string) => hex.slice(0, 7).toUpperCase();
const alphaOf = (hex: string) => (hex.length === 9 ? hex.slice(7) : "");

function nearestToken(kit: BrandKit, hex: string): string {
  const c = parseHex(hex);
  let best = "";
  let bestD = Infinity;
  for (const [k, v] of Object.entries(kit.colors)) {
    const t = parseHex(v);
    const d = (c.r - t.r) ** 2 + (c.g - t.g) ** 2 + (c.b - t.b) ** 2;
    if (d < bestD) (bestD = d), (best = k);
  }
  return `brand.${best}`;
}

/** Neue Farbangabe im Ziel-System. Tokens bleiben Tokens, fremde Hex-Farben gehen auf das nächste Token. */
function mapColor(value: string, from: BrandKit, to: BrandKit): string {
  if (value.startsWith("brand.")) {
    const key = value.slice(6);
    return key in to.colors ? value : nearestToken(to, resolveColor(from, value)!);
  }
  const palette = new Set(Object.values(to.colors).map(rgbKey));
  if (palette.has(rgbKey(value))) return value; // z. B. Weiß mit Transparenz
  const token = nearestToken(to, value);
  const a = alphaOf(value);
  return a ? `${to.colors[token.slice(6)]}${a}` : token;
}

/** Farben einfrieren: Tokens werden zu den Hex-Werten des bisherigen Systems (Farben bleiben, wie sie sind). */
function freezeColor(value: string, from: BrandKit): string {
  return value.startsWith("brand.") ? resolveColor(from, value)! : value;
}

function colorPatches(design: Design, fn: (v: string) => string): { pages: Record<string, string>; layers: Map<string, LayerPatch> } {
  const pages: Record<string, string> = {};
  const layers = new Map<string, LayerPatch>();
  for (const p of design.pages) {
    const bg = fn(p.background);
    if (bg !== p.background) pages[p.id] = bg;
    for (const l of p.layers) {
      const patch = layerColorPatch(l, fn);
      if (patch) layers.set(`${p.id}/${l.id}`, patch);
    }
  }
  return { pages, layers };
}

function layerColorPatch(l: Layer, fn: (v: string) => string): LayerPatch | null {
  if (l.type === "text") {
    const color = fn(l.style.color);
    const background = l.style.background ? fn(l.style.background) : undefined;
    if (color === l.style.color && background === l.style.background) return null;
    return { style: { ...l.style, color, ...(background !== undefined ? { background } : {}) } };
  }
  if (l.type === "shape") {
    const patch: LayerPatch = {};
    if (l.fill && fn(l.fill) !== l.fill) patch.fill = fn(l.fill);
    if (l.stroke && fn(l.stroke) !== l.stroke) patch.stroke = fn(l.stroke);
    return Object.keys(patch).length ? patch : null;
  }
  if (l.type === "logo" && fn(l.color) !== l.color) return { color: fn(l.color) };
  return null;
}

function logoLayers(design: Design): { page: Page; layer: Layer }[] {
  return design.pages.flatMap((page) => page.layers.filter((l) => l.type === "logo").map((layer) => ({ page, layer })));
}

export function planBrandApply(design: Design, to: BrandKit): BrandApplyPlan {
  const from = getBrandKit(design.brandKit);

  // Farben: jede Angabe, deren sichtbare Farbe sich ändert
  const swatches = new Map<string, BrandSwatch>();
  let colorCount = 0;
  for (const ref of colorRefs(design)) {
    const before = resolveColor(from, ref.value)!;
    const after = resolveColor(to, mapColor(ref.value, from, to))!;
    if (rgbKey(before) === rgbKey(after) && alphaOf(before) === alphaOf(after)) continue;
    colorCount++;
    swatches.set(`${rgbKey(before)}>${rgbKey(after)}`, { from: rgbKey(before), to: rgbKey(after) });
  }

  // Logo: Wortmarke zeigen, wo das Layout einen Platz dafür hat
  const logos = logoLayers(design);
  const wantLogo = !!to.logo.wordmark;
  const logoCount = logos.filter(({ layer }) => layer.hidden === wantLogo).length;
  const logoPages = [...new Set(logos.map(({ page }) => page.name))];

  const groups: BrandGroup[] = [
    {
      id: "colors",
      label: "Farben",
      detail: colorCount ? `${colorCount} ${colorCount === 1 ? "Stelle" : "Stellen"} auf die Farben von ${to.name}` : "Farben passen schon",
      swatches: [...swatches.values()],
      count: colorCount,
      available: colorCount > 0,
    },
    {
      id: "logo",
      label: "Logo",
      detail: !logos.length
        ? "Im Layout ist kein Platz fürs Logo"
        : wantLogo
          ? `Wortmarke ${to.logo.wordmark} auf ${logoPages.join(" und ")}`
          : "Ohne Design System kein Logo",
      swatches: [],
      count: logoCount,
      available: logos.length > 0 && logoCount > 0,
    },
  ];

  // Bilder: nur freigegebene Assets des Ziel-Systems bleiben automatisch stehen
  const open: BrandOpenItem[] = [];
  for (const p of design.pages) {
    for (const l of p.layers) {
      if (l.type !== "image" || l.hidden || !l.src) continue;
      let detail: string | null;
      if (l.assetRef) {
        const asset = findAsset(to, l.assetRef);
        detail = !asset
          ? `Gibt es in ${to.name} nicht, vorerst ausgeblendet`
          : asset.approval !== "approved" || !asset.src
            ? `In ${to.name} nicht freigegeben, vorerst ausgeblendet`
            : null;
      } else {
        detail = `Ohne ${to.name} erzeugt, die Farbstimmung kann abweichen. Vorerst ausgeblendet`;
      }
      if (detail) open.push({ key: `image:${p.id}/${l.id}`, pageId: p.id, layerId: l.id, title: `${l.name} (${p.name})`, detail });
    }
  }

  const fromDisplay = design.fonts?.display ?? from.fonts.display.family;
  const fromBody = design.fonts?.body ?? from.fonts.body.family;
  const sameFonts = fromDisplay === to.fonts.display.family && fromBody === to.fonts.body.family;
  const keeps = [
    "Texte und Aufbau bleiben, wie sie sind",
    sameFonts ? `Schrift bleibt (${to.fonts.display.family} und ${to.fonts.body.family}, gleich in ${to.name})` : `Schrift kommt aus ${to.name}: ${to.fonts.display.family} und ${to.fonts.body.family}`,
    "Tonalität: Texte ändert Langvas nur mit deiner Zustimmung",
  ];

  return { fromKitId: from.id, toKitId: to.id, toName: to.name, groups, open, keeps, deviations: colorCount + logoCount + open.length };
}

/** Baut die Änderungen für die gewählten Gruppen. Leer, wenn nichts gewählt ist. */
export function brandChanges(design: Design, plan: BrandApplyPlan, choice: BrandChoice): Change[] {
  const from = getBrandKit(plan.fromKitId);
  const to = getBrandKit(plan.toKitId);
  const colorsOn = choice.groups.colors && plan.groups.find((g) => g.id === "colors")!.available;
  const logoOn = choice.groups.logo && plan.groups.find((g) => g.id === "logo")!.available;
  if (!colorsOn && !logoOn) return [];

  // Eigene Schriften des Designs (ohne Design System gewählt) weichen den Schriften des Ziel-Systems
  const freeFonts = !!design.fonts && (!!design.fonts.display || !!design.fonts.body);
  const changes: Change[] = [
    freeFonts
      ? { kind: "design", before: { brandKit: design.brandKit, fonts: structuredClone(design.fonts) }, after: { brandKit: to.id, fonts: undefined } }
      : { kind: "design", before: { brandKit: design.brandKit }, after: { brandKit: to.id } },
  ];
  const displayWeight = Math.max(...to.fonts.display.weights);
  const bodyWeights = to.fonts.body.weights;

  // Farben übernehmen oder (ohne Farben) die bisherigen Farben als Hex festhalten
  const { pages, layers } = colorPatches(design, colorsOn ? (v) => mapColor(v, from, to) : (v) => freezeColor(v, from));
  for (const p of design.pages) {
    if (pages[p.id]) changes.push({ kind: "page", pageId: p.id, before: { background: p.background }, after: { background: pages[p.id] } });
  }
  const hiddenPatch = new Map<string, boolean>();
  if (logoOn) for (const { page, layer } of logoLayers(design)) hiddenPatch.set(`${page.id}/${layer.id}`, !to.logo.wordmark);
  for (const item of plan.open) if (!choice.keep.includes(item.key)) hiddenPatch.set(`${item.pageId}/${item.layerId}`, true);

  for (const p of design.pages) {
    for (const l of p.layers) {
      const key = `${p.id}/${l.id}`;
      const patch: LayerPatch = { ...(layers.get(key) ?? {}) };
      if (hiddenPatch.has(key) && hiddenPatch.get(key) !== l.hidden) patch.hidden = hiddenPatch.get(key);
      // Schnitte, die die freie Schrift hatte, auf die Schnitte des Ziel-Systems legen
      if (freeFonts && l.type === "text") {
        const style = (patch.style as typeof l.style | undefined) ?? l.style;
        const weight = style.font === "display" ? displayWeight : nearest(bodyWeights, style.weight);
        if (weight !== style.weight) patch.style = { ...style, weight };
      }
      if (Object.keys(patch).length) changes.push(layerChange(design, p.id, l.id, patch));
    }
  }
  return changes;
}

function nearest(list: number[], value: number): number {
  return list.reduce((best, w) => (Math.abs(w - value) < Math.abs(best - value) ? w : best), list[0] ?? value);
}
