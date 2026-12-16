import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { localCore } from "@/mcp/local";
import { createMcp } from "@/mcp/server";
import { localStudies } from "@/mcp/studies";

let root: string, core: Awaited<ReturnType<typeof localCore>>, client: Client, server: ReturnType<typeof createMcp>;
const brand = { brandId: "kiosk" };
const brief = { ...brand, brief: "Wir brauchen etwas Neues für den Handel." };
const profile = {
  id: "kiosk",
  referenceCount: 3,
  colors: { lime: "#D9FF4F" },
  fonts: { display: { family: "Archivo Black" } },
  next: expect.stringContaining("get_creative_direction"),
};
const project = { ...brand, project: "new" };
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "lv-discovery-"));
  core = await localCore(root);
  client = new Client({ name: "discovery", version: "1" });
  server = createMcp(core, false, undefined, undefined, localStudies(root));
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await client.close();
  await server.close();
  await rm(root, { recursive: true, force: true });
});
async function call(name: string, args: Record<string, unknown>) {
  const out = await client.callTool({ name, arguments: args });
  expect(out.isError).not.toBe(true);
  return out.structuredContent;
}
it("zeigt das Profil auch bei leeren Listen und vor der ersten Antwort, ohne interne Bildpfade", async () => {
  expect(await call("list_brands", {})).toMatchObject({ next: expect.stringContaining("get_creative_direction") });
  for (const [name, empty] of Object.entries({
    list_brand_assets: { assets: [] },
    get_brand_memory: { items: [], total: 0 },
    list_direction_studies: { studyIds: [] },
  })) {
    const result = await call(name, brand);
    expect(result).toMatchObject({ ...empty, profile });
    expect(JSON.stringify(result)).not.toContain(".svg");
  }
  expect(await call("plan_creative_job", { briefing: brief, project: project.project })).toMatchObject({
    status: "ask",
    saved: false,
    context: { profile, projectExists: false },
  });
});
it("unterscheidet das Lesen einer unbekannten Kennung vom Anlegen", async () => {
  expect(await call("get_project", project)).toMatchObject({ revision: 0, exists: false, operation: "read", profile });
  expect(await core.projects!.latest(project)).toBeNull();
  expect(
    await call("save_project", { ...project, expectedRevision: 0, snapshot: { intent: "Projektstart" } }),
  ).toMatchObject({ revision: 1, saved: true, operation: "save" });
  expect(await call("get_project", project)).toMatchObject({ revision: 1, exists: true, operation: "read" });
});
it("hält unveröffentlichte Studien zugänglich und Free vom Markenprofil getrennt", async () => {
  const result = await call("list_direction_studies", { brandId: "noch-ohne-kit" });
  expect(result).toMatchObject({ studyIds: [] });
  expect(result).not.toHaveProperty("profile");
  expect(await call("plan_creative_job", { briefing: { mode: "free", brief: "Eine neue Idee" } })).not.toHaveProperty(
    "context.profile",
  );
});
it("weist fehlende Bilddateien einzeln aus und liefert lesbare Vorbilder weiterhin", async () => {
  const real = core.catalog.reference!.bind(core.catalog);
  vi.spyOn(core.catalog, "reference").mockImplementation((id, src) =>
    src === "limonade.svg" ? Promise.resolve(null) : real(id, src),
  );
  const args = { ...brief, context: { application: "Retail" }, deliverable: { medium: "Plakat" }, includeImages: true };
  const out = await client.callTool({ name: "get_creative_direction", arguments: args });
  expect(out.structuredContent).toMatchObject({ previews: { delivered: ["schrift"], missing: ["limonade"] } });
  expect((out.content as { type: string }[]).filter((x) => x.type === "image")).toHaveLength(1);
});
it("erklärt ohne Client-Bildmodell die Quellen und verwechselt die Vorschau nicht mit Generierung",async()=>{
 const caps=await call("get_capabilities",{});
 expect(caps).toMatchObject({images:{generationAvailable:false,mode:"preview"},sources:{brand:expect.stringContaining("includeImages=true")}});
 expect(client.getInstructions()).toContain("get_capabilities");
 const response=await client.callTool({name:"get_creative_direction",arguments:brief});
 expect(response.content).toContainEqual(expect.objectContaining({type:"image"}));
 expect(await call("plan_creative_job",{briefing:brief})).toMatchObject({guide:caps});
 const standalone=await call("plan_creative_job",{briefing:{mode:"free",brief:"Ein Plakat"}});
 expect(standalone).not.toHaveProperty("guide.sources.brand");
});

it("liefert eine kompakte Auswahl mit Bildern und erhält die Nutzerreferenz als eigene Vorlage", async () => {
  const net = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network not expected"));
  const ref = { use: "template", note: "Die Aufteilung aus dem Kundendokument", url: "https://example.test/privat" };
  const briefing = {
    ...brief, context: { application: "Retail" }, deliverable: { medium: "Plakat" },
    content: { mandatory: ["Freitag"] }, references: [ref],
  };
  const args = { ...briefing, view: "components" };
  const out = await client.callTool({ name: "get_creative_direction", arguments: args });
  expect(out.structuredContent).toMatchObject({
    schema: "langvas.creative-components/v1",
    task: { references: [{ ...ref, attachedToModel: false }], content: { mandatory: ["Freitag"] } },
    brand: {
      identity: { colors: profile.colors, fonts: profile.fonts },
      patterns: expect.arrayContaining([expect.objectContaining({ id: "b-world-object" })]),
      brandCues: expect.arrayContaining([expect.objectContaining({ id: "palette" })]),
    },
    previews: { delivered: expect.arrayContaining(["limonade"]) },
  });
  expect(out.content).toContainEqual(expect.objectContaining({ type: "image" }));
  const full = await call("get_creative_direction", briefing);
  expect(JSON.stringify(out.structuredContent).length).toBeLessThan(JSON.stringify(full).length);
  expect(out.structuredContent).not.toHaveProperty("evaluation");
  const plan = await call("plan_creative_job", {
    task: "adapt", source: { external: "Kundendokument" }, briefing, project: "poster",
    ideas: [{ idea: "Eine Limette auf der Bühne", ratio: "2:3", brandCues: ["palette"] }],
  });
  expect(plan).toMatchObject({
    status: "preview", direction: { mandatory: ["Freitag"], projectReferences: [{ ...ref, attachedToModel: false }] },
    previews: [{ sources: [], settings: { prompt: expect.stringContaining("#D9FF4F") } }],
  });
  expect(JSON.stringify((plan as { previews: unknown }).previews)).not.toMatch(/Freitag|Kundendokument|example.test/);
  expect(net).not.toHaveBeenCalled();
});
