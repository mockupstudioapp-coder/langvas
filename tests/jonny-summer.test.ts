import { describe, expect, it } from "vitest";
import { mmToPt, type ImageLayer, type Page } from "@/contract/design";
import { getBrandKit } from "@/design-system/kits";
import { buildDesign } from "@/design-system/skills";
import { paperOf, scalePosterPage, withPaper } from "@/design-system/skills/paper";
import { isBackdropImage, panCrop, scaleFromCorner } from "@/design-space/image-ops";
import { lintDesign } from "@/design-system/lint/lint";
import { createProbe, probeContext, runProbeStep, type Probe } from "@/design-space/image-layout/probe";
import { FREE_BRIEFING } from "@/design-space/image-layout/probe-shared";
import { mockRoute } from "@/pipeline/mock";
import { estimateRenderer } from "@/pipeline/render";
import { cleanFacts, missingFacts } from "@/pipeline/run";
import { createMemoryStore } from "@/storage/store";

/** Jonnys Test „Summer closing party. A3. Bring friends and family“ (11.12.2026). */
const SUMMER = "Summer closing party. A3. Bring friends and family";

describe("Fehlende Fakten", () => {
  it("macht aus „null“ und Platzhaltern echte Lücken", () => {
    const f = cleanFacts({ date: "null", place: " unbekannt ", deadline: "", contact: "Mara Kühn" });
    expect(f).toEqual({ date: null, place: null, deadline: null, contact: "Mara Kühn" });
  });

  it("meldet Datum, Uhrzeit und Ort für die Rückfrage", () => {
    expect(missingFacts({ date: null, place: null, deadline: null, contact: null })).toEqual(["Datum", "Uhrzeit", "Ort"]);
    expect(missingFacts({ date: "Fr, 18. Juli", place: "Dachterrasse", deadline: null, contact: null })).toEqual(["Uhrzeit"]);
    expect(missingFacts({ date: "Fr, 18. Juli · ab 17 Uhr", place: "Dachterrasse", deadline: null, contact: null })).toEqual([]);
    expect(missingFacts({ date: "Fri, July 18 · 5pm", place: "Rooftop", deadline: null, contact: null })).toEqual([]);
    expect(missingFacts({ date: "18.7. 17:30", place: "Rooftop", deadline: null, contact: null })).toEqual([]);
  });

  it("Testbetrieb liest bei Jonnys Briefing kein Datum, keinen Ort, aber A3", () => {
    const r = mockRoute(SUMMER);
    expect(r.facts.date).toBeNull();
    expect(r.facts.place).toBeNull();
    expect(r.paper).toBe("A3");
    expect(mockRoute("Plakat in DIN A2 bitte").paper).toBe("A2");
    expect(mockRoute("Weihnachtsmarkt am 17. Dezember ab 16 Uhr im Innenhof").paper).toBeNull();
  });
});

describe("Papiergröße", () => {
  const kit = getBrandKit("nordlicht");
  const a4 = buildDesign({ id: "d", title: "T", kit, formats: ["poster-a4", "story-9x16"], slots: { eyebrow: "Nordlicht", headline: "Sommer", date: "Fr, 18. Juli", place: "Dach" }, choices: { background: "primary", visual: { kind: "shape" } } });

  it("skaliert das Plakat auf A3, der Beschnitt bleibt 3 mm, die Story bleibt gleich", () => {
    const d = withPaper(a4, "A3");
    const [poster, story] = d.pages;
    expect(poster.width).toBeCloseTo(mmToPt(297), 1);
    expect(poster.height).toBeCloseTo(mmToPt(420), 0);
    expect(poster.bleed).toBeCloseTo(mmToPt(3), 3);
    expect(poster.name).toBe("A3 Poster");
    expect(paperOf(poster)).toBe("A3");
    expect(story).toEqual(a4.pages[1]);
    const t4 = a4.pages[0].layers.find((l) => l.id === "p-date")!;
    const t3 = poster.layers.find((l) => l.id === "p-date")!;
    expect(t3.type === "text" && t4.type === "text" && t3.style.size / t4.style.size).toBeCloseTo(Math.SQRT2, 5);
    expect(t3.x / t4.x).toBeCloseTo(Math.SQRT2, 5);
    expect(poster.safeZone!.left / a4.pages[0].safeZone!.left).toBeCloseTo(Math.SQRT2, 5);
    expect(withPaper(a4, null)).toBe(a4);
    expect(withPaper(a4, "A4")).toBe(a4);
  });

  it("hält Ebenen im Beschnitt am Rand fest", () => {
    const page: Page = { ...a4.pages[0], layers: [{ id: "bg", name: "Hintergrund", type: "image", src: "x", assetRef: null, alt: "", fit: "cover", crop: null, shared: null, x: -8.5, y: -8.5, w: a4.pages[0].width + 17, h: a4.pages[0].height + 17, rotation: 0, hidden: false, pinned: false } as ImageLayer] };
    const s = scalePosterPage(page, "A3");
    const bg = s.layers[0];
    expect(bg.x).toBeCloseTo(-8.5, 5);
    expect(bg.y).toBeCloseTo(-8.5, 5);
    expect(bg.x + bg.w).toBeCloseTo(s.width + 8.5, 5);
    expect(bg.y + bg.h).toBeCloseTo(s.height + 8.5, 5);
    expect(isBackdropImage(s, bg)).toBe(true);
  });
});

describe("Bild frei verschieben", () => {
  it("skaliert an der Ecke gleichmäßig, die Gegenecke bleibt stehen", () => {
    const o = { x: 0, y: 0, w: 600, h: 800 };
    const se = scaleFromCorner(o, "se", -300, -100);
    expect(se.w / se.h).toBeCloseTo(600 / 800, 6);
    expect(se).toMatchObject({ x: 0, y: 0 });
    const nw = scaleFromCorner(o, "nw", 60, 0);
    expect(nw.w / nw.h).toBeCloseTo(600 / 800, 6);
    expect(nw.x + nw.w).toBeCloseTo(600, 6);
    expect(nw.y + nw.h).toBeCloseTo(800, 6);
  });

  it("meldet ein frei verschobenes Bild nicht als Safe-Zone-Verstoß", () => {
    const kit = getBrandKit("nordlicht");
    const d = buildDesign({ id: "d", title: "T", kit, formats: ["poster-a4"], slots: { eyebrow: "Nordlicht", headline: "Sommer", date: "Fr, 18. Juli", place: "Dach" }, choices: { background: "primary", visual: { kind: "shape" } } });
    const pg = d.pages[0];
    const bg = { id: "bg", name: "Hintergrund", type: "image", src: "x", assetRef: null, alt: "", fit: "cover", crop: null, shared: null, x: -200, y: -100, w: pg.width, h: pg.height, rotation: 0, hidden: false, pinned: true } as ImageLayer;
    const moved = { ...d, pages: [{ ...pg, layers: [bg, ...pg.layers] }] };
    expect(lintDesign(moved, kit, {}).filter((i) => i.layerId === "bg" && i.ruleId === "safe-zone")).toEqual([]);
  });
});

describe("Ausschnitt im Rahmen (Doppelklick)", () => {
  const page = { width: 600, height: 800 } as Page;
  const bg = { type: "image", x: -10, y: -10, w: 620, h: 820, crop: null } as unknown as ImageLayer;

  it("erkennt das Bild, das die ganze Seite füllt", () => {
    expect(isBackdropImage(page, bg)).toBe(true);
    expect(isBackdropImage(page, { ...bg, w: 300 })).toBe(false);
  });

  it("verschiebt den Ausschnitt im Rahmen, nicht den Rahmen", () => {
    // Bild breiter als der Rahmen: nach rechts ziehen zeigt mehr von links
    const wide = { width: 3000, height: 2000 };
    const c = panCrop(bg, wide, 50, 0);
    expect(c.x).toBeLessThan(0.5);
    expect(c.y).toBe(0.5);
    expect(c.zoom).toBe(1);
    // Nach oben ziehen zeigt mehr von unten; nie über den Rand hinaus
    expect(panCrop(bg, { width: 2000, height: 4000 }, 0, -100000)).toEqual({ x: 0.5, y: 1, zoom: 1 });
    expect(panCrop(bg, wide, 100000, 0)).toEqual({ x: 0, y: 0.5, zoom: 1 });
    // Passt das Bild genau, bewegt sich nichts
    expect(panCrop(bg, { width: 620, height: 820 }, 40, 40)).toEqual({ x: 0.5, y: 0.5, zoom: 1 });
  });
});

describe("Jonnys Briefing im Testbetrieb", () => {
  it("läuft ohne Datum und Ort durch, ohne „null“ auf dem Plakat, in A3", async () => {
    const prev = process.env.FAL_KEY;
    delete process.env.FAL_KEY;
    const store = createMemoryStore();
    let p: Probe = createProbe({ briefingId: FREE_BRIEFING, title: "Eigener Text", briefing: SUMMER, kitId: "nordlicht" });
    for (let i = 0; i < 20 && p.status === "running"; i++) {
      p = await runProbeStep(p, await probeContext(p, { renderer: estimateRenderer, store }));
    }
    if (prev) process.env.FAL_KEY = prev;
    expect(p.status, p.log.join("\n")).toBe("done");
    const d = p.routes.A.design!;
    const texts = Object.values(d.content).map((c) => c.value);
    expect(texts.some((t) => /\bnull\b/i.test(t))).toBe(false);
    expect(d.content.date).toBeUndefined();
    expect(d.content.place).toBeUndefined();
    expect(paperOf(d.pages[0])).toBe("A3");
  }, 60_000);
});
