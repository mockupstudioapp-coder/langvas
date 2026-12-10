"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import type { Design } from "@/contract/design";
import { Editor, type EditorContext } from "@/design-space/editor/Editor";
import { getBrandKit } from "@/design-system/kits";
import type { Job, Plan } from "@/pipeline/types";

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
    setState({ design: job.result.design, context: { briefing: job.briefing, rationale: plan.rationale, declined: plan.declinedWishes } });
  }, [jobId, fallback]);

  if (!state) return null;
  return <Editor seed={state.design} kit={getBrandKit(state.design.brandKit)} context={state.context} />;
}
