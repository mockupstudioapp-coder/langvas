import sharp from "sharp";
import { describe, expect, it } from "vitest";
import testset from "@/data/testset/weihnachtsmarkt.json";
import { getBrandKit } from "@/design-system/kits";
import type { FalClient } from "@/design-space/image-layout/fal";
import type { MotifCheck } from "@/design-space/image-layout/mapping";
import { MOCK_ART } from "@/design-space/image-layout/mock";
import { createProbe, nextProbeStep, probeContext, runProbeStep, type Probe, type ProbeContext } from "@/design-space/image-layout/probe";
import { artMessages, contrastRepairPrompt, pairingRules, posterPrompt } from "@/design-space/image-layout/prompt";
import { mockRoute } from "@/pipeline/mock";
import { estimateRenderer } from "@/pipeline/render";
import { createMemoryStore } from "@/storage/store";

const nordlicht = getBrandKit("nordlicht");
const neutral = getBrandKit("neutral");
const route = mockRoute(testset.briefings[0].text);
const slots = { eyebrow: "Wir laden dich ein", headline: "Weihnachts|markt", date: "Do, 17. Dezember", place: "Innenhof Haus B", contact: "Fragen? Mara Kühn" };

describe("Kontrast im Motiv: vorbeugen", () => {
  it("Farbkombinationen aus dem Design System: Lime nie auf Weiß oder Mist", () => {
    const en = pairingRules(nordlicht, "en");
    expect(en).toContain("accent #D7FF3A on primary #2447F5");
    expect(en).toContain("never accent on white or mist");
    expect(pairingRules(neutral)).toBe("");
  });

  it("Bild-Prompt und Art Direction verlangen Kontrast auch bei kleinen Details", () => {
    const prompt = posterPrompt({ art: MOCK_ART, kit: nordlicht, route, format: "poster-a4", slots });
    expect(prompt).toMatch(/Contrast: every element, including small details/);
    expect(prompt).toContain("never accent on white or mist");
    const free = posterPrompt({ art: { ...MOCK_ART, typeface: "oswald" }, kit: neutral, route, format: "poster-a4", slots });
    expect(free).toMatch(/no light-on-light/);
    expect(free).not.toContain("Color pairings");
    const sys = String(artMessages("Briefing", route, nordlicht, "poster-a4")[0].content);
    expect(sys).toContain("Kontrast im Motiv");
    expect(sys).toContain("nie accent auf white oder mist");
  });
});

describe("Kontrast im Motiv: prüfen und einmal nachbessern", () => {
  it("Vision findet Lime-Nasen auf weißen Köpfen, Nano Banana färbt genau dort um, der Rest läuft weiter", async () => {
    const prev = process.env.FAL_KEY;
    delete process.env.FAL_KEY;
    try {
      const store = createMemoryStore();
      const b = testset.briefings.find((x) => x.id === "wm-01")!;
      let p: Probe = createProbe({ briefingId: b.id, title: b.title, briefing: b.text, kitId: "nordlicht", routes: ["A"] });
      for (let i = 0; i < 20 && nextProbeStep(p) !== "motif"; i++) p = await runProbeStep(p, await probeContext(p, { renderer: estimateRenderer, store }));
      expect(nextProbeStep(p)).toBe("motif");
      const before = p.routes.A.plate!.src;

      const weak: MotifCheck = {
        weak: [{ label: "Möhrennasen auf weißen Köpfen", detail: "the carrot noses of the snowmen", on: "the white snowman heads", boxes: [{ ymin: 700, xmin: 100, ymax: 720, xmax: 160 }, { ymin: 690, xmin: 400, ymax: 710, xmax: 460 }], color: "#0B1B4D" }],
      };
      const repaired = `data:image/png;base64,${(await sharp({ create: { width: 1024, height: 1536, channels: 3, background: "#2447F5" } }).png().toBuffer()).toString("base64")}`;
      const calls: { endpoint: string; input: Record<string, unknown> }[] = [];
      const fal: FalClient = {
        name: "fal",
        submit: async (endpoint, input) => (calls.push({ endpoint, input }), { endpoint, statusUrl: "s", responseUrl: "r", submittedAt: Date.now() }),
        poll: async <T,>() => ({ done: true as const, data: { images: [{ url: repaired, width: 1024, height: 1536 }] } as T, costUsd: 0.04, ms: 10 }),
      };
      const base = await probeContext(p, { renderer: estimateRenderer, store });
      const ctx: ProbeContext = { ...base, fal, llm: { name: "fake", json: async <T,>() => weak as T } };
      p = await runProbeStep(p, ctx);
      expect(p.steps.motif.status, p.log.join("\n")).toBe("done");
      expect(calls).toHaveLength(1);
      expect(calls[0].endpoint).toContain("nano-banana-3/edit");
      expect(String(calls[0].input.prompt)).toContain("the carrot noses of the snowmen (on the white snowman heads): make them #0B1B4D");
      expect(String(calls[0].input.mask_url)).toMatch(/^data:image\/png;base64,/);
      const r = p.routes.A;
      expect(r.motif).toMatchObject({ done: true, repaired: true, before });
      expect(r.plate?.src).toBe(repaired);
      expect(r.costUsd).toBeGreaterThanOrEqual(0.04);

      // Weiter im Testbetrieb: Der Editor-Hintergrund ist der nachgebesserte
      for (let i = 0; i < 10 && p.status === "running"; i++) p = await runProbeStep(p, await probeContext(p, { renderer: estimateRenderer, store }));
      expect(p.status, p.log.join("\n")).toBe("done");
      const bg = p.routes.A.design!.pages[0].layers.find((l) => l.id === "p-bg");
      expect(bg?.type === "image" && bg.src).toBe(repaired);
    } finally {
      if (prev) process.env.FAL_KEY = prev;
    }
  }, 60_000);

  it("ältere Läufe ohne diesen Schritt: er gilt als offen und läuft beim Neu zusammensetzen mit", () => {
    const b = testset.briefings.find((x) => x.id === "wm-01")!;
    const p = createProbe({ briefingId: b.id, title: b.title, briefing: b.text, kitId: "nordlicht", routes: ["A"] });
    for (const s of ["brief", "art", "generate", "map", "plates"] as const) p.steps[s].status = "done";
    delete (p.steps as Partial<Probe["steps"]>).motif;
    expect(nextProbeStep(p)).toBe("motif");
  });

  it("Umfärbe-Auftrag ändert nur die Details in der Maske", () => {
    const prompt = contrastRepairPrompt([{ detail: "the stars", on: "the light sky", color: "#0B1B4D" }]);
    expect(prompt).toContain("Inside the white masked areas, recolor only these details");
    expect(prompt).toContain("Keep everything else exactly as it is");
  });
});
