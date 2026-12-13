import sharp from "sharp";
import type { PartInput, SourceInput } from "@/onboarding/schema";

/**
 * Synthetic brands only. "Lichtwerk" is a fictional foundation with a main brand and an
 * independent children's brand. "Saftladen" is a fictional drinks maker with flavour
 * variants that share one design DNA. Nothing here describes a real customer.
 */
export const GREEN = "#1f3d2b", LIME = "#c8f000", ORANGE = "#ff8a1f", CREAM = "#f4efe3";
export const OLD_BLUE = "#003366", KIDS_YELLOW = "#ffd400", KIDS_PINK = "#e4007c";
export const PEACH = "#ffb38a", MINT = "#9be3c3", BROWN = "#6b4423";

const grid = (seed: number) => Array.from({ length: 16 }, (_, i) => (i * 37 + seed * 53) % 200 + 20);
export const png = (hex: string, w = 64, h = 64, mark = 0) => sharp({ create: { width: w, height: h, channels: 3, background: hex } })
  .composite(mark ? [{ input: { create: { width: 8 + mark * 6, height: 8, channels: 3, background: "#000000" } }, left: 4, top: 4 }] : [])
  .png().toBuffer().then(b => b.toString("base64"));

export function mainPart(id: string, opts: { accent?: string; date?: string; path?: string[]; image?: string; campaign?: string } = {}): PartInput {
  return {
    id, locator: "Frame " + id, path: opts.path ?? ["Lichtwerk", "Plakate"],
    visual: { family: "Nordform Serif", ground: GREEN, foreground: CREAM, ...(opts.accent ? { accent: opts.accent } : {}), grid: grid(id.length + id.charCodeAt(id.length - 1)) },
    elements: opts.accent ? [{ subject: "color:" + opts.accent, dimension: "color", role: "accent", area: 0.03, basis: "observed" }] : [],
    dates: opts.date ? [{ value: opts.date, basis: "version-history", meaning: "modified" }] : [],
    ...(opts.campaign ? { context: { campaign: opts.campaign } } : {}),
    ...(opts.image ? { image: opts.image } : {}),
  };
}

/** A grown Figma archive: current work, an old CI page, a moodboard with other brands, drafts and the kids' brand. */
export function lichtwerkFigma(images: { lime: string; dup: string }): SourceInput {
  return {
    id: "figma/LW001", kind: "figma", title: "Lichtwerk Arbeitsdatei", role: "unknown",
    parts: [
      mainPart("1:1", { accent: LIME, date: "2026-03-02", image: images.lime }),
      mainPart("1:2", { accent: LIME, date: "2026-04-11" }),
      mainPart("1:3", { date: "2026-05-20" }),
      mainPart("1:4", { accent: LIME, date: "2026-06-01" }),
      mainPart("1:5", { date: "2026-06-15", path: ["Lichtwerk", "Plakate", "Sommerfest"] }),
      mainPart("1:6", { accent: ORANGE, date: "2025-11-30", path: ["Lichtwerk", "Flyer", "Spendenflyer Winter"] }),
      mainPart("1:7", { date: "2026-07-01", image: images.dup }),
      // Old CI, clearly named.
      { id: "2:1", locator: "Alter Briefbogen", path: ["Lichtwerk", "Archiv", "alte CI"], visual: { family: "Alte Antiqua", ground: OLD_BLUE, foreground: "#ffffff" } },
      { id: "2:2", locator: "Alter Flyer", path: ["Lichtwerk", "Archiv", "alte CI"], visual: { family: "Alte Antiqua", ground: OLD_BLUE, foreground: "#ffffff", accent: "#ff0000" } },
      // An older generation without any name hint, only dated.
      { id: "6:1", locator: "Plakat Herbst", path: ["Lichtwerk", "Plakate"], dates: [{ value: "2019-09-01", basis: "file-metadata", meaning: "modified" }], visual: { family: "Lichtwerk Grotesk", ground: "#8b1a1a", foreground: "#ffffff" } },
      { id: "6:2", locator: "Plakat Winter", path: ["Lichtwerk", "Plakate"], dates: [{ value: "2019-12-01", basis: "file-metadata", meaning: "modified" }], visual: { family: "Lichtwerk Grotesk", ground: "#8b1a1a", foreground: "#ffffff" } },
      // Moodboard with other brands.
      { id: "3:1", locator: "Referenz Wettbewerb", path: ["Moodboard"], foreignBrand: "Konkurrenz AG", visual: { family: "Fremd Grotesk", ground: "#ff00aa", accent: "#00ffcc" } },
      { id: "3:2", locator: "Inspiration Plakat", path: ["Moodboard"], visual: { family: "Fremd Grotesk", ground: "#ff00aa" } },
      // Drafts.
      { id: "4:1", locator: "Idee Neon", path: ["Entwürfe", "WIP"], visual: { family: "Nordform Serif", ground: "#ff00ff", accent: "#00ff00" } },
      // The independent kids' brand.
      { id: "5:1", locator: "Kinderbande Plakat", path: ["Kinderbande", "Plakate"], visual: { family: "Rundling Sans", ground: KIDS_YELLOW, accent: KIDS_PINK } },
      { id: "5:2", locator: "Kinderbande Heft", path: ["Kinderbande", "Heft"], visual: { family: "Rundling Sans", ground: KIDS_YELLOW, accent: KIDS_PINK } },
      { id: "5:3", locator: "Kinderbande Sticker", path: ["Kinderbande"], visual: { family: "Rundling Sans", ground: KIDS_YELLOW, accent: KIDS_PINK } },
    ],
  };
}

export const lichtwerkNodes = [
  { id: "lichtwerk", name: "Lichtwerk Gruppe", kind: "organisation" },
  { id: "lichtwerk-haupt", name: "Lichtwerk Stiftung", aliases: ["Lichtwerk"], kind: "identity", parentId: "lichtwerk", ownIdentity: true },
  { id: "kinderbande", name: "Kinderbande", kind: "identity", parentId: "lichtwerk", ownIdentity: true, inherits: { voice: "yes" } },
];

export function saftladenSources(): SourceInput[] {
  const variant = (id: string, flavour: string, ground: string, seed: number): PartInput => ({
    id, locator: flavour + " Etikett", path: ["Sorten", flavour],
    visual: { family: "Kantig Grotesk", weight: 800, leadingPct: 92, trackingPct: -1, ground, foreground: "#1a1a1a", grid: grid(seed) },
    elements: [{ subject: "pattern:holzmaserung", dimension: "pattern", role: "background-surface", area: 0.4, basis: "observed" }],
    relations: [{ subject: "pattern:holzmaserung", relation: "applied-to", object: "background-surface", polarity: "does" }],
  });
  return [{
    id: "drive/sorten", kind: "image", title: "Produktbilder Sorten", format: "png",
    parts: [variant("pfirsich-1", "Pfirsich", PEACH, 1), variant("pfirsich-2", "Pfirsich", PEACH, 1), variant("minze-1", "Minze", MINT, 1), variant("minze-2", "Minze", MINT, 1)],
  }];
}

export const saftladenNodes = [
  { id: "saftladen", name: "Saftladen", kind: "product-family" },
  { id: "pfirsich", name: "Pfirsich", kind: "variant", parentId: "saftladen" },
  { id: "minze", name: "Minze", kind: "variant", parentId: "saftladen" },
];
