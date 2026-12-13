import { ColorUseSchema, ImageWorldSchema, MediumSchema } from "./brand-essence";
import { aspectSchema } from "./exemplars";
import { z } from "zod";

export const BrandRuleSchema = z.object({
  id: z.string(),
  description: z.string(),
  severity: z.enum(["block", "hint"]),
  /** Geltungsbereich: leer = überall. */
  scope: z
    .object({
      format: z.array(z.enum(["poster-a4", "story-9x16"])).optional(),
      element: z.array(z.string()).optional(),
    })
    .default({}),
  params: z.record(z.string(), z.unknown()).default({}),
});

/**
 * Assets: alles, was ein Design System an Bild-Bausteinen mitbringt. Jedes Asset hat
 * einen Freigabestatus. Nur freigegebene Assets dürfen in Designs landen (Regel
 * "approved-assets-only"). `src` darf fehlen: dann ist das Asset beschrieben, aber
 * noch nicht produziert (z. B. Maskottchen-Pose, die erst generiert und freigegeben wird).
 */
export const ApprovalSchema = z.enum(["approved", "pending", "rejected"]);

const AssetBase = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string().default(""),
  tags: z.array(z.string()).default([]),
  src: z.string().nullable().default(null),
  approval: ApprovalSchema.default("approved"),
});

export const LogoAssetSchema = AssetBase.extend({
  variant: z.enum(["primary", "mono-light", "mono-dark", "icon"]),
  minWidthMm: z.number().optional(),
});

export const PhotoAssetSchema = AssetBase.extend({
  subject: z.string(),
  mood: z.string().default(""),
});

export const MascotPoseSchema = AssetBase.extend({
  pose: z.string(),
  emotion: z.enum(["freudig", "neutral", "überrascht", "nachdenklich", "feiernd", "gemütlich", "traurig"]),
  /** Wofür die Pose gedacht ist, z. B. "Einladungen", "Hinweise". */
  useFor: z.array(z.string()).default([]),
});

export const MascotSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  personality: z.array(z.string()).default([]),
  rules: z.array(z.string()).default([]),
  poses: z.array(MascotPoseSchema),
});

export const ProductVariantSchema = AssetBase.extend({
  label: z.string(),
  sku: z.string().optional(),
});

export const ProductSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  variants: z.array(ProductVariantSchema),
});

export const IllustrationAssetSchema = AssetBase.extend({
  style: z.string(),
});

export const AssetsSchema = z.object({
  logos: z.array(LogoAssetSchema).default([]),
  photos: z.array(PhotoAssetSchema).default([]),
  mascots: z.array(MascotSchema).default([]),
  products: z.array(ProductSchema).default([]),
  illustrations: z.array(IllustrationAssetSchema).default([]),
});

export const BrandExampleSchema = z.object({
  focus: z.array(aspectSchema).optional(),
  scope: z.string().optional(),
  id: z.string(),
  title: z.string(),
  format: z.string(),
  /** Warum das Beispiel typisch ist: dieselbe Begründung bekommen Planner und Judge. */
  why: z.string(),
  src: z.string().nullable().default(null),
});

/**
 * Grundvorlage eines Design Systems für ein Format (z. B. „Event-Poster A4“): ein
 * gestaltetes Beispiel mit Platzhaltertexten, meist aus Figma exportiert. Die Art
 * Direction bekommt sie automatisch als Referenz, auch wenn der Nutzer nichts anhängt.
 * Je besser die Vorlage, desto besser die Plakate.
 */
export const BrandTemplateSchema = z.object({
  id: z.string(),
  name: z.string(),
  format: z.string(),
  /** Bilddatei (PNG/JPEG) unter public/kits/<kit>/templates/. Ohne Datei wird die Vorlage nicht genutzt. */
  src: z.string().regex(/^\/kits\/[\w-]+\/templates\/[\w.-]+\.(png|jpe?g)$/).nullable().default(null),
  width: z.number().positive().optional(),
  height: z.number().positive().optional(),
  /** Was die Vorlage vorgibt: Aufbau (Raster, Textanordnung), Bildsprache oder beides. */
  use: z.enum(["layout", "style", "both"]).default("both"),
  /** Wofür sie gedacht ist und was daran typisch ist. */
  why: z.string().default(""),
  approval: ApprovalSchema.default("approved"),
});

export const BrandKitSchema = z.object({
  id: z.string(),
  name: z.string(),
  /** false = neutrales Fallback-Kit ("ohne Design System"). */
  isDesignSystem: z.boolean().default(true),
  colors: z.record(z.string(), z.string()),
  // An additional palette is selected on a single view. It never expands the global palette.
  colorContexts: z.array(z.strictObject({
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/),
    name: z.string().trim().min(1).max(160),
    colors: z.record(z.string(), z.string().regex(/^#[0-9a-f]{6}$/i)),
  })).max(128).refine(rows=>new Set(rows.map(r=>r.id)).size===rows.length).optional(),
  /** Erlaubte Farbkombinationen Fläche → Text/Akzent, z. B. primary → white/accent. */
  pairings: z.array(z.object({ background: z.string(), foreground: z.array(z.string()) })).default([]),
  fonts: z.object({
    display: z.object({ family: z.string(), weights: z.array(z.number()) }),
    body: z.object({ family: z.string(), weights: z.array(z.number()) }),
  }),
  /** Weitere Markenschriften. Freie Rollen beschreiben den bisherigen Einsatz. */
  additionalFonts: z.array(z.object({
    family: z.string().trim().min(1),
    role: z.string().trim().min(1),
    weights: z.array(z.number()),
  })).optional(),
  logo: z.object({ wordmark: z.string() }),
  voice: z.array(z.string()),
  assets: AssetsSchema.default({ logos: [], photos: [], mascots: [], products: [], illustrations: [] }),
  examples: z.array(BrandExampleSchema),
  /** Nur die auftragsabhängigen Teile aus dem Markenmodell. Alte Kits bleiben gültig. */
  directionProfile: z.object({
    worlds: z.array(ImageWorldSchema.omit({ origin: true })),
    media: z.array(MediumSchema.omit({ origin: true })),
    colors: z.array(ColorUseSchema.omit({ origin: true }).extend({ name: z.string(), confidence: z.string() })),
  }).optional(),
  /** Grundvorlagen pro Format, die automatisch in die Art Direction gehen. */
  templates: z.array(BrandTemplateSchema).default([]),
  /** Bildsprache in zwei, drei Sätzen: Technik, Licht, Formen, was nie vorkommt. */
  imageStyle: z.string().default(""),
  /** Aus dem Einlesen: Haltung, Prinzipien, Gewichte und Notizen als kurzer Text für die Art Direction. */
  essence: z.string().default(""),
  /** Welche Skills (Formate) dieses Design System freigibt. */
  skills: z.array(z.string()).default(["poster-a4", "story-9x16"]),
  rules: z.array(BrandRuleSchema),
});

export type BrandKit = z.infer<typeof BrandKitSchema>;
export type BrandRule = z.infer<typeof BrandRuleSchema>;
export type BrandTemplate = z.infer<typeof BrandTemplateSchema>;

/** Freigegebene Vorlagen mit Bilddatei für ein Format. */
export function templatesFor(kit: BrandKit, format: string): BrandTemplate[] {
  return kit.templates.filter((t) => t.format === format && !!t.src && t.approval === "approved");
}
export type Mascot = z.infer<typeof MascotSchema>;
export type MascotPose = z.infer<typeof MascotPoseSchema>;
export type Product = z.infer<typeof ProductSchema>;

export type AssetRef = { kind: "logo" | "photo" | "mascot-pose" | "product-variant" | "illustration"; id: string; name: string; src: string | null; approval: z.infer<typeof ApprovalSchema> };

/** Alle Assets flach, mit Freigabestatus. Ids sind innerhalb eines Kits eindeutig. */
export function listAssets(kit: BrandKit): AssetRef[] {
  const a = kit.assets;
  return [
    ...a.logos.map((x) => ({ kind: "logo" as const, id: x.id, name: x.name, src: x.src, approval: x.approval })),
    ...a.photos.map((x) => ({ kind: "photo" as const, id: x.id, name: x.name, src: x.src, approval: x.approval })),
    ...a.mascots.flatMap((m) => m.poses.map((x) => ({ kind: "mascot-pose" as const, id: x.id, name: `${m.name}: ${x.name}`, src: x.src, approval: x.approval }))),
    ...a.products.flatMap((p) => p.variants.map((x) => ({ kind: "product-variant" as const, id: x.id, name: `${p.name}: ${x.label}`, src: x.src, approval: x.approval }))),
    ...a.illustrations.map((x) => ({ kind: "illustration" as const, id: x.id, name: x.name, src: x.src, approval: x.approval })),
  ];
}

export function findAsset(kit: BrandKit, id: string): AssetRef | undefined {
  return listAssets(kit).find((a) => a.id === id);
}

/** Löst 'brand.primary' über das Brand Kit auf, Hex bleibt Hex. */
export function resolveColor(kit: BrandKit, color: string | undefined): string | undefined {
  if (!color) return undefined;
  if (color.startsWith("brand.")) {
    const v = kit.colors[color.slice(6)];
    if (!v) throw new Error(`Unbekannte Brand-Farbe: ${color}`);
    return v;
  }
  return color;
}

export function fontFamily(kit: BrandKit, font: "display" | "body", design?: { fonts?: { display?: string; body?: string } }): string {
  return `"${design?.fonts?.[font] ?? kit.fonts[font].family}", system-ui, sans-serif`;
}
