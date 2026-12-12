import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it, expect } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { localCore } from "@/mcp/local";
import { createMcp } from "@/mcp/server";
import { composeDirection } from "@/direction/compose";
import { planConcept } from "@/headless/concept";
import { planJob } from "@/headless/workflow";
import { proposeImage, proposalInput } from "@/headless/recall";
import { snapshot } from "@/headless/projects";
import { sqlJournal } from "@/headless/journal";
import { BrandMemory } from "@/headless/memory";
import { PGlite } from "@electric-sql/pglite";

let root: string, core: Awaited<ReturnType<typeof localCore>>;
const brandId = "kiosk";
const briefing = {
  brandId,
  brief: "Limette als leuchtende Silhouette",
  context: { application: "Retail", dwellSeconds: 2 },
  audience: { who: "Laufkundschaft" },
  objective: { goal: "conversion", action: "Probieren", keyMessage: "Limette" },
  deliverable: { medium: "Leuchtobjekt" },
};
const proposal = {
  brandId,
  scope: { level: "application", application: "Retail" },
  aspect: "composition",
  observation: "Persönliches Feedback",
  proposal: "Silhouette groß zeigen",
  why: "Die Form bleibt aus der Ferne klar",
  avoid: "Farbe und Preis",
  source: { kind: "reference", id: "limonade" },
};
const idea = { project: "brief", briefing, idea: "Große Silhouette", ratio: "4:5" };
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "lv-recall-"));
  core = await localCore(root);
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

it("trennt Sichtung, Freigabe und Modellweitergabe über echte MCP-Aufrufe", async () => {
  const connect = async (review: boolean) => {
    const client = new Client({ name: "test", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    const server = createMcp(core, review);
    await Promise.all([server.connect(a), client.connect(b)]);
    return {
      call: (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args }),
      close: () => Promise.all([client.close(), server.close()]),
    };
  };
  const agent = await connect(false),
    reviewer = await connect(true);
  try {
    const pending = await agent.call("propose_visual_memory", proposal);
    expect(pending.structuredContent).toMatchObject({
      entry: { status: "pending", visual: { allowModel: false } },
    });
    const id = (pending.structuredContent as {entry:{id:string}}).entry.id;
    const decision = { brandId, id, action: "approve", reason: "Freigegeben" };
    expect((await composeDirection(core, briefing)).visualMemory).toEqual([]);
    expect((await agent.call("confirm_learning", decision)).isError).toBe(true);
    expect((await reviewer.call("inspect_visual_memory", { brandId, id })).content).toEqual(
      expect.arrayContaining([expect.objectContaining({ type: "image" })]),
    );
    await reviewer.call("confirm_learning", decision);
    const result = await agent.call("get_creative_direction", briefing);
    expect(result.structuredContent).toMatchObject({
      visualMemory: [{ id: "memory:" + id, avoid: proposal.avoid }],
      previews: { delivered: expect.arrayContaining(["memory:" + id]) },
    });
    expect(JSON.stringify(result)).not.toContain(proposal.observation);
    const d = await composeDirection(await localCore(root), briefing);
    expect(d.decisions.some((x) => x.id === "m-" + id)).toBe(false);
    expect(
      (await composeDirection(core, { ...briefing, context: { application: "Event" } })).visualMemory,
    ).toEqual([]);
    expect((await composeDirection(core, { mode: "free", brief: briefing.brief })).visualMemory).toEqual([]);
    await expect(
      planConcept(core, { ...idea, references: [{ id: "memory:" + id, take: "Form" }] }, "preview"),
    ).rejects.toThrow("intern");
    await reviewer.call("confirm_learning", { ...decision, action: "revoke" });
    expect((await composeDirection(core, briefing)).visualMemory).toEqual([]);
  } finally {
    await agent.close();
    await reviewer.close();
  }
});
it("friert eine gesichtete Ansicht ein und sperrt nach Widerruf auch die Bildplanung", async () => {
  const key = { brandId, project: "archive" };
  const make = (color: string) =>
    snapshot.parse({
      intent: "Test",
      views: [
        {
          id: "art",
          medium: "Display",
          width: 100,
          height: 100,
          layers: [{ id: "ink", kind: "fill", x: 0, y: 0, width: 100, height: 100, color }],
        },
      ],
    });
  await core.projects!.insert(key, 1, make("#172221"));
  const input = proposalInput.parse({
    ...proposal,
    allowModel: true,
    source: { kind: "project", project: key.project, viewId: "art", revision: 1 },
  });
  const { event, jpeg } = await proposeImage(core, input, async () => undefined);
  await core.projects!.insert(key, 2, make("#FFFFFF"));
  await expect(proposeImage(core, input, async () => undefined)).rejects.toThrow("Projektrevision");
  const review = { brandId, id: event.entry.id, reason: "Gesehen" };
  await core.memory.record({
    kind: "decide",
    at: new Date().toISOString(),
    data: { ...review, action: "approve" },
  });
  const spec = { ...idea, references: [{ id: "memory:" + review.id, take: "Form" }] };
  const out = await planConcept(core, spec, "preview");
  expect(out.payload.image_urls).toEqual(["data:image/jpeg;base64," + jpeg.toString("base64")]);
  expect(JSON.stringify(out.payload)).not.toContain(proposal.observation);
  await core.memory.record({
    kind: "decide",
    at: new Date().toISOString(),
    data: { ...review, action: "revoke" },
  });
  await expect(planConcept(core, spec, "preview")).rejects.toThrow("aktuell");
});
it("prüft die Wirkung und weist auf fast identische Explorationen hin", async () => {
  const result = await planJob(core, {
    project: "test",
    briefing: { ...briefing, mode: "explore" },
    ideas: ["Eine große Limette über dem roten Tisch", "Eine große Limette über dem blauen Tisch"].map(
      (idea) => ({ idea, ratio: "4:5" }),
    ),
  });
  expect(result).toMatchObject({
    status: "preview",
    direction: {
      creativeCheck: {
        priority: "Limette",
        tests: expect.arrayContaining([
          expect.objectContaining({ id: "exposure" }),
          expect.objectContaining({ id: "action", expected: "Probieren" }),
        ]),
      },
    },
    diversityWarnings: [{ variants: [1, 2] }],
  });
});
it("lädt die archivierten Bytes nach einem SQL-Neustart nur für dieselbe Marke", async () => {
  const pg = new PGlite();
  try {
    const memory = () =>
      new BrandMemory(
        sqlJournal({ query: async <T>(q: string, p = []) => (await pg.query(q, p)).rows as T[] }),
      );
    const bytes = Buffer.from("proof");
    const digest = await memory().freeze(brandId, bytes);
    expect(await memory().picture(brandId, digest)).toEqual(bytes);
    await expect(memory().picture("other", digest)).rejects.toThrow("fehlt");
  } finally {
    await pg.close();
  }
}, 20000);
