import { DesignSchema, mmToPt, type Design } from "@/lib/design/schema";

/**
 * Handgebautes Referenz-Design: "Einladung Sommerfest" als A4-Poster + Story.
 * Dient als Ziel für die spätere Generierung und als Testfall für Editor/Export.
 * Die Story-Headline ist bewusst etwas zu groß, damit die Prüfung einen Hinweis zeigt.
 */
const A4_W = mmToPt(210);
const A4_H = mmToPt(297);
const BLEED = mmToPt(3);

const raw = {
  schemaVersion: 1,
  id: "sommerfest-2026",
  title: "Einladung Sommerfest",
  brandKit: "nordlicht",
  content: {
    eyebrow: { id: "eyebrow", label: "Absender", value: "NORDLICHT TEAM PRESENTS", protected: false },
    headline: { id: "headline", label: "Headline", value: "Sommer­fest", protected: false },
    date: { id: "date", label: "Datum", value: "Fr, 3. Juli · ab 17 Uhr", protected: false },
    place: { id: "place", label: "Ort", value: "Dachterrasse, Haus B", protected: false },
    program: { id: "program", label: "Programm", value: "DJ · Grill · Spritz-Bar · Plus-One willkommen", protected: false },
    cta: { id: "cta", label: "Anmeldung", value: "Jetzt anmelden bis 20. Juni →", protected: true },
    contact: { id: "contact", label: "Kontakt", value: "Fragen? Mara Kühn · Durchwahl 214", protected: true },
  },
  pages: [
    {
      id: "poster",
      name: "A4 Poster",
      format: "poster-a4",
      unit: "pt",
      width: A4_W,
      height: A4_H,
      bleed: BLEED,
      background: "brand.primary",
      layers: [
        { id: "p-ring", name: "Ring", type: "shape", shape: "ellipse", x: 250, y: -160, w: 520, h: 520, stroke: "#FFFFFF33", strokeWidth: 1.5 },
        { id: "p-circle", name: "Kreis", type: "shape", shape: "ellipse", x: 312, y: -112, w: 400, h: 400, fill: "brand.accent" },
        {
          id: "p-eyebrow", name: "Absender", type: "text", contentRef: "eyebrow", x: 48, y: 52, w: 360, h: 18,
          style: { font: "body", size: 10, weight: 700, lineHeight: 1.2, letterSpacing: 0.22, color: "brand.white", uppercase: true },
        },
        {
          id: "p-headline", name: "Headline", type: "text", contentRef: "headline", x: 44, y: 262, w: 520, h: 230,
          style: { font: "display", size: 112, weight: 900, lineHeight: 0.88, letterSpacing: -0.035, color: "brand.white" },
        },
        { id: "p-rule", name: "Linie", type: "shape", shape: "rect", x: 48, y: 548, w: 499, h: 1.5, fill: "brand.white" },
        {
          id: "p-date", name: "Datum", type: "text", contentRef: "date", x: 48, y: 572, w: 499, h: 40,
          style: { font: "body", size: 28, weight: 700, lineHeight: 1.15, letterSpacing: -0.01, color: "brand.white" },
        },
        {
          id: "p-place", name: "Ort", type: "text", contentRef: "place", x: 48, y: 622, w: 499, h: 24,
          style: { font: "body", size: 16, weight: 500, lineHeight: 1.3, color: "brand.white" },
        },
        {
          id: "p-program", name: "Programm", type: "text", contentRef: "program", x: 48, y: 646, w: 499, h: 24,
          style: { font: "body", size: 16, weight: 500, lineHeight: 1.3, color: "brand.white" },
        },
        {
          id: "p-cta", name: "Anmeldung", type: "text", contentRef: "cta", x: 48, y: 726, w: 250, h: 40,
          style: {
            font: "body", size: 14, weight: 700, lineHeight: 1, color: "brand.navy", background: "brand.accent",
            paddingX: 18, paddingY: 0, radius: 20, verticalAlign: "center",
          },
        },
        {
          id: "p-contact", name: "Kontakt", type: "text", contentRef: "contact", x: 48, y: 794, w: 340, h: 16,
          style: { font: "body", size: 9, weight: 500, lineHeight: 1.3, color: "#FFFFFFCC" },
        },
        { id: "p-logo", name: "Logo", type: "logo", x: 431, y: 790, w: 116, h: 20, color: "brand.white" },
      ],
    },
    {
      id: "story",
      name: "Instagram Story",
      format: "story-9x16",
      unit: "px",
      width: 1080,
      height: 1920,
      bleed: 0,
      safeZone: { top: 250, right: 72, bottom: 280, left: 72 },
      background: "brand.primary",
      layers: [
        { id: "s-circle", name: "Kreis", type: "shape", shape: "ellipse", x: 500, y: -300, w: 900, h: 900, fill: "brand.accent" },
        {
          id: "s-eyebrow", name: "Absender", type: "text", contentRef: "eyebrow", x: 90, y: 300, w: 700, h: 36,
          style: { font: "body", size: 26, weight: 700, lineHeight: 1.2, letterSpacing: 0.22, color: "brand.white", uppercase: true },
        },
        {
          id: "s-headline", name: "Headline", type: "text", contentRef: "headline", x: 90, y: 640, w: 900, h: 440,
          style: { font: "display", size: 206, weight: 900, lineHeight: 0.88, letterSpacing: -0.035, color: "brand.white" },
        },
        {
          id: "s-date", name: "Datum", type: "text", contentRef: "date", x: 90, y: 1300, w: 900, h: 84,
          style: { font: "body", size: 64, weight: 700, lineHeight: 1.15, letterSpacing: -0.01, color: "brand.white" },
        },
        {
          id: "s-place", name: "Ort", type: "text", contentRef: "place", x: 90, y: 1400, w: 900, h: 56,
          style: { font: "body", size: 40, weight: 500, lineHeight: 1.3, color: "brand.white" },
        },
        {
          id: "s-cta", name: "Anmeldung", type: "text", contentRef: "cta", x: 90, y: 1510, w: 720, h: 100,
          style: {
            font: "body", size: 38, weight: 700, lineHeight: 1, color: "brand.navy", background: "brand.accent",
            paddingX: 44, paddingY: 0, radius: 50, verticalAlign: "center",
          },
        },
      ],
    },
  ],
};

export const sommerfest: Design = DesignSchema.parse(raw);
