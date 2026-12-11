/**
 * Datentypen der DS-Extraktion (Flow 3 v2: N1 Quelle → N2 Lesen → N3 Entscheiden).
 * RawPage kommt aus dem Browser (collect.ts), alles andere rechnet der Server.
 */

export type Bg = { kind: "color"; hex: string } | { kind: "image" } | { kind: "gradient"; css: string };

export interface RawHeading {
  tag: string;
  text: string;
  family: string;
  weight: number;
  size: number;
  transform: string;
  letterSpacing: string;
  lineHeight: string;
  color: string | null;
  ownBg: string | null;
  effBg: Bg;
  shadow: string | null;
  stroke: string | null;
  gradient: boolean;
  align: string;
  italic: boolean;
  top: number;
  width: number;
  accent: { text: string; color: string | null; bg: string | null; italic: boolean; family: string; weight: number; underline: boolean } | null;
}

export interface RawPage {
  url: string;
  title: string;
  lang: string;
  viewport: { w: number; h: number };
  measuredHeight: number;
  samples: { total: number; imagePts: number; gradientPts: number; surface: Record<string, number>; gradients: Record<string, number> };
  textColor: Record<string, number>;
  /** "bgHex>fgHex" (oder "image>fg", "gradient>fg") → Zeichen */
  pairs: Record<string, number>;
  /** "Familie|Gewicht|h oder b" → Zeichen */
  fonts: Record<string, number>;
  bodySizes: Record<string, number>;
  heads: RawHeading[];
  buttons: { bg: string; color: string | null; radius: string; height: number; text: string; family: string; weight: number; transform: string }[];
  images: { src: string; w: number; h: number; area: number; alt: string; top: number }[];
  logos: { kind: "svg" | "img"; svg: string | null; src: string | null; alt: string; w: number; h: number; top: number; bg: Bg; score: number }[];
  mainText: string;
  about: { href: string; text: string }[];
  meta: { description: string; ogImage: string; siteName: string; themeColor: string };
  fontFaces: string[];
  fontLinks: string[];
  /** Echte Schrift → Name, unter dem die Website sie zuerst anfordert (z. B. „Recoleta Bold“ → „pk-recoleta“). */
  fontAlias?: Record<string, string>;
  /** Wo eine Farbe als Fläche, Text oder Button vorkommt (Seitenkoordinaten). */
  spots?: Spot[];
  /** „tl tr br bl|kürzere Seite“ → Fläche in px² */
  corners?: Record<string, number>;
}

export interface Spot {
  kind: "bg" | "text" | "button";
  hex: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Kleiner Ausschnitt der Website rund um eine Fundstelle. */
export interface SiteCrop {
  src: string;
  kind: Spot["kind"];
  hex: string;
  w: number;
  h: number;
}

/** Ein gespeichertes Bild (Website-Bild, Upload oder Logo). src zeigt auf /api/assets/… */
export interface DsImage {
  id: string;
  src: string;
  /** Wo es herkommt: Bild-URL der Website oder Dateiname des Uploads. */
  origin: string;
  from: "website" | "upload";
  width: number;
  height: number;
  alt: string;
}

export interface DsLogo extends DsImage {
  kind: "svg" | "img";
  /** Hintergrund, auf dem das Logo auf der Website steht. */
  onColor: string | null;
  score: number;
}

/** Ergebnis von Schritt „measure“: was der Browser gesehen und gespeichert hat. */
export interface SiteMeasure {
  url: string;
  finalUrl: string;
  title: string;
  lang: string;
  screenshot: string | null;
  raw: Omit<RawPage, "logos" | "images" | "mainText">;
  mainText: string;
  aboutPages: { url: string; title: string; text: string }[];
  images: DsImage[];
  logos: DsLogo[];
  ms: number;
  notes: string[];
  crops?: SiteCrop[];
}

export interface PaletteColor {
  id: string;
  hex: string;
  name: string;
  /** Anteil an der sichtbaren Fläche ohne Bilder, 0..1 */
  surface: number;
  /** Anteil an allen Textzeichen, 0..1 */
  text: number;
  buttons: number;
  headings: number;
  roles: string[];
  share: "dominant" | "supporting" | "accent" | "rare";
}

export interface MeasuredTitle {
  family: string;
  weight: number;
  sizePx: number;
  bodyPx: number;
  case: "sentence" | "upper" | "title" | "mixed";
  leading: "tight" | "normal" | "loose";
  align: "left" | "center" | "right" | "mixed";
  /** Anteil der Überschriften mit dieser Behandlung, 0..1 */
  treatments: { onSurface: number; shadow: number; outline: number; gradient: number; accentWord: number };
  colors: string[];
  accentSample: { text: string; how: string } | null;
  samples: string[];
  count: number;
}

export interface MeasuredBrand {
  name: string;
  colors: PaletteColor[];
  imageShare: number;
  pairings: { bg: string; fg: string; share: number }[];
  fonts: { family: string; role: "Überschriften" | "Fließtext" | "Buttons" | "Zweitschrift"; weights: number[]; share: number; loaded: boolean; alias?: string; css?: string }[];
  title: MeasuredTitle | null;
  button: { radius: string; bg: string; color: string | null } | null;
  /** Gemessene Eckenformen großer Kästen, nach Flächenanteil */
  shapes?: { kind: ShapeKind; share: number; sample: string }[];
  fontCss: string[];
}

export type ShapeKind = "eckig" | "leicht gerundet" | "deutlich gerundet" | "rund oder Pille" | "eine Ecke anders";
