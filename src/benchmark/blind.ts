import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { extname, join } from "node:path";
import sharp from "sharp";
import { loadBriefings, loadLocalBrand, loadManifest, neutralId, rng, shuffle } from "./catalog";
import { paths, readRuns } from "./run";
import { BENCHMARK_SCHEMA, criteria, type PairKey } from "./schema";

const SIDE = 1400;
const NEUTRAL = { r: 236, g: 236, b: 236, alpha: 1 };

/**
 * Bringt beide Entwürfe auf dieselbe Leinwand und entfernt alle Metadaten.
 * Gleiche Pixelmaße verhindern, dass Größe oder Format die Bedingung verraten.
 */
async function normalize(a: Buffer, b: Buffer) {
  const [ma, mb] = await Promise.all([sharp(a).metadata(), sharp(b).metadata()]);
  const fit = (w: number, h: number) => { const s = SIDE / Math.max(w, h); return [Math.round(w * s), Math.round(h * s)]; };
  const [wa, ha] = fit(ma.width!, ma.height!), [wb, hb] = fit(mb.width!, mb.height!);
  const W = Math.max(wa, wb), H = Math.max(ha, hb);
  const one = (img: Buffer, w: number, h: number) => sharp(img).resize(w, h, { fit: "fill" }).flatten({ background: NEUTRAL })
    .extend({ top: Math.floor((H - h) / 2), bottom: Math.ceil((H - h) / 2), left: Math.floor((W - w) / 2), right: Math.ceil((W - w) / 2), background: NEUTRAL })
    .png({ compressionLevel: 9 }).toBuffer();
  return Promise.all([one(a, wa, ha), one(b, wb, hb)]);
}

export interface PairOptions { out: string; round?: string; seed?: string; material?: string; dir?: string }

export async function createPairs(o: PairOptions) {
  const round = o.round ?? "runde-1";
  if (!/^[a-z0-9-]{1,40}$/.test(round)) throw Error("Rundenname nur aus a-z, 0-9 und Bindestrich.");
  const p = paths(o.out);
  const random = rng((o.seed ?? neutralId()) + "|" + round);
  const { latest } = await readRuns(o.out);
  const briefings = new Map((await loadBriefings(o.dir)).map(b => [b.id, b]));
  const brands = new Map((await loadManifest(o.dir)).map(b => [b.id, b]));
  const byBriefing = new Map<string, { ohne?: (typeof latest)[number]; mit?: (typeof latest)[number] }>();
  for (const r of latest) if (r.status === "ok" && r.output) byBriefing.set(r.briefingId, { ...byBriefing.get(r.briefingId), [r.condition]: r });

  const dir = join(p.blind, round);
  await rm(dir, { recursive: true, force: true });
  await mkdir(join(dir, "paare"), { recursive: true });
  await mkdir(p.secret, { recursive: true });
  const keys: PairKey[] = [];
  const items: { pairId: string; brand: string; medium: string; brief: string; details: string[] }[] = [];
  const incomplete: string[] = [];

  for (const briefingId of shuffle([...byBriefing.keys()].sort(), random)) {
    const pair = byBriefing.get(briefingId)!;
    if (!pair.ohne || !pair.mit) { incomplete.push(briefingId); continue; }
    const b = briefings.get(briefingId);
    if (!b) continue;
    const pairId = neutralId(random);
    const flip = random() < 0.5;
    const [first, second] = flip ? [pair.mit, pair.ohne] : [pair.ohne, pair.mit];
    const [A, B] = await normalize(await readFile(join(o.out, first.output!.file)), await readFile(join(o.out, second.output!.file)));
    await mkdir(join(dir, "paare", pairId), { recursive: true });
    await writeFile(join(dir, "paare", pairId, "A.png"), A);
    await writeFile(join(dir, "paare", pairId, "B.png"), B);
    keys.push({ pairId, briefingId, brandId: b.brandId, medium: b.medium, A: first.runId, B: second.runId, conditionA: first.condition, conditionB: second.condition });
    const r = b.request;
    items.push({
      pairId, brand: brands.get(b.brandId)?.name ?? b.brandId, medium: r.deliverable.medium ?? b.medium, brief: r.brief,
      details: [r.objective?.keyMessage && "Kernbotschaft: " + r.objective.keyMessage, r.audience?.who && "Zielgruppe: " + r.audience.who,
        r.content?.mandatory.length ? "Pflichtinhalte: " + r.content.mandatory.join(" · ") : null].filter(Boolean) as string[],
    });
  }

  // Zurückgelegte Referenzen nur für die Bewertenden, mit neutralen Namen.
  const refs: Record<string, string[]> = {};
  for (const brandId of new Set(keys.map(k => k.brandId))) {
    const local = await loadLocalBrand(o.material, brandId);
    if (!local.dir) continue;
    const files = local.files.holdout.filter(h => h.file);
    for (const [i, h] of files.entries()) {
      const target = join("referenzen", brandId, "r" + (i + 1) + extname(h.file!).toLowerCase());
      await mkdir(join(dir, "referenzen", brandId), { recursive: true });
      try { await copyFile(join(local.dir, "zurueckgelegt", h.file!), join(dir, target)); (refs[brands.get(brandId)?.name ?? brandId] ??= []).push(target); }
      catch { /* fehlende Datei: Bewertung ohne diese Referenz */ }
    }
  }

  await writeFile(join(p.secret, round + "-zuordnung.json"), JSON.stringify({ schema: BENCHMARK_SCHEMA, round, createdAt: new Date().toISOString(), pairs: keys, incomplete }, null, 2));
  const template = { schema: BENCHMARK_SCHEMA, round, rater: "", simulated: false, ratings: [] };
  await writeFile(join(dir, "bewertung-vorlage.json"), JSON.stringify(template, null, 2));
  await writeFile(join(dir, "index.html"), ratingPage(round, items, refs));
  return { round, pairs: keys.length, incomplete, dir };
}

export async function readKey(out: string, round: string) {
  return JSON.parse(await readFile(join(paths(out).secret, round + "-zuordnung.json"), "utf8")) as { round: string; pairs: PairKey[]; incomplete: string[] };
}

export async function listRounds(out: string) {
  return (await readdir(paths(out).secret).catch(() => [] as string[])).filter(f => f.endsWith("-zuordnung.json")).map(f => f.replace(/-zuordnung\.json$/, ""));
}

const escHtml = (s: string) => s.replace(/[<>&"']/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;" }[c]!));

/** Eigenständige Bewertungsseite. Enthält weder Bedingungen noch Lauf-IDs. */
export function ratingPage(round: string, items: { pairId: string; brand: string; medium: string; brief: string; details: string[] }[], refs: Record<string, string[]>) {
  const data = JSON.stringify({ schema: BENCHMARK_SCHEMA, round, criteria, items }).replace(/</g, "\\u003c");
  const refHtml = Object.entries(refs).map(([brand, files]) => `<details><summary>Referenzen ${escHtml(brand)}</summary><div class="refs">${files.map(f => `<img src="${escHtml(f)}" alt="">`).join("")}</div></details>`).join("");
  return `<!DOCTYPE html>
<html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Blindbewertung ${escHtml(round)}</title>
<style>
body{font:15px/1.45 system-ui,sans-serif;margin:0;background:#f4f5f7;color:#16181d}
header{position:sticky;top:0;background:#fff;border-bottom:1px solid #dde;padding:12px 24px;display:flex;gap:16px;align-items:center;z-index:2;flex-wrap:wrap}
main{max-width:1200px;margin:0 auto;padding:24px}
.pair{background:#fff;border:1px solid #dde;border-radius:10px;padding:20px;margin-bottom:28px}
.imgs{display:grid;grid-template-columns:1fr 1fr;gap:16px}.imgs figure{margin:0}.imgs img{width:100%;max-height:85vh;object-fit:contain;border:1px solid #ccd;background:#eee}
figcaption{font-weight:700;font-size:20px;margin:6px 0}
table{border-collapse:collapse;margin:12px 0}td,th{padding:4px 10px;text-align:left}select{font:inherit}
textarea{width:100%;min-height:56px;font:inherit}.done{color:#1a7f37}.todo{color:#b42318}
button{font:inherit;padding:8px 14px;border-radius:8px;border:1px solid #1f4fd1;background:#1f4fd1;color:#fff;cursor:pointer}
.refs{display:flex;gap:8px;flex-wrap:wrap}.refs img{height:160px}
.brief{color:#3a3f4b}
</style></head><body>
<header><strong>Blindbewertung</strong><label>Dein Kürzel <input id="rater" maxlength="40" required></label>
<span id="progress"></span><button id="save">Bewertung herunterladen</button></header>
<main>
<p>Bewerte jedes Paar für sich. 1 = schwach, 5 = sehr gut. Eigenständigkeit heißt: eigene Idee statt Kopie bekannter Entwürfe. Bei Gleichstand „gleich“ wählen. Die Reihenfolge A/B ist zufällig.</p>
${refHtml}
<div id="pairs"></div>
</main>
<script id="data" type="application/json">${data}</script>
<script>
const D=JSON.parse(document.getElementById("data").textContent);
const KEY="langvas-bench:"+D.round;
const state=JSON.parse(localStorage.getItem(KEY)||"{}");
const crit=Object.entries(D.criteria);
const el=(t,a={},...c)=>{const e=document.createElement(t);Object.assign(e,a);c.forEach(x=>e.append(x));return e};
function sel(id,side,c){const s=el("select");s.append(el("option",{value:"",textContent:"–"}));for(let i=1;i<=5;i++)s.append(el("option",{value:i,textContent:i}));
 s.value=state[id]?.[side]?.[c]??"";s.onchange=()=>{(state[id]??={});(state[id][side]??={})[c]=s.value?Number(s.value):undefined;persist()};return s}
const root=document.getElementById("pairs");
D.items.forEach((it,n)=>{
 const box=el("section",{className:"pair"});
 box.append(el("h2",{textContent:(n+1)+". "+it.brand+" · "+it.medium}),el("p",{className:"brief",textContent:it.brief}));
 it.details.forEach(d=>box.append(el("div",{className:"brief",textContent:d})));
 const imgs=el("div",{className:"imgs"});["A","B"].forEach(s=>imgs.append(el("figure",{},el("figcaption",{textContent:s}),el("img",{src:"paare/"+it.pairId+"/"+s+".png",alt:"Entwurf "+s,loading:"lazy"}))));
 box.append(imgs);
 const t=el("table");t.append(el("tr",{},el("th"),el("th",{textContent:"A"}),el("th",{textContent:"B"})));
 crit.forEach(([c,label])=>t.append(el("tr",{},el("td",{textContent:label}),el("td",{},sel(it.pairId,"A",c)),el("td",{},sel(it.pairId,"B",c)))));
 const pref=el("select");[["","Gesamt: bitte wählen"],["A","A ist besser"],["B","B ist besser"],["gleich","Gleichstand"]].forEach(([v,l])=>pref.append(el("option",{value:v,textContent:l})));
 pref.value=state[it.pairId]?.preference??"";pref.onchange=()=>{(state[it.pairId]??={}).preference=pref.value;persist()};
 t.append(el("tr",{},el("td",{textContent:"Gesamtpräferenz"}),el("td",{colSpan:2},pref)));
 box.append(t);
 const r=el("textarea",{placeholder:"Kurze Begründung (Pflicht)",maxLength:500,value:state[it.pairId]?.reason??""});
 r.oninput=()=>{(state[it.pairId]??={}).reason=r.value;persist()};box.append(r);
 const st=el("div",{id:"st-"+it.pairId});box.append(st);root.append(box);
});
const rater=document.getElementById("rater");rater.value=state.__rater||"";rater.oninput=()=>{state.__rater=rater.value;persist()};
function complete(id){const s=state[id];return s&&["A","B"].every(x=>crit.every(([c])=>s[x]?.[c]))&&s.preference&&(s.reason||"").trim().length>=3}
function persist(){localStorage.setItem(KEY,JSON.stringify(state));let d=0;D.items.forEach(it=>{const ok=complete(it.pairId);if(ok)d++;const s=document.getElementById("st-"+it.pairId);s.textContent=ok?"vollständig":"unvollständig";s.className=ok?"done":"todo"});
 document.getElementById("progress").textContent=d+" von "+D.items.length+" Paaren vollständig"}
persist();
document.getElementById("save").onclick=()=>{
 if(!rater.value.trim()){alert("Bitte Kürzel eintragen.");return}
 const ratings=D.items.filter(it=>complete(it.pairId)).map(it=>{const s=state[it.pairId];return{pairId:it.pairId,rater:rater.value.trim(),A:s.A,B:s.B,preference:s.preference,reason:s.reason.trim(),at:new Date().toISOString()}});
 const blob=new Blob([JSON.stringify({schema:D.schema,round:D.round,rater:rater.value.trim(),simulated:false,ratings},null,2)],{type:"application/json"});
 const a=el("a",{href:URL.createObjectURL(blob),download:"bewertung-"+D.round+"-"+rater.value.trim().replace(/[^\\w-]/g,"")+".json"});document.body.append(a);a.click();a.remove();
};
</script></body></html>`;
}
