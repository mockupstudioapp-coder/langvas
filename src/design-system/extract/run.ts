import type { DriveState } from "./drive";
import type { BrandEssence } from "@/contract/brand-essence";
import { toDataUrl } from "@/design-space/image-layout/pixels";
import { FalLlm, type LlmProvider } from "@/pipeline/providers";
import type { Store } from "@/storage/store";
import { aggregate } from "./aggregate";
import { buildQuestions, type DsQuestion } from "./decide";
import { buildEssence } from "./essence";
import { describeTarget, mockFeedback, readFeedback, type DsCorrection, type DsTarget, type FeedbackOut } from "./feedback";
import { measureSite } from "./measure";
import { mockLook, mockTexts, readLook, readTexts, type LookOut, type QuoteCheck, type TextsOut } from "./read";
import type { DsImage, MeasuredBrand, SiteMeasure } from "./types";

/**
 * Ein Einlese-Lauf (Flow 3 v2, N1 bis N3). Schritte, die der Browser nacheinander
 * anstößt, damit das Brand Board live wächst:
 *   measure → look → texts → decide
 * Gespeichert in der Probe-Tabelle (id „ds-…“), damit kein gemeinsames Schema wächst.
 */

export const DS_STEPS = ["measure", "look", "texts", "decide"] as const;
export type DsStep = (typeof DS_STEPS)[number];

export interface DsRun {
  id: string;
  kind: "ds-run";
  createdAt: string;
  updatedAt: string;
  input: { url: string; uploads: DsImage[] };
  models: "fal" | "test";
  steps: Record<DsStep, { status: "todo" | "running" | "done" | "failed"; ms?: number; error?: string; startedAt?: string }>;
  measure: SiteMeasure | null;
  brand: MeasuredBrand | null;
  look: LookOut | null;
  texts: TextsOut | null;
  checks: QuoteCheck | null;
  questions: DsQuestion[];
  essence: BrandEssence | null;
  essenceErrors: string[];
  /** Erklärungen der Marke (Korrigieren). Fehlt bei älteren Läufen. */
  corrections?: DsCorrection[];
  /** Probefahrt (N5): Pflicht-Entwürfe und ihre Bewertung. */
  drive?: DriveState;
  costUsd: number;
}

export function newRun(id: string, url: string, uploads: DsImage[]): DsRun {
  const now = new Date().toISOString();
  return {
    id,
    kind: "ds-run",
    createdAt: now,
    updatedAt: now,
    input: { url, uploads },
    models: process.env.FAL_KEY ? "fal" : "test",
    steps: { measure: { status: "todo" }, look: { status: "todo" }, texts: { status: "todo" }, decide: { status: "todo" } },
    measure: null,
    brand: null,
    look: null,
    texts: null,
    checks: null,
    questions: [],
    essence: null,
    essenceErrors: [],
    costUsd: 0,
  };
}

export function nextStep(run: DsRun): DsStep | null {
  return DS_STEPS.find((s) => run.steps[s].status !== "done") ?? null;
}

async function assetDataUrl(store: Store, src: string, maxW: number, format: "jpeg" | "png" = "jpeg"): Promise<string | null> {
  const id = src.replace(/^\/api\/assets\//, "");
  const a = await store.getAsset(id);
  if (!a) return null;
  return format === "png" ? `data:image/png;base64,${a.bytes.toString("base64")}` : toDataUrl(a.bytes, maxW, "jpeg");
}

/** Führt einen Schritt aus und gibt den geänderten Lauf zurück (ohne zu speichern). */
export async function runStep(run: DsRun, step: DsStep, store: Store, deps: { llm?: LlmProvider } = {}): Promise<DsRun> {
  const key = process.env.FAL_KEY;
  let cost = 0;
  const llm = deps.llm ?? (key ? new FalLlm(key, (u) => void (cost += u.costUsd ?? 0)) : null);
  const started = Date.now();
  const r: DsRun = structuredClone(run);
  try {
    if (step === "measure") {
      r.measure = await measureSite(r.input.url, store, r.id);
      r.brand = aggregate(r.measure);
    } else if (step === "look") {
      if (!r.measure || !r.brand) throw new Error("Erst messen");
      const pics = [...r.measure.images.slice(0, 7), ...r.input.uploads.filter((u) => !/logo/i.test(u.origin)).slice(0, 5)];
      if (llm) {
        const images = (await Promise.all(pics.map(async (img) => ({ img, dataUrl: await assetDataUrl(store, img.src, 640) })))).filter((x): x is { img: DsImage; dataUrl: string } => !!x.dataUrl);
        const logos = (await Promise.all(r.measure.logos.slice(0, 3).map(async (l) => ({ note: `${l.kind === "svg" ? "Vektor" : "Bild"} im Seitenkopf${l.onColor ? `, steht auf ${l.onColor}` : ""}`, dataUrl: await assetDataUrl(store, l.src, 400, "png") })))).filter((x): x is { note: string; dataUrl: string } => !!x.dataUrl);
        const screenshot = r.measure.screenshot ? await assetDataUrl(store, r.measure.screenshot, 1200) : null;
        r.look = await readLook(llm, { brand: r.brand, screenshot, images, logos });
      } else {
        r.look = mockLook(r.brand, pics, r.measure.logos.length);
      }
    } else if (step === "texts") {
      if (!r.measure || !r.brand) throw new Error("Erst messen");
      if (llm) {
        const out = await readTexts(llm, { brand: r.brand, look: r.look, measure: r.measure });
        r.texts = out.texts;
        r.checks = out.checks;
      } else {
        r.texts = mockTexts(r.brand, r.measure);
        r.checks = { stance: !!r.texts.stance, principles: r.texts.principles.map(() => false) };
      }
    } else if (step === "decide") {
      if (!r.measure || !r.brand) throw new Error("Erst messen");
      r.questions = buildQuestions({ brand: r.brand, logos: r.measure.logos, look: r.look, texts: r.texts, checks: r.checks });
      rebuild(r);
    }
    r.steps[step] = { status: "done", ms: Date.now() - started };
  } catch (e) {
    r.steps[step] = { status: "failed", ms: Date.now() - started, error: e instanceof Error ? e.message.slice(0, 400) : String(e) };
  }
  r.costUsd = Math.round((r.costUsd + cost) * 10000) / 10000;
  r.updatedAt = new Date().toISOString();
  return r;
}

export function rebuild(r: DsRun) {
  if (!r.measure || !r.brand) return;
  const out = buildEssence({ id: r.id, exemplars: r.essence?.exemplars, measure: r.measure, brand: r.brand, uploads: r.input.uploads, look: r.look, texts: r.texts, checks: r.checks, questions: r.questions, corrections: r.corrections ?? [] });
  r.essence = out.essence;
  r.essenceErrors = out.errors;
}

export function answer(run: DsRun, questionId: string, optionId: string): DsRun {
  const r: DsRun = structuredClone(run);
  const q = r.questions.find((x) => x.id === questionId);
  if (!q) throw new Error("Unbekannte Frage");
  if (!q.options.some((o) => o.id === optionId)) throw new Error("Unbekannte Antwort");
  q.answer = optionId;
  rebuild(r);
  r.updatedAt = new Date().toISOString();
  return r;
}

const sameTarget = (a: DsTarget, b: DsTarget) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Eine Erklärung übernehmen. Gibt bei einer Rückfrage den Lauf unverändert und die Frage zurück.
 * replaceId: „Nicht ganz“ ersetzt eine frühere Korrektur derselben Angabe.
 */
export async function explain(
  run: DsRun,
  input: { target: DsTarget; text: string; replaceId?: string | null },
  deps: { llm?: LlmProvider } = {},
): Promise<{ run: DsRun; correction: DsCorrection | null; question: string | null; unsure?: boolean }> {
  if (!run.essence) throw new Error("Erst fertig einlesen");
  const questionId = input.target.kind === "question" ? input.target.id : undefined;
  const target = questionId ? questionTarget(run, questionId) : input.target;
  const d = describeTarget(run.essence, target, run.questions);
  if (!d) throw new Error("Diese Angabe gibt es nicht mehr");
  const key = process.env.FAL_KEY;
  let cost = 0;
  const llm = deps.llm ?? (key ? new FalLlm(key, (u) => void (cost += u.costUsd ?? 0)) : null);
  const earlier = (run.corrections ?? []).filter((c) => sameTarget(c.target, target) && c.id !== input.replaceId).map((c) => c.text);
  const patch: FeedbackOut = llm
    ? await readFeedback(llm, { brand: run.essence.name, label: d.label, current: d.current, text: input.text, earlier, kind: target.kind })
    : mockFeedback({ label: d.label, text: input.text, kind: target.kind });
  const r: DsRun = structuredClone(run);
  r.costUsd = Math.round((r.costUsd + cost) * 10000) / 10000;
  // „Weiß ich nicht“, „Ich müsste es sehen“: nichts festlegen
  if (patch.unsure) return { run: r, correction: null, question: null, unsure: true };
  if (!patch.understood && patch.question) return { run: r, correction: null, question: patch.question };
  const correction: DsCorrection = { id: `k${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, target, label: d.label, text: input.text, patch, ...(questionId ? { questionId } : {}), at: new Date().toISOString() };
  r.corrections = [...(r.corrections ?? []).filter((c) => c.id !== input.replaceId), correction];
  if (questionId) {
    const qid = questionId;
    const q = r.questions.find((x) => x.id === qid);
    if (q) {
      if (!q.options.some((o) => o.id === "explained")) q.options.push({ id: "explained", label: "Eigene Erklärung", detail: input.text.slice(0, 160) });
      q.answer = "explained";
    }
  }
  // Andere offene Karten zur selben Angabe sind damit auch beantwortet
  // (z. B. „Wird pk-recoleta künftig geladen?“, nachdem die Schrift erklärt wurde).
  const words = mentionsOf(run, target);
  const also = words.length
    ? r.questions.filter((q) => q.answer === null && q.id !== questionId && q.kind !== "stance" && words.some((w) => `${q.title} ${q.sub}`.toLowerCase().includes(w)))
    : [];
  for (const q of also) {
    if (!q.options.some((o) => o.id === "explained")) q.options.push({ id: "explained", label: "Schon erklärt", detail: input.text.slice(0, 160) });
    q.answer = "explained";
  }
  if (also.length) correction.alsoAnswers = also.map((q) => q.id);
  rebuild(r);
  r.updatedAt = new Date().toISOString();
  return { run: r, correction, question: null };
}

/** Woran man eine Angabe in anderen Fragen wiedererkennt: Schriftname, Hexwert, Farbname. */
function mentionsOf(run: DsRun, t: DsTarget): string[] {
  const e = run.essence;
  if (!e) return [];
  if (t.kind === "font") {
    const f = e.fixed.fonts.find((x) => x.id === t.id);
    return f && f.family.length >= 4 ? [f.family.toLowerCase()] : [];
  }
  if (t.kind === "color") {
    const c = e.fixed.colors.find((x) => x.id === t.id);
    return c ? [c.hex.toLowerCase(), ...(c.name.length >= 4 ? [c.name.toLowerCase()] : [])] : [];
  }
  return [];
}

export function undoCorrection(run: DsRun, id: string): DsRun {
  const r: DsRun = structuredClone(run);
  const c = (r.corrections ?? []).find((x) => x.id === id);
  r.corrections = (r.corrections ?? []).filter((x) => x.id !== id);
  const qid = c?.questionId ?? (c?.target.kind === "question" ? c.target.id : undefined);
  for (const id of [...(qid ? [qid] : []), ...(c?.alsoAnswers ?? [])]) {
    const q = r.questions.find((x) => x.id === id);
    const still = r.corrections.some((x) => x.questionId === id || (x.target.kind === "question" && x.target.id === id) || x.alsoAnswers?.includes(id));
    if (q && q.answer === "explained" && !still) q.answer = null;
  }
  rebuild(r);
  r.updatedAt = new Date().toISOString();
  return r;
}

/**
 * Eine Erklärung auf einer Entscheidungskarte betrifft meist eine bestimmte Angabe:
 * Haltung → Haltung, „Ist X eure Schrift?“ → diese Schrift, Frage mit Hexwert → diese Farbe.
 */
function questionTarget(run: DsRun, qid: string): DsTarget {
  const q = run.questions.find((x) => x.id === qid);
  const e = run.essence;
  if (!q || !e) return { kind: "question", id: qid };
  if (q.kind === "stance") return { kind: "stance" };
  if (q.kind === "font") {
    const f = e.fixed.fonts.find((x) => x.role === "Überschriften");
    if (f?.id) return { kind: "font", id: f.id };
  }
  if (q.kind === "open" || q.kind === "color") {
    const hexes = [q.title, ...q.evidence, ...q.options.map((o) => o.detail)].join(" ").match(/#[0-9a-f]{6}/gi) ?? [];
    const hit = e.fixed.colors.find((c) => hexes.some((h) => h.toLowerCase() === c.hex.toLowerCase()));
    // Nennt die Frage zwei Farben (z. B. „Weiß oder Gelb?“), bleibt die Erklärung eine Antwort auf die Frage
    if (hit && new Set(hexes.map((h) => h.toLowerCase())).size === 1) return { kind: "color", id: hit.id };
  }
  return { kind: "question", id: qid };
}
