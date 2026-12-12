import { conflicts, inheritanceHints, neutral, patterns, usable, type Pattern } from "./analyze";
import { knownDimensions, normalize } from "./schema";
import type { State } from "./store";

/**
 * Few, valuable questions. Each question says what changes with the answer and what
 * Langvas assumes until then. Ranking = how much future work depends on the answer
 * times how uncertain it is today.
 */
export interface Question {
  key: string;
  scopeId: string;
  question: string;
  why: string;
  options: string[];
  assumedMeanwhile: string;
  evidence: { sourceId: string; locator?: string }[];
  items: string[];
  score: number;
  /** What a confirmed answer will be stored as. */
  records: "kind" | "inheritance" | "source-status" | "philosophy" | "why" | "value";
}

const dimensionWeight = (d: string) =>
  ({ color: 1, typography: 1, logo: 1, philosophy: 1, principle: 0.9, imagery: 0.8, composition: 0.7, voice: 0.7, pattern: 0.7,
    "graphic-elements": 0.7, product: 0.7, packaging: 0.7, photography: 0.6, illustration: 0.6 } as Record<string, number>)[d] ?? 0.5;

function ev(state: State, p: Pattern, max = 3) {
  const seen = new Set<string>();
  const out: { sourceId: string; locator?: string }[] = [];
  for (const id of p.insights) for (const e of state.insights.get(id)?.evidence ?? []) {
    const k = e.sourceId + (e.locator ?? "");
    if (seen.has(k) || out.length >= max) continue;
    seen.add(k);
    out.push({ sourceId: e.sourceId, locator: e.locator });
  }
  return out;
}

/** A readable name for a pattern: "Signalgrün #3DFF8A" instead of "color:#3dff8a". */
function labelOf(state: State, p: Pattern) {
  const items = p.insights.map(id => state.insights.get(id)).filter(Boolean);
  if (p.value?.hex) {
    const named = items.find(i => new RegExp("^[\\p{L}][\\p{L} -]{1,30} " + p.value!.hex!.replace("#", "#?"), "iu").test(i!.statement));
    return named ? named.statement.match(/^.*?#[0-9a-f]{6}/i)![0] : p.value.hex.toUpperCase();
  }
  if (p.value?.family) return p.value.family;
  if (items.length === 1) return items[0]!.statement.slice(0, 80);
  return p.subject.replace(/^[a-z-]+:/, "");
}

export function questions(state: State, opts: { scopeId?: string; limit?: number } = {}) {
  const answered = new Set(state.answers.map(a => a.question));
  const all: Question[] = [];
  const scopes = [...state.scopes.values()].filter(s => s.active && (!opts.scopeId || s.id === opts.scopeId));
  for (const scope of scopes) {
    const depthWeight = scope.parentId ? 0.85 : 1;
    const ps = patterns(state, scope.id);
    const name = scope.name;

    for (const c of conflicts(state, scope.id, ps)) {
      const base = c.type === "generations" ? 0.95 : c.type === "statements" ? 0.9 : 0.8;
      all.push({
        key: c.key, scopeId: scope.id, items: c.items, evidence: c.evidence, records: c.type === "generations" ? "source-status" : "kind",
        question: c.type === "generations" ? c.summary : c.type === "statements" ? c.summary + " Was gilt?" : c.summary + " Gilt die Vorgabe noch?",
        why: c.type === "generations"
          ? "Ohne Antwort würden alter und neuer Stand vermischt. Die Antwort entscheidet, welche Quellen für „" + name + "“ zählen."
          : "Verbindliche Werte dürfen nicht geraten werden.",
        options: c.type === "generations"
          ? ["Erster Stand ist aktuell, der andere alt", "Zweiter Stand ist aktuell, der andere alt", "Beide gelten in verschiedenen Kontexten oder Teilmarken"]
          : c.type === "statements" ? ["Erste Angabe gilt", "Zweite Angabe gilt", "Beide, je nach Kontext"] : ["Vorgabe gilt, Praxis anpassen", "Praxis ist der neue Stand", "Beides je nach Kontext"],
        assumedMeanwhile: c.type === "generations" ? "Beide Stände werden als unsicher markiert. Neue Arbeiten nutzen nur, was beide teilen." : "Die Angabe aus dem Leitfaden gilt, mit Hinweis auf die Abweichung.",
        score: base * dimensionWeight(c.dimension) * depthWeight,
      });
    }

    for (const p of ps) {
      if (p.era !== "current") continue;
      const label = knownDimensions[p.dimension as keyof typeof knownDimensions] ?? p.dimension;
      if (p.kind === "signature" && p.kindBasis === "inferred") all.push({
        key: "signature:" + scope.id + ":" + p.key, scopeId: scope.id, items: p.insights, evidence: ev(state, p), records: "kind",
        question: "„" + labelOf(state, p) + "“ steht konsequent für „" + p.role + "“. Ist das bewusst reserviert, und was soll es bewirken?",
        why: "Eine bestätigte Signatur mit Begründung lässt sich auf neue Medien übertragen. Ohne Begründung bleibt sie eine Beobachtung.",
        options: ["Ja, bewusst reserviert", "Häufig so, aber nicht verbindlich", "Zufall"],
        assumedMeanwhile: "Als wahrscheinliche Signatur nutzen, ohne sie zu erzwingen.",
        score: 0.85 * dimensionWeight(p.dimension) * depthWeight * Math.min(1, 0.6 + (p.exclusivity?.of ?? 0) / 20),
      });
      if (p.kind === "exception" && p.kindBasis === "inferred" && ["color", "typography", "logo", "graphic-elements", "pattern"].includes(p.dimension)) all.push({
        key: "exception:" + scope.id + ":" + p.key, scopeId: scope.id, items: p.insights, evidence: ev(state, p), records: "kind",
        question: label + " „" + labelOf(state, p) + "“ taucht nur einmal auf. Bewusste Ausnahme, alter Rest oder Fehler?",
        why: "Entscheidet, ob neue Arbeiten diese Abweichung nutzen dürfen.",
        options: ["Bewusst, für diesen Kontext erlaubt", "Nur dieses eine Stück", "Alt oder Fehler, nicht verwenden"],
        assumedMeanwhile: "Als dokumentierte Ausnahme behandeln und nicht in neue Arbeiten übernehmen.",
        score: 0.55 * dimensionWeight(p.dimension) * depthWeight,
      });
      // Small but fixed: a stated colour with little area in a fixed role may be what makes the brand recognisable.
      const strong = p.insights.map(id => state.insights.get(id)).filter(i => i?.role && i.basis !== "inferred" && !/\bnie\b|\bnever\b/i.test(i.statement) &&
        (i.kind === "binding" || i.kind === "tendency" || i.kind === "signature" || /\b(immer|meist|always|mostly)\b/i.test(i.statement)));
      const fixedUse = strong[0], strongUses = strong.length;
      // Measured area if there is one, else the share the source itself states.
      const statedAreas = p.insights.flatMap(id => state.insights.get(id)?.value?.area ?? []);
      const area = p.area ?? (statedAreas.length ? Math.min(...statedAreas) : undefined);
      if (p.kindBasis === "stated" && p.dimension === "color" && p.significance !== "signature" && p.value?.hex &&
        !neutral(p.subject) && area !== undefined && area <= 0.1 && fixedUse) all.push({
        key: "signature:" + scope.id + ":" + p.key, scopeId: scope.id, items: p.insights, evidence: ev(state, p), records: "kind",
        question: "„" + labelOf(state, p) + "“ hat wenig Fläche (etwa " + Math.round(area * 100) + " %), ist aber fest für „" + fixedUse.role + "“ gesetzt. Erkennt man die Marke daran?",
        why: "Häufigkeit ist nicht Bedeutung. Eine bestätigte Signatur bleibt auch in neuen Medien erhalten, selbst wenn sie klein ist.",
        options: ["Ja, Signatur: sparsam, aber immer da", "Nur eine Funktionsfarbe", "Weiß nicht"],
        assumedMeanwhile: "Wie beschrieben einsetzen, aber nicht als Signatur hervorheben.",
        // More strong uses, more likely a deliberate signature.
        score: Math.min(0.9, 0.84 + 0.02 * strongUses) * depthWeight,
      });
      // The why only matters where it changes how a rule travels: signatures and rules without a fixed value.
      const lead = state.insights.get(p.insights[0]);
      const rule = !p.value?.hex && !p.value?.family && !p.value?.assetId && lead?.kind !== "open";
      if (p.kindBasis === "stated" && (p.kind === "signature" || (p.kind === "binding" && rule)) && !p.why) all.push({
        key: "why:" + scope.id + ":" + p.key, scopeId: scope.id, items: p.insights, evidence: ev(state, p), records: "why",
        question: "Warum gilt „" + labelOf(state, p) + "“" + (p.kind === "binding" ? " ausnahmslos" : " als prägend") + "? Was soll es auslösen?",
        why: "Das Warum entscheidet, wie die Vorgabe in unbekannte Medien übersetzt wird.",
        options: [], assumedMeanwhile: "Wörtlich übernehmen, ohne die Absicht zu übertragen.",
        score: 0.45 * dimensionWeight(p.dimension) * depthWeight,
      });
    }

    for (const h of inheritanceHints(state, scope.id)) {
      if (h.declared !== "unknown") continue;
      const parent = state.scopes.get(scope.parentId!)!;
      const label = knownDimensions[h.dimension as keyof typeof knownDimensions] ?? h.dimension;
      all.push({
        key: "inherit:" + scope.id + ":" + h.dimension, scopeId: scope.id, items: [], evidence: [], records: "inheritance",
        question: "Übernimmt „" + name + "“ " + label + " von „" + parent.name + "“? " + h.why +
          (h.own.length ? " Eigenes: " + h.own.slice(0, 4).join(", ") + "." : ""),
        why: "Organisatorische Zugehörigkeit ist keine gestalterische Vererbung. Die Antwort bestimmt, was Aufträge für „" + name + "“ bekommen.",
        options: ["Ja, vollständig", "Teilweise", "Nein, eigene Sprache"],
        assumedMeanwhile: { yes: "Übernimmt", partial: "Übernimmt nur Geteiltes", no: "Eigene Sprache", unknown: "Offen" }[h.suggested] + " (aus den Belegen geschätzt).",
        score: (h.suggested === "no" ? 0.9 : h.suggested === "partial" ? 0.75 : 0.5) * dimensionWeight(h.dimension),
      });
    }

    const own = [...state.insights.values()].filter(i => usable(i) && i.scopeIds.includes(scope.id));
    // Questions someone already wrote down (imported models, guides, earlier sessions) come first: they carry evidence and options.
    for (const i of own) if (i.kind === "open" && i.options?.length) all.push({
      key: "open:" + scope.id + ":" + (i.subject ?? i.id), scopeId: scope.id, items: [i.id], evidence: i.evidence.slice(0, 3).map(e => ({ sourceId: e.sourceId, locator: e.locator })),
      records: "kind", question: i.statement, why: i.why ?? "Bereits als offene Frage festgehalten.", options: i.options,
      assumedMeanwhile: i.why?.match(/Bisher:\s*([^.]+)/)?.[1] ?? "Nichts festlegen, beide Lesarten markieren.",
      score: 0.87 * dimensionWeight(i.dimension) * depthWeight,
    });
    const sourcesHere = [...state.sources.values()].filter(s => s.scopeIds.includes(scope.id) || (!scope.parentId && !s.scopeIds.length));
    const hasPhilosophy = own.some(i => i.dimension === "philosophy" && i.basis === "stated");
    const ownIdentity = Object.values(scope.inherits).includes("no") || !scope.parentId;
    if (!hasPhilosophy && ownIdentity && sourcesHere.length >= 3) all.push({
      key: "philosophy:" + scope.id, scopeId: scope.id, items: [], evidence: [], records: "philosophy",
      question: "Wie soll sich „" + name + "“ anfühlen, und was würde sich für die Marke falsch anfühlen? Gibt es eine Entscheidung, die bewusst ungewöhnlich ist?",
      why: "Material zeigt, was gemacht wurde, selten warum. Für neue, unbekannte Aufgaben entscheidet die Haltung.",
      options: [], assumedMeanwhile: "Keine Markenphilosophie. Hypothesen aus dem Material bleiben als solche markiert.",
      score: 0.8 * depthWeight,
    });
  }

  // At most one "why" and one "signature" question per area, so three questions cover different ground.
  const whyPerDim = new Set<string>();
  const open = all.filter(q => !answered.has(q.key)).sort((a, b) => b.score - a.score).filter(q => {
    if (q.records !== "why" && !q.key.startsWith("signature:")) return true;
    const k = q.key.split("|")[0];
    if (whyPerDim.has(k)) return false;
    whyPerDim.add(k);
    return true;
  });
  // One question per subject: a generation question already covers its signature doubts.
  const covered = new Set<string>();
  const unique = open.filter(q => {
    const ids = q.items.map(normalize);
    if (ids.length && ids.every(i => covered.has(i))) return false;
    ids.forEach(i => covered.add(i));
    return true;
  });
  const limit = opts.limit ?? 3;
  return { ask: unique.slice(0, limit), deferred: unique.slice(limit).map(({ key, question, score }) => ({ key, question, score: Math.round(score * 100) / 100 })) };
}
