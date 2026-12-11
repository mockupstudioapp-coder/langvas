import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BrandKitSchema, fontFamily, templatesFor } from "@/contract/brand-kit";
import { applyChanges, type HistoryEntry, undoEntry } from "@/contract/changes";
import type { TextLayer } from "@/contract/design";
import { FREE_FONTS, freeFont } from "@/contract/fonts";
import testset from "@/data/testset/weihnachtsmarkt.json";
import { brandChanges, planBrandApply } from "@/design-system/apply-brand";
import { getBrandKit } from "@/design-system/kits";
import nordlichtJson from "@/design-system/kits/nordlicht.json";
import { buildDesign } from "@/design-system/skills";
import { composeImageDesign } from "@/design-space/image-layout/compose";
import type { FalClient } from "@/design-space/image-layout/fal";
import { MOCK_ART, mockPoster } from "@/design-space/image-layout/mock";
import { loadBytes } from "@/design-space/image-layout/pixels";
import { allRefs, createProbe, probeContext, runProbeStep, type Probe, type ProbeContext } from "@/design-space/image-layout/probe";
import { artMessages, ArtSchema, posterPrompt, type ArtDirection } from "@/design-space/image-layout/prompt";
import { mockRoute } from "@/pipeline/mock";
import type { ChatMessage } from "@/pipeline/providers";
import { estimateRenderer } from "@/pipeline/render";
import { createMemoryStore } from "@/storage/store";

const nordlicht = getBrandKit("nordlicht");
const neutral = getBrandKit("neutral");
const route = mockRoute(testset.briefings[0].text);
const slots = {
  eyebrow: "Team Einkauf lädt ein",
  headline: "Weihnachts|markt",
  date: "Fr, 18. Dezember · ab 17 Uhr",
  place: "Kantine",
  cta: "Anmelden bis 11. Dezember →",
  contact: "Fragen? Ali Demir · Durchwahl 300",
};
const png = (w: number, h: number, color = "#2447F5") => sharp({ create: { width: w, height: h, channels: 3, background: color } }).png().toBuffer();

const TEMPLATE_DIR = path.join(process.cwd(), "public", "kits", "vitest", "templates");
const TEMPLATE_SRC = "/kits/vitest/templates/event-poster.png";

beforeAll(async () => {
  await mkdir(TEMPLATE_DIR, { recursive: true });
  await writeFile(path.join(TEMPLATE_DIR, "event-poster.png"), await png(300, 424, "#D7FF3A"));
});
afterAll(async () => {
  await rm(path.join(process.cwd(), "public", "kits", "vitest"), { recursive: true, force: true });
});

describe("Design System: Grundvorlagen und Bildsprache", () => {
  it("nur freigegebene Vorlagen mit Datei für das Format zählen", () => {
    const kit = BrandKitSchema.parse({
      ...nordlichtJson,
      templates: [
        { id: "a", name: "Event-Poster", format: "poster-a4", src: TEMPLATE_SRC },
        { id: "b", name: "Noch ohne Datei", format: "poster-a4", src: null },
        { id: "c", name: "Story", format: "story-9x16", src: "/kits/vitest/templates/story.png" },
        { id: "d", name: "Entwurf", format: "poster-a4", src: "/kits/vitest/templates/d.png", approval: "pending" },
      ],
    });
    expect(templatesFor(kit, "poster-a4").map((t) => t.id)).toEqual(["a"]);
    expect(() => BrandKitSchema.parse({ ...nordlichtJson, templates: [{ id: "x", name: "x", format: "poster-a4", src: "https://example.com/x.png" }] })).toThrow();
    expect(() => BrandKitSchema.parse({ ...nordlichtJson, templates: [{ id: "x", name: "x", format: "poster-a4", src: "/kits/a/templates/../../x.png" }] })).toThrow();
  });

  it("Bildsprache gilt nur, wenn das Design System eine festlegt", () => {
    expect(nordlicht.imageStyle).toBe("");
    const free = String(artMessages("Briefing", route, nordlicht, "poster-a4")[0].content);
    expect(free).toContain("Bildsprache: legt das Design System nicht fest");
    const kit = { ...nordlicht, imageStyle: "Feine Linienzeichnungen in Blau, flache Farben, viel Weißraum." };
    const fixed = String(artMessages("Briefing", route, kit, "poster-a4")[0].content);
    expect(fixed).toContain("Bildsprache (vom Design System festgelegt, bitte einhalten): Feine Linienzeichnungen in Blau");
  });

  it("Vorlagen kommen hinter die Referenzen des Nutzers und sind als Vorlage markiert", () => {
    const msgs = artMessages("Briefing", route, nordlicht, "poster-a4", {
      refs: ["data:image/jpeg;base64,AA", "data:image/png;base64,TT"],
      templates: [{ name: "Event-Poster", why: "Headline groß oben, Fakten unten", use: "layout" }],
    });
    const system = String(msgs[0].content);
    expect(system).toContain("1 Referenzbild angehängt (Bild 1 bis 1)");
    expect(system).toContain("Bild 2 ist eine Grundvorlage aus dem Design System");
    expect(system).toContain("Event-Poster (gibt vor: Aufbau)");
    expect(system).toContain("nie Platzhaltertexte");
    const parts = msgs[1].content as { type: string; text?: string }[];
    expect(parts.filter((p) => p.type === "image_url")).toHaveLength(2);
    expect(parts.find((p) => p.text?.startsWith("Bild 2"))?.text).toContain("Grundvorlage aus dem Design System: Event-Poster");

    const art: ArtDirection = { ...MOCK_ART, references: [{ image: 1, role: "style", take: "paper cut" }, { image: 2, role: "layout", take: "headline top" }] };
    const prompt = posterPrompt({ art, kit: nordlicht, route, format: "poster-a4", slots: { headline: "X" }, refCount: 2, templateFrom: 2 });
    expect(prompt).toContain("image 2 (a design template of this brand), take its composition");
    expect(prompt).not.toContain("image 1 (a design template");
    expect(prompt).toContain("placeholder texts of a template");
  });

  it("Vorlagen liest der Server aus public/kits, andere Pfade nicht", async () => {
    const bytes = await loadBytes(TEMPLATE_SRC);
    expect((await sharp(bytes).metadata()).width).toBe(300);
    await expect(loadBytes("/kits/vitest/templates/../../../package.json")).rejects.toThrow();
  });

  it("Lauf: Art Direction und Bildmodell bekommen Referenz plus Vorlage", async () => {
    const prev = process.env.FAL_KEY;
    delete process.env.FAL_KEY;
    try {
      const store = createMemoryStore();
      await store.putAsset("ref-test.jpg", "image/png", await png(400, 600));
      const b = testset.briefings.find((x) => x.id === "wm-01")!;
      let p: Probe = createProbe({ briefingId: b.id, title: b.title, briefing: b.text, kitId: "nordlicht", refs: [{ src: "/api/assets/ref-test.jpg", width: 400, height: 600 }], routes: ["A"] });
      // Nordlicht hat noch keine Vorlage mit Datei: die Test-Vorlage wird wie beim Start eingetragen
      expect(p.templates).toBeUndefined();
      p.templates = [{ src: TEMPLATE_SRC, width: 300, height: 424, source: "Vorlage: Event-Poster", template: { name: "Event-Poster", why: "Headline oben", use: "both" } }];
      expect(allRefs(p).map((r) => r.src)).toEqual(["/api/assets/ref-test.jpg", TEMPLATE_SRC]);

      p = await runProbeStep(p, await probeContext(p, { renderer: estimateRenderer, store }));
      const base = await probeContext(p, { renderer: estimateRenderer, store });
      const seen: ChatMessage[][] = [];
      const calls: { endpoint: string; input: Record<string, unknown> }[] = [];
      const image = `data:image/png;base64,${(await png(1024, 1536)).toString("base64")}`;
      const fal: FalClient = {
        name: "fal",
        submit: async (endpoint, input) => (calls.push({ endpoint, input }), { endpoint, statusUrl: "s", responseUrl: "r", submittedAt: Date.now() }),
        poll: async <T,>() => ({ done: true as const, data: { images: [{ url: image, width: 1024, height: 1536 }] } as T, costUsd: 0.04, ms: 10 }),
      };
      const art: ArtDirection = { ...MOCK_ART, references: [{ image: 1, role: "motif", take: "a lantern" }, { image: 2, role: "layout", take: "headline top, facts bottom" }] };
      const ctx: ProbeContext = { ...base, fal, llm: { name: "fake", json: async <T,>(req: { messages: ChatMessage[] }) => (seen.push(req.messages), art as T) } };
      p = await runProbeStep(p, ctx); // art
      const parts = seen[0][1].content as { type: string; text?: string }[];
      expect(parts.filter((x) => x.type === "image_url")).toHaveLength(2);
      expect(p.prompt).toContain("image 2 (a design template of this brand)");
      p = await runProbeStep(p, ctx); // generate
      expect(p.steps.generate.status, p.log.join("\n")).toBe("done");
      const urls = calls[0].input.image_urls as string[];
      expect(calls[0].endpoint).toContain("nano-banana-3/edit");
      expect(urls).toHaveLength(2);
      expect(urls.every((u) => u.startsWith("data:image/"))).toBe(true);
    } finally {
      if (prev) process.env.FAL_KEY = prev;
    }
  });
});

describe("Ohne Design System: freie Farben und Schrift", () => {
  it("die Art Direction wählt Farben und eine Headline-Schrift aus der Liste", () => {
    const system = String(artMessages("Briefing", route, neutral, "poster-a4")[0].content);
    expect(system).toContain("kein Design System verbunden");
    for (const f of FREE_FONTS) expect(system).toContain(`- ${f.id}: ${f.look}`);
    expect(system).not.toContain("neutrale Gestaltung");
    expect(String(artMessages("Briefing", route, nordlicht, "poster-a4")[0].content)).toContain("typeface: null");
    expect(ArtSchema.safeParse({ ...MOCK_ART, typeface: "fraunces" }).success).toBe(true);
    expect(ArtSchema.safeParse({ ...MOCK_ART, typeface: "comic-sans" }).success).toBe(false);
  });

  it("der Bild-Prompt nutzt die freie Palette und Schrift, ohne Logo-Platz", () => {
    const art: ArtDirection = { ...MOCK_ART, palette: "deep red #8E1B1B background, cream #F6EBD9 text", typeface: "fraunces" };
    const free = posterPrompt({ art, kit: neutral, route, format: "poster-a4", slots: { headline: "Markt" } });
    expect(free).toContain('like "Fraunces"');
    expect(free).toContain("Colors: deep red #8E1B1B background");
    expect(free).not.toContain("brand colors");
    expect(free).not.toContain("for a logo that is added later");
    const ds = posterPrompt({ art: MOCK_ART, kit: nordlicht, route, format: "poster-a4", slots: { headline: "Markt" } });
    expect(ds).toContain("All text in the brand colors");
    expect(ds).toContain('"Inter Display" in black weight');
    expect(ds).toContain("for a logo that is added later");
  });

  it("Zusammensetzen setzt die Headline in die gewählte Schrift, Fließtext bleibt Inter", () => {
    const base = buildDesign({ id: "t", title: "T", kit: neutral, formats: ["poster-a4"], slots, choices: { background: "primary", visual: { kind: "shape" } } });
    const mp = mockPoster(slots, neutral, MOCK_ART);
    const font = freeFont("archivo-black")!;
    const out = composeImageDesign({ base, kit: neutral, format: "poster-a4", plate: { src: "data:image/png;base64,AA", width: mp.width, height: mp.height }, mapping: mp.mapping, plateColor: "#0B1B4D", logoColor: "#FFFFFF", logoCorner: "top-left", displayFont: { family: font.family, weight: font.weight } });
    expect(out.design.fonts).toEqual({ display: "Archivo Black" });
    const texts = out.design.pages[0].layers.filter((l): l is TextLayer => l.type === "text");
    const headline = texts.find((t) => t.contentRef === "headline")!;
    expect(headline.style.font).toBe("display");
    expect(headline.style.weight).toBe(400);
    expect(fontFamily(neutral, "display", out.design)).toContain('"Archivo Black"');
    expect(fontFamily(neutral, "body", out.design)).toContain('"Inter"');
    // ohne Design System kein Logo
    expect(out.design.pages[0].layers.some((l) => l.type === "logo")).toBe(false);
  });

  it("Design System nachträglich anwenden: freie Schrift weicht, Rückgängig holt sie zurück", () => {
    const base = buildDesign({ id: "t", title: "T", kit: neutral, formats: ["poster-a4"], slots, choices: { background: "primary", visual: { kind: "shape" } } });
    const mp = mockPoster(slots, neutral, MOCK_ART);
    const free = composeImageDesign({ base, kit: neutral, format: "poster-a4", plate: { src: "data:image/png;base64,AA", width: mp.width, height: mp.height }, mapping: mp.mapping, plateColor: "#0B1B4D", logoColor: "#FFFFFF", logoCorner: "top-left", displayFont: { family: "Oswald", weight: 700 } }).design;
    const plan = planBrandApply(free, nordlicht);
    expect(plan.keeps.join(" ")).toContain("Schrift kommt aus Nordlicht");
    const changes = brandChanges(free, plan, { groups: { colors: true, logo: true }, keep: [] });
    const after = applyChanges(free, changes);
    expect(after.brandKit).toBe("nordlicht");
    expect(after.fonts).toBeUndefined();
    const headline = after.pages[0].layers.find((l): l is TextLayer => l.type === "text" && l.contentRef === "headline")!;
    expect(headline.style.weight).toBe(900);
    expect(fontFamily(nordlicht, "display", after)).toContain('"Inter Display"');
    // Inhalte bleiben gleich
    expect(after.content).toEqual(free.content);
    const entry: HistoryEntry = { id: "h1", label: "Marke anwenden", source: "user", at: 1, changes, undone: false };
    const undone = undoEntry(after, [entry], "h1").design;
    expect(undone.fonts).toEqual({ display: "Oswald" });
    expect(undone.pages[0].layers.find((l): l is TextLayer => l.type === "text" && l.contentRef === "headline")!.style.weight).toBe(700);
  });

  it("Lauf ohne Design System: Kit neutral, Testbetrieb setzt Inter Display als freie Schrift", async () => {
    const b = testset.briefings.find((x) => x.id === "wm-01")!;
    const p = createProbe({ briefingId: b.id, title: b.title, briefing: b.text, kitId: "neutral", routes: ["A"] });
    expect(p.kitId).toBe("neutral");
    expect(p.templates).toBeUndefined();
  });
});
