import sharp from "sharp";
import { describe, expect, it } from "vitest";
import type { FalClient } from "@/design-space/image-layout/fal";
import { imageCheckMessages, type ImageCheck } from "@/design-space/image-layout/mapping";
import { createProbe, FREE_BRIEFING, nextProbeStep, probeContext, runProbeStep, type Probe, type ProbeContext } from "@/design-space/image-layout/probe";
import { recommendedVariant } from "@/design-space/image-layout/probe-shared";
import { mockScore, RANK_CRITERIA, scoreOf } from "@/design-space/image-layout/rank";
import { estimateRenderer } from "@/pipeline/render";
import { createMemoryStore } from "@/storage/store";

/** Schritt 3 des Plans: eine Endprüfung, höchstens eine Nachbesserung, Bewertung für die Empfehlung. */

async function untilMotif(): Promise<{ p: Probe; store: ReturnType<typeof createMemoryStore> }> {
  const store = createMemoryStore();
  let p: Probe = createProbe({ briefingId: FREE_BRIEFING, title: "Eigener Text", briefing: "Oster-Brunch am 16.03. ab 10 Uhr im Innenhof, mit Musik.", kitId: "nordlicht" });
  for (let i = 0; i < 20 && nextProbeStep(p) !== "motif"; i++) p = await runProbeStep(p, await probeContext(p, { renderer: estimateRenderer, store }));
  expect(nextProbeStep(p)).toBe("motif");
  return { p, store };
}

function fakeFal(url: string) {
  const calls: { endpoint: string; input: Record<string, unknown> }[] = [];
  const fal: FalClient = {
    name: "fal",
    submit: async (endpoint, input) => (calls.push({ endpoint, input }), { endpoint, statusUrl: "s", responseUrl: "r", submittedAt: Date.now() }),
    poll: async <T,>() => ({ done: true as const, data: { images: [{ url, width: 1024, height: 1536 }] } as T, costUsd: 0.05, ms: 10 }),
  };
  return { fal, calls };
}

describe("Eine Endprüfung des Bilds", () => {
  it("Reste, Fehler und schwacher Kontrast: ein Blick, eine Nachbesserung, dann weiter ohne zweite Prüfung", async () => {
    const prev = process.env.FAL_KEY;
    delete process.env.FAL_KEY;
    try {
      let { p, store } = await untilMotif();
      const found: ImageCheck = {
        leftovers: [{ label: "Buchstabenrest unten links", boxes: [{ ymin: 900, xmin: 40, ymax: 940, xmax: 200 }] }],
        artifacts: [],
        weak: [{ label: "Sterne auf hellem Himmel", detail: "the stars", on: "the light sky", boxes: [{ ymin: 100, xmin: 600, ymax: 140, xmax: 640 }], color: "#0B1B4D" }],
      };
      const repaired = `data:image/png;base64,${(await sharp({ create: { width: 1024, height: 1536, channels: 3, background: "#E9EDFF" } }).png().toBuffer()).toString("base64")}`;
      const { fal, calls } = fakeFal(repaired);
      const llmCalls: string[] = [];
      const base = await probeContext(p, { renderer: estimateRenderer, store });
      const ctx: ProbeContext = { ...base, fal, llm: { name: "fake", json: async <T,>(c: { schemaName?: string }) => (llmCalls.push(c.schemaName ?? "?"), found as T) } };
      p = await runProbeStep(p, ctx);
      expect(p.steps.motif.status, p.log.join("\n")).toBe("done");
      expect(llmCalls).toEqual(["image_check"]);
      expect(calls).toHaveLength(1);
      const prompt = String(calls[0].input.prompt);
      expect(prompt).toContain("Remove every remaining letter");
      expect(prompt).toContain("Buchstabenrest unten links");
      expect(prompt).toContain("the stars (on the light sky): make them #0B1B4D");
      const r = p.routes.A;
      expect(r.check).toMatchObject({ clean: false, repaired: true, leftovers: ["Buchstabenrest unten links"] });
      expect(r.motif).toMatchObject({ done: true, repaired: true });
      expect(r.plate?.src).toBe(repaired);

      // Danach keine zweite Bildprüfung: der Rest läuft im Testbetrieb durch
      for (let i = 0; i < 10 && p.status === "running"; i++) p = await runProbeStep(p, await probeContext(p, { renderer: estimateRenderer, store }));
      expect(p.status, p.log.join("\n")).toBe("done");
      expect(p.routes.A.check).toMatchObject({ repaired: true, leftovers: ["Buchstabenrest unten links"] });
      expect(p.routes.A.check?.diffOutside).not.toBeNull();
      expect(p.routes.A.score?.total).toBeGreaterThan(0);
    } finally {
      if (prev) process.env.FAL_KEY = prev;
    }
  }, 60_000);

  it("Sauberes Bild: keine Nachbesserung, keine Kosten", async () => {
    let { p, store } = await untilMotif();
    const { fal, calls } = fakeFal("unused");
    const base = await probeContext(p, { renderer: estimateRenderer, store });
    const ctx: ProbeContext = { ...base, fal, llm: { name: "fake", json: async <T,>() => ({ leftovers: [], artifacts: [], weak: [] }) as T } };
    p = await runProbeStep(p, ctx);
    expect(p.steps.motif.status).toBe("done");
    expect(calls).toHaveLength(0);
    expect(p.routes.A.check?.clean).toBe(true);
  });

  it("Strichzeichnungen sind gewollt, nicht zu melden", () => {
    const sys = String(imageCheckMessages("data:image/png;base64,AA", "primary #2447F5", "")[0].content);
    expect(sys).toContain("feine Linien einer Strichzeichnung");
    expect(sys).toContain("drei leere Listen");
  });
});

describe("Bewertung und Empfehlung", () => {
  it("gewichteter Schnitt, sendefähig ab 4", () => {
    const all = (n: number) => RANK_CRITERIA.map((c) => ({ criterion: c.id, score: n, reason: "" }));
    expect(scoreOf({ scores: all(4), strength: "Klar", weakness: "" }, "m")).toMatchObject({ total: 4, sendable: true });
    const weak = scoreOf({ scores: all(4).map((s) => (s.criterion === "sendable" ? { ...s, score: 3 } : s)), strength: "", weakness: "Zu voll" }, "m");
    expect(weak.sendable).toBe(false);
    expect(weak.total).toBeLessThan(4);
  });

  it("empfiehlt die fertige Variante mit der besten Bewertung", () => {
    const mk = (i: number, total: number | null, status: Probe["status"] = "done") => {
      const p = createProbe({ briefingId: FREE_BRIEFING, title: "x", briefing: "Oster-Brunch am 16.03.", kitId: "nordlicht", variant: { index: i, of: 3 } });
      p.status = status;
      p.routes.A.jobId = `${p.id}-A`;
      if (total !== null) p.routes.A.score = { ...mockScore(i), total };
      return p;
    };
    const a = mk(1, 3.8), b = mk(2, 4.5), c = mk(3, 4.9, "failed");
    expect(recommendedVariant([a, b, c])?.id).toBe(b.id);
    expect(recommendedVariant([a])?.id).toBe(a.id);
    expect(recommendedVariant([mk(1, null), mk(2, null)])).toBeNull();
  });
});
