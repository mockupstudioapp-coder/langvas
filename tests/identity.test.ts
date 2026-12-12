import { mkdtemp, rm, readFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { visualQueue } from "@/headless/visual-queue";
import { localVisualStore } from "@/headless/local-journal";
import { describe, expect, it, vi } from "vitest";
import { Identities, inspectBrandSources, intakeInput, portfolio } from "@/headless/identity";
import { localCore } from "@/mcp/local";
import { readParts, documentParts } from "@/mcp/intake";
import { planVisual, visualSpec } from "@/headless/visual";

const products = [
  { id: "org", name: "Kiosk am Eck", brandId: "kiosk" },
  { id: "mag", name: "Stadtzeitung", parentId: "org", brandId: "kiosk" },
  { id: "radio", name: "Hafen Radio", parentId: "org", brandId: "nordlicht", aliases: ["Hafenfunk"] },
  { id: "club", name: "Musikclub", parentId: "radio", brandId: "nordlicht" },
  { id: "events", name: "Sommerbühne", parentId: "org" },
];
const ids = new Identities(portfolio.parse(products));

describe("Produktstruktur und visuelle Identität", () => {
  it("erlaubt gemeinsame, eigene und offene Profile über mehrere Ebenen", () => {
    expect(ids.resolve("Stadtzeitung").brandId).toBe("kiosk");
    expect(ids.resolve("Kiosk am Eck / Hafen-Radio").brandId).toBe("nordlicht");
    expect(ids.resolve("HAFENFUNK · Musikclub").productIds).toEqual(["club"]);
    expect(ids.resolve("Kiosk am Eck / Sommerbühne")).toMatchObject({ status: "unassigned", brandId: undefined });
    expect(ids.resolve("Sommerbühnenprogramm").status).toBe("unmatched");
    expect(ids.resolve("Stadtzeitung mit Hafenfunk").status).toBe("ambiguous");
    expect(ids.resolve("Stadtzeitung mit Hafenfunk", "mag").brandId).toBe("kiosk");
  });
  it("verwirft Zyklen, unbekannte Produkte, verwaiste Produkte und doppelte IDs", () => {
    expect(() => new Identities(portfolio.parse([{...products[0], parentId:"org"}]))).toThrow();
    expect(() => new Identities(portfolio.parse(products.slice(1)))).toThrow();
    expect(() => new Identities(portfolio.parse([...products, products[0]]))).toThrow();
    expect(() => ids.resolve("Brief","missing")).toThrow();
  });
  it("verteilt Teile derselben Datei und hält Altstände und ungeklärte Quellen zurück", () => {
    const input = intakeInput.parse({ parts:[
      { source:"Guide.pdf", kind:"pdf", locator:"1", text:"Kiosk am Eck" },
      { source:"Guide.pdf", kind:"pdf", locator:"2", text:"Hafenfunk" },
      { source:"Site", kind:"website", locator:"K1", path:["Stadtzeitung"] },
      { source:"Art.ai", kind:"illustrator", locator:"1", path:["Hafen Radio"], needsPreview:true },
      { source:"Design", kind:"figma", locator:"3:1", path:["Hafen Radio","Archive"] },
      { source:"Site", kind:"website", locator:"K2", text:"Hafenfunk und Stadtzeitung" },
      { source:"Design", kind:"figma", locator:"3:2", path:["Sommerbühne"] },
    ] });
    const output = inspectBrandSources(input, ids);
    expect(output.groups).toEqual([{brandId:"kiosk",indices:[0,2]},{brandId:"nordlicht",indices:[1]}]);
    expect(output.review).toEqual([3,5,6]);
    expect(output.excluded).toEqual([4]);
    expect(() => inspectBrandSources({parts:[input.parts[0],input.parts[0]]}, ids)).toThrow();
  });
  it("prüft die Sprache vor Planung, Feedbackabruf und bezahlter Übermittlung", async () => {
    vi.stubEnv("LANGVAS_BRAND_MAP",JSON.stringify(products));
    try {
      const core = await localCore();
      const request = visualSpec.parse({ assignment: { brandId:"kiosk", brief:"Für Hafenfunk", application:"Print" },
        scene:"Heller Himmel", layer:"background" });
      const load = vi.spyOn(core.memory,"load");
      await expect(planVisual(core,request,"fal")).rejects.toThrow("Designprofil");
      expect(load).not.toHaveBeenCalled();
      const ok = await planVisual(core,{...request, assignment:{...request.assignment,brandId:"nordlicht"}},"preview");
      expect(ok.preview.creativeMode).toBe("on-brand");
      expect(load).toHaveBeenCalledWith("nordlicht");
      expect(load).not.toHaveBeenCalledWith("kiosk");
      await expect(planVisual(core,{...request,assignment:{...request.assignment,brief:"Sommerbühne"}},"preview")).rejects.toThrow("offen");
    } finally { vi.unstubAllEnvs(); }
  });
  it("bindet einen automatisch erkannten Bildauftrag bis zur Abholung an sein Profil", async () => {
    const home = await mkdtemp(join(tmpdir(),"lv-routing-"));
    vi.stubEnv("LANGVAS_BRAND_MAP",JSON.stringify(products));
    try {
      const core = await localCore(home);
      const request = visualSpec.parse({ assignment: { brief:"Für Hafenfunk", application:"Print" },
        scene:"Heller Himmel", layer:"background" });
      const { preview } = await planVisual(core,request,"mock");
      expect(preview.request.assignment.brandId).toBe("nordlicht");
      expect(request.assignment.brandId).toBeUndefined();
      const queue = visualQueue(localVisualStore(home),{LANGVAS_MCP_VISUALS:"mock"})!;
      const { jobId } = preview;
      const replay = JSON.parse(JSON.stringify(preview.request));
      const result = await queue.submit(core,{request:replay,jobId,allowPaid:false});
      expect((await queue.submit(core,{request,jobId,allowPaid:false})).status).toBe("pending");
      expect(result.brandId).toBe("nordlicht");
      await expect(queue.get(core,{jobId})).rejects.toThrow("nicht gefunden");
      expect((await queue.get(core,{jobId,brandId:"nordlicht"})).status).toBe("ready");
    } finally { vi.unstubAllEnvs(); await rm(home,{recursive:true,force:true}); }
  });
  it("liest PDF-Text, prüft die PDF-Ansicht und kennzeichnet bildbasierte und native Dateien", async () => {
    const bytes = await readFile("tests/fixtures/briefing.pdf");
    const pdf = await readParts("tests/fixtures/briefing.pdf");
    const view = await documentParts("art.ai",bytes);
    expect(pdf[0].text).toContain("Weihnachtsmarkt");
    expect(view[0]).toMatchObject({ kind:"illustrator",text:pdf[0].text,needsPreview:false });
    expect((await readParts("tests/fixtures/scan.pdf"))[0].needsPreview).toBe(true);
    expect((await documentParts("art.ai",Buffer.from("%!PS")))[0].needsPreview).toBe(true);
  });
  it("behält echte Figma-Pfade mit Trennern aus dem Verzeichnis bei", async () => {
    vi.stubEnv("LANGVAS_FIGMA_TOKEN","test");
    vi.stubGlobal("fetch",vi.fn().mockResolvedValue(Response.json({document:{type:"DOCUMENT",children:[
      { id:"1",type:"CANVAS",name:"--- Archiv ---" },
      { id:"2",type:"CANVAS",name:"Hafenfunk",children:[{ id:"3",type:"FRAME",name:"Sendung" }] },
    ]}})));
    try {
      const parts = await readParts("https://www.figma.com/design/A1/demo");
      expect(inspectBrandSources(intakeInput.parse({ parts }), ids).excluded).toEqual([0]);
    } finally { vi.unstubAllEnvs(); vi.unstubAllGlobals(); }
  });
});
