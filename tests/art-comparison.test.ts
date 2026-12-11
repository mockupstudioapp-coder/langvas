import { z } from "zod";
import { randomInt } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { expect, it, vi } from "vitest";
import sharp from "sharp";
import { createProbe, FREE_BRIEFING, probeContext, runProbeStep, type Probe } from "@/design-space/image-layout/probe";
import { estimateRenderer } from "@/pipeline/render";
import { FalLlm } from "@/pipeline/providers";
import testset from "@/data/testset/weihnachtsmarkt.json";

const models = ["anthropic/claude-sonnet-5.5", "openai/gpt-6.3-astra", "google/gemini-3.7-flash"];
const opts = { renderer: estimateRenderer, store: null };

async function prepare(briefing: string) {
  const p = createProbe({ briefingId: FREE_BRIEFING, title: "Blindtest", briefing, kitId: "nordlicht" });
  const base = await runProbeStep(p, await probeContext(p, opts));
  if (!base.job || base.steps.brief.error) throw Error(base.steps.brief.error ?? "Briefing fehlt");
  return base;
}

async function generate(base: Probe, model: string) {
  const start = Date.now();
  const ctx = await probeContext(base, opts);
  let cost = 0, known = true;
  if (process.env.FAL_KEY) {
    ctx.llm = new FalLlm(process.env.FAL_KEY, usage => {
      if (usage.costUsd == null) known = false;
      else cost += usage.costUsd;
    }, model);
  }
  let p = await runProbeStep(base, ctx);
  if (!p.art || p.steps.art.error) throw Error(p.steps.art.error ?? "Art Direction fehlt");
  const artMs = Date.now() - start;
  while (!p.image) {
    if (Date.now() - start > 540000) throw Error("Zeitlimit");
    p = await runProbeStep(p, await probeContext(p, opts));
    if (p.steps.generate.error) throw Error(p.steps.generate.error);
  }
  return {
    src: p.image.src, model, artMs, totalMs: Date.now() - start, artUsd: known ? cost : null,
    imageUsd: p.costComplete ? p.costUsd - base.costUsd : null, prompt: p.prompt,
  };
}

it("verwendet dasselbe Briefing und lässt den gemeinsamen Ausgangszustand unberührt", async () => {
  vi.stubEnv("FAL_KEY", "");
  try {
    const base = await prepare(testset.briefings[0].text);
    const results = await Promise.all(models.map(m => generate(base, m)));
    expect(results.every(r => r.src.startsWith("data:image/"))).toBe(true);
    expect(base.art).toBeUndefined();
    expect(base.steps.art.status).toBe("pending");
  } finally { vi.unstubAllEnvs(); }
});

// Nur explizit lokal ausführen. Echte Modellaufrufe verursachen Kosten.
it.skipIf(process.env.LANGVAS_LIVE_COMPARE !== "1")("Art Direction live vergleichen", async () => {
  if (!process.env.FAL_KEY) throw Error("FAL_KEY fehlt");
  const base = await prepare(process.env.LANGVAS_BRIEFING || testset.briefings[0].text);
  const dir = "out/blind-" + Date.now();
  await mkdir(dir, { recursive: true });
  const order = [...models];
  const report = [];
  for (const label of ["A","B","C"]) {
    const model = order.splice(randomInt(order.length), 1)[0];
    try {
      const { src, ...metrics } = await generate(base, model);
      const response = await fetch(src);
      if (!response.ok) throw Error("Download fehlgeschlagen");
      await sharp(Buffer.from(await response.arrayBuffer())).png().toFile(dir + "/" + label + ".png");
      report.push({ label, ...metrics });
    } catch (e) {
      report.push({ label, model, error: String(e) });
    }
    await writeFile(dir + "/aufloesung.json", JSON.stringify({ briefing: base.briefing, report }, null, 2));
  }
  console.log(dir);
  expect(report.filter(r => "error" in r)).toHaveLength(0);
}, 2100000);

it("wechselt nur die Art Direction und behält das Vision-Modell", async () => {
  const { MODELS } = await import("@/pipeline/providers");
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    calls.push(JSON.parse(String(init.body)).model);
    return Response.json({ choices: [{ message: { content: '{"ok":true}' } }] });
  });
  try {
    const llm = new FalLlm("fixture", undefined, models[1]);
    for (const role of ["planner", "vision"] as const) {
      await llm.json({ role, messages: [], schemaName: "check", schema: z.object({ ok: z.boolean() }) });
    }
    expect(calls).toEqual(["openai/gpt-6.3-astra", MODELS.vision]);
  } finally { vi.unstubAllGlobals(); }
});
