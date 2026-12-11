import { strict as assert } from "node:assert";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { z } from "zod";

const input = { brandId: "kiosk", application: "Retail", brief: "Neue Sorte am Regal. Erkennbar aus drei Metern." };
const direction = z.object({
  artDirection: z.object({
    visualLanguage: z.string().nullable(),
    learnings: z.array(z.object({ proposal: z.string() })),
    references: z.array(z.object({ title: z.string() })),
  }),
  missingImages: z.array(z.string()).optional(),
});

async function session(home: string, review: boolean, work: (call: (name: string, args: Record<string, unknown>) => Promise<unknown>) => Promise<void>) {
  const client = new Client({ name: "langvas-demo", version: "1.0" });
  try {
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: ["--import", "tsx", "src/mcp/stdio.ts", ...(review ? ["--review"] : [])],
      env: { LANGVAS_HOME: home, LANGVAS_MCP_VISUALS: "mock", FAL_KEY: "" },
    }));
    const tools = await client.listTools();
    assert.equal(tools.tools.some(t => t.name === "confirm_learning"), review);
    assert.ok(tools.tools.some(t => t.name === "generate_visual"));
    await work(async (name, args) => {
      const out = await client.callTool({ name, arguments: args });
      assert.ok(!out.isError, JSON.stringify(out.content));
      if (args.includeImages) assert.equal((out.content as { type: string }[]).filter(p => p.type === "image").length, 2);
      if (name === "get_visual") assert.ok((out.content as { type: string }[]).some(p => p.type === "image"));
      return out.structuredContent;
    });
  } finally { await client.close(); }
}

async function demo() {
  const home = await mkdtemp(join(tmpdir(), "langvas-demo-"));
  const approval = z.object({ entry: z.object({ id: z.string(), status: z.string() }) });
  let id = "";
  let jobId = "";
  try {
    await session(home, false, async call => {
      const start = direction.parse(await call("get_art_direction", { ...input, includeImages: true }));
      assert.deepEqual(start.missingImages, []);
      console.log("1 · Vorbilder am Regal", start.artDirection.references.map(e => e.title).join(" + "));
      const check = await call("evaluate_design", { assignment: input, frame: { width: 595, height: 842, layers: [
        { type: "text", id: "titel", role: "display", family: "Inter", weight: 400, size: 60, x: 30, y: 60, width: 420, height: 150, color: "#172221", background: "#FFF8E2" },
      ] } });
      assert.deepEqual(z.object({findings: z.array(z.object({code: z.string()}))}).parse(check).findings, [{ code: "font" }]);
      console.log("2 · Prüfung erkennt die abweichende Titelschrift.");
      const frame = (version: string, width: number) => ({
        version, width: 595, height: 842, layers: [{ id: "dose", x: 65, y: 120, width, height: 530 }],
      });
      const diff = await call("compare_designs", {
        brandId: "kiosk", designId: "demo/limette", draft: frame("1", 238), final: frame("2", 357),
      });
      const delta = z.object({ changes: z.array(z.object({ from: z.number(), to: z.number() })) }).parse(diff).changes[0];
      assert.deepEqual(delta, { from: 40, to: 60 });
      console.log("3 · Dose von", delta.from, "auf", delta.to, "% der Frame-Breite vergrößert.");
      const pending = approval.parse(await call("record_feedback", {
        brandId: "kiosk", designId: "demo/limette", version: "2", aspect: "product",
        observation: "Das Team hat die Dose von 40 auf 60 % der Frame-Breite vergrößert.", proposal: "Die Dose soll als Erstes auffallen und darf dafür größer gesetzt werden.",
        why: "Die Sorte bleibt aus der Entfernung lesbar.", scope: { level: "application", application: "Retail" },
        brandFit: "final", designQuality: "both",
      }));
      id = pending.entry.id;
      assert.equal(pending.entry.status, "pending");
      assert.deepEqual(direction.parse(await call("get_art_direction", input)).artDirection.learnings, []);
      console.log("4 · Offener Vorschlag bleibt ohne Wirkung.");
    });
    await session(home, true, async call => {
      const open = await call("get_brand_memory", { brandId: "kiosk", status: "pending" });
      assert.equal(z.object({ total: z.number() }).parse(open).total, 1);
      await call("confirm_learning", { brandId: "kiosk", id, action: "approve", reason: "Simulierte Freigabe im Test." });
    });
    await session(home, false, async call => {
      const next = direction.parse(await call("get_art_direction", { ...input, brief: "Neue Sorte Pfirsich" }));
      assert.equal(next.artDirection.learnings.length, 1);
      console.log("5 · Neuer Agent bekommt für Retail", next.artDirection.learnings[0].proposal);
      const event = direction.parse(await call("get_art_direction", { ...input, brief: "Sommerfest im Hinterhof", application: "Event" }));
      assert.equal(event.artDirection.learnings.length, 0);
      console.log("6 · Veranstaltung bleibt unabhängig", event.artDirection.references.map(e => e.title).join(" + "));
      const request = {
        assignment: { ...input, brief: "Neue Sorte Pfirsich" }, layer: "background",
        scene: "Harter Nachmittagsschatten auf einer hellen Theke. Pfirsichspalten am Rand, freie Mitte für die echte Dose.",
        referenceIds: ["limonade"],
      };
      const plan = z.object({ jobId: z.string(), mode: z.literal("mock"), endpoint: z.string(),
        settings: z.object({ prompt: z.string() }) }).parse(await call("prepare_visual", request));
      assert.ok(plan.settings.prompt.includes(next.artDirection.learnings[0].proposal));
      jobId = plan.jobId;
      const submitted = await call("generate_visual", { request, jobId });
      z.object({ status: z.literal("pending"), simulated: z.literal(true) }).parse(submitted);
      console.log("7 · Bildauftrag mit freigegebenem Hinweis und einem Vorbild vorbereitet und lokal simuliert.", plan.endpoint);
    });
    await session(home, false, async call => {
      const output = await call("get_visual", { brandId: input.brandId, jobId });
      z.object({ status: z.literal("ready"), simulated: z.literal(true), costUsd: z.literal(0) }).parse(output);
      console.log("8 · Neuer Client hat das Test-PNG abgeholt. Kein fal-Aufruf.");
    });
  } finally { await rm(home, { recursive: true, force: true }); }
}
demo().catch(error => { console.error(error); process.exitCode = 1; });
