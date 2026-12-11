"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import type { Design } from "@/contract/design";
import { Editor, type EditorContext } from "@/design-space/editor/Editor";
import type { CheckResult, Job, Plan, RepairOutput, Route } from "@/pipeline/types";

export function EditorLoader({ fallback }: { fallback: Design }) {
  const params = useSearchParams();
  const jobId = params.get("job");
  const [state, setState] = useState<{ design: Design; context?: EditorContext } | null>(jobId ? null : { design: fallback });

  useEffect(() => {
    if (!jobId) return;
    const raw = localStorage.getItem(`langvas:job:${jobId}`);
    const job = raw ? (JSON.parse(raw) as Job) : null;
    if (!job?.result) {
      setState({ design: fallback });
      return;
    }
    const plan = job.steps.plan.output as Plan;
    const route = job.steps.route.output as Route;
    const check = job.steps.check.output as CheckResult;
    const repair = job.steps.repair?.output as RepairOutput | undefined;
    const kept = repair?.rounds.filter((r) => r.kept) ?? [];
    setState({
      design: job.result.design,
      context: {
        briefing: job.briefing,
        rationale: plan.rationale,
        declined: plan.declinedWishes,
        facts: route.facts,
        factSources: route.sources,
        documentName: job.document?.name,
        // Prüfrunde = prüfen + bewerten; jede Reparaturrunde ist eine weitere
        job: {
          rounds: 1 + (repair?.rounds.length ?? 0),
          fixes: check.fixesApplied.length + kept.reduce((n, r) => n + r.applied + r.autoFixes, 0),
          score: job.result.judge?.weighted,
          pass: job.result.judge?.pass,
        },
      },
    });
  }, [jobId, fallback]);

  if (!state) return null;
  return <Editor seed={state.design} context={state.context} />;
}
