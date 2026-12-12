import { z } from "zod";

export const aspects = {
  color: "Farbe", typography: "Typografie", imagery: "Bildsprache", composition: "Aufbau",
  product: "Produktinszenierung", tone: "Tonalität", mood: "Stimmung",
};
export const media = {
  any: "Alle Medien", print: "Print", social: "Social", web: "Web", email: "E-Mail",
  product: "Produktbild", presentation: "Präsentation",
};
export const aspectSchema = z.enum(Object.keys(aspects) as [keyof typeof aspects, ...(keyof typeof aspects)[]]);
export const mediumSchema = z.enum(Object.keys(media) as [keyof typeof media, ...(keyof typeof media)[]]);
export type Medium = Exclude<keyof typeof media, "any">;
export const selectionSchema = z.object({
  id: z.string().regex(/^[\w.-]{1,120}$/),
  focus: z.array(aspectSchema).min(1).max(7).refine(a => new Set(a).size === a.length),
  why: z.string().trim().min(1).max(320),
  medium: mediumSchema,
  scope: z.string().trim().max(64),
});
export type Selection = z.infer<typeof selectionSchema>;
export const selectionsSchema = z.array(selectionSchema).max(24).refine(a => new Set(a.map(x => x.id)).size === a.length);
export type Candidate = { id: string; title: string; src: string };
export type Exemplar = Selection & Candidate;
