import { afterEach, describe, expect, it, vi } from "vitest";
import { inspectSources, sourceInput } from "@/headless/sources";
import { analyzeGrammar, grammarInput } from "@/headless/grammar";
import { fileKey, readFigmaIndex } from "@/mcp/figma";

const lookup = (pages: unknown) => inspectSources(sourceInput.parse({ pages }));
const guide = { id: "g", name: "Brand guide", frames: [{ id: "typo", name: "Type" }] };
const catalog = [
  guide, { id: "web", name: "Website", frames: [
    { id: "a", name: "Live storefront" }, { id: "b", name: "Live product" },
    { id: "c", name: "Final", sections: ["Archive"] }, { id: "d", name: "Draft v8" },
    { id: "e", name: "Live", sections: ["Archive"] }, { id: "x", name: "v9" },
  ] },
  { id: "r", name: "--- Research ---" }, { id: "p", name: "Other", frames: [{ id: "z", name: "Current" }] },
];
const headline = { context: "Web", role: "Headline", family: "Test Serif", style: "Heavy", frameWidth: 1000,
  fontSize: 64, boxWidth: 700, leadingPct: 96, trackingPct: -1, color: "#aabbcc" };
const measurement = (frameId: string, extra = {}) => ({ ...headline, layerId: "text-" + frameId, frameId, ...extra });
const analyze = (observations: unknown[], options = {}) => analyzeGrammar(grammarInput.parse({ pages: catalog, observations, ...options }));

describe("Herkunft vor Häufigkeit", () => {
  it("vererbt Abschnitte nur bis zum nächsten Trenner und bevorzugt niemals Versionsnummern", () => {
    const rows = lookup([
      { id: "1", name: "--- Archive ---" }, { id: "2", name: "Final" },
      { id: "3", name: "--- Product ---" }, { id: "4", name: "V9 (Entwurf)" },
      { id: "5", name: "V2 (current)" }, { id: "6", name: "V12 2028 FINAL" },
      { id: "7", name: "Final · Old CI" }, { id: "8", name: "Brandguide 01" },
    ]);
    expect(rows.pages.map(p => p.bucket)).toEqual(["divider", "legacy", "divider", "draft", "current", "unknown", "legacy", "guide"]);
  });

  it("trägt keine Altstände, Fremdmarken oder Entwürfe in Messbereiche ein", () => {
    const r = analyze(["a", "c", "d", "e", "z"].map(id => measurement(id)));
    expect(r.profiles).toHaveLength(1);
    expect(r.profiles[0].independentSources).toBe(1);
    expect(r.excluded.map(x => x.reason)).toEqual(["legacy", "draft", "conflict", "external"]);
  });

  it("behält unbeschriftete, kontextspezifische und aktuelle Layouts separat", () => {
    const pages = [...catalog, { id: "page2", name: "--- Partnerships ---" }, { id: "page", name: "Collabs", frames: [{ id: "partner", name: "Approved" }] }];
    const r = analyze(["a","x","partner"].map(id => measurement(id)), { pages });
    expect(r.profiles.map(p => p.bucket)).toEqual(["current","unknown","contextual"]);
    expect(r.profiles.every(p => p.needsReview)).toBe(true);
  });

  it("zählt Instanzen und inhaltliche Kopien je Rolle nur einmal", () => {
    const observations = [measurement("a", { layerId: "I90:1;15:8" }), measurement("b", { layerId: "I91:1;15:8" })];
    const p = analyze(observations, { candidate: headline }).profiles[0];
    expect([p.instances, p.independentSources]).toEqual([2, 1]);
    expect(p.ranges.every(r => r.position === undefined)).toBe(true);
    const pages = [{ id: "q", name: "Q", frames: ["a","b"].map(id => ({ id, name: "Copy", fingerprint: "a".repeat(64) })) }];
    expect(lookup(pages).possibleCopies).toEqual([["a", "b"]]);
    expect(analyze([measurement("a"), measurement("b")], { pages }).profiles[0].independentSources).toBe(1);
  });

  it("trennt sechs Vorlageninstanzen von einem weiteren Entwurf mit gleichem Stil", () => {
    const frames = Array.from({ length: 7 }, (_, i) => ({ id: String(i), name: "Mail" }));
    const pages = [{ id: "q", name: "Campaign", frames }];
    const samples = frames.map(({ id }, i) => measurement(id, {
      layerId: i < 6 ? `I90:${i};15:8` : "99:1", fontSize: i === 1 ? 80 : 64,
    }));
    const p = analyze(samples, { pages, candidate: headline }).profiles[0];
    expect([p.instances, p.independentSources]).toEqual([7, 2]);
    expect(p.ranges.find(x => x.metric === "fontSizePct")?.position).toBeUndefined();
    expect(p.ranges.find(x => x.metric === "trackingPct")?.position).toBe("within");
  });

  it("verwechselt Ersatzschrift, gemessenen Stil und belegte Vorgabe nicht", () => {
    const base = { frameId: "typo", role: "Headline", evidence: "Use Original, Test Serif is a stand-in." };
    const r = analyze([measurement("a"), measurement("b", { family: "New" })], {
      declarations: [{ ...base, layerId: "t1", family: "Original", kind: "intended" },
        { ...base, layerId: "t2", family: "Test Serif", kind: "stand-in" }],
    });
    expect(r.profiles[0].samples.map(o => o.status)).toEqual(["stand-in", "unresolved"]);
    expect(r.profiles[0].guidance[0].family).toBe("Original");
    expect(r.profiles[0].needsReview).toBe(true);
  });

  it("misst Rollen und Proportionen statt die größte Zahl als Titel zu behandeln", () => {
    const samples = [measurement("a"), measurement("b", { frameWidth: 500, boxWidth: 400, fontSize: 32, leadingPct: undefined }),
      measurement("a", { layerId: "price", role: "Preis", fontSize: 110 }),
      measurement("b", { layerId: "tablet", context: "Tablet", fontSize: 100 })];
    const r = analyze(samples, { candidate: { ...headline, boxWidth: 200, fontSize: 24 } });
    expect(r.profiles).toHaveLength(3);
    const [box, size, , leading] = r.profiles[0].ranges;
    expect(box).toMatchObject({ position: "below", observed: { min: 70, max: 80 }, value: 20 });
    expect(size.observed).toEqual({ min: 6.4, max: 6.4, measured: 2 });
    expect(leading.distinct?.measured).toBe(1);
    expect(leading.position).toBeUndefined();
    expect(r.profiles[1].ranges[0].value).toBeUndefined();
  });

  it("lehnt fehlende Herkunft, doppelte Ebenen und widersprüchliche Frame-IDs ab", () => {
    expect(() => analyze([measurement("none")])).toThrow("Beleg");
    expect(() => analyze([measurement("a"), measurement("a")])).toThrow("mehrfach");
    expect(() => lookup([guide,guide])).toThrow("eindeutig");
  });
});

describe("Figma-Dateiimport", () => {
  afterEach(() => vi.unstubAllGlobals());
  const url = "https://www.figma.com/design/ABC123/name?node-id=2-1";
  it("liest ein vollständiges Verzeichnis bis Tiefe 3 über den festgelegten Host", async () => {
    const fetcher = vi.fn().mockResolvedValue(Response.json({ version: "3", lastModified: "2026-02-01",
      document: { type: "DOCUMENT", children: [
        { type: "CANVAS", id: "1:2", name: "Product", children: [
          { type: "SECTION", name: "Old CI", children: [{ id: "2:3", type: "FRAME", name: "Final" }] },
          { type: "FRAME", name: "Current", id: "2:4", visible: false },
        ] },
      ] } }));
    vi.stubGlobal("fetch", fetcher);
    const index = await readFigmaIndex(url, "test-secret");
    expect(index.pages[0].frames.map(x => x.bucket)).toEqual(["legacy"]);
    expect(index.file.key).toBe("ABC123");
    expect(JSON.stringify(index)).not.toContain("test-secret");
    expect(fetcher).toHaveBeenCalledWith("https://api.figma.com/v1/files/ABC123?depth=3", expect.objectContaining({redirect:"error"}));
  });
  it("gibt bei gesperrten Dateien weder Token noch Antworttext zurück", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("private", { status: 403 })));
    await expect(readFigmaIndex(url, "test-secret")).rejects.toThrow(/^Figma-Datei nicht lesbar \(HTTP 403\)\.$/);
  });
  it("trennt Branch- und Datei-Links und verweigert Fremdhosts", async () => {
    expect(fileKey("https://figma.com/design/ABC123/branch/def1/design")).toBe("def1");
    const stub = vi.fn();
    vi.stubGlobal("fetch", stub);
    await expect(readFigmaIndex("https://figma.com.example/design/a","test")).rejects.toThrow();
    expect(stub).not.toHaveBeenCalled();
  });
});
