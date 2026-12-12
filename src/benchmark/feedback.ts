import { variantReview } from "@/headless/memory";
import { readKey } from "./blind";
import { sha256 } from "./catalog";
import { readRatings } from "./report";
import { readRuns } from "./run";
import type { Rating } from "./schema";

/** Offline handoff only. Never invoke MCP or expose the assignment key in the export. */
export async function reviewDrafts(out: string, round: string) {
  if (!/^[a-z0-9-]{1,40}$/.test(round)) throw Error("Ungültige Runde.");
  const [key, { all }, { files, invalid }] = await Promise.all([
    readKey(out, round), readRuns(out), readRatings(out),
  ]);
  if (key.round !== round || new Set(key.pairs.map(p => p.pairId)).size !== key.pairs.length)
    throw Error("Zuordnung passt nicht eindeutig zur Runde.");
  const pairs = new Map(key.pairs.map(p => [p.pairId, p]));
  const runs = new Map(all.map(r => [r.runId, r]));
  const votes = new Map<string, Rating>();
  const skipped = { invalidFiles: invalid.length, simulated: 0, unmatched: 0, unsuitable: 0 };
  for (const file of files) {
    if (file.round !== round) continue;
    if (file.simulated) { skipped.simulated += file.ratings.length; continue; }
    for (const r of file.ratings) {
      if (file.rater !== r.rater) { skipped.unmatched++; continue; }
      votes.set(r.pairId + "|" + r.rater, r);
    }
  }

  const drafts = [];
  for (const r of votes.values()) {
    const pair = pairs.get(r.pairId);
    if (!pair) { skipped.unmatched++; continue; }
    // A repeat of the same briefing must never silently replace the rated pair.
    const a = runs.get(pair.A), b = runs.get(pair.B);
    if (!a || !b || a.condition === b.condition || a.condition !== pair.conditionA || b.condition !== pair.conditionB ||
        [a,b].some(x => x.brandId !== pair.brandId || x.briefingId !== pair.briefingId || x.medium !== pair.medium ||
          x.status !== "ok" || !x.output)) { skipped.unmatched++; continue; }
    const branded = a.condition === "mit" ? a : b;
    const ctx = branded.direction?.reviewContext;
    if (!ctx || branded.direction?.scope !== "marke" ||
        [a,b].some(x => x.executor.name === "mock" || x.executor.model === "langvas-testbild") ||
        (branded.productLanguage && branded.productLanguage !== "dachmarke" && !ctx.productId)) {
      skipped.unsuitable++;
      continue;
    }
    const result = variantReview.safeParse({
      brandId: pair.brandId, designId: "bench/" + pair.briefingId + "/" + pair.pairId,
      version: round + "/" + sha256(JSON.stringify([pair.A, pair.B, r.rater])).slice(0, 16),
      scope: { level:"campaign", campaign:ctx.campaign ?? "bench/" + pair.briefingId,
        application:ctx.application, medium:ctx.medium, productId:ctx.productId },
      evidence: {
        source:"benchmark", reason:r.reason, tie:r.preference === "gleich",
        variants: (["A", "B"] as const).map(id => ({
          id, verdict:r.preference === id ? "favorite" : "unrated",
          scores:{ brandFit:r[id].markentreue, designQuality:r[id].qualitaet,
            originality:r[id].eigenstaendigkeit, mediumFit:r[id].medium },
        })),
      },
    });
    if (result.success) drafts.push(result.data);
    else skipped.unsuitable++;
  }
  return { round, tool:"record_variant_review", drafts, skipped };
}
