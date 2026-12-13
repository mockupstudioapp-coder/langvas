import { recallImages, type Recall } from "./recall";
import type { CreativeDirection as Core } from "@/headless/creative";
import { DirectionError } from "@/headless/memory";
import { applicableLearnings, brandDecisions, mentions, selectReferences } from "./brand";
import { goalLabels, reviewBriefing } from "./briefing";
import type { Family } from "./modules";
import { relevantDimensions, universalDecisions } from "./principles";
import { briefingSchema, DIRECTION_SCHEMA, dimensions, type Briefing, type Decision, type Dimension, type Strength } from "./schema";

const strengthRank: Record<Strength, number> = { fixed: 0, strong: 1, lean: 2, open: 3, option: 4, avoid: 5 };
const dimensionOrder = Object.keys(dimensions) as Dimension[];
// Explore öffnet diese Dimensionen, nie feste Werte oder Signaturen.
const explorable: Dimension[] = ["composition", "imagery", "hierarchy", "graphic-elements", "typography", "color", "motion", "space"];

function exploreDimensions(b: Briefing, decisions: Decision[], relevant: Set<Dimension>) {
  if (b.explore) return b.explore.dimensions;
  const evidence = (d: Dimension) => decisions.filter(x => x.dimension === d && x.layer !== "universal" && x.strength !== "fixed").length;
  return explorable.filter(d => relevant.has(d))
    .sort((a, z) => evidence(a) - evidence(z) || explorable.indexOf(a) - explorable.indexOf(z)).slice(0, 2);
}

export async function composeDirection(core: Core, raw: unknown, options: { allReferences?: boolean } = {}) {
  const b = briefingSchema.parse(raw);
  const review = reviewBriefing(b);
  const { medium, goal } = review;
  const families = [...new Set(review.modules.flatMap(m => (m.family ? [m.family] : [])))] as Family[];
  const relevant = relevantDimensions(medium.traits);
  const decisions: Decision[] = [...universalDecisions(medium.traits, goal)];

  for (const m of review.modules) {
    for (const [i, c] of m.considerations.entries()) decisions.push({ id: "md-" + m.id + "-" + (i + 1), dimension: c.dimension,
      statement: c.statement, rationale: c.why, layer: "medium", strength: "lean", confidence: "high", evidence: [{ kind: "module", ref: m.id }] });
    for (const [i, p] of m.production.entries()) decisions.push({ id: "pd-" + m.id + "-" + (i + 1), dimension: "production",
      statement: p, rationale: "Typische Produktionsbedingung für " + m.label + ". Mit dem Auftrag abgleichen.", layer: "production",
      strength: "lean", confidence: "medium", evidence: [{ kind: "module", ref: m.id }] });
  }
  for (const [i, c] of b.constraints.entries()) decisions.push({ id: "pb-" + (i + 1), dimension: c.kind === "accessibility" ? "accessibility" : "production",
    statement: c.statement, rationale: "Vorgabe aus dem Briefing.", layer: "production", strength: "fixed", confidence: "high",
    evidence: [{ kind: "briefing", ref: "constraints." + i }] });
  const f = b.deliverable.format;
  if (f && (f.width || f.aspectRatio || f.durationSeconds || f.pages)) decisions.push({ id: "pb-format", dimension: "production", layer: "production",
    strength: "fixed", confidence: "high", rationale: "Format aus dem Briefing.", evidence: [{ kind: "briefing", ref: "deliverable.format" }],
    statement: [f.name, f.width && f.height && f.width + " × " + f.height + " " + (f.unit ?? ""), f.aspectRatio && "Seitenverhältnis " + f.aspectRatio,
      f.durationSeconds && f.durationSeconds + " Sekunden", f.pages && f.pages + " Seiten", f.variants?.length && "auch als " + f.variants.join(", ")].filter(Boolean).join(", ") + "." });

  let brand: { id: string; productId?: string; name: string; palette: unknown[]; colorContexts?: import("@/contract/brand-kit").BrandKit["colorContexts"]; fonts: { display: string; body: string } } | null = null;
  let references: ReturnType<typeof selectReferences> = [];
  let memory = { revision: 0, applied: [] as string[], skipped: [] as { id: string; why: string }[] };
  let notApplied: { ref: string; why: string }[] = [];
  let explored: Dimension[] = [];
  let visualMemory: Recall[]=[];
  let nearest;
  const assumptions = [...review.assumptions];

  if (b.mode !== "free") {
    let brandId = b.brandId;
    if (!brandId) {
      const route = core.identities.resolve(b.brief, b.productId);
      if (!route.brandId) throw new DirectionError("Marke offen. brandId angeben, mit resolve_brand_identity klären oder ausdrücklich mode free wählen.");
      brandId = route.brandId;
      assumptions.push({ field: "brandId", value: brandId, why: "Aus der Produktstruktur zum Briefing ermittelt.", confidence: "medium" });
    }
    const productId = core.identities.check({ brandId, productId: b.productId, brief: b.brief });
    const kit = await core.brand(brandId);
    const essence = (await core.catalog.essence?.(brandId)) ?? null;
    const { entries, revision } = await core.memory.load(brandId);
    const learned = applicableLearnings([...entries.values()], brandId, { ...b, productId }, medium, families);
    const own = brandDecisions({ kit, essence, briefing: b, medium, families, learnings: learned.matched.filter(e => !e.visual && !e.learning && !e.review) });
    decisions.push(...learned.applied, ...own.decisions);
    notApplied = own.notApplied;
    nearest = own.nearest;
    for (const q of own.brandQuestions) assumptions.push({ field: "brand", value: q.assumedMeanwhile, why: "Offene Frage der Marke: " + q.question, confidence: "low" });
    const text = [b.brief, b.context?.application, b.context?.occasion, b.context?.environment].filter(Boolean).join(" ");
    if (b.mode === "explore") explored = exploreDimensions(b, decisions, relevant);
    references = selectReferences(kit, families, text, b.context?.application, explored);
    visualMemory = recallImages(learned.matched.filter(e=>!e.visual?.sourceScope || mentions(e.visual.sourceScope,text)), b);
    // Only the default presentation has a shortlist. Grants and scope are
    // resolved above for both direct access and subsequent model requests.
    if (!options.allReferences) {
      references = references.slice(0, 3);
      visualMemory = visualMemory.slice(0, 2);
    }
    memory = { revision, applied: learned.applied.map(d => d.evidence[0].ref), skipped: learned.skipped };
    brand = { id: kit.id, ...(productId ? { productId } : {}), name: kit.name, palette: own.palette, ...(kit.colorContexts ? {colorContexts:kit.colorContexts} : {}), fonts: { display: kit.fonts.display.family, body: kit.fonts.body.family } };
  } else {
    decisions.push({ id: "f-free", dimension: "philosophy", layer: "freedom", strength: "open", confidence: "high",
      statement: "Keine Markenvorgaben. Eine eigene visuelle Sprache aus Briefing, Zielgruppe und Medium entwickeln.",
      rationale: "Modus free wurde ausdrücklich gewählt. Markenwissen, Vorbilder und Gedächtnis wurden nicht gelesen.", evidence: [{ kind: "mode", ref: "free" }] });
  }

  if (b.mode === "explore") {
    for (const d of decisions) {
      if (!explored.includes(d.dimension) || d.layer !== "brand" || d.strength === "fixed" || d.strength === "avoid" || d.significance === "signature") continue;
      d.latitude = "Bewusst neu interpretieren. Ausgangspunkt: " + d.statement;
      d.strength = "open";
    }
    for (const dim of explored) decisions.push({ id: "f-explore-" + dim, dimension: dim, layer: "freedom", strength: "open", confidence: "high",
      statement: dimensions[dim] + " bewusst neu interpretieren und an den Rand der Marke gehen.",
      rationale: b.explore ? "Im Briefing zur Erkundung gewählt." : "Dimension mit der dünnsten Markenbelegung. Feste Werte und Signaturen bleiben Anker.",
      evidence: [{ kind: "mode", ref: "explore" }] });
  }

  const kept = decisions.filter(d => relevant.has(d.dimension) || d.layer === "production" || d.layer === "brand" || d.layer === "context");
  kept.sort((a, z) => dimensionOrder.indexOf(a.dimension) - dimensionOrder.indexOf(z.dimension) || strengthRank[a.strength] - strengthRank[z.strength]);

  // Anker: was die Marke trägt. Farbwerte und Schriften stehen ohnehin fest in den Entscheidungen.
  const anchors = kept.filter(d => d.strength !== "avoid" && (d.significance === "signature" || (d.layer === "context" && d.strength === "strong")));
  const avoid = kept.filter(d => d.strength === "avoid");
  const leadsWithProduct = kept.some(d => d.dimension === "product" && d.layer !== "universal" && d.strength !== "avoid");
  const firstImpression = b.objective?.keyMessage ?? b.objective?.action ?? (leadsWithProduct ? "Das Produkt und seine Erkennungsmerkmale"
    : goal === "conversion" ? "Der Nutzen und die nächste Handlung"
    : medium.traits.attention === "read" ? "Ein Titel, der zum Lesen einlädt"
    : medium.traits.space !== "flat" ? "Eine Form oder Atmosphäre, die aus der Ferne wirkt"
    : "Ein einziges starkes Bild oder Wort");
  const stance = kept.find(d => d.id === "b-stance" || d.id === "b-essence");

  const evaluation = [
    { criterion: "Ziel: Wird " + goalLabels[goal] + " erreicht?", how: b.objective?.success ?? "Mit drei Personen aus der Zielgruppe prüfen, was sie wiedergeben.", from: "objective" },
    ...kept.flatMap(d => d.review ? [{ criterion:d.review.check, how:d.statement, from:d.id }] : []),
    ...review.modules.flatMap(m => m.evaluation.map(c => ({ criterion: c, how: "Am Entwurf im Zielmedium prüfen.", from: "module:" + m.id }))),
    ...(medium.traits.attention === "glance" ? [{ criterion: "Kann jemand nach drei Sekunden die Kernaussage wiedergeben?", how: "Kurz zeigen, abdecken, nachfragen.", from: "trait:attention" }] : []),
    ...(brand ? [
      { criterion: "Würde man den Entwurf ohne Logo " + brand.name + " zuordnen? Woran?", how: "Logo abdecken und Personen fragen.", from: "brand" },
      { criterion: "Stimmen die verwendeten Farben, Schriften und Originale mit dem gewählten Markenkontext überein?", how: "Werte im Werkzeug prüfen.", from: "brand:fixed" },
    ] : []),
    ...(anchors.some(a => a.significance === "signature") ? [{ criterion: "Welche Merkmale tragen die Wiedererkennung?", how: "Mit passenden Vorbildern vergleichen.", from: "brand:signature" }] : []),
    ...(avoid.length ? [{ criterion: "Kommt nichts aus der Vermeiden-Liste vor?", how: "Entwurf gegen die Liste prüfen.", from: "brand:avoid" }] : []),
    ...(b.mode === "explore" ? [{ criterion: "Was genau wurde neu interpretiert, und bleibt die Marke über die Anker erkennbar?", how: "Getrennt bewerten: Markentreue und gestalterische Qualität.", from: "mode:explore" }] : []),
    ...((b.content?.mandatory.length ?? 0) ? [{ criterion: "Sind alle Pflichtinhalte vollständig und unverändert enthalten?", how: "Mit dem Briefing abgleichen.", from: "content" }] : []),
  ];

  return {
    schema: DIRECTION_SCHEMA,
    mode: b.mode,
    experimental: b.mode === "explore",
    brand,
    briefing: { given: b, assumptions },
    medium: { ...medium, ...(nearest ? { nearestEvidence: nearest } : {}) },
    intent: {
      goal, goalLabel: goalLabels[goal],
      keyMessage: b.objective?.keyMessage ?? null, action: b.objective?.action ?? null,
      audience: b.audience?.who ?? null, firstImpression,
    },
    concept: {
      task: "Entwickle eine Idee, die " + (stance ? "die Haltung („" + stance.statement.replace(/^Haltung: /, "") + "“)" : "das Briefing") +
        " im Medium „" + medium.label + "“ sichtbar macht. Eine gewünschte Vorlage darf die Komposition bestimmen.",
      mustCarry: b.content?.mandatory ?? [],
      anchors: anchors.map(a => a.statement),
      opportunities: [
        medium.traits.space === "environment" ? "Der Raum selbst kann die Idee sein: Wege, Zonen, Licht." : null,
        medium.traits.time === "timed" ? "Die Dramaturgie kann die Idee sein: Anfang, Wendung, Auflösung." : null,
        medium.traits.attention === "interact" ? "Die Interaktion kann die Idee sein: was passiert, wenn man etwas tut." : null,
        medium.traits.space === "object" ? "Das Objekt kann die Idee sein: Öffnen, Drehen, Stapeln." : null,
        b.mode === "explore" ? "Erkunde: " + explored.map(d => dimensions[d]).join(", ") + "." : null,
      ].filter(Boolean),
      avoid: avoid.map(a => a.statement),
    },
    decisions: kept,
    freedom: {
      fixed: kept.filter(d => d.strength === "fixed").map(d => d.id),
      strong: kept.filter(d => d.strength === "strong").map(d => d.id),
      flexible: kept.filter(d => d.strength === "lean" || d.strength === "option").map(d => d.id),
      explore: explored,
      summary: b.mode === "free" ? "Alles frei außer Briefing und Produktion."
        : b.mode === "explore" ? "Feste Werte und Signaturen bleiben. " + explored.map(d => dimensions[d]).join(" und ") + " sind bewusst offen."
        : "Bei Verwendung feste Werte exakt übernehmen. Wähle die zum Auftrag passenden Merkmale.",
    },
    references, visualMemory,
    questions: review.questions,
    evaluation,
    memory: { ...memory, notApplied, policy: b.mode === "explore"
      ? "Experimentelle Richtung. Feedback nur mit mode explore erfassen. Nichts wird ohne menschliche Freigabe übernommen."
      : b.mode === "free" ? "Free liest und schreibt kein Markengedächtnis." : "Nur freigegebene Hinweise wirken. Neue Erkenntnisse nur auf Wunsch als Vorschlag erfassen." },
    handoff: {
      precedence: ["Produktionsvorgaben aus dem Briefing", "feste Markenwerte (fixed)", "freigegebene Hinweise für Kampagne oder Einsatzort", "starke Markenentscheidungen (strong)", "Tendenzen von Marke, Medium und universellen Prinzipien (lean, option)"],
      instructions: [
        "Eine Nutzerreferenz nach Wunsch als Vorlage oder Inspiration verwenden. Signaturen unterstützen die Wiedererkennung, ihr Einsatz hängt vom Auftrag ab.",
        "Belege und Alternativen bei Bedarf erläutern.",
        "Kennzeichne eigene Annahmen. Erfinde keine Fakten, Preise oder Termine.",
        "Freigegebene Markenassets als Original einsetzen. Fehlende Originale kennzeichnen. Neue Assets dürfen als ausdrücklich vorläufiger Projektentwurf entstehen.",
        "Offene Bildstudien und Gesamtkompositionen dürfen der Layoutentscheidung vorausgehen. In der Übergabe Originale und Texte als eigene Ebenen.",
        ...(review.questions.some(q => q.priority === "blocking") ? ["Vor der Umsetzung die blockierende Frage klären."] : []),
      ],
    },
  };
}
export type UniversalDirection = Awaited<ReturnType<typeof composeDirection>>;
