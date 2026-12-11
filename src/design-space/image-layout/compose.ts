import type { BrandKit } from "@/contract/brand-kit";
import { textOf, type Backdrop, type Design, type ImageLayer, type Layer, type Measurements, type Page, type TextLayer, type TextMeasure, type TextStyle } from "@/contract/design";
import { applyChanges } from "@/contract/changes";
import { parseHex } from "@/design-system/lint/color";
import { lintDesign } from "@/design-system/lint/lint";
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
  /** Durchschnittsfarbe des Hintergrunds (Seitenfarbe unter dem Bild). */
  plateColor: string;
  /** Helligkeitsraster des Hintergrunds: Die Kontrastprüfung misst damit am Bild hinter dem Text. */
  backdrop?: Backdrop;
  logoColor: string;
  logoCorner: "top-left" | "top-right" | "bottom-left" | "bottom-right";
  /** Ohne Design System: freie Headline-Schrift, die die Art Direction gewählt hat. */
  displayFont?: { family: string; weight: number };
}

export interface Target {
  pageId: string;
  layerId: string;
  slot: SlotId;
  frame: Frame;
  lines: number;
  align: Block["align"];
  pill: boolean;
  /** Button aus dem Bild (Seitenkoordinaten), wenn der Text auf einem sitzt. */
  pillFrame?: Frame;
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
    rotation: 0, hidden: false, pinned: true, ...(input.backdrop ? { backdrop: input.backdrop } : {}),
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
    if (input.displayFont && style.font === "display") style.weight = input.displayFont.weight;
    style.size = Math.round(sizeFromInk(frame, b.lines, style.lineHeight, b.uppercase) * 2) / 2;
    let box: Frame;
    let pillFrame: Frame | undefined;
    if (b.pill) {
      const pill = boxToFrame(b.pill.box, t, plate.width, plate.height);
      box = pill;
      pillFrame = pill;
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
    targets.push({ pageId: tpl.id, layerId: tl.id, slot, frame, lines: b.lines, align: b.align, pill: !!b.pill, pillFrame });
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
  const design: Design = { ...base, pages: [page], ...(input.displayFont ? { fonts: { ...base.fonts, display: input.displayFont.family } } : {}) };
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

/** Zeilen aus der Höhe der Zeilenkästen (erste Zeile = Ober- bis Unterlänge, jede weitere = Zeilenabstand). */
function lineCount(rawH: number, style: TextStyle): number {
  return Math.max(1, 1 + Math.round((rawH - 1.21 * style.size) / (style.lineHeight * style.size)));
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * Nachjustieren: messen, Größe angleichen, dann verschieben, bis unsere Tinte auf der Tinte
 * im Bild liegt. Einzeilige Texte werden ohne Umbruch gemessen (sonst bricht ein vergrößerter
 * Text um und landet halb so breit, doppelt so hoch). Weite Laufweite im Bild (typisch für
 * Absenderzeilen in Versalien) übernehmen wir als Laufweite statt als größere Schrift.
 * Mehrzeilige Texte bekommen die Breite aus dem Bild und so viel Luft, dass die Zeilenzahl
 * passt; die Größe folgt der Höhe. Buttons bleiben auf der Mitte ihres Buttons.
 */
export async function alignToTargets(input: Design, targets: Target[], renderer: Renderer, budgetMs = 90_000): Promise<{ design: Design; fit: FitResult[] }> {
  let design = input;
  const t0 = Date.now();
  const pageOf = (id: string) => design.pages.find((p) => p.id === id)!;
  const layerIn = (d: Design, t: Target) => d.pages.find((p) => p.id === t.pageId)?.layers.find((l) => l.id === t.layerId) as TextLayer | undefined;
  const key = (t: Target) => `${t.pageId}/${t.layerId}`;
  const widen = new Map<string, number>();
  const inkOf = (d: Design, m: Measurements, t: Target) => {
    const raw = m[t.pageId]?.[t.layerId]?.ink;
    const l = layerIn(d, t);
    return raw && l && raw.w > 0 && raw.h > 0 ? { raw, ink: glyphInk(raw, l.style, textOf(d, l)), layer: l } : null;
  };
  /** Rahmen nur zum Messen: einzeilig so breit, dass nichts umbricht; mehrzeilig Bildbreite plus Luft. */
  const measureFrame = (t: Target, l: TextLayer): Partial<TextLayer> =>
    t.lines === 1
      ? { w: Math.max(l.w, pageOf(t.pageId).width * 3) }
      : { w: t.frame.w * (widen.get(key(t)) ?? 1.06) + 2 * l.style.paddingX + l.style.size * 0.2, h: Math.max(l.h, t.frame.h * 2) };
  const withMeasureFrames = (d: Design) => targets.reduce((acc, t) => patchLayer(acc, t.pageId, t.layerId, (l) => ({ ...l, ...measureFrame(t, l) })), d);

  // 1. Größe (bis zu vier Runden, bis nichts mehr springt)
  for (let round = 0; round < 4 && (round === 0 || Date.now() - t0 < budgetMs); round++) {
    const trial = withMeasureFrames(design);
    const m = await renderer.measure(trial);
    let changed = false;
    for (const t of targets) {
      const got = inkOf(trial, m, t);
      if (!got) continue;
      const { raw, ink, layer } = got;
      let ratio: number;
      if (t.lines === 1) {
        const rW = t.frame.w / ink.w, rH = t.frame.h / ink.h;
        // Breite angleichen, solange die Höhe dabei glaubwürdig bleibt; sonst Höhe, Breite über Laufweite
        ratio = clamp(rW, rH * 0.9, rH * 1.1);
      } else {
        const n = lineCount(raw.h, layer.style);
        const f = widen.get(key(t)) ?? 1.06;
        if (n > t.lines && f < 1.45) {
          widen.set(key(t), f * 1.1);
          changed = true;
          continue;
        }
        ratio = t.frame.h / ink.h;
      }
      if (Math.abs(ratio - 1) < 0.02) continue;
      const size = clamp(Math.round(layer.style.size * clamp(ratio, 0.5, 2) * 2) / 2, 5, 600);
      if (size !== layer.style.size) {
        design = patchLayer(design, t.pageId, t.layerId, (l) => ({ ...l, style: { ...l.style, size } }));
        changed = true;
      }
    }
    if (!changed) break;
  }

  // 2. Laufweite für einzeilige Texte, die im Bild breiter laufen als bei uns
  {
    const trial = withMeasureFrames(design);
    const m = await renderer.measure(trial);
    for (const t of targets) {
      if (t.lines !== 1) continue;
      const got = inkOf(trial, m, t);
      if (!got) continue;
      const { ink, layer } = got;
      const chars = [...textOf(trial, layer).replaceAll("\u00AD", "")].length;
      if (chars < 4 || Math.abs(t.frame.w / ink.w - 1) < 0.04) continue;
      const ls = clamp(layer.style.letterSpacing + (t.frame.w - ink.w) / (layer.style.size * chars), -0.03, 0.45);
      design = patchLayer(design, t.pageId, t.layerId, (l) => ({ ...l, style: { ...l.style, letterSpacing: Math.round(ls * 1000) / 1000 } }));
    }
  }

  // 3. Endgültiger Rahmen und Lage
  {
    const trial = withMeasureFrames(design);
    const m = await renderer.measure(trial);
    for (const t of targets) {
      const got = inkOf(trial, m, t);
      const mm = m[t.pageId]?.[t.layerId];
      if (!got || !mm) continue;
      const { raw, ink, layer } = got;
      const s = layer.style;
      const contentH = mm.contentH;
      if (t.pill && t.pillFrame) {
        // Button: mittig auf dem Button aus dem Bild, wächst nur, wenn der Text mehr Platz braucht
        const pf = t.pillFrame;
        const w = Math.max(pf.w, raw.w + 2 * s.paddingX + 2);
        const h = Math.max(pf.h, contentH + 2 * s.paddingY + 1);
        design = patchLayer(design, t.pageId, t.layerId, (l) => ({ ...l, x: pf.x + pf.w / 2 - w / 2, y: pf.y + pf.h / 2 - h / 2, w, h }));
        continue;
      }
      const w = t.lines === 1 ? raw.w + 2 * s.paddingX + s.size * 0.5 + 2 : layer.w;
      const h = Math.max(layer.h, contentH + 2 * s.paddingY + 1, t.frame.h + s.size * 0.6);
      const right = t.frame.x + t.frame.w;
      const x =
        s.align === "center"
          ? t.frame.x + t.frame.w / 2 - (ink.x + ink.w / 2 - (layer.x + layer.w / 2)) - w / 2
          : s.align === "right"
            ? right + (layer.x + layer.w - (ink.x + ink.w)) - w
            : t.frame.x - (ink.x - layer.x);
      const y = layer.y + (t.frame.y - ink.y);
      design = patchLayer(design, t.pageId, t.layerId, (l) => ({ ...l, x, y, w, h }));
    }
  }

  // 4. Ergebnis messen
  const m = await renderer.measure(design);
  const fit = targets.map((t) => {
    const got = inkOf(design, m, t);
    return { slot: t.slot, overlap: got ? Math.round(iou(got.ink, t.frame) * 100) / 100 : 0, size: layerIn(design, t)?.style.size ?? 0 };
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

const isFullBleed = (page: Page, l: Layer) => l.x <= 0.5 && l.y <= 0.5 && l.x + l.w >= page.width - 0.5 && l.y + l.h >= page.height - 0.5;

/**
 * Nano Banana malt im Seitenverhältnis 2:3, A4 ist etwas breiter: Oben und unten fällt beim
 * Zuschnitt ein Streifen weg, Texte am Rand landen dann außerhalb der Safe Zone. Der
 * Hintergrund ist textfrei, also rücken wir sie nach innen. Was darunter oder daneben steht
 * und zu nah käme, rückt mit (Abstände bleiben). Mehr als 12 % der Seitenhöhe nie.
 */
export function nudgeIntoSafeZone(design: Design, m: Measurements): { design: Design; moved: string[] } {
  const moved: string[] = [];
  const pages = design.pages.map((page) => {
    const s = page.safeZone;
    if (!s) return page;
    const zone = { l: s.left, t: s.top, r: page.width - s.right, b: page.height - s.bottom };
    const items = page.layers.flatMap((l): { l: Layer; box: Frame }[] => {
      if (l.hidden || l.pinned) return [];
      if (l.type === "text") {
        const ink = m[page.id]?.[l.id]?.ink;
        const box = l.style.background ? { x: l.x, y: l.y, w: l.w, h: l.h } : ink && ink.w > 0 && ink.h > 0 ? ink : null;
        return box ? [{ l, box }] : [];
      }
      if (l.type === "logo" || (l.type === "image" && !isFullBleed(page, l))) return [{ l, box: { x: l.x, y: l.y, w: l.w, h: l.h } }];
      return [];
    });
    const hov = (a: Frame, b: Frame) => a.x < b.x + b.w && b.x < a.x + a.w;
    const limit = page.height * 0.12;
    const shift = new Map<string, number>();
    const mid = page.height / 2;

    // Oben: von oben nach unten, nach unten schieben
    const top = items.filter((i) => i.box.y + i.box.h / 2 < mid).sort((a, b) => a.box.y - b.box.y);
    for (const i of top) {
      let want = Math.max(0, zone.t - i.box.y);
      for (const j of top) {
        const dj = shift.get(j.l.id) ?? 0;
        if (j === i || dj <= 0 || !hov(i.box, j.box) || j.box.y + j.box.h > i.box.y + 0.25 * i.box.h) continue;
        const gap = Math.max(0, i.box.y - (j.box.y + j.box.h));
        const keep = Math.min(gap, Math.max(4, 0.5 * i.box.h));
        want = Math.max(want, j.box.y + j.box.h + dj + keep - i.box.y);
      }
      if (want > 0.05 && want <= limit) shift.set(i.l.id, want);
    }
    // Unten: von unten nach oben, nach oben schieben
    const bottom = items.filter((i) => i.box.y + i.box.h / 2 >= mid).sort((a, b) => b.box.y + b.box.h - (a.box.y + a.box.h));
    for (const i of bottom) {
      const iBottom = i.box.y + i.box.h;
      let want = Math.max(0, iBottom - zone.b);
      for (const j of bottom) {
        const dj = -(shift.get(j.l.id) ?? 0);
        if (j === i || dj <= 0 || !hov(i.box, j.box) || j.box.y < iBottom - 0.25 * i.box.h) continue;
        const gap = Math.max(0, j.box.y - iBottom);
        const keep = Math.min(gap, Math.max(4, 0.5 * i.box.h));
        want = Math.max(want, iBottom - (j.box.y - dj - keep));
      }
      if (want > 0.05 && want <= limit) shift.set(i.l.id, -want);
    }

    if (!shift.size && !items.some((i) => i.box.x < zone.l || i.box.x + i.box.w > zone.r)) return page;
    const layers = page.layers.map((l) => {
      const it = items.find((i) => i.l === l);
      if (!it) return l;
      const dy = shift.get(l.id) ?? 0;
      // Seitlich nur, wenn es in die Breite passt (zu breite Texte meldet die Prüfung)
      const fits = it.box.w <= zone.r - zone.l;
      const dx = !fits ? 0 : it.box.x < zone.l ? zone.l - it.box.x : it.box.x + it.box.w > zone.r ? zone.r - (it.box.x + it.box.w) : 0;
      if (Math.abs(dx) < 0.05 && Math.abs(dy) < 0.05) return l;
      moved.push(l.name);
      return { ...l, x: Math.round((l.x + dx) * 10) / 10, y: Math.round((l.y + dy) * 10) / 10 };
    });
    return { ...page, layers };
  });
  return { design: { ...design, pages }, moved };
}

/**
 * Letzter Schliff vor der Vorschau: in die Safe Zone rücken, dann Schriftfarben, die auf dem
 * Bild dahinter zu wenig Kontrast haben, durch die Markenfarbe mit dem besten Kontrast
 * ersetzen. Eine ruhige Fläche hinter den Text legt nur die Person selbst (Vorschlag im Editor).
 */
export async function settleLayout(design: Design, kit: BrandKit, renderer: Renderer): Promise<{ design: Design; notes: string[] }> {
  const notes: string[] = [];
  const nudged = nudgeIntoSafeZone(design, await renderer.measure(design));
  let d = nudged.design;
  if (nudged.moved.length) notes.push(`in die Safe Zone gerückt: ${nudged.moved.join(", ")}`);
  const recolor = lintDesign(d, kit, await renderer.measure(d)).filter((i) => i.ruleId === "contrast" && i.fix?.label.startsWith("Farbe"));
  if (recolor.length) {
    d = applyChanges(d, recolor.flatMap((i) => i.fix!.changes));
    notes.push(`Schriftfarbe für Kontrast: ${recolor.map((i) => `${i.title.split(":")[0]} → ${i.fix!.label.slice(8)}`).join(", ")}`);
  }
  return { design: d, notes };
}
