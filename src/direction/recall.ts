import type { Briefing } from "./schema";
import type { Entry } from "@/headless/memory";

// The direction engine has already enforced all grants. Rank by fit, never by vote count.
function words(text: string) {
  return new Set(
    text
      .toLowerCase()
      .normalize("NFC")
      .match(/[\p{L}\p{N}]{4,}/gu)
      ?.filter(
        (w) =>
          ![
            "eine",
            "einer",
            "einen",
            "einem",
            "eines",
            "sich",
            "oder",
            "mehr",
            "auch",
            "durch",
            "soll",
            "with",
            "that",
            "from",
            "this",
          ].includes(w),
      ),
  );
}
export function recallImages(matched: Entry[], brief: Briefing) {
  const terms = words(
    [brief.brief, brief.objective?.keyMessage, brief.objective?.action, brief.context?.occasion].join(" "),
  );
  const selected = new Set<string>();
  return matched
    .flatMap((e) => {
      if (!e.visual || e.status !== "approved" || e.replacedBy) return [];
      const scope = e.scope;
      const shared = [...words(e.proposal + " " + e.why)].filter((t) => terms.has(t));
      const priority =
        (scope.productId ? 8 : 0) +
        (scope.level === "campaign" ? 4 : scope.level === "application" ? 2 : 0) +
        (scope.medium ? 1 : 0);
      return [{ e, visual: e.visual, priority, shared }];
    })
    .sort(
      (a, b) =>
        b.priority - a.priority ||
        b.shared.length - a.shared.length ||
        b.e.createdAt.localeCompare(a.e.createdAt) ||
        a.e.id.localeCompare(b.e.id),
    )
    .filter(({ visual }) => {
      if (selected.has(visual.digest)) return false;
      selected.add(visual.digest);
      return true;
    })
    .slice(0, 2)
    .map(({ e, visual, shared }) => ({
      id: "memory:" + e.id,
      aspect: e.aspect,
      take: e.proposal,
      why: e.why,
      avoid: visual.avoid,
      ...(visual.takes?.length ? { takes: visual.takes } : {}),
      ...(visual.notFor?.length ? { notFor: visual.notFor } : {}),
      match: { scope: e.scope, shared },
      allowModel: visual.allowModel,
      digest: visual.digest,
    }));
}
export type Recall = ReturnType<typeof recallImages>[number];
