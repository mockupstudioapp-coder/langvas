"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import type { Design } from "@/contract/design";
import { Editor, type EditorContext } from "@/design-space/editor/Editor";
import type { CheckResult, Job, Plan, RepairOutput, Route } from "@/pipeline/types";

export function EditorLoader({ fallback }: { fallback: Design }) {
  const params = useSearchParams();
  const jobId = params.get("job");
  const [state, setState] = useState<{ design: Design; context?: EditorContext; seedStamp?: number } | null>(jobId ? null : { design: fallback });

  useEffect(() => {
    if (!jobId) return;
    let cancelled = false;
    (async () => {
      const raw = localStorage.getItem(`langvas:job:${jobId}`);
      const local = raw ? (JSON.parse(raw) as Job) : null;
      // Mit Datenbank liegt der Job auf dem Server (anderes Gerät, oder neu erzeugt unter derselben ID)
      const res = await fetch(`/api/jobs/${encodeURIComponent(jobId)}`, { cache: "no-store" }).catch(() => null);
      const body = res?.ok ? ((await res.json().catch(() => null)) as { job: Job | null } | null) : null;
      const server = body?.job?.result ? body.job : null;
      const stamp = (j: Job | null) => j?.updatedAt ?? j?.createdAt ?? 0;
      let job = local?.result ? local : null;
      if (server && (!job || stamp(server) > stamp(job))) {
        job = server;
        localStorage.setItem(`langvas:job:${jobId}`, JSON.stringify(job));
      }
      if (cancelled) return;
      setState(job?.result ? { design: job.result.design, context: contextFromJob(job), seedStamp: job.updatedAt ?? job.createdAt } : { design: fallback });
    })();
    return () => {
      cancelled = true;
    };
  }, [jobId, fallback]);

  if (!state) return null;
  return <Editor key={`${state.design.id}:${state.seedStamp ?? 0}`} seed={state.design} context={state.context} seedStamp={state.seedStamp} />;
}

function contextFromJob(job: Job): EditorContext {
  const plan = job.steps.plan.output as Plan;
  const route = job.steps.route.output as Route;
  const check = job.steps.check.output as CheckResult;
  const repair = job.steps.repair?.output as RepairOutput | undefined;
  const kept = repair?.rounds.filter((r) => r.kept) ?? [];
  return {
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
      score: job.result?.judge?.weighted,
      pass: job.result?.judge?.pass,
    },
  };
}
