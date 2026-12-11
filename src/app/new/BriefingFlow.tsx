"use client";

import { useEffect, useRef, useState } from "react";
import { Icon } from "@/design-space/editor/icons";
import type { Job, Plan, RepairOutput, StepName, VisualResult } from "@/pipeline/types";

const STEP_LABELS: Record<StepName, string> = {
  route: "Briefing verstehen und Fakten sichern",
  plan: "Gestaltung planen (Design System, Beispiele)",
  visual: "Bild wählen oder erzeugen",
  compose: "Poster und Story setzen (Skills)",
  check: "Prüfen und automatisch korrigieren",
  judge: "Bewerten (Rubrik)",
  repair: "Verbessern, falls unter 4 von 5 (max. 2 Runden)",
};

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
    if ((job.status === "queued" || job.status === "running") && !running.current) void advance(job);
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

  const plan = job?.steps.plan.output as Plan | undefined;
  const visual = job?.steps.visual.output as VisualResult | undefined;
  const finished = job && (job.status === "done" || job.status === "needs_review");

  return (
    <div className="lv-new">
      <aside className="lv-assistant">
        <div className="lv-assistant-head"><span className="lv-logo-dot" /> Open Canvas</div>
        <div className="lv-assistant-body">
          <div className="lv-section-label">Briefing</div>
          <textarea className="lv-briefing" value={briefing} onChange={(e) => setBriefing(e.target.value)} disabled={!!job && !finished && job.status !== "failed"} rows={9} />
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
          <button className="lv-btn-primary lv-start" onClick={start} disabled={briefing.trim().length < 10 || (!!job && !finished && job.status !== "failed")}>
            <Icon name="sparkle" size={14} /> Entwurf erstellen
          </button>
          {error && <div className="lv-menu-error">{error}</div>}
        </div>
      </aside>

      <main className="lv-new-main">
        {!job ? (
          <div className="lv-empty">
            <h1>Poster + Story aus einem Briefing</h1>
            <p>Beschreib dein Event links. Fakten wie Datum, Ort und Frist werden geschützt und nie verändert.</p>
          </div>
        ) : (
          <div className="lv-jobcard">
            <div className="lv-job-head">
              <div>
                <div className="lv-title-main">{plan?.title ?? "Entwurf wird erstellt"}</div>
                <div className="lv-title-sub">Job {job.id} · {job.provider === "mock" ? "Test-Provider (kein FAL-Key)" : "FAL"} · fortsetzbar</div>
              </div>
              <StatusPill status={job.status} />
            </div>
            <ol className="lv-steps">
              {(Object.keys(STEP_LABELS) as StepName[]).map((s) => {
                const st = job.steps[s] ?? { status: "pending", attempts: 0 };
                const rep = s === "repair" ? (st.output as RepairOutput | undefined) : undefined;
                return (
                  <li key={s} className={`is-${st.status}`}>
                    <Icon name={st.status === "done" ? "check" : st.status === "running" ? "loader" : st.status === "failed" ? "alert" : "eye"} size={15} className={st.status === "running" ? "lv-spin" : undefined} />
                    <span>{STEP_LABELS[s]}</span>
                    {st.finishedAt && st.startedAt && <small>{((st.finishedAt - st.startedAt) / 1000).toFixed(1)} s</small>}
                    {rep && <small>{repairNote(rep)}</small>}
                    {st.error && <small className="lv-err">{st.error}</small>}
                  </li>
                );
              })}
            </ol>
            {plan && (
              <div className="lv-plan">
                <div className="lv-section-label">Begründung</div>
                <p>{plan.rationale}</p>
                {plan.declinedWishes.length > 0 && (
                  <>
                    <div className="lv-section-label">Nicht übernommen</div>
                    <ul>{plan.declinedWishes.map((w) => <li key={w}>{w}</li>)}</ul>
                  </>
                )}
                {visual?.note && <p className="lv-footnote">{visual.note}</p>}
              </div>
            )}
            {job.result?.judge && (
              <div className="lv-plan">
                <div className="lv-section-label">Bewertung {job.result.judge.weighted.toFixed(1)} / 5 · {job.result.judge.pass ? "sendefähig" : "bitte prüfen"}{job.result.firstJudge ? ` · erste Fassung ${job.result.firstJudge.weighted.toFixed(1)}` : ""}</div>
                <div className="lv-chip-row">
                  {job.result.judge.scores.map((s) => <span key={s.criterion} className="lv-chip">{s.criterion} {s.score}</span>)}
                </div>
              </div>
            )}
            {finished && (
              <a className="lv-btn-primary lv-start" href={`/editor?job=${job.id}`}>
                Im Editor öffnen {openCount(job) > 0 && `· ${openCount(job)} offene ${openCount(job) === 1 ? "Stelle" : "Stellen"}`}
              </a>
            )}
            {job.status === "failed" && <button className="lv-btn" onClick={() => setJob({ ...job, status: "queued", steps: Object.fromEntries(Object.entries(job.steps).map(([k, v]) => [k, v.status === "failed" ? { ...v, attempts: 0 } : v])) as Job["steps"] })}>Erneut versuchen</button>}
          </div>
        )}
      </main>
    </div>
  );
}

function openCount(job: Job): number {
  return job.result?.issues.filter((i) => i.severity === "block").length ?? 0;
}

function repairNote(r: RepairOutput): string {
  const rounds = r.rounds.map((x) => `Runde ${x.round}: ${x.scoreBefore.toFixed(1)} → ${x.scoreAfter === null ? "keine Änderung" : x.scoreAfter.toFixed(1)}${x.scoreAfter !== null && !x.kept ? " (verworfen)" : ""}`);
  return [...rounds, r.done ? r.stopReason : ""].filter(Boolean).join(" · ");
}

function StatusPill({ status }: { status: Job["status"] }) {
  const label = { queued: "wartet", running: "läuft", done: "fertig", needs_review: "fertig, bitte prüfen", failed: "fehlgeschlagen" }[status];
  return <span className={`lv-status is-${status}`}>{label}</span>;
}
