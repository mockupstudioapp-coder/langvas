import { describe, expect, it } from "vitest";
import { diffTexts } from "@/contract/changes";
import testset from "@/data/testset/weihnachtsmarkt.json";
import { getBrandKit } from "@/design-system/kits";
import { mockPlan, mockRoute } from "@/pipeline/mock";
import type { LlmCall, LlmProvider } from "@/pipeline/providers";
import { estimateRenderer } from "@/pipeline/render";
import { createJob, runJob } from "@/pipeline/run";
import type { CheckResult, Route, RepairOutput } from "@/pipeline/types";

const b = testset.briefings[0];
const kit = getBrandKit(b.kit);
const crit = ["facts", "hierarchy", "brand", "format", "mood", "sendable"];
const judgeOut = (score: number) => ({ scores: crit.map((c) => ({ criterion: c, score: c === "facts" ? 5 : score, reason: "Test" })), suggestions: score < 4 ? ["Headline größer setzen"] : [] });

/** Fake-Modelle: Judge bewertet nacheinander mit den gegebenen Noten, der Editor macht die Headline größer. */
function fake(scores: number[], edit: "grow" | "text" | "none" = "grow"): LlmProvider & { calls: string[] } {
  let route: Route | undefined;
  let j = 0;
  const calls: string[] = [];
  return {
    name: "fake",
    calls,
    async json<T>(call: LlmCall<T>): Promise<T> {
      calls.push(call.role);
      if (call.role === "router") return call.schema.parse((route = mockRoute(b.text)));
      if (call.role === "planner") return call.schema.parse(mockPlan(b.text, route!, kit));
      if (call.role === "judge") return call.schema.parse(judgeOut(scores[Math.min(j++, scores.length - 1)]));
      const op = { pageId: "poster", layerId: "p-headline", x: null, y: null, w: null, h: null, hidden: null, color: null, background: null, size: 90, weight: null, uppercase: null, align: null, assetId: null };
      return call.schema.parse({
        label: "Headline größer", summary: "Headline größer gesetzt.", pageBackground: [], declined: [],
        layerOps: edit === "grow" ? [op] : [],
        contentOps: edit === "text" ? [{ contentId: "eyebrow", value: "Erfundener Absender" }] : [],
      });
    },
  };
}
const renderer = { ...estimateRenderer, screenshot: async () => "data:image/jpeg;base64,AA" };

describe("Prüfschleife: Judge-Korrekturen (max. 2 Runden)", () => {
  it("unter 4: repariert, beste Fassung gewinnt, erste bleibt für die Kalibrierung", async () => {
    const llm = fake([3, 4]);
    const job = await runJob(createJob({ briefing: b.text, kitId: b.kit }), { llm, renderer });
    const rep = job.steps.repair.output as RepairOutput;
    expect(rep.rounds).toHaveLength(1);
    expect(rep.rounds[0]).toMatchObject({ scoreBefore: 3.55, kept: true });
    expect(job.result!.judge!.weighted).toBeGreaterThan(job.result!.firstJudge!.weighted);
    expect(job.result!.repairs).toBe(1);
    const headline = job.result!.design.pages[0].layers.find((l) => l.id === "p-headline")!;
    expect(headline.type === "text" && headline.style.size).toBeLessThanOrEqual(90);
  });

  it("höchstens 2 Runden, schlechtere Runde wird verworfen", async () => {
    const job = await runJob(createJob({ briefing: b.text, kitId: b.kit }), { llm: fake([2, 3, 2]), renderer });
    const rep = job.steps.repair.output as RepairOutput;
    expect(rep.rounds.map((r) => r.kept)).toEqual([true, false]);
    expect(rep.stopReason).toMatch(/2 Runden/);
    expect(job.result!.judge!.weighted).toBe(3.55);
    expect(job.status).toBe("needs_review");
  });

  it("gute Bewertung: keine Reparatur, kein Editor-Aufruf", async () => {
    const llm = fake([4]);
    const job = await runJob(createJob({ briefing: b.text, kitId: b.kit }), { llm, renderer });
    expect(llm.calls).not.toContain("editor");
    expect((job.steps.repair.output as RepairOutput).stopReason).toBe("Keine Reparatur nötig");
    expect(job.result!.firstJudge).toBeNull();
  });

  it("Reparatur ändert nie Text", async () => {
    const job = await runJob(createJob({ briefing: b.text, kitId: b.kit }), { llm: fake([3, 4], "text"), renderer });
    const first = (job.steps.check.output as CheckResult).design;
    expect(diffTexts(first, job.result!.design)).toEqual([]);
    expect((job.steps.repair.output as RepairOutput).stopReason).toBe("Keine umsetzbaren Änderungen");
  });
});
