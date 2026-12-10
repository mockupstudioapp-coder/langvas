import { findAsset, resolveColor, type BrandKit, type BrandRule } from "@/contract/brand-kit";
import { layerChange, type Change } from "@/contract/changes";
import type { Design, Layer, Measurements, Page, TextLayer, TextMeasure } from "@/contract/design";
export type { Measurements, TextMeasure } from "@/contract/design";
import { contrastRatio, parseHex } from "./color";

export interface LintFix {
  label: string;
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

function textOverflow(design: Design, page: Page, layer: TextLayer, m: TextMeasure, rule: BrandRule): LintIssue | null {
  const overW = m.contentW - m.boxW;
  const overH = m.contentH - m.boxH;
  if (overW <= 1 && overH <= 1) return null; // scroll*-Werte sind ganzzahlig gerundet
  const ratio = Math.min(m.boxW / m.contentW, m.boxH / m.contentH);
  const newSize = shrinkSize(layer.style.size, ratio);
  const u = unitLabel(page);
  const amount = round1(Math.max(overW, overH));
  return {
    key: `${rule.id}:${page.id}:${layer.id}`,
    ruleId: rule.id,
    severity: rule.severity,
    pageId: page.id,
    layerId: layer.id,
    title: `${layer.name} passt nicht in den Rahmen`,
    detail: `${amount} ${u} zu ${overW > overH ? "breit" : "hoch"} · Regel „Textrahmen“ · ${page.name}`,
    fix: {
      label: `Schrift ${round1(layer.style.size)} → ${newSize}`,
      changes: [layerChange(design, page.id, layer.id, { style: { ...layer.style, size: newSize } })],
    },
  };
}

function safeZone(design: Design, page: Page, layer: Layer, m: TextMeasure | undefined, rule: BrandRule): LintIssue | null {
  const sz = page.safeZone;
  if (!sz) return null;
  const zone = { l: sz.left, t: sz.top, r: page.width - sz.right, b: page.height - sz.bottom };
  // Für Text zählt die bedruckte Fläche, für alles andere der Rahmen. Dekor-Formen ignorieren.
  if (layer.type === "shape") return null;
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

  if (layer.type === "text" && (side === "rechts" || side === "links") && m?.ink) {
    // Zu breiter Text: Schrift verkleinern, Text bleibt.
    const avail = zone.r - Math.max(box.x, zone.l);
    const newSize = shrinkSize(layer.style.size, avail / box.w);
    fix = {
      label: `Schrift ${round1(layer.style.size)} → ${newSize}`,
      changes: [layerChange(design, page.id, layer.id, { style: { ...layer.style, size: newSize } })],
    };
  } else if (!layer.pinned) {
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

function contrast(design: Design, kit: BrandKit, page: Page, layer: TextLayer, rule: BrandRule): LintIssue | null {
  const fg = parseHex(resolveColor(kit, layer.style.color)!);
  const bgHex = resolveColor(kit, layer.style.background ?? page.background)!;
  const bg = parseHex(bgHex);
  // Halbtransparente Schrift auf Untergrund mischen.
  const mixed = { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 };
  const ratio = contrastRatio(mixed, bg);
  // Story-Pixel: 1080 px Breite entsprechen ca. 360 pt Bildschirmbreite.
  const sizePt = page.unit === "pt" ? layer.style.size : layer.style.size / 3;
  const largePt = Number(rule.params.largePt ?? 18);
  const need = sizePt >= largePt || (layer.style.weight >= 700 && sizePt >= 14) ? Number(rule.params.largeRatio ?? 3) : Number(rule.params.ratio ?? 4.5);
  if (ratio >= need) return null;

  const candidates = Object.keys(kit.colors).map((k) => ({ token: `brand.${k}`, ratio: contrastRatio(parseHex(kit.colors[k]), bg) }));
  const best = candidates.sort((a, b) => b.ratio - a.ratio)[0];
  return {
    key: `${rule.id}:${page.id}:${layer.id}`,
    ruleId: rule.id,
    severity: rule.severity,
    pageId: page.id,
    layerId: layer.id,
    title: `${layer.name}: Kontrast ${ratio.toFixed(1)}:1 zu gering`,
    detail: `Mindestens ${need}:1 · Regel „Kontrast“ · ${page.name}`,
    fix: best && best.ratio >= need
      ? { label: `Farbe → ${best.token.slice(6)}`, changes: [layerChange(design, page.id, layer.id, { style: { ...layer.style, color: best.token } })] }
      : undefined,
  };
}

function minFontSize(design: Design, page: Page, layer: TextLayer, rule: BrandRule): LintIssue | null {
  const min = Number(rule.params.pt ?? 8);
  if (page.unit !== "pt" || layer.style.size >= min) return null;
  return {
    key: `${rule.id}:${page.id}:${layer.id}`,
    ruleId: rule.id,
    severity: rule.severity,
    pageId: page.id,
    layerId: layer.id,
    title: `${layer.name}: ${layer.style.size} pt ist zu klein für Druck`,
    detail: `Mindestens ${min} pt · Regel „Mindestschrift“ · ${page.name}`,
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
            if (layer.type === "text" && m) issue = textOverflow(design, page, layer, m, rule);
            break;
          case "safe-zone":
            issue = safeZone(design, page, layer, m, rule);
            break;
          case "contrast":
            if (layer.type === "text") issue = contrast(design, kit, page, layer, rule);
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
