"use client";

import { useEffect, useRef, useState } from "react";
import { ACCEPT } from "@/design-space/briefing/extract-config";
import type { BriefingDocument } from "@/design-space/briefing/sources";
import { Icon } from "@/design-space/editor/icons";
import type { Job } from "@/pipeline/types";
import { JobView } from "./JobView";

export const JOB_KEY = (id: string) => `langvas:job:${id}`;
const ACTIVE_KEY = "langvas:active-job";

interface Example { id: string; title: string; text: string; kit: string; formats: string[] | null }

export function BriefingFlow({ kits, examples }: { kits: { id: string; name: string; isDesignSystem: boolean }[]; examples: Example[] }) {
  const [briefing, setBriefing] = useState(examples[0]?.text ?? "");
  const [kitId, setKitId] = useState("nordlicht");
  const [formats, setFormats] = useState<string[] | null>(null);
  const [job, setJob] = useState<Job | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [doc, setDoc] = useState<(BriefingDocument & { chars: number }) | null>(null);
  const [docState, setDocState] = useState<{ busy: boolean; error: string | null; drag: boolean }>({ busy: false, error: null, drag: false });
  const fileInput = useRef<HTMLInputElement>(null);
  const running = useRef(false);
  const sawRunning = useRef(false);

  // Fortsetzen nach Reload; mit ?job= auch auf einem anderen Gerät (Job liegt dann in der Datenbank)
  useEffect(() => {
    const fromUrl = new URLSearchParams(window.location.search).get("job");
    const id = fromUrl ?? localStorage.getItem(ACTIVE_KEY);
    const raw = id && localStorage.getItem(JOB_KEY(id));
    if (raw) return setJob(JSON.parse(raw));
    if (!fromUrl) return;
    fetch(`/api/jobs/${encodeURIComponent(fromUrl)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((b: { job: Job | null } | null) => (b?.job ? setJob(b.job) : setError("Diesen Job gibt es hier nicht (mehr).")))
      .catch(() => setError("Job ließ sich nicht laden."));
  }, []);

  useEffect(() => {
    if (!job) return;
    localStorage.setItem(JOB_KEY(job.id), JSON.stringify(job));
    localStorage.setItem(ACTIVE_KEY, job.id);
    if (new URLSearchParams(window.location.search).get("job") !== job.id) window.history.replaceState(null, "", `/new?job=${job.id}`);
    if (job.status === "queued" || job.status === "running") sawRunning.current = true;
    if ((job.status === "queued" || job.status === "running") && !running.current) void advance(job);
    // Fertig geworden, während die Seite offen war: weiter in den Editor (Entwurf im Canvas)
    if ((job.status === "done" || job.status === "needs_review") && sawRunning.current) {
      sawRunning.current = false;
      setTimeout(() => window.location.assign(`/editor?job=${job.id}`), 1200);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job]);

  async function post(body: unknown): Promise<Job> {
    const res = await fetch("/api/jobs/step", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  }

  async function advance(j: Job) {
    running.current = true;
    try {
      setJob(await post({ job: j }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      running.current = false;
    }
  }

  async function attach(file: File | undefined) {
    if (!file) return;
    setDocState({ busy: true, error: null, drag: false });
    try {
      const form = new FormData();
      form.append("file", file);
      const res = await fetch("/api/briefing/extract", { method: "POST", body: form });
      const data = await res.json().catch(() => ({ error: "Die Datei ließ sich nicht lesen." }));
      if (!res.ok) throw new Error(data.error ?? "Die Datei ließ sich nicht lesen.");
      setDoc({ name: data.name, text: data.text, truncated: data.truncated, chars: data.chars });
      setDocState({ busy: false, error: null, drag: false });
    } catch (e) {
      setDocState({ busy: false, error: e instanceof Error ? e.message : String(e), drag: false });
    } finally {
      if (fileInput.current) fileInput.current.value = "";
    }
  }

  async function start() {
    setError(null);
    try {
      const document = doc ? { name: doc.name, text: doc.text, truncated: doc.truncated } : undefined;
      setJob(await post({ briefing, document, kitId, formats: formats ?? undefined }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  // E1: Sobald ein Job läuft, zeigt Langvas ihn im Rahmen des Editors
  if (job) {
    return (
      <JobView
        job={job}
        onRetry={() => setJob({ ...job, status: "queued", steps: Object.fromEntries(Object.entries(job.steps).map(([k, v]) => [k, v.status === "failed" ? { ...v, attempts: 0 } : v])) as Job["steps"] })}
        onNew={() => { setJob(null); localStorage.removeItem(ACTIVE_KEY); window.history.replaceState(null, "", "/new"); }}
      />
    );
  }

  return (
    <div className="lv-new">
      <aside className="lv-assistant">
        <div className="lv-assistant-head"><span className="lv-logo-dot" /> Open Canvas</div>
        <div className="lv-assistant-body">
          <div className="lv-section-label">Briefing</div>
          <div
            className={`lv-briefing-box ${docState.drag ? "is-drag" : ""}`}
            onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); if (!docState.drag) setDocState((s) => ({ ...s, drag: true })); } }}
            onDragLeave={() => setDocState((s) => ({ ...s, drag: false }))}
            onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); void attach(e.dataTransfer.files[0]); } }}
          >
            <textarea className="lv-briefing" value={briefing} onChange={(e) => setBriefing(e.target.value)} rows={9} placeholder="Beschreib das Event, oder häng ein Dokument an (Word, PDF, Text)." />
            <div className="lv-briefing-tools">
              {doc ? (
                <span className="lv-doc-chip" title={doc.truncated ? "Sehr langes Dokument: die ersten 20.000 Zeichen werden gelesen." : undefined}>
                  <Icon name="file" size={13} /> {doc.name}
                  <small>{doc.chars.toLocaleString("de-DE")} Zeichen{doc.truncated ? ", gekürzt" : ""}</small>
                  <button className="lv-flag-btn" title="Dokument entfernen" onClick={() => setDoc(null)}><Icon name="x" size={12} /></button>
                </span>
              ) : (
                <button className="lv-btn lv-btn-sm" onClick={() => fileInput.current?.click()} disabled={docState.busy}>
                  <Icon name={docState.busy ? "loader" : "file"} size={13} className={docState.busy ? "lv-spin" : undefined} /> {docState.busy ? "Wird gelesen …" : "Dokument anhängen"}
                </button>
              )}
              <input ref={fileInput} type="file" accept={ACCEPT} hidden onChange={(e) => void attach(e.target.files?.[0])} />
            </div>
          </div>
          {docState.error && <div className="lv-menu-error">{docState.error}</div>}
          {!doc && !docState.error && <p className="lv-footnote">Word, PDF, Text oder Markdown, bis 4 MB. Fakten bekommen eine Quelle: Briefing oder Dokument.</p>}
          <div className="lv-section-label">Beispiele aus dem Testset</div>
          <div className="lv-chip-row">
            {examples.map((ex) => (
              <button key={ex.id} className="lv-chip" onClick={() => { setBriefing(ex.text); setDoc(null); setKitId(ex.kit); setFormats(ex.formats); setJob(null); localStorage.removeItem(ACTIVE_KEY); }}>
                {ex.id.replace("wm-", "")} · {ex.title}
              </button>
            ))}
          </div>
          <div className="lv-section-label">Design System</div>
          <div className="lv-chip-row">
            {kits.map((k) => (
              <button key={k.id} className={`lv-chip ${kitId === k.id ? "is-blue" : ""}`} onClick={() => setKitId(k.id)}>
                <Icon name={k.isDesignSystem ? "palette" : "x"} size={12} /> {k.name}
              </button>
            ))}
          </div>
          <p className="lv-footnote">
            Mit Design System nutzt die Generierung Farben, Schriften, Assets, Regeln und Skills von {kits.find((k) => k.isDesignSystem)?.name}. Ohne Design System läuft derselbe Design Space mit neutralem Stil.
          </p>
          <button className="lv-btn-primary lv-start" onClick={start} disabled={briefing.trim().length < 10 && !doc}>
            <Icon name="sparkle" size={14} /> Entwurf erstellen
          </button>
          {error && <div className="lv-menu-error">{error}</div>}
        </div>
      </aside>

      <main className="lv-new-main">
        <div className="lv-empty">
          <h1>Poster + Story aus einem Briefing</h1>
          <p>Beschreib dein Event links. Fakten wie Datum, Ort und Frist werden geschützt und nie verändert.</p>
        </div>
      </main>
    </div>
  );
}

