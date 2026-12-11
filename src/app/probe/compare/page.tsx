"use client";
import Link from "next/link";
import { useState } from "react";
import { z } from "zod";
import styles from "./compare.module.css";

const entry = z.object({
  label:z.enum(["A","B","C"]), model:z.string(), artMs:z.number(), totalMs:z.number(),
  artUsd:z.number().nullable(), imageUsd:z.number().nullable(),
});
const report = z.object({ briefing:z.string(), report:z.array(entry).length(3) });

const fixtures = ["#18433b","#432277","#13213b"].map((color,i)=>{
  const ink = ["#f5f8c5","#f3abdc","#ffb046"][i];
  const art = '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="840">'+
    '<rect width="600" height="840" fill="'+color+'"/>'+
    '<g transform="translate('+[290,460,200][i]+' '+[415,570,230][i]+')" fill="'+ink+'">'+
    Array.from({length:16},(_,n)=>'<ellipse rx="35" ry="'+[240,330,200][i]+'" transform="rotate('+n*11.25+') translate(0 -38)"/>').join("")+
    '<circle r="82" fill="'+color+'"/></g>'+
    '<g fill="white" font-family="Arial,sans-serif" font-weight="bold"><text x="30" y="'+[108,240,600][i]+'" font-size="106" letter-spacing="-6">Nordlicht</text>'+
    '<text x="34" y="790" font-size="25">WINTERMARKT   /   12. DEZEMBER</text></g></svg>';
  return { label:"ABC"[i], model:"Testmotiv "+(i+1), src:"data:image/svg+xml,"+encodeURIComponent(art),
    artMs:0,totalMs:0,artUsd:null as number|null,imageUsd:null as number|null };
});
type Card = typeof fixtures[number];
function cost(value:number|null) { return value===null ? "k. A." : "$"+value.toFixed(3); }

export default function Compare() {
  const [cards, setCards] = useState<Card[]>(fixtures);
  const [brief, setBrief] = useState("Plakat für den Nordlicht-Wintermarkt am 12. Dezember.");
  const [winner, choose] = useState("");
  const [reveal, show] = useState(false);
  const [error,setError] = useState("");
  const [loading,setLoading] = useState(false);
  const reset = ()=>{choose("");show(false);};
  async function load(files:File[]) {
    setLoading(true);
    setError("");
    try {
      const file = files.find(f=>f.name==="aufloesung.json");
      if (!file || file.size>2000000) throw Error();
      const data = report.parse(JSON.parse(await file.text()));
      const next = await Promise.all(["A","B","C"].map(async label=>{
        const item = data.report.find(r=>r.label===label);
        const image = files.find(f=>f.name===label+".png");
        if (!item || !image || image.type!=="image/png" || image.size>25000000) throw Error();
        const src = await new Promise<string>((resolve,reject)=>{
          const reader = new FileReader();
          reader.onerror = reject;
          reader.onload = ()=>resolve(String(reader.result));
          reader.readAsDataURL(image);
        });
        const preview = new Image();
        preview.src = src;
        await preview.decode();
        return {...item,src};
      }));
      setBrief(data.briefing);
      setCards(next);
      reset();
    } catch {setError("Bitte einen vollständigen Lauf mit A.png, B.png, C.png und aufloesung.json auswählen.");}
    finally {setLoading(false);}
  }
  return <main className={styles.main}>
    <Link href="/probe">← Werkstatt</Link>
    <h1>Art Direction vergleichen</h1>
    <p>{cards===fixtures ? "Demo mit drei vorbereiteten Motiven. Keine Modellergebnisse." : "Lokaler Vergleich · Die Zuordnung wird nach der Wahl sichtbar."}</p>
    <label>Ergebnisse laden <input type="file" accept=".json,.png" disabled={loading} multiple onChange={e=>{
      if(e.target.files?.length) void load(Array.from(e.target.files));
      e.target.value="";
    }}/></label>
    <p>A.png, B.png, C.png und aufloesung.json zusammen auswählen. Die Dateien bleiben im Browser.</p>
    {error && <p role="alert">{error}</p>}
    <h2>{brief}</h2>
    <p>Welcher Entwurf passt zur Marke, hat die klarste Hierarchie und lässt sich gut umsetzen?</p>
    <div className={styles.grid}>{cards.map(c=><section key={c.label}>
      <button aria-pressed={winner===c.label} disabled={reveal} onClick={()=>choose(c.label)}>
        <img src={c.src} alt={"Entwurf "+c.label}/>
        <strong>{c.label} {winner===c.label && "· Favorit"}</strong>
      </button>
      {reveal && <><h3>{c.model}</h3>{cards!==fixtures && <p>Planung {(c.artMs/1000).toFixed(1)} s · {cost(c.artUsd)}<br/>Bild {cost(c.imageUsd)} · Gesamtzeit {(c.totalMs/1000).toFixed(1)} s</p>}</>}
    </section>)}</div>
    <button className="lv-btn-primary" disabled={!winner || loading} onClick={reveal ? reset : ()=>show(true)}>{reveal ? "Wahl zurücksetzen" : "Zuordnung auflösen"}</button>
  </main>;
}
