import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it, expect } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { localCore } from "@/mcp/local";
import { createMcp } from "@/mcp/server";
import { researchPlan } from "@/headless/research";
import { critique } from "@/headless/critique";
import { planConcept } from "@/headless/concept";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "lv-research-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});
const key = { brandId: "kiosk", project: "test" };
const briefing = {
  brandId: "kiosk",
  brief: "Internes Budget für eine Klanginstallation",
  deliverable: { medium: "Klanginstallation" },
};
const route = { id: "wave", uses: ["one"], shift: "Blickführung", translation: "Die Lichtquelle wandert mit dem Ton." };
const evidence = {
  id: "one",
  source: "https://example.org/ref",
  observed: "Räumlich versetzte Lichtpunkte",
  principle: "Raum führt den Blick",
  dimension: "space",
  leaveBehind: "Fremdes Logo",
};
const research = { routes: [route], evidence: [evidence] };
const view = {
  id: "a",
  width: 100,
  height: 100,
  medium: "Lichtwand",
  layers: [
    {
      id: "type",
      kind: "text",
      x: 0,
      y: 0,
      width: 80,
      height: 20,
      text: "Text",
      font: "Inter",
      style: "Bold",
      size: 12,
      color: "#ffffff",
    },
  ],
};
const snapshot = { intent: "Leuchtzeichen für den Raum", views: [view, { ...view, id: "b" }], research };
it("verwendet nur den öffentlichen Suchbegriff, überspringt Korrekturen", async () => {
  const core = await localCore(root);
  const input = { briefing, topic: "Light art", focus: ["space"] };
  const out = await researchPlan(core, input);
  expect(out.queries).toEqual(["Light art", "Light art Raum und Tiefe"]);
  expect((await researchPlan(core, { ...input, task: "correct" })).queries).toEqual([]);
  expect((await researchPlan(core, { briefing })).queries).toEqual([]);
});
it("überträgt nur die eigene Übersetzung und bindet Änderungen an die Freigabe", async () => {
  const core = await localCore(root);
  const plan = await researchPlan(core, { briefing, research });
  const input = { briefing, project: "night", idea: "Lichtinstallation", ratio: "4:5", exploration: plan.concepts![0] };
  const a = await planConcept(core, input, "mock");
  expect(a.payload.prompt).toContain(route.translation);
  expect(JSON.stringify(a.payload)).not.toMatch(/Budget|example.org|Fremdes Logo|Lichtpunkte/);
  expect(
    (await planConcept(core, { ...input, exploration: { ...input.exploration, translation: "Neue Richtung" } }, "mock"))
      .preview.jobId,
  ).not.toBe(a.preview.jobId);
});
it("prüft Quellen, eigene Übertragung und doppelte Ideen", async () => {
  const core = await localCore(root);
  for (const routes of [
    [{ ...route, uses: ["unknown"] }],
    [{ ...route, translation: evidence.observed }],
    [route, { ...route, id: "two", translation: route.translation.toUpperCase() }],
  ]) {
    await expect(researchPlan(core, { briefing, research: { ...research, routes } })).rejects.toThrow();
  }
  await expect(
    researchPlan(core, { briefing, research: { ...research, evidence: [{ ...evidence, source: "file:///tmp/no" }] } }),
  ).rejects.toThrow();
});
it("erkennt dieselbe Struktur trotz anderer Inhalte und unterscheidet Drehungen und Anschnitte", async () => {
  const core = await localCore(root);
  const compare = async (patch: object) =>
    (
      await critique(core, {
        ...key,
        snapshot: { ...snapshot, views: [view, { ...view, id: "b", layers: [{ ...view.layers[0], ...patch }] }] },
        compare: ["a", "b"],
      })
    ).pairs[0].layout;
  expect(await compare({ id: "renamed", text: "Anderer Text" })).toBe("similar");
  expect(await compare({ rotation: -20 })).toBe("different-bounds");
  expect(await compare({ x: -10 })).toBe("different-bounds");
});
it("lässt Rasterbilder offen und lehnt verwaiste Beobachtungen ab", async () => {
  const core = await localCore(root);
  const input = {
    ...key,
    snapshot: {
      ...snapshot,
      resources: [{ id: "r", name: "Studie", source: "concept" }],
      views: [
        view,
        {
          ...view,
          id: "b",
          layers: [{ id: "img", kind: "image", resource: "r", x: 0, y: 0, width: 100, height: 100 }],
        },
      ],
    },
    compare: ["a", "b"],
  };
  expect((await critique(core, input)).pairs[0].layout).toBe("unknown");
  await expect(
    critique(core, {
      ...input,
      snapshot: {
        ...input.snapshot,
        critique: [
          { view: "a", route: "fake", aspect: "Ton", observation: "Laut", reason: "Leise Umgebung", action: "change" },
        ],
      },
    }),
  ).rejects.toThrow("Kritik");
});
it("hält Recherche und Kritik über MCP im Projekt", async () => {
  const core = await localCore(root);
  const server = createMcp(core);
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  try {
    const call = async (name: string, args: Record<string, unknown>) => {
      const out = await client.callTool({ name, arguments: args });
      expect(out.isError).toBeFalsy();
      return out.structuredContent as Record<string, unknown>;
    };
    expect((await call("plan_research", { briefing, research })).research).toEqual(research);
    const draft = {
      ...snapshot,
      critique: [
        {
          view: "a",
          route: "wave",
          aspect: "Licht",
          observation: "Licht führt",
          reason: "Gute Fernwirkung",
          action: "keep",
        },
      ],
    };
    expect((await call("compare_explorations", { ...key, snapshot: draft, compare: ["a", "b"] })).observations).toEqual(
      draft.critique,
    );
    await call("save_project", { ...key, snapshot: draft, expectedRevision: 0 });
    expect((await call("get_project", key)).snapshot).toMatchObject({ research, critique: draft.critique });
    expect((await core.memory.load(key.brandId)).revision).toEqual(0);
  } finally {
    await client.close();
    await server.close();
  }
});
