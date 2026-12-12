import { z } from "zod";

const score = z.number().int().min(1).max(5);
const variant = z.strictObject({
  id: z.string().trim().min(1).max(80),
  verdict: z.enum(["favorite", "mixed", "rejected", "unrated"]).default("unrated")
    .describe("Nur ausdrückliche Urteile. Nicht gewählt heißt nicht abgelehnt."),
  note: z.string().trim().min(1).max(400).optional(),
  scores: z.strictObject({
    brandFit: score.optional(), designQuality: score.optional(),
    originality: score.optional(), mediumFit: score.optional(),
    colorConsistency: score.optional(), patternUsage: score.optional(), composition: score.optional(),
  }).optional().describe("Nur tatsächlich vergebene Punkte von 1 bis 5."),
});

export const variantEvidence = z.strictObject({
  source: z.enum(["direct", "benchmark"]),
  variants: z.array(variant).min(2).max(12),
  tie: z.boolean().default(false).describe("Expliziter Gleichstand im Vergleich, keine automatische Empfehlung beider Varianten."),
  reason: z.string().trim().min(1).max(500).optional().describe("Tatsächliche menschliche Begründung. Unbekannte Ursachen offen lassen."),
}).superRefine(({ variants, tie, reason }, ctx) => {
  const ids = variants.map(v => v.id.normalize("NFC").toLowerCase());
  if (new Set(ids).size !== ids.length) ctx.addIssue({code:"custom", message:"Varianten-IDs müssen eindeutig sein."});
  if (tie && variants.some(v => v.verdict === "favorite" || v.verdict === "rejected"))
    ctx.addIssue({code:"custom", message:"Gleichstand und Auswahl widersprechen sich."});
  if (!tie && !reason && !variants.some(v => v.note || v.verdict !== "unrated" || Object.keys(v.scores ?? {}).length))
    ctx.addIssue({code:"custom", message:"Es fehlt eine Bewertung."});
});

export const reviewId = z.string().regex(/^[a-f0-9]{24}$/);
export const reviewLink = z.strictObject({
  reviewId,
  check: z.string().trim().min(3).max(240).describe("Prüffrage für den nächsten passenden Entwurf, ohne private Kommentare."),
});
