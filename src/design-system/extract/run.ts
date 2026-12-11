import type { BrandEssence } from "@/contract/brand-essence";
import { toDataUrl } from "@/design-space/image-layout/pixels";
import { FalLlm, type LlmProvider } from "@/pipeline/providers";
import type { Store } from "@/storage/store";
import { aggregate } from "./aggregate";
import { buildQuestions, type DsQuestion } from "./decide";
import { buildEssence } from "./essence";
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
  const out = buildEssence({ id: r.id, measure: r.measure, brand: r.brand, uploads: r.input.uploads, look: r.look, texts: r.texts, checks: r.checks, questions: r.questions });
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
