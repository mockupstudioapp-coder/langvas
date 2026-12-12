import { beforeEach, afterEach, it, expect } from "vitest";
import { mkdtemp, rm, mkdir, copyFile, writeFile, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { localCore } from "@/mcp/local";
import { localVisualStore } from "@/headless/local-journal";
import { visualQueue } from "@/headless/visual-queue";
import { planSplit, parseSplit, layerStack } from "@/headless/layers";
import { NB3 } from "@/design-space/image-layout/fal";
import { fontAudit, readFace } from "@/headless/fonts";
import { inspectProject, snapshot } from "@/headless/projects";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMcp } from "@/mcp/server";
let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "lv-split-"));
});
afterEach(async () => {
  await rm(root, { force: true, recursive: true });
});
const sourceJobId = "a".repeat(64),
  brandId = "kiosk";
const input = { brandId, sourceJobId };
const key = { brandId, jobId: sourceJobId, mode: "mock" as const };
const img = { status: "ready" as const, url: "https://fal.media/demo.png", width: 800, height: 600, costUsd: 0.1 };
it("bindet Quelle, Ebenen und Verfahren an die Vorschau", () => {
  const a = planSplit(input, img, "fal");
  expect(a.preview.endpoint).toBe(NB3.decompose);
  expect(a.payload).toMatchObject({ image_url: img.url, num_layers: 4 });
  expect(planSplit({ ...input, method: "svg" }, img, "fal").payload).toMatchObject({ image_urls: [img.url] });
  expect(planSplit({ ...input, layers: ["A", "B", "C"] }, img, "fal").preview.jobId).not.toBe(a.preview.jobId);
  expect(() => planSplit({ ...input, layers: ["A"] }, img, "fal")).toThrow();
  expect(() => planSplit({ ...input, method: "clean", layers: ["A", "B", "C"] }, img, "fal")).toThrow();
});
it("prüft Form, Anzahl, Dateiverweise und Größe", () => {
  const layers = [0, 1, 2].map((n) => ({ url: img.url + n, width: 30, height: 20 }));
  const parse = (files: unknown[]) => parseSplit(NB3.decompose, { layers: files }, "fal", 3);
  expect(parse(layers.slice(1))).toBeNull();
  for (const url of ["http://test.org/t", "file:///tmp/x", layers[1].url])
    expect(parse([{ url }, ...layers.slice(1)])).toBeNull();
  expect(parse([{ ...layers[0], height: 85 }, ...layers.slice(1)])).toBeNull();
  expect(parseSplit(NB3.svg, { svg: { url: "javascript:test" } }, "fal")).toBeNull();
  expect(layerStack(sourceJobId, parse(layers.map(({ url }) => ({ url })))!)).toEqual({ needsDimensions: true });
});
it("prüft Marke, Freigabe und Hash vor dem Start", async () => {
  const store = localVisualStore(root);
  const core = await localCore(root);
  const q = visualQueue(store, { LANGVAS_MCP_VISUALS: "fal", FAL_KEY: "test" })!;
  await store.putOnce({ ...key, mode: "fal" }, img);
  await expect(q.prepareSplit(core, { sourceJobId })).rejects.toThrow();
  const { preview } = await q.prepareSplit(core, input);
  await expect(q.submitSplit(core, preview)).rejects.toThrow();
  await expect(q.submitSplit(core, { jobId: preview.jobId, request: input })).rejects.toThrow("Kostenfreigabe");
  await expect(
    q.submitSplit(core, { jobId: preview.jobId, request: { ...input, method: "svg" }, allowPaid: true }),
  ).rejects.toThrow("geändert");
});
it.each(["layers", "svg", "clean"])("MCP %s mit idempotenter Abholung", async (method) => {
  const store = localVisualStore(root);
  await store.putOnce(key, img);
  const core = await localCore(root);
  const q = visualQueue(store, { LANGVAS_MCP_VISUALS: "mock" })!;
  const server = createMcp(core, false, q);
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  try {
    const call = async (name: string, args: Record<string, unknown>) => {
      const out = await client.callTool({ name, arguments: args });
      expect(out.isError).toBeFalsy();
      return out.structuredContent as Record<string, unknown>;
    };
    const { jobId, request } = await call("prepare_layers", { ...input, method });
    expect((await call("generate_layers", { jobId, request })).status).toBe("pending");
    const out = await call("get_visual", { jobId, brandId });
    expect(out.status).toBe("ready");
    expect(await call("generate_layers", { jobId, request })).toEqual(out);
    if (method === "layers") {
      const stack = out.stack as { view: unknown; resources: unknown[] };
      expect(stack.resources).toHaveLength(4);
      const data = snapshot.parse({ intent: "Test", views: [stack.view], resources: stack.resources });
      expect((await inspectProject(core, { brandId, project: "demo" }, data)).issues).toEqual([]);
    } else if (method === "svg") expect(out.result).toMatchObject({ kind: "svg" });
  } finally {
    await client.close();
    await server.close();
  }
});
it("erkennt unbenannte Webfonts, fehlende Zeichen und abweichende Zielschriften", async () => {
  const dir = join(root, "fonts", brandId);
  await mkdir(dir, { recursive: true });
  await copyFile("public/fonts/Inter-SemiBold.woff2", join(dir, "falsch.woff2"));
  await writeFile(join(dir, "bad.otf"), "invalid");
  const audit = await fontAudit(await localCore(root), {
    brandId,
    target: [{ family: "Inter", style: "Bold" }],
    sample: "Hallo",
  });
  expect(audit.inventory?.invalid).toEqual(1);
  expect(audit.requirements.find((r) => r.weight === 600)).toMatchObject({ local: "available", target: "missing" });
  const font = readFace(await readFile("public/fonts/Inter-Bold.woff2"), "A\u{10ffff}");
  expect(font.missingGlyphs).toHaveLength(1);
  expect(font.weight).toBe(700);
});

it("rendert lokale Vektorformen nur für passende Schnitte ohne Einbettung", async () => {
  const { outlineText } = await import("@/headless/outline");
  const font = await readFile("public/fonts/Inter-Bold.woff2");
  const text = {
    id: "header",
    x: 0,
    y: 0,
    width: 400,
    height: 60,
    kind: "text" as const,
    text: "Hello",
    font: "Inter",
    style: "Bold",
    color: "#FFFFFF",
    size: 48,
    tracking: 0,
    align: "left" as const,
  };
  const normal = outlineText(text, font);
  expect(normal.paths).toContain("<path");
  expect(normal.paths).not.toContain("base64");
  expect(normal.overflow).toBe(false);
  expect(outlineText({ ...text, arc: { side: "bottom", radius: 120, turn: 5 } }, font).paths).not.toEqual(normal.paths);
  expect(() => outlineText({ ...text, style: "Regular" }, font)).toThrow();
  expect(() => outlineText({ ...text, font: "Recoleta" }, font)).toThrow();
});
