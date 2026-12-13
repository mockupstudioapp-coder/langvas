import { copyFile, mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { composeDirection, type UniversalDirection } from "@/direction/compose";
import { reviewBriefing } from "@/direction/briefing";
import { renderDirection } from "@/direction/render";
import { briefingSchema } from "@/direction/schema";
import { matchModules } from "@/direction/modules";
import { decision, feedback, relevant, assignment, type Event } from "@/headless/memory";
import { localCore } from "@/mcp/local";
import { createMcp } from "@/mcp/server";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "langvas-direction-"));
  await mkdir(join(root, "kits"));
  await copyFile(join(import.meta.dirname, "../examples/hafenkaffee.essence.json"), join(root, "kits", "hafenkaffee.json"));
});
afterEach(async () => { await rm(root, { force: true, recursive: true }); });

const direct = async (input: Record<string, unknown>) => composeDirection(await localCore(root), { brandId: "hafenkaffee", ...input });
const find = (d: UniversalDirection, id: string) => d.decisions.find(x => x.id === id);
const now = () => new Date().toISOString();

describe("Universelles Briefing", () => {
  it("erkennt Medien über Module, auch zusammengesetzte Wörter, und vermeidet Fehltreffer", () => {
    expect(matchModules("Kaffeebeutel 250 g").map(m => m.id)).toEqual(["packaging"]);
    expect(matchModules("Stand auf der Gastromesse").map(m => m.id)).toEqual(["environment"]);
    expect(matchModules("Wir wollen die Ergebnisse messen und einen guten Eindruck machen")).toEqual([]);
    expect(matchModules("Instagram Reel").map(m => m.id).sort()).toEqual(["motion", "social"]);
  });

  it("modelliert Medium, Format, Zielgruppe, Ziel, Kontext und Technik getrennt", () => {
    const b = briefingSchema.parse({
      brief: "Neue Sorte vorstellen", deliverable: { medium: "Instagram Reel", format: { aspectRatio: "9:16", durationSeconds: 15 } },
      audience: { who: "Studierende" }, objective: { goal: "awareness", keyMessage: "Neu im Regal" },
      context: { application: "Launch" }, constraints: [{ kind: "technical", statement: "Untertitel eingebrannt" }],
    });
    const r = reviewBriefing(b);
    expect(r.medium.traits).toMatchObject({ time: "timed", sound: "present", surroundings: "competitive" });
    expect(r.medium.traitSources.time).toBe("context");
    expect(r.goal).toBe("awareness");
    expect(r.assumptions.map(a => a.field)).not.toContain("audience.who");
  });

  it("trifft bei Lücken Annahmen und fragt nur Wichtiges, höchstens dreimal", () => {
    const none = reviewBriefing(briefingSchema.parse({ brief: "Etwas Schönes für den Herbst" }));
    expect(none.questions[0]).toMatchObject({ priority: "blocking" });
    expect(none.questions.length).toBeLessThanOrEqual(3);
    expect(none.assumptions.map(a => a.field)).toEqual(expect.arrayContaining(["objective.goal", "audience.who"]));

    const keyword = reviewBriefing(briefingSchema.parse({ brief: "Newsletter an Bestandskunden: bitte jetzt anmelden" }));
    expect(keyword.questions.some(q => q.priority === "blocking")).toBe(false);
    expect(keyword.assumptions.find(a => a.field === "deliverable.medium")?.value).toBe("E-Mail");
    expect(keyword.goal).toBe("conversion");
  });

  it("lehnt widersprüchliche Modi ab", () => {
    expect(() => reviewBriefing(briefingSchema.parse({ brief: "Test", mode: "free", brandId: "kiosk" }))).toThrow("Free");
    expect(() => reviewBriefing(briefingSchema.parse({ brief: "Test", explore: { dimensions: ["color"] } }))).toThrow("explore");
  });
});

describe("Creative Direction in verschiedenen Medien", () => {
  const media = [
    { medium: "Landingpage", expect: { canvas: "adaptive", output: "screen" }, module: "web", dim: "accessibility" },
    { medium: "Instagram Reel", expect: { time: "timed", surroundings: "competitive" }, module: "motion", dim: "motion" },
    { medium: "Kaffeebeutel", expect: { space: "object", surroundings: "competitive" }, module: "packaging", dim: "space" },
    { medium: "Newsletter", expect: { time: "sequential" }, module: "email", dim: "imagery" },
    { medium: "Pitch Deck", expect: { output: "projection" }, module: "presentation", dim: "hierarchy" },
    { medium: "Jahresbericht", expect: { text: "long", attention: "read" }, module: "editorial", dim: "typography" },
    { medium: "Fahrzeugfolierung Lieferwagen", expect: { space: "environment", distance: "far" }, module: "environment", dim: "space" },
  ];
  for (const m of media) it("trägt die Marke in " + m.medium, async () => {
    const d = await direct({ brief: "Winterröstung bekannt machen.", deliverable: { medium: m.medium } });
    expect(d.schema).toBe("langvas.creative-direction/v1");
    expect(d.medium.traits).toMatchObject(m.expect);
    expect(d.medium.modules.map(x => x.id)).toContain(m.module);
    expect(d.decisions.some(x => x.layer === "medium" && x.evidence[0].ref === m.module)).toBe(true);
    expect(d.decisions.some(x => x.dimension === m.dim)).toBe(true);
    // Portabel: Haltung, feste Werte und Ton in jedem Medium.
    for (const id of ["b-stance", "b-palette", "b-fonts", "b-voice", "b-logo"]) expect(find(d, id)?.transfer).toBe("portable");
    for (const x of d.decisions) {
      expect(x.evidence.length).toBeGreaterThan(0);
      expect(x.rationale.length).toBeGreaterThan(0);
    }
    expect(renderDirection(d)).toContain("## Entscheidungen");
  });

  it("zeigt Bewegung und Klang nur, wenn das Medium sie hat", async () => {
    const poster = await direct({ brief: "Plakat für die Winterröstung", deliverable: { medium: "Plakat A2" } });
    const video = await direct({ brief: "Spot für die Winterröstung", deliverable: { medium: "Video" } });
    expect(poster.decisions.some(x => x.dimension === "motion" || x.dimension === "sound")).toBe(false);
    expect(video.decisions.some(x => x.dimension === "motion")).toBe(true);
    expect(video.decisions.some(x => x.dimension === "sound")).toBe(true);
  });

  it("überträgt lokale Medienbelege nur, wo sie gelten, und sonst als Übersetzung", async () => {
    const web = await direct({ brief: "Winterröstung", deliverable: { medium: "Website" } });
    expect(find(web, "b-medium-web-1")).toMatchObject({ transfer: "local", strength: "option" });
    expect(web.decisions.some(x => x.id.startsWith("b-medium-print"))).toBe(false);
    const flyer = await direct({ brief: "Winterröstung", deliverable: { medium: "Flyer" } });
    expect(find(flyer, "b-medium-print-1")).toMatchObject({ transfer: "local", strength: "lean" });
  });
});

describe("Unbekannte Medien", () => {
  it("funktioniert ohne Modul über Hinweise im Briefing und findet das verwandteste belegte Medium", async () => {
    const d = await direct({ brief: "Gäste beim Ankommen aufmerksam machen.", deliverable: { medium: "Duftspur im Hotelfoyer mit Lichtprojektion" } });
    expect(d.medium.known).toBe(false);
    expect(d.medium.modules).toEqual([]);
    expect(d.medium.traits).toMatchObject({ space: "environment", output: "projection" });
    expect(d.medium.traitSources.space).toBe("context");
    expect(d.questions.some(q => q.question.includes("Duftspur") && q.priority === "improves")).toBe(true);
    expect(d.decisions.some(x => x.id === "u-space-environment")).toBe(true);
    expect(find(d, "b-stance")).toBeDefined();
    expect(d.medium.nearestEvidence?.medium).toBe("print");
    expect(d.decisions.filter(x => x.id.startsWith("b-nearest")).every(x => x.transfer === "translate" && x.confidence === "low")).toBe(true);
  });

  it("übernimmt Eigenschaften, die der Agent angibt, und fragt dann nicht nach", async () => {
    const d = await direct({ brief: "Interaktive Hologramm-Theke im Flughafen", deliverable: {
      medium: "Hologramm-Theke", traits: { attention: "interact", time: "live", space: "object", distance: "hand", output: "projection", text: "minimal", surroundings: "competitive" },
    } });
    expect(d.medium.traitSources).toMatchObject({ attention: "briefing", space: "briefing" });
    expect(d.questions.some(q => q.question.includes("Hologramm"))).toBe(false);
    expect(d.decisions.some(x => x.dimension === "interaction")).toBe(true);
    expect(d.decisions.some(x => x.dimension === "space")).toBe(true);
  });
});

describe("Häufigkeit ist nicht Bedeutung", () => {
  it("hält ein seltenes Signaturelement sichtbar und stärkt es im Konkurrenzumfeld", async () => {
    const web = await direct({ brief: "Winterröstung", deliverable: { medium: "Website" } });
    const line = find(web, "b-element-kupferlinie")!;
    expect(line).toMatchObject({ frequency: "selten", significance: "signature", strength: "option", transfer: "portable" });
    expect(find(web, "b-color-kupfer")).toMatchObject({ significance: "signature" });
    expect(find(web, "b-element-stempel")).toMatchObject({ significance: "supporting" });
    // Dominante Fläche ohne Beleg bleibt unterstützend.
    expect(find(web, "b-color-nebel")?.significance).toBe("supporting");
    expect(web.concept.anchors).toContain(line.statement);
    expect(web.concept.mustCarry).not.toContain(line.statement);

    const shelf = await direct({ brief: "Winterröstung", deliverable: { medium: "Kaffeebeutel" } });
    expect(find(shelf, "b-element-kupferlinie")).toMatchObject({ strength: "strong", frequency: "selten" });
    expect(find(shelf, "b-element-stempel")?.strength).toBe("option");
  });

  it("behält seltene Farbpaare als bewusste Möglichkeit und schließt nur „nie“ aus", async () => {
    const d = await direct({ brief: "Abendveranstaltung", deliverable: { medium: "Plakat" } });
    expect(find(d, "b-pair-tiefsee-kupfer-rarely")).toMatchObject({ strength: "option", frequency: "selten" });
    expect(find(d, "b-pair-tiefsee-signal-never")?.strength).toBe("avoid");
    expect(d.concept.avoid).toContain("Kupfer nie als Fläche.");
  });

  it("nutzt eine ausdrückliche Bedeutung aus dem Marken-Modell", async () => {
    const file = join(root, "kits", "hafenkaffee.json");
    const e = JSON.parse(await readFile(file, "utf8"));
    e.elements[1].significance = "signature";
    await (await import("node:fs/promises")).writeFile(file, JSON.stringify(e));
    const d = await direct({ brief: "Winterröstung", deliverable: { medium: "Website" } });
    expect(find(d, "b-element-stempel")).toMatchObject({ significance: "signature", significanceReason: "Im Marken-Modell festgelegt." });
  });

  it("aktiviert kontextgebundene Farben nur im passenden Kontext", async () => {
    const outside = await direct({ brief: "Winterröstung", deliverable: { medium: "Plakat" } });
    expect(outside.decisions.some(x => x.id === "b-color-signalgrun")).toBe(false);
    expect(outside.memory.notApplied.some(n => n.ref === "color.Signalgrün")).toBe(true);
    const shop = await direct({ brief: "Winterröstung", deliverable: { medium: "Landingpage" }, context: { application: "Shop" } });
    expect(shop.decisions.some(x => x.id === "b-color-signalgrun")).toBe(true);
  });
});

describe("Creative Modes und Gedächtnis", () => {
  const data = feedback.parse({ brandId: "hafenkaffee", designId: "mail/1", version: "1", aspect: "imagery",
    observation: "Bild oben wurde oft nicht geladen", proposal: "In E-Mails das erste Bild durch eine typografische Zeile ersetzen.",
    why: "Die Botschaft kommt auch ohne Bilder an.", scope: { level: "brand", medium: "E-Mail" } });
  const propose = (d = data): Event => ({ kind: "propose", at: now(), data: d });
  const judge = (id: string): Event => ({ kind: "decide", at: now(), data: decision.parse({ brandId: "hafenkaffee", id, action: "approve", reason: "Review" }) });

  it("Explore öffnet Dimensionen, behält Anker und verändert das Gedächtnis nicht", async () => {
    const core = await localCore(root);
    const before = (await core.memory.load("hafenkaffee")).revision;
    const d = await composeDirection(core, { brandId: "hafenkaffee", mode: "explore", brief: "Winterröstung", deliverable: { medium: "Plakat" },
      explore: { dimensions: ["imagery", "typography"] } });
    expect(d.experimental).toBe(true);
    expect(d.freedom.explore).toEqual(["imagery", "typography"]);
    expect(find(d, "b-world-handwerk")?.strength).toBe("open");
    expect(find(d, "b-title")?.strength).toBe("open");
    expect(find(d, "b-fonts")?.strength).toBe("fixed");
    expect(find(d, "b-title-accent")).toMatchObject({ significance: "signature", strength: "option" });
    expect(find(d, "b-title-avoid")?.strength).toBe("avoid");
    expect(find(d, "f-explore-imagery")?.layer).toBe("freedom");
    expect((await core.memory.load("hafenkaffee")).revision).toBe(before);

    const auto = await composeDirection(core, { brandId: "hafenkaffee", mode: "explore", brief: "Winterröstung", deliverable: { medium: "Plakat" } });
    expect(auto.freedom.explore).toHaveLength(2);
    expect(auto.decisions.filter(x => x.significance === "signature").every(x => x.strength !== "open")).toBe(true);
  });

  it("Explore-Feedback bleibt Vorschlag bis zur Freigabe und ist danach als solches erkennbar", async () => {
    const core = await localCore(root);
    const { entry } = await core.memory.record(propose({ ...data, mode: "explore" }));
    const mail = { brief: "Bestandskunden informieren", deliverable: { medium: "Newsletter" } };
    expect((await direct(mail)).memory.applied).toEqual([]);
    await core.memory.record(judge(entry.id));
    const d = await direct(mail);
    expect(d.memory.applied).toEqual([entry.id]);
    expect(find(d, "m-" + entry.id)).toMatchObject({ transfer: "local", strength: "strong", dimension: "imagery" });
    expect(find(d, "m-" + entry.id)?.rationale).toContain("experimentellen");
  });

  it("nutzt bei der Bedeutung nur Feedback aus dem passenden Medium und der passenden Kampagne", async () => {
    const core = await localCore(root);
    for (const scope of [{level:"brand", medium:"E-Mail"}, {level:"campaign", campaign:"Winter"}] as const) {
      const { entry } = await core.memory.record(propose({ ...data, scope, aspect:"color",
        proposal:"Nebel ist als Hintergrund prägend.", why:"Nebel macht den Auftritt erkennbar." }));
      await core.memory.record(judge(entry.id));
    }
    const print = await direct({ brief:"Neue Sorte", deliverable:{medium:"Plakat"} });
    expect(print.memory.applied).toEqual([]);
    expect(find(print,"b-color-nebel")?.significance).toBe("supporting");
    const email = await direct({ brief:"Neue Sorte", deliverable:{medium:"Newsletter"} });
    expect(find(email,"b-color-nebel")?.significance).toBe("core");
    const winter = await direct({ brief:"Neue Sorte", deliverable:{medium:"Newsletter"}, context:{campaign:"Winter"} });
    expect(find(winter,"b-color-nebel")?.significance).toBe("signature");
  });

  it("begrenzt Freigaben auch bei ähnlichen Mediennamen", async () => {
    const core = await localCore(root);
    const { entry } = await core.memory.record(propose({ ...data, scope:{ level:"brand", medium:"Instagram Story" } }));
    await core.memory.record(judge(entry.id));
    const direction = (medium:string) => direct({ brief:"Neue Sorte", deliverable:{medium} });
    expect((await direction("Instagram Reel")).memory.applied).toEqual([]);
    expect((await direction("Instagram Story")).memory.applied).toEqual([entry.id]);
  });

  it("wendet medienbezogene Freigaben nur im passenden Medium an", async () => {
    const core = await localCore(root);
    const { entry } = await core.memory.record(propose());
    await core.memory.record(judge(entry.id));
    const web = await direct({ brief: "Winterröstung", deliverable: { medium: "Landingpage" } });
    expect(web.memory.applied).toEqual([]);
    expect(web.memory.skipped).toEqual([{ id: entry.id, why: "Gilt nur für das Medium „E-Mail“." }]);
    // Der A4-Pfad kennt nur Print und lässt die E-Mail-Erkenntnis ebenfalls weg.
    const { entries } = await core.memory.load("hafenkaffee");
    expect(relevant([...entries.values()], assignment.parse({ brandId: "hafenkaffee", brief: "x x x", application: "Retail" }))).toEqual([]);
  });

  it("wendet Einsatzort-Freigaben im Kontext an und markiert sie als Übersetzung", async () => {
    const core = await localCore(root);
    const retail = { ...data, aspect: "product" as const, proposal: "Produkt aus drei Metern erkennbar.", scope: { level: "application" as const, application: "Retail" } };
    const { entry } = await core.memory.record(propose(retail));
    await core.memory.record(judge(entry.id));
    const d = await direct({ brief: "Winterröstung", deliverable: { medium: "Kaffeebeutel" }, context: { application: "Retail" } });
    expect(find(d, "m-" + entry.id)).toMatchObject({ layer: "context", transfer: "translate", dimension: "product" });
    expect(d.intent.firstImpression).toContain("Produkt");
    const other = await direct({ brief: "Winterröstung", deliverable: { medium: "Kaffeebeutel" }, context: { application: "Event" } });
    expect(other.memory.skipped[0].why).toContain("Retail");
  });

  it("Free nutzt kein Markenwissen und liest kein Gedächtnis", async () => {
    const core = await localCore(root);
    core.catalog.get = async () => { throw new Error("Marke gelesen"); };
    core.memory.load = async () => { throw new Error("Gedächtnis gelesen"); };
    const d = await composeDirection(core, { mode: "free", brief: "Plakat für ein Nachbarschaftsfest", deliverable: { medium: "Plakat" } });
    expect(d.brand).toBeNull();
    expect(d.references).toEqual([]);
    expect(d.decisions.some(x => x.layer === "brand" || x.layer === "context")).toBe(false);
    expect(find(d, "f-free")?.strength).toBe("open");
  });

  it("verlangt für On Brand eine Marke", async () => {
    await expect(composeDirection(await localCore(root), { brief: "Ein Plakat", deliverable: { medium: "Plakat" } })).rejects.toThrow("Marke offen");
  });

  it("funktioniert auch mit einem Brand Kit ohne Marken-Modell", async () => {
    const d = await composeDirection(await localCore(root), { brandId: "kiosk", brief: "Neue Limo im Regal", deliverable: { medium: "Regal-Wobbler" }, context: { application: "Retail" } });
    expect(find(d, "b-essence")?.dimension).toBe("philosophy");
    expect(d.references[0]).toMatchObject({ id: "limonade" });
    expect(find(d, "b-world-object")).toBeDefined();
    expect(d.decisions.some(x => x.id === "b-world-night")).toBe(false);
  });
});

describe("MCP-Schnittstelle", () => {
  it("bietet Briefingprüfung, universelle Richtung und Module an", async () => {
    const server = createMcp(await localCore(root));
    const client = new Client({ name: "test", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const tools = (await client.listTools()).tools.map(t => t.name);
    expect(tools).toEqual(expect.arrayContaining(["review_briefing", "get_creative_direction", "list_medium_modules"]));
    expect((await client.listPrompts()).prompts.map(p => p.name)).toContain("direct_creative");

    const review = await client.callTool({ name: "review_briefing", arguments: { brief: "Messeauftritt", deliverable: { medium: "Messestand" } } });
    expect((review.structuredContent as { medium: { modules: { id: string }[] } }).medium.modules[0].id).toBe("environment");

    const res = await client.callTool({ name: "get_creative_direction", arguments: {
      brandId: "hafenkaffee", brief: "Winterröstung", deliverable: { medium: "Lichtinstallation am Kai", traits: { space: "environment", distance: "far" } },
    } });
    expect(res.isError).toBeFalsy();
    const out = res.structuredContent as UniversalDirection;
    expect(out.schema).toBe("langvas.creative-direction/v1");
    expect(out.medium.traitSources.space).toBe("briefing");
    const texts = (res.content as { type: string; text?: string }[]).filter(c => c.type === "text").map(c => c.text!);
    expect(JSON.parse(texts[0]).schema).toBe(out.schema);
    expect(texts[1]).toContain("# Creative Direction: Hafenkaffee");

    const free = await client.callTool({ name: "get_creative_direction", arguments: { mode: "free", brandId: "hafenkaffee", brief: "Test" } });
    expect(free.isError).toBe(true);
    const modules = await client.callTool({ name: "list_medium_modules", arguments: {} });
    expect((modules.structuredContent as { modules: unknown[] }).modules.length).toBeGreaterThanOrEqual(10);
    await client.close();
  });
});

describe("Allgemeiner Code", () => {
  it("enthält keine kundenspezifischen Marken", async () => {
    const dir = join(import.meta.dirname, "../src/direction");
    for (const file of await readdir(dir)) {
      const text = (await readFile(join(dir, file), "utf8")).toLowerCase();
      expect(text).not.toMatch(/heukelbach|pick.?em|hafenkaffee/);
    }
  });
});
