import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { beforeEach, afterEach, describe, it, expect, vi } from "vitest";
import { localCore } from "@/mcp/local";
import { serveMcp } from "@/mcp/http";
import { composeDirection } from "@/direction/compose";
import { proposeFromDiscovery, proposeLearning } from "@/headless/learning";
import { assignment } from "@/headless/memory";
import { planVisual, visualSpec } from "@/headless/visual";

let root:string;
const agent = "a".repeat(36), reviewer = "b".repeat(36);
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(),"lv-learning-"));
  vi.stubEnv("LANGVAS_BRAND_MAP",JSON.stringify([
    {id:"journal",name:"Journal",brandId:"kiosk"},
    {id:"radio",name:"Funkhaus",brandId:"kiosk"},
    {id:"foreign",name:"Anderes",brandId:"nordlicht"},
  ]));
});
afterEach(async () => { vi.unstubAllEnvs(); await rm(root,{recursive:true,force:true}); });

const call = async (name:string, args:object, token=agent) => {
  const core = await localCore(root);
  const request = new Request("https://example.org/api/mcp",{
    method:"POST",headers:{"content-type":"application/json",accept:"application/json, text/event-stream",authorization:"Bearer "+token},
    body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/call",params:{name,arguments:args}}),
  });
  const result = await (await serveMcp(request,{agent,reviewer},()=>({core}))).json();
  return result.result;
};
const meaning = {role:"accent",significance:"signature",strength:"option",origin:"person",reason:"Zeigt den einzigen aktiven Knopf."};
const visual = {family:"Archivo Black",ground:"#203CEB",accent:"#D9FF4F"};
const part = {source:"Guide",locator:"4",kind:"pdf",productId:"journal",visual,meanings:[meaning]};
const input = {brandId:"kiosk",version:"1",scope:{level:"brand",productId:"journal"},source:"Guide",locator:"4",role:"accent",
  parts:[part,{...part,locator:"5",visual:{...visual,accent:"#FFF8E2"},meanings:[]}]};
const propose = async (options:object={}) => call("propose_brand_learning",{...input,save:true,...options});
const review = (id:string,action="approve",token=reviewer) =>
  call("confirm_learning",{brandId:"kiosk",id,action,reason:"Geprüft"},token);
const direct = async (brief="Neues Journal",medium="Newsletter",overrides:object={}) =>
  composeDirection(await localCore(root),{brandId:"kiosk",brief,deliverable:{medium},...overrides});

describe("Vom belegten Merkmal zur nächsten Creative Direction",() => {
  it("prüft die Vorschau, speichert nur den Befund und berücksichtigt erst die separate Freigabe",async () => {
    const preview = (await call("propose_brand_learning",input)).structuredContent;
    expect(preview).toMatchObject({saved:false,preview:{learning:{frequency:{observed:1,measured:2}}}});
    expect((await direct()).memory.revision).toBe(0);
    const {entry} = (await propose()).structuredContent;
    expect(entry.status).toBe("pending");
    expect(entry).not.toHaveProperty("parts");
    expect((await propose()).structuredContent.duplicate).toBe(true);
    expect((await review(entry.id,"approve",agent)).isError).toBe(true);
    expect((await direct()).memory.applied).toEqual([]);
    expect((await review(entry.id)).structuredContent.entry.status).toBe("approved");
    const result = await direct("Neues Journal","Messestand",{mode:"explore",explore:{dimensions:["color"]}});
    expect(result.memory.applied).toEqual([entry.id]);
    expect(result.decisions.find(d=>d.id==="m-"+entry.id)).toMatchObject({
      strength:"option",significance:"signature",rationale:meaning.reason,transfer:"local",
      learning:{role:"accent",value:"#D9FF4F",source:"Guide",locator:"4",origin:"person"},
    });
    expect((await direct("Funkhaus")).memory.applied).toEqual([]);
    expect((await direct("Funkhaus und Journal")).memory.applied).toEqual([]);
    expect((await direct("Neue Ausgabe")).memory.applied).toEqual([]);
    const core = await localCore(root);
    const poster = (brief:string) => core.direct(assignment.parse({brandId:"kiosk",brief,application:"Event"}));
    expect((await poster("Journal")).direction.artDirection.learnings).toHaveLength(1);
    expect((await poster("Funkhaus")).direction.artDirection.learnings).toHaveLength(0);
    await review(entry.id,"revoke");
    expect((await direct()).memory.applied).toEqual([]);
    expect((await direct()).memory.revision).toBe(3);
  });

  it("ändert die Bildvorschau ohne private Quellen oder Begründungen an das Modell zu geben",async () => {
    const core = await localCore(root);
    const request = visualSpec.parse({assignment:{brandId:"kiosk",application:"Event",brief:"Journal"},
      scene:"Licht im Fenster",layer:"background"});
    const preview = async () => (await planVisual(core,request,"preview")).preview;
    const before = await preview();
    const {entry} = (await propose()).structuredContent;
    expect((await preview()).jobId).toBe(before.jobId);
    await review(entry.id);
    const applied = await preview();
    expect(applied.jobId).not.toBe(before.jobId);
    expect(applied.settings.prompt).toContain("Akzentfarbe #D9FF4F");
    expect(applied.settings.prompt).not.toContain(meaning.reason);
    expect(applied.settings.prompt).not.toContain(part.source);
    await review(entry.id,"revoke");
    expect((await preview()).jobId).toBe(before.jobId);
  });

  it("trennt normales Designfeedback ebenfalls nach Produkt und verhindert fremde Profilbindungen",async () => {
    const data = {brandId:"kiosk",designId:"a",version:"1",aspect:"composition",scope:input.scope,
      proposal:"Aufmacher über die ganze Breite",observation:"Eine Zeile",why:"Schneller erfassbar"};
    const {entry} = (await call("record_feedback",data)).structuredContent;
    await review(entry.id);
    expect((await direct("Journal")).memory.applied).toEqual([entry.id]);
    expect((await direct("Funkhaus")).memory.applied).toEqual([]);
    expect((await call("record_feedback",{...data,scope:{level:"brand",productId:"foreign"}})).isError).toBe(true);
    expect((await call("record_feedback",{...data,learning:{...meaning}})).isError).toBe(true);
  });

  it("grenzt nach Kampagne, Medium, Produkt und Einsatzort ein",async () => {
    const scope = {...input.scope,level:"campaign",campaign:"Herbst",application:"Launch",medium:"E-Mail"};
    const {entry} = (await propose({scope,parts:[{...part,campaign:"Herbst"}]})).structuredContent;
    await review(entry.id);
    const context = {application:"Launch",campaign:"Herbst"};
    expect((await direct("Journal","Newsletter",{context})).memory.applied).toEqual([entry.id]);
    expect((await direct("Journal","Plakat",{context})).memory.applied).toEqual([]);
    expect((await direct("Funkhaus","Newsletter",{context})).memory.applied).toEqual([]);
    for (const change of [{application:"Event"},{campaign:"Winter"}])
      expect((await direct("Journal","Newsletter",{context:{...context,...change}})).memory.applied).toEqual([]);
  });

  it("ersetzt atomar, verweigert konkurrierende Korrekturen und stellt nach Widerruf die Vorgängerversion wieder her",async () => {
    const first = (await propose()).structuredContent.entry;
    await review(first.id);
    const revision = {parts:[{...part,meanings:[{...meaning,significance:"supporting",strength:"lean"}]}]};
    const invalid = (await propose({...revision,version:"2"})).structuredContent.entry;
    expect((await review(invalid.id)).isError).toBe(true);
    await review(invalid.id,"reject");
    const newer = (await propose({...revision,version:"3",supersedes:first.id})).structuredContent.entry;
    const stale = (await propose({...revision,version:"4",supersedes:first.id})).structuredContent.entry;
    expect((await direct()).memory.applied).toEqual([first.id]);
    await review(newer.id);
    expect((await direct()).memory.applied).toEqual([newer.id]);
    expect((await review(stale.id)).isError).toBe(true);
    expect((await review(first.id,"revoke")).isError).toBe(true);
    const history = (await call("get_brand_memory",{brandId:"kiosk"})).structuredContent;
    expect(history.items.find((e:{id:string})=>e.id===first.id).replacedBy).toBe(newer.id);
    await review(newer.id,"revoke");
    expect((await direct()).memory.applied).toEqual([first.id]);
  });

  it("blockiert ungeklärte, ausgeschlossene, widersprüchliche und fremde Belege",async () => {
    const core = await localCore(root);
    for (const patch of [
      {path:["Archiv"]},{needsPreview:true},{meanings:[]},{campaign:"Frühling"},{productId:"foreign"},
      {visual:{...visual,accent:"#AA0000"}},{meanings:[meaning,{...meaning,significance:"core"}]},
    ]) {
      const parsed = proposeLearning.parse({...input,save:true,parts:[{...part,...patch}]});
      await expect(proposeFromDiscovery(core,parsed)).rejects.toThrow();
    }
    expect((await propose({scope:{level:"brand"}})).isError).toBe(true);
    expect((await propose({status:"approved"})).isError).toBe(true);
    expect((await core.memory.load("kiosk")).revision).toBe(0);
  });
});
