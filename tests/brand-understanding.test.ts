import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { localCore } from "@/mcp/local";
import { createMcp } from "@/mcp/server";

/**
 * Realistic onboarding of a fictional brand family "Hafenhaus": a charity with a current
 * CI (navy, Hafen Sans, lime only for actions), an unmarked old CI from 2015, an archive,
 * a competitor moodboard, a donation flyer with a one-off orange, a draft, and a kids show
 * "Kajütenbande" with its own visual language. All data is invented.
 */

type Res = { isError?: boolean; structuredContent?: Record<string, any>; content: { type: string; text?: string }[] };
let root: string;
let call: (name: string, args: Record<string, unknown>) => Promise<Res>;
let close: () => Promise<void>;

const flyer = (n: number, accent?: string, extra: Record<string, unknown> = {}) => ({
  source: "Kampagnen 2024.pdf", kind: "pdf", locator: "Seite " + n, path: ["Kampagnen 2024"], date: "2024-09",
  visual: { family: "Hafen Sans", weight: 800, ground: "#0B2545", foreground: "#FFFFFF", ...(accent ? { accent } : {}) }, ...extra,
});

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "langvas-understanding-"));
  const core = await localCore(root);
  const server = createMcp(core, false);
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  call = async (name, args) => {
    const r = await client.callTool({ name, arguments: args }) as Res;
    if (r.isError) throw new Error(name + ": " + r.content[0]?.text);
    return r;
  };
  close = async () => { await client.close(); await server.close(); };
});
afterAll(async () => { await close(); await rm(root, { recursive: true, force: true }); });

describe("Markenverständnis über MCP", () => {
  it("liest gemischtes Material ein und trennt Status nach Namen", async () => {
    const parts = [
      ...Array.from({ length: 8 }, (_, i) => flyer(i + 1, "#C8F000")),
      flyer(9),
      flyer(10, "#FFA32B", { locator: "Seite 10", text: "Spendenflyer Weihnachten" }),
      ...[1, 2, 3].map(n => ({ source: "Jahresbericht 2015.pdf", kind: "pdf", locator: "Seite " + n, path: ["Jahresbericht 2015"], date: "2015",
        visual: { family: "Classic Serif", weight: 700, ground: "#8B1E2D", foreground: "#FFFFFF" } })),
      { source: "Design.fig", kind: "figma", locator: "9:1", path: ["Archiv", "alte CI"], visual: { family: "Old Grotesk", ground: "#D62828" } },
      { source: "Design.fig", kind: "figma", locator: "7:1", path: ["Moodboard Wettbewerb"], visual: { family: "Rival Display", ground: "#00A6FB" } },
      { source: "Design.fig", kind: "figma", locator: "8:1", path: ["Entwürfe", "Kampagne 2025"], visual: { family: "Hafen Sans", ground: "#0B2545", accent: "#FF4FA3" } },
    ];
    const out = (await call("ingest_brand_sources", { workspace: "hafenhaus", name: "Hafenhaus", parts })).structuredContent!;
    const byTitle = Object.fromEntries(out.sources.map((s: any) => [s.title, s.status]));
    expect(byTitle["Design.fig / Archiv / alte CI"]).toBe("legacy");
    expect(byTitle["Design.fig / Moodboard Wettbewerb"]).toBe("external");
    expect(byTitle["Design.fig / Entwürfe / Kampagne 2025"]).toBe("draft");
    expect(byTitle["Kampagnen 2024.pdf"]).toBe("unknown");
    expect(out.questions.ask.length).toBeLessThanOrEqual(3);
  });

  it("unterscheidet Häufigkeit von Bedeutung", async () => {
    // The agent looked at the pages and saw that lime only marks the donate button.
    await call("record_brand_knowledge", { workspace: "hafenhaus", items: [
      { type: "insight", scopeIds: ["hafenhaus"], dimension: "color", subject: "color:#c8f000", role: "Handlungsaufforderung",
        statement: "Lime nur auf dem Spenden-Button", basis: "observed", by: "agent", value: { hex: "#C8F000", area: 0.02 },
        evidence: Array.from({ length: 8 }, (_, i) => ({ sourceId: srcId("Kampagnen 2024.pdf"), locator: "Seite " + (i + 1) })) },
    ] });
    const u = (await call("get_brand_understanding", { workspace: "hafenhaus" })).structuredContent!;
    const k = u.knowledge.find((x: any) => x.scopeId === "hafenhaus");
    const lime = k.signatures.find((s: any) => s.subject === "color:#c8f000");
    expect(lime.basis).toBe("inferred");
    expect(lime.reason).toMatch(/2 % der Fläche/);
    // White titles are consistent too, but neutral: a tendency, not a signature.
    expect(k.signatures.some((s: any) => s.subject === "color:#ffffff")).toBe(false);
    const qs = u.questions.ask.map((q: any) => q.key).join(" ");
    expect(qs).toMatch(/generations:/);
    const all = [...u.questions.ask, ...u.questions.deferred].map((q: any) => q.key).join(" ");
    expect(all).toMatch(/exception:hafenhaus:color\|color #ffa32b/);
  });

  it("zeigt Generationen als Frage und löst sie mit einer Antwort auf", async () => {
    let ctx = (await call("get_brand_context", { workspace: "hafenhaus", brief: "Plakat Spendenaufruf", view: "json" })).structuredContent!;
    expect(ctx.uncertain.some((i: any) => /Classic Serif/.test(i.statement))).toBe(true);
    expect(ctx.history.some((h: any) => /Old Grotesk/.test(h.statement))).toBe(true);
    expect(JSON.stringify(ctx)).not.toMatch(/Rival Display/);
    const q = ctx.questions.ask.find((x: any) => x.key.startsWith("generations:"));
    await call("record_brand_knowledge", { workspace: "hafenhaus", items: [
      { type: "answer", question: q.key, answer: "Der Jahresbericht 2015 ist noch die alte CI.", choice: "Zweiter Stand ist aktuell, der andere alt" },
      { type: "source_status", sourceId: srcId("Jahresbericht 2015.pdf"), status: "legacy", reason: "Jonny: alte CI" },
      { type: "source_status", sourceId: srcId("Kampagnen 2024.pdf"), status: "current", reason: "Jonny: aktuell" },
    ] });
    ctx = (await call("get_brand_context", { workspace: "hafenhaus", brief: "Plakat Spendenaufruf", view: "json" })).structuredContent!;
    expect(ctx.uncertain.some((i: any) => /Classic Serif/.test(i.statement))).toBe(false);
    expect(ctx.history.some((h: any) => /Classic Serif/.test(h.statement))).toBe(true);
    expect(ctx.questions.ask.some((x: any) => x.key === q.key)).toBe(false);
    // The one-off orange stays a precedent, never a rule.
    expect(ctx.latitude.precedents.some((i: any) => i.value?.hex === "#FFA32B" && i.kind === "exception")).toBe(true);
    // Drafts are not part of the brand. They show up as room to explore only when asked.
    expect(ctx.latitude.precedents.some((i: any) => i.value?.hex === "#FF4FA3")).toBe(false);
    const explore = (await call("get_brand_context", { workspace: "hafenhaus", brief: "Plakat Spendenaufruf", mode: "explore", view: "json" })).structuredContent!;
    expect(explore.latitude.precedents.some((i: any) => i.value?.hex === "#FF4FA3" && i.kind === "experiment")).toBe(true);
  });

  it("trennt Subbrand von Dachmarke trotz organisatorischer Zugehörigkeit", async () => {
    await call("record_brand_knowledge", { workspace: "hafenhaus", items: [
      { type: "scope", id: "kajuetenbande", name: "Kajütenbande", aliases: ["Kajuetenbande"], category: "Kindersendung", parentId: "hafenhaus" },
      { type: "insight", scopeIds: ["hafenhaus"], dimension: "philosophy", statement: "Wir machen Mut, ohne zu predigen.", basis: "stated", by: "person",
        why: "Spender sollen sich als Teil der Lösung fühlen.", kind: "signature" },
      { type: "insight", scopeIds: ["hafenhaus"], dimension: "voice", statement: "Wir duzen.", basis: "stated", by: "person", kind: "binding" },
    ] });
    await call("ingest_brand_sources", { workspace: "hafenhaus", parts: [1, 2, 3, 4].map(n => ({
      source: "Kajütenbande Folge 12.fig", kind: "figma", locator: "12:" + n, path: ["Kajütenbande Folge 12"],
      visual: { family: "Bubble Round", weight: 900, ground: "#FFD23F", accent: "#7B2CBF" } })) });
    const u = (await call("get_brand_understanding", { workspace: "hafenhaus", scopeId: "kajuetenbande" })).structuredContent!;
    const kids = u.architecture.find((s: any) => s.id === "kajuetenbande");
    expect(kids.sources).toBe(1);
    const hint = kids.inheritanceHints.find((h: any) => h.dimension === "typography");
    expect(hint.suggested).toBe("no");
    expect(u.questions.ask.some((q: any) => q.key === "inherit:kajuetenbande:typography" || q.key === "inherit:kajuetenbande:color")).toBe(true);

    // Before the answer: the kids show's own title font and accent win their roles. Parent findings in other roles
    // still come through, but marked as unclear inheritance.
    let ctx = (await call("get_brand_context", { workspace: "hafenhaus", brief: "Sommerplakat für die Kajütenbande", view: "json" })).structuredContent!;
    expect(ctx.scope.id).toBe("kajuetenbande");
    expect(JSON.stringify(ctx.signatures)).not.toMatch(/Hafen Sans/);
    expect(ctx.inheritance.find((i: any) => i.dimension === "color").doubtful).toContain("Hafenhaus");
    expect(JSON.stringify(ctx.signatures)).not.toMatch(/#C8F000/);
    expect(ctx.signatures.some((i: any) => i.value?.hex === "#7B2CBF" && i.from.via === "self")).toBe(true);
    const inherited = [...ctx.signatures, ...ctx.tendencies].filter((i: any) => i.from.scopeId === "hafenhaus" && i.dimension !== "philosophy");
    expect(inherited.length).toBeGreaterThan(0);
    expect(inherited.every((i: any) => i.from.via === "unknown")).toBe(true);

    await call("record_brand_knowledge", { workspace: "hafenhaus", items: [
      { type: "scope", id: "kajuetenbande", name: "Kajütenbande", aliases: ["Kajuetenbande"], category: "Kindersendung", parentId: "hafenhaus",
        inherits: { typography: "no", color: "no", "*": "yes" } },
      { type: "answer", question: "inherit:kajuetenbande:typography", answer: "Die Kajütenbande hat eine komplett eigene Optik." },
    ] });
    ctx = (await call("get_brand_context", { workspace: "hafenhaus", brief: "Sommerplakat für die Kajütenbande", view: "json" })).structuredContent!;
    const text = JSON.stringify([ctx.signatures, ctx.tendencies, ctx.binding]);
    expect(text).toMatch(/Bubble Round/);
    expect(text).not.toMatch(/Hafen Sans|#C8F000/);
    // Philosophy and voice still come from the masterbrand.
    expect(ctx.philosophy.stated.some((i: any) => /Mut/.test(i.statement) && i.from.scopeId === "hafenhaus")).toBe(true);
    expect(ctx.binding.rules.some((i: any) => /duzen/.test(i.statement))).toBe(true);
    // An organisational mention does not move the masterbrand brief.
    const main = (await call("get_brand_context", { workspace: "hafenhaus", brief: "Spendenbrief Herbst", view: "json" })).structuredContent!;
    expect(main.scope.id).toBe("hafenhaus");
  });

  it("hält Hypothesen getrennt und macht Entscheidungen widerrufbar", async () => {
    const r = (await call("record_brand_knowledge", { workspace: "hafenhaus", items: [
      { type: "insight", scopeIds: ["hafenhaus"], dimension: "philosophy", statement: "Die Marke wirkt nüchtern und zuversichtlich.", basis: "inferred", by: "agent",
        evidence: [{ sourceId: srcId("Kampagnen 2024.pdf"), locator: "Seite 2" }] },
    ] })).structuredContent!;
    const id = r.ids[0].id;
    let ctx = (await call("get_brand_context", { workspace: "hafenhaus", view: "json" })).structuredContent!;
    expect(ctx.philosophy.hypotheses.map((i: any) => i.id)).toContain(id);
    expect(ctx.philosophy.stated.map((i: any) => i.id)).not.toContain(id);
    await call("record_brand_knowledge", { workspace: "hafenhaus", items: [{ type: "review", target: id, action: "reject", reason: "Eher warm als nüchtern.", by: "person" }] });
    ctx = (await call("get_brand_context", { workspace: "hafenhaus", view: "json" })).structuredContent!;
    expect(ctx.philosophy.hypotheses.map((i: any) => i.id)).not.toContain(id);
    await call("record_brand_knowledge", { workspace: "hafenhaus", items: [{ type: "review", target: id, action: "revoke", reason: "Doch offen lassen.", by: "person" }] });
    ctx = (await call("get_brand_context", { workspace: "hafenhaus", view: "json" })).structuredContent!;
    expect(ctx.philosophy.hypotheses.map((i: any) => i.id)).toContain(id);

    // Supersede and restore.
    const next = (await call("record_brand_knowledge", { workspace: "hafenhaus", items: [
      { type: "insight", scopeIds: ["hafenhaus"], dimension: "philosophy", statement: "Die Marke wirkt warm und zuversichtlich.", basis: "stated", by: "person" },
    ] })).structuredContent!.ids[0].id;
    await call("record_brand_knowledge", { workspace: "hafenhaus", items: [{ type: "review", target: id, action: "supersede", replacement: next, reason: "Präziser", by: "person" }] });
    ctx = (await call("get_brand_context", { workspace: "hafenhaus", view: "json" })).structuredContent!;
    expect(JSON.stringify(ctx.philosophy)).not.toMatch(/nüchtern/);
    // Revoking the decision on the old finding brings it back. Both stay visible until someone decides.
    await call("record_brand_knowledge", { workspace: "hafenhaus", items: [{ type: "review", target: id, action: "revoke", reason: "Zurück", by: "person" }] });
    ctx = (await call("get_brand_context", { workspace: "hafenhaus", view: "json" })).structuredContent!;
    expect(JSON.stringify(ctx.philosophy)).toMatch(/nüchtern/);
    expect(JSON.stringify(ctx.philosophy)).toMatch(/warm/);
  });

  it("liefert Referenzen nach gestalterischer Funktion und Vererbung", async () => {
    await call("record_brand_knowledge", { workspace: "hafenhaus", items: [
      { type: "reference", id: "lime-button", sourceId: srcId("Kampagnen 2024.pdf"), locator: "Seite 3", region: { x: 0.6, y: 0.8, width: 0.3, height: 0.1 },
        functions: ["color-use", "signature-detail"], notFor: ["typography"], scopeIds: ["hafenhaus"], quality: "exemplary", why: "Lime nur als Knopf, sonst ruhige Fläche.", by: "person" },
      { type: "reference", id: "hafen-foto", sourceId: srcId("Kampagnen 2024.pdf"), locator: "Seite 5", functions: ["photography", "people"], scopeIds: ["hafenhaus"],
        why: "Menschen im Alltag, Tageslicht, nah dran.", by: "agent" },
      { type: "reference", id: "kajuete-titel", sourceId: srcId("Kajütenbande Folge 12.fig / Kajütenbande Folge 12"), locator: "12:1", functions: ["typography", "illustration"], scopeIds: ["kajuetenbande"],
        why: "Runde, hüpfende Buchstaben.", by: "agent" },
      { type: "reference", id: "moodboard", sourceId: srcId("Design.fig / Moodboard Wettbewerb"), functions: ["typography"], scopeIds: ["hafenhaus"], why: "Wettbewerb", by: "agent" },
    ] });
    const kidsType = (await call("find_brand_references", { workspace: "hafenhaus", scopeId: "kajuetenbande", functions: ["typography"], includeImages: false })).structuredContent!;
    expect(kidsType.references.map((r: any) => r.id)).toEqual(["kajuete-titel"]);
    const kidsPhoto = (await call("find_brand_references", { workspace: "hafenhaus", scopeId: "kajuetenbande", functions: ["photography"], includeImages: false })).structuredContent!;
    expect(kidsPhoto.references.map((r: any) => r.id)).toEqual(["hafen-foto"]);
    expect(kidsPhoto.references[0].via).toBe("yes");
    const color = (await call("find_brand_references", { workspace: "hafenhaus", functions: ["color-use", "packaging"], includeImages: false })).structuredContent!;
    expect(color.references[0]).toMatchObject({ id: "lime-button", region: { x: 0.6 } });
    expect(color.missing).toEqual(["packaging"]);
    const rootType = (await call("find_brand_references", { workspace: "hafenhaus", functions: ["typography"], includeImages: false })).structuredContent!;
    expect(rootType.references).toEqual([]);
  });

  it("wird nach Veröffentlichung für die Creative Direction nutzbar", async () => {
    let u = (await call("get_brand_understanding", { workspace: "hafenhaus", scopeId: "hafenhaus" })).structuredContent!;
    expect(u.knowledge[0].publish.ready).toBe(false);
    expect(u.knowledge[0].publish.missing.join(" ")).toMatch(/Prinzip|Bildwelt/);
    await call("record_brand_knowledge", { workspace: "hafenhaus", items: [
      { type: "insight", scopeIds: ["hafenhaus"], dimension: "principle", statement: "Eine Botschaft pro Fläche.", why: "Spender entscheiden im Vorbeigehen.", basis: "stated", by: "document",
        kind: "tendency", evidence: [{ sourceId: srcId("Kampagnen 2024.pdf"), locator: "Seite 1", quote: "Eine Botschaft pro Fläche." }] },
      { type: "insight", scopeIds: ["hafenhaus"], dimension: "photography", statement: "Menschen im Alltag bei Tageslicht, nah und unaufgeregt.", basis: "observed", by: "agent",
        evidence: [1, 2, 5].map(n => ({ sourceId: srcId("Kampagnen 2024.pdf"), locator: "Seite " + n })) },
      { type: "scope", id: "hafenhaus", name: "Hafenhaus", category: "Dachmarke", profile: true },
    ] });
    u = (await call("get_brand_understanding", { workspace: "hafenhaus", scopeId: "hafenhaus" })).structuredContent!;
    expect(u.knowledge[0].publish).toEqual({ ready: true, missing: [] });
    const brands = (await call("list_brands", {})).structuredContent!.brands.map((b: any) => b.id);
    expect(brands).toContain("hafenhaus");
    const dir = (await call("get_creative_direction", { brief: "Spendenaufruf als Plakat am Hafen", brandId: "hafenhaus", deliverable: { medium: "Plakat" }, view: "json" })).structuredContent!;
    const text = JSON.stringify(dir);
    expect(text).toMatch(/#C8F000/i);
    expect(text).toMatch(/Hafen Sans/);
  });

  it("rendert den Kontext auch als Text für jedes Modell", async () => {
    const r = await call("get_brand_context", { workspace: "hafenhaus", brief: "Instagram-Karussell zum Ehrenamt", medium: "Social", view: "markdown" });
    const md = r.content[0].text!;
    expect(md).toMatch(/^# Markenkontext: Hafenhaus/);
    expect(md).toMatch(/## Signaturen/);
    expect(md).toMatch(/gedeutet/);
    expect(md).toMatch(/Frühere Stände/);
  });
});

function srcId(title: string) {
  return lookup.get(title) ?? (() => { throw new Error("Quelle fehlt: " + title); })();
}
const lookup = new Map<string, string>();
beforeAll(async () => {
  // Source ids are content hashes; resolve them by title through the public tool.
  const orig = call;
  call = async (name, args) => {
    const r = await orig(name, args);
    if (name === "ingest_brand_sources") for (const s of r.structuredContent!.sources) lookup.set(s.title, s.id);
    return r;
  };
});
