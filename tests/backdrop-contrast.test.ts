import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { applyChanges } from "@/contract/changes";
import type { Design, ImageLayer, Measurements, Page, TextLayer } from "@/contract/design";
import testset from "@/data/testset/weihnachtsmarkt.json";
import { backdropLuminances, contrastOnBackdrop, imagePoint, validBackdrop, withBackdrops } from "@/design-system/lint/backdrop";
import { luminance, parseHex } from "@/design-system/lint/color";
import { lintDesign } from "@/design-system/lint/lint";
import { getBrandKit } from "@/design-system/kits";
import { buildDesign } from "@/design-system/skills";
import { nudgeIntoSafeZone, settleLayout } from "@/design-space/image-layout/compose";
import { backdropOf } from "@/design-space/image-layout/pixels";
import { posterPrompt } from "@/design-space/image-layout/prompt";
import { MOCK_ART } from "@/design-space/image-layout/mock";
import { mockRoute } from "@/pipeline/mock";
import { estimateRenderer } from "@/pipeline/render";

const kit = getBrandKit("nordlicht");
const NAVY = kit.colors.navy;
const LAVENDER = "#E6E8FF";
const slots = {
  eyebrow: "Nordlicht lädt ein",
  headline: "Weihnachts|markt",
  date: "Do, 17. Dezember · ab 16 Uhr",
  place: "Innenhof Haus B",
  program: "Glühwein · Waffeln · Wichteln · Chor um 18 Uhr",
  cta: "Jetzt anmelden bis 10. Dezember →",
  contact: "Fragen? Mara Kühn · Durchwahl 214",
};

/** 2:3-Bild wie von Nano Banana: oben Navy, unteres Drittel Lavendel (wie das Schneemann-Plakat). */
async function twoTone(): Promise<Buffer> {
  const w = 400, h = 600;
  const top = await sharp({ create: { width: w, height: 400, channels: 3, background: NAVY } }).png().toBuffer();
  return sharp({ create: { width: w, height: h, channels: 3, background: LAVENDER } }).composite([{ input: top, top: 0, left: 0 }]).png().toBuffer();
}

/** Streifen Navy/Weiß, je 25 px (etwa drei Rasterzellen): unruhiger Grund, auf dem keine Schriftfarbe reicht. */
async function stripes(): Promise<Buffer> {
  const w = 400, h = 600;
  const raw = Buffer.alloc(w * h * 3);
  const n = parseHex(NAVY);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const dark = Math.floor(x / 25) % 2 === 0;
      const i = (y * w + x) * 3;
      raw[i] = dark ? n.r : 255;
      raw[i + 1] = dark ? n.g : 255;
      raw[i + 2] = dark ? n.b : 255;
    }
  return sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
}

async function imageDesign(buf: Buffer, textColor: string, pageBackground: string): Promise<{ design: Design; page: Page; text: TextLayer }> {
  const base = buildDesign({ id: "t", title: "T", kit, formats: ["poster-a4"], slots, choices: { background: "navy", visual: { kind: "shape" } } });
  const tpl = base.pages[0];
  const src = "/api/assets/plate.png";
  const bg: ImageLayer = {
    id: "p-bg", name: "Hintergrund", type: "image", src, assetRef: null, fit: "cover", alt: "", crop: null, shared: null,
    x: -tpl.bleed, y: -tpl.bleed, w: tpl.width + 2 * tpl.bleed, h: tpl.height + 2 * tpl.bleed, rotation: 0, hidden: false, pinned: true,
    backdrop: await backdropOf(buf, src),
  };
  const place = tpl.layers.find((l) => l.type === "text" && l.contentRef === "place") as TextLayer;
  // Ort unten im hellen Bereich, kleine Schrift
  const text: TextLayer = { ...place, x: 40, y: tpl.height * 0.86, w: 300, h: 16, pinned: false, hidden: false, style: { ...place.style, size: 10, weight: 500, color: textColor, background: undefined } };
  const page: Page = { ...tpl, background: pageBackground, layers: [bg, text] };
  return { design: { ...base, pages: [page] }, page, text };
}

describe("Kontrast am Bild hinter dem Text", () => {
  it("Raster: Seitenpunkt trifft die richtige Bildstelle (cover, Ausschnitt, Zoom)", async () => {
    const { page } = await imageDesign(await twoTone(), "brand.navy", "#7A7FB0");
    const bg = page.layers[0] as ImageLayer;
    const b = validBackdrop(bg)!;
    expect(b.cols).toBe(48);
    expect(b.rows).toBe(72);
    const mid = imagePoint(bg, b, page.width / 2, page.height / 2)!;
    expect(mid.u).toBeCloseTo(0.5, 2);
    expect(mid.v).toBeCloseTo(0.5, 2);
    // Zoom 2 um die Mitte: ein Viertel der Seite vom Rand entfernt liegt nur noch ein Achtel weg
    const zoomed = { ...bg, crop: { x: 0.5, y: 0.5, zoom: 2 } };
    const q = imagePoint(zoomed, b, page.width / 4, page.height / 2)!;
    expect(q.u).toBeGreaterThan(0.3);
    expect(q.u).toBeLessThan(0.45);
    // Anderes Bild unter derselben Ebene: Raster gilt nicht mehr
    expect(validBackdrop({ ...bg, src: "/api/assets/anderes.png" })).toBeNull();
  });

  it("dunkle Schrift auf hellem Bildteil ist in Ordnung, auch wenn die Bild-Durchschnittsfarbe mittel ist", async () => {
    const { design } = await imageDesign(await twoTone(), "brand.navy", "#7A7FB0");
    const issues = lintDesign(design, kit, {}).filter((i) => i.ruleId === "contrast");
    expect(issues).toEqual([]);
  });

  it("weiße Schrift auf dem hellen Bildteil fällt auf, Vorschlag ist eine dunkle Markenfarbe", async () => {
    const { design } = await imageDesign(await twoTone(), "brand.white", NAVY);
    const [issue] = lintDesign(design, kit, {}).filter((i) => i.ruleId === "contrast");
    expect(issue.title).toMatch(/Kontrast 1\.\d:1/);
    expect(issue.detail).toContain("gemessen am Bild dahinter");
    expect(issue.fix?.label).toMatch(/^Farbe → (navy|primary|ink|black)/);
    const after = applyChanges(design, issue.fix!.changes);
    expect(lintDesign(after, kit, {}).filter((i) => i.ruleId === "contrast")).toEqual([]);
  });

  it("unruhiger Grund: keine Schriftfarbe reicht, Vorschlag ist eine ruhige Fläche dahinter", async () => {
    const { design } = await imageDesign(await stripes(), "brand.navy", "#888888");
    const [issue] = lintDesign(design, kit, {}).filter((i) => i.ruleId === "contrast");
    expect(issue.fix?.label).toMatch(/^Fläche dahinter: /);
    const after = applyChanges(design, issue.fix!.changes);
    const t = after.pages[0].layers[1] as TextLayer;
    expect(t.style.background).toBeDefined();
    expect(t.w).toBeGreaterThan(300);
    expect(lintDesign(after, kit, {}).filter((i) => i.ruleId === "contrast")).toEqual([]);
  });

  it("90 % der Fläche zählen: ein paar dunkle Punkte kippen hellen Grund nicht", () => {
    const fg = luminance(parseHex(NAVY));
    const light = luminance(parseHex(LAVENDER));
    const lums = [...Array(95).fill(light), ...Array(5).fill(fg)];
    expect(contrastOnBackdrop(fg, lums)).toBeGreaterThan(10);
    expect(contrastOnBackdrop(fg, [...Array(50).fill(light), ...Array(50).fill(fg)])).toBeLessThan(1.1);
  });

  it("ohne Raster gilt wie bisher die Seitenfarbe; der Editor kann das Raster nachreichen", async () => {
    const { design, page } = await imageDesign(await twoTone(), "brand.navy", "#7A7FB0");
    const bg = page.layers[0] as ImageLayer;
    const bare: Design = { ...design, pages: [{ ...page, layers: [{ ...bg, backdrop: undefined }, page.layers[1]] }] };
    expect(backdropLuminances(kit, bare.pages[0], 1, { x: 40, y: 700, w: 100, h: 12 })).toBeNull();
    expect(lintDesign(bare, kit, {}).some((i) => i.ruleId === "contrast")).toBe(true);
    const fixed = withBackdrops(bare, { [bg.src]: bg.backdrop! });
    expect(lintDesign(fixed, kit, {}).filter((i) => i.ruleId === "contrast")).toEqual([]);
  });
});

describe("Safe Zone nach dem Zuschnitt auf A4", () => {
  const base = buildDesign({ id: "t", title: "T", kit, formats: ["poster-a4"], slots, choices: { background: "navy", visual: { kind: "shape" } } });
  const tpl = base.pages[0];
  const s = tpl.safeZone!;
  const at = (ref: string, x: number, y: number, w: number, h: number): TextLayer => {
    const l = tpl.layers.find((q) => q.type === "text" && q.contentRef === ref) as TextLayer;
    return { ...l, x, y, w, h, pinned: false, hidden: false };
  };
  const ink = (l: TextLayer) => ({ contentH: l.h, contentW: l.w, boxW: l.w, boxH: l.h, ink: { x: l.x, y: l.y, w: l.w, h: l.h } });

  it("Absender oben rückt hinein, die Headline direkt darunter rückt mit, Abstand bleibt", () => {
    const eyebrow = at("eyebrow", 40, s.top - 12, 200, 10);
    const headline = at("headline", 40, s.top + 4, 500, 60);
    const logo = { id: "p-logo", name: "Logo", type: "logo" as const, x: tpl.width - s.right - 110, y: s.top, w: 110, h: 19, color: "brand.white", rotation: 0, hidden: false, pinned: false };
    const contact = at("contact", 40, tpl.height - s.bottom - 2, 220, 9);
    const program = at("program", 40, tpl.height - s.bottom - 60, 300, 12);
    const page: Page = { ...tpl, layers: [eyebrow, headline, logo, program, contact] };
    const m: Measurements = { [tpl.id]: Object.fromEntries([eyebrow, headline, contact, program].map((l) => [l.id, ink(l)])) };
    const { design, moved } = nudgeIntoSafeZone({ ...base, pages: [page] }, m);
    const L = (id: string) => design.pages[0].layers.find((l) => l.id === id)!;
    expect(L(eyebrow.id).y).toBeCloseTo(s.top, 1);
    expect(L(headline.id).y - (L(eyebrow.id).y + 10)).toBeCloseTo(6, 1);
    expect(L("p-logo").y).toBe(logo.y);
    expect(L(contact.id).y + 9).toBeCloseTo(tpl.height - s.bottom, 1);
    // Programm steht weit genug darüber: bleibt
    expect(L(program.id).y).toBe(program.y);
    expect(moved).toEqual(["Absender", "Headline", "Kontakt"]);
  });

  it("mehr als 12 % der Seitenhöhe wird nie verschoben (das meldet die Prüfung)", () => {
    const eyebrow = at("eyebrow", 40, -200, 200, 10);
    const page: Page = { ...tpl, layers: [eyebrow] };
    const { design, moved } = nudgeIntoSafeZone({ ...base, pages: [page] }, { [tpl.id]: { [eyebrow.id]: ink(eyebrow) } });
    expect(moved).toEqual([]);
    expect(design.pages[0].layers[0].y).toBe(-200);
  });

  it("letzter Schliff: rückt hinein und tauscht zu schwache Schriftfarbe am Bild", async () => {
    const { design, page, text } = await imageDesign(await twoTone(), "brand.white", NAVY);
    const low: Design = { ...design, pages: [{ ...page, layers: [page.layers[0], { ...text, y: page.height - 4 }] }] };
    const { design: out, notes } = await settleLayout(low, kit, estimateRenderer);
    const t = out.pages[0].layers[1] as TextLayer;
    expect(t.y).toBeLessThan(page.height - page.safeZone!.bottom);
    expect(t.style.color).not.toBe("brand.white");
    expect(notes.join(" ")).toMatch(/Safe Zone.*Ort/);
    expect(notes.join(" ")).toMatch(/Schriftfarbe für Kontrast: Ort →/);
  });

  it("Bild-Prompt hält oben und unten mehr Rand, weil dort beim Zuschnitt etwas wegfällt", () => {
    const route = mockRoute(testset.briefings[0].text);
    const prompt = posterPrompt({ art: MOCK_ART, kit, route, format: "poster-a4", slots });
    expect(prompt).toContain("10% of the height away from the top and bottom");
  });
});
