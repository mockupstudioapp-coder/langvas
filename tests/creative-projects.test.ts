import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { localCore } from "@/mcp/local";
import { createMcp } from "@/mcp/server";
import { conceptSpec, planConcept } from "@/headless/concept";
import { localVisualStore } from "@/headless/local-journal";
import { visualQueue } from "@/headless/visual-queue";
import { inspectProject, snapshot, sqlProjects } from "@/headless/projects";
import { PGlite } from "@electric-sql/pglite";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "lv-project-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});
const key = { brandId: "kiosk", project: "test" };
const input = conceptSpec.parse({
  project: key.project,
  briefing: {
    brandId: key.brandId,
    brief: "Geheimes Projekt am Regal",
    deliverable: { medium: "Leuchtobjekt" },
    context: { application: "Retail" },
  },
  idea: "Schwebende Limette im Raum",
  ratio: "16:9",
  references: [{ id: "limonade", take: "Silhouette", crop: { x: 0, y: 0, width: 0.6, height: 1 } }],
  parts: [
    { name: "Personalkosten", treatment: "fact" },
    { name: "fehlt", treatment: "original" },
  ],
});
const data = snapshot.parse({
  intent: "Eine überraschende Installation",
  mandatory: ["Hallo"],
  resources: [{ id: "main", name: "Idee", source: "concept", locator: "figma:xyz" }],
  views: [
    {
      id: "portal",
      medium: "Portal",
      width: 500,
      height: 300,
      layers: [{ id: "hero", kind: "image", resource: "main", x: 0, y: 0, width: 500, height: 300 }],
    },
  ],
});
it("bindet die universelle Referenz und nur die ausgewählten Teile an den Auftrag", async () => {
  const core = await localCore(root);
  const { preview, payload } = await planConcept(core, input, "mock");
  expect(payload.image_urls).toHaveLength(1);
  expect(JSON.stringify(payload)).not.toMatch(/Geheimes|Personalkosten|fehlt/);
  expect(preview.handoff.missing).toEqual(["fehlt"]);
  expect(preview.settings.aspect_ratio).toBe("16:9");
  expect((await planConcept(core, { ...input, references: [] }, "mock")).preview.jobId).not.toEqual(preview.jobId);
  await expect(planConcept(core, { ...input, references: [{ id: "fake", take: "x" }] }, "mock")).rejects.toThrow(
    "Vorbilder",
  );
});
it("liest in free keine Marken und übermittelt keine Referenzen", async () => {
  const core = await localCore(root);
  const spy = vi.spyOn(core, "brand");
  const free = { ...input, briefing: { brief: "Neue Idee", mode: "free" } };
  await expect(planConcept(core, free, "preview")).rejects.toThrow("Free");
  const { payload } = await planConcept(core, { ...free, references: [], parts: [] }, "preview");
  expect(payload.image_urls).toBeUndefined();
  expect(spy).not.toHaveBeenCalled();
});
it("verweigert geänderte oder nicht freigegebene Bestellungen vor dem Netzaufruf", async () => {
  const core = await localCore(root);
  const queue = visualQueue(localVisualStore(root), { LANGVAS_MCP_VISUALS: "fal", FAL_KEY: "fake" })!;
  const {
    preview: { jobId },
  } = await planConcept(core, input, "fal");
  await expect(queue.submitConcept(core, { request: input, jobId, allowPaid: false })).rejects.toThrow(
    "Kostenfreigabe",
  );
  await expect(
    queue.submitConcept(core, { request: { ...input, idea: "Abweichendes Motiv" }, jobId, allowPaid: true }),
  ).rejects.toThrow("geändert");
});
it("arbeitet über den echten MCP und setzt nach Neustart ohne Markenänderung fort", async () => {
  const core = await localCore(root);
  const server = createMcp(core, false, visualQueue(localVisualStore(root), { LANGVAS_MCP_VISUALS: "mock" }));
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  try {
    const call = (name: string, args: Record<string, unknown>) =>
      client.callTool({ name, arguments: args }) as Promise<{
        isError?: boolean;
        structuredContent?: Record<string, unknown>;
      }>;
    const preview = (await call("prepare_concept", input)).structuredContent!;
    expect(preview).toBeDefined();
    const jobId = preview.jobId;
    const order = { request: preview.request, jobId };
    expect((await call("generate_concept", order)).structuredContent?.status).toBe("pending");
    expect((await call("get_visual", { brandId: key.brandId, jobId })).structuredContent?.status).toBe("ready");
    expect((await call("generate_concept", order)).structuredContent?.status).toBe("ready");
    const checked = await call("prepare_handoff", { ...key, snapshot: data });
    expect(checked.structuredContent?.issues).toContain("portal · Pflichttext fehlt · Hallo");
    const save = { ...key, expectedRevision: 0, snapshot: data };
    const writes = await Promise.all([call("save_project", save), call("save_project", save)]);
    expect(writes.filter((w) => w.isError)).toHaveLength(1);
    expect((await call("get_project", key)).structuredContent?.snapshot).toEqual(data);
    const other = await localCore(root);
    expect(await other.projects!.latest(key)).toEqual({ revision: 1, snapshot: data });
    expect(await other.projects!.latest({ ...key, productId: "other" })).toBeNull();
    expect((await other.memory.load(key.brandId)).revision).toBe(0);
  } finally {
    await client.close();
    await server.close();
  }
});
it("weist erfundene Originale und fehlende Ebenenquellen zurück", async () => {
  const core = await localCore(root);
  await expect(inspectProject(core, key, { ...data, resources: [] })).rejects.toThrow("Bildreferenz");
  await expect(
    inspectProject(core, key, {
      ...data,
      resources: [{ id: "main", name: "Idee", source: "original", assetId: "fake" }],
    }),
  ).rejects.toThrow("Markenasset");
});
it("speichert getrennte, versionierte Projektstände in SQL", { timeout: 30000 }, async () => {
  const db = new PGlite();
  try {
    const store = sqlProjects({ query: async <T>(q: string, p?: unknown[]) => (await db.query<T>(q, p)).rows });
    expect(await store.insert(key, 1, data)).toBe(true);
    expect(await store.insert(key, 1, data)).toBe(false);
    expect(await store.latest(key)).toEqual({ revision: 1, snapshot: data });
    expect(await store.latest({ ...key, brandId: "other" })).toBeNull();
  } finally {
    await db.close();
  }
});
it("übernimmt bei Explore nur die nicht geöffneten Eigenschaften derselben Referenz", async () => {
  const { selectReferences } = await import("@/direction/brand");
  const kit = await (await localCore(root)).brand("kiosk");
  const custom = {
    ...kit,
    examples: [{ ...kit.examples[0], format: "any", focus: ["composition", "color"] as ("composition" | "color")[] }],
  };
  const [ref] = selectReferences(custom, [], "Retail", "Retail", ["composition"]);
  expect(ref.borrow).toEqual(["Farbe"]);
  expect(ref.translate).toEqual(["Aufbau"]);
});

it("stellt je Bildidee nur gewählte Bausteine bereit und bindet die Auswahl an den Modellauftrag", async () => {
  const core = await localCore(root);
  const kit = await core.brand("kiosk");
  const catalog = structuredClone(kit);
  catalog.colorContexts = [{ id: "edition", name: "Sommer", colors: { accent: "#EE1290" } }];
  catalog.directionProfile!.worlds.find(w => w.id === "object")!.prompt = "Markanter Schatten";
  catalog.directionProfile!.worlds.find(w => w.id === "night")!.prompt = "Licht in der Nacht";
  vi.spyOn(core.catalog, "get").mockResolvedValue(catalog);
  const idea = { ...input, references: [] };
  const plain = await planConcept(core, idea, "preview");
  expect(plain.payload.prompt).toBe(input.idea);
  const base = await planConcept(core, { ...idea, brandCues: ["palette"] }, "preview");
  expect(base.payload.prompt).toContain("#D9FF4F");
  expect(base.payload.prompt).not.toMatch(/EE1290|Archivo|Markanter/);
  const request = { ...idea, brandCues: ["palette:edition", "type:display", "world:object"] };
  const result = await planConcept(core, request, "preview");
  expect(result.payload.prompt).toContain("#EE1290");
  expect(result.payload.prompt).toContain("Archivo Black");
  expect(result.payload.prompt).toContain("Markanter Schatten");
  expect(result.payload.prompt).not.toMatch(/D9FF4F|Licht in der Nacht|Personalkosten|Geheimes|Kiosk|Inter/);
  expect(result.preview.jobId).not.toBe(base.preview.jobId);
  expect((await planConcept(core, result.preview.request, "preview")).preview.jobId).toBe(result.preview.jobId);
  catalog.colorContexts[0].colors.accent = "#BB1222";
  expect((await planConcept(core, request, "preview")).preview.jobId).not.toBe(result.preview.jobId);
  await expect(planConcept(core, { ...idea, brandCues: ["world:night"] }, "preview")).rejects.toThrow("Markenbaustein");
  await expect(planConcept(core, { ...request, briefing: { brief: "Freie Idee", mode: "free" } }, "preview")).rejects.toThrow("Free");
});
