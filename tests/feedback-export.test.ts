import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { reviewDrafts } from "@/benchmark/feedback";
import { paths } from "@/benchmark/run";
import { BENCHMARK_SCHEMA } from "@/benchmark/schema";

it("übergibt nur belegte menschliche Urteile ohne Zuordnung oder Namen und prüft die ursprünglichen Läufe",async () => {
  const out = await mkdtemp(join(tmpdir(),"lv-export-"));
  try {
    const p = paths(out), round = "runde-1", pairId = "abcd1234";
    await Promise.all([p.secret,p.ratings,join(out,"protokoll")].map(d=>mkdir(d)));
    const ref = {briefingId:"k-01",brandId:"kiosk",medium:"Plakat"};
    const pair = {...ref,pairId,A:"secretA",B:"secretB",conditionA:"mit",conditionB:"ohne"};
    await writeFile(join(p.secret,round+"-zuordnung.json"),JSON.stringify({round,pairs:[pair]}));
    const common = {...ref,executor:{name:"extern"},status:"ok",output:{file:"bild.png"}};
    const reviewContext = {application:"Retail",medium:"Plakat",productId:"journal"};
    const a = {...common,runId:pair.A,condition:"mit",direction:{scope:"marke",reviewContext}};
    const b = {...common,runId:pair.B,condition:"ohne"};
    const log = (...runs:object[]) => writeFile(p.log,runs.map(r=>JSON.stringify(r)).join("\n"));
    await log(a,b,{...a,runId:"später",direction:{scope:"nur-medium"}});
    const points = {markentreue:3,qualitaet:5,eigenstaendigkeit:4,medium:2};
    const vote = {pairId,rater:"Privat",A:points,B:points,preference:"gleich",reason:"Beide sind gut."};
    const file = {schema:BENCHMARK_SCHEMA,round,rater:vote.rater,ratings:[vote,vote]};
    await writeFile(join(p.ratings,"a.json"),JSON.stringify(file));
    await writeFile(join(p.ratings,"sim.json"),JSON.stringify({...file,simulated:true}));
    const result = await reviewDrafts(out,round);
    expect(result.skipped.simulated).toBe(2);
    expect(result.drafts).toHaveLength(1);
    expect(result.drafts[0]).toMatchObject({scope:{...reviewContext,campaign:"bench/k-01"},
      evidence:{tie:true,variants:[{verdict:"unrated",scores:{brandFit:3,designQuality:5}},{verdict:"unrated"}]}});
    expect(JSON.stringify(result)).not.toMatch(/Privat|secretA|secretB|conditionA/);
    for (const bad of [{executor:{name:"mock"}},{direction:{scope:"nur-medium"}},{brandId:"andere"},
      {productLanguage:"kids",direction:{scope:"marke",reviewContext:{medium:"Plakat"}}}]) {
      await log({...a,...bad},b);
      expect((await reviewDrafts(out,round)).drafts).toEqual([]);
    }
  } finally { await rm(out,{recursive:true,force:true}); }
});
