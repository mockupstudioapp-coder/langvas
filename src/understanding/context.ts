import { matchModules } from "@/direction/modules";
import { Identities } from "@/headless/identity";
import { DirectionError } from "@/headless/memory";
import { contributors, eraOfInsight, patterns, rankKind, scopesOf, usable, type Pattern } from "./analyze";
import { questions } from "./questions";
import { findReferences } from "./references";
import { CONTEXT_SCHEMA, kinds, knownDimensions, normalize, type Kind } from "./schema";
import type { Insight, State } from "./store";

export interface Task {
  scopeId?: string;
  productId?: string;
  brief?: string;
  medium?: string;
  application?: string;
  campaign?: string;
  audience?: string;
  dimensions?: string[];
  functions?: string[];
  mode?: "on-brand" | "explore";
}

export interface Item {
  id: string;
  dimension: string;
  kind: Kind;
  statement: string;
  why?: string;
  role?: string;
  value?: Insight["value"];
  basis: "observed" | "stated" | "inferred";
  confidence: "high" | "medium" | "low";
  frequency?: { examples: number; of: number; share: number; area?: number };
  significance?: string;
  kindReason?: string;
  conditions?: string[];
  applies: boolean;
  from: { scopeId: string; scope: string; via: string };
  sources: string[];
  insights: string[];
}

/** Portfolio view of the scopes, so the existing resolver can route a brief. */
export function scopeIdentities(state: State) {
  const products = [...state.scopes.values()].map(s => ({
    id: s.id, name: s.name, aliases: s.aliases, parentId: s.parentId, brandId: profileOf(state, s.id),
  }));
  return new Identities(products);
}

/** The design profile a scope resolves to: itself if it has its own identity, else the nearest ancestor that has. */
export function profileOf(state: State, scopeId: string): string {
  let s = state.scopes.get(scopeId);
  while (s) {
    const own = s.profile ?? (!s.parentId || Object.values(s.inherits).includes("no") || Object.values(s.inherits).includes("partial"));
    if (own) return s.id;
    s = s.parentId ? state.scopes.get(s.parentId) : undefined;
  }
  return scopeId;
}

export function resolveScope(state: State, t: Task) {
  if (t.scopeId) {
    if (!state.scopes.has(t.scopeId)) throw new DirectionError("Unbekannter Scope „" + t.scopeId + "“.");
    return { scopeId: t.scopeId, status: "given" as const, candidates: [t.scopeId] };
  }
  const root = [...state.scopes.values()].find(s => !s.parentId);
  if (!root) throw new DirectionError("Noch keine Markenstruktur. Erst Quellen einlesen.");
  const text = [t.brief, t.campaign, t.application, t.productId].filter(Boolean).join(" ");
  if (!text.trim()) return { scopeId: root.id, status: "root" as const, candidates: [root.id] };
  const route = scopeIdentities(state).resolve(text, t.productId && state.scopes.has(t.productId) ? t.productId : undefined);
  if (route.productIds.length === 1) return { scopeId: route.productIds[0], status: "matched" as const, candidates: route.productIds };
  if (route.productIds.length > 1) return { scopeId: root.id, status: "ambiguous" as const, candidates: route.productIds };
  return { scopeId: root.id, status: "root" as const, candidates: [root.id] };
}

function mentions(cond: string, text: string) {
  const t = " " + normalize(text) + " ";
  return normalize(cond).split(" ").filter(w => w.length > 2 && !["kampagne", "medium", "einsatz", "zielgruppe"].includes(w)).some(w => t.includes(" " + w));
}

function fromPattern(state: State, p: Pattern, from: Item["from"], taskText: string): Item {
  const list = p.insights.map(id => state.insights.get(id)!);
  const lead = [...list].sort((a, b) => (b.basis === "stated" ? 1 : 0) - (a.basis === "stated" ? 1 : 0))[0];
  const applies = p.kind !== "contextual" || !p.contexts.length || p.contexts.some(c => mentions(c, taskText));
  return {
    id: "p:" + p.scopeId + ":" + p.key, dimension: p.dimension, kind: p.kind, statement: lead.statement, why: p.why, role: p.role, value: p.value,
    basis: p.kindBasis, confidence: p.confidence,
    ...(p.measured ? { frequency: { examples: p.examples.current, of: p.measured, share: p.share, ...(p.area !== undefined ? { area: p.area } : {}) } } : {}),
    significance: p.significance, kindReason: p.kindReason, ...(p.contexts.length ? { conditions: p.contexts } : {}), applies, from,
    sources: [...new Set(list.flatMap(i => i.evidence.map(e => e.sourceId)))].slice(0, 8), insights: p.insights,
  };
}

function fromInsight(state: State, i: Insight, from: Item["from"], taskText: string): Item {
  const cond = i.context ? [i.context.campaign, i.context.medium, i.context.application, i.context.audience, i.context.note].filter(Boolean) as string[] : [];
  const examples = new Set(i.evidence.map(e => e.example ?? e.sourceId + "#" + (e.locator ?? ""))).size;
  const kind: Kind = i.kind ?? (cond.length ? "contextual" : i.basis === "inferred" ? "open" : examples >= 3 || i.basis === "stated" ? "tendency" : "open");
  return {
    id: i.id, dimension: i.dimension, kind, statement: i.statement, why: i.why, role: i.role, value: i.value, basis: i.basis,
    confidence: i.status === "confirmed" ? "high" : i.confidence, significance: i.significance,
    ...(cond.length ? { conditions: cond } : {}), applies: !cond.length || cond.some(c => mentions(c, taskText)), from,
    sources: [...new Set(i.evidence.map(e => e.sourceId))], insights: [i.id],
  };
}

/** Everything a creative director needs about the brand for one task, scoped and with evidence. */
export function brandContext(state: State, task: Task, extras: { learnings?: unknown[]; profileId?: string } = {}) {
  const route = resolveScope(state, task);
  const scope = state.scopes.get(route.scopeId)!;
  const said = [task.brief, task.medium, task.application, task.campaign, task.audience].filter(Boolean).join(" ");
  // "Plakat" should match a condition written as "print": add the medium families the brief implies.
  const taskText = said + " " + matchModules(said).map(m => [m.id, m.label, m.family, m.traits.output].filter(Boolean).join(" ")).join(" ");
  const allDims = new Set<string>();
  for (const i of state.insights.values()) if (usable(i)) allDims.add(i.dimension);
  const dims = task.dimensions?.length ? task.dimensions : [...allDims];

  const items: Item[] = [];
  const history: Item[] = [];
  const inheritance: { dimension: string; from: string[]; doubtful: string[] }[] = [];
  for (const d of dims) {
    const chain = contributors(state, scope.id, d);
    const claimed = new Set<string>();
    const claimedRoles = new Set<string>();
    const used: string[] = []; const doubt: string[] = [];
    for (const c of chain) {
      const from = { scopeId: c.scope.id, scope: c.scope.name, via: c.via };
      let contributed = false;
      for (const p of patterns(state, c.scope.id).filter(p => p.dimension === d)) {
        const subj = normalize(p.subject);
        // Nearer scopes win: a child's own finding hides the same subject or role further up.
        if (claimed.has(subj) || (c.depth > 0 && p.role && (p.kind === "binding" || p.kind === "signature") && claimedRoles.has(normalize(p.role)))) continue;
        claimed.add(subj);
        if (p.role && (p.kind === "binding" || p.kind === "signature")) claimedRoles.add(normalize(p.role));
        const item = fromPattern(state, p, from, taskText);
        if (p.era === "legacy") { history.push(item); continue; }
        if (p.era === "external") continue;
        items.push(item);
        contributed = true;
      }
      for (const i of state.insights.values()) {
        if (!usable(i) || i.subject || i.dimension !== d || !scopesOf(state, i).includes(c.scope.id)) continue;
        const era = eraOfInsight(state, i);
        if (era === "external") continue;
        const item = fromInsight(state, i, from, taskText);
        if (era === "legacy") { history.push(item); continue; }
        if (era === "draft" && !i.kind) item.kind = "experiment";
        items.push(item);
        contributed = true;
      }
      if (contributed) (c.via === "unknown" ? doubt : used).push(c.scope.name);
    }
    if (used.length > 1 || doubt.length) inheritance.push({ dimension: d, from: used, doubtful: doubt });
  }
  items.sort((a, b) => rankKind(a.kind) - rankKind(b.kind) || (a.from.via === "self" ? 0 : 1) - (b.from.via === "self" ? 0 : 1));

  const group = (k: Kind[], applies = true) => items.filter(i => k.includes(i.kind) && i.applies === applies);
  const philosophy = items.filter(i => (i.dimension === "philosophy" || i.dimension === "principle" || i.dimension === "voice") && !(i.kind === "open" && i.basis !== "inferred"));
  const bindingValues = items.filter(i => i.kind === "binding" && i.value && (i.value.hex || i.value.family || i.value.assetId));
  const coveredDims = new Set(items.filter(i => ["binding", "signature", "tendency"].includes(i.kind)).map(i => i.dimension));
  const freeDims = Object.keys(knownDimensions).filter(d => !coveredDims.has(d) && !["production", "philosophy", "principle"].includes(d));

  const functions = task.functions?.length ? task.functions
    : [...new Set(dims.flatMap(d => Object.entries({ color: "color-use", typography: "typography", composition: "composition", pattern: "pattern",
      packaging: "packaging", product: "product-staging", photography: "photography", illustration: "illustration", imagery: "mood",
      "graphic-elements": "signature-detail", space: "spatial-depth" }).filter(([k]) => k === d).map(([, f]) => f)))];
  const refs = findReferences(state, { scopeId: scope.id, functions, medium: task.medium, text: taskText, limit: 8, counterexamples: true, includeDrafts: task.mode === "explore" });
  const qs = questions(state, { scopeId: scope.id, limit: 3 });

  const strip = (i: Item) => {
    const { insights, ...rest } = i;
    void insights;
    return rest;
  };
  return {
    schema: CONTEXT_SCHEMA,
    workspace: { id: state.id, name: state.name, revision: state.revision },
    scope: { id: scope.id, name: scope.name, category: scope.category, resolution: route.status, candidates: route.candidates,
      lineage: lineageNames(state, scope.id), profileId: extras.profileId ?? profileOf(state, scope.id) },
    mode: task.mode ?? "on-brand",
    binding: { values: bindingValues.map(strip), rules: group(["binding"]).filter(i => !bindingValues.includes(i)).map(strip) },
    signatures: group(["signature"]).map(strip),
    tendencies: group(["tendency"]).map(strip),
    contextual: { applies: group(["contextual"]).map(strip), elsewhere: group(["contextual"], false).map(strip) },
    habits: group(["habit"]).map(strip),
    latitude: {
      // Experiments only count as precedent when the task explores.
      precedents: group(task.mode === "explore" ? ["experiment", "exception"] : ["exception"]).map(strip),
      openDimensions: freeDims,
      note: task.mode === "explore"
        ? "Explore: Verbindliches und Signaturen bleiben Anker. Tendenzen und Gewohnheiten dürfen neu interpretiert werden."
        : "Gewohnheiten sind keine Regeln. Ausnahmen und Experimente zeigen, welche Freiheiten sich die Marke schon genommen hat. Offene Dimensionen sind frei, solange Haltung und Signaturen tragen.",
    },
    philosophy: {
      stated: philosophy.filter(i => i.basis === "stated").map(strip),
      observed: philosophy.filter(i => i.basis === "observed").map(strip),
      hypotheses: philosophy.filter(i => i.basis === "inferred").map(strip),
    },
    uncertain: group(["open"]).map(strip),
    inheritance,
    references: refs,
    learnings: extras.learnings ?? [],
    history: history.slice(0, 12).map(i => ({ id: i.id, dimension: i.dimension, statement: i.statement, from: i.from.scope })),
    questions: qs,
    legend: { kinds, basis: { observed: "im Material belegt", stated: "von Person oder Leitfaden gesagt", inferred: "gedeutet, Hypothese" } },
  };
}

function lineageNames(state: State, id: string) {
  const out: string[] = [];
  let s = state.scopes.get(id);
  while (s) { out.push(s.name); s = s.parentId ? state.scopes.get(s.parentId) : undefined; }
  return out;
}

export type BrandContext = ReturnType<typeof brandContext>;

/** The same context as compact text for any model. */
export function renderContext(c: BrandContext): string {
  const lines: string[] = [];
  const val = (i: { value?: Insight["value"] }) => {
    const v = i.value;
    if (!v) return "";
    return [v.hex, v.cmyk && "CMYK " + v.cmyk.join("/"), v.pantone, v.family && v.family + (v.weights?.length ? " " + v.weights.join("/") : ""), v.assetId && "Datei " + v.assetId]
      .filter(Boolean).join(", ");
  };
  const freq = (i: { frequency?: Item["frequency"]; basis?: string }) => i.frequency && i.frequency.examples > 0 && i.basis !== "stated" ? " · " + i.frequency.examples + "/" + i.frequency.of + " Beispiele" + (i.frequency.area !== undefined ? ", ~" + Math.round(i.frequency.area * 100) + " % Fläche" : "") : "";
  const tag = (i: { basis: string; confidence: string; from: Item["from"] }) => " [" + { observed: "belegt", stated: "gesagt", inferred: "gedeutet" }[i.basis] + ", " + i.confidence +
    (i.from.via !== "self" ? ", von " + i.from.scope + (i.from.via === "unknown" ? " (Vererbung unklar)" : "") : "") + "]";
  const line = (i: Omit<Item, "insights">) => "- " + i.statement + (val(i) ? " (" + val(i) + ")" : "") + freq(i) + tag(i) + (i.why ? "\n  Warum: " + i.why : "") + (i.kindReason && i.basis !== "stated" ? "\n  Einordnung: " + i.kindReason : "");
  lines.push("# Markenkontext: " + c.scope.name + " (" + c.scope.lineage.join(" ← ") + ")");
  if (c.scope.resolution === "ambiguous") lines.push("Achtung: Briefing passt zu mehreren Bereichen (" + c.scope.candidates.join(", ") + "). Ziel klären.");
  const sec = (title: string, rows: Omit<Item, "insights">[]) => { if (rows.length) lines.push("", "## " + title, ...rows.map(line)); };
  sec("Verbindlich", [...c.binding.values, ...c.binding.rules]);
  sec("Signaturen", c.signatures);
  sec("Haltung und Philosophie (gesagt)", c.philosophy.stated);
  sec("Haltung (Hypothesen, nicht bestätigt)", c.philosophy.hypotheses);
  sec("Starke Tendenzen", c.tendencies);
  sec("Gilt in diesem Kontext", c.contextual.applies);
  sec("Gewohnheiten (dürfen gebrochen werden)", c.habits);
  sec("Spielraum: Ausnahmen und Experimente", c.latitude.precedents);
  sec("Unklar oder widersprüchlich", c.uncertain);
  lines.push("", "## Spielraum", c.latitude.note + (c.latitude.openDimensions.length ? " Ohne Markenbeleg: " + c.latitude.openDimensions.join(", ") + "." : ""));
  if (c.references.references.length) lines.push("", "## Referenzen nach Funktion", ...c.references.references.map(r =>
    "- " + r.id + " (" + r.matched.join(", ") + ") aus „" + r.title + "“" + (r.locator ? " " + r.locator : "") + (r.region ? " Ausschnitt" : "") + ": " + r.why));
  if (c.references.missing.length) lines.push("Keine Referenz für: " + c.references.missing.join(", ") + ".");
  if (c.inheritance.some(i => i.doubtful.length)) lines.push("", "## Vererbung unklar", ...c.inheritance.filter(i => i.doubtful.length).map(i => "- " + i.dimension + ": von " + i.doubtful.join(", ") + " übernommen, aber nicht bestätigt."));
  if (c.history.length) lines.push("", "## Frühere Stände (nicht verwenden)", ...c.history.map(h => "- " + h.statement));
  if (c.questions.ask.length) lines.push("", "## Offene Fragen", ...c.questions.ask.map(q => "- " + q.question + " Bis dahin: " + q.assumedMeanwhile));
  return lines.join("\n");
}
