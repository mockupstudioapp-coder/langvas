import { PGlite } from "@electric-sql/pglite";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createMemoryStore } from "@/storage/store";
import { type Sql } from "@/storage/sql";
import { DS_INDEX_ID } from "@/design-system/extract/kit-store";
import { BrandMemory, assignment, decision, feedback, query, type Event } from "@/headless/memory";
import { compareDesigns } from "@/headless/compare";
import { publishedCatalog } from "@/headless/brands";
import { localJournal } from "@/headless/local-journal";
import { sqlJournal } from "@/headless/journal";
import { localCore } from "@/mcp/local";
import { serveMcp } from "@/mcp/http";
import kiosk from "../examples/kiosk.json";

let root: string;
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), "langvas-test-")); });
afterEach(async () => { await rm(root, { force: true, recursive: true }); });
const now = () => new Date().toISOString();
const job = assignment.parse({ brandId: "kiosk", brief: "Neue Sorte", application: "Retail" });
const data = feedback.parse({ brandId: "kiosk", designId: "file/frame-9", version: "2", aspect: "product",
  observation: "Produkt ist größer", proposal: "Die Dose darf angeschnitten sein.", why: "Aus drei Metern erkennbar.",
  scope: { level: "application", application: "Retail" }, brandFit: "final", designQuality: "both" });
function propose(extra: Partial<typeof data> = {}): Event {
  return { kind: "propose", at: now(), data: { ...data, ...extra } };
}
function judge(id: string, action: "approve" | "reject" | "revoke" = "approve"): Event {
  return { kind: "decide", at: now(), data: decision.parse({ id, brandId: "kiosk", action, reason: "Team-Review" }) };
}

describe("Headless Brand Memory", () => {
  it("wirkt erst nach Freigabe und nur im passenden Auftrag, über Prozessgrenzen hinweg", async () => {
    const core = await localCore(root);
    const { entry } = await core.memory.record(propose());
    const get = async (input = job) => (await (await localCore(root)).direct(input)).direction.artDirection;
    expect((await get()).learnings).toEqual([]);
    await core.memory.record(judge(entry.id));
    expect((await get()).decisions).toContainEqual(expect.objectContaining({ source: entry.id, direction: data.proposal }));
    expect((await get({ ...job, application: "RETAIL" })).learnings).toHaveLength(1);
    expect((await get({ ...job, application: "Event" })).learnings).toEqual([]);
    expect((await get({ ...job, brandId: "nordlicht" })).learnings).toEqual([]);
    expect((await get()).learnings[0]).not.toHaveProperty("observation");
    await core.memory.record(judge(entry.id, "revoke"));
    expect((await get()).learnings).toEqual([]);
    await expect(core.memory.record(judge(entry.id))).rejects.toThrow("Status");
    const result = await core.memory.list(query.parse({ brandId: "kiosk" }));
    expect(result.items[0]).toMatchObject({ status: "revoked", designQuality: "both", brandFit: "final" });
    expect(result.items[0].history.map(h => h.action)).toEqual(["approve", "revoke"]);
  });

  it("unterscheidet Kampagne, Einsatzort und Marke, auch bei widersprüchlichen Tendenzen", async () => {
    const core = await localCore(root);
    for (const [level, scope] of [
      ["all", { level: "brand" }], ["retail", data.scope],
      ["launch", { level: "campaign", campaign: "Launch", application: "Retail" }],
    ] as const) {
      const row = await core.memory.record(propose({ scope, proposal: level }));
      await core.memory.record(judge(row.entry.id));
    }
    const selected = async (application: string, campaign?: string) =>
      (await core.direct({ ...job, application, campaign })).direction.artDirection.learnings.map(e => e.proposal);
    expect(await selected("Retail", "Launch")).toEqual(["launch", "retail", "all"]);
    expect(await selected("Retail")).toEqual(["retail", "all"]);
    expect(await selected("Event", "Launch")).toEqual(["all"]);
    expect(await selected("Retail", "Launch 2")).toEqual(["retail", "all"]);
  });

  it("behandelt Wiederholungen und parallele Entscheidungen ohne stilles Überschreiben", async () => {
    const a = new BrandMemory(localJournal(root)), b = new BrandMemory(localJournal(root));
    const [first, second] = await Promise.all([a.record(propose()), b.record(propose())]);
    expect(first.entry.id).toBe(second.entry.id);
    expect([first.duplicate, second.duplicate].sort()).toEqual([false, true]);
    const id = first.entry.id;
    const results = await Promise.allSettled([a.record(judge(id)), b.record(judge(id, "reject"))]);
    expect(results.filter(x => x.status === "fulfilled")).toHaveLength(1);
    expect((await a.load("kiosk")).revision).toBe(2);
    expect((await a.record(propose())).duplicate).toBe(true);
  });

  it("behält die Vorschlags-ID über Postgres-JSONB und neue Clients", async () => {
    const db = new PGlite();
    try {
      const sql: Sql = { query: async <T,>(text: string, params = []) => (await db.query(text, params)).rows as T[] };
      const a = new BrandMemory(sqlJournal(sql)), b = new BrandMemory(sqlJournal(sql));
      const { entry } = await a.record(propose());
      expect((await b.record(propose())).duplicate).toBe(true);
      await b.record(judge(entry.id));
      expect((await a.load("kiosk")).entries.get(entry.id)?.status).toBe("approved");
      expect((await a.load("nordlicht")).entries.size).toBe(0);
    } finally { await db.close(); }
  }, 30000);
});

describe("Marke und Ausgabe", () => {
  it("gibt passende Vorbilder mit Begründung aus und hält den Rest zurück", async () => {
    const core = await localCore(root);
    const pack = (await core.direct(job)).direction;
    expect(pack.artDirection.references.map(e => e.id)).toEqual(["limonade", "schrift"]);
    expect(pack.artDirection.medium.join(" ")).toContain("wenig Fläche");
    expect(pack.artDirection.decisions.some(d => d.aspect === "product")).toBe(true);
    expect(pack.handoff.width).toBeCloseTo(595.276);
    const mixed = await core.direct({ ...job, application: "Event", brief: "Konzert im Supermarkt", campaign: "Retail" });
    expect(mixed.direction.artDirection.visualLanguage).toContain("Nacht im Kiez");
    expect(mixed.direction.artDirection.references[0].id).toBe("abend");
    expect(mixed.direction.artDirection.hierarchy[0]).not.toEqual(pack.artDirection.hierarchy[0]);
    expect((await core.direct({ ...job, application: "Event" })).direction.artDirection.references.map(e => e.id)).toEqual(["abend", "schrift"]);
    expect((await core.direct({ ...job, application: "Messe" })).direction.artDirection.references.map(e => e.id)).toEqual(["schrift"]);
    await expect(core.brand("fremd")).rejects.toThrow("Marke unbekannt");
  });

  it("lädt private Kits, liest keine beliebigen Pfade und verbirgt nicht freigegebene Assets", async () => {
    await mkdir(join(root, "kits"));
    const privateKit = { ...kiosk, id: "privat", examples: [{ ...kiosk.examples[0], src: "../kits/privat.json" }],
      assets: { photos: [{ id: "secret", name: "Original", subject: "Dose", approval: "pending" }] } };
    await writeFile(join(root, "kits", "privat.json"), JSON.stringify(privateKit));
    const core = await localCore(root);
    expect((await core.direct({ ...job, brandId: "privat" })).direction.brand.assets).toEqual([]);
    expect(await core.catalog.reference!("privat", "../kits/privat.json")).toBeNull();
    expect(await core.catalog.reference!("privat", "https://example.com/pic.jpg")).toBeNull();
  });

  it("zeigt remote nur explizit gebundene, weiterhin veröffentlichte Marken", async () => {
    const store = createMemoryStore();
    const cat = publishedCatalog(store, new Map([["alias", "ds-kiosk"]]));
    await store.putProbe(DS_INDEX_ID, "index", { entries: [{ id: "ds-kiosk", name: "Eck" }, { id: "ds-privat", name: "Andere" }] });
    expect(await cat.list()).toEqual([{ id: "alias", name: "Eck" }]);
    expect(await cat.get("ds-privat")).toBeNull();
    await store.putProbe(DS_INDEX_ID, "index", { entries: [] });
    expect(await cat.get("alias")).toBeNull();
  });

  it("meldet messbare Abweichungen separat von der kreativen Sichtprüfung", async () => {
    const core = await localCore(root);
    const frame = { width: 595, height: 842, layers: [
      { type: "text" as const, id: "headline", role: "display" as const, x: 0, y: 1, width: 440, height: 100,
        color: "#FFFFFF", background: "#EEEEEE", family: "Fremd", weight: 900, size: 50 },
      { type: "asset" as const, id: "pack", assetId: "unbekannt" },
    ] };
    const out = await core.evaluate({ assignment: job, frame });
    expect(out.findings.map(f => f.code)).toEqual(["font", "weight", "color", "margin", "contrast", "asset"]);
    expect(out.review.some(q => q.source === "limonade")).toBe(true);
    expect((await core.memory.load("kiosk")).revision).toBe(0);
  });
});

describe("MCP über HTTP", () => {
  const agent = "a".repeat(36), reviewer = "b".repeat(36);
  const post = async (method: string, params: object, token = agent, origin?: string) => {
    const core = await localCore(root);
    const req = new Request("https://example.org/api/mcp", {
      method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream",
        authorization: "Bearer " + token, ...(origin ? { origin } : {}) },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    return serveMcp(req, { agent, reviewer }, () => ({ core }));
  };

  it("bleibt ohne Konfiguration aus und lehnt falsche Tokens und fremde Origins ab", async () => {
    const req = new Request("https://example.org/api/mcp", { method: "POST" });
    expect((await serveMcp(req, {}, () => { throw Error(); })).status).toBe(404);
    expect((await serveMcp(req, { agent, reviewer: agent }, () => { throw Error(); })).status).toBe(404);
    expect((await post("tools/list", {}, "falsch")).status).toBe(401);
    expect((await post("tools/list", {}, agent, "https://example.org")).status).toBe(403);
  });

  it("bietet Figma-Analyse über HTTP ohne persönlichen Figma-Zugang an", async () => {
    const { result } = await (await post("tools/list", {})).json();
    const names = result.tools.map((t: { name: string }) => t.name);
    expect(names).toEqual(expect.arrayContaining(["inspect_figma_sources", "analyze_visual_grammar", "analyze_composition"]));
    expect(names).not.toContain("read_figma_index");
    const prompt = await (await post("prompts/get", { name: "onboard_figma", arguments: {
      url: "https://www.figma.com/design/Example/File",
    } })).json();
    expect(prompt.result.messages[0].content.text).toContain("inspect_figma_sources");
    const response = await (await post("tools/call", { name: "inspect_figma_sources", arguments: {
      pages: [{ id: "p", name: "Archive" }],
    } })).json();
    expect(response.result.structuredContent.counts.pages).toEqual({ legacy: 1 });
  });

  it("zeigt Studien getrennt von bestätigten Hinweisen und speichert über HTTP keine Rohdaten", async () => {
    const study = { brandId: "kiosk", pages: [{ id: "p", name: "Live", frames: [{ id: "a", name: "A" }, { id: "b", name: "B" }] }],
      composition: { layouts: ["a","b"].map(frameId => ({
        frameId, context: job.application, width: 100, height: 100, layers: [
          { layerId: frameId, role: "Ground", fill: "#123456", x: 0, y: 0, width: 100, height: 100 },
        ],
      })) } };
    const call = async (name: string, args: object) =>
      (await (await post("tools/call", { name, arguments: args })).json()).result;
    const research = { study, intent: "message" };
    const input = { ...job, research };
    const out = (await call("get_art_direction", input)).structuredContent;
    expect(out.studyDirection.direction).toContain("#123456");
    expect(out.artDirection.learnings).toHaveLength(0);
    expect((await call("save_direction_study", study)).isError).toBe(true);
    const core = await localCore(root);
    const saved = await core.memory.record(propose({ aspect: "color" }));
    await core.memory.record(judge(saved.entry.id));
    const updated = (await call("get_art_direction", input)).structuredContent;
    expect(updated.studyDirection.direction).toBeNull();
    expect(updated.artDirection.learnings).toHaveLength(1);
    const preview = (await call("synthesize_direction", { brandId: job.brandId, brief: job.brief,
      application: job.application, ...research })).structuredContent;
    expect(preview.approved).toHaveLength(1);
    expect(preview.direction).toBeNull();
  });

  it("handelt MCP aus und trennt Freigaberechte bei jedem Aufruf", async () => {
    const init = await post("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect((await init.json()).result.serverInfo.name).toBe("langvas");
    const list = async (token: string) => (await (await post("tools/list", {}, token)).json()).result.tools.map((x: {name: string}) => x.name);
    const prompt = await (await post("prompts/get", { name: "direct_poster", arguments: { brandId: job.brandId, brief: job.brief, application: job.application } })).json();
    expect(prompt.result.messages[0].content.text).toContain("get_art_direction");
    expect(await list(reviewer)).toContain("confirm_learning");
    expect(await list(agent)).not.toContain("confirm_learning");
    const call = async (name: string, args: object, token = agent) =>
      (await (await post("tools/call", { name, arguments: args }, token)).json()).result;
    const { entry } = (await call("record_feedback", data)).structuredContent;
    const review = judge(entry.id).data;
    expect((await call("confirm_learning", review)).isError).toBe(true);
    expect((await call("get_art_direction", job)).structuredContent.artDirection.learnings).toEqual([]);
    expect((await call("confirm_learning", review, reviewer)).structuredContent.entry.status).toBe("approved");
    expect((await call("get_art_direction", job)).structuredContent.artDirection.learnings).toHaveLength(1);
    expect((await call("get_art_direction", { ...job, format: "video" })).isError).toBe(true);
    expect((await call("get_art_direction", { ...job, brandId: "unknown" })).isError).toBe(true);
    expect((await call("record_feedback", { ...data, status: "approved" })).isError).toBe(true);
  });
});

describe("Rückweg aus einem Editor", () => {
  const box = { id: "pack", x: 120, y: 120, width: 400, height: 900 };
  const draft = { version: "a", width: 1000, height: 1400, layers: [box] };
  const input = { brandId: "kiosk", designId: "frame-68", draft };
  it("vergleicht Ebenen relativ zur Framegröße, unabhängig von Skalierung und Reihenfolge", () => {
    const final = { version: "b", width: 500, height: 700, layers: [
      { id: "neu", x: 0, y: 0, width: 20, height: 16 },
      { id: "pack", x: 60, y: 60, width: 300, height: 450 },
    ] };
    const out = compareDesigns({ ...input, final });
    expect(out.changes).toEqual([{ id: "pack", field: "widthPct", from: 40, to: 60 }]);
    expect(out.added).toEqual(["neu"]);
    expect(out.removed).toEqual([]);
  });
  it("verwechselt fehlende Messungen nicht mit Änderungen und verweigert mehrdeutige IDs", () => {
    const final = { ...draft, version: "b", layers: [{ ...box, color: "#DEAD00" }] };
    expect(compareDesigns({ ...input, final }).changes).toEqual([]);
    expect(() => compareDesigns({ ...input, final: { ...final, layers: [box, box] } })).toThrow("eindeutig");
    expect(() => compareDesigns({ ...input, final: draft })).toThrow("Fassungen");
  });
});
