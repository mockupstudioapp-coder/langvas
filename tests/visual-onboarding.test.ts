import { describe, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { Identities, inspectBrandSources, intakeInput } from "@/headless/identity";
import type { Visual } from "@/headless/visual-groups";
import { readParts } from "@/mcp/intake";

const first = { family:"Alpha", ground:"#881188" };
const second = { family:"Beta", ground:"#881188" };
function inspect(visuals:(Visual|undefined)[], paths:string[] = []) {
  return inspectBrandSources(intakeInput.parse({
    portfolio:[{id:"one",name:"Journal",brandId:"main"},{id:"two",name:"Club",brandId:"kids",parentId:"one"}],
    parts:visuals.map((visual,i) => ({ kind:"figma",source:"file",locator:String(i),visual,path:[paths[i] ?? ""] })),
  }),new Identities([]));
}

describe("Visuelle Vorauswahl", () => {
  it("findet mehrere Sprachen pro Produkt und eine gemeinsame über Produktgrenzen", () => {
    const out = inspect([first,second,first,second],["Journal","Journal","Club","Journal Kampagne"]);
    expect(out.visualGroups.groups.map(g => g.indices)).toEqual([[0,2],[1,3]]);
    expect(out.visualGroups.groups[0].flags).toEqual(expect.arrayContaining([
      "multiple-products","multiple-profiles","profile-has-other-styles","product-has-other-styles"]));
    expect(out.visualGroups.groups[1].flags).toContain("campaign-context");
    expect(out.groups).toEqual([{brandId:"main",indices:[0,1,3]},{brandId:"kids",indices:[2]}]);
    const anonymous = inspect([second,first,second,first]);
    expect(anonymous.visualGroups.groups.map(g => g.indices)).toEqual([[1,3],[0,2]]);
    expect(anonymous.review).toEqual([0,1,2,3]);
  });

  it("trennt fehlende Messungen, schwache Signale, Archiv und Fremdreferenzen", () => {
    const out = inspect([first,first,first,undefined,{ground:first.ground},{family:first.family}],
      ["Archiv","Moodboard","Entwurf"]);
    expect(out.excluded).toEqual([0,1,2]);
    expect(out.visualGroups).toMatchObject({groups:[],missing:[3],isolated:[4,5]});
  });

  it("verwechselt Akzente und Grundflächen nicht und verhindert Ähnlichkeitsketten", () => {
    expect(inspect([first,{family:first.family,accent:first.ground}]).visualGroups.groups).toHaveLength(0);
    const out = inspect([first,{...first,ground:"#aa1188"},{...first,ground:"#cc1188"}]);
    expect(out.visualGroups.groups[0].indices).toHaveLength(2);
    expect(out.visualGroups.isolated).toHaveLength(1);
  });

  it("zählt verbundene Vorlagen und Pixelkopien einmal", () => {
    const fingerprint = "a".repeat(64);
    const out = inspect([{...first,originId:"x"},{...first,fingerprint},{...first,fingerprint,originId:"x"}]);
    expect(out.visualGroups.groups[0]).toMatchObject({examples:1,flags:["possible-copies"]});
  });

  it("liest im lokalen Figma-Import nur sichtbare Texte und behält nicht gemessene Frames", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json({ document:{ type:"DOCUMENT", children:[
      {type:"CANVAS",id:"0",name:"Page",children:["1","2"].map(id => ({ type:"FRAME",id,name:id }))},
    ] }})).mockResolvedValueOnce(Response.json({ nodes:{ "2":null,"1":{ document:{ type:"FRAME", children:[
      { type:"TEXT",visible:false,style:{ fontFamily:"Hidden",fontSize:80 } },
      { type:"TEXT",style:{fontFamily:"Alpha",fontSize:50,letterSpacing:1,lineHeightPx:55} },
    ] } } } }));
    vi.stubEnv("LANGVAS_FIGMA_TOKEN","test");
    vi.stubGlobal("fetch",fetch);
    try {
      const parts = await readParts("https://www.figma.com/design/ABC/sample");
      expect(parts[0].visual).toMatchObject({family:"Alpha",trackingPct:2});
      expect(parts[1].needsPreview).toBe(true);
      expect(fetch.mock.calls[1][0]).toMatch(/^https:\/\/api\.figma\.com\/v1\/files\/ABC\/nodes\?/);
    } finally { vi.unstubAllEnvs(); vi.unstubAllGlobals(); }
  });

  it("vergleicht Bilddateien über Ordner hinweg und lässt Archiv und Symlinks aus", async () => {
    const dir = await mkdtemp(join(tmpdir(),"lv-source-"));
    try {
      await mkdir(join(dir,"Archive"));
      const image = sharp({create:{width:96,height:96,channels:3,background:"#881188"}})
        .composite([{input:{create:{width:96,height:48,channels:3,background:"white"}},top:0,left:0}]);
      await image.clone().png().toFile(join(dir,"a.png"));
      await image.clone().webp({lossless:true}).toFile(join(dir,"b.webp"));
      await image.clone().png().toFile(join(dir,"Archive","old.png"));
      await symlink(dir,join(dir,"alias"));
      await writeFile(join(dir,"native.ai"),"%!PS");
      const data = JSON.parse(execFileSync(process.execPath,["--import","tsx","scripts/brand-intake.ts",dir],
        { encoding:"utf8",env:{...process.env,LANGVAS_BRAND_MAP:""} }));
      const out = data.comparisons[0];
      expect(out.parts).toHaveLength(4);
      expect(out.excluded).toHaveLength(1);
      expect(out.visualGroups.missing).toHaveLength(1);
      expect(out.visualGroups.groups).toMatchObject([{sources:2,examples:1,evidence:["color","layout"]}]);
    } finally { await rm(dir,{recursive:true,force:true}); }
  },15000);
});
