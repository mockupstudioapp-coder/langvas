import { applyTextSafe, diffTexts, textSnapshot } from "@/contract/changes";
import { findAsset, type BrandKit } from "@/contract/brand-kit";
import type { Design } from "@/contract/design";
import { evaluate, RUBRIC, type JudgeResult } from "@/design-system/judge/rubric";
import { getBrandKit } from "@/design-system/kits";
import { checkFacts } from "@/design-system/lint/facts";
import { lintDesign, type LintIssue } from "@/design-system/lint/lint";
import { buildDesign, type SlotId } from "@/design-system/skills";
import { editMessages, EditOutputSchema, mockEdit, toChanges } from "@/design-space/ai/edit";
import { briefingInput, factSources, type BriefingDocument } from "@/design-space/briefing/sources";
import { MockImage, MockLlm } from "./mock";
import { imagePrompt, judgeMessages, plannerMessages, routerMessages } from "./prompts";
import { FalImage, FalLlm, type ImageProvider, type LlmProvider, type LlmUsage } from "./providers";
import { estimateRenderer, type Renderer } from "./render";
import { JudgeOutputSchema, PlanSchema, RouteSchema, STEPS, type CheckResult, type Job, type Plan, type RepairOutput, type RepairRound, type Route, type StepName, type VisualResult } from "./types";

/**
 * Generierung als fortsetzbarer Job. Jeder Schritt speichert sein Ergebnis im Job;
 * `runStep` führt genau den nächsten offenen Schritt aus. Bricht etwas ab (Timeout,
 * Reload), läuft der Job beim nächsten Aufruf an derselben Stelle weiter.
 *
 * route → plan → visual → compose → check (messen, prüfen, Auto-Fix, max. 3 Runden) → judge
 * → repair (unter 4 von 5: Judge-Vorschläge umsetzen, neu prüfen und bewerten, max. 2 Runden,
 *   eine Runde pro Aufruf; die beste Fassung gewinnt, die erste bleibt für die Kalibrierung)
 */

const MAX_ATTEMPTS = 3;
const MAX_FIX_ROUNDS = 3;
const AUTO_FIX_RULES = new Set(["text-overflow", "safe-zone", "bleed", "min-font-size"]);
const REPAIR_BELOW = 4;
const MAX_REPAIR_ROUNDS = 2;

export function createJob(input: { briefing: string; document?: BriefingDocument; kitId?: string | null; formats?: Job["formats"]; id?: string; allowMissingFacts?: boolean }): Job {
  const steps = Object.fromEntries(STEPS.map((s) => [s, { status: "pending", attempts: 0 }])) as Job["steps"];
  return {
    id: input.id ?? `job_${Date.now().toString(36)}${crypto.randomUUID().replaceAll("-", "").slice(0, 10)}`,
    createdAt: Date.now(),
    briefing: input.briefing,
    ...(input.document ? { document: input.document } : {}),
    kitId: getBrandKit(input.kitId).id,
    formats: input.formats,
    ...(input.allowMissingFacts ? { allowMissingFacts: true } : {}),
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
  const usage = () => (job.usage ??= { llmCalls: 0, promptTokens: 0, completionTokens: 0, costUsd: null, images: 0 });
  const onUsage = (u: LlmUsage) => {
    const t = usage();
    t.llmCalls++;
    t.promptTokens += u.promptTokens;
    t.completionTokens += u.completionTokens;
    if (u.costUsd !== null) t.costUsd = (t.costUsd ?? 0) + u.costUsd;
  };
  return {
    llm: deps.llm ?? (key ? new FalLlm(key, onUsage) : new MockLlm({ briefing: briefingInput(job), kit, route, judge: () => mockJudge(job) })),
    image: deps.image ?? (key ? new FalImage(key, () => void usage().images++) : new MockImage()),
    renderer: deps.renderer ?? estimateRenderer,
  };
}

export function nextStep(job: Job): StepName | null {
  return STEPS.find((s) => job.steps[s]?.status !== "done") ?? null;
}

/** Führt den nächsten offenen Schritt aus und gibt den aktualisierten Job zurück. */
export async function runStep(input: Job, deps: Deps = {}): Promise<Job> {
  const job: Job = structuredClone(input);
  const step = nextStep(job);
  if (!step) return job;
  // Jobs von vor der Reparatur-Stufe haben den Schritt noch nicht
  job.steps[step] ??= { status: "pending", attempts: 0 };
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
    state.finishedAt = Date.now();
    state.error = undefined;
    job.log.push(`${step}: ok (${state.finishedAt - state.startedAt} ms, ${p.llm.name})`);
    if (step === "repair" && !(state.output as RepairOutput).done) {
      // Noch eine Runde: Schritt bleibt offen, der nächste Aufruf macht weiter
      state.status = "pending";
      state.attempts = 0;
    } else {
      state.status = "done";
    }
    if (step === "repair" && state.status === "done") finish(job);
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
    const route: Route = await p.llm.json({ role: "router", messages: routerMessages(briefingInput(job)), schema: RouteSchema, schemaName: "route" });
    if (job.formats?.length) route.formats = job.formats;
    route.facts = cleanFacts(route.facts);
    if ((!route.facts.date || !route.facts.place) && !job.allowMissingFacts) throw new Error(job.document ? "Datum oder Ort fehlen im Briefing und im Dokument" : "Datum oder Ort fehlen im Briefing");
    route.sources = factSources(route.facts, job.briefing, job.document);
    return route;
  },

  async plan(job, kit, p) {
    const route = job.steps.route.output as Route;
    return p.llm.json({ role: "planner", messages: plannerMessages(briefingInput(job), route, kit), schema: PlanSchema, schemaName: "plan" });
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
    const slots = slotTexts(route, plan);
    return buildDesign({
      id: job.id,
      title: plan.title,
      kit,
      formats: route.formats,
      slots,
      sources: slotSources(route),
      choices: { background: plan.background, visual: { kind: visual.kind, src: visual.src, assetRef: visual.assetRef } },
    });
  },

  async check(job, kit, p): Promise<CheckResult> {
    return checkDesign(job.steps.compose.output as Design, kit, p, job.steps.route.output as Route);
  },

  async judge(job, kit, p): Promise<JudgeResult> {
    return judgeDesign(job, kit, p, job.steps.check.output as CheckResult);
  },

  async repair(job, kit, p): Promise<RepairOutput> {
    const prev = (job.steps.repair?.output as RepairOutput | undefined) ?? { rounds: [], done: false, best: null, stopReason: "" };
    const first = job.steps.check.output as CheckResult;
    const current = prev.best ?? { design: first.design, issues: first.issues, judge: job.steps.judge.output as JudgeResult, round: 0 };
    const stop = (stopReason: string, extra: Partial<RepairOutput> = {}): RepairOutput => ({ ...prev, ...extra, done: true, stopReason });
    if (!needsRepair(current.judge)) return stop(prev.rounds.length ? "Bewertung gut genug" : "Keine Reparatur nötig");
    if (prev.rounds.length >= MAX_REPAIR_ROUNDS) return stop(`Nach ${MAX_REPAIR_ROUNDS} Runden: beste Fassung behalten`);
    const instruction = repairInstruction(current.judge);
    if (!instruction) return stop("Keine Verbesserungsvorschläge vom Judge");

    const req = { instruction };
    const out = p.llm.name === "mock"
      ? mockEdit(current.design, kit, req)
      : await p.llm.json({ role: "editor", messages: editMessages(current.design, kit, req), schema: EditOutputSchema, schemaName: "edit" });
    // Reparatur ändert nie Text: Inhalte bleiben, nur Gestaltung pro Ebene
    const edit = toChanges(current.design, kit, { ...out, contentOps: [] }, req);
    const n = prev.rounds.length + 1;
    const round: RepairRound = { round: n, instruction, summary: edit.summary, applied: edit.changes.length, declined: edit.declined, autoFixes: 0, scoreBefore: current.judge.weighted, scoreAfter: null, kept: false };
    if (!edit.changes.length) return stop("Keine umsetzbaren Änderungen", { rounds: [...prev.rounds, round] });

    const check = await checkDesign(applyTextSafe(current.design, edit.changes), kit, p, job.steps.route.output as Route);
    if (diffTexts(first.design, check.design).length) throw new Error("Reparatur hätte Inhalt verändert");
    const judge = await judgeDesign(job, kit, p, check);
    round.autoFixes = check.fixesApplied.length;
    round.scoreAfter = judge.weighted;
    round.kept = better(judge, current.judge);
    const best = round.kept ? { design: check.design, issues: check.issues, judge, round: n } : prev.best;
    const bestJudge = best?.judge ?? current.judge;
    const rounds = [...prev.rounds, round];
    const done = !needsRepair(bestJudge) || rounds.length >= MAX_REPAIR_ROUNDS;
    return { rounds, best, done, stopReason: done ? (needsRepair(bestJudge) ? `Nach ${MAX_REPAIR_ROUNDS} Runden: beste Fassung behalten` : "Bewertung gut genug") : "" };
  },
};

/** Messen, prüfen, Auto-Fix (max. 3 Runden). Exit: Entwurf mit markierten offenen Stellen. */
async function checkDesign(input: Design, kit: BrandKit, p: P, route: Route): Promise<CheckResult> {
  let design = input;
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
  issues = [...issues, ...checkFacts(design, { date: route.facts.date, place: route.facts.place, deadline: route.facts.deadline, contact: route.facts.contact })];
  const changed = [...original].filter(([k, v]) => textSnapshot(design).get(k) !== v);
  if (changed.length) throw new Error(`Inhalt wurde verändert: ${changed.map(([k]) => k).join(", ")}`);
  return { design, issues, rounds, fixesApplied };
}

async function judgeDesign(job: Job, kit: BrandKit, p: P, check: CheckResult): Promise<JudgeResult> {
  const route = job.steps.route.output as Route;
  if (p.llm.name === "mock" || !p.renderer.screenshot) {
    if (p.llm.name !== "mock") job.log.push("judge: kein Screenshot möglich, regelbasierte Ersatzbewertung");
    return mockJudge(job, check);
  }
  const images = [];
  for (const page of check.design.pages) images.push({ name: page.name, dataUrl: await p.renderer.screenshot(check.design, page.id) });
  const texts = [...textSnapshot(check.design).entries()].map(([k, v]) => `${k}: ${v.replaceAll("­", "")}`).join("\n");
  const out = await p.llm.json({ role: "judge", messages: judgeMessages(briefingInput(job), route, kit, images, texts, check.issues.map((i) => `${i.ruleId} (${i.severity}): ${i.title}`)), schema: JudgeOutputSchema, schemaName: "judge" });
  return evaluate(out.scores, out.suggestions, p.llm.name);
}

/** FigJam 9: unter 4 von 5 (oder ein Muss-Kriterium verfehlt) wird repariert. */
function needsRepair(j: JudgeResult): boolean {
  return j.weighted < REPAIR_BELOW || j.failedMusts.length > 0;
}

function better(a: JudgeResult, b: JudgeResult): boolean {
  if (a.pass !== b.pass) return a.pass;
  return a.weighted > b.weighted;
}

/** Auftrag an die Edit-Engine: Vorschläge des Judge plus die schwachen Kriterien mit Begründung. */
function repairInstruction(j: JudgeResult): string {
  const weak = j.scores.filter((s) => s.score < 4).map((s) => `${RUBRIC.find((c) => c.id === s.criterion)?.label ?? s.criterion} ${s.score}/5: ${s.reason}`);
  if (!j.suggestions.length && !weak.length) return "";
  return [
    "Verbessere die Gestaltung nach dieser Bewertung. Texte bleiben unverändert, nur Layout, Größen, Farben (Tokens) und Bilder ändern.",
    ...j.suggestions.map((s) => `- ${s}`),
    ...(weak.length ? ["Schwache Kriterien:", ...weak.map((w) => `- ${w}`)] : []),
  ].join("\n");
}

/** Regelbasierte Bewertung für den Test-Provider. */
function mockJudge(job: Job, given?: CheckResult): JudgeResult {
  const check = given ?? (job.steps.check.output as CheckResult | undefined);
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
  const first = job.steps.judge.output as JudgeResult;
  const repair = job.steps.repair?.output as RepairOutput | undefined;
  const best = repair?.best ?? { design: check.design, issues: check.issues, judge: first };
  job.result = { design: best.design, issues: best.issues, judge: best.judge, firstJudge: repair?.best ? first : null, repairs: repair?.rounds.length ?? 0 };
  const blocking = best.issues.some((i) => i.severity === "block");
  job.status = !blocking && best.judge.pass ? "done" : "needs_review";
}

/** Texte je Slot. Fakten kommen direkt aus dem Router, nie aus dem Planner. */
/** Modelle schreiben manchmal „null“ oder „unbekannt“ als Text: das ist kein Fakt. */
const EMPTY_FACT = /^\s*(null|none|n\/?a|-+|–|unbekannt|keine? angabe|nicht angegeben|tbd|tba)?\s*$/i;
export function cleanFacts(f: Route["facts"]): Route["facts"] {
  const clean = (v: string | null | undefined) => (v == null || EMPTY_FACT.test(v) ? null : v.trim());
  return { ...f, date: clean(f.date), place: clean(f.place), deadline: clean(f.deadline), contact: clean(f.contact) };
}

/** Welche Pflichtangaben fehlen (für die Rückfrage vor dem Start). Uhrzeit zählt mit. */
export function missingFacts(f: Route["facts"]): ("Datum" | "Uhrzeit" | "Ort")[] {
  const out: ("Datum" | "Uhrzeit" | "Ort")[] = [];
  if (!f.date) out.push("Datum", "Uhrzeit");
  else if (!/\d{1,2}([:.]\d{2})?\s*(uhr|h\b|am\b|pm\b)|\d{1,2}:\d{2}|\b(ab|von|bis|um)\s+\d{1,2}\b|mittag|abend|morgen|ganztägig|all day/i.test(f.date)) out.push("Uhrzeit");
  if (!f.place) out.push("Ort");
  return out;
}

export function slotTexts(route: Route, plan: Plan): Partial<Record<SlotId, string>> {
  const en = route.language === "en";
  const f = route.facts;
  return {
    eyebrow: plan.slots.eyebrow,
    headline: plan.slots.headline,
    program: plan.slots.program ?? undefined,
    date: f.date ?? undefined,
    place: f.place ?? undefined,
    cta: f.deadline && plan.slots.ctaText ? `${plan.slots.ctaText} ${en ? "by" : "bis"} ${f.deadline} →` : undefined,
    contact: f.contact ? `${en ? "Questions?" : "Fragen?"} ${f.contact}` : undefined,
  };
}

/** Quelle der Fakten-Slots für das Design (nur was Langvas in Briefing oder Dokument gefunden hat). */
export function slotSources(route: Route): Partial<Record<SlotId, string>> {
  const src = route.sources ?? {};
  const label = (k: keyof typeof src) => (src[k]?.from ? src[k]!.label : undefined);
  return { date: label("date"), place: label("place"), cta: label("deadline"), contact: label("contact") };
}
