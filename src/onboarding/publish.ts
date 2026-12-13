import { z } from "zod";
import type { BrandKit } from "@/contract/brand-kit";
import type { CreativeDirection } from "@/headless/creative";
import { isDeepStrictEqual } from "node:util";
import { refreshArchitecture } from "./architecture";
import { insightFact, type InsightFact } from "@/headless/insight-schema";
import { brandId as brandIdSchema, scopeKey, DirectionError, eventSchema as memoryEvent, type Entry } from "@/headless/memory";
import { analyze, type Insight, type Principle } from "./analyze";
import { nodeId, workspaceId } from "./schema";
import type { Onboarding } from "./session";
import { hash, partKey, type CaseFile } from "./state";

export const publishInput = z.strictObject({
  workspaceId, nodeId,
  brandId: brandIdSchema.describe("Designprofil, in dessen Markengedächtnis das Wissen landet. Bei Varianten mit gemeinsamer DNA dasselbe Profil wie die Familie und productId setzen."),
  productId: brandIdSchema.optional().describe("Nur für Produktvarianten im gemeinsamen Profil."),
  includeTendencies: z.boolean().default(false).describe("Beobachtete Tendenzen ohne menschliche Bestätigung zusätzlich als Vorschläge vorlegen."),
  save: z.boolean().default(false).describe("false = Vorschau. true = als offene Vorschläge ins Markengedächtnis. Freigabe bleibt beim Review."),
  installProfile: z.boolean().default(false).describe("Nur mit Review-Zugang: ein neues Designprofil aus bestätigten Farben und Schriften anlegen. Überschreibt nie ein bestehendes."),
});

type Aspect = Entry["aspect"];
const aspectOf = (dimension: string): Aspect => ({
  color: "color", typography: "typography", imagery: "imagery", photography: "imagery", illustration: "imagery",
  product: "product", packaging: "product", voice: "tone", philosophy: "mood",
} as Record<string, Aspect>)[dimension] ?? "composition";
const cut = (s: string, n: number) => s.length <= n ? s : s.slice(0, n - 1) + "…";
const label = (s: string) => s.replace(/^color:/, "").replace(/^font:/, "").replace(/^[a-z-]+:/, "");

interface Item { key: string; kind: string; aspect: Aspect; observation: string; proposal: string; why: string; medium?: string; fact: InsightFact; visual?: { decisionId: string; image: string; takes: Aspect[]; notFor: Aspect[]; avoid: string; allowModel: boolean } }

/** Turns what a human or a guideline confirmed into brand memory proposals. Observations alone never become rules. */
export function collect(file: CaseFile, node: string, opts: { includeTendencies: boolean; inherited: boolean }) {
  const a = analyze(file);
  if (!a.nodes.has(node)) throw new DirectionError("Unbekannter Knoten.");
  const p = a.profile(node);
  const items: Item[] = [];
  const skipped: { key: string; why: string }[] = [];
  const evidence = (i: Insight) => i.evidence.slice(0, 4).map(e => ({ source: e.sourceId, locator: e.locator }));
  const facts = (i: Insight, kind: InsightFact["kind"], strength?: InsightFact["strength"]): InsightFact => ({
    workspace: file.workspace, key: i.key, dimension: i.dimension, kind, subject: i.subject, ...(i.role ? { role: i.role } : {}),
    ...(i.significance.confirmed && i.significance.confirmed !== "exception" && i.significance.confirmed !== "unclear" ? { significance: i.significance.confirmed as "signature" | "core" | "supporting" } : {}),
    ...(strength ?? i.significance.strength ? { strength: (strength ?? i.significance.strength) as InsightFact["strength"] } : {}),
    basis: [...new Set([i.provenance.measured ? "measured" : null, i.provenance.observed ? "observed" : null, i.provenance.stated ? "stated" : null, i.provenance.person ? "person" : null].filter((x): x is "measured" => !!x))].slice(0, 5) as InsightFact["basis"],
    frequency: i.frequency, roleConsistency: i.roleConsistency, contexts: i.contexts.slice(0, 12), ...(i.lastSeen ? { lastSeen: i.lastSeen } : {}),
    confidence: i.confidence, decisionIds: i.approval.decisionIds, evidence: evidence(i),
  });
  const summary = (i: Insight) => cut("Onboarding: " + i.frequency.observed + " von " + i.frequency.measured + " Beispielen, Rolle " + (i.role ?? "offen")
    + " zu " + Math.round(i.roleConsistency * 100) + " %" + (i.contexts.length ? ", Kontexte " + i.contexts.slice(0, 3).join(", ") : "")
    + (i.lastSeen ? ", zuletzt " + i.lastSeen : "") + ". Belege: " + i.evidence.slice(0, 3).map(e => e.sourceId + " · " + e.locator).join("; "), 500);
  const confirmedInsights = [...p.fixedValues, ...p.confirmed, ...p.exceptions].filter(i => opts.inherited || !i.inherited);
  for (const i of confirmedInsights) {
    if (i.inherited && !opts.inherited) continue;
    const strength = i.significance.strength ?? (i.kind === "fixed-value" ? "fixed" : i.kind === "exception" ? "option" : "lean");
    const verb = strength === "avoid" ? " vermeiden" : strength === "fixed" ? " verbindlich" : strength === "strong" ? " bevorzugt" : strength === "lean" ? " als Tendenz" : " als Möglichkeit";
    const role = i.role && i.role !== "unspecified" ? " als " + i.role : "";
    const sig = i.significance.confirmed === "signature" ? " Markenzeichen, auch wenn es selten vorkommt." : i.kind === "exception" ? " Nur als bewusste Ausnahme, nicht verallgemeinern." : "";
    items.push({ key: i.key, kind: i.kind, aspect: aspectOf(i.dimension), observation: summary(i),
      proposal: cut(label(i.subject) + role + verb + "." + sig + (i.inherited ? " Von " + i.inherited.from + " übernommen." : ""), 320),
      why: cut(reasonOf(file, i.approval.decisionIds) ?? (i.approval.by === "guideline" ? "Im Leitfaden belegt." : i.significance.reason), 500),
      fact: facts(i, i.kind as InsightFact["kind"], strength as InsightFact["strength"]) });
    for (const r of i.relations.filter(r => r.basis !== "observed")) items.push({
      key: i.key + "/" + r.relation + "/" + r.object, kind: "relation", aspect: aspectOf(i.dimension), observation: summary(i),
      proposal: cut(label(i.subject) + (r.polarity === "never" ? " nie " : " ") + r.relation.replace(/-/g, " ") + " " + r.object + ".", 320),
      why: cut(reasonOf(file, i.approval.decisionIds) ?? "Ausdrücklich bestätigte Beziehung.", 500),
      fact: { ...facts(i, "relation", r.polarity === "never" ? "avoid" : "strong"), key: i.key + "/" + r.relation + "/" + r.object, relation: { relation: r.relation, object: r.object, polarity: r.polarity } } });
  }
  // Relations a person confirmed on elements that are otherwise only observed.
  for (const i of [...p.tendencies, ...p.hypotheses.filter((h): h is Insight => "subject" in h)]) {
    for (const r of i.relations.filter(r => r.basis !== "observed")) items.push({
      key: i.key + "/" + r.relation + "/" + r.object, kind: "relation", aspect: aspectOf(i.dimension), observation: summary(i),
      proposal: cut(label(i.subject) + (r.polarity === "never" ? " nie " : " ") + r.relation.replace(/-/g, " ") + " " + r.object + ".", 320),
      why: "Ausdrücklich bestätigte Beziehung.",
      fact: { ...facts(i, "relation", r.polarity === "never" ? "avoid" : "strong"), key: i.key + "/" + r.relation + "/" + r.object, relation: { relation: r.relation, object: r.object, polarity: r.polarity } } });
    if (opts.includeTendencies && i.kind === "tendency" && !i.neutral && (opts.inherited || !i.inherited)) items.push({
      key: i.key, kind: "tendency", aspect: aspectOf(i.dimension), observation: summary(i),
      proposal: cut(label(i.subject) + (i.role ? " als " + i.role : "") + " ist eine beobachtete Tendenz, keine Regel.", 320),
      why: cut(i.significance.reason, 500), fact: facts(i, "tendency", "lean") });
  }
  for (const pr of p.principles.filter((x: Principle) => x.basis !== "inferred")) {
    items.push({ key: node + "/statement/" + hash([pr.dimension, pr.text]).slice(0, 12), kind: pr.kind, aspect: aspectOf(pr.dimension),
      observation: cut((pr.basis === "stated" ? "Im Leitfaden: " : "Von einem Menschen gesagt: ") + pr.text, 500),
      proposal: cut(pr.text, 320), why: cut(pr.why ?? (pr.decisionId ? reasonOf(file, [pr.decisionId]) : undefined) ?? "Ausdrücklich so formuliert.", 500),
      fact: { workspace: file.workspace, key: node + "/statement/" + hash([pr.dimension, pr.text]).slice(0, 12), dimension: pr.dimension,
        kind: pr.kind === "value" ? "fixed-value" : "principle", strength: pr.kind === "value" ? "fixed" : "strong",
        basis: [pr.basis === "stated" ? "stated" : "person"], confidence: "high", decisionIds: pr.decisionId ? [pr.decisionId] : [],
        evidence: pr.evidence.slice(0, 4).map(e => ({ source: e.sourceId, locator: file.parts.get(partKey(e.sourceId, e.partId))?.locator ?? e.partId })) } });
  }
  for (const f of p.freedoms.filter(f => "decisionId" in f && f.decisionId)) {
    const pr = f as Principle;
    items.push({ key: node + "/freedom/" + hash(pr.text).slice(0, 12), kind: "freedom", aspect: aspectOf(pr.dimension), observation: "Bewusster Spielraum, von einem Menschen benannt.",
      proposal: cut(pr.text, 320), why: cut(pr.why ?? "Ausdrücklich freigegeben.", 500),
      fact: { workspace: file.workspace, key: node + "/freedom/" + hash(pr.text).slice(0, 12), dimension: pr.dimension, kind: "freedom", strength: "open", basis: ["person"], confidence: "high", decisionIds: [pr.decisionId!], evidence: [] } });
  }
  for (const r of p.references) {
    const part = file.parts.get(partKey(r.sourceId, r.partId));
    if (!part?.image) { skipped.push({ key: r.decisionId, why: "Vorbild ohne Vorschau." }); continue; }
    items.push({ key: node + "/reference/" + r.decisionId, kind: "reference", aspect: r.take[0], medium: r.medium,
      observation: cut("Vorbild aus " + r.sourceId + " · " + r.locator + ". Übernehmen: " + r.take.join(", ") + (r.notFor.length ? ". Kein Vorbild für: " + r.notFor.join(", ") : "") + ".", 500),
      proposal: cut(r.takeNote, 320), why: cut(reasonOf(file, [r.decisionId]) ?? r.takeNote, 500),
      fact: { workspace: file.workspace, key: node + "/reference/" + r.decisionId, dimension: r.take[0] === "tone" ? "voice" : r.take[0], kind: "confirmed", basis: ["person"], confidence: "high", decisionIds: [r.decisionId], evidence: [{ source: r.sourceId, locator: r.locator }] },
      visual: { decisionId: r.decisionId, image: part.image, takes: r.take, notFor: r.notFor, avoid: r.avoid, allowModel: r.allowModel } });
  }
  for (const u of p.unclear) skipped.push({ key: u.key, why: "Bedeutung ausdrücklich unklar. Bleibt im Onboarding." });
  for (const h of p.hypotheses) if ("subject" in h && !items.some(x => x.key === h.key)) skipped.push({ key: h.key, why: "Hypothese ohne Bestätigung." });
  if (!opts.includeTendencies) for (const t of p.tendencies) skipped.push({ key: t.key, why: "Beobachtete Tendenz. Nur mit includeTendencies als Vorschlag." });
  return { analysis: a, profile: p, items, skipped };
}

function reasonOf(file: CaseFile, ids: string[]) {
  const d = file.decisions.filter(x => ids.includes(x.id) && !x.revoked).at(-1);
  return d?.reason;
}

/** A minimal design profile from confirmed values only. Nothing is invented to fill gaps. */
export function profileKit(name: string, brand: string, items: Item[]): { kit?: BrandKit; missing: string[] } {
  const colors = items.filter(i => i.fact.subject?.startsWith("color:#") && ["fixed-value", "confirmed"].includes(i.kind) && i.fact.strength !== "avoid");
  const fonts = items.filter(i => i.fact.subject?.startsWith("font:") && ["fixed-value", "confirmed"].includes(i.kind) && i.fact.strength !== "avoid");
  const missing = [...(!colors.length ? ["mindestens eine bestätigte Farbe"] : []), ...(!fonts.length ? ["mindestens eine bestätigte Schrift"] : [])];
  if (missing.length) return { missing };
  const familyOf = (i: Item) => label(i.fact.subject!).replace(/\b\p{L}/gu, c => c.toUpperCase());
  const display = fonts.find(f => /head|title|titel|display/.test(f.fact.role ?? "")) ?? fonts[0];
  const body = fonts.find(f => /body|text|fließ|copy/.test(f.fact.role ?? "")) ?? display;
  const additionalFonts = fonts.filter(f => f !== display && f !== body).map(f => ({
    family: familyOf(f), role: f.fact.role || "unspecified", weights: [],
  }));
  const palette: Record<string, string> = {};
  colors.forEach((c, n) => { palette[(c.fact.role && /^[a-z-]+$/.test(c.fact.role) ? c.fact.role : "farbe") + "-" + (n + 1)] = label(c.fact.subject!).toUpperCase(); });
  const principles = items.filter(i => i.kind === "principle" || (i.kind === "fixed-value" && !i.fact.subject)).map(i => i.proposal);
  const voice = items.filter(i => i.fact.dimension === "voice" && !i.fact.subject).map(i => i.proposal).slice(0, 6);
  const kit = {
    id: brand, name, isDesignSystem: true, colors: palette, pairings: [],
    fonts: { display: { family: familyOf(display), weights: [] }, body: { family: familyOf(body), weights: [] } },
    ...(additionalFonts.length ? { additionalFonts } : {}),
    logo: { wordmark: name }, voice, assets: { logos: [], photos: [], mascots: [], products: [], illustrations: [] }, examples: [],
    directionProfile: { worlds: [], media: [], colors: colors.map((c, n) => ({
      name: label(c.fact.subject!).toUpperCase(), color: Object.keys(palette)[n], role: c.fact.role ?? "offen", confidence: c.fact.confidence,
      share: c.fact.significance === "signature" && (c.fact.frequency?.observed ?? 0) / Math.max(1, c.fact.frequency?.measured ?? 1) < 0.5 ? "accent" as const : "supporting" as const,
      uses: [{ as: c.fact.role ?? "Farbe", weight: c.fact.strength === "fixed" ? "always" as const : "mostly" as const }],
      ...(c.fact.significance ? { significance: c.fact.significance } : {}) })) },
    templates: [], imageStyle: "", essence: principles.join(" "), skills: [], rules: [],
  };
  return { kit: kit as unknown as BrandKit, missing: [] };
}

export async function publish(onboarding: Onboarding, core: CreativeDirection, raw: z.input<typeof publishInput>, review: boolean) {
  const input = publishInput.parse(raw);
  const file = await onboarding.load(input.workspaceId);
  if (!file.name) throw new DirectionError("Onboarding für diese Organisation zuerst anlegen.");
  const { items, skipped, profile } = collect(file, input.nodeId, { includeTendencies: input.includeTendencies, inherited: !input.productId });
  const node = profile.node;
  const scope = node.kind === "campaign"
    ? { level: "campaign" as const, campaign: node.name, ...(input.productId ? { productId: input.productId } : {}) }
    : { level: "brand" as const, ...(input.productId ? { productId: input.productId } : {}) };
  const designPrefix = "onboarding/" + file.workspace + "/";
  const existing = (await core.catalog.get(input.brandId)) ?? null;
  const proposed = profileKit(node.name, input.brandId, items);
  let profileState: "created" | "unchanged" | "skipped" = "skipped";
  const notes: string[] = [];
  if (!existing) {
    if (!input.installProfile) notes.push("Für " + input.brandId + " gibt es noch kein Designprofil. Mit installProfile über den Review-Zugang anlegen.");
    else if (!review) throw new DirectionError("Ein neues Designprofil legt nur der Review-Zugang an.");
    else if (!proposed.kit) throw new DirectionError("Für ein Designprofil fehlt " + proposed.missing.join(" und ") + ".");
    else if (!core.catalog.install) throw new DirectionError("Dieser Zugang kann keine Profile anlegen.");
  } else if (input.installProfile) notes.push("Designprofil " + input.brandId + " existiert bereits und wird nicht überschrieben. Neues Wissen geht als Vorschlag ins Markengedächtnis.");
  await refreshArchitecture(core);
  const mapped = core.identities.products.find(p => p.id === node.id);
  if (mapped?.brandId && mapped.brandId !== input.brandId)
    throw new DirectionError("Das veröffentlichte Designprofil dieses Knotens stimmt nicht überein.");
  if (mapped?.brandId && mapped.parentId && core.identities.products.some(p =>
      p.brandId === mapped.brandId && p.id === mapped.parentId) && input.productId !== mapped.id)
    throw new DirectionError("Gemeinsam genutztes Designprofil. Für diesen Knoten productId " + mapped.id + " angeben.");
  if (input.productId) core.identities.check({ brandId: input.brandId, productId: input.productId, brief: "" });

  // Compare with what the memory already holds. Approved knowledge is never replaced here.
  const memory = existing ? [...(await core.memory.load(input.brandId)).entries.values()] : [];
  const planned = items.map(i => {
    const designId = designPrefix + hash(i.key).slice(0, 16);
    const target = { ...scope, ...(i.medium ? { medium: i.medium } : {}) };
    const prior = memory.filter(e => e.designId === designId && scopeKey(e.scope) === scopeKey(target));
    const fact = insightFact.parse(i.fact);
    const same = prior.find(e => e.proposal === i.proposal && e.why === i.why && e.observation === i.observation &&
      isDeepStrictEqual(e.insight, fact) && ["pending", "approved"].includes(e.status));
    const changes = !same && prior.find(e => e.status === "approved");
    return { item: i, designId, state: same ? "already-" + same.status : changes ? "changes-approved" : "new", ...(same ? { memoryId: same.id } : {}), ...(changes ? { replaces: changes.id } : {}) };
  });
  const preview = {
    workspaceId: file.workspace, nodeId: input.nodeId, brandId: input.brandId, scope,
    profile: existing ? { exists: true } : { exists: false, ...(proposed.kit ? { kit: proposed.kit } : { missing: proposed.missing }) },
    items: planned.map(p => ({ key: p.item.key, kind: p.item.kind, aspect: p.item.aspect, proposal: p.item.proposal, why: p.item.why,
      state: p.state, ...(p.replaces ? { replaces: p.replaces } : {}), ...(p.item.visual ? { image: true, takes: p.item.visual.takes, notFor: p.item.visual.notFor } : {}) })),
    skipped, notes,
  };
  if (!input.save) return { saved: false, ...preview, next: "Mit save true als offene Vorschläge speichern. Freigabe danach je ID mit confirm_learning im Review." };

  if (!existing && input.installProfile && review && proposed.kit && core.catalog.install) {
    const state = await core.catalog.install(proposed.kit);
    if (state === "conflict") throw new DirectionError("Ein anderes Profil mit dieser ID existiert bereits. Nichts überschrieben.");
    profileState = state;
  } else if (!existing) throw new DirectionError("Ohne Designprofil kann nichts ins Markengedächtnis. Zuerst das Profil im Review anlegen.");

  const memoryIds: string[] = [];
  for (const p of planned) {
    if (p.state.startsWith("already-")) { memoryIds.push(p.memoryId!); continue; }
    const i = p.item;
    let visual;
    if (i.visual) {
      const bytes = await onboarding.journal.readImage(file.workspace, i.visual.image);
      if (!bytes) { skipped.push({ key: i.key, why: "Archivierte Vorschau fehlt." }); continue; }
      const digest = await core.memory.freeze(input.brandId, bytes);
      visual = { source: "onboarding" as const, digest, avoid: i.visual.avoid, allowModel: i.visual.allowModel, takes: i.visual.takes, ...(i.visual.notFor.length ? { notFor: i.visual.notFor } : {}) };
    }
    const event = memoryEvent.parse({ kind: "propose", at: new Date().toISOString(), data: {
      brandId: input.brandId, designId: p.designId, version: "onboarding", aspect: i.aspect, observation: i.observation, proposal: i.proposal, why: i.why,
      scope: { ...scope, ...(i.medium ? { medium: i.medium } : {}) }, brandFit: "unknown", designQuality: "unknown",
      insight: i.fact, ...(visual ? { visual } : {}),
    } });
    const saved = await core.memory.record(event);
    memoryIds.push(saved.entry.id);
  }
  await onboardingPublishEvent(onboarding, file.workspace, { nodeId: input.nodeId, brandId: input.brandId, productId: input.productId, memoryIds, profile: profileState });
  return { saved: true, ...preview, profileState, memoryIds,
    next: "Die Vorschläge sind offen. Ein Mensch prüft sie im Review mit get_brand_memory und gibt sie einzeln mit confirm_learning frei. Erst dann nutzt get_creative_direction sie." };
}

async function onboardingPublishEvent(onboarding: Onboarding, ws: string, data: { nodeId: string; brandId: string; productId?: string; memoryIds: string[]; profile: "created" | "unchanged" | "skipped" }) {
  for (let i = 0; i < 6; i++) {
    const file = await onboarding.load(ws);
    if (await onboarding.journal.append(ws, file.revision + 1, { type: "publish", at: new Date().toISOString(), data: { ...data, revision: file.revision, memoryIds: data.memoryIds.slice(0, 500) } })) return;
  }
  throw new DirectionError("Veröffentlichung gespeichert, Vermerk in der Akte aber nicht. Bitte erneut veröffentlichen.");
}

/** Which brand memory entries still rest on a revoked onboarding decision. */
export async function dependents(core: CreativeDirection, file: CaseFile, decisionId: string) {
  const brands = [...new Set(file.publications.map(p => p.brandId))];
  const out: { brandId: string; id: string; status: string; proposal: string }[] = [];
  for (const b of brands) {
    if (!(await core.catalog.get(b))) continue;
    for (const e of (await core.memory.load(b)).entries.values())
      if (e.insight?.workspace === file.workspace && e.insight.decisionIds.includes(decisionId) && ["pending", "approved"].includes(e.status))
        out.push({ brandId: b, id: e.id, status: e.status, proposal: e.proposal });
  }
  return out;
}
