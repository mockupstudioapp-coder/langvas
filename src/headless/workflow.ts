import { creativeCheck, similarIdeas } from "./creative-check";
import { agentGuide } from "./agent-guide";
import { createHash } from "node:crypto";
import { z } from "zod";
import { listAssets } from "@/contract/brand-kit";
import { reviewBriefing } from "@/direction/briefing";
import { projectReferences } from "@/direction/components";
import { composeDirection } from "@/direction/compose";
import { briefingSchema } from "@/direction/schema";
import { brandProfile } from "./brand-profile";
import { ideaSpec, planIdeas, referenceHint } from "./concept";
import type { CreativeDirection } from "./creative";
import { brandId, DirectionError } from "./memory";
import { projectKey } from "./projects";
import { visualId } from "./visual-id";
import type { VisualQueue } from "./visual-queue";

const note = z.string().trim().min(1).max(500);
const id = projectKey.shape.project;
const stages = ["concept", "draft", "production"] as const;
const stage = z.enum(stages);
type Stage = z.infer<typeof stage>;
type Question = { field: string; question: string; why: string; by: Stage; options?: string[] };
const requirement = z.strictObject({
  field: id,
  question: note,
  why: note,
  by: stage,
  options: z.array(note).max(4).optional(),
  answer: z
    .strictObject({
      value: note,
      source: note.describe(
        "Aussage des Nutzers oder geprüfte Quelle. Bei unbestätigten Fakten das ganze Feld answer weglassen.",
      ),
    })
    .optional(),
});
export const jobSpec = z.strictObject({
  briefing: briefingSchema.describe(
    "Bekannte Angaben aus dem Gespräch strukturiert übernehmen. Keine Fakten erfinden.",
  ),
  task: z.enum(["create", "adapt", "correct", "advice"]).default("create"),
  stage: stage
    .default("draft")
    .describe(
      "Angefordertes Ergebnis. concept lässt den Kanal offen, draft erlaubt gekennzeichnete Platzhalter, production benötigt bestätigte Angaben.",
    ),
  project: id.optional().describe("Bestehendes Projekt oder Kennung für eine neue Bildrunde."),
  source: z
    .union([id, z.strictObject({ external: note })])
    .optional()
    .describe(
      "Ansichts-ID aus dem angegebenen Projekt oder bereits vorliegende externe Datei als {external}.",
    ),
  requirements: z
    .array(requirement)
    .max(20)
    .default([])
    .describe(
      "Aus dem Auftrag ableiten, welche Entscheidungen oder Fakten fehlen oder widersprüchlich sind. Etwa Empfänger, Datum, Angebot oder Ziel einer Handlungsaufforderung. Zeitpunkt der frühesten Abhängigkeit angeben.",
    ),
  delegated: z
    .array(z.enum(["objective", "audience", "medium"]))
    .max(3)
    .default([])
    .describe(
      "Nur wenn der Nutzer die Entscheidung ausdrücklich überlässt. Gewählte Richtung vor Bildausgabe ins Briefing eintragen.",
    ),
  productionAnswers: z
    .array(z.strictObject({ field: note, value: note }))
    .max(64)
    .default([])
    .describe("Antworten auf bereits geklärte technische Rückfragen mit der zurückgegebenen Feld-ID."),
  ideas: z
    .array(ideaSpec)
    .max(3)
    .default([])
    .describe(
      "Nur für gewünschte Bildstudien. Auch für die Vorschau project angeben. Vorhandene Vorlagen im Client direkt weiterverwenden.",
    ),
  limits: z
    .strictObject({
      maxImages: z
        .number()
        .int()
        .min(0)
        .max(3)
        .optional()
        .describe("Obergrenze für neue Bilder in dieser Runde. 0 erlaubt keine Generierung."),
      deadline: z.iso
        .datetime({ offset: true })
        .optional()
        .describe("Optionaler letztmöglicher Startzeitpunkt der Runde."),
      maxCostUsd: z
        .number()
        .nonnegative()
        .optional()
        .describe("Harte Kostengrenze. Bei unbekannter Preisobergrenze nur Vorschau."),
    })
    .default({}),
});
type Job = z.infer<typeof jobSpec>;
export const roundSpec = z.strictObject({
  job: jobSpec,
  roundId: visualId,
  allowPaid: z.boolean().default(false),
});
const digest = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");

async function resolveContext(core: CreativeDirection, job: Job, questions: Question[]) {
  const b = job.briefing;
  if (b.mode === "free") {
    if (b.brandId || b.productId || b.content?.assets.length)
      throw new DirectionError("Free ohne Markenbezug verwenden.");
    return;
  }
  if (b.productId && !core.identities.products.some((p) => p.id === b.productId)) {
    questions.push({
      field: "briefing.productId",
      by: "concept",
      question: "Welche Produktlinie ist gemeint?",
      why: "Die angegebene Produktlinie ist im Portfolio nicht bekannt.",
    });
    return;
  }
  const route = core.identities.resolve(b.brief, b.productId);
  const selected = b.brandId ?? route.brandId;
  if (
    route.status === "ambiguous" ||
    route.status === "unassigned" ||
    (route.brandId && selected !== route.brandId)
  ) {
    const products = core.identities.products.filter((p) => route.productIds.includes(p.id));
    questions.push({
      field: "briefing.productId",
      by: "concept",
      question: "Für welche Produktlinie ist der Auftrag gedacht und welches Markenprofil gehört dazu?",
      why: "Die Zuordnung der Designsprache ist offen oder widersprüchlich.",
      options: products.slice(0, 6).map((p) => p.name),
    });
    return;
  }
  const profiles = await core.catalog.list();
  if (!selected || !profiles.some((k) => k.id === selected)) {
    questions.push({
      field: "briefing.brandId",
      by: "concept",
      question: "Für welche Marke soll ich das gestalten?",
      why: "Das passende Markenprofil fehlt.",
      options: profiles.slice(0, 6).map((k) => k.name),
    });
    return;
  }
  b.brandId = selected;
  if (route.productIds.length === 1) b.productId = route.productIds[0];
  const [kit, stored] = await Promise.all([
    core.brand(selected),
    job.project
      ? core.projects?.latest({ brandId: selected, productId: b.productId, project: job.project })
      : undefined,
  ]);
  const originals = listAssets(kit)
    .filter((a) => a.approval === "approved" && a.src)
    .map((a) => a.id);
  const views =
    stored?.snapshot.views.map((v) => ({
      id: v.id,
      medium: v.medium,
      resources: v.layers.flatMap((l) => (l.kind === "image" ? [l.resource] : [])),
    })) ?? [];
  return {
    profile: brandProfile(kit),
    projectExists: job.project && core.projects ? !!stored : undefined,
    revision: stored?.revision ?? 0,
    intent: stored?.snapshot.intent,
    views,
    originals,
    decisions: stored?.snapshot.decisions,
    open: stored?.snapshot.open,
    resources: stored?.snapshot.resources.map((r) => ({
      id: r.id,
      name: r.name,
      source: r.source,
      missing:
        r.source === "original"
          ? !r.assetId || !originals.includes(r.assetId)
          : r.source === "pending" || (!r.locator && !r.jobId),
    })),
  };
}

function clarify(job: Job, context: Awaited<ReturnType<typeof resolveContext>>, questions: Question[]) {
  const b = job.briefing;
  const review = reviewBriefing(b);
  if (new Set(job.requirements.map((q) => q.field)).size !== job.requirements.length)
    throw new DirectionError("Jede Auftragsfrage braucht eine eigene Kennung.");
  for (const { answer, ...q } of job.requirements)
    if (!answer) questions.push({ ...q, field: "requirements." + q.field });
  const editing = job.task === "correct" || job.task === "adapt";
  const selected = context?.views.find((v) => v.id === job.source);
  if (editing && !selected && typeof job.source !== "object" && (context || b.mode === "free")) {
    const views = context?.views ?? [];
    if (!job.source && views.length === 1) job.source = views[0].id;
    else
      questions.push({
        field: "source",
        by: "concept",
        question: views.length
          ? "Welche Fassung soll ich ändern?"
          : "Welche Datei oder welchen Entwurf soll ich als Ausgangspunkt verwenden?",
        why: "Damit die übrigen Elemente erhalten bleiben.",
        options: views.slice(0, 6).map((v) => v.id),
      });
  }
  // An unrelated project view must not block a targeted edit.
  const source = context?.views.find((v) => v.id === job.source);
  if (editing && source) {
    const missing = context?.resources?.filter((r) => source.resources.includes(r.id) && r.missing) ?? [];
    if (missing.length)
      questions.push({
        field: "source.resources",
        by: "production",
        question: "Wo finde ich die fehlenden Dateien für " + missing.map((r) => r.name).join(", ") + "?",
        why: "Die ausgewählte Fassung enthält noch Platzhalter oder nicht mehr verfügbare Originale.",
      });
    for (const text of new Set(context?.open)) {
      const field = "production.project." + digest(text).slice(0, 16);
      if (!job.productionAnswers.some((a) => a.field === field))
        questions.push({
          field,
          by: "production",
          question: "Wie sollen wir den offenen Punkt „" + text + "“ lösen?",
          why: "Im letzten Projektstand noch offen. Relevanz für die ausgewählte Fassung prüfen.",
        });
    }
  }
  const decide: string[] = [];
  const creative = job.task === "create" || job.task === "adapt";
  if (creative) {
    const objective = b.objective;
    // A supplied template can be adapted without a new strategy brief. Never infer
    // answers from the original project. Specific dependencies belong in requirements.
    const adapting = job.task === "adapt" && (source !== undefined || typeof job.source === "object");
    if (!objective?.goal && !objective?.action && !objective?.success) {
      if (job.delegated.includes("objective")) decide.push("briefing.objective");
      else if (!adapting)
        questions.push({
          field: "briefing.objective",
          by: "concept",
          question: "Was soll bei den Menschen hängen bleiben oder was sollen sie danach tun?",
          why: "Das entscheidet, welche Botschaft zuerst sichtbar sein muss.",
        });
    }
    if (!b.audience?.who) {
      if (job.delegated.includes("audience")) decide.push("briefing.audience.who");
      else if (!adapting)
        questions.push({
          field: "briefing.audience.who",
          by: "concept",
          question: "Wen wollen wir mit dem Entwurf erreichen?",
          why: "Die Ansprache und das nötige Vorwissen hängen davon ab.",
        });
    }
    const d = b.deliverable;
    if (!d.medium && !d.format?.name && !d.modules?.length) {
      if (job.delegated.includes("medium")) {
        if (job.stage !== "concept") decide.push("briefing.deliverable.medium");
      } else
        questions.push({
          field: "briefing.deliverable.medium",
          by: "draft",
          question: "Wo wird der Entwurf eingesetzt?",
          why: "Die Nutzung bestimmt Bildausschnitt, Lesedauer und Hierarchie.",
        });
    }
  }
  if (job.task !== "advice") {
    const required = new Set([
      ...(b.content?.assets ?? []),
      ...job.ideas.flatMap((i) =>
        i.parts.filter((p) => p.treatment === "original").map((p) => p.assetId ?? p.name),
      ),
    ]);
    const missing = context ? [...required].filter((k) => !context.originals.includes(k)) : [];
    if (missing.length)
      questions.push({
        field: "briefing.content.assets",
        by: "production",
        question: "Wo liegen die freigegebenen Originale für " + missing.join(", ") + "?",
        why: "Im Entwurf als Platzhalter kennzeichnen. Keine Originale erfinden.",
      });
    const f = b.deliverable.format;
    if (creative && f && (!!f.width !== !!f.height || ((f.width || f.height) && !f.unit)))
      questions.push({
        field: "briefing.deliverable.format",
        by: "production",
        question: "Welche Breite, Höhe und Einheit gelten für die Ausgabe?",
        why: "Die Maßangabe ist unvollständig.",
      });
    if (creative && f?.aspectRatio) {
      const [w, h] = f.aspectRatio.split(":").map(Number);
      if (!w || !h || !Number.isFinite(w / h))
        questions.push({
          field: "briefing.deliverable.format.aspectRatio",
          by: "draft",
          question: "Welches Seitenverhältnis soll ich verwenden?",
          why: "Beide Seiten brauchen positive Maße.",
        });
      else if (f.width && f.height && Math.abs((f.width * h) / (f.height * w) - 1) > 0.01)
        questions.push({
          field: "briefing.deliverable.format.aspectRatio",
          by: "draft",
          question: "Was gilt für das Layout, " + f.width + " × " + f.height + " oder " + f.aspectRatio + "?",
          why: "Die beiden Seitenverhältnisse widersprechen sich.",
        });
    }
    if (creative)
      for (const m of review.modules)
        for (const [i, need] of m.needs.entries()) {
          const field = "production." + m.id + "." + i;
          if (job.productionAnswers.some((a) => a.field === field)) continue;
          questions.push({ field, by: "production", ...need });
        }
  }
  questions.sort((a, b) => stages.indexOf(a.by) - stages.indexOf(b.by));
  const due = questions.filter((q) => stages.indexOf(q.by) <= stages.indexOf(job.stage));
  return { review, due, decide, later: questions.slice(due.length) };
}

async function buildJob(core: CreativeDirection, raw: unknown, visuals?: VisualQueue) {
  const job = jobSpec.parse(raw);
  const questions: Question[] = [];
  const context = await resolveContext(core, job, questions);
  const { review, due, decide, later } = clarify(job, context, questions);
  const mode = visuals?.mode ?? "preview";
  const lightweight = job.task === "correct" || job.task === "advice";
  const maxImages = lightweight ? 0 : (job.limits.maxImages ?? (job.briefing.mode === "explore" ? 2 : 1));
  const unresolved = [...questions.map((q) => q.field), ...decide];
  const basic = {
    operation: "plan" as const,
    guide: agentGuide(mode, !!core.projects, job.briefing.mode === "free"),
    saved: false,
    job,
    context,
    mode,
    maxImages,
    decide,
    ask: due.slice(0, 2),
    outstanding: due.length,
    later,
    assumptions: lightweight
      ? []
      : review.assumptions.filter((a) => !unresolved.some((f) => ("briefing." + a.field).startsWith(f))),
  };
  if (due.length) {
    const productionOnly = due.every((q) => q.by === "production");
    return {
      ...basic,
      status: "ask" as const,
      canWorkOn: productionOnly
        ? "Entwurf mit kenntlich gemachten Lücken. Keine Produktion."
        : "Vorhandene Quellen prüfen. Keine abhängige Gestaltung starten.",
      next: "Nur offene Fragen aus ask kurz stellen und Antwort abwarten. Bereits belegte Angaben direkt eintragen. Danach job aktualisieren und plan_creative_job erneut aufrufen.",
    };
  }
  if (decide.length)
    return {
      ...basic,
      status: "decide" as const,
      next: "Diese gestalterischen Entscheidungen hat der Nutzer dir überlassen. Selbst wählen, als Vorschlag kennzeichnen und ins Briefing eintragen. Danach neu planen.",
    };
  const selected = new Set(job.ideas.flatMap(i => i.references.map(r => r.id)));
  const d = await composeDirection(core, job.briefing, { allReferences: selected.size > 0 });
  const direction = {
    brand: d.brand,
    intent: d.intent,
    medium: d.medium.label,
    anchors: d.concept.anchors,
    mandatory: d.concept.mustCarry,
    projectReferences: projectReferences(d),
    avoid: d.concept.avoid,
    fixed: d.decisions.filter((a) => a.strength === "fixed").map((a) => a.statement),
    freedom: d.freedom.summary,
    references: d.references.filter((r, i) => i < 3 || selected.has(r.id)),
    visualMemory: d.visualMemory.filter((r, i) => i < 2 || selected.has(r.id)),
    creativeCheck: creativeCheck(d, job.task, context?.originals ?? []),
    evaluation: d.evaluation,
  };
  const steps = lightweight
    ? job.task === "correct"
      ? [
          "Gewählte Vorlage laden. Nur die gewünschte Änderung ausführen und mit dem Ausgangspunkt vergleichen.",
        ]
      : ["Frage anhand der Markenbelege beantworten."]
    : [
        ...(job.task === "adapt"
          ? ["Vorlage ansehen und die gewünschten Merkmale beim Übertragen erhalten."]
          : []),
        ...(job.briefing.mode === "free"
          ? []
          : ["Passende Markenvorbilder mit get_creative_direction, view=components und includeImages=true ansehen."]),
        "Vorhandene Originale verwenden. Nur fehlende Motive entwickeln.",
        ...(job.task === "create" && job.briefing.mode === "explore"
          ? ["Bei Bedarf mit plan_research weitere Ideen suchen."]
          : []),
        "Entwurf zeigen. Bei Bedarf Alternativen mit compare_explorations vergleichen.",
        ...(job.stage === "concept"
          ? []
          : [
              ...(visuals ? ["Erst nach Auswahl bei Bedarf prepare_layers einsetzen."] : []),
              "Typografie, Fakten und Abmessungen vor der Übergabe prüfen.",
            ]),
      ];
  const ready = {
    ...basic,
    direction,
    steps,
    assumptions: [...basic.assumptions, ...d.briefing.assumptions.filter((a) => a.field === "brand")],
  };
  if (!job.ideas.length) return { ...ready, status: "ready" as const, next: steps[0] };
  if (lightweight || !maxImages || job.ideas.length > maxImages)
    throw new DirectionError("Diese Runde sieht weniger oder keine Bildaufträge vor.");
  if (!job.project) throw new DirectionError("Für Bildaufträge eine stabile Projektkennung angeben.");
  const plans = await planIdeas(core, d, job.project, job.ideas, mode);
  const seen = new Set(
    plans.map((p) =>
      digest([p.preview.endpoint, p.preview.settings, p.preview.sources.map((s) => s.sha256)]),
    ),
  );
  if (seen.size !== plans.length)
    throw new DirectionError("Doppelte Bildanweisung. Erst eine eigenständige Idee entwickeln.");
  const previews = plans.map((p) => {
    const { jobId, endpoint, settings, sources, handoff } = p.preview;
    const warnings = job.source && !job.briefing.references.length
      ? [...handoff.warnings, referenceHint] : handoff.warnings;
    return { jobId, endpoint, settings, sources, warnings };
  });
  const diversityWarnings = d.mode === "explore" ? similarIdeas(job.ideas) : [];
  const roundId = digest([jobSpec.parse(job), context?.revision, d.memory.revision, direction, previews]);
  const stop =
    job.limits.deadline && Date.parse(job.limits.deadline) <= Date.now()
      ? "Zeitfenster abgelaufen. Vorhandenen Stand zeigen."
      : mode === "preview"
        ? "Bildgenerierung ist deaktiviert."
        : mode === "fal" &&
            (job.limits.maxCostUsd !== undefined || job.briefing.constraints.some((c) => c.kind === "budget"))
          ? "Keine garantierte Preisobergrenze. Bei festem Geldlimit bleibt es bei der Vorschau."
          : null;
  return {
    ...ready,
    status: "preview" as const,
    previews,
    diversityWarnings,
    roundId,
    stop,
    plans,
    next:
      stop ??
      (diversityWarnings.length
        ? "Vor der Bestellung Unterschiede der Ideen prüfen und begründen. Bei Bedarf neu planen."
        : mode === "mock"
          ? "Testbilder mit run_creative_round starten."
          : "Nur nach Freigabe der angezeigten Aufträge mit run_creative_round starten."),
  };
}

export async function planJob(core: CreativeDirection, raw: unknown, visuals?: VisualQueue) {
  const out = await buildJob(core, raw, visuals);
  // Keep image bytes and provider payloads inside the process.
  if (out.status !== "preview") return out;
  const { plans, ...result } = out;
  return result;
}

export async function runRound(core: CreativeDirection, raw: unknown, visuals: VisualQueue) {
  const { job, roundId, allowPaid } = roundSpec.parse(raw);
  const plan = await buildJob(core, job, visuals);
  if (plan.status === "ask" || plan.status === "decide")
    throw new DirectionError("Erst die offenen Fragen mit plan_creative_job klären.");
  if (plan.status !== "preview" || plan.roundId !== roundId)
    throw new DirectionError("Auftrag geändert. Erst neue Vorschau erstellen.");
  if (plan.stop) throw new DirectionError(plan.stop);
  if (visuals.mode === "fal" && !allowPaid) throw new DirectionError("Kostenfreigabe für diese Runde fehlt.");
  const jobs = await visuals.submitRound(plan.plans, allowPaid);
  return {
    roundId,
    jobs,
    next: "Mit review_creative_round den Stand prüfen. Erste fertige Variante sofort sichten. Keine automatische Nachbestellung.",
  };
}

// The client sees the pixels. These observations are its critique, never human feedback.
const observation = z.strictObject({
  jobId: visualId,
  impact: note.describe("Was kommt im ersten Moment an und erfüllt das den Zweck?"),
  brandFit: note
    .optional()
    .describe("Woran ist die Marke erkennbar, auch ohne Logo? Bei Markenaufträgen erforderlich."),
  originality: note.describe("Was macht die Idee eigenständig?"),
  execution: note.describe("Komposition, Lesbarkeit und sichtbare Fehler."),
  checks: z
    .array(
      z.strictObject({
        id: note.describe("ID aus direction.creativeCheck.tests"),
        visible: note,
        verdict: z.enum(["pass", "fail", "unclear"]),
        change: note.optional(),
      }),
    )
    .max(8)
    .optional(),
  action: z.enum(["keep", "revise", "ask"]),
  reason: note,
  question: note
    .optional()
    .describe("Nur wenn eine fehlende Entscheidung des Nutzers die Weiterarbeit verhindert."),
});
export const roundReviewSpec = z.strictObject({
  brandId: brandId.optional(),
  jobs: z.array(visualId).min(1).max(3),
  observations: z
    .array(observation)
    .max(3)
    .default([])
    .describe(
      "Erst nach Sichtprüfung mit get_visual angeben. Bei erneuter Prüfung bisherige Beobachtungen mitgeben.",
    ),
});
export async function reviewRound(core: CreativeDirection, raw: unknown, visuals: VisualQueue) {
  const { brandId, jobs, observations } = roundReviewSpec.parse(raw);
  const byJob = new Map(observations.map((o) => [o.jobId, o]));
  if (
    new Set(jobs).size !== jobs.length ||
    byJob.size !== observations.length ||
    observations.some((o) => !jobs.includes(o.jobId))
  )
    throw new DirectionError("Jede Bild-ID einmal nennen und nur zugehörige Beobachtungen übergeben.");
  const results = await Promise.all(
    jobs.map(async (jobId) => {
      const out = await visuals.get(core, { brandId, jobId });
      const o = byJob.get(jobId);
      if ("stack" in out) throw new DirectionError("Ebenen separat mit get_visual prüfen.");
      if (o) {
        const checks = o.checks ?? [];
        if (new Set(checks.map((c) => c.id)).size !== checks.length)
          throw new DirectionError("Jeden Prüfpunkt pro Bild nur einmal bewerten.");
        if (checks.some((c) => c.verdict === "fail" && (!c.change || o.action === "keep")))
          throw new DirectionError(
            "Bei einem verfehlten Ziel die konkrete Korrektur benennen und erneut prüfen.",
          );
        if (out.status !== "ready")
          throw new DirectionError("Nur fertige Bilder nach Sichtprüfung beurteilen.");
        if (brandId && !o.brandFit) throw new DirectionError("Beobachtung zur Markenpassung fehlt.");
        if ((o.action === "ask") !== !!o.question)
          throw new DirectionError("Für ask genau eine konkrete Rückfrage angeben.");
      }
      return {
        jobId,
        status: out.status,
        costUsd: "costUsd" in out ? out.costUsd : null,
        observation: o,
        next: "next" in out ? out.next : undefined,
      };
    }),
  );
  const inspect = results.filter((r) => r.status === "ready" && !r.observation).map((r) => r.jobId);
  const waiting = results
    .filter((r) => r.status === "pending" || r.status === "submitting")
    .map((r) => r.jobId);
  const requirements = observations.flatMap((o) =>
    o.question
      ? [
          {
            field: "review_" + o.jobId,
            question: o.question,
            why: o.reason,
            by: "concept" as const,
          },
        ]
      : [],
  );
  const ask = [...new Set(requirements.map((q) => q.question))].slice(0, 2);
  const issues = results.filter((r) => r.status === "failed" || r.status === "uncertain").map((r) => r.jobId);
  return {
    brandId,
    simulated: visuals.mode === "mock",
    revisions: observations.flatMap(
      (o) =>
        o.checks
          ?.filter((c) => c.verdict === "fail")
          .map((c) => ({ jobId: o.jobId, id: c.id, change: c.change })) ?? [],
    ),
    results,
    inspect,
    waiting,
    issues,
    ask,
    requirements,
    totalCostUsd: results.some((r) => r.costUsd === null)
      ? null
      : results.reduce((n, r) => n + (r.costUsd ?? 0), 0),
    next: ask.length
      ? "Rückfragen stellen und requirements für betroffene Varianten in den nächsten Auftrag übernehmen."
      : inspect.length
        ? "Fertige Motive jetzt mit get_visual sichten und den ersten brauchbaren Stand zeigen. Beobachtungen ergänzen."
        : waiting.length
          ? "Vorliegenden Stand zeigen. Offene Aufträge später erneut abfragen."
          : issues.length
            ? "Fehlende Ergebnisse prüfen. Keine automatische Nachbestellung."
            : observations.some((o) => o.action === "revise")
              ? "Nur betroffene Elemente überarbeiten. Für neue Bilder erneut planen."
              : "Auswahl zeigen und gewünschte Fassung für die Übergabe prüfen.",
  };
}
