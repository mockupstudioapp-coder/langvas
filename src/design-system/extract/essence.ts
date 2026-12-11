import { BrandEssenceSchema, checkEssence, type BrandEssence, type Provenance, type Weight } from "@/contract/brand-essence";
import { contrast } from "./aggregate";
import type { DsQuestion } from "./decide";
import { applyCorrections, type DsCorrection } from "./feedback";
import type { LookOut, QuoteCheck, TextsOut } from "./read";
import type { DsImage, DsLogo, MeasuredBrand, SiteMeasure } from "./types";

/**
 * Baut aus Messung, Lesen und Antworten das Marken-Modell (contract/brand-essence.ts).
 * Feste Werte kommen nur aus der Messung, alles andere ist gewichtet und trägt seine
 * Herkunft. Antworten aus N3 überschreiben die Empfehlung.
 */

export interface EssenceInput {
  id: string;
  measure: SiteMeasure;
  brand: MeasuredBrand;
  uploads: DsImage[];
  exemplars?: BrandEssence["exemplars"];
  look: LookOut | null;
  texts: TextsOut | null;
  checks: QuoteCheck | null;
  questions: DsQuestion[];
  corrections?: DsCorrection[];
}

const choice = (qs: DsQuestion[], id: string) => {
  const q = qs.find((x) => x.id === id);
  return q ? (q.answer ?? q.recommended) : null;
};

export function buildEssence(input: EssenceInput): { essence: BrandEssence | null; errors: string[] } {
  const { measure, brand, look, texts, checks, questions } = input;
  const host = new URL(measure.finalUrl || measure.url).hostname.replace(/^www\./, "");
  const measured = (note?: string, verifiableFrom: Provenance["verifiableFrom"] = ["website"]): Provenance => ({ source: `${host}, gemessen`, method: "measured", confidence: "high", verifiableFrom, ...(note ? { note } : {}) });
  const seen = (confidence: Provenance["confidence"] = "medium"): Provenance => ({ source: `${host}, Bilder und Bildschirmfoto`, method: "inferred", confidence, verifiableFrom: ["website", "images"] });
  const read = (quote: string, ok: boolean, rawSource: string, confidence: Provenance["confidence"]): Provenance => {
    // Das Modell zitiert die Quellen so, wie sie im Prompt stehen („Quelle 2: About us …“)
    const source = rawSource.replace(/^\s*Quelle\s*\d+\s*[:·–-]\s*/i, "").trim() || rawSource;
    return ok ? { source, method: "read", confidence, quote, verifiableFrom: ["website"] } : { source, method: "inferred", confidence: "low", ...(quote ? { quote } : {}), verifiableFrom: ["website"], note: "Zitat nicht wörtlich im Text gefunden" };
  };

  // Farben: Antworten auf Farb-Fragen anwenden
  let colors = brand.colors;
  for (const q of questions.filter((x) => x.kind === "color")) {
    const pick = q.answer ?? q.recommended;
    if (pick === "both" || pick === "explained") continue;
    const drop = q.options.find((o) => o.id !== pick && o.id !== "both")?.id;
    colors = colors.filter((c) => c.id !== drop);
  }
  const nameOf = (hex: string) => look?.colorNames.find((c) => c.hex.toLowerCase() === hex.toLowerCase())?.name?.trim();
  const fixedColors = colors.map((c) => ({
    id: c.id,
    name: nameOf(c.hex) || c.name,
    hex: c.hex,
    screenOnly: true,
    origin: measured("Nur Bildschirmwert, kein Druckaufbau bekannt"),
  }));
  const ids = new Set(fixedColors.map((c) => c.id));

  const shareWeight = (x: number): Weight => (x >= 0.4 ? "always" : x >= 0.1 ? "mostly" : x >= 0.02 ? "sometimes" : "rarely");
  const uses = colors.map((c) => ({
    color: c.id,
    role: c.roles.join(", "),
    share: c.share,
    uses: c.roles.map((r) => ({
      as: r,
      weight: r === "Seitenhintergrund" || r === "Fläche" ? shareWeight(c.surface) : r === "Fließtext" || r === "Text" ? shareWeight(c.text) : c.buttons >= 2 || c.headings >= 2 ? "mostly" : ("sometimes" as Weight),
    })),
    origin: measured(),
  }));

  const pairings: BrandEssence["color"]["pairings"] = brand.pairings
    .filter((p) => ids.has(p.bg) && ids.has(p.fg))
    .map((p) => ({ background: p.bg, foreground: p.fg, weight: (p.share >= 0.2 ? "mostly" : p.share >= 0.05 ? "sometimes" : "rarely") as Weight, origin: measured() }));
  const idForHex = (hex: string) => colors.find((c) => c.hex.toLowerCase() === hex.toLowerCase())?.id;
  for (const n of texts?.pairingsNever ?? []) {
    const bg = idForHex(n.background), fg = idForHex(n.foreground);
    if (!bg || !fg || bg === fg || pairings.some((p) => p.background === bg && p.foreground === fg)) continue;
    pairings.push({ background: bg, foreground: fg, weight: "never", why: n.why, origin: { source: `${host}, abgeleitet`, method: "inferred", confidence: "medium", verifiableFrom: ["website"] } });
  }
  // Wenig Kontrast und nie gesehen: als „nie“ vorschlagen, sofern das Modell es nicht schon tat
  for (const bg of fixedColors) for (const fg of fixedColors) {
    if (bg.id === fg.id || pairings.some((p) => p.background === bg.id && p.foreground === fg.id)) continue;
    if (contrast(bg.hex, fg.hex) < 1.6 && pairings.filter((p) => p.weight === "never").length < 4) {
      pairings.push({ background: bg.id, foreground: fg.id, weight: "never", why: "zu wenig Kontrast", origin: { source: `${host}, Kontrast berechnet`, method: "measured", confidence: "medium", verifiableFrom: ["website"] } });
    }
  }

  // Schriften
  const fontQ = choice(questions, "font");
  const fonts = brand.fonts.map((f, i) => ({ id: `font-${i + 1}`, family: f.family, role: f.role, weights: f.weights, origin: measured(f.loaded ? (f.alias ? `Auf der Website als „${f.alias}“ eingebunden` : undefined) : fontQ === "own" ? "Laut Marke nur Ersatzschrift, eigene Schrift fehlt noch" : "Keine Webfont geladen") }));

  // Logos
  const logoPick = choice(questions, "logo");
  const lookIdx = look?.logo.index;
  const ordered: DsLogo[] = [...input.measure.logos];
  const mainId = logoPick ?? (lookIdx !== null && lookIdx !== undefined ? ordered[lookIdx]?.id : ordered[0]?.id);
  ordered.sort((a, b) => (a.id === mainId ? -1 : b.id === mainId ? 1 : 0));
  const uploadLogos = input.uploads.filter((u) => /logo/i.test(u.origin));
  const logos = [
    ...uploadLogos.map((u, i) => ({ id: `upload-logo-${i}`, name: u.origin, src: u.src, origin: { source: "Upload", method: "confirmed" as const, confidence: "high" as const, verifiableFrom: ["logos" as const] } })),
    ...ordered.map((l, i) => ({ id: `logo-${i}`, name: i === 0 && !uploadLogos.length ? "Hauptlogo" : `Logo ${i + 1}`, src: l.src, note: l.onColor ? `auf der Website auf ${l.onColor}` : undefined, origin: measured(l.kind === "svg" ? "Vektor aus der Website" : "Bilddatei aus der Website", ["website", "logos"]) })),
  ];

  // Titelbau
  const t = brand.title;
  const tw = (x: number): Weight => (x >= 0.8 ? "always" : x >= 0.5 ? "mostly" : x >= 0.2 ? "sometimes" : x > 0 ? "rarely" : "never");
  const title: BrandEssence["title"] = {
    font: { family: t?.family ?? fonts[0]?.family ?? "unbekannt", weight: t?.weight ?? 400 },
    size: look?.title.size || (t ? `H1 ${t.sizePx}px bei ${t.bodyPx}px Fließtext` : "unbekannt"),
    treatment: {
      pure: t ? tw(1 - Math.max(t.treatments.onSurface, t.treatments.shadow, t.treatments.outline, t.treatments.gradient)) : "mostly",
      onSurface: t ? tw(t.treatments.onSurface) : "rarely",
      decoration: look?.title.decoration ?? "rarely",
      shadow: t ? tw(t.treatments.shadow) : "rarely",
      outline: t ? tw(t.treatments.outline) : "rarely",
      gradient: t ? tw(t.treatments.gradient) : "rarely",
    },
    accent: { how: look?.title.accentHow || t?.accentSample?.how || "keine Hervorhebung", weight: look?.title.accentWeight ?? (t ? tw(t.treatments.accentWord) : "rarely") },
    setting: { case: t?.case ?? "sentence", leading: t?.leading ?? "normal", align: t?.align ?? "left" },
    ...(look?.title.wording ? { wording: look.title.wording } : {}),
    origin: measured(t ? `${t.count} Überschriften gemessen` : "keine Überschriften gefunden"),
  };

  // Bildwelten und Elemente
  const allImages = [...input.measure.images, ...input.uploads.filter((u) => !/logo/i.test(u.origin))];
  const imageWorlds: BrandEssence["imageWorlds"] = (look?.imageWorlds ?? []).map((w, i) => ({
    id: `welt-${i + 1}`,
    name: w.name,
    kind: w.kind,
    weight: w.weight,
    look: w.look,
    when: w.when.length ? w.when : ["Website"],
    never: w.never,
    prompt: w.prompt,
    origin: { ...seen(), note: w.images.map((k) => allImages[k]?.src).filter(Boolean).join(" ") || undefined },
  }));
  if (!imageWorlds.length) imageWorlds.push({ id: "welt-1", name: "Noch offen", kind: "photo", weight: "sometimes", look: "Keine Bilder gefunden", when: ["Website"], never: [], origin: seen("low") });
  const elements: BrandEssence["elements"] = (look?.elements ?? []).map((e, i) => ({ id: `element-${i + 1}`, name: e.name, kind: e.kind, description: e.description, weight: e.weight, asset: null, origin: seen() }));

  // Haltung und Prinzipien
  const stanceQ = choice(questions, "stance");
  const stance: BrandEssence["stance"] =
    texts?.stance && stanceQ !== "none"
      ? {
          statement: texts.stance.statement,
          meaning: texts.stance.meaning,
          feels: texts.stance.feels,
          neverFeels: texts.stance.neverFeels,
          origin: questions.find((q) => q.id === "stance")?.answer === "yes" ? { source: "Bestätigt in der Einrichtung", method: "confirmed", confidence: "high", quote: texts.stance.quote || undefined, verifiableFrom: ["person"] } : read(texts.stance.quote, !!checks?.stance, texts.stance.source, texts.stance.confidence),
        }
      : null;
  const principles: BrandEssence["principles"] = (texts?.principles ?? [])
    .filter((p) => p.visibleAs.length > 0)
    .map((p, i) => ({ id: `prinzip-${i + 1}`, name: p.name, visibleAs: p.visibleAs, why: p.why, weight: p.weight, origin: read(p.quote, !!checks?.principles[i], host, p.confidence) }));

  const voice: BrandEssence["voice"] = texts
    ? { address: shortAddress(texts.voice.address), tone: texts.voice.tone, toneNot: texts.voice.toneNot, ...(texts.voice.houseMove ? { houseMove: texts.voice.houseMove } : {}), ...(texts.voice.signoff ? { signoff: texts.voice.signoff } : {}), origin: read(texts.voice.sample, !!texts.voice.sample && texts.voice.sample.length >= 12, host, "medium") }
    : { address: "offen", tone: [], toneNot: [], origin: seen("low") };

  const media: BrandEssence["media"] = [
    { id: "web", status: "source", differences: [], origin: measured() },
    { id: "social", status: "derived", differences: ["Aus Website abgeleitet, bis echte Posts als Vorbild kommen"], origin: seen("low") },
    { id: "print", status: "derived", differences: ["Keine Druckfarben bekannt: Bildschirmwerte werden umgerechnet"], origin: seen("low") },
    { id: "email", status: "derived", differences: ["Aus Website abgeleitet"], origin: seen("low") },
    { id: "presentation", status: "derived", differences: [], origin: seen("low") },
    { id: "product", status: "missing", differences: [], origin: seen("low") },
  ];

  const openQuestions = questions
    .filter((q) => !q.answer)
    .map((q) => ({ id: q.id, question: q.title, evidence: q.evidence.length ? q.evidence : ["—"], options: q.options.map((o) => o.label), defaultChoice: q.options.find((o) => o.id === q.recommended)?.label ?? q.options[0].label, origin: seen("low") }));

  const draft = {
    id: input.id,
    name: brand.name,
    version: "0.1-entwurf",
    stance,
    principles,
    fixed: { colors: fixedColors, fonts, logos },
    color: { uses, pairings },
    title,
    imageWorlds,
    elements,
    voice,
    media,
    exemplars: input.exemplars ?? [],
    subBrands: [],
    openQuestions,
    notCovered: [...new Set([...(texts?.notCovered ?? []), "Druckfarben (CMYK, Pantone): auf einer Website nicht messbar"])],
  };
  const parsed = BrandEssenceSchema.safeParse(draft);
  if (!parsed.success) return { essence: null, errors: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) };
  const corrected = BrandEssenceSchema.safeParse(applyCorrections(parsed.data, input.corrections ?? []));
  if (!corrected.success) return { essence: parsed.data, errors: corrected.error.issues.map((i) => `Korrektur: ${i.path.join(".")}: ${i.message}`) };
  return { essence: corrected.data, errors: checkEssence(corrected.data) };
}

/** Anrede als ein Wort. Modelle schreiben hier manchmal einen ganzen Satz. */
export function shortAddress(a: string): string {
  const t = a.trim();
  if (t.length <= 8) return t || "offen";
  const m = t.match(/[„"(]?\b(du|Sie|ihr|you)\b/);
  if (m) return m[1];
  if (/\bduzen|\bgeduzt/i.test(t)) return "du";
  if (/\bsiezen|\bgesiezt/i.test(t)) return "Sie";
  return "gemischt";
}
