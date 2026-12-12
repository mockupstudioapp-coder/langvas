import { z } from "zod";
import { analyzeGrammar, grammarInput } from "./grammar";
import { analyzeComposition, compositionInput } from "./composition";
import { inspectSources, provenance, sourceInput } from "./sources";
import { assignment, brandId, DirectionError } from "./memory";

// Keep the measurements rather than a model-generated conclusion. Recompute on each read.
export const studyInput = sourceInput.extend({
  brandId,
  fileKey: z.string().regex(/^[A-Za-z0-9]{1,120}$/).optional(),
  typography: grammarInput.omit({ pages: true, candidate: true }).optional(),
  composition: compositionInput.omit({ pages: true }).optional(),
});
export type Study = z.infer<typeof studyInput>;
export const studyId = z.string().regex(/^[a-f0-9]{64}$/);
export const intent = z.enum(["range", "quantity", "message", "action"]).describe(
  "Aus dem Briefing auswählen. range für Vielfalt, quantity für Menge, message für Kernaussage, action für Handlung.");
export const target = assignment.omit({ format: true }).extend({
  intent,
  borrowStructureFrom: assignment.shape.application.optional().describe("Nur explizit gewählter Vergleichskontext für Variantenanordnung. Keine Farben oder Schriften übertragen."),
});
export const synthesisInput = target.extend({
  study: z.union([studyId, studyInput]).describe("Rohdaten für die Vorschau oder eine lokal gespeicherte Studien-ID."),
});
export type Target = z.infer<typeof target>;
type Aspect = "typography" | "composition" | "color";
type Finding = {
  aspect: Aspect; context: string; bucket: string; role: string;
  comparisons?: { frame: string; same: number[]; different: number[] }[];
  status: "guide" | "pattern" | "example" | "conflict" | "transfer";
  suggestion: string; reason: string; frames: string[]; sources?: number;
};

const key = (s: string) => s.trim().normalize("NFC").toLowerCase();
const unique = <T>(a: T[]) => [...new Set(a)];
const goals = {
  range: ["Unterschiede zwischen Varianten", "Gemeinsame Zugehörigkeit", "Angebotsdetails"],
  quantity: ["Menge", "Erkennbare Einzelvariante", "Angebotsdetails"],
  message: ["Kernaussage", "Visueller Beleg", "Nächster Schritt"],
  action: ["Nutzen", "Handlungsaufforderung", "Weitere Informationen"],
};
const checks = {
  range: "Bleiben die Varianten in der kleinsten vorgesehenen Ansicht unterscheidbar?",
  quantity: "Lässt sich die Menge erkennen, ohne dass die vordere Variante unleserlich wird?",
  message: "Kann jemand nach kurzem Blick die Kernaussage wiedergeben?",
  action: "Kann jemand beim ersten Blick die gewünschte Handlung benennen?",
};

export function analyzeStudy(s: Study) {
  if (!s.typography && !s.composition) throw new DirectionError("Es fehlen Typografie- oder Layoutmessungen.");
  const type = s.typography && analyzeGrammar({ pages: s.pages, ...s.typography });
  const art = s.composition && analyzeComposition({ pages: s.pages, ...s.composition });
  const contexts = unique([...(type?.profiles ?? []), ...(art?.profiles ?? [])].map(p => p.context));
  return { type, art, contexts };
}

export function synthesize(s: Study, job: Target, locked: string[] = []) {
  if (s.brandId !== job.brandId) throw new DirectionError("Studie und Briefing gehören zu unterschiedlichen Marken.");
  const { type, art, contexts } = analyzeStudy(s);
  const local = (c: string) => key(c) === key(job.application);
  const findings: Finding[] = [];
  const open = new Set<string>();
  const holds = new Set(locked);
  const colorPairs = [];
  if (art?.notes.some(n => n.kind === "provisional"))
    open.add("Vorläufige Angaben aus dem Leitfaden brauchen eine Entscheidung vor der Übernahme.");
  const add = (f: Finding) => {
    if (holds.has(f.aspect) || (f.aspect === "composition" && holds.has("product"))) return;
    findings.push({ ...f, frames: unique(f.frames) });
  };
  if (!contexts.some(local)) open.add("Keine vergleichbare Anwendung im Zielkontext. Die Umsetzung bleibt ein Versuch.");

  // Explicit intent and measured substitutes must stay distinguishable, even for a new medium.
  const declarations = (type?.declarations ?? []).filter(n => !n.context || local(n.context));
  for (const role of unique(declarations.map(d => key(d.role)))) {
    const rows = declarations.filter(d => key(d.role) === role);
    const scoped = rows.filter(d => d.context && d.kind === "intended");
    const intended = scoped.length ? scoped : rows.filter(d => d.kind === "intended");
    const fonts = unique(intended.map(d => [d.family, d.style].filter(Boolean).join(" ")));
    const clash = fonts.length > 1 || intended.some(d => rows.some(n =>
      n.kind !== "intended" && key(n.family) === key(d.family) && (!n.style || !d.style || key(n.style) === key(d.style))));
    const subs = rows.filter(n => n.kind === "stand-in").map(n => [n.family,n.style].filter(Boolean).join(" "));
    if (clash || !intended.length) open.add(rows[0].role + " · Vorgesehene Schrift im Leitfaden klären.");
    if (!intended.length) continue;
    add({ aspect: "typography", role: rows[0].role, context: scoped.length ? job.application : "Leitfaden",
      bucket: "guide", status: clash ? "conflict" : "guide",
      suggestion: clash ? "Schriftwahl offenlassen und widersprüchliche Belege prüfen."
        : rows[0].role + " in " + fonts[0] + " testen. Verfügbarkeit und Umbruch prüfen.",
      reason: clash ? "Widersprüchliche Angaben zu " + fonts.join(", ")
        : intended[0].evidence + (subs.length ? " Als Ersatz dokumentiert · " + subs.join(", ") : ""),
      frames: rows.map(d => d.frameId) });
  }

  for (const p of type?.profiles ?? []) {
    if (!local(p.context)) continue;
    const values = p.shared.filter(v => ["trackingPct", "leadingPct"].includes(v.field));
    if (p.samples.some(m => ["conflict", "unresolved", "provisional"].includes(m.status)))
      open.add(p.role + " · Gemessenen Schnitt gegen den Leitfaden prüfen.");
    if (!values.length || p.bucket === "unknown") {
      open.add(p.role + " · Kein gesicherter gemeinsamer Satzrhythmus für diese Quellengruppe.");
      continue;
    }
    const rhythm = values.map(v => (v.field === "trackingPct" ? "Laufweite " : "Zeilenhöhe ") + v.value + " %");
    add({ aspect: "typography", context: p.context, bucket: p.bucket, role: p.role, status: "pattern",
      suggestion: p.role + " mit " + rhythm.join(" und ") + " erproben. " +
        (p.samples.some(m => m.status === "stand-in") ? "Abstände mit der Zielschrift neu prüfen." : "Größe an die Textlänge anpassen."),
      reason: "Gemeinsame Messwerte in " + p.independentSources + " getrennten Quellen." +
        (p.samples.some(m => m.status === "stand-in") ? " In einer Ersatzschrift gemessen. Mit der Zielschrift neu prüfen." : ""),
      sources: p.independentSources, frames: p.samples.map(m => m.frameId) });
  }

  const index = inspectSources(s);
  const copies = new Map(index.possibleCopies.flatMap(ids => ids.map(id => [id, ids[0]] as const)));
  const layouts = art?.layouts ?? [];
  const samples = new Map(layouts.flatMap(l => l.samples.map(m => [m.layerId, m] as const)));
  for (const p of art?.profiles ?? []) {
    const { context, bucket, role } = p;
    const exact = local(context);
    const borrow = !exact && job.borrowStructureFrom && key(job.borrowStructureFrom) === key(context);
    if (!exact && !borrow) continue;
    if (bucket === "unknown") {
      open.add(context + " · Herkunft ungeklärt. Vor einer Übertragung prüfen.");
      continue;
    }
    const rows = layouts.filter(l => key(l.context) === key(context) && l.bucket === bucket);
    const relevant = rows.flatMap(l => l.samples.filter(m => key(m.role) === key(role)));
    if (exact && !holds.has("color")) {
      // Preserve whole pairs. Do not mix the foreground from one design with a different surface.
      const pairs = p.pairs.filter(pair => pair.fill && pair.surface);
      const options = pairs.map(pair => {
        const ids = pair.layers.map(id => samples.get(id)!);
        const linked = ids.map(m => samples.get(m.on!)!);
        // Link both sides transitively so a repeated button or its label cannot inflate the count.
        const group = provenance([...ids, ...linked], copies);
        return { fill: pair.fill, stroke: pair.stroke, on: pair.surfaceRole, surface: pair.surface,
          sources: unique(ids.map(group)).length, frames: unique(ids.map(m => m.frameId)) };
      });
      if (options.length) {
        colorPairs.push({ role, context, bucket, options });
        const paired = relevant.filter(m => m.fill && m.surface);
        const surfaces = unique(paired.map(m => m.surface));
        const count = unique(paired.map(provenance([...paired, ...paired.map(m => samples.get(m.on!)!)], copies))).length;
        const outline = count >= 2 && surfaces.length > 1 && paired.length === relevant.length && paired.every(m => m.stroke);
        const repeated = options.filter(o => o.sources >= 2);
        // A recurring pairing across instances of just one master remains an example.
        if (outline) add({ aspect: "color", context, bucket, role, sources: count, status: "pattern",
          suggestion: "Bei wechselndem Hintergrund die Kontur für „" + role + "“ beibehalten. Farbwirkung am Motiv prüfen.",
          reason: "Kontur auf allen " + surfaces.length + " gemessenen Grundfarben dieser Rolle.",
          frames: paired.map(m => m.frameId) });
        for (const pair of repeated) add({ aspect: "color", context, bucket, role, status: "pattern",
          sources: pair.sources, frames: pair.frames,
          suggestion: role + " " + pair.fill + " auf " + pair.on + " " + pair.surface +
            (pair.stroke ? " mit Kontur " + pair.stroke : "") + " als Paar testen.",
          reason: "Gemeinsame Paarung aus " + pair.sources + " Quellen. Kontrast am Entwurf prüfen." });
        if (!repeated.length && !outline) add({ aspect: "color", context, bucket, role,
          status: "example", frames: paired.map(m => m.frameId), sources: count,
          suggestion: "Bestehende Paarungen für „" + role + "“ getrennt testen.",
          reason: "Jede konkrete Kombination stammt nur aus einer Vorlage oder einem Layout." });
      }
      const colors = unique(relevant.map(m => m.fill));
      if (!pairs.length && colors.length === 1 && colors[0] && p.independentSources >= 2) {
        add({ aspect: "color", context, bucket, role, status: "pattern", sources: p.independentSources,
          suggestion: colors[0] + " für die Rolle „" + role + "“ erproben.",
          reason: "Gleiche Füllung in allen " + p.independentSources + " Quellen dieses Profils.",
          frames: relevant.map(m => m.frameId) });
      }
    }

    if (job.intent !== "range" && job.intent !== "quantity") continue;
    // Compare within each layout. A large stack cannot outvote a contrary design.
    const comparisons = rows.flatMap(l => {
      const relations = l.relations.filter(r => key(r.role) === key(role));
      const same = relations.find(r => r.variant === "same");
      const other = relations.find(r => r.variant === "different");
      if (!same || !other) return [];
      const delta = same.intersecting * other.pairs - other.intersecting * same.pairs;
      return [{ frame: l.frameId, delta, same: [same.intersecting, same.pairs], different: [other.intersecting, other.pairs] }];
    });
    if (!comparisons.length) continue;
    const frames = comparisons.map(c => c.frame);
    const compared = relevant.filter(m => m.variant && frames.includes(m.frameId));
    const sources = unique(compared.map(provenance(compared, copies))).length;
    const agrees = comparisons.every(c => c.delta > 0);
    const status = !agrees ? "conflict" : sources < 2 ? "example" : borrow ? "transfer" : "pattern";
    if (borrow && status !== "transfer") {
      open.add(context + " · Zu wenige übereinstimmende Quellen für einen Transfer.");
      continue;
    }
    add({ aspect: "composition", context, bucket, role, status, sources, frames,
      comparisons: comparisons.map(({ frame, same, different }) => ({ frame, same, different })),
      suggestion: !agrees ? "Keine einheitliche Staffelung ableiten. Einzelne Beispiele vergleichen."
        : job.intent === "range"
        ? "Unterschiedliche Varianten räumlich trennen. Wiederholungen derselben Variante enger staffeln."
        : "Menge durch überlappende Wiederholungen zeigen. Pro Variante ein Exemplar gut erkennbar lassen.",
      reason: agrees ? "In jeder verglichenen Anordnung überschneiden sich Boxen gleicher Varianten anteilig häufiger als Boxen verschiedener Varianten. Sichtbarkeit am Motiv prüfen."
        : "Mindestens ein Vergleich zeigt keinen Vorteil für das Stapeln gleicher Varianten." });
  }

  const priority = job.intent === "action" ? "color" : job.intent === "message" ? "typography" : "composition";
  const rank = (f: Finding) => (f.status === "conflict" ? 9 : f.status === "example" ? 5 : 0) +
    (f.aspect === priority ? 0 : 1);
  findings.sort((a,b) => rank(a) - rank(b));
  const supported = findings.filter(f => f.status !== "conflict" && f.status !== "example");

  const steps = unique(supported.map(f => (f.status === "transfer" ? "Als Transfer prüfen · " : "") + f.suggestion));
  if (job.borrowStructureFrom && !findings.some(f => f.status === "transfer"))
    open.add("Kein übertragbares Strukturmuster für diesen Vergleich belegt.");
  if (!steps.length) open.add("Es fehlt ein wiederholtes Muster oder eine passende Leitfadenaussage.");
  const sources = unique([...findings.flatMap(f => f.frames), ...declarations.map(d => d.frameId), ...(art?.notes ?? []).map(n => n.frameId)]);
  return {
    brief: job.brief, application: job.application, intent: job.intent, brandId: s.brandId,
    availableContexts: contexts, hierarchy: goals[job.intent], direction: steps.length ? steps.join(" ") : null, check: checks[job.intent],
    findings, colorPairs, open: [...open], locked: [...holds], declarations, guideNotes: art?.notes ?? [],
    excluded: { typography: type?.excluded ?? [], composition: art?.excluded ?? [] },
    sources: sources.map(frameId => ({ frameId, url: s.fileKey
      ? "https://www.figma.com/design/" + s.fileKey + "/?node-id=" + encodeURIComponent(frameId.replaceAll(":", "-")) : undefined })),
    policy: "Vorschläge zur Erprobung. Die Blickfolge stammt aus dem gewählten Briefingziel. Beispiele, Transfers und vorläufige Angaben separat prüfen. Keine automatische Übernahme.",
  };
}
