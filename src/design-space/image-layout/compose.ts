import type { BrandKit } from "@/contract/brand-kit";
import { textOf, type Design, type ImageLayer, type Layer, type Page, type TextLayer, type TextMeasure, type TextStyle } from "@/contract/design";
import { parseHex } from "@/design-system/lint/color";
import type { SlotId } from "@/design-system/skills";
import type { Renderer } from "@/pipeline/render";
import { boxToFrame, coverTransform, iou, type Box, type Frame } from "./geometry";
import type { Block, Mapping } from "./mapping";

/**
 * Zusammensetzen: Hintergrund ohne Text als gesperrte Bildebene, darauf echte Textebenen
 * in den Schriften des Design Systems, genau an den gemessenen Stellen. Inhalte (und damit
 * Fakten, Schutz, Quellen) kommen unverändert aus dem Design-JSON des Briefings.
 */

export interface ComposeInput {
  /** Design aus dem Briefing (Inhalte, Seitenmaße). Seine Vorlagen-Ebenen dienen nur als Notlösung. */
  base: Design;
  kit: BrandKit;
  format: Page["format"];
  plate: { src: string; width: number; height: number };
  mapping: Mapping;
  /** Durchschnittsfarbe des Hintergrunds (Seitenfarbe unter dem Bild, Kontrastprüfung). */
  plateColor: string;
  logoColor: string;
  logoCorner: "top-left" | "top-right" | "bottom-left" | "bottom-right";
}

export interface Target {
  pageId: string;
  layerId: string;
  slot: SlotId;
  frame: Frame;
  lines: number;
  align: Block["align"];
  pill: boolean;
}

export interface Composed {
  design: Design;
  targets: Target[];
  /** Slots mit Inhalt, die das Bild nicht gezeigt hat: an die Vorlagen-Stelle gesetzt. */
  missing: SlotId[];
}

const SLOT_NAME: Record<SlotId, string> = { eyebrow: "Absender", headline: "Headline", date: "Datum", place: "Ort", program: "Programm", cta: "Anmeldung", contact: "Kontakt" };

/** Nächste Markenfarbe, wenn sie nah genug liegt, sonst das gemessene Hex. */
export function snapColor(kit: BrandKit, hex: string): string {
  if (!/^#?[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex.trim())) return kit.colors.white ? "brand.white" : "#FFFFFF";
  const c = parseHex(hex.trim());
  let best: { token: string; d: number } | null = null;
  for (const [k, v] of Object.entries(kit.colors)) {
    const t = parseHex(v);
    const d = Math.hypot(c.r - t.r, c.g - t.g, c.b - t.b);
    if (!best || d < best.d) best = { token: `brand.${k}`, d };
  }
  if (best && best.d <= 70) return best.token;
  const h = (n: number) => Math.round(n).toString(16).padStart(2, "0");
  return `#${h(c.r)}${h(c.g)}${h(c.b)}`.toUpperCase();
}

function textStyle(slot: SlotId, b: Block, kit: BrandKit, size: number): TextStyle {
  const display = slot === "headline";
  const weight = display ? (b.weight === "black" || b.weight === "bold" ? 900 : 800) : ({ regular: 400, medium: 500, bold: 700, black: 700 } as const)[b.weight];
  return {
    font: display ? "display" : "body",
    size: Math.round(size * 2) / 2,
    weight,
    lineHeight: display ? 0.92 : 1.2,
    letterSpacing: slot === "eyebrow" && b.uppercase ? 0.15 : display ? -0.02 : 0,
    color: snapColor(kit, b.color),
    align: b.align,
    uppercase: b.uppercase,
    paddingX: 0,
    paddingY: 0,
    radius: 0,
    verticalAlign: "top",
  };
}

/** Startgröße aus der Tintenhöhe: Versalien ~0,73, gemischt ~0,95 der Schriftgröße pro Zeile. */
export function sizeFromInk(frame: Frame, lines: number, lineHeight: number, uppercase: boolean): number {
  const k = uppercase ? 0.73 : 0.95;
  return Math.max(4, frame.h / ((lines - 1) * lineHeight + k));
}

function corner(page: Page, which: ComposeInput["logoCorner"], w: number, h: number): Frame {
  const s = page.safeZone ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const left = which.endsWith("left");
  const top = which.startsWith("top");
  return { x: left ? s.left : page.width - s.right - w, y: top ? s.top : page.height - s.bottom - h, w, h };
}

export function composeImageDesign(input: ComposeInput): Composed {
  const { base, kit, format, plate, mapping } = input;
  const tpl = base.pages.find((p) => p.format === format);
  if (!tpl) throw new Error(`Format fehlt im Design: ${format}`);
  const prefix = format === "story-9x16" ? "s" : "p";
  const t = coverTransform(tpl, plate.width, plate.height);
  const safe = tpl.safeZone ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const layers: Layer[] = [];
  const targets: Target[] = [];
  const missing: SlotId[] = [];

  const bg: ImageLayer = {
    id: `${prefix}-bg`, name: "Hintergrund", type: "image", src: plate.src, assetRef: null, fit: "cover", alt: "Hintergrundbild",
    crop: null, shared: null, x: -tpl.bleed, y: -tpl.bleed, w: tpl.width + 2 * tpl.bleed, h: tpl.height + 2 * tpl.bleed,
    rotation: 0, hidden: false, pinned: true,
  };
  layers.push(bg);

  const bySlot = new Map<SlotId, Block>();
  for (const b of mapping.blocks) if (b.slot !== "other" && !bySlot.has(b.slot)) bySlot.set(b.slot, b);

  for (const tl of tpl.layers) {
    if (tl.type !== "text") continue;
    const slot = tl.contentRef as SlotId;
    if (!base.content[slot]?.value?.trim()) continue;
    const b = bySlot.get(slot);
    if (!b) {
      // Im Bild nicht zu finden: Vorlagen-Stelle, Farbe passend zum Hintergrund
      missing.push(slot);
      layers.push({ ...tl, style: { ...tl.style, color: input.logoColor } });
      continue;
    }
    const frame = boxToFrame(b.box, t, plate.width, plate.height);
    const style = textStyle(slot, b, kit, 10);
    style.size = Math.round(sizeFromInk(frame, b.lines, style.lineHeight, b.uppercase) * 2) / 2;
    let box: Frame;
    if (b.pill) {
      const pill = boxToFrame(b.pill.box, t, plate.width, plate.height);
      box = pill;
      style.background = snapColor(kit, b.pill.color);
      style.radius = pill.h / 2;
      style.align = "center";
      style.verticalAlign = "center";
      style.paddingX = Math.max(4, (pill.w - frame.w) / 2);
    } else {
      const want = frame.w * 1.15 + style.size * 0.4;
      const h = frame.h + style.size * 0.6;
      if (b.align === "center") {
        const cx = frame.x + frame.w / 2;
        const w = Math.min(want, 2 * Math.max(cx - safe.left, 1), 2 * Math.max(tpl.width - safe.right - cx, 1));
        box = { x: cx - w / 2, y: frame.y - style.size * 0.2, w: Math.max(w, frame.w), h };
      } else if (b.align === "right") {
        const right = frame.x + frame.w;
        const w = Math.min(want, right - safe.left);
        box = { x: right - Math.max(w, frame.w), y: frame.y - style.size * 0.2, w: Math.max(w, frame.w), h };
      } else {
        const w = Math.min(want, tpl.width - safe.right - frame.x);
        box = { x: frame.x, y: frame.y - style.size * 0.2, w: Math.max(w, frame.w), h };
      }
    }
    const layer: TextLayer = { ...tl, x: box.x, y: box.y, w: box.w, h: box.h, pinned: false, hidden: false, style };
    layers.push(layer);
    targets.push({ pageId: tpl.id, layerId: tl.id, slot, frame, lines: b.lines, align: b.align, pill: !!b.pill });
  }

  if (kit.logo.wordmark) {
    const lw = tpl.width * 0.2, lh = lw * (20 / 116);
    const area = mapping.logoArea ? boxToFrame(mapping.logoArea, t, plate.width, plate.height) : null;
    const f = area && area.w >= lw * 0.6
      ? { x: area.x + (area.w - Math.min(lw, area.w)) / 2, y: area.y + (area.h - lh) / 2, w: Math.min(lw, area.w), h: Math.min(lw, area.w) * (20 / 116) }
      : corner(tpl, input.logoCorner, lw, lh);
    layers.push({ id: `${prefix}-logo`, name: "Logo", type: "logo", x: f.x, y: f.y, w: f.w, h: f.h, color: input.logoColor, rotation: 0, hidden: false, pinned: false });
  }

  const page: Page = { ...tpl, background: input.plateColor, layers };
  const design: Design = { ...base, pages: [page] };
  return { design, targets, missing };
}

export interface FitResult {
  slot: SlotId;
  /** Überdeckung unserer Schrift mit der Schrift im Bild (0–1). */
  overlap: number;
  size: number;
}

function patchLayer(design: Design, pageId: string, layerId: string, patch: (l: TextLayer) => TextLayer): Design {
  return {
    ...design,
    pages: design.pages.map((p) => (p.id !== pageId ? p : { ...p, layers: p.layers.map((l) => (l.id === layerId && l.type === "text" ? patch(l) : l)) })),
  };
}

/**
 * Der Renderer misst die Zeilenkästen (Ober- bis Unterlänge der Schrift). Das Bild zeigt
 * nur die Tinte. Für Inter: Oberlänge 0,97, Unterlänge 0,24, Versalhöhe 0,73, x-Höhe 0,55.
 */
export function glyphInk(ink: NonNullable<TextMeasure["ink"]>, style: TextStyle, text: string): Frame {
  const t = style.uppercase ? text.toUpperCase() : text;
  const tall = /[\p{Lu}\p{N}bdfhkltß]/u.test(t);
  const top = (0.97 - (tall ? 0.74 : 0.55)) * style.size;
  const bottom = (/[gjpqyQ,;]/.test(t) ? 0.04 : 0.24) * style.size;
  return { x: ink.x, y: ink.y + top, w: ink.w, h: Math.max(1, ink.h - top - bottom) };
}

/**
 * Nachjustieren: messen, Größe angleichen (eine Zeile über die Breite, mehrere über die
 * Höhe), dann verschieben, bis unsere Tinte auf der Tinte im Bild liegt.
 */
export async function alignToTargets(input: Design, targets: Target[], renderer: Renderer): Promise<{ design: Design; fit: FitResult[] }> {
  let design = input;
  const get = (pageId: string, layerId: string) => design.pages.find((p) => p.id === pageId)?.layers.find((l) => l.id === layerId) as TextLayer | undefined;

  // 1. Größe
  const inkOf = (m: Awaited<ReturnType<Renderer["measure"]>>, t: Target): Frame | null => {
    const raw = m[t.pageId]?.[t.layerId]?.ink;
    const l = get(t.pageId, t.layerId);
    return raw && l && raw.w > 0 && raw.h > 0 ? glyphInk(raw, l.style, textOf(design, l)) : null;
  };
  let m = await renderer.measure(design);
  for (const t of targets) {
    const ink = inkOf(m, t);
    if (!ink) continue;
    const ratio = t.lines === 1 ? t.frame.w / ink.w : t.frame.h / ink.h;
    const r = Math.min(1.6, Math.max(0.6, ratio));
    design = patchLayer(design, t.pageId, t.layerId, (l) => ({ ...l, style: { ...l.style, size: Math.round(l.style.size * r * 2) / 2 } }));
  }

  // 2. Lage und Platz
  m = await renderer.measure(design);
  for (const t of targets) {
    const mm = m[t.pageId]?.[t.layerId];
    const ink = inkOf(m, t);
    if (!mm || !ink) continue;
    design = patchLayer(design, t.pageId, t.layerId, (layer) => {
      const s = layer.style;
      // Text braucht mehr Platz als der Rahmen: breiter und höher, nie kleiner
      const w = Math.max(layer.w, mm.contentW + 2 * s.paddingX + 1);
      const h = Math.max(layer.h, mm.contentH + 2 * s.paddingY + 1);
      if (t.pill) return { ...layer, w, h };
      const dx = t.align === "center" ? t.frame.x + t.frame.w / 2 - (ink.x + ink.w / 2) : t.align === "right" ? t.frame.x + t.frame.w - (ink.x + ink.w) : t.frame.x - ink.x;
      const dy = t.frame.y - ink.y;
      const grow = w - layer.w;
      const shiftForGrow = t.align === "center" ? grow / 2 : t.align === "right" ? grow : 0;
      return { ...layer, x: layer.x + dx - shiftForGrow, y: layer.y + dy, w, h };
    });
  }

  // 3. Ergebnis messen
  m = await renderer.measure(design);
  const fit = targets.map((t) => {
    const ink = inkOf(m, t);
    return { slot: t.slot, overlap: ink ? Math.round(iou(ink, t.frame) * 100) / 100 : 0, size: get(t.pageId, t.layerId)?.style.size ?? 0 };
  });
  return { design, fit };
}

/** Headline als Artwork: Bildebene an der Stelle der Schrift, Textebene ausgeblendet (Inhalt bleibt). */
export function useArtworkHeadline(design: Design, pageId: string, src: string, frame: Frame, text: string): Design {
  return {
    ...design,
    pages: design.pages.map((p) => {
      if (p.id !== pageId) return p;
      const prefix = p.format === "story-9x16" ? "s" : "p";
      const art: ImageLayer = {
        id: `${prefix}-headline-art`, name: "Headline (Artwork)", type: "image", src, assetRef: null, fit: "contain", alt: text.replaceAll("­", ""),
        crop: null, shared: null, ...frame, rotation: 0, hidden: false, pinned: false,
      };
      const layers = p.layers.flatMap((l) => (l.type === "text" && l.contentRef === "headline" ? [{ ...l, hidden: true }, art] : [l]));
      return { ...p, layers };
    }),
  };
}

export function slotName(slot: SlotId): string {
  return SLOT_NAME[slot];
}

export type { Box };
