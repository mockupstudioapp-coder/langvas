import { z } from "zod";
import type { CreativeDirection } from "./creative";
import { checkLearningTarget } from "./learning";
import { DirectionError, eventSchema, feedback, query, variantReview } from "./memory";
import { reviewId, reviewLink } from "./variant-schema";

export const reviewQuery = query.pick({ brandId:true, offset:true }).extend({reviewId:reviewId.optional()});
export const fromReview = feedback.pick({ brandId:true, aspect:true, proposal:true, why:true })
  .extend({ ...reviewLink.shape, save:z.boolean().default(false) });

export async function recordReview(core:CreativeDirection, input:z.infer<typeof variantReview>) {
  await checkLearningTarget(core,input);
  const result = await core.memory.recordReview(input);
  const { variants, reason } = result.review.evidence;
  const questions = [];
  if (!reason && !variants.some(v => v.note)) questions.push("Was gab für dich den Ausschlag?");
  const open = variants.filter(v => v.verdict === "mixed" && !v.note);
  if (open.length) questions.push("Was passt bei " + open.map(v => v.id).join(", ") + " und was bleibt offen?");
  return { ...result, questions, applied:false };
}

export async function getReviews(core:CreativeDirection, input:z.infer<typeof reviewQuery>) {
  await core.brand(input.brandId);
  const { reviews } = await core.memory.load(input.brandId);
  const all = [...reviews.values()].reverse().filter(r => !input.reviewId || r.id === input.reviewId);
  const end = input.offset + 10;
  return { items:all.slice(input.offset,end), total:all.length, nextOffset:end < all.length ? end : null };
}

// Only the human-reviewed summary and its check can travel to future briefs.
export async function proposeFromReview(core:CreativeDirection, input:z.infer<typeof fromReview>) {
  const { brandId, reviewId, aspect, proposal, why, check, save } = input;
  await core.brand(brandId);
  const review = (await core.memory.load(brandId)).reviews.get(reviewId);
  if (!review) throw new DirectionError("Bewertung für diese Marke nicht gefunden.");
  await checkLearningTarget(core,review);
  const { designId, version, scope, mode, evidence } = review;
  if (!evidence.reason && !evidence.variants.some(v => v.note))
    throw new DirectionError("Aus einer Wahl oder Punkten allein lässt sich kein Grund ableiten. Zuerst eine begründete Bewertung erfassen.");
  const event = eventSchema.parse({kind:"propose", at:new Date().toISOString(), data:{
    brandId, designId, version, scope, mode, review:{ reviewId, check },
    observation:"Begründete Variantenbewertung " + reviewId, aspect, proposal, why,
  }});
  if (!save) return { saved:false, preview:event.data };
  const result = await core.memory.record(event);
  return { saved:!result.duplicate, ...result };
}
