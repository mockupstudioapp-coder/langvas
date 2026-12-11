import type { BrandKit } from "@/contract/brand-kit";
import { DesignSchema, mmToPt, type ContentField, type Design, type Layer, type Page } from "@/contract/design";

/**
 * Skills = Gestaltungswissen pro Format. Ein Skill kennt seine Slots (welche Inhalte
 * es braucht), deren Grenzen und baut aus Inhalt + Entscheidungen deterministisch eine
 * Seite. Die KI (Planner) entscheidet Inhalt und Varianten, das Layout kommt aus dem
 * Skill. Dadurch sind Ergebnisse markentreu und reproduzierbar.
 *
 * Skills gehören zum Design System: Ein Unternehmen kann eigene Skills mitbringen.
 * Ohne Design System nutzt der Design Space die Standard-Skills mit dem neutralen Kit.
 */

export type SlotId = "eyebrow" | "headline" | "date" | "place" | "program" | "cta" | "contact";

export interface SlotDef {
  id: SlotId;
  label: string;
  required: boolean;
  maxChars: number;
  /** Fakten aus dem Briefing: werden geschützt, KI/Auto-Fix ändern sie nie. */
  fact: boolean;
  hint: string;
}

export const SLOTS: SlotDef[] = [
  { id: "eyebrow", label: "Absender", required: true, maxChars: 32, fact: false, hint: "Wer lädt ein, Versalien, kurz" },
  { id: "headline", label: "Headline", required: true, maxChars: 22, fact: false, hint: "1–2 Wörter. Mögliche Trennstellen mit | markieren, z. B. Weihnachts|markt" },
  { id: "date", label: "Datum", required: true, maxChars: 40, fact: true, hint: "Wochentag, Datum, Uhrzeit wie im Briefing" },
  { id: "place", label: "Ort", required: true, maxChars: 40, fact: true, hint: "Ort wie im Briefing" },
  { id: "program", label: "Programm", required: false, maxChars: 60, fact: false, hint: "3–4 Punkte mit · getrennt" },
  { id: "cta", label: "Anmeldung", required: true, maxChars: 40, fact: true, hint: "Handlungsaufforderung inkl. Frist wie im Briefing, endet auf →" },
  { id: "contact", label: "Kontakt", required: false, maxChars: 48, fact: true, hint: "Ansprechperson wie im Briefing" },
];

export type FormatId = Page["format"];

export interface Visual {
  kind: "shape" | "image";
  /** Bild-URL (generiert oder Asset). */
  src?: string | null;
  assetRef?: string | null;
  alt?: string;
}

export interface CompositionChoices {
  background: "primary" | "navy";
  visual: Visual;
}

export interface Skill {
  id: FormatId;
  name: string;
  description: string;
  slots: SlotId[];
  compose(content: Record<string, ContentField>, choices: CompositionChoices, kit: BrandKit): Page;
}

/** Grobe Startgröße der Headline nach längster Zeile, der Linter feilt nach. */
function headlineSize(text: string, boxW: number, max: number): number {
  const lines = text.split(/[\s­]/).map((w) => w.length + (text.includes("­") ? 1 : 0));
  const longest = Math.max(...lines, 4);
  return Math.min(max, Math.floor(boxW / (longest * 0.55)));
}

function visualLayers(prefix: string, choices: CompositionChoices, box: { x: number; y: number; w: number; h: number }): Layer[] {
  const v = choices.visual;
  const shown = v.kind === "image" && !!v.src;
  // Der Bildplatz existiert immer (ausgeblendet, wenn leer): So kann eine KI-Änderung
  // wie „zeig den Thermobecher“ ihn füllen, und der Schritt bleibt einzeln rückgängig.
  return [
    {
      id: `${prefix}-visual`, name: "Bild", type: "image", src: shown ? v.src! : "", assetRef: shown ? (v.assetRef ?? null) : null, alt: shown ? (v.alt ?? "") : "",
      fit: "contain", crop: null, shared: "visual", ...box, rotation: 0, hidden: !shown, pinned: false,
    },
  ];
}

const has = (content: Record<string, ContentField>, id: SlotId) => !!content[id]?.value?.trim();

export const posterA4: Skill = {
  id: "poster-a4",
  name: "Poster A4",
  description: "Aushang A4 hoch, Druck mit 3 mm Beschnitt. Headline groß, Fakten-Block unten, Anmelde-Pille.",
  slots: ["eyebrow", "headline", "date", "place", "program", "cta", "contact"],
  compose(content, choices, kit) {
    const W = mmToPt(210), H = mmToPt(297);
    const headline = content.headline?.value ?? "";
    const layers: Layer[] = [
      { id: "p-ring", name: "Ring", type: "shape", shape: "ellipse", x: 250, y: -160, w: 520, h: 520, stroke: "#FFFFFF33", strokeWidth: 1.5, rotation: 0, hidden: false, pinned: false, radius: 0 },
      { id: "p-circle", name: "Kreis", type: "shape", shape: "ellipse", x: 312, y: -112, w: 400, h: 400, fill: "brand.accent", rotation: 0, hidden: false, pinned: false, strokeWidth: 0, radius: 0 },
      ...visualLayers("p", choices, { x: 330, y: 20, w: 230, h: 230 }),
      text("p-eyebrow", "Absender", "eyebrow", 48, 52, 360, 18, { font: "body", size: 10, weight: 700, lineHeight: 1.2, letterSpacing: 0.22, color: "brand.white", uppercase: true }),
      text("p-headline", "Headline", "headline", 44, 262, 520, 230, { font: "display", size: headlineSize(headline, 520, 112), weight: 900, lineHeight: 0.88, letterSpacing: -0.035, color: "brand.white", verticalAlign: "bottom" }),
      { id: "p-rule", name: "Linie", type: "shape", shape: "rect", x: 48, y: 548, w: 499, h: 1.5, fill: "brand.white", rotation: 0, hidden: false, pinned: false, strokeWidth: 0, radius: 0 },
      text("p-date", "Datum", "date", 48, 572, 499, 40, { font: "body", size: 28, weight: 700, lineHeight: 1.15, letterSpacing: -0.01, color: "brand.white" }),
      text("p-place", "Ort", "place", 48, 622, 499, 24, { font: "body", size: 16, weight: 500, lineHeight: 1.3, color: "brand.white" }),
    ];
    if (has(content, "program")) layers.push(text("p-program", "Programm", "program", 48, 646, 499, 24, { font: "body", size: 16, weight: 500, lineHeight: 1.3, color: "brand.white" }));
    if (has(content, "cta")) layers.push(
      text("p-cta", "Anmeldung", "cta", 48, 726, Math.min(499, 60 + (content.cta?.value.length ?? 20) * 7.6), 40, { font: "body", size: 14, weight: 700, lineHeight: 1, color: "brand.navy", background: "brand.accent", paddingX: 18, radius: 20, verticalAlign: "center" }),
    );
    if (has(content, "contact")) layers.push(text("p-contact", "Kontakt", "contact", 48, 794, 340, 16, { font: "body", size: 9, weight: 500, lineHeight: 1.3, color: "#FFFFFFCC" }));
    // Der Logo-Platz existiert immer, ohne Wortmarke ausgeblendet: So kann „Marke anwenden“ ihn später zeigen.
    layers.push({ id: "p-logo", name: "Logo", type: "logo", x: 431, y: 790, w: 116, h: 20, color: "brand.white", rotation: 0, hidden: !kit.logo.wordmark, pinned: false });
    // Sicherheitsabstand im Druck: 5 mm zum Schnitt, damit nichts angeschnitten wird
    const safe = mmToPt(5);
    return {
      id: "poster", name: "A4 Poster", format: "poster-a4", unit: "pt", width: W, height: H, bleed: mmToPt(3),
      safeZone: { top: safe, right: safe, bottom: safe, left: safe }, background: `brand.${choices.background}`, layers,
    };
  },
};

export const story916: Skill = {
  id: "story-9x16",
  name: "Instagram Story",
  description: "1080 × 1920 px, Safe Zone oben 250 / unten 280 px. Keine Fließtexte, Headline im oberen Drittel.",
  slots: ["eyebrow", "headline", "date", "place", "cta"],
  compose(content, choices) {
    const headline = content.headline?.value ?? "";
    const layers: Layer[] = [
      { id: "s-circle", name: "Kreis", type: "shape", shape: "ellipse", x: 640, y: -400, w: 900, h: 900, fill: "brand.accent", rotation: 0, hidden: false, pinned: false, strokeWidth: 0, radius: 0 },
      // Absender links, Kreis und Motiv rechts: nichts überlappt (weiß auf Lime wäre unlesbar).
      // Gesperrte Versalien brauchen Platz: Der Absender darf zweizeilig laufen statt unter 24 px zu schrumpfen.
      ...visualLayers("s", choices, { x: 610, y: 250, w: 380, h: 380 }),
      text("s-eyebrow", "Absender", "eyebrow", 90, 300, 480, 68, { font: "body", size: 26, weight: 700, lineHeight: 1.2, letterSpacing: 0.22, color: "brand.white", uppercase: true }),
      text("s-headline", "Headline", "headline", 90, 640, 900, 440, { font: "display", size: headlineSize(headline, 900, 230), weight: 900, lineHeight: 0.88, letterSpacing: -0.035, color: "brand.white", verticalAlign: "bottom" }),
      text("s-date", "Datum", "date", 90, 1300, 900, 84, { font: "body", size: 64, weight: 700, lineHeight: 1.15, letterSpacing: -0.01, color: "brand.white" }),
      text("s-place", "Ort", "place", 90, 1400, 900, 56, { font: "body", size: 40, weight: 500, lineHeight: 1.3, color: "brand.white" }),
    ];
    if (has(content, "cta")) layers.push(
      text("s-cta", "Anmeldung", "cta", 90, 1510, Math.min(900, 120 + (content.cta?.value.length ?? 20) * 21), 100, { font: "body", size: 38, weight: 700, lineHeight: 1, color: "brand.navy", background: "brand.accent", paddingX: 44, radius: 50, verticalAlign: "center" }),
    );
    if (has(content, "contact") && !has(content, "cta")) {
      // ohne Anmeldung: Kontakt nimmt den Platz der Pille ein
      layers.push(text("s-contact", "Kontakt", "contact", 90, 1520, 900, 50, { font: "body", size: 32, weight: 500, lineHeight: 1.3, color: "#FFFFFFCC" }));
    }
    return {
      id: "story", name: "Instagram Story", format: "story-9x16", unit: "px", width: 1080, height: 1920, bleed: 0,
      safeZone: { top: 250, right: 72, bottom: 280, left: 72 }, background: `brand.${choices.background}`, layers,
    };
  },
};

export const SKILLS: Record<FormatId, Skill> = { "poster-a4": posterA4, "story-9x16": story916 };

function text(
  id: string, name: string, contentRef: string, x: number, y: number, w: number, h: number,
  style: Partial<Extract<Layer, { type: "text" }>["style"]> & Pick<Extract<Layer, { type: "text" }>["style"], "font" | "size" | "weight" | "lineHeight" | "color">,
): Layer {
  return {
    id, name, type: "text", contentRef, override: null, x, y, w, h, rotation: 0, hidden: false, pinned: false,
    style: { letterSpacing: 0, align: "left", uppercase: false, paddingX: 0, paddingY: 0, radius: 0, verticalAlign: "top", ...style },
  };
}

/** "Weihnachts|markt" → Weihnachts + weicher Trennstrich + markt */
export function softHyphenate(s: string): string {
  return s.replaceAll("|", "­");
}

export interface BuildInput {
  id: string;
  title: string;
  kit: BrandKit;
  formats: FormatId[];
  slots: Partial<Record<SlotId, string>>;
  /** Welche Slots geschützt werden (Standard: alle Fakten-Slots). */
  protectedSlots?: SlotId[];
  /** Quelle je Slot („Briefing“ oder Dateiname), wird am Inhalt vermerkt. */
  sources?: Partial<Record<SlotId, string>>;
  choices: CompositionChoices;
}

/** Baut ein Design-JSON aus Slots + Entscheidungen über die Skills des Design Systems. */
export function buildDesign(input: BuildInput): Design {
  const protectedSlots = new Set(input.protectedSlots ?? SLOTS.filter((s) => s.fact).map((s) => s.id));
  const content: Record<string, ContentField> = {};
  for (const def of SLOTS) {
    const raw = input.slots[def.id];
    if (!raw?.trim()) continue;
    const value = def.id === "headline" ? softHyphenate(raw.trim()) : raw.trim();
    const source = input.sources?.[def.id];
    content[def.id] = { id: def.id, label: def.label, value, protected: protectedSlots.has(def.id), ...(source ? { source } : {}) };
  }
  const allowed = input.formats.filter((f) => input.kit.skills.includes(f));
  const pages = allowed.map((f) => SKILLS[f].compose(content, input.choices, input.kit));
  return DesignSchema.parse({ schemaVersion: 1, id: input.id, title: input.title, brandKit: input.kit.id, content, pages });
}
