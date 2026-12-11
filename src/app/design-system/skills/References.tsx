"use client";

import { useState } from "react";
import type { BrandKit } from "@/contract/brand-kit";
import { aspects, media, mediumSchema, selectionSchema, selectionsSchema, type Candidate, type Medium, type Selection } from "@/contract/exemplars";
import { selectDirection } from "@/design-system/direction";
import { candidates, currentSelections } from "@/design-system/extract/exemplars";
import type { DsRun } from "@/design-system/extract/run";
import { directionProfile } from "@/design-system/extract/to-kit";
import s from "./references.module.css";

type Props = {
  sources: Candidate[];
  initial: Selection[];
  profile: BrandKit["directionProfile"];
  run?: { id: string; updatedAt: string };
  onPending?: (pending: boolean) => void;
};

export function RunReferences({ run, onPending }: { run: DsRun; onPending: (p: boolean) => void }) {
  if (!run.essence) return null;
  const sources = candidates(run);
  if (!sources.length) return <p>Für Vorbilder brauchst du mindestens ein Bild aus der Website oder einem Upload.</p>;
  return <References key={run.id} run={run} sources={sources} initial={currentSelections(run)} profile={directionProfile(run.essence)} onPending={onPending} />;
}

const trials: { label: string; medium: Medium; brief: string }[] = [
  { label: "Am Regal", medium: "print", brief: "Neue Sorte am Regal im Supermarkt. Auch aus drei Metern erkennbar." },
  { label: "Sommerfest", medium: "print", brief: "Einladung zum Sommerfest mit Musik im Hinterhof." },
  { label: "Story", medium: "social", brief: "Eine Story mit den neuen Öffnungszeiten." },
];

function same(a: Selection[], b: Selection[]) {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function References({ sources, initial, profile, run, onPending }: Props) {
  const [selected, setSelected] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [revision, setRevision] = useState(run?.updatedAt);
  const [active, setActive] = useState(sources[0]);
  const [status, setStatus] = useState("");
  const [saving, setSaving] = useState(false);
  const [medium, setMedium] = useState(trials[0].medium);
  const [brief, setBrief] = useState(trials[0].brief);
  const current = selected.find(x => x.id === active.id);
  const dirty = !same(selected, saved);
  const valid = selectionsSchema.safeParse(selected);
  const complete = selected.flatMap(x => {
    const source = sources.find(c => c.id === x.id);
    const item = selectionSchema.safeParse(x);
    return source && item.success ? [{ ...source, ...item.data }] : [];
  });
  const result = selectDirection(profile, complete, medium, brief);

  function change(items: Selection[]) {
    setSelected(items);
    setStatus("");
    onPending?.(!same(items, saved));
  }

  function edit(patch: Partial<Selection>) {
    change(selected.map(x => x.id === active.id ? { ...x, ...patch } : x));
  }

  async function save() {
    if (!run || !valid.success || saving) return;
    setSaving(true);
    try {
      const response = await fetch("/api/ds/runs/" + run.id + "/exemplars", {
        method: "PUT", headers: { "content-type": "application/json" },
        body: JSON.stringify({ updatedAt: revision, selections: valid.data }),
      });
      const reply = await response.json();
      if (!response.ok) throw Error(reply.error ?? "Speichern fehlgeschlagen.");
      setRevision(reply.updatedAt);
      setSelected(valid.data);
      setSaved(valid.data);
      onPending?.(false);
      setStatus("Vorbilder gespeichert");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Speichern fehlgeschlagen.");
    } finally { setSaving(false); }
  }

  function reset() {
    change(saved);
    setActive(sources[0]);
    setBrief(trials[0].brief);
    setMedium(trials[0].medium);
  }

  return <div className={s.grid}>
    <fieldset className={s.panel} disabled={saving} aria-label="Vorbilder auswählen">
      <div className={s.row}>
        <h2>Vorbilder</h2>
        <span>{complete.length} von {sources.length} ausgewählt</span>
      </div>
      <div className={s.gallery}>
        {sources.map(c => {
          const picked = selected.find(x => x.id === c.id);
          const badge = !picked ? "" : selectionSchema.safeParse(picked).success ? "✓" : "!";
          return <button key={c.id} type="button" className={s.tile} aria-pressed={active.id === c.id}
            onClick={() => setActive(c)} title={c.title}>
            <img src={c.src} alt="" loading="lazy" />
            <strong>{c.title}</strong>
            <small>{!picked ? "Quelle" : badge === "!" ? "Unvollständig" : "Vorbild"}</small>
            {badge && <b aria-hidden>{badge}</b>}
          </button>;
        })}
      </div>
      <div className={s.row}>
        <h3>{active.title}</h3>
        <button type="button" className={current ? s.link : s.primary} disabled={!current && selected.length >= 24}
          onClick={() => change(current ? selected.filter(x => x.id !== active.id) :
            [...selected, { id: active.id, medium: "any", scope: "", why: "", focus: [] }])}>
          {current ? "Als Vorbild entfernen" : "Als Vorbild auswählen"}
        </button>
      </div>
      {current ? <>
        <div className={s.label}>Was darf die Art Direction übernehmen?</div>
        <div className={s.chips}>{(Object.keys(aspects) as Selection["focus"]).map(key => {
          const on = current.focus.includes(key);
          return <button key={key} type="button" aria-pressed={on}
            onClick={() => edit({ focus: on ? current.focus.filter(a => a !== key) : [...current.focus, key] })}>
            {aspects[key]}
          </button>;
        })}</div>
        <label>Warum passt das zur Marke?
          <textarea maxLength={320} rows={3} value={current.why} onChange={e => edit({ why: e.target.value })} placeholder="Was soll bei einem neuen Motiv erkennbar bleiben?" />
        </label>
        <div className={s.fields}>
          <label>Gilt für
            <select value={current.medium} onChange={e => edit({ medium: mediumSchema.parse(e.target.value) })}>
              {mediumSchema.options.map(k => <option key={k} value={k}>{media[k]}</option>)}
            </select>
          </label>
          <label>Stichwort im Briefing
            <input maxLength={64} value={current.scope} placeholder="Optional, z. B. Retail" onChange={e => edit({ scope: e.target.value })} />
          </label>
        </div>
        <p>Leer lassen für alle Anlässe. Für Retail zählt z. B. auch „Regal“.</p>
      </> : <p>Dieses Bild bleibt im Archiv. Es dient der Art Direction erst nach deiner Auswahl als Vorbild.</p>}
      {run && <p>Passende Vorbilder werden bei der Generierung mit deiner Begründung an die Modelle für Planung und Bewertung geschickt.</p>}
      <div className={s.actions}>
        <span role="status">{!valid.success ? "Wähle für jedes Vorbild ein Merkmal und ergänze das Warum." : status || (!run ? "Demo · Änderungen bleiben auf dieser Seite." : dirty ? "Ungespeicherte Änderungen" : "")}</span>
        <button type="button" className={s.link} onClick={reset}>{run ? "Zurücksetzen" : "Demo zurücksetzen"}</button>
        {run && <button type="button" className={s.primary} disabled={!valid.success || !dirty} onClick={save}>{saving ? "Speichert …" : "Vorbilder speichern"}</button>}
      </div>
    </fieldset>
    <section className={s.panel}>
      <div className={s.row}><h2>Briefing testen</h2><span className={s.live}>Ohne Generierung</span></div>
      <div className={s.chips}>{trials.map(t => <button key={t.label} type="button"
        aria-pressed={medium === t.medium && brief === t.brief} onClick={() => { setMedium(t.medium); setBrief(t.brief); }}>
        {t.label}
      </button>)}</div>
      <label>Zielmedium
        <select value={medium} onChange={e => setMedium(e.target.value as Medium)}>
          {mediumSchema.options.filter(k => k !== "any").map(k => <option key={k} value={k}>{media[k]}</option>)}
        </select>
      </label>
      <label>Briefing
        <textarea value={brief} rows={3} maxLength={2000} onChange={e => setBrief(e.target.value)} />
      </label>
      <div className={s.output} aria-live="polite">
        <div className={s.row}><h3>Für die Art Direction</h3><span>{result.exemplars.length} von {complete.length} {result.exemplars.length === 3 ? "übernommen" : "passend"}</span></div>
        {!result.exemplars.length && <p>Kein passendes Vorbild. Die Marke und dein Briefing geben die Richtung vor.</p>}
        {result.exemplars.map(e => <article key={e.id}>
          <img src={e.src} alt={e.title} />
          <div><b>{e.focus.map(a => aspects[a]).join(" · ")}</b>
            <p>{e.why}</p>
            <small>{[e.title, media[e.medium], e.scope].filter(Boolean).join(" · ")}</small></div>
        </article>)}
        <div className={s.hints}>
          {result.style && <b>{result.style}</b>}
          {result.guidance.slice(0, 3).map((g, i) => <p key={i}>{g}</p>)}
          {result.guidance.length > 3 && <details><summary>Weitere Hinweise</summary>{result.guidance.slice(3).map((g, i) => <p key={i}>{g}</p>)}</details>}
        </div>
      </div>
    </section>
  </div>;
}
