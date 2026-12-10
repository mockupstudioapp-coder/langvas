import { textSnapshot } from "@/contract/changes";
import type { Design } from "@/contract/design";
import type { LintIssue } from "./lint";

const norm = (s: string) => s.replaceAll("­", "").replace(/\s+/g, " ").trim().toLowerCase();

/**
 * Prüft, ob jeder Fakt aus dem Briefing wörtlich im Design steht und geschützt ist.
 * Muss-Kriterium: ohne vollständige Fakten ist ein Entwurf nie sendefähig.
 */
export function checkFacts(design: Design, facts: Record<string, string | null>): LintIssue[] {
  const all = [...textSnapshot(design).values()].map(norm).join(" ¦ ");
  const issues: LintIssue[] = [];
  const firstPage = design.pages[0];
  for (const [key, value] of Object.entries(facts)) {
    if (!value) continue;
    if (!all.includes(norm(value))) {
      issues.push({
        key: `facts:${key}`,
        ruleId: "facts",
        severity: "block",
        pageId: firstPage.id,
        layerId: firstPage.layers[0]?.id ?? "",
        title: `Fakt fehlt: ${key}`,
        detail: `„${value}“ steht nicht im Design`,
      });
    }
  }
  for (const f of Object.values(design.content)) {
    const isFact = Object.values(facts).some((v) => v && norm(f.value).includes(norm(v)));
    if (isFact && !f.protected) {
      issues.push({
        key: `facts-unprotected:${f.id}`, ruleId: "facts", severity: "block", pageId: firstPage.id, layerId: "",
        title: `${f.label} ist nicht geschützt`, detail: "Fakten müssen gesperrt sein",
      });
    }
  }
  return issues;
}
