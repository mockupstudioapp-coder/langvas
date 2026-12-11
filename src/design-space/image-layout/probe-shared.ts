import type { Design } from "@/contract/design";
import type { SlotId } from "@/design-system/skills";
import type { Job } from "@/pipeline/types";
import type { FitResult } from "./compose";
import type { FalPending } from "./fal";
import type { Box } from "./geometry";
import type { Mapping, MotifCheck, PlateCheck } from "./mapping";
import type { ArtDirection } from "./prompt";

/** Typen und Konstanten der Bild-Probe, ohne Server-Abhängigkeiten (auch für die Seite). */

export type RouteId = "A" | "B" | "C";
export const ROUTES: RouteId[] = ["A", "B", "C"];
export const ROUTE_LABEL: Record<RouteId, string> = {
  A: "Text wegmalen (Maske)",
  B: "Ebenen zerlegen",
  C: "SVG mit echtem Text",
};

export const PROBE_STEPS = ["brief", "art", "generate", "map", "plates", "motif", "compose", "cutout", "verify"] as const;
export type ProbeStep = (typeof PROBE_STEPS)[number];
export const STEP_LABEL: Record<ProbeStep, string> = {
  brief: "Briefing lesen und planen",
  art: "Art Direction",
  generate: "Bild und SVG erzeugen",
  map: "Texte vermessen",
  plates: "Hintergrund ohne Text",
  motif: "Kontrast im Motiv",
  compose: "Echte Texte setzen",
  cutout: "Headline-Artwork ausschneiden",
  verify: "Prüfen und Vorschau",
};

/** Ab dieser Ähnlichkeit (0–1) wird die Headline auf die DS-Schrift getauscht. Wird mit der Probe kalibriert. */
export const HEADLINE_SWAP_MIN = 0.45;

export interface ImageRef {
  src: string;
  width: number;
  height: number;
}

/** Bis zu so viele Referenzbilder pro Lauf (wie Anhänge im Chat). */
/**
 * Stand der /probe-Seite. Ein Start von einer älteren, nicht neu geladenen Seite wird
 * abgelehnt, damit sie nicht mit alten Annahmen einen bezahlten Lauf startet.
 */
export const PROBE_CLIENT = 3;

/** briefingId für Läufe, deren Briefing der eigene Text des Nutzers ist. */
export const FREE_BRIEFING = "frei";

export const MAX_REFS = 10;
export const MAX_VARIANTS = 4;

/** Angehängtes Referenzbild (hochgeladen oder über einen Link geholt). */
export interface RefImage extends ImageRef {
  /** Woher es kam: Dateiname oder Link. */
  source?: string;
  /** Gesetzt, wenn das Bild eine Grundvorlage aus dem Design System ist. */
  template?: { name: string; why: string; use: "layout" | "style" | "both" };
}

/** Höchstens so viele Grundvorlagen des Design Systems laufen pro Variante mit. */
export const MAX_TEMPLATES = 3;

export const REF_SRC_RE = /^\/api\/assets\/ref-[\w.-]{1,80}$/;

export interface HeadlineDecision {
  style: "plain" | "decorative" | null;
  score: number | null;
  decision: "text" | "artwork";
  cutout?: string;
  /** Lage des Ausschnitts im Bild (0–1000), damit A und B denselben Ausschnitt teilen. */
  cutoutBox?: Box;
  note?: string;
}

export interface RouteResult {
  status: "pending" | "done" | "failed";
  error?: string;
  original?: ImageRef;
  mapping?: Mapping;
  mask?: string;
  plate?: ImageRef;
  /** Hintergrund als Rasterbild (bei C: das SVG ohne Text gerastert). */
  plateRaster?: string;
  check?: PlateCheck & { diffOutside: number | null; diffInside: number | null };
  fit?: FitResult[];
  missing?: SlotId[];
  /**
   * Kontrast im Motiv: Details, die im Untergrund verschwinden (z. B. Lime-Nasen auf weißen
   * Köpfen). Einmal nachgebessert per Nano Banana /edit in einer Maske um genau diese Stellen.
   */
  motif?: { weak: MotifCheck["weak"]; done: boolean; repaired?: boolean; before?: string; note?: string };
  /** Letzter Schliff vor der Vorschau (Safe Zone, Schriftfarbe für Kontrast). */
  adjusted?: string[];
  headline?: HeadlineDecision;
  design?: Design;
  preview?: string;
  jobId?: string;
  costUsd: number;
  costKnown: boolean;
  ms: number;
}

export interface StepInfo {
  status: "pending" | "running" | "done" | "failed";
  attempts: number;
  startedAt?: number;
  finishedAt?: number;
  error?: string;
}

export interface Probe {
  id: string;
  createdAt: number;
  updatedAt: number;
  briefingId: string;
  title: string;
  briefing: string;
  kitId: string;
  format: "poster-a4";
  provider: "fal" | "mock";
  status: "running" | "done" | "failed";
  steps: Record<ProbeStep, StepInfo>;
  /** Freier Wunsch zum Look („wie Bild 1, nur in unserem Stil“). */
  wish?: string;
  refs?: RefImage[];
  /** Grundvorlagen aus dem Design System (Stand beim Start), hinter den Referenzen des Nutzers. */
  templates?: RefImage[];
  variant?: { index: number; of: number };
  /** Läufe, die zusammen gestartet wurden (Varianten). */
  batchId?: string;
  /** Welche Wege laufen; ohne Angabe alle drei (ältere Läufe). */
  routesWanted?: RouteId[];
  job?: Job;
  base?: Design;
  slots?: Partial<Record<SlotId, string>>;
  art?: ArtDirection;
  prompt?: string;
  svgPrompt?: string;
  image?: ImageRef;
  svg?: { url: string; preview?: ImageRef };
  mapping?: Mapping;
  pending: Record<string, FalPending>;
  routes: Record<RouteId, RouteResult>;
  costUsd: number;
  /** false, solange ein Baustein seinen Preis nicht meldet (Zerlegen, SVG). */
  costComplete: boolean;
  log: string[];
}

