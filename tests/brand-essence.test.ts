import { essenceToKit } from "@/design-system/extract/to-kit";
import { DS_INDEX_ID } from "@/design-system/extract/kit-store";
import { publishedCatalog } from "@/headless/brands";
import { createMemoryStore } from "@/storage/store";
import { describe, expect, it } from "vitest";
import { BrandEssenceSchema, checkEssence, essenceFacts, essenceSlice } from "@/contract/brand-essence";

const origin = { source: "Test", method: "read", confidence: "high", verifiableFrom: ["website"] } as const;

/** Kleine fiktive Marke. Echte Marken (z. B. Heukelbach) liegen nie im öffentlichen Repo. */
const sample = {
  id: "kiosk",
  name: "Kiosk am Eck",
  version: "test",
  stance: { statement: "Für alle offen.", meaning: "Everyone is welcome, nothing is fancy.", origin },
  principles: [
    { id: "laut-und-klar", name: "Laut und klar", visibleAs: ["Große Titel in Schwarz auf Gelb"], why: "Man soll es von der Straße lesen.", weight: "always", origin },
  ],
  fixed: {
    colors: [
      { id: "gelb", name: "Kioskgelb", hex: "#FFD400", cmyk: [0, 15, 100, 0], origin },
      { id: "schwarz", name: "Schwarz", hex: "#111111", origin },
      { id: "weiss", name: "Weiß", hex: "#FFFFFF", origin },
    ],
    fonts: [
      { family: "Archivo Black", role: "Titel", weights: [400], origin },
      { family: "Inter", role: "Fließtext", weights: [400], origin },
    ],
    logos: [],
  },
  color: {
    uses: [
      { color: "gelb", role: "Hauptfarbe", share: "dominant", uses: [{ as: "Fläche", weight: "mostly" }], origin },
      { color: "schwarz", role: "Schrift", share: "supporting", uses: [{ as: "Titel", weight: "always" }, { as: "Fläche", weight: "never" }], origin },
    ],
    pairings: [{ background: "gelb", foreground: "weiss", weight: "never", origin }],
  },
  title: {
    font: { family: "Archivo Black", weight: 400 },
    size: "Titel nimmt die halbe Plakatbreite",
    treatment: { pure: "always", onSurface: "sometimes", decoration: "never", shadow: "never", outline: "never", gradient: "never" },
    accent: { how: "ein Wort unterstrichen", weight: "sometimes" },
    setting: { case: "upper", leading: "tight", align: "left" },
    origin,
  },
  imageWorlds: [
    { id: "flash", name: "Blitzfoto", kind: "photo", weight: "always", look: "Direkter Blitz, harte Schatten.", when: ["immer"], never: ["Bokeh"], prompt: "direct flash snapshot", origin },
  ],
  voice: { address: "du", tone: ["direkt"], origin },
  media: [{ id: "print", status: "source", differences: ["3 mm Anschnitt"], origin }],
};

describe("Marken-Modell", () => {
  it("übergibt im MCP die Originalschrift und nur bestätigte Vorbilder einer veröffentlichten Marke", async () => {
    const ref = { id: "sorte", title: "Limo", medium: "print", src: "/api/assets/limo.jpg",
      why: "Markante Form", focus: ["product"], origin: { ...origin, method: "confirmed" } };
    const e = BrandEssenceSchema.parse({ ...sample, exemplars: [ref, { ...ref, id: "entwurf", src: "/api/assets/test.jpg", origin }] });
    e.fixed.fonts[0].family = e.title.font.family = "Kiosk Original";
    e.fixed.fonts[0].weights = [500];
    e.title.font.weight = 500;
    const store = createMemoryStore();
    await store.putProbe(DS_INDEX_ID, "index", { entries: [{ id: "ds-kiosk", name: e.name }] });
    await store.putProbe("ds-kiosk", "done", { kind: "ds-run", essence: e });
    const bytes = Buffer.from("test");
    await store.putAsset("limo.jpg", "image/jpeg", bytes);
    await store.putAsset("test.jpg", "image/jpeg", bytes);
    const catalog = publishedCatalog(store, new Map([["laden", "ds-kiosk"]]));
    const kit = await catalog.get("laden");
    expect(kit?.id).toBe("laden");
    expect(kit?.fonts.display).toEqual({ family: "Kiosk Original", weights: [500] });
    expect(kit?.essence).not.toContain("ersatzweise");
    expect(essenceToKit(e, "ds-kiosk").fonts.display.family).toBe("Inter Display");
    expect(kit?.examples.map(x => x.id)).toEqual(["sorte"]);
    expect(await catalog.reference!("laden", ref.src)).toEqual(bytes);
    expect(await catalog.reference!("laden", "/api/assets/test.jpg")).toBeNull();
  });

  it("liest eine gültige Marke und findet keine Querfehler", () => {
    const e = BrandEssenceSchema.parse(sample);
    expect(checkEssence(e)).toEqual([]);
    expect(essenceFacts(e).length).toBeGreaterThan(8);
  });

  it("erhält seltene Kombinationen und lässt ein ausdrückliches Nie vorgehen", () => {
    const e = BrandEssenceSchema.parse(sample);
    const pair = e.color.pairings[0];
    e.color.pairings.push({ ...pair, weight: "rarely" }, { ...pair, weight: "rarely", foreground: "schwarz" });
    const kit = essenceToKit(e, "ds-kiosk");
    expect(kit.pairings).toEqual([{ background: "kioskgelb", foreground: ["schwarz"] }]);
    expect(kit.essence).toContain("Schwarz auf Kioskgelb selten");
    expect(kit.essence).toContain("Weiß auf Kioskgelb nie");
    expect(kit.essence).not.toContain("Weiß auf Kioskgelb selten");
    expect(kit.essence).toContain(sample.principles[0].why);
  });

  it("lehnt ein Prinzip ohne sichtbare Entscheidung ab", () => {
    const bad = { ...sample, principles: [{ ...sample.principles[0], visibleAs: [] }] };
    expect(BrandEssenceSchema.safeParse(bad).success).toBe(false);
  });

  it("meldet Verweise auf unbekannte Farben", () => {
    const e = BrandEssenceSchema.parse({ ...sample, color: { ...sample.color, pairings: [{ background: "rot", foreground: "weiss", weight: "never", origin }] } });
    expect(checkEssence(e).join(" ")).toContain("rot");
  });

  it("gibt dem Bildmodell nur Stimmung und Bildwelt, keine Schrift- oder Farbwerte", () => {
    const e = BrandEssenceSchema.parse(sample);
    const slice = essenceSlice(e, { medium: "print", occasion: "Sommerfest" });
    expect(slice.forImage).toContain("direct flash snapshot");
    expect(slice.forImage).not.toContain("#FFD400");
    expect(slice.forImage).not.toContain("Archivo");
    expect(slice.setByLangvas.join(" ")).toContain("Archivo Black");
    expect(slice.checkAfter).toContain("Schwarz nie als Fläche");
    expect(slice.checkAfter).toContain("Weiß nie auf Kioskgelb");
  });
});
