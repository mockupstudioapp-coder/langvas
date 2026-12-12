import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NB3 } from "@/design-space/image-layout/fal";
import { localVisualStore } from "@/headless/local-journal";
import { generateSpec, planVisual, visualSpec } from "@/headless/visual";
import { visualQueue } from "@/headless/visual-queue";
import { sqlVisualStore } from "@/headless/visual-store";
import { serveMcp } from "@/mcp/http";
import { localCore } from "@/mcp/local";
import type { Sql } from "@/storage/sql";

let root: string;
const network = vi.fn<typeof fetch>();
const request = visualSpec.parse({
  assignment: { brandId: "kiosk", application: "Retail", brief: "Neue Sorte am Regal. Interne Nr. 938.", campaign: "Projekt Grün" },
  layer: "background", scene: "Theke mit Pfirsichspalten, freie Fläche in der Mitte.",
});
const falEnv = { LANGVAS_MCP_VISUALS: "fal", FAL_KEY: "test-key" };
const mockEnv = { ...falEnv, LANGVAS_MCP_VISUALS: "mock" };
const urls = { status_url: "https://queue.fal.run/mock/status", response_url: "https://queue.fal.run/mock/response" };
const queue = () => visualQueue(localVisualStore(root), falEnv)!;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "langvas-visuals-"));
  vi.stubGlobal("fetch", network.mockReset().mockRejectedValue(new Error("network disabled")));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(root, { force: true, recursive: true });
});

describe("Nano-Bildaufträge", () => {
  it("plant freie Entwürfe ohne Abruf von Markenwissen oder Referenzen", async () => {
    const core = await localCore(root);
    const direct = vi.spyOn(core, "direct");
    const free = { ...request, creativeMode: "free" as const, assignment: { ...request.assignment, brandId: undefined } };
    await expect(planVisual(core, { ...free, creativeMode: undefined }, "preview")).rejects.toThrow("Marke");
    const plan = await planVisual(core, free, "preview");
    expect(plan.preview).toMatchObject({ creativeMode: "free", references: [], sources: [] });
    expect(plan.payload.prompt).toBe(request.scene);
    expect(plan.payload.image_urls).toBeUndefined();
    await expect(planVisual(core, { ...free, referenceIds: ["limonade"] }, "preview")).rejects.toThrow("Free");
    await expect(planVisual(core, { ...free, creativeMode: "explore" }, "preview")).rejects.toThrow("Marke");
    await expect(planVisual(core, { ...request, creativeMode: "free" }, "preview")).rejects.toThrow("Free");
    expect(direct).not.toHaveBeenCalled();
    expect(network).not.toHaveBeenCalled();
  });

  it("trennt Exploration von der Markenvorgabe und schützt vor Moduswechsel nach der Vorschau", async () => {
    const core = await localCore(root);
    const branded = await planVisual(core, request, "mock");
    const explicit = await planVisual(core, { ...request, creativeMode: "on-brand" }, "mock");
    expect(branded.preview.creativeMode).toEqual("on-brand");
    expect(branded.preview.jobId).toBe(explicit.preview.jobId);
    const other = await planVisual(core, { ...request, creativeMode: "explore" }, "mock");
    expect(other.payload.prompt).toContain("variiere Perspektive");
    expect(other.payload.prompt).toContain("Palette");
    expect(branded.payload.prompt).not.toContain("variiere Perspektive");
    const mock = visualQueue(localVisualStore(root), mockEnv)!;
    await expect(mock.submit(core, { request, jobId: other.preview.jobId, allowPaid: false })).rejects.toThrow("geändert");
    expect(network).not.toHaveBeenCalled();
  });

  it("bereitet Hintergrund und freigestellte Ebene ohne Netz vor und trennt Auftrag von internen Daten", async () => {
    const core = await localCore(root);
    const { preview, payload } = await planVisual(core, request, "preview");
    expect(preview.endpoint).toBe(NB3.generate);
    expect(payload).toEqual(preview.settings);
    expect(payload).toMatchObject({ num_images: 1, resolution: "2K", aspect_ratio: "2:3", background: "opaque", output_format: "png" });
    expect(payload.prompt).toContain("Ein Objekt im Fokus");
    expect(payload.prompt).toContain("wenig Fläche");
    expect(payload.prompt).not.toContain("Buchstaben");
    expect(JSON.stringify(payload)).not.toMatch(/938|Projekt Grün|Kiosk am Eck|Interne|limonade.svg/);
    const other = await planVisual(core, { ...request, layer: "cutout", referenceIds: ["limonade"] }, "preview");
    expect(other.preview.endpoint).toBe(NB3.edit);
    expect(other.payload).toMatchObject({ aspect_ratio: "1:1", background: "transparent" });
    expect(other.payload.image_urls).toHaveLength(1);
    expect(other.payload.image_urls![0]).toMatch(/^data:image\/jpeg;base64,/);
    expect(JSON.stringify(other.preview)).not.toContain("base64");
    expect(other.preview.references[0].focus).toEqual(["product"]);
    expect(network).not.toHaveBeenCalled();
  });

  it("verweigert fremde, doppelte, unlesbare und rein typografische Vorbilder", async () => {
    const core = await localCore(root);
    for (const referenceIds of [["abend"], ["schrift"], ["limonade", "limonade"]]) {
      await expect(planVisual(core, { ...request, referenceIds }, "fal")).rejects.toThrow();
    }
    expect(visualSpec.safeParse({ ...request, referenceIds: ["https://example.org"] }).success).toBe(false);
    expect(visualSpec.safeParse({ ...request, endpoint: "other" }).success).toBe(false);
    core.catalog.reference = async () => null;
    await expect(planVisual(core, { ...request, referenceIds: ["limonade"] }, "fal")).rejects.toThrow("nicht lesbar");
    expect(network).not.toHaveBeenCalled();
  });

  it("startet nur nach expliziter Aktivierung und Freigabe exakt der gezeigten Bilddaten", async () => {
    const core = await localCore(root);
    for (const env of [{ FAL_KEY: "test-key" }, { LANGVAS_MCP_VISUALS: "fal" }, { ...falEnv, LANGVAS_MCP_VISUALS: "typo" }]) {
      expect(visualQueue(localVisualStore(root), env)).toBeUndefined();
    }
    const job = { ...request, referenceIds: ["limonade"] };
    const { preview } = await planVisual(core, job, "fal");
    const start = generateSpec.parse({ request: job, jobId: preview.jobId });
    await expect(queue().submit(core, start)).rejects.toThrow("Zustimmung");
    start.allowPaid = true;
    await expect(queue().submit(core, { ...start, request: { ...job, scene: "Andere Szene" } })).rejects.toThrow("geändert");
    const simulated = await planVisual(core, job, "mock");
    await expect(queue().submit(core, { ...start, jobId: simulated.preview.jobId })).rejects.toThrow("geändert");
    core.catalog.reference = async () => sharp({ create: { width: 24, height: 24, channels: 3, background: "white" } }).png().toBuffer();
    await expect(queue().submit(core, start)).rejects.toThrow("geändert");
    expect(network).not.toHaveBeenCalled();
  });

  it("sendet bei gleichzeitigem Start nur einmal und holt nach Netzfehler mit neuem Prozess das Ergebnis", async () => {
    const core = await localCore(root);
    const job = { ...request, referenceIds: ["limonade"] };
    const { preview, payload } = await planVisual(core, job, "fal");
    const args = { jobId: preview.jobId, request: job, allowPaid: true };
    const key = { brandId: "kiosk", jobId: preview.jobId };
    network.mockResolvedValueOnce(Response.json(urls))
      .mockRejectedValueOnce(new Error("interrupted"))
      .mockResolvedValueOnce(Response.json({ status: "IN_PROGRESS" }))
      .mockResolvedValueOnce(Response.json({ status: "COMPLETED" }))
      .mockResolvedValueOnce(Response.json({ images: [{ url: "https://cdn.example/1.png", width: 1200, height: 1800 }], usage: { cost: 0.1 } }));
    const starts = await Promise.all([queue().submit(core, args), queue().submit(core, args)]);
    expect(starts.some(entry => entry.status === "pending")).toBe(true);
    expect(network).toHaveBeenCalledTimes(1);
    expect(network.mock.calls[0][0]).toBe("https://queue.fal.run/" + NB3.edit);
    expect(JSON.parse(String(network.mock.calls[0][1]?.body))).toEqual(payload);
    expect(JSON.stringify(starts)).not.toMatch(/test-key|statusUrl|responseUrl/);
    await expect(queue().get(core, { ...key, brandId: "nordlicht" })).rejects.toThrow("nicht gefunden");
    expect((await queue().get(core, key)).status).toBe("pending");
    expect((await queue().get(core, key)).status).toBe("pending");
    const ready = await queue().get(core, key);
    expect(ready).toMatchObject({ status: "ready", simulated: false, imageUrl: "https://cdn.example/1.png", costUsd: 0.1 });
    expect(await queue().get(core, key)).toEqual(ready);
    expect(await queue().submit(core, args)).toEqual(ready);
    expect(network.mock.calls.map(c => c[0]).slice(1)).toEqual([urls.status_url, urls.status_url, urls.status_url, urls.response_url]);
  });

  it.each(["disconnect", "invalid-receipt", "denied"])("verhindert eine zweite Bestellung nach %s", async kind => {
    const core = await localCore(root);
    const { preview } = await planVisual(core, request, "fal");
    const start = { request, jobId: preview.jobId, allowPaid: true };
    if (kind === "invalid-receipt") network.mockResolvedValueOnce(Response.json({ ...urls, status_url: "https://example.com/status" }));
    if (kind === "denied") network.mockResolvedValueOnce(new Response("internal details", { status: 403 }));
    const result = await queue().submit(core, start);
    expect(result.status).toBe(kind === "denied" ? "failed" : "uncertain");
    expect(await queue().submit(core, start)).toEqual(result);
    expect(await queue().get(core, { jobId: preview.jobId, brandId: "kiosk" })).toEqual(result);
    expect(network).toHaveBeenCalledTimes(1);
  });

  it("behält fehlgeschlagene Jobs nach dem Abholen als abgeschlossen", async () => {
    const core = await localCore(root);
    const { preview } = await planVisual(core, request, "fal");
    network.mockResolvedValueOnce(Response.json(urls)).mockResolvedValueOnce(Response.json({ status: "FAILED" }));
    const args = { jobId: preview.jobId, request, allowPaid: true };
    await queue().submit(core, args);
    expect((await queue().get(core, { jobId: preview.jobId, brandId: "kiosk" })).status).toBe("failed");
    expect((await queue().submit(core, args)).status).toBe("failed");
    expect(network).toHaveBeenCalledTimes(2);
  });
});

it("trennt MCP-Vorschau und Simulation und kann PNGs über mehrere HTTP-Sitzungen mit Postgres abholen", async () => {
  const db = new PGlite();
  try {
    const sql: Sql = { query: async <T,>(text: string, params = []) => (await db.query(text, params)).rows as T[] };
    const agent = "a".repeat(36);
    const post = async (method: string, params: object, mock: boolean) => {
      const core = await localCore(root);
      const req = new Request("https://example.org/api/mcp", {
        method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: "Bearer " + agent },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const res = await serveMcp(req, { agent }, () => ({ core, visuals: mock ? visualQueue(sqlVisualStore(sql), mockEnv) : undefined }));
      return (await res.json()).result;
    };
    const list = async (mock: boolean) => (await post("tools/list", {}, mock)).tools.map((x: { name: string }) => x.name);
    expect(await list(false)).toContain("prepare_visual");
    expect(await list(false)).not.toContain("generate_visual");
    expect(await list(true)).toContain("get_visual");
    const call = (name: string, args: object, mock = true) => post("tools/call", { name, arguments: args }, mock);
    const free = { ...request, creativeMode: "free" as const, assignment: { application: "Test", brief: "Neue Richtung" } };
    const freePlan = (await call("prepare_visual", free)).structuredContent;
    expect(freePlan.creativeMode).toBe("free");
    await call("generate_visual", { request: freePlan.request, jobId: freePlan.jobId });
    const key = { jobId: freePlan.jobId };
    expect((await call("get_visual", { ...key, brandId: "kiosk" })).isError).toBe(true);
    expect((await call("get_visual", key)).structuredContent.status).toBe("ready");
    const spec = { ...request, layer: "cutout" };
    expect((await call("prepare_visual", spec, false)).structuredContent.mode).toBe("preview");
    const { jobId } = (await call("prepare_visual", spec)).structuredContent;
    const queued = await call("generate_visual", { jobId, request: spec });
    expect(queued.structuredContent).toMatchObject({ status: "pending", simulated: true });
    const output = await call("get_visual", { jobId, brandId: "kiosk" });
    expect(output.structuredContent).toMatchObject({ status: "ready", simulated: true, costUsd: 0 });
    expect(JSON.stringify(output.structuredContent)).not.toContain("base64");
    const { data } = output.content.find((c: {type: string}) => c.type === "image");
    const png = sharp(Buffer.from(data, "base64"));
    expect((await png.metadata()).format).toBe("png");
    expect((await png.stats()).isOpaque).toBe(false);
    expect((await call("generate_visual", { jobId, request: spec })).structuredContent).toEqual(output.structuredContent);
    expect(network).not.toHaveBeenCalled();
  } finally { await db.close(); }
}, 30000);
