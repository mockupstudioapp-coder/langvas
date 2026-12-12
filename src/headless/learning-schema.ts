import { z } from "zod";
import { SignificanceSchema } from "@/contract/brand-essence";

export const roles = ["family","weight","outline","ground","foreground","accent"] as const;
type Role = typeof roles[number];
export const labels: Record<Role,string> = {
  family:"Titelschrift", weight:"Schriftgewicht", outline:"Titelkontur",
  ground:"Grundfläche", foreground:"Titelfarbe", accent:"Akzentfarbe",
};

export const meaning = z.strictObject({
  role:z.enum(roles),
  significance:SignificanceSchema,
  strength:z.enum(["fixed","strong","lean","option","avoid"]).optional(),
  origin:z.enum(["person","guideline"]),
  reason:z.string().trim().min(1).max(500),
}).describe("Nur explizite Angaben einer Person oder eines Leitfadens zur gemessenen Rolle dieses Motivs. Keine Schätzung aus Häufigkeit.");

// Only the discovery adapter constructs these fields, never record_feedback.
export const learning = meaning.omit({reason:true}).extend({
  value: z.union([z.string().trim().min(1).max(160),z.number(),z.boolean()]),
  source: z.string().trim().min(1).max(1024),
  locator: z.string().trim().min(1).max(512),
  frequency: z.strictObject({
    observed:z.number().int().positive().max(2000),
    measured:z.number().int().positive().max(2000),
  }),
  supersedes: z.string().regex(/^[a-f0-9]{24}$/).optional(),
});
