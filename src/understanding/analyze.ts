import { kinds, normalize, type Inherit, type Kind, type Scope, type Source } from "./schema";
import type { Insight, State } from "./store";

/**
 * Consolidates raw findings into knowledge. Core idea: frequency, role and meaning are
 * measured separately. A colour on 2 % of the area that fills the action role in every
 * example is a signature candidate; a colour seen once is an exception until someone
 * says otherwise. Nothing here is brand-specific.
 */

export type Era = "current" | "legacy" | "draft" | "external";
const eraOf: Record<Source["status"], Era> = {
  current: "current", reference: "current", unknown: "current", legacy: "legacy", draft: "draft", external: "external",
};

export const usable = (i: Insight) => i.status === "active" || i.status === "confirmed";

/** Organisational chain from the scope up to the root. */
export function lineage(state: State, scopeId: string): Scope[] {
  const out: Scope[] = [];
  let id: string | undefined = scopeId;
  while (id) {
    const s = state.scopes.get(id);
    if (!s) break;
    out.push(s);
    id = s.parentId;
  }
  return out;
}

export function inheritMode(scope: Scope, dimension: string): Inherit {
  return scope.inherits[dimension] ?? scope.inherits["*"] ?? "unknown";
}

/**
 * Which scopes contribute knowledge for a dimension, nearest first. Stops at the first
 * "no". Unknown links contribute, but flagged, so the agent can see the doubt.
 */
export function contributors(state: State, scopeId: string, dimension: string) {
  const chain = lineage(state, scopeId);
  const out: { scope: Scope; via: Inherit | "self"; depth: number }[] = [];
  if (!chain.length) return out;
  out.push({ scope: chain[0], via: "self", depth: 0 });
  let weakest: Inherit | "self" = "self";
  for (let i = 1; i < chain.length; i++) {
    const mode = inheritMode(chain[i - 1], dimension);
    if (mode === "no") break;
    // The weakest link on the way up decides how firmly the knowledge applies.
    const rank = { self: 0, yes: 1, partial: 2, unknown: 3, no: 4 } as const;
    if (rank[mode] > rank[weakest]) weakest = mode;
    out.push({ scope: chain[i], via: weakest, depth: i });
  }
  return out;
}

/** Measured findings follow their source when it is reassigned to another scope. */
export function scopesOf(state: State, i: Insight): string[] {
  if (i.by !== "langvas") return i.scopeIds;
  const fromSources = [...new Set(i.evidence.flatMap(e => state.sources.get(e.sourceId)?.scopeIds ?? []))];
  return fromSources.length ? fromSources : i.scopeIds;
}

const exampleKey = (e: Insight["evidence"][number]) => e.example ?? e.sourceId + "#" + (e.locator ?? "");

/** Era of an insight from its evidence. Mixed evidence counts per example, see pattern(). */
export function eraOfInsight(state: State, i: Insight): Era {
  if (!i.evidence.length) return "current";
  const eras = i.evidence.map(e => eraOf[state.sources.get(e.sourceId)?.status ?? "unknown"]);
  return eras.includes("current") ? "current" : eras[0];
}

export interface Pattern {
  key: string;
  dimension: string;
  subject: string;
  scopeId: string;
  role?: string;
  roles: { role: string; examples: number }[];
  value?: Insight["value"];
  examples: { current: number; legacy: number; draft: number; external: number };
  /** Distinct current examples with any observation in this dimension. */
  measured: number;
  share: number;
  /** For the dominant role: how many of the examples that have this role use this subject. */
  exclusivity?: { role: string; filled: number; of: number };
  area?: number;
  contexts: string[];
  kind: Kind;
  kindBasis: "stated" | "observed" | "inferred";
  kindReason: string;
  significance?: "signature" | "core" | "supporting";
  why?: string;
  confidence: "high" | "medium" | "low";
  era: Era;
  insights: string[];
  stated: string[];
  dates?: { from?: string; to?: string };
}

const authority = (i: Insight) => (i.status === "confirmed" ? 4 : 0) + (i.by === "person" ? 2 : i.by === "document" ? 1 : 0);
const pct = (n: number) => Math.round(n * 100) + " %";

function contextLabel(c?: Insight["context"]) {
  if (!c) return "";
  return [c.campaign && "Kampagne " + c.campaign, c.medium && "Medium " + c.medium, c.application && "Einsatz " + c.application,
    c.audience && "Zielgruppe " + c.audience, c.note].filter(Boolean).join(", ");
}

/** Patterns for one scope, from findings that belong to exactly that scope. */
export function patterns(state: State, scopeId: string): Pattern[] {
  const mine = [...state.insights.values()].filter(i => usable(i) && scopesOf(state, i).includes(scopeId));
  // Denominators: distinct current examples per dimension and per dimension+role.
  const perDim = new Map<string, Set<string>>();
  const perRole = new Map<string, Set<string>>();
  const sourceEra = (sid: string) => eraOf[state.sources.get(sid)?.status ?? "unknown"];
  for (const i of mine) {
    if (i.basis === "stated") continue;
    for (const e of i.evidence) {
      if (sourceEra(e.sourceId) !== "current") continue;
      const k = exampleKey(e);
      (perDim.get(i.dimension) ?? perDim.set(i.dimension, new Set()).get(i.dimension)!).add(k);
      if (i.role) {
        const rk = i.dimension + "|" + normalize(i.role);
        (perRole.get(rk) ?? perRole.set(rk, new Set()).get(rk)!).add(k);
      }
    }
  }

  const groups = new Map<string, Insight[]>();
  for (const i of mine) {
    if (!i.subject) continue;
    const key = i.dimension + "|" + normalize(i.subject);
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(i);
  }

  const out: Pattern[] = [];
  for (const [key, list] of groups) {
    const observed = list.filter(i => i.basis !== "stated");
    const stated = list.filter(i => i.basis === "stated").sort((a, b) => authority(b) - authority(a) || b.at.localeCompare(a.at));
    const ex = { current: new Set<string>(), legacy: new Set<string>(), draft: new Set<string>(), external: new Set<string>() };
    const roles = new Map<string, Set<string>>();
    const areas: number[] = [];
    const contexts = new Set<string>();
    const dates: string[] = [];
    for (const i of observed) {
      if (i.value?.area !== undefined) areas.push(i.value.area);
      const c = contextLabel(i.context);
      if (c) contexts.add(c);
      for (const e of i.evidence) {
        const era = sourceEra(e.sourceId);
        const k = exampleKey(e);
        ex[era].add(k);
        const d = state.sources.get(e.sourceId)?.date;
        if (d && era === "current") dates.push(d);
        if (i.role && era === "current") {
          const r = normalize(i.role);
          (roles.get(r) ?? roles.set(r, new Set()).get(r)!).add(k);
        }
      }
    }
    for (const i of stated) { const c = contextLabel(i.context); if (c) contexts.add(c); }
    const dimension = list[0].dimension;
    const n = ex.current.size;
    const measured = perDim.get(dimension)?.size ?? 0;
    const share = measured ? n / measured : 0;
    const roleList = [...roles].map(([role, set]) => ({ role, examples: set.size })).sort((a, b) => b.examples - a.examples);
    const top = roleList[0];
    const roleOf = (r: string) => list.find(i => i.role && normalize(i.role) === r)?.role ?? r;
    const exclusivity = top ? { role: roleOf(top.role), filled: top.examples, of: perRole.get(dimension + "|" + top.role)?.size ?? top.examples } : undefined;
    const area = areas.length ? areas.reduce((a, b) => a + b, 0) / areas.length : undefined;
    const era: Era = n ? "current" : ex.draft.size ? "draft" : ex.legacy.size ? "legacy" : ex.external.size ? "external" : "current";
    const contextual = [...contexts].length > 0 && observed.length > 0 && observed.every(i => contextLabel(i.context));

    let kind: Kind; let kindBasis: Pattern["kindBasis"]; let kindReason: string; let confidence: Pattern["confidence"] = "medium";
    const lead = stated.find(i => i.kind) ?? observed.find(i => i.kind && i.by !== "langvas" && i.basis !== "inferred");
    if (lead?.kind) {
      kind = lead.kind; kindBasis = "stated";
      kindReason = (lead.by === "person" ? "Von einer Person" : lead.by === "agent" ? "Vom Agenten" : "In der Quelle") + " so festgehalten" + (lead.status === "confirmed" ? " und bestätigt." : ".");
      confidence = lead.status === "confirmed" || lead.by === "person" ? "high" : "medium";
    } else if (!n && ex.draft.size) {
      kind = "experiment"; kindBasis = "observed"; kindReason = "Nur in Entwürfen oder Experimenten belegt (" + ex.draft.size + ").";
    } else if (!n) {
      kind = "open"; kindBasis = "observed";
      kindReason = ex.legacy.size ? "Nur in alten Ständen belegt. Gehört zur Geschichte der Marke." : "Nur in fremdem Material belegt.";
    } else if (exclusivity && exclusivity.of >= 3 && exclusivity.filled / exclusivity.of >= 0.8 && !neutral(list[0].subject!)) {
      kind = "signature"; kindBasis = "inferred"; confidence = exclusivity.of >= 6 ? "medium" : "low";
      kindReason = "Füllt die Rolle „" + exclusivity.role + "“ in " + exclusivity.filled + " von " + exclusivity.of + " Beispielen" +
        (area !== undefined && area < 0.1 ? ", obwohl es nur etwa " + pct(area) + " der Fläche einnimmt" : "") +
        ". Konsequente Rolle spricht für Bedeutung. Das ist eine Deutung und braucht eine Bestätigung.";
    } else if (contextual && n >= 2) {
      kind = "contextual"; kindBasis = "observed"; kindReason = "Nur in einem Kontext belegt: " + [...contexts].join("; ") + ".";
    } else if (n === 1 && measured >= 4) {
      kind = "exception"; kindBasis = "inferred"; confidence = "low";
      kindReason = "Einmal in " + measured + " aktuellen Beispielen. Ausnahme, historischer Rest oder Fehler. Häufigkeit allein entscheidet das nicht.";
    } else if (share >= 0.6) {
      const consistent = !top || top.examples / n >= 0.6;
      kind = consistent ? "tendency" : "habit"; kindBasis = "observed";
      kindReason = "In " + n + " von " + measured + " aktuellen Beispielen" + (consistent ? (top ? ", meist als " + roleOf(top.role) : "") + "." : ", aber in wechselnden Rollen. Häufig heißt hier nicht bedeutend.");
    } else if (share >= 0.25) {
      kind = "tendency"; kindBasis = "observed"; confidence = "low";
      kindReason = "In " + n + " von " + measured + " aktuellen Beispielen. Bedeutung unbelegt.";
    } else {
      kind = n <= 2 ? "exception" : "open"; kindBasis = "inferred"; confidence = "low";
      kindReason = "Selten (" + n + " von " + measured + "). Ob bewusst oder zufällig, ist offen.";
    }

    const why = stated.find(i => i.why)?.why ?? list.find(i => i.why)?.why;
    const significance = stated.find(i => i.significance)?.significance ??
      (kind === "signature" ? "signature" : kind === "binding" ? "core" : undefined);
    const valued = [...stated, ...observed].find(i => i.value);
    const sorted = dates.sort();
    out.push({
      key, dimension, subject: list[0].subject!, scopeId, role: exclusivity?.role ?? stated.find(i => i.role)?.role,
      roles: roleList.map(r => ({ role: roleOf(r.role), examples: r.examples })), value: valued?.value,
      examples: { current: n, legacy: ex.legacy.size, draft: ex.draft.size, external: ex.external.size },
      measured, share: Math.round(share * 100) / 100, exclusivity, area: area === undefined ? undefined : Math.round(area * 1000) / 1000,
      contexts: [...contexts], kind, kindBasis, kindReason, significance, why, confidence, era,
      insights: list.map(i => i.id), stated: stated.map(i => i.id),
      ...(sorted.length ? { dates: { from: sorted[0], to: sorted.at(-1) } } : {}),
    });
  }
  return out.sort((a, b) => rankKind(a.kind) - rankKind(b.kind) || b.examples.current - a.examples.current);
}

/**
 * Neutral values (white, black, greys, default system fonts) rarely carry recognition, even
 * when used consistently: white text on a dark ground is the sensible choice, not a signature.
 */
export function neutral(subject: string) {
  const hex = subject.match(/#([0-9a-f]{6})/i)?.[1];
  if (hex) {
    const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16));
    return Math.max(r, g, b) - Math.min(r, g, b) < 28;
  }
  return /^font:(arial|helvetica( neue)?|inter|roboto|open sans|times( new roman)?|georgia|system ui|segoe ui|calibri|verdana|sf pro.*)$/.test(normalize(subject).replace(/^font /, "font:"));
}

const kindOrder = Object.keys(kinds) as Kind[];
export const rankKind = (k: Kind) => kindOrder.indexOf(k);

export interface Conflict {
  key: string;
  scopeId: string;
  dimension: string;
  type: "statements" | "guide-vs-practice" | "generations" | "inheritance";
  summary: string;
  items: string[];
  evidence: { sourceId: string; locator?: string }[];
}

/** Contradictions that should stay visible instead of being averaged away. */
export function conflicts(state: State, scopeId: string, ps = patterns(state, scopeId)): Conflict[] {
  const out: Conflict[] = [];
  const mine = [...state.insights.values()].filter(i => usable(i) && scopesOf(state, i).includes(scopeId));

  // Two binding statements for the same role with different values.
  const bindings = mine.filter(i => i.basis === "stated" && i.kind === "binding" && i.role);
  const byRole = new Map<string, Insight[]>();
  for (const i of bindings) {
    const k = i.dimension + "|" + normalize(i.role!) + "|" + contextLabel(i.context);
    (byRole.get(k) ?? byRole.set(k, []).get(k)!).push(i);
  }
  for (const [k, list] of byRole) {
    const subjects = new Set(list.map(i => normalize(i.subject ?? i.statement)));
    if (subjects.size > 1) out.push({ key: "statements:" + k, scopeId, dimension: list[0].dimension, type: "statements",
      summary: "Widersprüchliche verbindliche Angaben für „" + list[0].role + "“: " + list.map(i => i.subject ?? i.statement).join(" / "),
      items: list.map(i => i.id), evidence: list.flatMap(i => i.evidence.map(e => ({ sourceId: e.sourceId, locator: e.locator }))) });
  }

  // Guide says X for a role, practice mostly shows something else.
  for (const p of ps.filter(p => p.kindBasis === "stated" && (p.kind === "binding" || p.kind === "signature") && p.role)) {
    const rivals = ps.filter(q => q !== p && q.dimension === p.dimension && q.exclusivity && normalize(q.exclusivity.role) === normalize(p.role!) && q.examples.current >= 2);
    const of = rivals[0]?.exclusivity?.of ?? 0;
    const filled = p.exclusivity && normalize(p.exclusivity.role) === normalize(p.role!) ? p.exclusivity.filled : 0;
    if (rivals.length && of >= 3 && filled / of < 0.5) out.push({ key: "practice:" + p.key, scopeId, dimension: p.dimension, type: "guide-vs-practice",
      summary: "Vorgabe „" + p.subject + "“ für „" + p.role + "“, in der Praxis meist " + rivals.map(r => r.subject).join(", ") + " (" + (of - filled) + " von " + of + ").",
      items: [...p.insights, ...rivals.flatMap(r => r.insights)], evidence: [] });
  }

  // Generations: competing subjects in the same role that never share an example.
  for (const dim of ["typography", "logo", "color"]) {
    const cands = ps.filter(p => p.dimension === dim && p.role && p.examples.current >= 2 && p.kind !== "contextual");
    const exOf = (p: Pattern) => new Set(p.insights.flatMap(id => state.insights.get(id)!.evidence
      .filter(e => eraOf[state.sources.get(e.sourceId)?.status ?? "unknown"] === "current").map(exampleKey)));
    for (let a = 0; a < cands.length; a++) for (let b = a + 1; b < cands.length; b++) {
      const A = cands[a], B = cands[b];
      if (normalize(A.role!) !== normalize(B.role!)) continue;
      if (dim === "color" && !/titel|title|headline|grund|ground|prim/.test(normalize(A.role!))) continue;
      const ea = exOf(A), eb = exOf(B);
      if ([...ea].some(x => eb.has(x))) continue;
      const sa = sourcesOf(state, A), sb = sourcesOf(state, B);
      if ([...sa].some(x => sb.has(x))) continue;
      out.push({ key: "generations:" + A.key + "~" + B.key, scopeId, dimension: dim, type: "generations",
        summary: "Zwei Stände für „" + A.role + "“: " + A.subject + " (" + A.examples.current + " Beispiele" + range(A) + ") und " +
          B.subject + " (" + B.examples.current + range(B) + "). Sie kommen nie gemeinsam vor. Alter und neuer Stand, zwei Teilmarken oder zwei Kontexte?",
        items: [...A.insights, ...B.insights],
        evidence: [...sa, ...sb].slice(0, 6).map(sourceId => ({ sourceId })) });
    }
  }
  return out;
}

function sourcesOf(state: State, p: Pattern) {
  return new Set(p.insights.flatMap(id => state.insights.get(id)!.evidence.map(e => e.sourceId)));
}
const range = (p: Pattern) => p.dates?.from ? ", " + (p.dates.from === p.dates.to ? p.dates.from : p.dates.from + " bis " + p.dates.to) : "";

/**
 * Suggests design inheritance per dimension by comparing what a child and its parent
 * actually show. Only a suggestion; the person decides.
 */
export function inheritanceHints(state: State, scopeId: string) {
  const scope = state.scopes.get(scopeId);
  if (!scope?.parentId) return [];
  const child = patterns(state, scopeId);
  const parent = patterns(state, scope.parentId);
  const dims = new Set(child.filter(p => p.examples.current >= 2 || p.kindBasis === "stated").map(p => p.dimension));
  const out: { dimension: string; declared: Inherit; suggested: Inherit; shared: string[]; own: string[]; why: string }[] = [];
  for (const d of dims) {
    const mine = child.filter(p => p.dimension === d && p.era === "current" && (p.examples.current >= 2 || p.kindBasis === "stated"));
    const theirs = new Set(parent.filter(p => p.dimension === d && p.era === "current" && p.kind !== "exception").map(p => normalize(p.subject)));
    if (!mine.length || !theirs.size) continue;
    const shared = mine.filter(p => theirs.has(normalize(p.subject))).map(p => p.subject);
    const own = mine.filter(p => !theirs.has(normalize(p.subject))).map(p => p.subject);
    const ratio = shared.length / mine.length;
    const suggested: Inherit = ratio >= 0.6 ? "yes" : ratio <= 0.2 ? "no" : "partial";
    out.push({ dimension: d, declared: inheritMode(scope, d), suggested, shared, own,
      why: shared.length + " von " + mine.length + " belegten Merkmalen teilt „" + scope.name + "“ mit der übergeordneten Ebene." });
  }
  return out;
}
