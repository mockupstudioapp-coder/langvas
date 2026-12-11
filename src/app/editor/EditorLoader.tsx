"use client";

import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ensureKitClient } from "@/design-system/kits/client";
import type { Design } from "@/contract/design";
import { Editor, type EditorContext, type VariantNav } from "@/design-space/editor/Editor";
import { PROBE_STEPS, recommendedVariant, STEP_LABEL, type Probe } from "@/design-space/image-layout/probe-shared";
import { getBrandKit } from "@/design-system/kits";
import type { CheckResult, Job, Plan, RepairOutput, Route } from "@/pipeline/types";

export function EditorLoader({ fallback }: { fallback: Design }) {
  const params = useSearchParams();
  const jobId = params.get("job");
  // Varianten desselben Auftrags (aus /new): ?v=probe1,probe2,…
  const variantIds = (params.get("v") ?? "").split(",").filter((x) => /^[\w-]{1,80}$/.test(x)).slice(0, 8);
  const vKey = variantIds.join(",");
  const [state, setState] = useState<{ design: Design; context?: EditorContext; seedStamp?: number; variants?: VariantNav; formatSource?: string } | null>(jobId ? null : { design: fallback });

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
      const probes = vKey ? await loadProbes(vKey.split(",")) : [];
      // Bild-Designs (Job „<probe>-A“): aus dem fertigen Lauf lassen sich weitere Formate ableiten
      const sourceId = jobId.match(/^(.+)-A$/)?.[1];
      const source = sourceId ? (probes.find((p) => p.id === sourceId) ?? (await loadProbes([sourceId]))[0]) : undefined;
      if (cancelled) return;
      if (!job?.result) return setState({ design: fallback });
      await ensureKitClient(job.result.design.brandKit).catch(() => undefined);
      if (cancelled) return;
      const context = contextFromJob(job);
      const variants = probes.length ? variantNav(probes, job.id, vKey) : undefined;
      if (variants) Object.assign(context, variantContext(probes, job.id));
      setState({ design: job.result.design, context, seedStamp: job.updatedAt ?? job.createdAt, variants, formatSource: source?.status === "done" && !source.from ? source.id : undefined });
    })();
    return () => {
      cancelled = true;
    };
  }, [jobId, vKey, fallback]);

  if (!state) return null;
  return <Editor key={`${state.design.id}:${state.seedStamp ?? 0}`} seed={state.design} context={state.context} seedStamp={state.seedStamp} variants={state.variants} formatSource={state.formatSource} />;
}

async function loadProbes(ids: string[]): Promise<Probe[]> {
  const list = await Promise.all(
    ids.map(async (id) => {
      const res = await fetch(`/api/probe/${encodeURIComponent(id)}`, { cache: "no-store" }).catch(() => null);
      const body = res?.ok ? ((await res.json().catch(() => null)) as { probe: Probe | null } | null) : null;
      if (body?.probe) return body.probe;
      try {
        return JSON.parse(localStorage.getItem(`langvas:probe:${id}`) ?? "null") as Probe | null;
      } catch {
        return null;
      }
    }),
  );
  return list.filter((p): p is Probe => !!p);
}

/** Rechte Spalte „Varianten“ (Screen C): fertige öffnen sich im Editor, laufende in der Fortschrittsansicht. */
function variantNav(probes: Probe[], jobId: string, ids: string): VariantNav {
  const best = probes.length > 1 ? recommendedVariant(probes) : null;
  return {
    items: probes.map((p) => {
      const r = p.routes.A;
      const done = p.status === "done" && !!r.jobId;
      const step = PROBE_STEPS.find((s) => (p.steps[s]?.status ?? "pending") !== "done");
      return {
        id: p.id,
        label: `${p.variant?.index ?? 1} · ${p.art?.direction || p.title}`,
        preview: r.preview ?? p.image?.src,
        href: done ? `/editor?job=${encodeURIComponent(r.jobId!)}&v=${ids}` : `/new?batch=${ids}`,
        active: r.jobId === jobId,
        state: done ? "done" : p.status === "failed" ? "failed" : "running",
        note: p.status === "running" && step ? STEP_LABEL[step] : undefined,
        badge: p.id === best?.id ? "Empfohlen" : undefined,
        badgeTitle: p.id === best?.id ? p.routes.A.score?.strength : undefined,
      };
    }),
    moreHref: probes.length < 4 ? `/new?batch=${ids}&mehr` : undefined,
  };
}

/** Erste Nachricht im Editor nach dem Generieren: was entschieden wurde, welche Variante im Canvas liegt. */
function variantContext(probes: Probe[], jobId: string): Partial<EditorContext> {
  const current = probes.find((p) => p.routes.A.jobId === jobId);
  const kit = getBrandKit(probes[0].kitId);
  const done = probes.filter((p) => p.status === "done").length;
  const chips: EditorContext["chips"] = [{ icon: "layers", text: `Skill „Print“ gewählt · ${kit.isDesignSystem ? kit.name : "ohne Design System"}` }];
  if (probes[0].document) chips.push({ icon: "file", text: `„${probes[0].document.name}“ gelesen` });
  if (probes[0].refs?.length) chips.push({ icon: "image", text: probes.some((p) => p.art?.vibe) ? "Look der Referenz übernommen" : "Referenzen gelesen" });
  chips.push({ icon: "check", text: `${probes.length} ${probes.length === 1 ? "Variante" : "Varianten"} · Design-System-Check ✓` });
  const art = current?.art;
  const best = probes.length > 1 ? recommendedVariant(probes) : null;
  const isBest = !!best && best.id === current?.id;
  const intro = probes.length > 1
    ? `Ich habe ${done} ${done === 1 ? "Richtung" : "Richtungen"} entworfen. Variante ${current?.variant?.index ?? 1}${art?.direction ? ` „${art.direction}“` : ""} liegt im Canvas${isBest ? ", sie hat in der Prüfung am besten abgeschnitten" : ""}`
    : "Der Entwurf liegt im Canvas";
  const weakness = current?.routes.A.score?.weakness;
  return {
    chips,
    rationale: `${art ? `${intro}: ${art.concept} ${art.why}` : `${intro}.`}${weakness ? ` Noch zu verbessern: ${weakness}` : ""}`,
  };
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
