"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import styles from "./lab.module.css";

import { decode, render, type Part } from "./analysis";
import type { ObjectRole } from "@/contract/object-info";

import { summarizeComposition, type Composition } from "@/design-system/extract/composition";

const labels = { background:"Hintergrund", product:"Produkt", subject:"Motiv", type:"Schrift", decoration:"Dekoration", unknown:"Unbestimmt" };
const art = [
  '<rect width="720" height="900" fill="#ff572a"/>',
  '<circle cx="360" cy="485" r="301" fill="#ffdb97"/>',
  '<g fill="#19183e" transform="rotate(-23 360 480)">' +
    Array.from({length: 10}, (_, i) => '<ellipse cx="360" cy="490" rx="' + (270-i*25) + '" ry="267" stroke="#19183e" stroke-width="9" fill="none"/>').join("") + '</g>',
  '<g font-family="Arial,sans-serif" font-weight="bold" fill="#19183e"><text x="30" y="130" font-size="140" letter-spacing="-10">ORBIT</text><text x="38" y="855" font-size="26">KLANGFEST       /       BERLIN       +       18.06</text></g>',
];
const svg = (content: string) => "data:image/svg+xml;charset=utf-8," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="720" height="900">' + content + '</svg>');
const layer = (src:string, i:number):Part => ({src, x:0, y:0, visible:true, role:i ? "unknown" : "background"});
function download(href:string, name:string) {
  const a = document.createElement("a");
  a.href = href;
  a.download = name;
  a.click();
}
function read(file:File):Promise<string> {
  return new Promise((resolve,reject)=>{
    const reader = new FileReader();
    reader.onload = ()=>resolve(String(reader.result));
    reader.onerror = ()=>reject(Error("Lesefehler"));
    reader.readAsDataURL(file);
  });
}
const demo = art.map((a,i) => ({...layer(svg(a),i),role:(["background","decoration","subject","type"] as const)[i]})) as Part[];
const names = ["Grundfläche", "Kreis", "Orbit", "Schrift"];
const original = svg(art.join(""));

async function checkImages(urls: string[]) {
  const images = await Promise.all(urls.map(async src => {
    const img = new Image();
    img.src = src;
    await img.decode();
    return img;
  }));
  const { naturalWidth:w, naturalHeight:h } = images[0];
  if (images.some(i => i.naturalWidth !== w || i.naturalHeight !== h)) throw Error("Ebenen haben unterschiedliche Maße.");
  return w / h;
}

export default function Lab({live}: { live:boolean }) {
  const [layers, setLayers] = useState(demo);
  const [source, setSource] = useState(original);
  const [ratio, setRatio] = useState(0.8);
  const [active, select] = useState(2);
  const [info, setInfo] = useState("Demo · vorgefertigte Ebenen");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [count, setCount] = useState(4);
  const [ticket, setTicket] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const drag = useRef<{x:number;y:number} | null>(null);
  const selected = layers[active];
  const [samples, setSamples] = useState<Composition[]>([]);
  const summary = summarizeComposition(samples);
  const [origin, setOrigin] = useState<"demo"|"import"|"fal">("demo");
  const [images, setImages] = useState<HTMLImageElement[]>([]);
  const [analysis, setAnalysis] = useState<ReturnType<ReturnType<typeof render>["analyze"]>>();
  const sources = useRef<string[]>([]);
  useEffect(()=>{
    let cancelled = false;
    const urls = layers.map(l=>l.src);
    const changed = urls.length !== sources.current.length || urls.some((u,i)=>u!==sources.current[i]);
    async function calculate() {
      const loaded = changed ? await Promise.all(urls.map(decode)) : images;
      if (cancelled) return;
      if (changed) {
        sources.current = urls;
        setImages(loaded);
      }
      setAnalysis(render(layers,loaded,256).analyze(origin));
    }
    setAnalysis(undefined);
    const timer = setTimeout(()=>calculate().catch(()=>setError("Pixelzugriff nicht möglich. Bitte PNGs lokal einlesen.")),100);
    return ()=>{cancelled=true;clearTimeout(timer);};
  },[layers,origin,images]);

  async function loadLocal(files:File[]) {
    setError("");
    setBusy(true);
    try {
      if (files.length<3 || files.length>6 || files.some(f=>f.type!=="image/png" || f.size>8000000))
        throw Error("Bitte 3 bis 6 PNGs mit je maximal 8 MB auswählen.");
      const urls = await Promise.all(files.sort((a,b)=>a.name.localeCompare(b.name, "de",{numeric:true})).map(read));
      const aspect = await checkImages(urls);
      const parts = urls.map(layer);
      const loaded = await Promise.all(urls.map(decode));
      const preview = render(parts,loaded,1600).png();
      if (source.startsWith("blob:")) URL.revokeObjectURL(source);
      setSource(preview);
      setOrigin("import");
      setLayers(parts);
      setTicket("");
      setRatio(aspect);
      setInfo("Lokaler PNG-Stapel");
      select(1);
    } catch (e) {setError(e instanceof Error ? e.message : "Dateifehler");}
    finally {setBusy(false);}
  }
  function exportReport() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(analysis)],{type:"application/json"}));
    download(url,"ebenen.json");
    setTimeout(()=>URL.revokeObjectURL(url),10000);
  }
  function update(i:number, patch:Partial<ReturnType<typeof layer>>) {
    setLayers(prev => prev.map((l,j) => i === j ? {...l,...patch} : l));
  }
  async function run() {
    const input = file.current?.files?.[0];
    if (!input) return setError("Bitte zuerst ein Bild auswählen.");
    if (input.size > 4000000) return setError("Maximal 4 MB pro Bild.");
    setBusy(true);
    setError("");
    let pending = ticket;
    const url = URL.createObjectURL(input);
    try {
      await checkImages([url]);
      for (;;) {
        const body = new FormData();
        if (pending) body.set("ticket",pending);
        else {
          body.set("image",input);
          body.set("count",String(count));
        }
        const res = await fetch("/api/probe/layers",{method:"POST",body});
        const data = await res.json();
        if (!res.ok) throw Error(data.error);
        if (data.ticket) {
          pending = data.ticket;
          setTicket(pending);
          continue;
        }
        const aspect = await checkImages(data.urls);
        if (source.startsWith("blob:")) URL.revokeObjectURL(source);
        setSource(url);
        setOrigin("fal");
        setRatio(aspect);
        setLayers(data.urls.map(layer));
        select(1);
        setInfo("FAL · " + Math.round(data.ms/1000) + " s · " + (data.cost == null ? "Kosten unbekannt" : "$" + data.cost.toFixed(3)));
        setTicket("");
        break;
      }
    } catch (e) {
      URL.revokeObjectURL(url);
      setError(e instanceof Error ? e.message : "Fehler beim Laden");
    } finally { setBusy(false); }
  }
  return <main className={styles.lab}>
    <Link href="/probe">← Werkstatt</Link>
    <h1>Ebenen testen</h1>
    <div className={styles.bar}>
      <label>Eigene Ebenen <input type="file" multiple accept="image/png" disabled={busy} onChange={e=>{
        if(e.target.files?.length) void loadLocal(Array.from(e.target.files));
        e.target.value="";
      }}/></label>
      <span>3–6 gleich große PNGs, nach Dateiname sortiert. 01 = Hintergrund. Bleibt im Browser.</span>
    </div>
    <div className={styles.bar}>
      {live ? <>
        <input aria-label="Originalbild" type="file" accept="image/png,image/jpeg,image/webp" disabled={busy} ref={file} onChange={()=>{setTicket("");setError("");}}/>
        <select aria-label="Ebenenanzahl" disabled={busy || !!ticket} value={count} onChange={e=>setCount(+e.target.value)}>
          {[3,4,5,6].map(n=><option key={n} value={n}>{n} Ebenen</option>)}
        </select>
        <button className="lv-btn-primary" disabled={busy} onClick={run}>{busy ? "Zerlegung läuft …" : ticket ? "Weiter abfragen" : "Kostenpflichtig über FAL zerlegen"}</button>
        {ticket && !busy && <button className="lv-btn" onClick={()=>setTicket("")}>Auftrag verwerfen</button>}
      </> : "Live-Zerlegung ist deaktiviert."}
    </div>
    {error && <p role="alert">{error}</p>}
    <div className={styles.grid}>
      <section><h2>{origin==="import" ? "Ausgangsstapel" : "Original"}</h2><div className={styles.mat}><img className={styles.original} src={source} alt="Originalmotiv"/></div></section>
      <section><h2>Rekonstruktion</h2><div className={styles.mat}>
        <div className={styles.stage} style={{aspectRatio:ratio, width:"min(100%, "+ (ratio*62)+"vh)"}}
          onPointerDown={e=>{
            if (!selected.visible || active===0) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current={x:e.clientX-selected.x*e.currentTarget.clientWidth/100,y:e.clientY-selected.y*e.currentTarget.clientHeight/100};
          }}
          onLostPointerCapture={()=>drag.current=null}
          onPointerMove={e=>{
            if (!drag.current) return;
            const clamp=(n:number)=>Math.max(-100,Math.min(100,Math.round(n)));
            update(active,{x:clamp((e.clientX-drag.current.x)*100/e.currentTarget.clientWidth),y:clamp((e.clientY-drag.current.y)*100/e.currentTarget.clientHeight)});
          }}>
          {layers.map((l,i)=><img key={i} alt="" draggable={false} src={l.src} hidden={!l.visible} style={{transform:"translate("+l.x+"%,"+l.y+"%)"}}/>)}
        </div>
      </div></section>
      <aside><h2>{layers.length} Ebenen</h2><p>{info}</p>
        {layers.map((l,i)=><div key={i} className={styles.row} data-selected={active===i}>
          <input type="checkbox" aria-label={"Ebene "+i+" sichtbar"} checked={l.visible} onChange={()=>update(i,{visible:!l.visible})}/>
          <button onClick={()=>select(i)} aria-pressed={i===active}><img src={l.src} alt=""/>{source===original ? names[i] : i ? "Ebene "+i : "Hintergrund"}</button>
        </div>).reverse()}
        <p>{!active ? "Der Hintergrund ist fixiert." : "Ziehe die gewählte Ebene im rechten Motiv oder passe ihre Position an."}</p>
        {(["x","y"] as const).map(axis=><label key={axis}>{axis.toUpperCase()} <input type="range" min="-100" max="100" disabled={!active || !selected.visible} value={selected[axis]} onChange={e=>update(active,{[axis]:+e.target.value})}/> {selected[axis]} %</label>)}
        <button className="lv-btn" onClick={()=>setLayers(layers.map(l=>({...l,x:0,y:0,visible:true})))}>Positionen und Sichtbarkeit zurücksetzen</button>
        {active>0 && <label>Rolle <select value={selected.role} onChange={e=>update(active,{role:e.target.value as ObjectRole})}>
          {Object.entries(labels).filter(([role])=>role!=="background").map(([role,label])=><option key={role} value={role}>{label}</option>)}
        </select></label>}
      </aside>
    </div>
    <section className={styles.stats}>
      <h2>Komposition</h2>
      <p>Geschätzter Flächenanteil pro eingeblendeter Ebene vor Verdeckung. Überlappungen beziehen sich auf die gesamte Seite.</p>
      {analysis && <>
        <div className={styles.cards}>{analysis.measurements.objects.map(o=><div key={o.id}>
          {analysis.layers.find(l=>l.id===o.id)?.name} · {labels[o.role]}<strong>{(o.coverage*100).toFixed(1)} %</strong>
        </div>)}</div>
        <p>{analysis.measurements.overlaps.map(pair=>{
          const name = (id:string)=>analysis.layers.find(l=>l.id===id)?.name;
          return name(pair.front)+" vor "+name(pair.back)+" · "+(pair.coverage*100).toFixed(1)+" %";
        }).join("  /  ") || "Keine Überlappungen"}</p>
        <div className={styles.bar}>
          <button className="lv-btn-primary" onClick={()=>download(render(layers,images,4096).png(),"komposition.png")}>PNG speichern</button>
          <button className="lv-btn" onClick={()=>setSamples([...samples,analysis.measurements])}>Als Beispiel aufnehmen</button>
          <button className="lv-btn" onClick={exportReport}>Ebenen und Messwerte als JSON</button>
        </div>
      </>}
    </section>
    {samples.length>0 && <section className={styles.stats}>
      <h2>Muster aus {summary.samples} Beispielen</h2>
      <p>{summary.productOverType===null ? "Für den Vergleich brauchen wir sichtbare Ebenen mit den Rollen Produkt und Schrift." :
        "Produkt überlappt Schrift von vorne in "+Math.round(summary.productOverType*100)+" % der "+summary.eligible+" auswertbaren Beispiele."}</p>
      <p>Jede Aufnahme zählt einmal. Diese Auswahl bleibt nur bis zum Neuladen erhalten.</p>
      <button className="lv-btn" onClick={()=>setSamples(samples.slice(0,-1))}>Letztes Beispiel entfernen</button>
      <button className="lv-btn" onClick={()=>download("data:application/json,"+encodeURIComponent(JSON.stringify({samples,summary})),"kompositionsanalyse.json")}>Analyse speichern</button>
    </section>}
  </main>;
}
