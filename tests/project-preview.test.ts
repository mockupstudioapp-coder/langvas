import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import sharp from "sharp";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMcp } from "@/mcp/server";
import { localCore } from "@/mcp/local";
import { localPreviewWriter } from "@/mcp/preview-writer";
import { snapshot, inspectProject } from "@/headless/projects";
import { renderPreview } from "@/headless/preview";

let home: string, core: Awaited<ReturnType<typeof localCore>>;
const key = { brandId: "kiosk", project: "example" };
const background = { kind: "fill", id: "bg", x: 0, y: 0, width: 400, height: 200, color: "#FFF8E2" };
const title = {
  id: "headline",
  kind: "text",
  text: "Titel\nTeil 2",
  font: "Fehlt",
  style: "Bold",
  role: "display",
  size: 30,
  color: "#172221",
  x: 24,
  y: 12,
  width: 180,
  height: 90,
};
const photo = { id: "sample", kind: "image", resource: "pic", x: 250, y: 40, width: 100, height: 140 };
const ref = { id: "pic", name: "Beispiel", source: "pending", previewId: "limonade" };
const view = { id: "v", medium: "Display", width: 400, height: 200, layers: [background, title, photo] };
const data = snapshot.parse({ intent: "Eine Idee für Retail", resources: [ref], views: [view] });
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "lv-proof-"));
  core = await localCore(home);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(home, { recursive: true, force: true });
});

it("rendert das Bild und beide Zeilen, markiert Ersatz und erhält alle editierbaren Ebenen", async () => {
  const p = await renderPreview(core, { ...key, snapshot: data, longEdge: 400 });
  expect(p.info.referenceLayers[0]).toContain("limonade");
  expect(p.info.fontSubstitutions[0]).toContain("Fraunces");
  expect(p.snapshot).toEqual(data);
  expect(p.snapshot.resources[0].source).toBe("pending");
  expect(p.info).toMatchObject({ width: 400, height: 200, saved: false, sourceRevision: null });
  const { data: bytes, info } = await sharp(p.png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const changed = (x: number, y: number, w: number, h: number) => {
    for (let i = y; i < y + h; i++)
      for (let j = x; j < x + w; j++) if (bytes[(i * info.width + j) * 3] < 220) return true;
    return false;
  };
  expect(changed(24, 12, 175, 35)).toBe(true);
  expect(changed(24, 50, 175, 35)).toBe(true);
  expect(changed(250, 40, 100, 140)).toBe(true);
  expect(changed(5, 120, 190, 70)).toBe(false);
  expect(await core.projects!.latest(key)).toBeNull();
});
it("öffnet keine fremden Referenzen oder URLs und lässt Vorbilder nicht als Original zu", async () => {
  const load = vi.spyOn(core.catalog, "reference");
  const net = vi.spyOn(globalThis, "fetch").mockRejectedValue(Error("never"));
  const job = { ...data, intent: "Sommerfest" };
  for (const r of [
    ref,
    { ...ref, previewId: "../secret" },
    { id: "pic", name: "x", source: "concept", locator: "https://example.org/a.png" },
  ]) {
    const p = await renderPreview(core, { ...key, snapshot: { ...job, resources: [r] } });
    expect(p.info.placeholders).toHaveLength(1);
    expect(p.info.referenceLayers).toEqual([]);
  }
  await expect(
    renderPreview(core, { ...key, snapshot: { ...data, resources: [{ ...ref, source: "original" }] } }),
  ).rejects.toThrow("Vorschau");
  expect(load).not.toHaveBeenCalled();
  expect(net).not.toHaveBeenCalled();
});
it("verwendet zusätzliche Farben nur im gewählten Kontext und prüft gedrehte Eckpunkte", async () => {
  const kit = await core.brand("kiosk");
  kit.colorContexts = [{ id: "night", name: "Nacht", colors: { red: "#ac0200" } }];
  const test = async (context: string | undefined, x: number) => {
    const l = { ...background, rotation: 90, width: 40, height: 30, x, y: 60, color: "#AC0200" };
    return (
      await inspectProject(
        core,
        key,
        snapshot.parse({ intent: "Nacht", views: [{ ...view, colorContext: context, layers: [l] }] }),
      )
    ).issues;
  };
  expect(await test("night", 10)).toEqual([]);
  expect(await test("night", 385)).toContain("v · Beschnitt prüfen · bg");
  expect((await test(undefined, 10)).join(" ")).toContain("Farbabweichung");
  expect((await test("other", 10)).join(" ")).toContain("Farbkontext unbekannt");
});
it("unterscheidet mehrere Ansichten und fehlenden Stand", async () => {
  await expect(renderPreview(core, key)).rejects.toThrow("Kein gespeicherter");
  const doc = { ...data, views: [view, { ...view, id: "alt" }] };
  await expect(renderPreview(core, { ...key, snapshot: doc })).rejects.toThrow("viewId");
  expect((await renderPreview(core, { ...key, snapshot: doc, viewId: "alt" })).info.viewId).toBe("alt");
});
it("liefert PNG per MCP und bei konfiguriertem Ordner idempotente Dateien ohne Projektschreibzugriff", async () => {
  await core.projects!.insert(key, 1, data);
  const dir = join(home, "out");
  const server = createMcp(core, false, undefined, undefined, undefined, localPreviewWriter(dir));
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([server.connect(a), client.connect(b)]);
    const call = () => client.callTool({ name: "preview_project", arguments: key });
    const result = await call();
    expect(result.structuredContent).toMatchObject({ sourceRevision: 1, saved: false, operation: "preview" });
    const { files } = result.structuredContent as { files: { json: string; png: string } };
    expect(JSON.parse(await readFile(join(dir, files.json), "utf8"))).toEqual(data);
    expect(result.content).toContainEqual({
      type: "image",
      mimeType: "image/png",
      data: (await readFile(join(dir, files.png))).toString("base64"),
    });
    await call();
    expect(await readdir(dir)).toHaveLength(2);
    expect((await core.projects!.latest(key))?.revision).toBe(1);
  } finally {
    await client.close();
    await server.close();
  }
});
