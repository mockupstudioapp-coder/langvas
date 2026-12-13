import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import sharp from "sharp";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { localCore } from "@/mcp/local";
import { createMcp } from "@/mcp/server";

it("lässt den Agenten ein viertes Vorbild und eine dritte Schrift wählen und wahrt den Einsatzbereich", async () => {
  const root = await mkdtemp(join(tmpdir(), "lv-repertoire-"));
  const net = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network not expected"));
  const core = await localCore(root);
  const server = createMcp(core);
  const client = new Client({ name: "repertoire", version: "1" });
  try {
    const brandId = "hafen";
    const dir = join(root, "references", brandId);
    await mkdir(dir, { recursive: true });
    const ids = ["eins", "zwei", "drei", "vier", "intern"];
    const extra = { family: "Hafen Grotesk", role: "Akzent", weights: [900] };
    const kit = await core.brand("kiosk");
    const examples = ids.map((id, i) => ({
      ...kit.examples[0], id, title: id, src: id + ".png", scope: i === 4 ? "Mitarbeiter" : "Retail",
    }));
    await core.catalog.install!({ ...kit, id: brandId, examples, additionalFonts: [extra] });
    for (const [i, example] of examples.entries()) {
      await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: i * 40, g: 10, b: 80 } } })
        .png().toFile(join(dir, example.src));
    }
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const briefing = {
      brandId, brief: "Neue Limonade im Handel", context: { application: "Retail" },
      deliverable: { medium: "Schaufenster" }, objective: { goal: "awareness" }, audience: { who: "Passanten" },
    };
    const direction = (args: Record<string, unknown>) =>
      client.callTool({ name: "get_creative_direction", arguments: { ...briefing, ...args } });
    const brief = await direction({ view: "components", includeImages: false });
    expect(brief.structuredContent).toMatchObject({ brand: { references: ids.slice(0, 3).map(id => ({ id })) } });
    const all = await direction({ view: "repertoire", previewIds: ["vier"] });
    expect(all.structuredContent).toMatchObject({
      brand: { references: ids.slice(0, 4).map(id => ({ id })), identity: { additionalFonts: [extra] } },
      previews: { delivered: ["vier"], missing: [] },
    });
    const [image] = z.array(z.object({ data: z.string() })).length(1)
      .parse((all.content as { type: string }[]).filter(c => c.type === "image"));
    const sha256 = createHash("sha256").update(Buffer.from(image.data, "base64")).digest("hex");
    const cues = z.array(z.object({ id: z.string(), text: z.string() }))
      .parse((all.structuredContent as { brand: { brandCues: unknown } }).brand.brandCues);
    const chosen = cues.find(c => c.text.includes(extra.family))!;
    const common = { briefing, project: "hafen" };
    const idea = (id: string) => ({
      idea: "Eine Flasche wirft einen Schatten", ratio: "2:3", brandCues: [chosen.id],
      references: [{ id, take: "Schatten" }],
    });
    const preview = { sources: [{ id: "vier", sha256 }], settings: { prompt: expect.stringContaining(chosen.text) } };
    const plan = await client.callTool({ name: "plan_creative_job", arguments: { ...common, ideas: [idea("vier")] } });
    expect(plan.structuredContent).toMatchObject({ status: "preview", previews: [preview] });
    const concept = (id: string) => client.callTool({ name: "prepare_concept", arguments: { ...common, ...idea(id) } });
    expect((await concept("vier")).structuredContent).toMatchObject(preview);
    expect((await direction({ view: "repertoire", previewIds: ["intern"] })).isError).toBe(true);
    expect((await concept("intern")).isError).toBe(true);
    expect(net).not.toHaveBeenCalled();
  } finally {
    net.mockRestore();
    await client.close();
    await server.close();
    await rm(root, { force: true, recursive: true });
  }
});
