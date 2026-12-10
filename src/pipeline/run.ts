import { applyTextSafe, textSnapshot } from "@/contract/changes";
import { findAsset, type BrandKit } from "@/contract/brand-kit";
import type { Design } from "@/contract/design";
import { evaluate, RUBRIC, type JudgeResult } from "@/design-system/judge/rubric";
import { getBrandKit } from "@/design-system/kits";
import { checkFacts } from "@/design-system/lint/facts";
import { lintDesign, type LintIssue } from "@/design-system/lint/lint";
import { buildDesign, type SlotId } from "@/design-system/skills";
import { MockImage, MockLlm } from "./mock";
import { imagePrompt, judgeMessages, plannerMessages, routerMessages } from "./prompts";
import { FalImage, FalLlm, type ImageProvider, type LlmProvider } from "./providers";
import { estimateRenderer, type Renderer } from "./render";
import { JudgeOutputSchema, PlanSchema, RouteSchema, STEPS, type CheckResult, type Job, type Plan, type Route, type StepName, type VisualResult } from "./types";

/**
 * Generierung als fortsetzbarer Job. Jeder Schritt speichert sein Ergebnis im Job;
 * `runStep` führt genau den nächsten offenen Schritt aus. Bricht etwas ab (Timeout,
 * Reload), läuft der Job beim nächsten Aufruf an derselben Stelle weiter.
 *
 * route → plan → visual → compose → check (messen, prüfen, Auto-Fix, max. 3 Runden) → judge
 */

const MAX_ATTEMPTS = 3;
const MAX_FIX_ROUNDS = 3;
const AUTO_FIX_RULES = new Set(["text-overflow", "safe-zone", "bleed", "min-font-size"]);

export function createJob(input: { briefing: string; kitId?: string | null; formats?: Job["formats"]; id?: string }): Job {
  const steps = Object.fromEntries(STEPS.map((s) => [s, { status: "pending", attempts: 0 }])) as Job["steps"];
  return {
    id: input.id ?? `job_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    createdAt: Date.now(),
    briefing: input.briefing,
    kitId: getBrandKit(input.kitId).id,
    formats: input.formats,
    status: "queued",
    provider: process.env.FAL_KEY ? "fal" : "mock",
    steps,
    log: [],
  };
}

export interface Deps {
  llm?: LlmProvider;
  image?: ImageProvider;
  renderer?: Renderer;
}

function providers(job: Job, kit: BrandKit, deps: Deps) {
  const key = process.env.FAL_KEY;
  const route = job.steps.route.output as Route | undefined;
  return {
    llm: deps.llm ?? (key ? new FalLlm(key) : new MockLlm({ briefing: job.briefing, kit, route, judge: () => mockJudge(job) })),
    image: deps.image ?? (key ? new FalImage(key) : new MockImage()),
    renderer: deps.renderer ?? estimateRenderer,
  };
}

export function nextStep(job: Job): StepName | null {
  return STEPS.find((s) => job.steps[s].status !== "done") ?? null;
}

/** Führt den nächsten offenen Schritt aus und gibt den aktualisierten Job zurück. */
export async function runStep(input: Job, deps: Deps = {}): Promise<Job> {
  const job: Job = structuredClone(input);
  const step = nextStep(job);
  if (!step) return job;
  const state = job.steps[step];
  if (state.attempts >= MAX_ATTEMPTS) {
    job.status = "failed";
    return job;
  }
  const kit = getBrandKit(job.kitId);
  const p = providers(job, kit, deps);
  state.status = "running";
  state.attempts++;
  state.startedAt = Date.now();
  job.status = "running";
  try {
    state.output = await STEP_FNS[step](job, kit, p);
    state.status = "done";
    state.finishedAt = Date.now();
    state.error = undefined;
    job.log.push(`${step}: ok (${state.finishedAt - state.startedAt} ms, ${p.llm.name})`);
    if (step === "judge") finish(job);
  } catch (e) {
    state.status = "failed";
    state.error = e instanceof Error ? e.message : String(e);
    job.log.push(`${step}: Fehler (Versuch ${state.attempts}): ${state.error}`);
    job.status = state.attempts >= MAX_ATTEMPTS ? "failed" : "queued";
  }
  return job;
}

/** Läuft alle offenen Schritte durch (für Tests, Skripte, Server ohne Zeitlimit). */
export async function runJob(job: Job, deps: Deps = {}, opts: { stopAfter?: StepName } = {}): Promise<Job> {
  let j = job;
  while (nextStep(j) && j.status !== "failed") {
    const before = nextStep(j);
    j = await runStep(j, deps);
    if (opts.stopAfter && before === opts.stopAfter && j.steps[before].status === "done") break;
  }
  return j;
}

type P = ReturnType<typeof providers>;
const STEP_FNS: Record<StepName, (job: Job, kit: BrandKit, p: P) => Promise<unknown>> = {
  async route(job, _kit, p) {
    const route = await p.llm.json({ role: "router", messages: routerMessages(job.briefing), schema: RouteSchema, schemaName: "route" });
    if (job.formats?.length) route.formats = job.formats;
    if (!route.facts.date || !route.facts.place) throw new Error("Datum oder Ort fehlen im Briefing");
    return route;
  },

  async plan(job, kit, p) {
    const route = job.steps.route.output as Route;
    return p.llm.json({ role: "planner", messages: plannerMessages(job.briefing, route, kit), schema: PlanSchema, schemaName: "plan" });
  },

  async visual(job, kit, p): Promise<VisualResult> {
    const plan = job.steps.plan.output as Plan;
    const v = plan.visual;
    if (v.kind === "asset" && v.assetId) {
      const asset = findAsset(kit, v.assetId);
      if (!asset) return { kind: "shape", src: null, assetRef: null, note: `Asset ${v.assetId} gibt es nicht` };
      if (asset.approval !== "approved") return { kind: "shape", src: null, assetRef: null, note: `${asset.name} ist nicht freigegeben` };
      if (!asset.src) return { kind: "shape", src: null, assetRef: asset.id, note: `${asset.name}: noch kein Bild hinterlegt, Kreis-Motiv statt Bild` };
      return { kind: "image", src: asset.src, assetRef: asset.id, note: null };
    }
    if (v.kind === "generate" && v.prompt) {
      const src = await p.image.generate({ prompt: imagePrompt(kit, v.prompt), aspectRatio: "1:1", transparent: true });
      return src ? { kind: "image", src, assetRef: null, note: null } : { kind: "shape", src: null, assetRef: null, note: "Kein Bildmodell verfügbar" };
    }
    return { kind: "shape", src: null, assetRef: null, note: null };
  },

  async compose(job, kit): Promise<Design> {
    const route = job.steps.route.output as Route;
    const plan = job.steps.plan.output as Plan;
    const visual = job.steps.visual.output as VisualResult;
    const en = route.language === "en";
    const f = route.facts;
    // Fakten kommen direkt aus dem Router, nie aus dem Planner.
    const slots: Partial<Record<SlotId, string>> = {
      eyebrow: plan.slots.eyebrow,
      headline: plan.slots.headline,
      program: plan.slots.program ?? undefined,
      date: f.date,
      place: f.place,
      cta: f.deadline && plan.slots.ctaText ? `${plan.slots.ctaText} ${en ? "by" : "bis"} ${f.deadline} →` : undefined,
      contact: f.contact ? `${en ? "Questions?" : "Fragen?"} ${f.contact}` : undefined,
    };
    return buildDesign({
      id: job.id,
      title: plan.title,
      kit,
      formats: route.formats,
      slots,
      choices: { background: plan.background, visual: { kind: visual.kind, src: visual.src, assetRef: visual.assetRef } },
    });
  },

  async check(job, kit, p): Promise<CheckResult> {
    const route = job.steps.route.output as Route;
    let design = job.steps.compose.output as Design;
    const original = textSnapshot(design);
    const fixesApplied: string[] = [];
    let issues: LintIssue[] = [];
    let rounds = 0;
    for (; rounds < MAX_FIX_ROUNDS; rounds++) {
      issues = lintDesign(design, kit, await p.renderer.measure(design));
      const fixable = issues.filter((i) => i.fix && AUTO_FIX_RULES.has(i.ruleId) && !design.pages.find((pg) => pg.id === i.pageId)?.layers.find((l) => l.id === i.layerId && l.pinned && i.ruleId === "safe-zone"));
      if (!fixable.length) break;
      for (const i of fixable) {
        // applyTextSafe wirft, falls ein Fix Text ändern würde.
        design = applyTextSafe(design, i.fix!.changes);
        fixesApplied.push(`${i.pageId}/${i.layerId}: ${i.fix!.label}`);
      }
    }
    // Exit der Schleife: Entwurf + markierte offene Stellen statt Endlosschleife.
    issues = [...issues, ...checkFacts(design, { date: route.facts.date, place: route.facts.place, deadline: route.facts.deadline, contact: route.facts.contact })];
    const changed = [...original].filter(([k, v]) => textSnapshot(design).get(k) !== v);
    if (changed.length) throw new Error(`Inhalt wurde verändert: ${changed.map(([k]) => k).join(", ")}`);
    return { design, issues, rounds, fixesApplied };
  },

  async judge(job, kit, p): Promise<JudgeResult> {
    const route = job.steps.route.output as Route;
    const check = job.steps.check.output as CheckResult;
    if (p.llm.name === "mock" || !p.renderer.screenshot) {
      if (p.llm.name !== "mock") job.log.push("judge: kein Screenshot möglich, regelbasierte Ersatzbewertung");
      return mockJudge(job);
    }
    const images = [];
    for (const page of check.design.pages) images.push({ name: page.name, dataUrl: await p.renderer.screenshot(check.design, page.id) });
    const texts = [...textSnapshot(check.design).entries()].map(([k, v]) => `${k}: ${v.replaceAll("­", "")}`).join("\n");
    const out = await p.llm.json({ role: "judge", messages: judgeMessages(job.briefing, route, kit, images, texts, check.issues.map((i) => `${i.ruleId} (${i.severity}): ${i.title}`)), schema: JudgeOutputSchema, schemaName: "judge" });
    return evaluate(out.scores, out.suggestions, p.llm.name);
  },
};

/** Regelbasierte Bewertung für den Test-Provider. */
function mockJudge(job: Job): JudgeResult {
  const check = job.steps.check.output as CheckResult | undefined;
  const issues = check?.issues ?? [];
  const hasFactIssue = issues.some((i) => i.ruleId === "facts");
  const hasFormat = issues.some((i) => ["safe-zone", "text-overflow", "bleed"].includes(i.ruleId));
  const kit = getBrandKit(job.kitId);
  const score = (c: string): number =>
    ({ facts: hasFactIssue ? 2 : 5, format: hasFormat ? 3 : 5, brand: kit.isDesignSystem ? 4 : 3, hierarchy: 4, mood: 4, sendable: issues.some((i) => i.severity === "block") ? 2 : 4 })[c] ?? 3;
  return evaluate(
    RUBRIC.map((c) => ({ criterion: c.id, score: score(c.id), reason: "Testprovider: regelbasiert aus Prüfung abgeleitet" })),
    issues.slice(0, 3).map((i) => i.title),
    "mock",
  );
}

function finish(job: Job) {
  const check = job.steps.check.output as CheckResult;
  const judge = job.steps.judge.output as JudgeResult;
  job.result = { design: check.design, issues: check.issues, judge };
  const blocking = check.issues.some((i) => i.severity === "block");
  job.status = !blocking && judge.pass ? "done" : "needs_review";
}
