import { findAsset, resolveColor, type BrandKit, type BrandRule } from "@/contract/brand-kit";
import { layerChange, type Change } from "@/contract/changes";
import { isShared, textOf, type Design, type Layer, type Measurements, type Page, type TextLayer, type TextMeasure } from "@/contract/design";
export type { Measurements, TextMeasure } from "@/contract/design";
import { contrastRatio, luminance, parseHex } from "./color";
import { backdropLuminances, contrastOnBackdrop } from "./backdrop";
import { proposeShorter } from "./shorten";
import { flowGrow } from "../layout/flow";

export interface LintFix {
  label: string;
  changes: Change[];
  /**
   * Layoutvariante des Archetyps (breiter, höher mit Nachrücken): Der Editor wendet sie
   * nach einer Textänderung von selbst an, im selben Verlaufsschritt. Schriftgröße bleibt.
   */
  follows?: boolean;
}

/**
 * Vorschlag, der Text ändert (z. B. kürzer, nur auf dieser Seite). Wird nie automatisch
 * angewendet, auch nicht vom Auto-Fix: Die Person stimmt zu oder lässt es.
 */
export interface LintProposal {
  label: string;
  before: string;
  after: string;
  note: string;
  changes: Change[];
}

export interface LintIssue {
  key: string;
  ruleId: string;
  severity: "block" | "hint";
  pageId: string;
  layerId: string;
  title: string;
  detail: string;
  fix?: LintFix;
  proposal?: LintProposal;
}

const EPS = 0.5;

function ruleApplies(rule: BrandRule, page: Page, layer: Layer): boolean {
  if (rule.scope.format && !rule.scope.format.includes(page.format)) return false;
  if (rule.scope.element && !rule.scope.element.includes(layer.name)) return false;
  return true;
}

const unitLabel = (page: Page) => (page.unit === "pt" ? "pt" : "px");
const round1 = (n: number) => Math.round(n * 10) / 10;

/** Neue Schriftgröße, damit der Inhalt um `ratio` schrumpft (leicht aufgerundet auf 0.5er-Schritte nach unten). */
function shrinkSize(size: number, ratio: number): number {
  const target = size * Math.min(ratio, 0.995);
  return Math.max(1, Math.floor(target * 2) / 2);
}

/** Mindestschrift für diese Ebene laut Regel „min-font-size“ (pt im Druck, px am Bildschirm), sonst 0. */
export function minFontFor(kit: BrandKit, page: Page, layer: Layer): number {
  const rule = kit.rules.find((r) => r.id === "min-font-size" && ruleApplies(r, page, layer));
  if (!rule) return 0;
  const v = page.unit === "pt" ? rule.params.pt : rule.params.px;
  return v == null ? 0 : Number(v);
}

/**
 * Text passt nicht: erst die erlaubten Layoutvarianten (breiter, dann kleiner bis zur
 * Mindestschrift). Reicht das nicht, bleibt eine offene Stelle mit Kürzungsvorschlag.
 */
function textOverflow(design: Design, kit: BrandKit, page: Page, layer: TextLayer, m: TextMeasure, rule: BrandRule): LintIssue | null {
  const overW = m.contentW - m.boxW;
  const overH = m.contentH - m.boxH;
  if (overW <= 1 && overH <= 1) return null; // scroll*-Werte sind ganzzahlig gerundet
  const ratio = Math.min(m.boxW / m.contentW, m.boxH / m.contentH);
  const u = unitLabel(page);
  const amount = round1(Math.max(overW, overH));
  const minSize = minFontFor(kit, page, layer);
  const size = layer.style.size;
  let fix: LintFix | undefined;

  // 1. Breiter, wenn nur die Breite fehlt und bis zum Rand (Safe Zone bzw. gleicher Abstand wie links) Platz ist
  if (!layer.pinned && overW > 1 && overH <= 1) {
    // Story: bis zur Safe Zone. Poster: gleicher Abstand wie links (Satzspiegel), mindestens der Sicherheitsabstand
    const margin = Math.max(page.safeZone?.right ?? 0, page.unit === "pt" ? Math.max(layer.x, 0) : 0);
    const needW = round1(layer.w + overW + 2);
    if (layer.x + needW <= page.width - margin) {
      fix = { label: `Rahmen breiter (${round1(layer.w)} → ${needW})`, changes: [layerChange(design, page.id, layer.id, { w: needW })], follows: true };
    }
  }
  // 1b. Höher: Text wird z. B. zweizeilig, der Rahmen wächst, Folgendes rückt nach (bewusst Platziertes bleibt)
  if (!fix && overH > 1 && overW <= 1) {
    const flow = flowGrow(design, page, layer, overH);
    if (flow) fix = { label: flow.label, changes: flow.changes, follows: true };
  }
  // 2. Kleiner, aber nicht unter die Mindestschrift
  if (!fix) {
    const newSize = shrinkSize(size, ratio);
    if (newSize >= minSize) {
      fix = { label: `Schrift ${round1(size)} → ${newSize}`, changes: [layerChange(design, page.id, layer.id, { style: { ...layer.style, size: newSize } })] };
    } else if (size - minSize > 0.25) {
      fix = { label: `Schrift ${round1(size)} → ${minSize} (Mindestschrift)`, changes: [layerChange(design, page.id, layer.id, { style: { ...layer.style, size: minSize } })] };
    }
  }

  const base = { key: `${rule.id}:${page.id}:${layer.id}`, ruleId: rule.id, severity: rule.severity, pageId: page.id, layerId: layer.id };
  if (fix) {
    return { ...base, title: `${layer.name} passt nicht in den Rahmen`, detail: `${amount} ${u} zu ${overW > overH ? "breit" : "hoch"} · Regel „Textrahmen“ · ${page.name}`, fix };
  }

  // 3. Offene Stelle: Text kürzen, nur auf dieser Seite und nur mit Zustimmung
  const text = textOf(design, layer);
  const field = design.content[layer.contentRef];
  const isProtected = layer.override === null && !!field?.protected;
  const maxChars = Math.floor(text.replaceAll("\u00AD", "").length * ratio * 0.97);
  const short = proposeShorter(text, maxChars);
  const others = design.pages.filter((p) => p.id !== page.id && p.layers.some((l) => l.type === "text" && l.contentRef === layer.contentRef && l.override === null && !l.hidden));
  const proposal: LintProposal | undefined = short
    ? {
        label: "Vorschlag übernehmen",
        before: text.replaceAll("\u00AD", ""),
        after: short,
        note: `Gilt nur für ${page.name}.${others.length && (isShared(design, layer) || layer.override !== null) ? ` ${others.map((p) => p.name).join(" und ")} ${others.length > 1 ? "behalten" : "behält"} den Originaltext.` : ""}`,
        changes: [layerChange(design, page.id, layer.id, { override: short })],
      }
    : undefined;
  return {
    ...base,
    title: `${layer.name} passt nicht in den Rahmen`,
    detail: `${minSize ? `Bei ${minSize} ${u} Mindestschrift passt` : "Auch kleiner passt"} der Text nicht in den Rahmen. Alle erlaubten Layoutvarianten sind ausprobiert.${isProtected ? " Langvas ändert geschützten Text nur mit deiner Zustimmung." : ""}`,
    proposal,
  };
}

function safeZone(design: Design, page: Page, layer: Layer, m: TextMeasure | undefined, rule: BrandRule): LintIssue | null {
  const sz = page.safeZone;
  if (!sz) return null;
  const zone = { l: sz.left, t: sz.top, r: page.width - sz.right, b: page.height - sz.bottom };
  // Für Text zählt die bedruckte Fläche, für alles andere der Rahmen. Dekor-Formen ignorieren.
  if (layer.type === "shape") return null;
  // Vollflächiges Hintergrundbild (bis in den Beschnitt) gehört über den Rand, das ist kein Verstoß.
  if (layer.type === "image" && layer.x <= EPS && layer.y <= EPS && layer.x + layer.w >= page.width - EPS && layer.y + layer.h >= page.height - EPS) return null;
  const box = layer.type === "text" && m?.ink ? m.ink : { x: layer.x, y: layer.y, w: layer.w, h: layer.h };
  const out = {
    l: zone.l - box.x,
    t: zone.t - box.y,
    r: box.x + box.w - zone.r,
    b: box.y + box.h - zone.b,
  };
  const worst = Math.max(out.l, out.t, out.r, out.b);
  if (worst <= EPS) return null;
  const u = unitLabel(page);
  const side = worst === out.r ? "rechts" : worst === out.l ? "links" : worst === out.t ? "oben" : "unten";
  let fix: LintFix | undefined;

  // Bewusst verschoben und passt eigentlich hinein: zurückschieben statt verkleinern
  const fitsWidth = box.w <= zone.r - zone.l + EPS;
  if (layer.type === "text" && (side === "rechts" || side === "links") && m?.ink && (!layer.pinned || !fitsWidth)) {
    // Zu breiter Text: Schrift verkleinern, Text bleibt.
    const avail = zone.r - Math.max(box.x, zone.l);
    const newSize = shrinkSize(layer.style.size, avail / box.w);
    fix = {
      label: `Schrift ${round1(layer.style.size)} → ${newSize}`,
      changes: [layerChange(design, page.id, layer.id, { style: { ...layer.style, size: newSize } })],
    };
  } else {
    // Auch bei bewusst platzierten Ebenen als Vorschlag (die Pipeline wendet ihn dort nicht an)
    const dx = out.l > 0 ? out.l : out.r > 0 ? -out.r : 0;
    const dy = out.t > 0 ? out.t : out.b > 0 ? -out.b : 0;
    fix = {
      label: `In Safe Zone verschieben`,
      changes: [layerChange(design, page.id, layer.id, { x: round1(layer.x + dx), y: round1(layer.y + dy) })],
    };
  }

  return {
    key: `${rule.id}:${page.id}:${layer.id}`,
    ruleId: rule.id,
    severity: rule.severity,
    pageId: page.id,
    layerId: layer.id,
    title: `${layer.name} ragt ${round1(worst)} ${u} aus der Safe Zone`,
    detail: `Regel „Safe Zone“ · ${page.name} · ${layer.name}${layer.pinned && !fix ? " · bewusst platziert" : ""}`,
    fix,
  };
}

/** Mindestkontrast für diese Schrift (große oder fette Schrift braucht weniger). */
export function contrastNeed(page: Page, layer: TextLayer, rule: BrandRule): number {
  // Story-Pixel: 1080 px Breite entsprechen ca. 360 pt Bildschirmbreite.
  const sizePt = page.unit === "pt" ? layer.style.size : layer.style.size / 3;
  const largePt = Number(rule.params.largePt ?? 18);
  return sizePt >= largePt || (layer.style.weight >= 700 && sizePt >= 14) ? Number(rule.params.largeRatio ?? 3) : Number(rule.params.ratio ?? 4.5);
}

/**
 * Kontrast einer Schriftfarbe zu dem, was wirklich hinter dem Text liegt: eigene Fläche des
 * Textes, sonst das Bild darunter (Helligkeitsraster), sonst die Seitenfarbe.
 */
export function textContrast(kit: BrandKit, page: Page, layer: TextLayer, m: TextMeasure | undefined): { of: (hex: string) => number; onImage: boolean } {
  const own = layer.style.background ? parseHex(resolveColor(kit, layer.style.background)!) : null;
  const index = page.layers.indexOf(layer);
  const box = m?.ink && m.ink.w > 0 && m.ink.h > 0 ? m.ink : { x: layer.x, y: layer.y, w: layer.w, h: layer.h };
  const lums = own ? null : backdropLuminances(kit, page, index < 0 ? page.layers.length : index, box);
  if (lums) {
    return {
      onImage: true,
      of: (hex) => {
        const c = parseHex(hex);
        // Halbtransparente Schrift: mit der mittleren Helligkeit dahinter mischen
        const mid = [...lums].sort((a, b) => a - b)[Math.floor(lums.length / 2)];
        return contrastOnBackdrop(c.a * luminance(c) + (1 - c.a) * mid, lums);
      },
    };
  }
  const bg = own ?? parseHex(resolveColor(kit, page.background)!);
  return {
    onImage: false,
    of: (hex) => {
      const fg = parseHex(hex);
      // Halbtransparente Schrift auf Untergrund mischen.
      const mixed = { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 };
      return contrastRatio(mixed, bg);
    },
  };
}

function contrast(design: Design, kit: BrandKit, page: Page, layer: TextLayer, m: TextMeasure | undefined, rule: BrandRule): LintIssue | null {
  const { of, onImage } = textContrast(kit, page, layer, m);
  const ratio = of(resolveColor(kit, layer.style.color)!);
  const need = contrastNeed(page, layer, rule);
  if (ratio >= need) return null;

  const candidates = Object.keys(kit.colors).map((k) => ({ token: `brand.${k}`, ratio: of(kit.colors[k]) }));
  const best = candidates.sort((a, b) => b.ratio - a.ratio)[0];
  let fix: LintFix | undefined;
  if (best && best.ratio >= need) {
    fix = { label: `Farbe → ${best.token.slice(6)}`, changes: [layerChange(design, page.id, layer.id, { style: { ...layer.style, color: best.token } })] };
  } else if (onImage) {
    // Unruhiges Bild, keine Farbe reicht: eine ruhige Fläche hinter den Text
    const fg = parseHex(resolveColor(kit, layer.style.color)!);
    const plate = Object.keys(kit.colors)
      .map((k) => ({ token: `brand.${k}`, ratio: contrastRatio(fg, parseHex(kit.colors[k])) }))
      .sort((a, b) => b.ratio - a.ratio)[0];
    if (plate && plate.ratio >= need) {
      const pad = Math.round(layer.style.size * 0.4 * 10) / 10;
      fix = {
        label: `Fläche dahinter: ${plate.token.slice(6)}`,
        changes: [
          layerChange(design, page.id, layer.id, {
            x: layer.x - pad, y: layer.y - pad / 2, w: layer.w + 2 * pad, h: layer.h + pad,
            style: { ...layer.style, background: plate.token, paddingX: layer.style.paddingX + pad, paddingY: layer.style.paddingY + pad / 2 },
          }),
        ],
      };
    }
  }
  return {
    key: `${rule.id}:${page.id}:${layer.id}`,
    ruleId: rule.id,
    severity: rule.severity,
    pageId: page.id,
    layerId: layer.id,
    title: `${layer.name}: Kontrast ${ratio.toFixed(1)}:1 zu gering`,
    detail: `Mindestens ${need}:1${onImage ? ", gemessen am Bild dahinter" : ""} · Regel „Kontrast“ · ${page.name}`,
    fix,
  };
}

function minFontSize(design: Design, page: Page, layer: TextLayer, rule: BrandRule): LintIssue | null {
  const raw = page.unit === "pt" ? (rule.params.pt ?? 8) : rule.params.px;
  if (raw == null) return null;
  const min = Number(raw);
  if (layer.style.size >= min - 0.01) return null;
  return {
    key: `${rule.id}:${page.id}:${layer.id}`,
    ruleId: rule.id,
    severity: rule.severity,
    pageId: page.id,
    layerId: layer.id,
    title: `${layer.name}: ${layer.style.size} ${unitLabel(page)} ist zu klein${page.unit === "pt" ? " für Druck" : ""}`,
    detail: `Mindestens ${min} ${unitLabel(page)} · Regel „Mindestschrift“ · ${page.name}`,
    fix: { label: `Schrift ${layer.style.size} → ${min}`, changes: [layerChange(design, page.id, layer.id, { style: { ...layer.style, size: min } })] },
  };
}

function bleed(design: Design, page: Page, layer: Layer, rule: BrandRule): LintIssue | null {
  if (page.bleed <= 0 || layer.type === "text" || layer.type === "logo") return null;
  const b = page.bleed;
  const patch: Record<string, number> = {};
  let x = layer.x, y = layer.y, w = layer.w, h = layer.h;
  const touchL = Math.abs(x) < EPS, touchT = Math.abs(y) < EPS;
  const touchR = Math.abs(x + w - page.width) < EPS, touchB = Math.abs(y + h - page.height) < EPS;
  if (!touchL && !touchT && !touchR && !touchB) return null;
  if (touchL) { x -= b; w += b; }
  if (touchR) w += b;
  if (touchT) { y -= b; h += b; }
  if (touchB) h += b;
  Object.assign(patch, { x, y, w, h });
  return {
    key: `${rule.id}:${page.id}:${layer.id}`,
    ruleId: rule.id,
    severity: rule.severity,
    pageId: page.id,
    layerId: layer.id,
    title: `${layer.name} endet genau am Rand`,
    detail: `Ohne Beschnitt entsteht im Druck ein Blitzer · ${page.name}`,
    fix: { label: "3 mm in den Beschnitt ziehen", changes: [layerChange(design, page.id, layer.id, patch)] },
  };
}

function approvedAssets(design: Design, kit: BrandKit, page: Page, layer: Layer, rule: BrandRule): LintIssue | null {
  if (layer.type !== "image" || !layer.assetRef) return null;
  const asset = findAsset(kit, layer.assetRef);
  const status = asset?.approval ?? "unbekannt";
  if (status === "approved") return null;
  return {
    key: `${rule.id}:${page.id}:${layer.id}`,
    ruleId: rule.id,
    severity: rule.severity,
    pageId: page.id,
    layerId: layer.id,
    title: `${layer.name}: Asset nicht freigegeben`,
    detail: `${asset?.name ?? layer.assetRef} · Status ${status} · Regel „Nur freigegebene Assets“`,
    fix: { label: "Ebene ausblenden", changes: [layerChange(design, page.id, layer.id, { hidden: true })] },
  };
}

export function lintDesign(design: Design, kit: BrandKit, measurements: Measurements): LintIssue[] {
  const issues: LintIssue[] = [];
  for (const page of design.pages) {
    for (const layer of page.layers) {
      if (layer.hidden) continue;
      const m = measurements[page.id]?.[layer.id];
      for (const rule of kit.rules) {
        if (!ruleApplies(rule, page, layer)) continue;
        let issue: LintIssue | null = null;
        switch (rule.id) {
          case "text-overflow":
            if (layer.type === "text" && m) issue = textOverflow(design, kit, page, layer, m, rule);
            break;
          case "safe-zone":
            issue = safeZone(design, page, layer, m, rule);
            break;
          case "contrast":
            if (layer.type === "text") issue = contrast(design, kit, page, layer, m, rule);
            break;
          case "min-font-size":
            if (layer.type === "text") issue = minFontSize(design, page, layer, rule);
            break;
          case "bleed":
            issue = bleed(design, page, layer, rule);
            break;
          case "approved-assets-only":
            issue = approvedAssets(design, kit, page, layer, rule);
            break;
        }
        if (issue && !(issue.ruleId === "safe-zone" && issues.some((i) => i.ruleId === "text-overflow" && i.layerId === layer.id && i.pageId === page.id)))
          issues.push(issue);
      }
    }
  }
  return issues.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === "block" ? -1 : 1));
}
