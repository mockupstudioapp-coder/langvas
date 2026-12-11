import sharp from "sharp";
import { describe, expect, it } from "vitest";
import testset from "@/data/testset/weihnachtsmarkt.json";
import { textOf, type TextLayer } from "@/contract/design";
import { getBrandKit } from "@/design-system/kits";
import { buildDesign } from "@/design-system/skills";
import { alignToTargets, composeImageDesign, glyphInk, snapColor } from "@/design-space/image-layout/compose";
import { boxToFrame, coverTransform, frameToBox, iou, type Box } from "@/design-space/image-layout/geometry";
import { mapSvgTexts, textSimilarity } from "@/design-space/image-layout/mapping";
import { existsSync } from "node:fs";
import { inlineSvgImages, inspectSvg } from "@/design-space/image-layout/svg-dom";
import { MOCK_ART, mockPoster } from "@/design-space/image-layout/mock";
import { buildMask, diffByMask, inkShape, shapeSimilarity } from "@/design-space/image-layout/pixels";
import { createProbe, probeContext, recomposeProbe, runProbeStep, type Probe } from "@/design-space/image-layout/probe";
import { imageText, posterPrompt } from "@/design-space/image-layout/prompt";
import { estimateRenderer } from "@/pipeline/render";
import { mockRoute } from "@/pipeline/mock";
import { createMemoryStore } from "@/storage/store";

const kit = getBrandKit("nordlicht");
const poster = { width: 595.28, height: 841.89, bleed: 8.504 };
const slots = {
  eyebrow: "Nordlicht lädt ein",
  headline: "Weihnachts|markt",
  date: "Do, 17. Dezember · ab 16 Uhr",
  place: "Innenhof Haus B",
  program: "Glühwein · Waffeln · Wichteln",
  cta: "Jetzt anmelden bis 10. Dezember →",
  contact: "Fragen? Mara Kühn · Durchwahl 214",
};

describe("Bild nachbauen: Koordinaten", () => {
  it("Box → Seite → Box ergibt dieselbe Box (2:3-Bild auf A4 mit Beschnitt)", () => {
    const t = coverTransform(poster, 1696, 2528);
    const box = { ymin: 120, xmin: 80, ymax: 300, xmax: 910 };
    const back = frameToBox(boxToFrame(box, t, 1696, 2528), t, 1696, 2528);
    for (const k of ["ymin", "xmin", "ymax", "xmax"] as const) expect(back[k]).toBeCloseTo(box[k], 6);
    // Das Bild deckt die ganze Fläche samt Beschnitt
    const full = boxToFrame({ ymin: 0, xmin: 0, ymax: 1000, xmax: 1000 }, t, 1696, 2528);
    expect(full.x).toBeLessThanOrEqual(-poster.bleed + 1e-6);
    expect(full.y).toBeLessThanOrEqual(-poster.bleed + 1e-6);
    expect(full.x + full.w).toBeGreaterThanOrEqual(poster.width + poster.bleed - 1e-6);
  });

  it("Überdeckung: gleich = 1, getrennt = 0", () => {
    expect(iou({ x: 0, y: 0, w: 10, h: 10 }, { x: 0, y: 0, w: 10, h: 10 })).toBe(1);
    expect(iou({ x: 0, y: 0, w: 10, h: 10 }, { x: 20, y: 0, w: 10, h: 10 })).toBe(0);
  });
});

describe("Bild nachbauen: Prompt und Mapping", () => {
  it("Prompt enthält jeden Text exakt, Headline ohne Trennmarke, kein Logo", () => {
    const route = { ...mockRoute(testset.briefings[0].text), formats: ["poster-a4" as const] };
    const p = posterPrompt({ art: MOCK_ART, kit, route, format: "poster-a4", slots });
    expect(p).toContain("«Weihnachtsmarkt»");
    expect(p).toContain("«NORDLICHT LÄDT EIN»");
    expect(p).toContain("«Do, 17. Dezember · ab 16 Uhr»");
    expect(p).toContain("Do not draw any logo");
    expect(p).toContain('"Inter Display"');
  });

  it("SVG-Texte landen im richtigen Slot, mehrzeilige Headline wird ein Block", () => {
    const box = (y: number) => ({ ymin: y, xmin: 100, ymax: y + 40, xmax: 800 });
    const m = mapSvgTexts(
      [
        { text: "Weihnachts", box: box(300), color: "#FFFFFF", weight: 900, anchor: "start" },
        { text: "markt", box: box(360), color: "#FFFFFF", weight: 900, anchor: "start" },
        { text: "Do, 17. Dezember · ab 16 Uhr", box: box(700), color: "#FFFFFF", weight: 700, anchor: "start" },
        { text: "2026", box: box(900), color: "#FFFFFF", weight: 400, anchor: "middle" },
      ],
      slots,
    );
    const headline = m.blocks.find((b) => b.slot === "headline")!;
    expect(headline.lines).toBe(2);
    expect(headline.box.ymin).toBe(300);
    expect(headline.box.ymax).toBe(400);
    expect(m.blocks.find((b) => b.slot === "date")?.weight).toBe("bold");
    expect(m.blocks.find((b) => b.text === "2026")?.slot).toBe("other");
    expect(textSimilarity("Innenhof Haus B", "Innenhof, Haus B")).toBeGreaterThan(0.9);
  });

  it("SVG: Bilder von FAL werden eingebettet, fremde Hosts nicht", async () => {
    const svg = `<svg><image href="https://v3b.fal.media/files/a.png"/><image xlink:href='https://evil.example/b.png'/></svg>`;
    const seen: string[] = [];
    const out = await inlineSvgImages(svg, async (u) => (seen.push(u), { bytes: Buffer.from("png"), type: "image/png" }));
    expect(seen).toEqual(["https://v3b.fal.media/files/a.png"]);
    expect(out).toContain(`href="data:image/png;base64,${Buffer.from("png").toString("base64")}"`);
    expect(out).toContain("https://evil.example/b.png");
  });

  const chrome = [process.env.CHROME_PATH, "/opt/pw-browsers/chromium-1243/chrome-linux64/chrome"].find((p) => p && existsSync(p));
  it.skipIf(!chrome)("SVG: Button hinter Text wird Texthintergrund und verschwindet aus dem Hintergrund", async () => {
    process.env.CHROME_PATH = chrome;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1500" width="1000" height="1500">
      <rect width="1000" height="1500" fill="#0B1B4D"/><rect id="panel" x="40" y="40" width="920" height="600" fill="#123"/>
      <text x="80" y="200" font-size="40" fill="#D7FF3A" letter-spacing="8">NORDLICHT LÄDT EIN</text>
      <rect x="80" y="1300" width="560" height="90" rx="45" fill="#D7FF3A"/>
      <text x="360" y="1360" font-size="34" text-anchor="middle" fill="#0B1B4D">Jetzt anmelden bis 10. Dezember →</text></svg>`;
    const ins = await inspectSvg(svg);
    const m = mapSvgTexts(ins.texts, { eyebrow: "Nordlicht lädt ein", cta: "Jetzt anmelden bis 10. Dezember →" });
    expect(m.blocks.find((b) => b.slot === "cta")?.pill?.color).toBe("#D7FF3A");
    expect(m.blocks.find((b) => b.slot === "eyebrow")?.pill).toBeNull();
    expect(ins.stripped).not.toContain('rx="45"');
    expect(ins.stripped).toContain('id="panel"');
  }, 60000);

  it("Farben rasten auf Markenfarben ein, fremde bleiben Hex", () => {
    expect(snapColor(kit, "#2547F0")).toBe("brand.primary");
    expect(snapColor(kit, "#FDFDFD")).toBe("brand.white");
    expect(snapColor(kit, "#C0392B")).toBe("#C0392B");
    expect(snapColor(kit, "rot")).toBe("brand.white");
  });
});

describe("Bild nachbauen: Pixel", () => {
  it("Maske ist weiß in der Textbox, schwarz außerhalb; Vergleich trennt beides", async () => {
    const mask = await buildMask([{ ymin: 400, xmin: 400, ymax: 600, xmax: 600 }], 200, 300);
    const { data } = await sharp(mask).greyscale().raw().toBuffer({ resolveWithObject: true });
    expect(data[150 * 200 + 100]).toBe(255);
    expect(data[10 * 200 + 10]).toBe(0);
    const a = await sharp({ create: { width: 200, height: 300, channels: 3, background: "#203080" } }).png().toBuffer();
    const b = await sharp(a).composite([{ input: await sharp({ create: { width: 40, height: 60, channels: 3, background: "#FFFFFF" } }).png().toBuffer(), left: 80, top: 120 }]).png().toBuffer();
    const d = await diffByMask(a, b, mask);
    expect(d.outside).toBeLessThan(0.5);
    expect(d.inside!).toBeGreaterThan(10);
  });

  it("Schriftvergleich: gleiche Schrift ähnlicher als andere Wörter", async () => {
    const render = (text: string, family: string) =>
      sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="900" height="200"><rect width="900" height="200" fill="#fff"/><text x="20" y="140" font-family="${family}" font-size="110" font-weight="900">${text}</text></svg>`)).png().toBuffer();
    const region = { left: 0, top: 0, width: 900, height: 200 };
    const a = await inkShape(await render("Weihnacht", "DejaVu Sans"), region, "dark");
    const b = await inkShape(await render("Weihnacht", "DejaVu Sans"), region, "auto");
    const c = await inkShape(await render("Kakao", "DejaVu Serif"), region, "auto");
    expect(shapeSimilarity(a!, b!)).toBeGreaterThan(0.9);
    expect(shapeSimilarity(a!, c!)).toBeLessThan(shapeSimilarity(a!, b!) - 0.2);
  });
});

describe("Bild nachbauen: Zusammensetzen", () => {
  it("Echte Textebenen an den Boxen, Inhalte unverändert, Hintergrund gesperrt", () => {
    const base = buildDesign({ id: "t", title: "T", kit, formats: ["poster-a4"], slots, choices: { background: "primary", visual: { kind: "shape" } } });
    const mp = mockPoster(slots, kit, MOCK_ART);
    const out = composeImageDesign({ base, kit, format: "poster-a4", plate: { src: "data:image/png;base64,AA", width: mp.width, height: mp.height }, mapping: mp.mapping, plateColor: "#0B1B4D", logoColor: "brand.white", logoCorner: "top-left" });
    const page = out.design.pages[0];
    expect(out.design.content).toEqual(base.content);
    expect(page.layers[0]).toMatchObject({ type: "image", name: "Hintergrund", pinned: true, fit: "cover" });
    const texts = page.layers.filter((l): l is TextLayer => l.type === "text");
    expect(texts.map((t) => t.contentRef).sort()).toEqual(Object.keys(base.content).sort());
    // Fakten bleiben geschützt und wörtlich
    expect(textOf(out.design, texts.find((t) => t.contentRef === "date")!)).toBe(slots.date);
    expect(out.design.content.date.protected).toBe(true);
    const cta = texts.find((t) => t.contentRef === "cta")!;
    expect(cta.style.background).toBe("brand.accent");
    expect(cta.style.color).toBe("brand.navy");
    expect(out.missing).toEqual([]);
    expect(page.layers.some((l) => l.type === "logo")).toBe(true);
  });

  it("Ausrichten: weit gesperrte Absenderzeile bekommt Laufweite statt Riesenschrift, Button bleibt mittig", async () => {
    const base = buildDesign({ id: "t", title: "T", kit, formats: ["poster-a4"], slots, choices: { background: "primary", visual: { kind: "shape" } } });
    const mp = mockPoster(slots, kit, MOCK_ART);
    const grow = (b: Box, f: number): Box => { const cx = (b.xmin + b.xmax) / 2, cy = (b.ymin + b.ymax) / 2, w = (b.xmax - b.xmin) * f, h = (b.ymax - b.ymin) * f; return { xmin: cx - w / 2, xmax: cx + w / 2, ymin: cy - h / 2, ymax: cy + h / 2 }; };
    const blocks = mp.mapping.blocks.map((b) =>
      b.slot === "eyebrow" ? { ...b, box: { ...b.box, xmax: b.box.xmin + (b.box.xmax - b.box.xmin) * 1.7 } }
      : b.slot === "cta" && b.pill ? { ...b, box: grow(b.box, 1.35), pill: { ...b.pill, box: grow(b.pill.box, 1.35) } } : b);
    const c = composeImageDesign({ base, kit, format: "poster-a4", plate: { src: "data:image/png;base64,AA", width: mp.width, height: mp.height }, mapping: { ...mp.mapping, blocks }, plateColor: "#0B1B4D", logoColor: "brand.white", logoCorner: "top-left" });
    const out = await alignToTargets(c.design, c.targets, estimateRenderer);
    const layer = (slot: string) => out.design.pages[0].layers.find((l): l is TextLayer => l.type === "text" && l.contentRef === slot)!;
    const tEyebrow = c.targets.find((t) => t.slot === "eyebrow")!;
    expect(layer("eyebrow").style.letterSpacing).toBeGreaterThan(0.2);
    expect(layer("eyebrow").style.size).toBeLessThan(tEyebrow.frame.h * 1.6);
    expect(out.fit.find((f) => f.slot === "eyebrow")!.overlap).toBeGreaterThan(0.6);
    const pf = c.targets.find((t) => t.slot === "cta")!.pillFrame!;
    const cta = layer("cta");
    expect(Math.abs(cta.x + cta.w / 2 - (pf.x + pf.w / 2))).toBeLessThan(0.5);
    expect(Math.abs(cta.y + cta.h / 2 - (pf.y + pf.h / 2))).toBeLessThan(0.5);
  });

  it("Glyphen-Tinte: Zeilenkasten minus Ober- und Unterlänge", () => {
    const style = { font: "body", size: 100, weight: 700, lineHeight: 1.2, letterSpacing: 0, color: "#fff", align: "left", uppercase: false, paddingX: 0, paddingY: 0, radius: 0, verticalAlign: "top" } as const;
    const g = glyphInk({ x: 0, y: 0, w: 500, h: 121 }, style, "Haus");
    expect(g.y).toBeCloseTo(23, 0);
    expect(g.h).toBeCloseTo(74, 0);
  });

  it("imageText: Headline ohne Trennstellen, Absender in Versalien", () => {
    expect(imageText("headline", "Weihnachts|markt")).toBe("Weihnachtsmarkt");
    expect(imageText("eyebrow", "Nordlicht lädt ein")).toBe("NORDLICHT LÄDT EIN");
  });
});

describe("Bild nachbauen: Probe im Testbetrieb", () => {
  it("läuft für wm-01 durch, Wege A und B liefern ein Design mit echten Texten", async () => {
    const prev = process.env.FAL_KEY;
    delete process.env.FAL_KEY;
    const store = createMemoryStore();
    const b = testset.briefings.find((x) => x.id === "wm-01")!;
    let p: Probe = createProbe({ briefingId: b.id, title: b.title, briefing: b.text, kitId: b.kit });
    for (let i = 0; i < 20 && p.status === "running"; i++) {
      p = await runProbeStep(p, await probeContext(p, { renderer: estimateRenderer, store }));
    }
    if (prev) process.env.FAL_KEY = prev;
    expect(p.status, p.log.join("\n")).toBe("done");
    for (const id of ["A", "B"] as const) {
      const r = p.routes[id];
      expect(r.status, `${id}: ${r.error}`).toBe("done");
      expect(r.design?.pages[0].layers.filter((l) => l.type === "text").length).toBeGreaterThanOrEqual(6);
      expect(r.check?.diffOutside).toBeLessThan(5);
      expect(r.jobId).toBe(`${p.id}-${id}`);
      // Hintergrund trägt sein Helligkeitsraster (Kontrast am Bild), der letzte Schliff ist gelaufen
      const bg = r.design!.pages[0].layers.find((l) => l.id === "p-bg");
      expect(bg?.type === "image" && bg.backdrop?.src === bg.src).toBe(true);
      expect(Array.isArray(r.adjusted)).toBe(true);
      expect(await store.getJob(r.jobId!)).not.toBeNull();
    }

    // Neu zusammensetzen: dieselben Bilder, neue Texte, wieder fertig
    const image = p.image?.src, plateA = p.routes.A.plate?.src;
    let q = recomposeProbe(p);
    expect(q.routes.A.design).toBeUndefined();
    delete process.env.FAL_KEY;
    for (let i = 0; i < 10 && q.status === "running"; i++) {
      q = await runProbeStep(q, await probeContext(q, { renderer: estimateRenderer, store }));
    }
    if (prev) process.env.FAL_KEY = prev;
    expect(q.status, q.log.join("\n")).toBe("done");
    expect(q.image?.src).toBe(image);
    expect(q.routes.A.plate?.src).toBe(plateA);
    expect(q.routes.A.status).toBe("done");
    expect(q.routes.A.design).toBeDefined();
  }, 60_000);
});
