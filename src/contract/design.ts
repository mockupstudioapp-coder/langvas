import { objectInfo } from "./object-info";
import { z } from "zod";

/**
 * Design-JSON v1: die gemeinsame Basis für Editor, Renderer, Linter und Export.
 *
 * - Inhalte (Texte) liegen zentral in `content` und werden von Text-Ebenen über
 *   `contentRef` referenziert. Dadurch teilen sich Poster und Story denselben Text,
 *   solange eine Ebene kein `override` ("Nur hier") hat.
 * - Layout (Position, Größe, Stil) gehört immer zur Ebene, also pro Format.
 * - Koordinaten sind in den Einheiten der Seite (`unit`), Ursprung = Endformat-Ecke
 *   oben links (ohne Beschnitt).
 */

export const ColorSchema = z.string().describe("Hex (#RRGGBB / #RRGGBBAA) oder Brand-Token wie 'brand.primary'");

export const TextStyleSchema = z.object({
  font: z.enum(["display", "body"]),
  size: z.number().positive(),
  weight: z.number().int().min(100).max(900),
  lineHeight: z.number().positive(),
  letterSpacing: z.number().default(0).describe("in em"),
  color: ColorSchema,
  align: z.enum(["left", "center", "right"]).default("left"),
  uppercase: z.boolean().default(false),
  background: ColorSchema.optional(),
  paddingX: z.number().min(0).default(0),
  paddingY: z.number().min(0).default(0),
  radius: z.number().min(0).default(0),
  verticalAlign: z.enum(["top", "center", "bottom"]).default("top"),
});

const LayerBase = z.object({
  id: z.string(),
  name: z.string(),
  x: z.number(),
  y: z.number(),
  w: z.number().positive(),
  h: z.number().positive(),
  rotation: z.number().default(0),
  hidden: z.boolean().default(false),
  /** Bewusst angepasst: Auto-Layout und Auto-Fix lassen Position/Größe stehen. */
  pinned: z.boolean().default(false),
});

export const TextLayerSchema = LayerBase.extend({
  type: z.literal("text"),
  contentRef: z.string(),
  /** "Nur hier": eigener Text nur auf dieser Seite, statt des geteilten Inhalts. */
  override: z.string().nullable().default(null),
  style: TextStyleSchema,
});

export const ShapeLayerSchema = LayerBase.extend({
  type: z.literal("shape"),
  shape: z.enum(["rect", "ellipse"]),
  fill: ColorSchema.optional(),
  stroke: ColorSchema.optional(),
  strokeWidth: z.number().min(0).default(0),
  radius: z.number().min(0).default(0),
});

export const LogoLayerSchema = LayerBase.extend({
  type: z.literal("logo"),
  color: ColorSchema,
});

export const BackdropSchema = z.object({
  /** Bild, aus dem das Raster stammt. */
  src: z.string(),
  /** Pixelmaße des Bildes (Seitenverhältnis für cover/contain). */
  w: z.number().positive(),
  h: z.number().positive(),
  cols: z.number().int().positive(),
  rows: z.number().int().positive(),
  /** Base64, ein Byte pro Zelle (siehe design-system/lint/backdrop.ts). */
  luma: z.string(),
});

export const ImageLayerSchema = LayerBase.extend({
  objectInfo: objectInfo.optional(),
  type: z.literal("image"),
  src: z.string(),
  /** Verweis auf ein Asset im Design System (Freigabe wird geprüft). */
  assetRef: z.string().nullable().default(null),
  fit: z.enum(["cover", "contain"]).default("cover"),
  alt: z.string().default(""),
  /**
   * Ausschnitt nur für diese Seite: Fokuspunkt (0–1) und Zoom (≥ 1). null = Zuschnitt
   * des Archetyps (mittig, ohne Zoom).
   */
  crop: z.object({ x: z.number().min(0).max(1), y: z.number().min(0).max(1), zoom: z.number().min(1).max(4) }).nullable().default(null),
  /** Bildplätze mit demselben Schlüssel zeigen in allen Formaten dasselbe Bild (wie geteilte Texte). */
  shared: z.string().nullable().default(null),
  /** Helligkeitsraster des Bildes für die Kontrastprüfung (gilt nur, solange src gleich bleibt). */
  backdrop: BackdropSchema.optional(),
  /**
   * Hochgerechnete Fassung nur für Druck und Export. Der Editor zeigt weiter `src`;
   * gilt nur, solange `for` gleich `src` ist (ein neues Bild braucht eine neue Fassung).
   */
  print: z.object({ for: z.string(), src: z.string(), width: z.number().positive(), height: z.number().positive() }).optional(),
});

export const LayerSchema = z.discriminatedUnion("type", [
  TextLayerSchema,
  ShapeLayerSchema,
  LogoLayerSchema,
  ImageLayerSchema,
]);

export const InsetsSchema = z.object({
  top: z.number(),
  right: z.number(),
  bottom: z.number(),
  left: z.number(),
});

export const PageSchema = z.object({
  id: z.string(),
  name: z.string(),
  format: z.enum(["poster-a4", "story-9x16"]),
  unit: z.enum(["pt", "px"]),
  width: z.number().positive(),
  height: z.number().positive(),
  /** Beschnittzugabe je Seite in `unit` (A4: 3 mm = 8.504 pt). */
  bleed: z.number().min(0).default(0),
  safeZone: InsetsSchema.optional(),
  background: ColorSchema,
  /** Reihenfolge = Zeichenreihenfolge (erste Ebene liegt ganz unten). */
  layers: z.array(LayerSchema),
});

export const ContentFieldSchema = z.object({
  id: z.string(),
  label: z.string(),
  value: z.string(),
  /** Geschützt: KI und Auto-Fix dürfen diesen Text nie ändern. */
  protected: z.boolean().default(false),
  /** Woher der Inhalt stammt, z. B. „Briefing“ oder der Name des Dokuments. */
  source: z.string().optional(),
});

export const DesignSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string(),
  title: z.string(),
  brandKit: z.string(),
  /**
   * Schriften, die nur für dieses Design gelten (Modus ohne Design System: die Art
   * Direction wählt eine freie Headline-Schrift). Fehlt das, gelten die Schriften des Kits.
   */
  fonts: z.object({ display: z.string().optional(), body: z.string().optional() }).optional(),
  content: z.record(z.string(), ContentFieldSchema),
  pages: z.array(PageSchema).min(1),
});

export type TextStyle = z.infer<typeof TextStyleSchema>;
export type TextLayer = z.infer<typeof TextLayerSchema>;
export type ShapeLayer = z.infer<typeof ShapeLayerSchema>;
export type LogoLayer = z.infer<typeof LogoLayerSchema>;
export type ImageLayer = z.infer<typeof ImageLayerSchema>;
export type PrintVersion = NonNullable<ImageLayer["print"]>;

/** Quelle für Druck und Export: die hochgerechnete Fassung, solange sie zum Bild passt. */
export function printSource(layer: Pick<ImageLayer, "src" | "print">): string {
  return layer.print && layer.print.for === layer.src ? layer.print.src : layer.src;
}
export type Backdrop = z.infer<typeof BackdropSchema>;
export type Layer = z.infer<typeof LayerSchema>;
export type Page = z.infer<typeof PageSchema>;
export type ContentField = z.infer<typeof ContentFieldSchema>;
export type Design = z.infer<typeof DesignSchema>;
export type Insets = z.infer<typeof InsetsSchema>;

export const MM_PER_PT = 25.4 / 72;
export const mmToPt = (mm: number) => mm / MM_PER_PT;

/** CSS-Pixel pro Seiteneinheit bei 100 % (1pt = 4/3 CSS px). */
export const cssPxPerUnit = (page: Pick<Page, "unit">) => (page.unit === "pt" ? 96 / 72 : 1);

export function textOf(design: Design, layer: TextLayer): string {
  if (layer.override !== null) return layer.override;
  return design.content[layer.contentRef]?.value ?? "";
}

export function isShared(design: Design, layer: TextLayer): boolean {
  if (layer.override !== null) return false;
  let uses = 0;
  for (const p of design.pages)
    for (const l of p.layers) if (l.type === "text" && l.contentRef === layer.contentRef && l.override === null) uses++;
  return uses > 1;
}

/** Messwerte des Renderers für eine Text-Ebene, in Seiteneinheiten. */
export interface TextMeasure {
  /** Benötigte Größe des Inhalts (scrollWidth/scrollHeight). */
  contentW: number;
  contentH: number;
  /** Verfügbare Größe im Rahmen. */
  boxW: number;
  boxH: number;
  /** Tatsächlich bedruckte Fläche der Zeichen, relativ zur Seite. */
  ink: { x: number; y: number; w: number; h: number } | null;
}

export type Measurements = Record<string, Record<string, TextMeasure>>; // pageId -> layerId -> measure

