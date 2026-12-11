import type { BrandEssence } from "@/contract/brand-essence";
import type { DsTarget } from "./feedback";

/**
 * Probefahrt (Figma N5): drei Pflicht-Entwürfe mit dem frischen Design System. Jeder wird
 * bewertet („Passt“ oder „Nachschärfen“ mit Gründen). Gründe gehen als Erklärung der Marke
 * ins Modell (Gewichte und Notizen), so lernt das System aus Entscheidungen statt aus Regeln.
 */

export const REASONS = [
  { id: "colors", label: "Farben" },
  { id: "title", label: "Schrift und Titel" },
  { id: "images", label: "Bildwelt" },
  { id: "voice", label: "Ton und Text" },
  { id: "logo", label: "Logo" },
  { id: "amount", label: "Zu voll oder zu leer" },
] as const;
export type ReasonId = (typeof REASONS)[number]["id"];

export interface DriveBriefing {
  id: string;
  label: string;
  text: string;
}

export interface DriveRating {
  verdict: "fits" | "sharpen";
  reasons: ReasonId[];
  text?: string;
  /** Erklärungen, die daraus ins Modell gingen (Rückgängig über die Korrektur). */
  correctionIds: string[];
  learned: string[];
  at: string;
}

export interface DriveState {
  briefings: DriveBriefing[];
  /** Läufe der Bild-Pipeline, Reihenfolge wie briefings. */
  probes: (string | null)[];
  ratings: Record<string, DriveRating>;
  publishedAt?: string;
}

/** Drei typische Anlässe, aus dem Modell abgeleitet. Kostet nichts und lässt sich vor dem Start ändern. */
export function suggestBriefings(e: BrandEssence): DriveBriefing[] {
  const name = e.name;
  const english = e.voice.address === "you";
  const world = [...e.imageWorlds].sort((a, b) => order(a.weight) - order(b.weight))[0];
  const product = world?.kind === "product" ? world.name : english ? "our bestseller" : "unser Bestseller";
  if (english)
    return [
      { id: "event", label: "Event", text: `A4 poster for a ${name} pop-up tasting on Saturday, 13 June, 12 to 6 pm, at the Markthalle in Berlin. Free samples, bring your friends.` },
      { id: "product", label: "Produkt", text: `A4 poster introducing a new limited flavour from ${name} (${product}). Available from next week in stores and online.` },
      { id: "news", label: "Ankündigung", text: `A4 poster: ${name} is looking for people who love the brand. Join the community, more at the website.` },
    ];
  return [
    { id: "event", label: "Event", text: `A4-Plakat für einen ${name}-Stand am Samstag, 13. Juni, 12 bis 18 Uhr, in der Markthalle Berlin. Gratis probieren, Freunde mitbringen.` },
    { id: "product", label: "Produkt", text: `A4-Plakat: ${name} stellt etwas Neues vor (${product}). Ab nächster Woche erhältlich.` },
    { id: "news", label: "Ankündigung", text: `A4-Plakat: ${name} sucht Menschen, die mitmachen wollen. Mehr auf der Website.` },
  ];
}

function order(w: string) {
  return ["always", "mostly", "sometimes", "rarely", "never"].indexOf(w);
}

export function newDrive(e: BrandEssence): DriveState {
  return { briefings: suggestBriefings(e), probes: [null, null, null], ratings: {} };
}

export const ratedCount = (d: DriveState) => d.briefings.filter((b) => d.ratings[b.id]).length;

/** Woran die Erklärung im Modell hängt: Titel und Ton haben eigene Felder, der Rest geht als allgemeine Notiz. */
export function reasonTarget(r: ReasonId): DsTarget {
  if (r === "title") return { kind: "title" };
  if (r === "voice") return { kind: "voice" };
  return { kind: "general", about: REASONS.find((x) => x.id === r)!.label };
}

/** Der Satz, den das Modell bekommt: was der Mensch am Entwurf nachschärfen will. */
export function sharpenText(b: DriveBriefing, reasons: ReasonId[], text: string | undefined, reason: ReasonId): string {
  const others = reasons.filter((r) => r !== reason).map((r) => REASONS.find((x) => x.id === r)!.label);
  return [
    `Beim Probe-Entwurf „${b.label}“ (${b.text.slice(0, 120)}) passt ${REASONS.find((x) => x.id === reason)!.label} noch nicht.`,
    text?.trim() ? `Erklärung der Marke: ${text.trim()}` : "Ohne weitere Erklärung.",
    others.length ? `Außerdem genannt: ${others.join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

