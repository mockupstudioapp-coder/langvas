import { z } from "zod";

/**
 * Brand knowledge that came from the onboarding case file. Only the onboarding publisher
 * builds this field, never record_feedback. It keeps the independent axes
 * (frequency, role, significance, provenance, recency, confidence) side by side, so a
 * rare signature never looks like a frequent habit after it reached the brand memory.
 */
export const insightFact = z.strictObject({
  workspace: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/),
  key: z.string().trim().min(1).max(200),
  dimension: z.string().regex(/^[a-z][a-z0-9-]{1,39}$/),
  kind: z.enum(["fixed-value", "confirmed", "principle", "tendency", "hypothesis", "exception", "freedom", "relation", "open"]),
  subject: z.string().trim().max(120).optional(),
  role: z.string().trim().max(80).optional(),
  significance: z.enum(["signature", "core", "supporting"]).optional(),
  strength: z.enum(["fixed", "strong", "lean", "option", "avoid", "open"]).optional(),
  basis: z.array(z.enum(["measured", "observed", "stated", "person", "inferred"])).min(1).max(5),
  frequency: z.strictObject({ observed: z.number().int().nonnegative().max(100000), measured: z.number().int().nonnegative().max(100000) }).optional(),
  roleConsistency: z.number().min(0).max(1).optional(),
  contexts: z.array(z.string().max(160)).max(12).optional(),
  lastSeen: z.string().max(40).optional(),
  confidence: z.enum(["high", "medium", "low"]),
  decisionIds: z.array(z.string().regex(/^d-[a-f0-9]{12}$/)).max(12),
  evidence: z.array(z.strictObject({ source: z.string().max(256), locator: z.string().max(512) })).max(8),
  relation: z.strictObject({
    relation: z.string().max(40), object: z.string().max(120), polarity: z.enum(["does", "never"]),
  }).optional(),
});
export type InsightFact = z.infer<typeof insightFact>;
