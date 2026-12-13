import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { PGlite } from "@electric-sql/pglite";
import { localCore } from "@/mcp/local";
import { createMcp } from "@/mcp/server";
import { composeDirection } from "@/direction/compose";
import { Onboarding } from "@/onboarding/session";
import { analyze } from "@/onboarding/analyze";
import { localOnboarding, sqlOnboarding } from "@/onboarding/store";
import { formatOf } from "@/onboarding/formats";
import { publish } from "@/onboarding/publish";
import type { DecisionInput } from "@/onboarding/schema";
import { GREEN, LIME, ORANGE, KIDS_YELLOW, PEACH, MINT, lichtwerkFigma, lichtwerkNodes, mainPart, png, saftladenNodes, saftladenSources } from "./fixtures/onboarding";

let root: string;
let ob: Onboarding;
let core: Awaited<ReturnType<typeof localCore>>;
const person = { by: "person" as const, reason: "So hat es die Markenverantwortliche im Gespräch gesagt." };

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "lv-onboarding-"));
  core = await localCore(root);
  ob = new Onboarding(localOnboarding(root));
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

async function nodes(ws: string, list: unknown[]) {
  return ob.decide({ workspaceId: ws, ...person, decisions: list.map(node => ({ type: "node", node }) as DecisionInput) });
}
async function lichtwerk() {
  await ob.start({ workspaceId: "lichtwerk", name: "Lichtwerk" });
  await nodes("lichtwerk", lichtwerkNodes);
  const images = { lime: await png(LIME, 64, 64, 1), dup: await png(GREEN, 64, 64, 2) };
  await ob.addSources({ workspaceId: "lichtwerk", sources: [lichtwerkFigma(images)] });
  return images;
}
const state = async (ws: string) => analyze(await ob.load(ws));
const status = (a: ReturnType<typeof analyze>, src: string, part: string) => a.triage.get(src + "\u0000" + part)!;
const subject = (a: ReturnType<typeof analyze>, node: string, s: string) => a.insightsFor(node).find(i => i.subject === s);

describe("Quellenanalyse", () => {
  it("trennt alte und neue CI in derselben Datei, ohne Daten zu erfinden", async () => {
    await lichtwerk();
    const a = await state("lichtwerk");
    expect(status(a, "figma/LW001", "2:1").status).toBe("legacy");
    expect(status(a, "figma/LW001", "2:1").counts).toBe(false);
    expect(status(a, "figma/LW001", "1:1").status).toBe("candidate");
    // Old CI values never reach the current profile, but stay visible as history.
    expect(subject(a, "lichtwerk-haupt", "font:alte antiqua")).toBeUndefined();
    expect(a.profile("lichtwerk-haupt").history?.subjects).toContain("font:alte antiqua");
    // An undated, unnamed older generation is only a question. The date is an indication, not a verdict.
    const gen = a.questions.find(q => q.kind === "generation");
    expect(gen?.question).toContain("2019-12-01");
    expect(status(a, "figma/LW001", "6:1").status).toBe("candidate");
    // Parts without any date have none in the output.
    const p13 = a.insightsFor("lichtwerk-haupt").find(i => i.subject === "color:" + GREEN)!;
    expect(p13.lastSeen).toBe("2026-07-01");
    const archive = status(a, "figma/LW001", "2:2");
    expect(archive.signals.some(s => s.kind === "date")).toBe(false);

    // The answer turns the older world into history.
    await ob.decide({ workspaceId: "lichtwerk", ...person, questionId: gen!.id, optionId: "earlier" });
    const b = await state("lichtwerk");
    expect(status(b, "figma/LW001", "6:1").status).toBe("legacy");
    expect(status(b, "figma/LW001", "6:2").status).toBe("legacy");
    expect(subject(b, "lichtwerk-haupt", "font:lichtwerk grotesk")).toBeUndefined();
  });

  it("schließt Moodboards mit fremden Marken und Entwürfe aus", async () => {
    await lichtwerk();
    const a = await state("lichtwerk");
    expect(status(a, "figma/LW001", "3:1").status).toBe("external");
    expect(status(a, "figma/LW001", "3:1").basis).toBe("content");
    expect(status(a, "figma/LW001", "3:2").status).toBe("external");
    expect(status(a, "figma/LW001", "4:1").status).toBe("draft");
    const all = [...a.nodes.keys()].flatMap(n => a.insightsFor(n).map(i => i.subject));
    expect(all).not.toContain("color:#ff00aa");
    expect(all).not.toContain("font:fremd grotesk");
    expect(all).not.toContain("color:#00ff00");
  });

  it("zählt Duplikate und mehrfach exportierte Designs einmal", async () => {
    const images = await lichtwerk();
    await ob.addSources({ workspaceId: "lichtwerk", sources: [{ id: "drive/export", kind: "image", title: "Exporte final", format: "png",
      parts: [{ ...mainPart("export-1"), image: images.dup }, { ...mainPart("export-2"), image: images.dup }] }] });
    const a = await state("lichtwerk");
    const copies = ["export-1", "export-2"].map(id => status(a, "drive/export", id)).concat(status(a, "figma/LW001", "1:7"));
    expect(copies.filter(t => t.status === "duplicate")).toHaveLength(2);
    expect(copies.filter(t => t.counts)).toHaveLength(1);
    expect(subject(a, "lichtwerk-haupt", "color:" + GREEN)!.frequency.observed).toBe(7);
  });

  it("meldet unbekannte und nicht lesbare Formate ehrlich", async () => {
    await ob.start({ workspaceId: "medien", name: "Medien" });
    const out = await ob.addSources({ workspaceId: "medien", sources: [
      { id: "3d/szene", kind: "other", title: "Messestand Szene", locator: "messe/stand.c4d", parts: [] },
      { id: "print/katalog", kind: "indesign", title: "Katalog", format: "indd", parts: [{ id: "datei", locator: "Datei" }] },
      { id: "print/flyer", kind: "pdf", title: "Flyer", format: "pdf", parts: [{ id: "s1", locator: "Seite 1" }] },
    ] });
    const by = Object.fromEntries(out.sources.map(s => [s.sourceId as string, s]));
    expect(by["3d/szene"].support).toBe("unsupported");
    expect(by["print/katalog"].support).toBe("convert");
    expect(String(by["print/katalog"].convert)).toContain("IDML");
    expect((by["print/katalog"].warnings as string[]).join(" ")).toContain("nur verzeichnet");
    expect(by["print/flyer"].support).toBe("langvas");
    expect(formatOf({ kind: "figma" }).info.support).toBe("agent");
    const { data } = await ob.review({ workspaceId: "medien", sections: ["sources"], questionLimit: 3, includeImages: false });
    expect((data.coverage as { notes: string[] }).notes.join(" ")).toContain("nicht selbst lesen");
  });
});

describe("Markenarchitektur", () => {
  it("hält eigenständige Identitäten unter einer Dachmarke getrennt", async () => {
    await lichtwerk();
    const a = await state("lichtwerk");
    const main = a.insightsFor("lichtwerk-haupt").map(i => i.subject);
    const kids = a.insightsFor("kinderbande").map(i => i.subject);
    expect(main).toContain("color:" + GREEN);
    expect(main).not.toContain("color:" + KIDS_YELLOW);
    expect(kids).toContain("color:" + KIDS_YELLOW);
    expect(kids).not.toContain("color:" + GREEN);
    // The organisation is not a look: it averages nothing.
    expect(a.insightsFor("lichtwerk")).toHaveLength(0);
    // Declared inheritance per dimension only. Voice yes, colour never assumed.
    const p = a.profile("kinderbande");
    expect(p.inheritance.declared.voice).toBe("yes");
    expect(p.tendencies.concat(p.hypotheses as never[]).some(i => (i as { subject?: string }).subject === "color:" + GREEN)).toBe(false);
  });

  it("erkennt gemeinsame DNA von Varianten und vererbt nur, was erklärt ist", async () => {
    await ob.start({ workspaceId: "saftladen", name: "Saftladen" });
    await nodes("saftladen", saftladenNodes);
    await ob.addSources({ workspaceId: "saftladen", sources: saftladenSources() });
    let a = await state("saftladen");
    const font = subject(a, "saftladen", "font:kantig grotesk")!;
    expect(font.sharedAcross).toEqual({ nodes: 2, of: 2 });
    expect(subject(a, "saftladen", "color:" + PEACH)!.sharedAcross).toEqual({ nodes: 1, of: 2 });
    const suggestion = a.profile("pfirsich").inheritance.suggestions;
    expect(suggestion.find(s => s.dimension === "typography")?.suggested).toBe("yes");
    expect(suggestion.find(s => s.dimension === "color")?.suggested).toBe("no");
    const q = a.questions.find(x => x.kind === "inherit" && x.nodeId === "pfirsich" && x.question.includes("typography"))!;
    expect(q).toBeTruthy();
    // Nothing inherited until answered.
    expect(a.profile("pfirsich").tendencies.every(i => !i.inherited)).toBe(true);
    await ob.decide({ workspaceId: "saftladen", ...person, questionId: q.id, optionId: "yes" });
    await ob.decide({ workspaceId: "saftladen", ...person, decisions: [{ type: "inherit", nodeId: "pfirsich", dimension: "color", value: "no" }] });
    a = await state("saftladen");
    const p = a.profile("pfirsich");
    const subjects = [...p.tendencies, ...p.hypotheses.filter(h => "subject" in h)].map(i => (i as { subject: string }).subject);
    expect(subjects).toContain("color:" + PEACH);
    expect(subjects).not.toContain("color:" + MINT);
    expect(p.tendencies.find(i => i.subject === "font:kantig grotesk")?.subject).toBeTruthy();
  });

  it("hält eine Holzmaserung als Fläche fest und schließt sie auf dem Produkt aus", async () => {
    await ob.start({ workspaceId: "saftladen", name: "Saftladen" });
    await nodes("saftladen", saftladenNodes);
    await ob.addSources({ workspaceId: "saftladen", sources: saftladenSources() });
    await ob.decide({ workspaceId: "saftladen", by: "person", reason: "Die Maserung ist nur Fläche, nie auf Frucht oder Dose.", decisions: [
      { type: "relation", nodeId: "saftladen", relation: { subject: "pattern:holzmaserung", relation: "applied-to", object: "product", polarity: "never" } },
      { type: "relation", nodeId: "saftladen", relation: { subject: "pattern:holzmaserung", relation: "applied-to", object: "packaging", polarity: "never" } },
    ] });
    const a = await state("saftladen");
    const wood = subject(a, "saftladen", "pattern:holzmaserung")!;
    expect(wood.relations).toEqual(expect.arrayContaining([
      expect.objectContaining({ object: "background-surface", polarity: "does", count: 4, basis: "observed" }),
      expect.objectContaining({ object: "product", polarity: "never", basis: "person" }),
    ]));
  });

  it("meldet fehlende Leitfäden und macht nichts verbindlich", async () => {
    await ob.start({ workspaceId: "saftladen", name: "Saftladen" });
    await nodes("saftladen", saftladenNodes);
    await ob.addSources({ workspaceId: "saftladen", sources: saftladenSources() });
    const { data } = await ob.review({ workspaceId: "saftladen", nodeId: "saftladen", sections: ["profile"], questionLimit: 3, includeImages: false });
    expect((data.coverage as { notes: string[] }).notes[0]).toContain("Kein Leitfaden");
    const a = await state("saftladen");
    expect(a.profile("saftladen").fixedValues).toHaveLength(0);
    expect(a.insightsFor("saftladen").every(i => ["tendency", "hypothesis"].includes(i.kind))).toBe(true);
  });
});

describe("Häufigkeit ist nicht Bedeutung", () => {
  it("behält die Beleglage einer freigegebenen Tendenz und trennt sie von bestätigten Beziehungen", async () => {
    const workspaceId = "lichtwerk", nodeId = "lichtwerk-haupt", brandId = "kiosk";
    await ob.start({ workspaceId, name: "Lichtwerk" });
    await nodes(workspaceId, lichtwerkNodes);
    await ob.addSources({ workspaceId, sources: [{
      id: "figma/LW001", kind: "figma", title: "Lichtwerk",
      parts: ["1:1", "1:2", "1:3"].map(id => mainPart(id, { accent: LIME, campaign: "Sommer" })),
    }] });
    const accent = "color:" + LIME;
    const relation = { relation: "applied-to", object: "background", polarity: "never" as const };
    await ob.decide({ workspaceId, ...person, decisions: [
      { type: "relation", nodeId, relation: { subject: accent, ...relation } },
    ] });
    await publish(ob, core, { workspaceId, nodeId, brandId, includeTendencies: true, save: true }, false);
    const briefing = { brandId, brief: "Schaufenster für das Sommerfest" };
    const before = await composeDirection(core, briefing);
    expect(before.decisions.some(d => d.insight?.subject === accent)).toBe(false);
    for (const { id } of (await core.memory.load(brandId)).entries.values()) {
      await core.memory.record({ kind: "decide", at: new Date().toISOString(),
        data: { brandId, id, action: "approve", reason: "Als Orientierung freigegeben." } });
    }
    const after = await composeDirection(core, briefing);
    const lime = after.decisions.filter(d => d.insight?.subject === accent);
    const tendency = lime.find(d => d.insight?.kind === "tendency");
    expect(tendency).toMatchObject({
      strength: "lean", confidence: "medium",
      insight: { role: "accent", contexts: ["Sommer"], confidence: "medium", basis: expect.arrayContaining(["observed"]),
        frequency: { observed: 3, measured: 3 }, roleConsistency: 1 },
    });
    for (const key of ["workspace", "key", "evidence", "decisionIds"]) expect(tendency?.insight).not.toHaveProperty(key);
    expect(lime.find(d => d.insight?.kind === "relation")).toMatchObject({ strength: "avoid", insight: { relation } });
  });

  it("erkennt seltene Signaturen und einmalige Farben getrennt", async () => {
    await lichtwerk();
    const before = await state("lichtwerk");
    // While an older generation competes for the ground role, green is not exclusive.
    expect(subject(before, "lichtwerk-haupt", "color:" + GREEN)!.significance.hint).toBe("none");
    await ob.decide({ workspaceId: "lichtwerk", ...person, questionId: before.questions.find(q => q.kind === "generation")!.id, optionId: "earlier" });
    const a = await state("lichtwerk");
    const lime = subject(a, "lichtwerk-haupt", "color:" + LIME)!;
    const green = subject(a, "lichtwerk-haupt", "color:" + GREEN)!;
    const orange = subject(a, "lichtwerk-haupt", "color:" + ORANGE)!;
    expect(lime.frequency.observed).toBeLessThan(green.frequency.observed);
    expect(lime.significance.hint).toBe("signature-candidate");
    expect(lime.exclusiveRole).toBe(true);
    expect(green.significance.hint).toBe("core-candidate");
    expect(orange.significance.hint).toBe("single-occurrence");
    // Each axis stays separate.
    expect(lime).toMatchObject({ roleConsistency: 1, confidence: "medium", approval: { decisionIds: [] }, kind: "tendency" });
    const kinds = a.questions.map(q => q.kind);
    expect(kinds).toContain("signature");
    expect(kinds).toContain("exception");
    expect(a.questions.find(q => q.kind === "exception")!.question).toContain("Spendenflyer");
  });

  it("macht Widersprüche zwischen Leitfaden und Praxis zur Frage", async () => {
    await ob.start({ workspaceId: "konflikt", name: "Konflikt" });
    await nodes("konflikt", [{ id: "marke", name: "Marke", kind: "identity" }]);
    const practice = (id: string) => ({ id, locator: id, path: ["Marke"], visual: { family: "Praxis Sans", ground: "#224466" } });
    await ob.addSources({ workspaceId: "konflikt", sources: [
      { id: "guide.pdf", kind: "pdf", title: "Markenhandbuch", role: "guideline", parts: [{ id: "s12", locator: "Seite 12", path: ["Marke"],
        visual: { family: "Leitfaden Serif" }, statements: [{ dimension: "typography", text: "Headlines immer in Leitfaden Serif.", basis: "stated", quote: "Headlines immer in Leitfaden Serif.", binding: true }] }] },
      { id: "figma/K", kind: "figma", title: "Anwendungen", parts: [practice("a"), practice("b"), practice("c")] },
    ] });
    const a = await state("konflikt");
    expect(status(a, "guide.pdf", "s12").status).toBe("reference");
    const conflict = a.questions.find(q => q.kind === "conflict")!;
    expect(conflict.question).toContain("leitfaden serif");
    expect(subject(a, "marke", "font:leitfaden serif")!.kind).toBe("fixed-value");
    await ob.decide({ workspaceId: "konflikt", ...person, questionId: conflict.id, optionId: "practice" });
    const b = await state("konflikt");
    expect(b.questions.some(q => q.kind === "conflict")).toBe(false);
    expect(subject(b, "marke", "font:praxis sans")!.kind).toBe("confirmed");
  });
});

describe("Akte: inkrementell, korrigierbar, fortsetzbar, getrennt", () => {
  it("nimmt nachträgliche Quellen auf, ohne Entscheidungen zu verlieren", async () => {
    await lichtwerk();
    const before = await state("lichtwerk");
    const sig = before.questions.find(q => q.kind === "signature")!;
    await ob.decide({ workspaceId: "lichtwerk", ...person, questionId: sig.id, optionId: "signature" });
    await ob.addSources({ workspaceId: "lichtwerk", sources: [{ id: "web/lichtwerk", kind: "website", title: "Website", locator: "https://example.org",
      parts: [mainPart("hero", { accent: LIME, path: ["Lichtwerk", "Startseite"] }), mainPart("spenden", { path: ["Lichtwerk", "Spenden"] })] }] });
    const a = await state("lichtwerk");
    const lime = subject(a, "lichtwerk-haupt", "color:" + LIME)!;
    expect(lime.frequency.observed).toBe(4);
    expect(lime.significance.confirmed).toBe("signature");
    expect(lime.sources).toBe(2);
    // Same payload again is a no-op.
    const again = await ob.addSources({ workspaceId: "lichtwerk", sources: [{ id: "web/lichtwerk", kind: "website", title: "Website", locator: "https://example.org",
      parts: [mainPart("hero", { accent: LIME, path: ["Lichtwerk", "Startseite"] }), mainPart("spenden", { path: ["Lichtwerk", "Spenden"] })] }] });
    expect(again.sources[0].changed).toBe(0);
  });

  it("widerruft Entscheidungen nachvollziehbar und stellt die Frage wieder", async () => {
    await lichtwerk();
    const sig = (await state("lichtwerk")).questions.find(q => q.kind === "signature")!;
    const { decisionIds } = await ob.decide({ workspaceId: "lichtwerk", ...person, questionId: sig.id, optionId: "signature" });
    expect((await state("lichtwerk")).questions.some(q => q.id === sig.id)).toBe(false);
    await ob.revoke({ workspaceId: "lichtwerk", decisionId: decisionIds[0], by: "person", reason: "Doch noch nicht sicher." });
    const a = await state("lichtwerk");
    expect(subject(a, "lichtwerk-haupt", "color:" + LIME)!.significance.confirmed).toBeUndefined();
    expect(a.questions.some(q => q.id === sig.id)).toBe(true); // the question is open again …
    const file = await ob.load("lichtwerk");
    expect(file.decisions.find(d => d.id === decisionIds[0])!.revoked?.reason).toBe("Doch noch nicht sicher.");
    // … and the subject can be decided anew, as a new, separate decision.
    const again = await ob.decide({ workspaceId: "lichtwerk", ...person, decisions: [{ type: "significance", nodeId: "lichtwerk-haupt", subject: "color:" + LIME, role: "accent", significance: "signature", strength: "strong" }] });
    expect(again.decisionIds[0]).not.toBe(decisionIds[0]);
  });

  it("setzt ein unterbrochenes Onboarding in einem neuen Prozess fort", async () => {
    await lichtwerk();
    const first = await state("lichtwerk");
    const fresh = new Onboarding(localOnboarding(root));
    const resumed = await fresh.start({ workspaceId: "lichtwerk", name: "Lichtwerk" });
    expect(resumed.resumed).toBe(true);
    const second = analyze(await fresh.load("lichtwerk"));
    expect(second.questions.map(q => q.id)).toEqual(first.questions.map(q => q.id));
    await expect(fresh.addSources({ workspaceId: "unbekannt", sources: saftladenSources() })).rejects.toThrow("start_brand_onboarding");
  });

  it("trennt Organisationen streng, auch bei gleichen IDs", async () => {
    await lichtwerk();
    await ob.start({ workspaceId: "saftladen", name: "Saftladen" });
    await nodes("saftladen", saftladenNodes);
    await ob.addSources({ workspaceId: "saftladen", sources: [{ id: "figma/LW001", kind: "figma", title: "Gleiche ID", parts: [{ id: "1:1", locator: "x", path: ["Saftladen"], visual: { family: "Kantig Grotesk", ground: PEACH } }] }] });
    const a = await state("lichtwerk"), b = await state("saftladen");
    expect(subject(a, "lichtwerk-haupt", "color:" + PEACH)).toBeUndefined();
    expect(subject(b, "saftladen", "color:" + GREEN)).toBeUndefined();
    expect(subject(a, "lichtwerk-haupt", "color:" + GREEN)).toBeTruthy();
    await expect(ob.decide({ workspaceId: "saftladen", ...person, decisions: [{ type: "assign", parts: [{ sourceId: "figma/LW001", partId: "1:2" }], nodeId: "saftladen" }] }))
      .rejects.toThrow("Unbekannter Teil");
  });

  it("speichert die Akte auch in Postgres", async () => {
    const db = new PGlite();
    const sql = { query: async <T,>(text: string, params?: unknown[]) => (await db.query<T>(text, params)).rows };
    const pg = new Onboarding(sqlOnboarding(sql));
    await pg.start({ workspaceId: "saftladen", name: "Saftladen" });
    await pg.decide({ workspaceId: "saftladen", ...person, decisions: saftladenNodes.map(node => ({ type: "node", node }) as DecisionInput) });
    await pg.addSources({ workspaceId: "saftladen", sources: saftladenSources() });
    const a = analyze(await pg.load("saftladen"));
    expect(a.insightsFor("saftladen").some(i => i.subject === "font:kantig grotesk")).toBe(true);
    const snap = { revision: 1, groups: [], owners: [] };
    const storage = sqlOnboarding(sql);
    expect(await storage.latestArchitecture!()).toBeNull();
    expect(await storage.appendArchitecture!(1, snap)).toBe(true);
    expect(await storage.appendArchitecture!(1, { ...snap, revision: 2 })).toBe(false);
    expect(await sqlOnboarding(sql).latestArchitecture!()).toEqual(snap);
    await db.close();
  });
});

describe("Ende zu Ende über MCP", () => {
  it("analysiert, klärt mit einem Menschen und macht bestätigtes Wissen für neue Aufgaben verfügbar", async () => {
    const connect = async (review: boolean) => {
      const client = new Client({ name: "test", version: "1" });
      const [x, y] = InMemoryTransport.createLinkedPair();
      const server = createMcp(core, review);
      await Promise.all([server.connect(x), client.connect(y)]);
      return {
        call: async (name: string, args: Record<string, unknown>) => {
          const r = await client.callTool({ name, arguments: args });
          if (r.isError) throw Error((r.content as { text: string }[])[0].text);
          return r as { structuredContent: Record<string, any>; content: { type: string; text?: string }[] };
        },
        close: () => Promise.all([client.close(), server.close()]),
      };
    };
    const agent = await connect(false), reviewer = await connect(true);
    try {
      const images = { lime: await png(LIME, 64, 64, 1), dup: await png(GREEN, 64, 64, 2) };
      await agent.call("start_brand_onboarding", { workspaceId: "lichtwerk", name: "Lichtwerk" });
      await agent.call("record_onboarding_decision", { workspaceId: "lichtwerk", ...person, decisions: lichtwerkNodes.map(node => ({ type: "node", node })) });
      const added = await agent.call("add_brand_sources", { workspaceId: "lichtwerk", sources: [lichtwerkFigma(images)] });
      expect(added.structuredContent.progress.parts).toBe(17);

      const review = await agent.call("review_brand_onboarding", { workspaceId: "lichtwerk", sections: ["architecture", "questions"], questionLimit: 6 });
      const next = review.structuredContent.questions.next as { id: string; kind: string; options: { id: string }[] }[];
      expect(next.length).toBeLessThanOrEqual(6);
      expect(review.content.some(c => c.type === "image")).toBe(true);
      const sig = next.find(q => q.kind === "signature") ?? (await state("lichtwerk")).questions.find(q => q.kind === "signature")!;
      await agent.call("record_onboarding_decision", { workspaceId: "lichtwerk", by: "person", reason: "Lime ist bewusst die einzige laute Farbe.", questionId: sig.id, optionId: "signature" });
      await agent.call("record_onboarding_decision", { workspaceId: "lichtwerk", by: "person", reason: "Das Grün trägt alles, das ist gesetzt.", decisions: [
        { type: "significance", nodeId: "lichtwerk-haupt", subject: "color:" + GREEN, role: "ground", significance: "core", strength: "fixed" },
        { type: "significance", nodeId: "lichtwerk-haupt", subject: "font:nordform serif", role: "headline", significance: "core", strength: "fixed" },
        { type: "statement", nodeId: "lichtwerk-haupt", dimension: "philosophy", kind: "principle", text: "Ruhige Flächen, ein einziger lauter Moment.", why: "Die Botschaft soll ernst bleiben und trotzdem auffallen." },
        { type: "reference", part: { sourceId: "figma/LW001", partId: "1:1" }, nodeId: "lichtwerk-haupt", take: ["typography", "color"], notFor: ["composition"],
          takeNote: "Die kräftige Serif mit dem kleinen Lime-Akzent übernehmen.", avoid: "Der Aufbau ist zu voll, nicht als Kompositionsvorbild nehmen." },
      ] });

      // An agent cannot install a new design profile.
      const preview = await agent.call("publish_brand_understanding", { workspaceId: "lichtwerk", nodeId: "lichtwerk-haupt", brandId: "lichtwerk-haupt" });
      expect(preview.structuredContent.saved).toBe(false);
      expect(preview.structuredContent.profile.kit.colors).toMatchObject({ "ground-1": GREEN.toUpperCase() });
      expect(preview.structuredContent.skipped.some((s: { why: string }) => s.why.includes("Tendenz"))).toBe(true);
      await expect(agent.call("publish_brand_understanding", { workspaceId: "lichtwerk", nodeId: "lichtwerk-haupt", brandId: "lichtwerk-haupt", save: true, installProfile: true }))
        .rejects.toThrow("Review");

      const published = await reviewer.call("publish_brand_understanding", { workspaceId: "lichtwerk", nodeId: "lichtwerk-haupt", brandId: "lichtwerk-haupt", save: true, installProfile: true });
      expect(published.structuredContent.profileState).toBe("created");
      const ids = published.structuredContent.memoryIds as string[];
      expect(ids.length).toBeGreaterThanOrEqual(5);
      // Proposals only. Nothing is applied before a human approves.
      const pending = await agent.call("get_brand_memory", { brandId: "lichtwerk-haupt", status: "pending" });
      expect(pending.structuredContent.total).toBe(ids.length);
      for (const id of ids) await reviewer.call("confirm_learning", { brandId: "lichtwerk-haupt", id, action: "approve", reason: "Im Onboarding bestätigt." });

      // A medium this brand never had.
      const direction = await composeDirection(core, { brandId: "lichtwerk-haupt", brief: "Leuchtschrift über dem Eingang zur Spendengala",
        deliverable: { medium: "Lichtinstallation" }, context: { application: "Event" }, objective: { goal: "awareness", keyMessage: "Licht schenken" } } as never);
      const lime = direction.decisions.find(d => d.id.startsWith("m-") && d.statement.toLowerCase().includes(LIME));
      expect(lime).toMatchObject({ significance: "signature", dimension: "color" });
      expect(direction.decisions.some(d => d.statement.includes("Ruhige Flächen"))).toBe(true);
      expect(direction.visualMemory[0]).toMatchObject({ takes: ["typography", "color"], notFor: ["composition"] });

      // Publishing again changes nothing and never overwrites.
      const again = await reviewer.call("publish_brand_understanding", { workspaceId: "lichtwerk", nodeId: "lichtwerk-haupt", brandId: "lichtwerk-haupt", save: true, installProfile: true });
      expect(again.structuredContent.items.every((i: { state: string }) => i.state === "already-approved")).toBe(true);

      // Revoking the signature answer points to the memory entry that still rests on it.
      const file = await ob.load("lichtwerk");
      const sigDecision = file.decisions.find(d => d.questionId === sig.id)!;
      const revoked = await agent.call("revoke_onboarding_decision", { workspaceId: "lichtwerk", decisionId: sigDecision.id, by: "person", reason: "Lime war nur für 2026 gedacht." });
      const still = revoked.structuredContent.memoryStillActive as { id: string }[];
      expect(still).toHaveLength(1);
      await reviewer.call("confirm_learning", { brandId: "lichtwerk-haupt", id: still[0].id, action: "revoke", reason: "Onboarding-Antwort widerrufen." });
      const after = await composeDirection(core, { brandId: "lichtwerk-haupt", brief: "Leuchtschrift über dem Eingang", deliverable: { medium: "Lichtinstallation" } } as never);
      expect(after.decisions.some(d => d.id.startsWith("m-") && d.significance === "signature" && d.statement.toLowerCase().includes(LIME))).toBe(false);

      await nodes("lichtwerk", [{ id: "lichtblick", name: "Lichtblick", aliases: ["Strahlkraft"], kind: "variant", parentId: "lichtwerk-haupt" }]);
      const tool = "publish_brand_architecture";
      const bindings = [{ nodeId: "lichtwerk" }, { nodeId: "lichtwerk-haupt", brandId: "lichtwerk-haupt" },
        { nodeId: "lichtblick", brandId: "lichtwerk-haupt" }, { nodeId: "kinderbande", brandId: "kiosk" }];
      const request = { workspaceId: "lichtwerk", bindings };
      const plan = await agent.call(tool, request);
      const save = { ...request, previewId: plan.structuredContent.previewId, save: true };
      await expect(agent.call(tool, save)).rejects.toThrow("Review");
      await expect(reviewer.call(tool, { ...save, bindings: [] })).rejects.toThrow("Vorschau");
      expect(core.identities.resolve("Strahlkraft").status).toBe("unmatched");
      await reviewer.call(tool, save);
      await expect(reviewer.call(tool, save)).rejects.toThrow("Vorschau");
      expect((await agent.call("resolve_brand_identity", { brief: "Lichtwerk Strahlkraft" })).structuredContent)
        .toMatchObject({ brandId: "lichtwerk-haupt", productIds: ["lichtblick"] });
      const restarted = await localCore(root);
      expect(restarted.identities.resolve("Kinderbande").brandId).toBe("kiosk");
      expect(restarted.identities.resolve("Kinderbande und Lichtblick").status).toBe("ambiguous");

      // Same observations as the parent. Approval must never cross the product boundary.
      const target = { workspaceId: "lichtwerk", nodeId: "lichtwerk-haupt", brandId: "lichtwerk-haupt", productId: "lichtblick", save: true };
      const variant = await agent.call("publish_brand_understanding", target);
      const scoped = variant.structuredContent.memoryIds as string[];
      expect(scoped.length).toBeGreaterThan(0);
      expect(scoped.some(id => ids.includes(id))).toBe(false);
      const entries = (await core.memory.load(target.brandId)).entries;
      for (const id of scoped) expect(entries.get(id)).toMatchObject({ status: "pending", scope: { productId: "lichtblick" } });
      expect((await agent.call("publish_brand_understanding", target)).structuredContent.memoryIds).toEqual(scoped);
      await expect(agent.call("publish_brand_understanding", { ...target, productId: "kinderbande" })).rejects.toThrow("Designprofil");
    } finally { await agent.close(); await reviewer.close(); }
  });

  it("verweigert Wissen für ein Profil ohne Bestätigung und mischt keine Marken", async () => {
    await lichtwerk();
    await expect(publish(ob, core, { workspaceId: "lichtwerk", nodeId: "kinderbande", brandId: "kiosk", includeTendencies: false, save: true, installProfile: false }, false))
      .resolves.toMatchObject({ saved: true, memoryIds: [] });
    const kiosk = await core.memory.load("kiosk");
    expect(kiosk.entries.size).toBe(0);
  });
});
