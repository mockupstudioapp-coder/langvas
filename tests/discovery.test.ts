import { describe, expect, it } from "vitest";
import { Identities, inspectBrandSources, intakeInput } from "@/headless/identity";

const portfolio = [
  { id:"studio",name:"Studio",brandId:"base" },
  { id:"paper",name:"Journal",brandId:"base",parentId:"studio" },
  { id:"show",name:"Kinderclub",brandId:"kids",parentId:"studio" },
];
const inspect = (parts:unknown[]) => inspectBrandSources(intakeInput.parse({ parts,portfolio }),new Identities([]));
const signature = { role:"accent",significance:"signature",strength:"option",origin:"person",reason:"Nur der Knopf leuchtet." };
const visual = { family:"Alpha",ground:"#224488",accent:"#aaff22" };
const part = (source:string,productId="studio") => ({ source,kind:"figma",locator:"1",productId,visual });
const red = { ...visual,accent:"#ff2233" };

describe("Brand Discovery",() => {
  it("trennt Bedeutung, Verbindlichkeit und gemessene Häufigkeit, auch bei einem seltenen Akzent",() => {
    const out = inspect([{...part("1"),meanings:[signature]}, {...part("2"),visual:red},
      {...part("3"),visual:red},{...part("4"),visual:{family:"Alpha",ground:visual.ground}}]);
    const findings = out.discovery.scopes[0].findings;
    expect(findings.find(f => f.value === visual.accent)).toMatchObject({
      frequency:{observed:1,measured:3},significance:"signature",strength:"option",status:"declared",
      evidence:[{index:0,reason:signature.reason}],
    });
    expect(findings.find(f => f.value === red.accent)?.significance).toBeUndefined();
    expect(findings.find(f => f.role === "family")?.strength).toBeUndefined();
  });

  it("vererbt eine Aussage weder an Geschwister noch an eine zweite Kampagne",() => {
    const out = inspect([{...part("1"),campaign:"Winter",meanings:[signature]}, {...part("2"),campaign:"Sommer"},
      part("3","paper"),part("4","show"),{...part("5"),path:["Archiv"],meanings:[signature]}]);
    expect(out.visualGroups.groups).toHaveLength(1);
    expect(out.discovery.scopes).toHaveLength(4);
    expect(out.discovery.scopes.flatMap(s => s.findings.filter(f => f.significance).map(() => s.campaign))).toEqual(["Winter"]);
    expect(out.discovery.questions[0].kind).toBe("shared-style");
    expect(out.excluded).toEqual([4]);
  });

  it("stellt konkurrierende Belege zurück und zählt Kopien nur einmal",() => {
    const out = inspect([{...part("1"),meanings:[signature]}, {...part("1"),locator:"2",
      meanings:[{...signature,origin:"guideline",significance:"supporting",reason:"Optionaler Schmuck."}]}]);
    const accent = out.discovery.scopes[0].findings.find(f => f.role === "accent")!;
    expect(accent).toMatchObject({status:"conflict",frequency:{observed:1,measured:1}});
    expect(accent.significance).toBeUndefined();
    expect(accent.strength).toBeUndefined();
    expect(out.discovery.questions[0].kind).toBe("conflict");
  });

  it("fragt nach abweichenden Stilen, ohne ein neues Profil anzulegen",() => {
    const parts = ["Alpha","Beta","Delta","Gamma"].flatMap(family => [1,2].map(n => ({
      ...part(family+n), visual:{...visual,family},
    })));
    const out = inspect(parts);
    expect(out.groups).toHaveLength(1);
    expect(out.discovery.questions).toHaveLength(3);
    expect(out.discovery.questions[0]).toMatchObject({kind:"different-styles",indices:[0,2,4,6]});
    expect(out.discovery.questions[0].question).toContain("Studio");
    expect(out.discovery.deferred).toHaveLength(2);
  });

  it("wertet mehrere Namen auf einem Motiv nicht als gemeinsame Designsprache",() => {
    const out = inspect(["1","2"].map(n => ({...part(n),productId:undefined,text:"Journal und Kinderclub"})));
    expect(out.discovery.questions.map(q => q.kind)).toEqual(["ambiguous"]);
    expect(out.review).toEqual([0,1]);
  });

  it("behält isolierte Belege am Motiv und lehnt Aussagen ohne Messung ab",() => {
    const out = inspect([{...part("1"),meanings:[signature]}]);
    expect(out.discovery.isolated[0].findings.some(f => f.significance === "signature")).toBe(true);
    expect(out.discovery.scopes).toEqual([]);
    expect(() => inspect([{...part("2"),visual:{family:"Alpha"},meanings:[signature]}])).toThrow("Messwert");
  });
});
