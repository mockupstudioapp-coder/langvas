import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { studyInput, synthesize, target } from "@/headless/synthesis";
import { localStudies } from "@/mcp/studies";

const brandId = "studio";
const pages = [
  { id: "p", name: "Campaign", frames: ["a","b","c","d"].map(id => ({ id, name: "Card" })) },
  { id: "h", name: "Archive", frames: [{ id: "x", name: "Old" }] },
  { id: "g", name: "Brand guide", frames: [{ id: "guide", name: "Type" }] },
];
const job = target.parse({ brandId, application: "Mail", brief: "Neue Serie", intent: "range" });
const typography = {
  observations: ["a","b","c","x"].map(id => ({ frameId: id, layerId: "type-"+id, context: id === "c" ? "Sale" : "Mail",
    role: "Headline", family: "Backup", style: "Heavy", trackingPct: id === "c" ? 9 : 1,
    leadingPct: id === "x" ? 200 : 96, frameWidth: 700, fontSize: 64, boxWidth: 320 })),
  declarations: [
    { frameId: "guide", layerId: "g1", role: "Headline", family: "Original", kind: "intended", evidence: "Use Original." },
    { frameId: "guide", layerId: "g2", role: "Headline", family: "Backup", kind: "stand-in", evidence: "Temporary only." },
  ],
};
const layout = (frameId: string, reverse = false) => ({
  frameId, context: "Catalog", width: 100, height: 100,
  layers: ["A","A","B"].map((variant,i) => ({ layerId: frameId+i, variant, role: "box",
    x: (reverse ? [0,60,55] : [0,10,60])[i], y: 0, width: 30, height: 40, fill: "#332211" })),
});
const composition = { layouts: [layout("a"),layout("b"),layout("x", true)] };
const raw = { brandId, pages, composition, typography };
const study = studyInput.parse(raw);

describe("Belegte Richtung vor der Freigabe", () => {
  it("verbindet die vorgesehene Schrift mit gemessenen Abständen und trennt andere Kontexte", () => {
    const r = synthesize(study, job);
    expect(r.direction).toContain("Original");
    expect(r.direction).not.toContain("Backup");
    expect(r.direction).toContain("96 %");
    expect(r.direction).not.toContain("9 %");
    expect(r.findings.some(f => f.reason.includes("Ersatzschrift"))).toBe(true);
    expect(r.excluded.typography.map(x => x.layerId)).toEqual(["type-x"]);
    expect(r.excluded.composition.map(x => x.frameId)).toEqual(["x"]);
    expect(r.sources.map(s => s.frameId).sort()).toEqual(["a","b","guide"]);
  });

  it("überträgt nur die Anordnung bei explizitem Vergleich und variiert mit dem Briefingziel", () => {
    const bridge = { ...job, borrowStructureFrom: "Catalog" };
    const r = synthesize(study, bridge);
    expect(r.findings[0]).toMatchObject({ status: "transfer", aspect: "composition", sources: 2 });
    expect(r.direction).toContain("Varianten räumlich trennen");
    expect(r.direction).not.toContain("#332211");
    expect(synthesize(study, { ...bridge, intent: "quantity" }).direction).toContain("Menge");
    expect(synthesize(study, { ...bridge, intent: "action" }).findings.some(f => f.status === "transfer")).toBe(false);
    expect(synthesize(study, bridge, ["product","typography"]).direction).toBeNull();
    expect(synthesize(study, { ...job, application: "Retail" }).direction).not.toContain("96 %");
  });

  it("zählt geteilte Komponenten, Kopien und Gegenbelege konservativ", () => {
    const bridge = { ...job, borrowStructureFrom: "Catalog" };
    const clone = structuredClone(study);
    for (const l of clone.composition!.layouts) l.layers[0].originId = "master";
    expect(synthesize(clone, bridge).findings.some(f => f.status === "transfer")).toBe(false);
    const copy = structuredClone(study);
    for (const f of copy.pages[0].frames) f.fingerprint = "a".repeat(64);
    expect(synthesize(copy, bridge).findings.some(f => f.status === "transfer")).toBe(false);
    const conflict = studyInput.parse({ ...raw, composition: { layouts: [layout("a"),layout("b"),layout("c",true)] } });
    const output = synthesize(conflict, { ...job, application: "Catalog" });
    expect(output.findings.find(f => f.aspect === "composition")?.status).toBe("conflict");
    expect(output.direction).not.toContain("staffeln");
  });

  it("lässt widersprüchliche Schriften offen und blockiert die Übernahme ungeklärter Quellen", () => {
    const conflict = structuredClone(study);
    conflict.typography!.declarations[1].kind = "intended";
    conflict.pages[0].name = "Undated";
    const r = synthesize(conflict, job);
    expect(r.findings[0].status).toBe("conflict");
    expect(r.direction).toBeNull();
    expect(() => synthesize(study, { ...job, brandId: "other" })).toThrow("Marken");
    expect(() => synthesize(studyInput.parse({ brandId, pages }), job)).toThrow("fehlen");
  });

  it("übernimmt keine isolierte Farbe aus einem Paar und zählt die Unterlage mit", () => {
    const layouts = ["a","b"].map((frameId,i) => ({ frameId, width: 100, height: 100, context: "Mail", layers: [
      { layerId: "bg"+i, x:0, y:0, width:100, height:100, role:"button", fill:"#000000", originId:"shared" },
      { layerId: "fg"+i, x:5, y:5, width:50, height:25, role:"label", fill:"#ffaa00", on:"bg"+i },
    ] }));
    const r = synthesize(studyInput.parse({ brandId, pages, composition: { layouts } }), job);
    expect(r.colorPairs[0].options[0]).toMatchObject({ fill:"#FFAA00", surface:"#000000", sources:1 });
    expect(r.findings[0].status).toBe("example");
    expect(r.direction).toBeNull();
  });

  it("findet eine Studie in einem neuen Speicher wieder und erkennt falsche Marken oder veränderte Dateien", async () => {
    const home = await mkdtemp(join(tmpdir(),"ls-study-"));
    try {
      const first = await localStudies(home).save(study);
      const next = localStudies(home);
      expect((await next.save(study)).created).toBe(false);
      expect(await next.list(brandId)).toEqual([first.studyId]);
      expect(await next.get(brandId, first.studyId)).toEqual(study);
      await expect(next.get("unknown", first.studyId)).rejects.toThrow("fehlt");
      await writeFile(join(home, "studies", brandId, first.studyId+".json"), JSON.stringify({ ...study, fileKey:"changed" }));
      await expect(next.get(brandId, first.studyId)).rejects.toThrow("verändert");
    } finally { await rm(home,{recursive:true,force:true}); }
  });
});
