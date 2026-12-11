"use client";

import { useEffect, useRef, useState } from "react";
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
  const running = useRef(false);
  const sawRunning = useRef(false);

  // Fortsetzen nach Reload
  useEffect(() => {
    const id = localStorage.getItem(ACTIVE_KEY);
    const raw = id && localStorage.getItem(JOB_KEY(id));
    if (raw) setJob(JSON.parse(raw));
  }, []);

  useEffect(() => {
    if (!job) return;
    localStorage.setItem(JOB_KEY(job.id), JSON.stringify(job));
    localStorage.setItem(ACTIVE_KEY, job.id);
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

  async function start() {
    setError(null);
    try {
      setJob(await post({ briefing, kitId, formats: formats ?? undefined }));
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
        onNew={() => { setJob(null); localStorage.removeItem(ACTIVE_KEY); }}
      />
    );
  }

  return (
    <div className="lv-new">
      <aside className="lv-assistant">
        <div className="lv-assistant-head"><span className="lv-logo-dot" /> Open Canvas</div>
        <div className="lv-assistant-body">
          <div className="lv-section-label">Briefing</div>
          <textarea className="lv-briefing" value={briefing} onChange={(e) => setBriefing(e.target.value)} rows={9} />
          <div className="lv-section-label">Beispiele aus dem Testset</div>
          <div className="lv-chip-row">
            {examples.map((ex) => (
              <button key={ex.id} className="lv-chip" onClick={() => { setBriefing(ex.text); setKitId(ex.kit); setFormats(ex.formats); setJob(null); localStorage.removeItem(ACTIVE_KEY); }}>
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
          <button className="lv-btn-primary lv-start" onClick={start} disabled={briefing.trim().length < 10}>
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

