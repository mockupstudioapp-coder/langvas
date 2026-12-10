import { describe, expect, it } from "vitest";
import { textSnapshot } from "@/contract/changes";
import testset from "@/data/testset/weihnachtsmarkt.json";
import { createJob, runJob, runStep, nextStep } from "@/pipeline/run";
import type { CheckResult, Job, Plan, Route } from "@/pipeline/types";

type Briefing = (typeof testset.briefings)[number] & { formats?: string[] };
const norm = (s: string) => s.replaceAll("­", "").toLowerCase();

describe("Pipeline mit Test-Provider: Weihnachtsmarkt-Testset", () => {
  for (const b of testset.briefings as Briefing[]) {
    it(`${b.id} ${b.title}`, async () => {
      const job = await runJob(createJob({ briefing: b.text, kitId: b.kit, formats: b.formats as Job["formats"] }));
      expect(job.status === "done" || job.status === "needs_review").toBe(true);
      const design = job.result!.design;
      const texts = [...textSnapshot(design).values()].map(norm).join(" | ");

      // Fakten stehen wörtlich drin und sind geschützt
      for (const [k, v] of Object.entries(b.facts)) {
        expect(texts, `${k}`).toContain(norm(v));
      }
      for (const f of Object.values(design.content)) {
        if (Object.values(b.facts).some((v) => norm(f.value).includes(norm(v)))) expect(f.protected, f.id).toBe(true);
      }
      // Keine Fakten-Probleme
      expect(job.result!.issues.filter((i) => i.ruleId === "facts")).toEqual([]);
      // Formate
      expect(design.pages.map((p) => p.format)).toEqual(b.formats ?? ["poster-a4", "story-9x16"]);
      // Ohne Anmeldung keine erfundene Frist
      if (!("deadline" in b.facts)) expect(design.content.cta).toBeUndefined();
      // Nur freigegebene Assets
      const plan = job.steps.plan.output as Plan;
      if (b.id === "wm-04") expect(plan.visual.assetId).toBe("lumi-tasse");
      if (b.id === "wm-07") expect(plan.visual.assetId).toBe("becher-blau");
      if (b.id === "wm-10") expect(plan.declinedWishes.length).toBeGreaterThan(0);
      if (b.id === "wm-06") expect((job.steps.route.output as Route).language).toBe("en");
      if (b.kit === "neutral") expect(design.pages[0].layers.some((l) => l.type === "logo")).toBe(false);
    });
  }

  it("Job ist fortsetzbar: Abbruch nach 'plan', Weiterlauf ab 'visual'", async () => {
    const b = testset.briefings[0];
    let job = await runJob(createJob({ briefing: b.text, kitId: b.kit }), {}, { stopAfter: "plan" });
    expect(nextStep(job)).toBe("visual");
    const routeAt = job.steps.route.finishedAt;
    // "Reload": Job wird serialisiert und neu geladen
    job = JSON.parse(JSON.stringify(job));
    job = await runJob(job);
    expect(job.steps.route.finishedAt).toBe(routeAt);
    expect(job.result).toBeDefined();
  });

  it("Fehlschlag wird wiederholt und stoppt nach 3 Versuchen", async () => {
    const failing = { name: "broken", json: async () => { throw new Error("kaputt"); } };
    let job = createJob({ briefing: "egal", kitId: "nordlicht" });
    for (let i = 0; i < 4; i++) job = await runStep(job, { llm: failing });
    expect(job.status).toBe("failed");
    expect(job.steps.route.attempts).toBe(3);
  });

  it("Auto-Fix in der Prüfung ändert keine Texte", async () => {
    const job = await runJob(createJob({ briefing: testset.briefings[2].text, kitId: "nordlicht" }));
    const check = job.steps.check.output as CheckResult;
    const composed = job.steps.compose.output as Parameters<typeof textSnapshot>[0];
    expect([...textSnapshot(check.design)]).toEqual([...textSnapshot(composed)]);
  });
});
