import { z } from "zod";
import type { Design } from "@/contract/design";
import type { JudgeResult } from "@/design-system/judge/rubric";
import type { LintIssue } from "@/design-system/lint/lint";
import type { BriefingDocument, FactSources } from "@/design-space/briefing/sources";

export const FormatIdSchema = z.enum(["poster-a4", "story-9x16"]);

/** Router: Anlass, Sprache, Formate und Fakten aus dem Briefing (wörtlich). */
export const RouteSchema = z.object({
  occasion: z.string().describe("Anlass in 1–3 Wörtern, z. B. Weihnachtsmarkt"),
  language: z.enum(["de", "en"]),
  formats: z.array(FormatIdSchema).min(1).describe("Gewünschte Formate; ohne Angabe beide"),
  facts: z.object({
    date: z.string().nullable().describe("Datum + Uhrzeit, kurz formatiert, z. B. 'Do, 17. Dezember · ab 16 Uhr'. Nur was im Briefing steht; fehlt es, null (nie das Wort null als Text)."),
    place: z.string().nullable().describe("Ort wie im Briefing; fehlt er, null"),
    deadline: z.string().nullable().describe("Anmeldefrist wie im Briefing, sonst null"),
    contact: z.string().nullable().describe("Kontakt wie im Briefing, sonst null"),
  }),
  wishes: z.array(z.string()).describe("Gestaltungswünsche aus dem Briefing (Farben, Motive, Maskottchen ...)"),
  paper: z.enum(["A4", "A3", "A2"]).nullable().describe("Papiergröße fürs Plakat, wenn das Briefing sie nennt (z. B. 'A3'), sonst null"),
});
export type Route = z.infer<typeof RouteSchema> & {
  /** Woher jeder Fakt stammt (von Langvas nachgeprüft, nicht von der KI behauptet). */
  sources?: FactSources;
};

/** Planner: Inhalte und Entscheidungen. Fakten setzt die Pipeline selbst. */
export const PlanSchema = z.object({
  title: z.string().describe("Arbeitstitel, z. B. 'Einladung Weihnachtsmarkt'"),
  slots: z.object({
    eyebrow: z.string().describe("Absender, kurz, wird in Versalien gesetzt"),
    headline: z.string().describe("1–2 Wörter, Trennstellen mit | markieren"),
    program: z.string().nullable().describe("3–4 Programmpunkte mit · getrennt, nur aus dem Briefing; sonst null"),
    ctaText: z.string().nullable().describe("Handlungsaufforderung OHNE Frist, z. B. 'Jetzt anmelden'; null wenn keine Anmeldung"),
  }),
  background: z.enum(["primary", "navy"]),
  visual: z.object({
    kind: z.enum(["shape", "asset", "generate"]),
    assetId: z.string().nullable().describe("Id eines FREIGEGEBENEN Assets aus dem Design System"),
    prompt: z.string().nullable().describe("Bildbeschreibung, falls kind=generate"),
  }),
  rationale: z.string().describe("2–3 Sätze: warum diese Entscheidungen, mit Bezug auf die Beispiele"),
  declinedWishes: z.array(z.string()).describe("Wünsche aus dem Briefing, die gegen das Design System verstoßen, mit Grund"),
});
export type Plan = z.infer<typeof PlanSchema>;

export const JudgeOutputSchema = z.object({
  scores: z.array(z.object({ criterion: z.string(), score: z.number().int().min(1).max(5), reason: z.string() })),
  suggestions: z.array(z.string()),
});

export const STEPS = ["route", "plan", "visual", "compose", "check", "judge", "repair"] as const;
export type StepName = (typeof STEPS)[number];

export interface StepState {
  status: "pending" | "running" | "done" | "failed";
  attempts: number;
  startedAt?: number;
  finishedAt?: number;
  error?: string;
  output?: unknown;
}

export interface VisualResult {
  kind: "shape" | "image";
  src: string | null;
  assetRef: string | null;
  note: string | null;
}

export interface CheckResult {
  design: Design;
  issues: LintIssue[];
  rounds: number;
  fixesApplied: string[];
}

/** Eine Reparaturrunde: Judge-Vorschläge → Änderungen pro Ebene → Prüfung → neue Bewertung. */
export interface RepairRound {
  round: number;
  instruction: string;
  summary: string;
  applied: number;
  declined: string[];
  autoFixes: number;
  scoreBefore: number;
  scoreAfter: number | null;
  kept: boolean;
}

export interface RepairOutput {
  rounds: RepairRound[];
  done: boolean;
  /** Beste Fassung bisher (null = die erste Fassung ist die beste). */
  best: { design: Design; issues: LintIssue[]; judge: JudgeResult; round: number } | null;
  stopReason: string;
}

/** Verbrauch echter Modelle (nur mit FAL_KEY). Kosten nur, wenn der Anbieter sie meldet. */
export interface Usage {
  llmCalls: number;
  promptTokens: number;
  completionTokens: number;
  costUsd: number | null;
  images: number;
}

export interface Job {
  id: string;
  createdAt: number;
  /** Neu erzeugt (z. B. Probe „Neu zusammensetzen“ unter derselben ID): Editor lädt dann diese Fassung. */
  updatedAt?: number;
  briefing: string;
  /** Angehängtes Briefing-Dokument (nur Text). */
  document?: BriefingDocument;
  kitId: string;
  /** Erzwungene Formate (z. B. aus dem Testset), sonst entscheidet der Router. */
  formats?: z.infer<typeof FormatIdSchema>[];
  /** Bild-Weg: fehlende Fakten (Datum, Ort) sind erlaubt; gefragt wird vorher im Chat. */
  allowMissingFacts?: boolean;
  status: "queued" | "running" | "done" | "needs_review" | "failed";
  provider: string;
  steps: Record<StepName, StepState>;
  result?: {
    design: Design;
    issues: LintIssue[];
    judge: JudgeResult | null;
    /** Bewertung der ersten Fassung, falls eine Reparatur sie verbessert hat (für die Kalibrierung). */
    firstJudge?: JudgeResult | null;
    repairs?: number;
  };
  usage?: Usage;
  log: string[];
}
