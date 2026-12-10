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

export const BrandKitSchema = z.object({
  id: z.string(),
  name: z.string(),
  colors: z.record(z.string(), z.string()),
  fonts: z.object({
    display: z.object({ family: z.string(), weights: z.array(z.number()) }),
    body: z.object({ family: z.string(), weights: z.array(z.number()) }),
  }),
  logo: z.object({ wordmark: z.string() }),
  voice: z.array(z.string()),
  photos: z.array(z.object({ id: z.string(), src: z.string(), alt: z.string(), tags: z.array(z.string()) })),
  examples: z.array(
    z.object({ id: z.string(), title: z.string(), format: z.string(), why: z.string() }),
  ),
  rules: z.array(BrandRuleSchema),
});

export type BrandKit = z.infer<typeof BrandKitSchema>;
export type BrandRule = z.infer<typeof BrandRuleSchema>;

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

export function fontFamily(kit: BrandKit, font: "display" | "body"): string {
  return `"${kit.fonts[font].family}", system-ui, sans-serif`;
}
