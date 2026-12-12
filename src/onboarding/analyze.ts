import { classify } from "@/headless/sources";
import { visualGroups, type Visual } from "@/headless/visual-groups";
import { formatOf } from "./formats";
import { normalizeText, type DecisionInput, type Element, type NodeInput, type PartRef, type Relation } from "./schema";
import { active, hash, partKey, type CaseFile, type Decision, type StoredPart } from "./state";

/**
 * The analysis is a pure function of the case file. It is recomputed on every call,
 * so a new source, a correction or a revoked answer changes the result immediately and
 * nothing computed is ever stored as fact.
 */

// ---------- statuses ----------

export type Status = "current" | "candidate" | "reference" | "contextual" | "legacy" | "draft" | "external" | "rejected" | "duplicate";
const evidenceStatuses: Status[] = ["current", "candidate", "reference", "contextual"];
export interface Signal { kind: string; detail: string }
export interface Triage {
  ref: PartRef; status: Status; basis: "person" | "guideline" | "name" | "content" | "similarity" | "default";
  confidence: "high" | "medium" | "low"; signals: Signal[]; duplicateOf?: PartRef; counts: boolean;
}

const ref = (p: StoredPart): PartRef => ({ sourceId: p.sourceId, partId: p.id });
const keyOf = (r: PartRef) => partKey(r.sourceId, r.partId);
const rgb = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
export const isNeutral = (subject: string) => {
  const m = /^color:(#[0-9a-f]{6})$/.exec(subject);
  if (!m) return false;
  const c = rgb(m[1]);
  return Math.max(...c) - Math.min(...c) < 28;
};

/** Explicit elements plus what the measurement already says. */
export function elementsOf(p: StoredPart): Element[] {
  const out: Element[] = [...p.elements];
  const v = p.visual;
  const add = (subject: string, dimension: string, role: string) => {
    if (!out.some(e => e.subject === subject && e.role === role)) out.push({ subject, dimension, role, basis: "measured" });
  };
  if (v?.family) add("font:" + normalizeText(v.family), "typography", "headline");
  if (v?.ground) add("color:" + v.ground.toLowerCase(), "color", "ground");
  if (v?.foreground) add("color:" + v.foreground.toLowerCase(), "color", "headline-color");
  if (v?.accent) add("color:" + v.accent.toLowerCase(), "color", "accent");
  return out;
}

function latestDate(p: StoredPart, file: CaseFile) {
  const dates = [...p.dates, ...(file.sources.get(p.sourceId)?.dates ?? [])].filter(d => d.meaning !== "valid-until");
  return dates.sort((a, b) => b.value.localeCompare(a.value))[0];
}

function similarCopy(a?: Visual, b?: Visual) {
  if (!a || !b) return false;
  if (a.fingerprint && a.fingerprint === b.fingerprint) return true;
  if (!a.grid || !b.grid || !a.palette?.length || !b.palette?.length) return false;
  if (!a.grid.every((n, i) => Math.abs(n - b.grid![i]) <= 2)) return false;
  const top = (v: Visual) => v.palette!.slice(0, 2).map(c => c.toLowerCase()).sort();
  const [x, y] = [top(a), top(b)];
  return x.length === y.length && x.every((c, i) => rgb(c).every((n, j) => Math.abs(n - rgb(y[i])[j]) <= 5));
}

function triageAll(file: CaseFile, decisions: Decision[]) {
  const parts = [...file.parts.values()];
  const result = new Map<string, Triage>();
  const personal = new Map<string, { status: Status; id: string }>();
  for (const d of decisions) {
    if (d.decision.type === "status") {
      const status = d.decision.status;
      for (const r of d.decision.parts) personal.set(keyOf(r), { status, id: d.id });
      for (const s of d.decision.sourceIds) for (const p of parts) if (p.sourceId === s) {
        if (!d.decision.parts.length || !personal.has(partKey(p.sourceId, p.id))) personal.set(partKey(p.sourceId, p.id), { status, id: d.id });
      }
    }
  }
  for (const p of parts) {
    const source = file.sources.get(p.sourceId)!;
    const signals: Signal[] = [];
    const k = partKey(p.sourceId, p.id);
    const named = classify([source.title, ...p.path, p.locator]);
    if (named.signals.length) signals.push({ kind: "name", detail: named.signals.join(", ") });
    const date = latestDate(p, file);
    if (date) signals.push({ kind: "date", detail: date.value + " (" + date.basis + ")" });
    if (p.styles.length) signals.push({ kind: "styles", detail: p.styles.length + " verwendete Styles oder Komponenten" });
    if (p.foreignBrand) signals.push({ kind: "foreign-brand", detail: p.foreignBrand });
    if (source.role !== "unknown") signals.push({ kind: "source-role", detail: source.role });
    const own = personal.get(k);
    let t: Omit<Triage, "counts" | "ref">;
    if (own) t = { status: own.status, basis: "person", confidence: "high", signals: [...signals, { kind: "decision", detail: own.id }] };
    else if (p.foreignBrand) t = { status: "external", basis: "content", confidence: "high", signals };
    else if (named.bucket === "external" || source.role === "moodboard") t = { status: "external", basis: "name", confidence: "medium", signals };
    else if (source.role === "guideline" || named.bucket === "guide") t = { status: "reference", basis: "name", confidence: "medium", signals };
    else if (named.bucket === "conflict") t = { status: "candidate", basis: "name", confidence: "low", signals: [...signals, { kind: "conflict", detail: "Benennung nennt aktuell und veraltet zugleich." }] };
    else if (named.bucket === "legacy" || source.role === "archive") t = { status: "legacy", basis: "name", confidence: "medium", signals };
    else if (named.bucket === "draft") t = { status: "draft", basis: "name", confidence: "medium", signals };
    else if (named.bucket === "contextual" || p.context.campaign) t = { status: "contextual", basis: p.context.campaign ? "content" : "name", confidence: "medium", signals };
    else if (named.bucket === "current") t = { status: "current", basis: "name", confidence: "medium", signals };
    else t = { status: "candidate", basis: "default", confidence: "low", signals };
    result.set(k, { ref: ref(p), ...t, counts: false });
  }

  // Duplicates: same image, same fingerprint or a near-identical export. The best placed copy represents the group.
  const rank: Record<Status, number> = { reference: 0, current: 1, contextual: 2, candidate: 3, draft: 4, legacy: 5, rejected: 6, external: 7, duplicate: 8 };
  const order = [...parts].sort((a, b) => {
    const ta = result.get(partKey(a.sourceId, a.id))!, tb = result.get(partKey(b.sourceId, b.id))!;
    return rank[ta.status] - rank[tb.status] || (latestDate(b, file)?.value ?? "").localeCompare(latestDate(a, file)?.value ?? "")
      || keyOf(ref(a)).localeCompare(keyOf(ref(b)));
  });
  const reps: StoredPart[] = [];
  for (const p of order) {
    const t = result.get(partKey(p.sourceId, p.id))!;
    if (t.basis === "person") { reps.push(p); continue; }
    const same = reps.find(r => (p.image && r.image === p.image) || similarCopy(p.visual, r.visual));
    if (same) {
      t.signals.push({ kind: "copy", detail: same.sourceId + " · " + same.locator });
      t.duplicateOf = ref(same);
      t.status = "duplicate";
      t.basis = "similarity";
    } else reps.push(p);
  }
  for (const t of result.values()) t.counts = evidenceStatuses.includes(t.status);
  return result;
}

// ---------- architecture ----------

export interface Node extends Omit<NodeInput, "aliases" | "inherits"> {
  aliases: string[]; inherits: Record<string, "yes" | "partial" | "no" | "unknown">; decisionIds: string[]; children: string[];
}

function nodesOf(decisions: Decision[]) {
  const nodes = new Map<string, Node>();
  for (const d of decisions) {
    if (d.decision.type !== "node") continue;
    const n = d.decision.node;
    const old = nodes.get(n.id);
    nodes.set(n.id, { ...n, aliases: n.aliases ?? [], inherits: { ...(old?.inherits ?? {}), ...(n.inherits ?? {}) },
      decisionIds: [...(old?.decisionIds ?? []), d.id], children: [] });
  }
  for (const d of decisions) {
    if (d.decision.type !== "inherit") continue;
    const n = nodes.get(d.decision.nodeId);
    if (n) { n.inherits[d.decision.dimension] = d.decision.value; n.decisionIds.push(d.id); }
  }
  for (const n of nodes.values()) {
    // Unknown parents and cycles are dropped, never guessed.
    const seen = new Set([n.id]);
    let p = n.parentId;
    while (p) {
      if (seen.has(p) || !nodes.has(p)) { n.parentId = undefined; break; }
      seen.add(p);
      p = nodes.get(p)!.parentId;
    }
  }
  for (const n of nodes.values()) if (n.parentId) nodes.get(n.parentId)!.children.push(n.id);
  return nodes;
}

const ancestors = (nodes: Map<string, Node>, id: string) => {
  const out: string[] = [];
  let p = nodes.get(id)?.parentId;
  while (p) { out.push(p); p = nodes.get(p)?.parentId; }
  return out;
};

/** Most specific named node wins. Siblings stay ambiguous. Body text is never used: a mention is not a style. */
function nameMatch(nodes: Map<string, Node>, p: StoredPart, file: CaseFile) {
  // The innermost level that names a node decides: a page "Kinderbande" inside a file "Lichtwerk" belongs to Kinderbande.
  const levels = [file.sources.get(p.sourceId)!.title, ...p.path, p.locator].reverse();
  for (const level of levels) {
    const text = " " + normalizeText(level) + " ";
    const hits = [...nodes.values()].filter(n => [n.name, ...n.aliases].map(normalizeText).some(x => x && text.includes(" " + x + " ")));
    if (!hits.length) continue;
    return hits.filter(h => !hits.some(o => ancestors(nodes, o.id).includes(h.id))).map(h => h.id);
  }
  return [];
}

export interface Cluster { id: string; parts: PartRef[]; evidence: string[]; nodeIds: string[]; statuses: Partial<Record<Status, number>>; lastDate?: string; firstDate?: string }

// ---------- insights ----------

export type Kind = "fixed-value" | "confirmed" | "principle" | "tendency" | "hypothesis" | "exception" | "freedom" | "open";
export interface Insight {
  key: string; nodeId: string; subject: string; dimension: string; role?: string;
  kind: Kind;
  frequency: { observed: number; measured: number };
  roles: Record<string, number>; roleConsistency: number; exclusiveRole: boolean; neutral: boolean;
  area?: number; contexts: string[]; sources: number; sharedAcross?: { nodes: number; of: number };
  provenance: { measured: number; observed: number; stated: number; person: number };
  lastSeen?: string; firstSeen?: string;
  significance: { confirmed?: string; strength?: string; hint: "signature-candidate" | "core-candidate" | "single-occurrence" | "none"; reason: string };
  confidence: "high" | "medium" | "low";
  approval: { decisionIds: string[]; by?: "person" | "guideline" };
  evidence: (PartRef & { locator: string; where: string; hasImage: boolean })[];
  relations: (Relation & { count: number; basis: "observed" | "person" | "guideline" })[];
  inherited?: { from: string; value: "yes" | "partial" };
  /** Seen in parts assigned to this node itself, not only in a child. */
  direct: boolean;
}

export interface Principle { nodeId: string; dimension: string; text: string; why?: string; kind: "value" | "principle" | "freedom" | "hypothesis"; basis: "stated" | "person" | "inferred"; evidence: PartRef[]; decisionId?: string; binding: boolean }

export interface QuestionOption { id: string; label: string; decisions: DecisionInput[] }
export interface Question {
  id: string; kind: string; nodeId?: string; question: string; why: string; meanwhile: string;
  parts: (PartRef & { locator: string; where: string; hasImage: boolean })[]; options: QuestionOption[]; priority: number;
}

export function analyze(file: CaseFile) {
  const decisions = active(file);
  const nodes = nodesOf(decisions);
  const triage = triageAll(file, decisions);
  const parts = [...file.parts.values()];
  const part = (r: PartRef) => file.parts.get(keyOf(r));
  const show = (r: PartRef) => {
    const p = part(r);
    return { ...r, locator: p?.locator ?? r.partId, where: [...(p?.path.slice(-1) ?? []), p?.locator ?? r.partId].join(" · "), hasImage: !!p?.image };
  };

  // Generation answers: the answered part's world is an earlier state.
  const visualPool = parts.filter(p => !["external", "rejected", "duplicate"].includes(triage.get(partKey(p.sourceId, p.id))!.status));
  const groups = visualGroups(visualPool.map(p => ({ visual: p.visual })),
    visualPool.map(p => ({ source: p.sourceId, productIds: [], bucket: triage.get(partKey(p.sourceId, p.id))!.status === "contextual" ? "contextual" : "current" })), []);
  const clusterOf = new Map<string, string>();
  const rawClusters = [...groups.groups.map(g => ({ indices: g.indices, evidence: g.evidence })),
    ...groups.isolated.map(i => ({ indices: [i], evidence: [] as string[] }))];
  const clusters: Cluster[] = rawClusters.map(c => {
    const refs = c.indices.map(i => ref(visualPool[i]));
    const id = "w-" + hash(refs.map(keyOf).sort()).slice(0, 8);
    refs.forEach(r => clusterOf.set(keyOf(r), id));
    return { id, parts: refs, evidence: c.evidence, nodeIds: [], statuses: {} };
  });
  for (const d of decisions) {
    if (d.decision.type !== "same-identity" || d.decision.answer !== "earlier-generation") continue;
    const cid = clusterOf.get(keyOf(d.decision.a));
    const members = cid ? clusters.find(c => c.id === cid)!.parts : [d.decision.a];
    for (const r of members) {
      const t = triage.get(keyOf(r));
      if (t && t.basis !== "person") Object.assign(t, { status: "legacy", basis: "person", confidence: "high", counts: false,
        signals: [...t.signals, { kind: "decision", detail: d.id + " früherer Stand" }] });
    }
  }

  // Assignment: decision, explicit source mapping, name, then visual similarity (marked as such).
  const assigned = new Map<string, { nodeId: string; basis: "person" | "source" | "name" | "similarity" }>();
  const ambiguous = new Map<string, string[]>();
  for (const d of decisions) if (d.decision.type === "assign" && nodes.has(d.decision.nodeId))
    for (const r of d.decision.parts) assigned.set(keyOf(r), { nodeId: d.decision.nodeId, basis: "person" });
  for (const p of parts) {
    const k = partKey(p.sourceId, p.id);
    if (assigned.has(k)) continue;
    const explicit = p.nodeIds.filter(id => nodes.has(id));
    if (explicit.length === 1) { assigned.set(k, { nodeId: explicit[0], basis: "source" }); continue; }
    const named = nameMatch(nodes, p, file);
    if (named.length === 1) assigned.set(k, { nodeId: named[0], basis: "name" });
    else if (named.length > 1 || explicit.length > 1) ambiguous.set(k, explicit.length > 1 ? explicit : named);
  }
  for (const c of clusters) {
    const owners = new Set(c.parts.flatMap(r => {
      const a = assigned.get(keyOf(r));
      return a && triage.get(keyOf(r))!.counts ? [a.nodeId] : [];
    }));
    if (owners.size !== 1) continue;
    const owner = [...owners][0];
    for (const r of c.parts) if (!assigned.has(keyOf(r)) && !ambiguous.has(keyOf(r))) assigned.set(keyOf(r), { nodeId: owner, basis: "similarity" });
  }
  for (const c of clusters) {
    c.nodeIds = [...new Set(c.parts.flatMap(r => assigned.get(keyOf(r))?.nodeId ?? []))].sort();
    for (const r of c.parts) {
      const s = triage.get(keyOf(r))!.status;
      c.statuses[s] = (c.statuses[s] ?? 0) + 1;
      const d = latestDate(part(r)!, file)?.value;
      if (d) {
        if (!c.lastDate || d > c.lastDate) c.lastDate = d;
        if (!c.firstDate || d < c.firstDate) c.firstDate = d;
      }
    }
  }

  // Members: own parts and descendants without an own identity.
  const members = (nodeId: string): StoredPart[] => {
    const ids = new Set<string>([nodeId]);
    const walk = (id: string) => nodes.get(id)?.children.forEach(c => { if (!nodes.get(c)!.ownIdentity) { ids.add(c); walk(c); } });
    walk(nodeId);
    return parts.filter(p => {
      const a = assigned.get(partKey(p.sourceId, p.id));
      return a && ids.has(a.nodeId);
    });
  };
  const counted = (ps: StoredPart[]) => ps.filter(p => triage.get(partKey(p.sourceId, p.id))!.counts);

  const memo = new Map<string, Insight[]>();
  function insightsFor(nodeId: string): Insight[] {
    if (!memo.has(nodeId)) memo.set(nodeId, computeInsights(nodeId));
    return memo.get(nodeId)!;
  }
  function computeInsights(nodeId: string): Insight[] {
    const ps = counted(members(nodeId));
    const node = nodes.get(nodeId);
    const childIds = node ? node.children.filter(c => !nodes.get(c)!.ownIdentity) : [];
    const measuredDims = new Map<string, number>();
    type Acc = { subject: string; dimension: string; parts: StoredPart[]; roles: Record<string, number>; areas: number[]; basis: Element["basis"][]; nodes: Set<string> };
    const acc = new Map<string, Acc>();
    for (const p of ps) {
      const els = elementsOf(p);
      for (const dim of new Set(els.map(e => e.dimension))) measuredDims.set(dim, (measuredDims.get(dim) ?? 0) + 1);
      const seen = new Set<string>();
      for (const e of els) {
        const a = acc.get(e.subject) ?? { subject: e.subject, dimension: e.dimension, parts: [], roles: {}, areas: [], basis: [], nodes: new Set() };
        if (!seen.has(e.subject)) { a.parts.push(p); seen.add(e.subject); }
        const role = e.role ?? "unspecified";
        a.roles[role] = (a.roles[role] ?? 0) + 1;
        if (e.area !== undefined) a.areas.push(e.area);
        a.basis.push(e.basis);
        a.nodes.add(assigned.get(partKey(p.sourceId, p.id))!.nodeId);
        acc.set(e.subject, a);
      }
    }
    // Who else plays the same role? Exclusivity is about roles, not about counts.
    const dominant = (roles: Record<string, number>) => Object.entries(roles).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    const byRole = new Map<string, string[]>();
    for (const a of acc.values()) {
      const [role] = dominant(a.roles);
      const k = a.dimension + "/" + role;
      byRole.set(k, [...(byRole.get(k) ?? []), a.subject]);
    }
    const guidelineText = ps.filter(p => triage.get(partKey(p.sourceId, p.id))!.status === "reference")
      .map(p => " " + normalizeText(p.text + " " + p.statements.map(s => s.text + " " + (s.quote ?? "")).join(" ")) + " ").join(" ");
    const out: Insight[] = [];
    for (const a of acc.values()) {
      const [role, roleCount] = dominant(a.roles);
      const occurrences = Object.values(a.roles).reduce((s, n) => s + n, 0);
      const neutral = isNeutral(a.subject);
      // Competitors in the same role only count if they recur. A one-off does not break a rule, it questions it.
      const rivals = (byRole.get(a.dimension + "/" + role) ?? []).filter(x => x !== a.subject && !isNeutral(x) && acc.get(x)!.parts.length >= 2);
      const exclusiveRole = !["unspecified", "palette"].includes(role) && !rivals.length;
      const value = a.subject.replace(/^[a-z-]+:/, "");
      const stated = guidelineText.includes(" " + normalizeText(value) + " ") ? 1 : 0;
      const sig = decisions.filter(d => d.decision.type === "significance" && d.decision.subject === a.subject
        && d.decision.nodeId === nodeId
        && (!d.decision.role || d.decision.role === role)).at(-1);
      const s = sig?.decision.type === "significance" ? sig.decision : undefined;
      const dates = a.parts.map(p => latestDate(p, file)?.value).filter((x): x is string => !!x).sort();
      const contexts = [...new Set(a.parts.flatMap(p => [p.context.campaign, p.context.medium, p.context.application].filter((x): x is string => !!x)))];
      const measured = measuredDims.get(a.dimension) ?? a.parts.length;
      const observed = a.parts.length;
      const consistency = Math.round(roleCount / occurrences * 100) / 100;
      let hint: Insight["significance"]["hint"] = "none";
      let reason = "Häufigkeit und Rolle ohne besondere Auffälligkeit. Bedeutung offen.";
      if (!neutral && exclusiveRole && consistency >= 0.75 && observed >= 2 && observed / measured >= 0.6) {
        hint = "core-candidate";
        reason = "Trägt die Rolle " + role + " in " + observed + " von " + measured + " Beispielen. Häufig und konsistent, Bedeutung trotzdem offen.";
      } else if (!neutral && exclusiveRole && consistency >= 0.75 && observed >= 2) {
        hint = "signature-candidate";
        reason = "Einzige " + role + " in " + observed + " von " + measured + " Beispielen, Rolle zu " + Math.round(consistency * 100) + " % gleich. Selten heißt hier nicht unwichtig.";
      } else if (!neutral && observed === 1 && measured >= 3 && !stated) {
        hint = "single-occurrence";
        reason = "Nur in einem von " + measured + " Beispielen. Bedeutung unklar, bis jemand sie erklärt.";
      }
      const kind: Kind = s?.significance === "exception" ? "exception"
        : s?.strength === "fixed" || (stated && guidelineBinding(ps, value)) ? "fixed-value"
        : s?.significance === "unclear" ? "open"
        : s ? "confirmed"
        : observed >= 2 && consistency >= 0.6 ? "tendency" : "hypothesis";
      const relations = relationsFor(ps, decisions, nodeId, a.subject);
      const evidence = a.parts.slice().sort((x, y) => Number(!!y.image) - Number(!!x.image)).slice(0, 6).map(p => show(ref(p)));
      out.push({
        key: nodeId + "/" + a.subject, nodeId, subject: a.subject, dimension: a.dimension, role, kind,
        frequency: { observed, measured }, roles: a.roles, roleConsistency: consistency, exclusiveRole, neutral,
        ...(a.areas.length ? { area: a.areas.sort((x, y) => x - y)[Math.floor(a.areas.length / 2)] } : {}),
        contexts, sources: new Set(a.parts.map(p => p.sourceId)).size,
        ...(childIds.length > 1 ? { sharedAcross: { nodes: [...a.nodes].filter(n => childIds.includes(n)).length, of: childIds.length } } : {}),
        provenance: { measured: a.basis.filter(b => b === "measured").length, observed: a.basis.filter(b => b === "observed").length, stated, person: s ? 1 : 0 },
        ...(dates.length ? { firstSeen: dates[0], lastSeen: dates.at(-1) } : {}),
        significance: { ...(s ? { confirmed: s.significance, ...(s.strength ? { strength: s.strength } : {}) } : {}), hint, reason },
        confidence: s || stated ? "high" : observed >= 3 && consistency >= 0.75 ? "medium" : "low",
        approval: { decisionIds: sig ? [sig.id] : [], ...(sig ? { by: sig.by } : stated ? { by: "guideline" as const } : {}) },
        evidence, relations, direct: a.nodes.has(nodeId),
      });
    }
    return out.sort((x, y) => x.dimension.localeCompare(y.dimension) || y.frequency.observed - x.frequency.observed || x.subject.localeCompare(y.subject));
  }

  function principlesFor(nodeId: string): Principle[] {
    const ps = counted(members(nodeId));
    const out: Principle[] = [];
    for (const p of ps) for (const s of p.statements) {
      const guideline = triage.get(partKey(p.sourceId, p.id))!.status === "reference";
      const basis = s.basis === "stated" && guideline ? "stated" as const : "inferred" as const;
      const existing = out.find(o => normalizeText(o.text) === normalizeText(s.text) && o.dimension === s.dimension);
      if (existing) { existing.evidence.push(ref(p)); continue; }
      out.push({ nodeId, dimension: s.dimension, text: s.text, ...(s.why ? { why: s.why } : {}),
        kind: basis === "inferred" ? "hypothesis" : s.binding ? "value" : "principle", basis, evidence: [ref(p)], binding: basis === "stated" && s.binding });
    }
    for (const d of decisions) if (d.decision.type === "statement" && d.decision.nodeId === nodeId)
      out.push({ nodeId, dimension: d.decision.dimension, text: d.decision.text, why: d.decision.why, kind: d.decision.kind,
        basis: d.by === "guideline" ? "stated" : "person", evidence: [], decisionId: d.id, binding: d.decision.kind === "value" });
    return out;
  }

  // Inheritance: declared per dimension, suggested from overlap, never assumed.
  /** What a parent passes on: its own evidence and what at least two children share. One child's colour is not family DNA. */
  function dnaOf(parentId: string) {
    return insightsFor(parentId).filter(i => i.direct || !i.sharedAcross || i.sharedAcross.nodes >= 2);
  }

  function inheritanceFor(nodeId: string) {
    const n = nodes.get(nodeId);
    if (!n?.parentId) return [];
    const mine = insightsFor(nodeId), all = insightsFor(n.parentId), theirs = dnaOf(n.parentId);
    const dims = [...new Set([...mine, ...all].map(i => i.dimension))].sort();
    return dims.map(dimension => {
      const a = new Set(mine.filter(i => i.dimension === dimension && !i.neutral).map(i => i.subject));
      const b = new Set(theirs.filter(i => i.dimension === dimension && !i.neutral).map(i => i.subject));
      const others = all.some(i => i.dimension === dimension && !i.neutral && !a.has(i.subject));
      const shared = [...a].filter(x => b.has(x));
      const declared = n.inherits[dimension] ?? n.inherits["*"] ?? "unknown";
      const suggested = !a.size ? "unknown" : !b.size ? (others ? "no" : "unknown") : shared.length === a.size ? "yes" : shared.length ? "partial" : "no";
      return { dimension, declared, suggested, shared, own: [...a].filter(x => !b.has(x)) };
    });
  }

  /** The profile an agent works with: own evidence plus what is declared as inherited. */
  function profile(nodeId: string) {
    const own = insightsFor(nodeId);
    const inherited: Insight[] = [];
    const open: string[] = [];
    let child = nodes.get(nodeId);
    const seen = new Set<string>();
    while (child?.parentId && !seen.has(child.parentId)) {
      seen.add(child.parentId);
      const parentInsights = dnaOf(child.parentId);
      for (const i of parentInsights) {
        const value = child.inherits[i.dimension] ?? child.inherits["*"] ?? "unknown";
        if (value === "unknown") { if (!open.includes(i.dimension)) open.push(i.dimension); continue; }
        if (value === "no") continue;
        if (own.some(o => o.subject === i.subject) || inherited.some(o => o.subject === i.subject)) continue;
        if (value === "partial" && own.some(o => o.dimension === i.dimension && o.role === i.role)) continue;
        inherited.push({ ...i, inherited: { from: child.parentId, value } });
      }
      child = nodes.get(child.parentId);
    }
    const principles = principlesFor(nodeId);
    const references = decisions.filter(d => d.decision.type === "reference" && d.decision.nodeId === nodeId).map(d => {
      const r = d.decision as Extract<DecisionInput, { type: "reference" }>;
      return { decisionId: d.id, ...show(r.part), take: r.take, notFor: r.notFor, takeNote: r.takeNote, avoid: r.avoid, medium: r.medium, allowModel: r.allowModel, by: d.by };
    });
    const preferences = decisions.filter(d => d.decision.type === "prefer").flatMap(d => {
      const r = d.decision as Extract<DecisionInput, { type: "prefer" }>;
      return assigned.get(keyOf(r.better))?.nodeId === nodeId ? [{ decisionId: d.id, better: show(r.better), over: r.over.map(show), aspect: r.aspect, reason: d.reason }] : [];
    });
    const all = [...own, ...inherited];
    const covered = new Set(all.map(i => i.dimension).concat(principles.map(p => p.dimension)));
    const freedoms = principles.filter(p => p.kind === "freedom");
    return {
      node: n(nodeId),
      fixedValues: all.filter(i => i.kind === "fixed-value"),
      confirmed: all.filter(i => i.kind === "confirmed"),
      principles: principles.filter(p => p.kind === "principle" || p.kind === "value"),
      tendencies: all.filter(i => i.kind === "tendency"),
      hypotheses: [...all.filter(i => i.kind === "hypothesis"), ...principles.filter(p => p.kind === "hypothesis")],
      exceptions: all.filter(i => i.kind === "exception"),
      unclear: all.filter(i => i.kind === "open"),
      signatures: all.filter(i => i.significance.confirmed === "signature" || i.significance.hint === "signature-candidate")
        .map(i => ({ subject: i.subject, role: i.role, confirmed: i.significance.confirmed === "signature", reason: i.significance.reason })),
      freedoms: [...freedoms, ...["composition", "imagery", "space", "voice"].filter(d => !covered.has(d))
        .map(d => ({ dimension: d, text: "Keine Belege. Spielraum, bis die Marke etwas festlegt.", kind: "freedom" as const, basis: "inferred" as const }))],
      relations: all.flatMap(i => i.relations.map(r => ({ ...r, nodeId: i.nodeId }))),
      references, preferences,
      inheritance: { declared: nodes.get(nodeId)?.inherits ?? {}, open, suggestions: inheritanceFor(nodeId) },
      history: historyFor(nodeId),
    };
  }

  function historyFor(nodeId: string) {
    const old = parts.filter(p => assigned.get(partKey(p.sourceId, p.id))?.nodeId === nodeId && triage.get(partKey(p.sourceId, p.id))!.status === "legacy");
    if (!old.length) return null;
    const subjects = [...new Set(old.flatMap(p => elementsOf(p).map(e => e.subject)))].slice(0, 12);
    return { parts: old.length, subjects, note: "Früherer Stand. Nicht als aktuelle Marke verwenden, nur zum Vergleich." };
  }

  function n(id: string) {
    const x = nodes.get(id);
    return x ? { id: x.id, name: x.name, kind: x.kind, parentId: x.parentId, ownIdentity: x.ownIdentity ?? false, active: x.active, children: x.children } : { id, name: id, kind: "unknown" };
  }

  // ---------- conflicts between guideline and practice ----------
  function conflictsFor(nodeId: string) {
    const ps = counted(members(nodeId));
    const guide = ps.filter(p => triage.get(partKey(p.sourceId, p.id))!.status === "reference");
    const practice = ps.filter(p => triage.get(partKey(p.sourceId, p.id))!.status !== "reference");
    const out: { role: string; dimension: string; guideline: string; practice: string; guideParts: PartRef[]; practiceParts: PartRef[] }[] = [];
    for (const g of guide) for (const e of elementsOf(g)) {
      if (!e.role || e.role === "palette" || isNeutral(e.subject)) continue;
      const same = practice.filter(p => elementsOf(p).some(x => x.role === e.role && x.dimension === e.dimension));
      const other = same.filter(p => !elementsOf(p).some(x => x.role === e.role && x.subject === e.subject));
      if (same.length >= 2 && other.length / same.length >= 0.75) {
        const counts = new Map<string, number>();
        for (const p of other) for (const x of elementsOf(p)) if (x.role === e.role && x.dimension === e.dimension) counts.set(x.subject, (counts.get(x.subject) ?? 0) + 1);
        const top = [...counts].sort((a, b) => b[1] - a[1])[0][0];
        if (out.some(c => c.role === e.role && c.guideline === e.subject)) continue;
        out.push({ role: e.role, dimension: e.dimension, guideline: e.subject, practice: top, guideParts: [ref(g)], practiceParts: other.slice(0, 3).map(ref) });
      }
    }
    return out;
  }

  // ---------- questions ----------
  const questions: Question[] = [];
  const dismissed = new Set(decisions.flatMap(d => d.decision.type === "dismiss" ? [d.decision.questionId] : []));
  const answered = new Set(decisions.flatMap(d => d.questionId ? [d.questionId] : []));
  const total = Math.max(1, parts.filter(p => triage.get(partKey(p.sourceId, p.id))!.counts).length);
  function ask(kind: string, key: string, base: number, affected: number, q: Omit<Question, "id" | "kind" | "priority">) {
    const id = "q-" + hash([kind, key]).slice(0, 12);
    if (dismissed.has(id) || answered.has(id) || questions.some(x => x.id === id)) return;
    questions.push({ id, kind, priority: Math.round((base * 0.6 + Math.min(1, affected / total) * 0.4) * 100) / 100, ...q });
  }
  const topLevel = [...nodes.values()].filter(x => !x.parentId || nodes.get(x.parentId)?.kind === "organisation");
  const label = (s: string) => s.replace(/^color:/, "").replace(/^font:/, "Schrift ").replace(/^[a-z-]+:/, "");
  const sample = (refs: PartRef[], k = 3) => refs.slice().sort((a, b) => Number(!!part(b)?.image) - Number(!!part(a)?.image)).slice(0, k).map(show);
  const slug = (s: string) => normalizeText(s).replace(/ /g, "-").replace(/[^a-z0-9-]/g, "").slice(0, 40) || "welt";

  // 1. Worlds without an owner, and nodes with more than one world.
  const liveClusters = clusters.filter(c => c.parts.some(r => triage.get(keyOf(r))!.counts));
  for (const c of liveClusters) {
    const live = c.parts.filter(r => triage.get(keyOf(r))!.counts);
    if (c.nodeIds.length || live.some(r => ambiguous.has(keyOf(r)))) continue;
    if (live.length < 2 && liveClusters.length > 1 && !nodes.size) continue;
    const id = "welt-" + c.id.slice(2, 6);
    const options: QuestionOption[] = topLevel.filter(t => t.kind !== "organisation").slice(0, 3).map(t => ({ id: "assign-" + t.id, label: "Gehört zu " + t.name, decisions: [{ type: "assign", parts: live, nodeId: t.id }] }));
    options.push({ id: "own", label: "Eigenständige Identität", decisions: [{ type: "node", node: { id, name: "Designwelt " + id.slice(5), kind: "identity", aliases: [], ownIdentity: true, inherits: {}, ...(topLevel.find(t => t.kind === "organisation") ? { parentId: topLevel.find(t => t.kind === "organisation")!.id } : {}) } }, { type: "assign", parts: live, nodeId: id }] });
    options.push({ id: "external", label: "Fremdes Material oder Moodboard", decisions: [{ type: "status", parts: live, sourceIds: [], status: "external" }] });
    options.push({ id: "legacy", label: "Früherer Stand", decisions: [{ type: "status", parts: live, sourceIds: [], status: "legacy" }] });
    ask("owner", c.id, 1, live.length, {
      question: "Zu welcher Marke gehört diese Designwelt?",
      why: "Ohne Zuordnung fließen " + live.length + " Motive in kein Markenprofil ein.",
      meanwhile: "Die Motive bleiben außerhalb jedes Profils.", parts: sample(live), options,
    });
  }
  for (const node of nodes.values()) {
    const worlds = liveClusters.filter(c => c.nodeIds.includes(node.id) && c.parts.filter(r => triage.get(keyOf(r))!.counts).length >= 1)
      .filter(c => c.parts.some(r => assigned.get(keyOf(r))?.nodeId === node.id));
    if (worlds.length < 2) continue;
    const sized = worlds.map(w => ({ w, live: w.parts.filter(r => triage.get(keyOf(r))!.counts && assigned.get(keyOf(r))?.nodeId === node.id) }))
      .filter(x => x.live.length).sort((a, b) => b.live.length - a.live.length);
    if (sized.length < 2) continue;
    // Within a node only worlds that differ in type and colour are questionable; shared type = shared DNA.
    const [main, ...rest] = sized;
    for (const other of rest.slice(0, 2)) {
      const fa = new Set(main.live.flatMap(r => elementsOf(part(r)!).filter(e => e.dimension === "typography").map(e => e.subject)));
      const fb = new Set(other.live.flatMap(r => elementsOf(part(r)!).filter(e => e.dimension === "typography").map(e => e.subject)));
      if ([...fb].some(x => fa.has(x))) continue;
      const a = other.live[0], b = main.live[0];
      const older = other.w.lastDate && main.w.firstDate && other.w.lastDate < main.w.firstDate;
      const decided = decisions.some(d => d.decision.type === "same-identity" && [keyOf(d.decision.a), keyOf(d.decision.b)].some(k => other.live.map(keyOf).includes(k)));
      if (decided) continue;
      const childId = slug(node.id + "-" + other.w.id.slice(2, 6)).slice(0, 60);
      ask(older ? "generation" : "same-identity", node.id + "/" + other.w.id, older ? 0.95 : 1, other.live.length, {
        nodeId: node.id,
        question: older
          ? "Ist diese Gestaltung von " + node.name + " ein früherer Stand? Sie ist älter (" + other.w.lastDate + ") als die übrigen Arbeiten (ab " + main.w.firstDate + ")."
          : "Gehören diese beiden Designwelten zur gleichen Marke " + node.name + "?",
        why: "Schrift und Farben unterscheiden sich. Bis zur Antwort mischt Langvas sie nicht, sondern wertet beide getrennt aus.",
        meanwhile: older ? "Beide zählen, das Datum allein entscheidet nichts." : "Beide zählen als " + node.name + ".",
        parts: [...sample(other.live, 2), ...sample(main.live, 2)],
        options: [
          { id: "same", label: "Ja, gleiche Marke", decisions: [{ type: "same-identity", a, b, answer: "same" }] },
          { id: "earlier", label: "Früherer Stand", decisions: [{ type: "same-identity", a, b, answer: "earlier-generation" }] },
          { id: "variant", label: "Eigene Variante mit gemeinsamer Herkunft", decisions: [
            { type: "node", node: { id: childId, name: node.name + " Variante", kind: "variant", parentId: node.id, aliases: [], inherits: {} } },
            { type: "assign", parts: other.live, nodeId: childId }, { type: "same-identity", a, b, answer: "variant" }] },
          { id: "separate", label: "Eigenständige Identität", decisions: [
            { type: "node", node: { id: childId, name: node.name + " Teilmarke", kind: "identity", parentId: node.parentId ?? node.id, aliases: [], inherits: {}, ownIdentity: true } },
            { type: "assign", parts: other.live, nodeId: childId }, { type: "same-identity", a, b, answer: "separate" }] },
        ],
      });
    }
  }

  // 2. Naming says current and old at once.
  for (const t of triage.values()) {
    if (t.basis === "person" || !t.signals.some(s => s.kind === "conflict")) continue;
    ask("source-status", keyOf(t.ref), 0.8, 1, {
      question: "Gilt dieses Motiv heute noch? Die Benennung sagt aktuell und veraltet zugleich.", why: "Widersprüchliche Benennung.",
      meanwhile: "Zählt als Kandidat mit niedriger Sicherheit.", parts: [show(t.ref)],
      options: (["current", "legacy", "draft"] as const).map(s => ({ id: s, label: { current: "Aktuell", legacy: "Veraltet", draft: "Entwurf" }[s], decisions: [{ type: "status", parts: [t.ref], sourceIds: [], status: s }] })),
    });
  }

  // 3. Per node: conflicts, signatures, single occurrences, inheritance, campaigns.
  const newest = parts.map(p => latestDate(p, file)?.value).filter((x): x is string => !!x).sort().at(-1);
  for (const node of nodes.values()) {
    if (node.kind === "organisation" && !counted(members(node.id)).length) continue;
    for (const c of conflictsFor(node.id)) {
      if (decisions.some(d => d.decision.type === "significance" && d.decision.nodeId === node.id && [c.guideline, c.practice].includes(d.decision.subject))) continue;
      ask("conflict", node.id + "/" + c.role + "/" + c.guideline, 0.9, c.practiceParts.length, {
        nodeId: node.id,
        question: "Der Leitfaden nennt " + label(c.guideline) + " für " + c.role + ", die Arbeiten nutzen meist " + label(c.practice) + ". Was gilt?",
        why: "Widersprüchliche Quellen. Ohne Antwort übernimmt Langvas keinen der beiden Werte als verbindlich.",
        meanwhile: "Beide bleiben Beobachtungen.", parts: [...c.guideParts.map(show), ...c.practiceParts.map(show)],
        options: [
          { id: "guideline", label: "Leitfaden gilt", decisions: [{ type: "significance", nodeId: node.id, subject: c.guideline, role: c.role, significance: "core", strength: "fixed" }] },
          { id: "practice", label: "Die Praxis gilt", decisions: [{ type: "significance", nodeId: node.id, subject: c.practice, role: c.role, significance: "core", strength: "strong" }] },
          { id: "context", label: "Hängt vom Einsatz ab", decisions: [{ type: "significance", nodeId: node.id, subject: c.practice, role: c.role, significance: "supporting", strength: "option" }] },
        ],
      });
    }
    for (const i of insightsFor(node.id)) {
      if (i.significance.confirmed) continue;
      if (i.significance.hint === "signature-candidate") ask("signature", i.key, 0.75, i.frequency.observed, {
        nodeId: node.id,
        question: "Ist " + label(i.subject) + " bewusst die einzige Farbe oder Form in der Rolle " + i.role + "? Sie kommt in " + i.frequency.observed + " von " + i.frequency.measured + " Beispielen vor.",
        why: i.significance.reason, meanwhile: "Gilt als Hypothese einer Signatur, nicht als Regel.", parts: i.evidence.slice(0, 3),
        options: [
          { id: "signature", label: "Ja, Markenzeichen", decisions: [{ type: "significance", nodeId: node.id, subject: i.subject, role: i.role, significance: "signature", strength: "strong" }] },
          { id: "core", label: "Wichtig, aber kein Markenzeichen", decisions: [{ type: "significance", nodeId: node.id, subject: i.subject, role: i.role, significance: "core", strength: "lean" }] },
          { id: "supporting", label: "Nur unterstützend", decisions: [{ type: "significance", nodeId: node.id, subject: i.subject, role: i.role, significance: "supporting", strength: "option" }] },
        ],
      });
      else if (i.significance.hint === "single-occurrence") ask("exception", i.key, 0.6, 1, {
        nodeId: node.id,
        question: "Ist " + label(i.subject) + " auf „" + i.evidence[0]?.where + "“ eine bewusste Ausnahme?",
        why: i.significance.reason, meanwhile: "Wird nicht übernommen und nicht verboten.", parts: i.evidence.slice(0, 1),
        options: [
          { id: "exception", label: "Bewusste Ausnahme für diesen Fall", decisions: [{ type: "significance", nodeId: node.id, subject: i.subject, role: i.role, significance: "exception", strength: "option" }] },
          { id: "signature", label: "Gehört zur Marke", decisions: [{ type: "significance", nodeId: node.id, subject: i.subject, role: i.role, significance: "core", strength: "lean" }] },
          { id: "avoid", label: "Versehen, künftig vermeiden", decisions: [{ type: "significance", nodeId: node.id, subject: i.subject, role: i.role, significance: "exception", strength: "avoid" }] },
          { id: "unclear", label: "Weiß ich nicht", decisions: [{ type: "significance", nodeId: node.id, subject: i.subject, role: i.role, significance: "unclear" }] },
        ],
      });
    }
    for (const s of inheritanceFor(node.id)) {
      if (s.declared !== "unknown" || s.suggested === "unknown") continue;
      const parent = nodes.get(node.parentId!)!;
      ask("inherit", node.id + "/" + s.dimension, 0.55, counted(members(node.id)).length, {
        nodeId: node.id,
        question: "Übernimmt " + node.name + " die " + s.dimension + " von " + parent.name + "? Gemeinsam: " + (s.shared.map(label).join(", ") || "nichts") + ". Eigen: " + (s.own.map(label).join(", ") || "nichts") + ".",
        why: "Vererbung gilt je Dimension. Ohne Antwort erbt " + node.name + " in dieser Dimension nichts.",
        meanwhile: "Keine Vererbung für " + s.dimension + ".", parts: sample(counted(members(node.id)).map(ref), 2),
        options: (["yes", "partial", "no"] as const).map(v => ({ id: v, label: { yes: "Ja, vollständig", partial: "Teilweise, Eigenes hat Vorrang", no: "Nein, eigene Gestaltung" }[v],
          decisions: [{ type: "inherit", nodeId: node.id, dimension: s.dimension, value: v }] })),
      });
    }
    if (node.kind === "campaign" && node.active === undefined && newest) {
      const last = counted(members(node.id)).map(p => latestDate(p, file)?.value).filter((x): x is string => !!x).sort().at(-1);
      if (last && last.slice(0, 4) < String(Number(newest.slice(0, 4)) - 1)) ask("campaign-current", node.id, 0.5, counted(members(node.id)).length, {
        nodeId: node.id, question: "Ist die Kampagne " + node.name + " noch aktuell? Die jüngste Arbeit ist von " + last + ".",
        why: "Alte Kampagnen prägen sonst neue Aufträge.", meanwhile: "Zählt nur für Aufträge dieser Kampagne.", parts: sample(counted(members(node.id)).map(ref), 2),
        options: [
          { id: "active", label: "Ja, läuft noch", decisions: [{ type: "node", node: { ...nodeToInput(node), active: true } }] },
          { id: "done", label: "Abgeschlossen", decisions: [{ type: "node", node: { ...nodeToInput(node), active: false } }] },
        ],
      });
    }
    // What to learn from a work. Only once the node has evidence and no reference yet.
    const reps = counted(members(node.id)).filter(p => p.image && assigned.get(partKey(p.sourceId, p.id))?.nodeId === node.id);
    if (reps.length && !decisions.some(d => d.decision.type === "reference" && d.decision.nodeId === node.id)) {
      const pick = reps.slice().sort((a, b) => elementsOf(b).length - elementsOf(a).length || keyOf(ref(a)).localeCompare(keyOf(ref(b))))[0];
      const aspects = ["typography", "color", "composition", "imagery", "product"] as const;
      ask("take-quality", node.id + "/" + keyOf(ref(pick)), 0.35, reps.length, {
        nodeId: node.id, question: "Welche Qualität dieses Designs sollten wir für " + node.name + " künftig übernehmen?",
        why: "Ein Vorbild mit klarer Funktion trägt mehr als zehn unkommentierte Beispiele.", meanwhile: "Kein Vorbild.", parts: [show(ref(pick))],
        options: aspects.map(a => ({ id: a, label: { typography: "Typografie", color: "Farbe", composition: "Aufbau", imagery: "Bildsprache", product: "Produktinszenierung" }[a],
          decisions: [{ type: "reference", part: ref(pick), nodeId: node.id, take: [a], notFor: [], takeNote: "Die " + { typography: "Typografie", color: "Farbgebung", composition: "Komposition", imagery: "Bildsprache", product: "Produktinszenierung" }[a] + " dieses Motivs übernehmen.",
            avoid: "Andere Eigenschaften dieses Motivs nicht verallgemeinern.", allowModel: false }] })),
      });
    }
    if (reps.length >= 2) {
      const ctx = new Map<string, StoredPart[]>();
      for (const p of reps) { const k = p.context.medium ?? p.context.application ?? "allgemein"; ctx.set(k, [...(ctx.get(k) ?? []), p]); }
      for (const [k, list] of ctx) {
        if (list.length < 2 || decisions.some(d => d.decision.type === "prefer" && list.some(p => keyOf(ref(p)) === keyOf((d.decision as Extract<DecisionInput, { type: "prefer" }>).better)))) continue;
        const pick = list.slice(0, 3).map(ref);
        ask("prefer", node.id + "/" + k, 0.4, list.length, {
          nodeId: node.id, question: "Welche dieser Arbeiten repräsentiert " + node.name + " besser?",
          why: "Zeigt, welche Ausprägung künftig Vorbild sein soll, ohne abstrakte Regeln.", meanwhile: "Alle gleich gewichtet.", parts: pick.map(show),
          options: pick.map((r, i) => ({ id: "p" + (i + 1), label: "Arbeit " + (i + 1) + ": " + show(r).locator, decisions: [{ type: "prefer", better: r, over: pick.filter(x => x !== r) }] })),
        });
      }
    }
  }
  questions.sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id));

  // ---------- summary ----------
  const statusCount: Record<string, number> = {};
  for (const t of triage.values()) statusCount[t.status] = (statusCount[t.status] ?? 0) + 1;
  const formats = [...file.sources.values()].map(s => ({ sourceId: s.id, title: s.title, kind: s.kind, ...formatOf(s), complete: s.complete,
    parts: parts.filter(p => p.sourceId === s.id).length }));
  return {
    nodes, triage, clusters, assigned, ambiguous, questions, formats, statusCount, profile, insightsFor, conflictsFor,
    guidelines: parts.filter(p => triage.get(partKey(p.sourceId, p.id))!.status === "reference").length,
  };
}

function guidelineBinding(ps: StoredPart[], value: string) {
  const v = normalizeText(value);
  return ps.some(p => p.statements.some(s => s.binding && s.basis === "stated" && (" " + normalizeText(s.text + " " + (s.quote ?? "")) + " ").includes(" " + v + " ")));
}

function relationsFor(ps: StoredPart[], decisions: Decision[], nodeId: string, subject: string) {
  const out = new Map<string, Relation & { count: number; basis: "observed" | "person" | "guideline" }>();
  for (const p of ps) for (const r of p.relations) if (r.subject === subject) {
    const k = [r.relation, r.object, r.polarity].join("|");
    const x = out.get(k) ?? { ...r, count: 0, basis: "observed" as const };
    x.count++;
    out.set(k, x);
  }
  for (const d of decisions) if (d.decision.type === "relation" && d.decision.nodeId === nodeId && d.decision.relation.subject === subject) {
    const r = d.decision.relation;
    out.set([r.relation, r.object, r.polarity].join("|"), { ...r, count: 1, basis: d.by });
  }
  return [...out.values()];
}

function nodeToInput(n: Node): NodeInput {
  return { id: n.id, name: n.name, aliases: n.aliases, kind: n.kind, ...(n.parentId ? { parentId: n.parentId } : {}), inherits: n.inherits,
    ...(n.ownIdentity !== undefined ? { ownIdentity: n.ownIdentity } : {}), ...(n.active !== undefined ? { active: n.active } : {}) };
}

export type Analysis = ReturnType<typeof analyze>;
