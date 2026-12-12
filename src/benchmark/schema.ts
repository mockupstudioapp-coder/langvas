import { z } from "zod";
import { briefingSchema } from "@/direction/schema";

/**
 * Blindvergleich mit und ohne Langvas. Alles hier ist Benchmark-Infrastruktur:
 * Es liest die Creative Direction nur über die öffentliche MCP-Schnittstelle und
 * schreibt nie ins Markengedächtnis.
 */

export const BENCHMARK_SCHEMA = "langvas.creative-benchmark/v1";

/** Die zwei Bedingungen. Nur „mit“ erhält zusätzlich die Creative Direction. */
export const conditions = ["ohne", "mit"] as const;
export type Condition = (typeof conditions)[number];

const id = z.string().regex(/^[a-z0-9][a-z0-9-]{0,40}$/);
const text = z.string().trim().min(1).max(600);

/** Briefing für den Vergleich. `request` ist ein Briefing der öffentlichen Schnittstelle ohne Marke und Modus. */
export const benchBriefing = z.strictObject({
  id,
  medium: z.string().trim().min(1).max(60).describe("Medium für die Auswertung, mehrere Briefings teilen es."),
  mediumStatus: z.enum(["belegt", "abgeleitet", "unbelegt"]).describe("Ob das Medium in den Quellen der Marke vorkommt."),
  productLanguage: id.optional().describe("Eigenständige Produktsprache innerhalb der Marke."),
  productId: id.optional().describe("Nur wenn ein Portfolio (LANGVAS_BRAND_MAP) die Produktsprache kennt."),
  track: id,
  materials: z.array(id).max(20).default([]).describe("IDs freigegebener Rohmaterialien. Beide Bedingungen erhalten dieselben."),
  request: briefingSchema.omit({ mode: true, brandId: true, productId: true, explore: true }),
  flags: z.array(text).max(12).default([]).describe("Fehlende Profile, Referenzen oder Angaben. Nie erfundene Regeln."),
});
export type BenchBriefing = z.infer<typeof benchBriefing>;

export const briefingFile = z.strictObject({
  brand: id,
  $comment: z.string().optional(),
  briefings: z.array(benchBriefing).min(1).max(50),
});

export const brandManifest = z.strictObject({
  $comment: z.string().optional(),
  brands: z.array(z.strictObject({
    id, name: z.string().min(1).max(80),
    identity: z.enum(["bestätigt", "unbestätigt"]),
    liveAllowed: z.boolean(),
    profile: z.strictObject({ file: z.string().regex(/^[\w-]+\.json$/), status: z.enum(["lokal", "fehlt"]), note: text.optional() }),
    sources: z.array(z.strictObject({ what: text, status: z.enum(["vorhanden", "lokal", "fehlt", "offen"]), note: text.optional() })),
    productLanguages: z.array(z.strictObject({ id, name: z.string(), inProfile: z.boolean(), note: text.optional() })).optional(),
    gaps: z.array(text),
  })),
});
export type BrandEntry = z.infer<typeof brandManifest>["brands"][number];

/** Lokale Freigabeliste je Marke (außerhalb von git): Rohmaterial und zurückgelegte Referenzen. */
export const localBrandFiles = z.strictObject({
  $comment: z.string().optional(),
  materials: z.array(z.strictObject({
    id, file: z.string().regex(/^[^/\\]+\.(png|jpe?g|webp|svg)$/i), kind: z.enum(["logo", "produkt", "foto", "grafik", "schrift", "sonstiges"]),
    note: z.string().max(200).optional(),
  })).max(60).default([]),
  /** Referenzdesigns nur für die Bewertung. Sie gehen in keine Generierung. */
  holdout: z.array(z.strictObject({
    id: z.string().regex(/^[\w.-]{1,120}$/).describe("ID wie im Marken-Modell (Vorbild-ID), damit sie aus der Richtung entfernt werden kann."),
    file: z.string().regex(/^[^/\\]+\.(png|jpe?g|webp)$/i).optional(),
    note: z.string().max(200).optional(),
  })).max(60).default([]),
});
export type LocalBrandFiles = z.infer<typeof localBrandFiles>;

/** Ein Lauf = ein Briefing in einer Bedingung. */
export interface RunRecord {
  schema: typeof BENCHMARK_SCHEMA;
  runId: string;
  briefingId: string;
  brandId: string;
  medium: string;
  mediumStatus: BenchBriefing["mediumStatus"];
  productLanguage?: string;
  condition: Condition;
  executor: { name: string; model: string; modelVersion: string | null; endpoint: string | null; settings: Record<string, unknown>; seed: number | null; seedApplied: boolean };
  prompt: { sha256: string; chars: number; file: string };
  materials: { id: string; sha256: string }[];
  direction?: {
    tool: "get_creative_direction"; schema: string; mode: string; scope: "marke" | "nur-medium";
    reviewContext?: { productId?: string; application?: string; campaign?: string; medium: string };
    brandProfileSha256: string | null; memoryRevision: number; memoryApplied: string[];
    decisions: number; holdoutRemoved: string[]; sha256: string; file: string;
  };
  langvasCommit: string | null;
  status: "ok" | "fehler" | "uebersprungen" | "vorbereitet";
  output?: { file: string; sha256: string; width: number; height: number };
  costUsd: number | null;
  costEstimated: boolean;
  attempts: { at: string; ok: boolean; error?: string; ms: number; costUsd: number | null }[];
  errors: string[];
  notes: string[];
  startedAt: string;
}

/** Bewertung eines Paars. Werte 1–5 je Entwurf; Präferenz A, B oder Gleichstand. */
export const criteria = {
  markentreue: "Markentreue",
  qualitaet: "Gestalterische Qualität",
  eigenstaendigkeit: "Eigenständigkeit",
  medium: "Eignung fürs Medium",
} as const;
export type Criterion = keyof typeof criteria;
const score = z.number().int().min(1).max(5);
const scores = z.strictObject({ markentreue: score, qualitaet: score, eigenstaendigkeit: score, medium: score });

export const rating = z.strictObject({
  pairId: z.string().regex(/^[a-z0-9]{6,16}$/),
  rater: z.string().trim().min(1).max(40),
  A: scores, B: scores,
  preference: z.enum(["A", "B", "gleich"]),
  reason: z.string().trim().min(3).max(500),
  at: z.string().max(40).optional(),
});
export type Rating = z.infer<typeof rating>;
export const ratingFile = z.strictObject({
  schema: z.literal(BENCHMARK_SCHEMA), round: z.string().max(60), rater: z.string().trim().min(1).max(40),
  simulated: z.boolean().default(false), ratings: z.array(rating).max(500),
});
export type RatingFile = z.infer<typeof ratingFile>;

/** Geheime Zuordnung, getrennt von den Bewertungsunterlagen. */
export interface PairKey { pairId: string; briefingId: string; brandId: string; medium: string; A: string; B: string; conditionA: Condition; conditionB: Condition }
