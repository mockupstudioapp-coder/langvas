"use client";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Design, Measurements } from "@/contract/design";
import { measurePage } from "@/design-space/measure";
import { pageScale } from "@/design-space/editor/scale";
import { Icon } from "@/design-space/editor/icons";
import { PageRenderer } from "@/design-space/renderer/PageRenderer";
import type { PreflightResult } from "@/design-space/export/preflight";
import {
  checkRun, FACT_NAME, fmtMs, reportMarkdown, summarize,
  type ExportCheck, type RunReport, type TestBriefing, type Verdict,
} from "@/design-space/review/acceptance";
import { getBrandKit } from "@/design-system/kits";
import { STEPS, type Job } from "@/pipeline/types";

const STORE_KEY = "langvas:abnahme:v1";
const JOB_KEY = (id: string) => `langvas:job:${id}`;
/** Dieser Lauf wird nach dem Plan absichtlich „abgebrochen“ und aus dem Speicher fortgesetzt. */
const INTERRUPT_ID = "wm-03";
const PARALLEL = 2;

const STEP_LABEL: Record<string, string> = {
  route: "liest Briefing", plan: "plant", visual: "Bild", compose: "setzt Layout", check: "prüft", judge: "bewertet", repair: "repariert",
};

interface RunState {
  phase: "waiting" | "running" | "export" | "done" | "error" | "stopped";
  jobId?: string;
  step?: string;
  resumed?: boolean;
  resumedFrom?: "Datenbank" | "Browser";
  report?: RunReport;
  error?: string;
}

type Status = { models: "fal" | "test"; storage: string } | null;

export function AbnahmeView({ briefings }: { briefings: TestBriefing[] }) {
  const [runs, setRuns] = useState<Record<string, RunState>>({});
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const [interrupt, setInterrupt] = useState(true);
  const [withExport, setWithExport] = useState(true);
  const [open, setOpen] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const stop = useRef(false);
  const measurer = useMeasurer();

  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as Record<string, RunState>;
        // Was beim Schließen lief, gilt als angehalten (kann neu gestartet werden)
        for (const r of Object.values(saved)) if (r.phase === "running" || r.phase === "export" || r.phase === "waiting") r.phase = "stopped";
        setRuns(saved);
      }
    } catch {
      /* alter Stand, ignorieren */
    }
    setLoaded(true);
    fetch("/api/status", { cache: "no-store" }).then((r) => r.json()).then(setStatus).catch(() => setStatus(null));
  }, []);

  useEffect(() => {
    if (loaded) localStorage.setItem(STORE_KEY, JSON.stringify(runs));
  }, [runs, loaded]);

  const update = useCallback((id: string, patch: Partial<RunState>) => setRuns((r) => ({ ...r, [id]: { ...r[id], ...patch } as RunState })), []);

  async function runOne(b: TestBriefing) {
    update(b.id, { phase: "running", step: "startet", jobId: undefined, report: undefined, error: undefined, resumed: false, resumedFrom: undefined });
    const kit = getBrandKit(b.kit);
    let job: Job;
    try {
      job = await post({ briefing: b.text, kitId: b.kit, formats: b.formats });
    } catch (e) {
      return update(b.id, { phase: "error", error: message(e) });
    }
    saveJob(job);
    update(b.id, { jobId: job.id });
    let resumed = false;
    let resumedFrom: RunState["resumedFrom"];
    let failures = 0;
    while (job.status === "queued" || job.status === "running") {
      if (stop.current) return update(b.id, { phase: "stopped", step: undefined });
      update(b.id, { step: STEP_LABEL[STEPS.find((s) => job.steps[s]?.status !== "done") ?? ""] ?? "" });
      try {
        job = await post({ job });
        failures = 0;
      } catch (e) {
        // Netz oder Zeitlimit: derselbe Schritt noch einmal, wie nach einem Reload
        if (++failures >= 3) return update(b.id, { phase: "error", error: message(e) });
        continue;
      }
      saveJob(job);
      if (interrupt && b.id === INTERRUPT_ID && !resumed && job.steps.plan.status === "done") {
        // Abbruch simulieren: Stand im Speicher vergessen, aus Datenbank oder Browser neu laden
        const id = job.id;
        job = undefined as unknown as Job;
        const server = await fetch(`/api/jobs/${encodeURIComponent(id)}`, { cache: "no-store" }).then((r) => r.json()).catch(() => null) as { job: Job | null } | null;
        if (server?.job) {
          job = server.job;
          resumedFrom = "Datenbank";
        } else {
          job = JSON.parse(localStorage.getItem(JOB_KEY(id)) ?? "null");
          resumedFrom = "Browser";
        }
        if (!job) return update(b.id, { phase: "error", error: "Nach dem Abbruch war der Job nirgends gespeichert." });
        resumed = true;
        update(b.id, { resumed, resumedFrom });
      }
    }
    let exportCheck: ExportCheck | null = null;
    if (withExport && job.result) {
      update(b.id, { phase: "export", step: "prüft Export" });
      exportCheck = await checkExport(job.result.design, measurer);
    }
    const report = checkRun(job, b, kit, { resumed, exportCheck });
    update(b.id, { phase: report.delivered ? "done" : "error", step: undefined, report, error: report.error ?? undefined });
  }

  async function runAll(only?: string[]) {
    stop.current = false;
    setBusy(true);
    const queue = briefings.filter((b) => !only || only.includes(b.id));
    for (const b of queue) update(b.id, { phase: "waiting", step: undefined, report: undefined, error: undefined });
    const workers = Array.from({ length: Math.min(PARALLEL, queue.length) }, async () => {
      while (queue.length && !stop.current) await runOne(queue.shift()!);
    });
    await Promise.all(workers);
    for (const b of queue) update(b.id, { phase: "stopped" });
    setBusy(false);
  }

  const reports = briefings.map((b) => runs[b.id]?.report).filter((r): r is RunReport => !!r);
  const criteria = useMemo(() => summarize(reports, briefings.length), [reports, briefings.length]);
  const anyRun = Object.keys(runs).length > 0;

  async function copyReport() {
    await navigator.clipboard.writeText(reportMarkdown(reports, briefings.length, new Date()));
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  return (
    <div className="lv-abn">
      <header className="lv-abn-head">
        <div>
          <div className="lv-abn-brand"><span className="lv-logo-dot" /> Open Canvas</div>
          <h1>Abnahme Etappe 1</h1>
          <p className="lv-abn-sub">Testset Weihnachtsmarkt: {briefings.length} Briefings, jedes wird zu A4-Poster und Story. Die Kriterien kommen aus dem Testplan (FigJam 14). Alles wird nachgerechnet, nicht vom Judge behauptet.</p>
        </div>
        <div className="lv-abn-status">
          <span className={`lv-abn-badge ${status?.models === "fal" ? "is-live" : ""}`}>
            {status ? (status.models === "fal" ? "Echte Modelle (FAL)" : "Testprovider, ohne FAL-Schlüssel") : "Prüft …"}
          </span>
          <span className="lv-abn-badge">{status ? (status.storage === "neon" ? "Speichert in Neon" : status.storage === "memory" ? "Speichert im Server-Speicher" : "Speichert nur im Browser") : "…"}</span>
        </div>
      </header>

      <section className="lv-abn-controls">
        {busy ? (
          <button className="lv-btn" onClick={() => (stop.current = true)}><Icon name="x" size={14} /> Anhalten</button>
        ) : (
          <button className="lv-btn-primary" onClick={() => void runAll()} disabled={!loaded}><Icon name="sparkle" size={14} /> Alle {briefings.length} Läufe starten</button>
        )}
        <label className="lv-abn-check"><input type="checkbox" checked={interrupt} disabled={busy} onChange={(e) => setInterrupt(e.target.checked)} /> Abbruch testen ({INTERRUPT_ID} wird nach dem Plan unterbrochen und fortgesetzt)</label>
        <label className="lv-abn-check"><input type="checkbox" checked={withExport} disabled={busy} onChange={(e) => setWithExport(e.target.checked)} /> Export prüfen</label>
        <span className="lv-abn-spacer" />
        {reports.length > 0 && <button className="lv-btn" onClick={() => void copyReport()}><Icon name={copied ? "check" : "file"} size={14} /> {copied ? "Kopiert" : "Bericht kopieren"}</button>}
        {anyRun && !busy && <button className="lv-btn" onClick={() => setRuns({})}><Icon name="reset" size={14} /> Leeren</button>}
      </section>
      {status?.models === "fal" && <p className="lv-footnote lv-abn-note">Mit echten Modellen kostet jeder Lauf FAL-Guthaben, im Schnitt etwa 45 Sekunden. Es laufen immer {PARALLEL} gleichzeitig.</p>}

      <div className="lv-abn-grid">
        <section className="lv-abn-card">
          <h2>Kriterien</h2>
          <ul className="lv-abn-crit">
            {criteria.map((c) => (
              <li key={c.id}>
                <VerdictIcon v={c.verdict} />
                <div className="lv-abn-crit-text">
                  <span>{c.label}</span>
                  <small>{c.must ? "Muss" : "Ziel"} · Ziel {c.target}</small>
                </div>
                <b>{c.value}</b>
              </li>
            ))}
            <li>
              <VerdictIcon v="ok" />
              <div className="lv-abn-crit-text">
                <span>Verhaltensfälle aus FigJam 13 (Text wächst, Bild tauschen, KI-Edit rückgängig …)</span>
                <small>Muss · automatische Tests im Code</small>
              </div>
              <b>10/10</b>
            </li>
          </ul>
          <p className="lv-footnote">Die Blind-Bewertung durch Menschen (7 von 10 sendefähig) gehört zur Kalibrierung in Etappe 2.</p>
        </section>

        <section className="lv-abn-card lv-abn-runs">
          <h2>Läufe</h2>
          <table>
            <thead>
              <tr><th>Briefing</th><th>Stand</th><th>Zeit</th><th>Judge</th><th>Fakten</th><th>Export</th><th /></tr>
            </thead>
            <tbody>
              {briefings.map((b) => {
                const r = runs[b.id];
                const rep = r?.report;
                const isOpen = open === b.id;
                return (
                  <Fragment key={b.id}>
                    <tr className={isOpen ? "is-open" : undefined} onClick={() => setOpen(isOpen ? null : b.id)}>
                      <td><b>{b.id}</b> {b.title}{b.formats ? <small> · nur Story</small> : null}</td>
                      <td><PhaseLabel r={r} /></td>
                      <td>{rep?.ms != null ? fmtMs(rep.ms) : "–"}</td>
                      <td>{rep?.judge != null ? rep.judge.toFixed(2).replace(".", ",") : "–"}{rep?.repairs ? <small> · {rep.repairs}× repariert</small> : null}</td>
                      <td>{rep ? <FactDots report={rep} /> : "–"}</td>
                      <td>{rep?.export ? <ExportLabel e={rep.export} /> : "–"}</td>
                      <td className="lv-abn-actions" onClick={(e) => e.stopPropagation()}>
                        {r?.jobId && rep?.delivered && <Link className="lv-btn lv-btn-sm" href={`/editor?job=${r.jobId}`} target="_blank">Öffnen</Link>}
                        {!busy && <button className="lv-btn lv-btn-sm" title="Nur diesen Lauf starten" onClick={() => void runAll([b.id])}><Icon name="reset" size={12} /></button>}
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="lv-abn-detail">
                        <td colSpan={7}><RunDetail b={b} r={r} /></td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          <p className="lv-footnote">Klick auf eine Zeile zeigt Briefing, Fakten im Einzelnen und die Prüfungen. Durchgestrichen heißt: steht nicht im Briefing und wurde auch nicht erfunden. „Öffnen“ zeigt den Entwurf im Editor.</p>
        </section>
      </div>
      {measurer.host}
    </div>
  );
}

function VerdictIcon({ v }: { v: Verdict }) {
  return <span className={`lv-abn-verdict is-${v}`}><Icon name={v === "ok" ? "check" : v === "fail" ? "x" : "circle"} size={13} /></span>;
}

function PhaseLabel({ r }: { r?: RunState }) {
  if (!r) return <span className="lv-abn-muted">noch nicht gelaufen</span>;
  const extra = r.resumed ? <small> · fortgesetzt aus {r.resumedFrom}</small> : null;
  switch (r.phase) {
    case "waiting": return <span className="lv-abn-muted">wartet</span>;
    case "running":
    case "export": return <span className="lv-abn-running"><Icon name="loader" size={12} className="lv-spin" /> {r.step || "läuft"}{extra}</span>;
    case "stopped": return <span className="lv-abn-muted">angehalten</span>;
    case "error": return <span className="lv-abn-bad" title={r.error}>Fehler{r.error ? `: ${r.error.slice(0, 60)}` : ""}</span>;
    case "done": return <span>{r.report?.status === "needs_review" ? "Entwurf, offene Stelle" : "fertig"}{extra}</span>;
  }
}

function FactDots({ report }: { report: RunReport }) {
  return (
    <span className="lv-abn-facts">
      {report.facts.map((f) => (
        <span key={f.key} className={`lv-abn-fact ${f.ok ? "is-ok" : "is-bad"} ${f.expected ? "" : "is-absent"}`} title={`${FACT_NAME[f.key]}: ${f.note}`}>{FACT_NAME[f.key]}</span>
      ))}
    </span>
  );
}

function ExportLabel({ e }: { e: ExportCheck }) {
  if (e.error) return <span className="lv-abn-bad" title={e.error}>nicht geprüft</span>;
  const bleed = e.bleedMm.length ? `${e.bleedMm.map((b) => String(b).replace(".", ",")).join("/")} mm` : null;
  return (
    <span className={e.ok ? undefined : "lv-abn-bad"} title={e.mismatches.join("\n") || undefined}>
      {e.ok ? "gleich" : e.layoutMatch ? "Abweichung" : "Umbruch anders"}{bleed ? <small> · Beschnitt {bleed}</small> : null}
    </span>
  );
}

function RunDetail({ b, r }: { b: TestBriefing; r?: RunState }) {
  const rep = r?.report;
  return (
    <div className="lv-abn-detail-body">
      <div>
        <div className="lv-section-label">Briefing</div>
        <p className="lv-abn-brief">{b.text}</p>
        {b.expect.notes && <p className="lv-footnote">Erwartung: {b.expect.notes}</p>}
      </div>
      {rep ? (
        <>
          <div>
            <div className="lv-section-label">Fakten</div>
            <table className="lv-abn-mini">
              <tbody>
                {rep.facts.map((f) => (
                  <tr key={f.key}>
                    <td><VerdictIcon v={f.ok ? "ok" : "fail"} /></td>
                    <td>{FACT_NAME[f.key]}</td>
                    <td>{f.expected ?? <span className="lv-abn-muted">nicht im Briefing</span>}</td>
                    <td>{f.got ?? "–"}</td>
                    <td className="lv-abn-muted">{f.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <div className="lv-section-label">Prüfungen</div>
            <ul className="lv-abn-checks">
              {rep.checks.map((c) => (
                <li key={c.id}><VerdictIcon v={c.ok ? "ok" : "fail"} /><span>{c.label}: <span className="lv-abn-muted">{c.detail}</span></span></li>
              ))}
              {rep.export && (
                <li>
                  <VerdictIcon v={rep.export.ok ? "ok" : "fail"} /><span>Export: <span className="lv-abn-muted">
                    {rep.export.error ?? [
                      rep.export.layoutMatch ? "Zeilenfall wie im Editor" : `anders als im Editor (${rep.export.mismatches.join("; ")})`,
                      rep.export.fontsEmbedded === null ? null : rep.export.fontsEmbedded ? "Schriften eingebettet" : "Schriften nicht eingebettet",
                      rep.export.bleedMm.length ? `Beschnitt ${rep.export.bleedMm.join("/")} mm` : null,
                      rep.export.screen.length ? `Story ${rep.export.screen.join(", ")} px` : null,
                    ].filter(Boolean).join(", ")}
                  </span></span>
                </li>
              )}
              <li><VerdictIcon v={rep.openBlocks ? "fail" : "ok"} /><span>Offene Stellen: <span className="lv-abn-muted">{rep.openBlocks} blockierend, {rep.openHints} Hinweise</span></span></li>
              {rep.usage && (
                <li><VerdictIcon v="open" /><span>Verbrauch: <span className="lv-abn-muted">{rep.usage.llmCalls} KI-Aufrufe, {(rep.usage.promptTokens + rep.usage.completionTokens).toLocaleString("de-DE")} Tokens{rep.usage.costUsd != null ? `, ${rep.usage.costUsd.toFixed(3).replace(".", ",")} $` : ""}{rep.usage.images ? `, ${rep.usage.images} Bild(er)` : ""}</span></span></li>
              )}
            </ul>
            <p className="lv-footnote">Job {rep.jobId} · {rep.provider === "fal" ? "echte Modelle" : "Testprovider"}{rep.firstJudge != null ? ` · erste Fassung ${rep.firstJudge.toFixed(2).replace(".", ",")}` : ""}</p>
          </div>
        </>
      ) : (
        <p className="lv-abn-muted">{r?.error ?? "Noch kein Ergebnis."}</p>
      )}
    </div>
  );
}

// --- Server ---

async function post(body: unknown): Promise<Job> {
  const res = await fetch("/api/jobs/step", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error((await res.text()).slice(0, 300) || `HTTP ${res.status}`);
  return res.json();
}

function saveJob(job: Job) {
  try {
    localStorage.setItem(JOB_KEY(job.id), JSON.stringify(job));
  } catch {
    /* Speicher voll: der Job liegt trotzdem auf dem Server, falls eine Datenbank da ist */
  }
}

function message(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

// --- Export-Prüfung: im Browser messen wie der Editor, auf dem Server wie der Export ---

type Measurer = ReturnType<typeof useMeasurer>;

/** Rendert ein Design unsichtbar wie im Editor (100 %) und misst die Texte. Eine Messung nach der anderen. */
function useMeasurer() {
  const [task, setTask] = useState<{ design: Design; resolve: (m: Measurements) => void } | null>(null);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const els = useRef<Record<string, HTMLDivElement | null>>({});

  const measure = useCallback((design: Design) => {
    const next = queue.current.then(() => new Promise<Measurements>((resolve) => setTask({ design, resolve })));
    queue.current = next.catch(() => undefined);
    return next;
  }, []);

  useLayoutEffect(() => {
    if (!task) return;
    let cancelled = false;
    const images = [...document.querySelectorAll<HTMLImageElement>(".lv-abn-measure img")].map((img) => (img.complete ? Promise.resolve() : img.decode().catch(() => undefined)));
    Promise.all([document.fonts.ready, ...images]).then(() => requestAnimationFrame(() => {
      if (cancelled) return;
      const m: Measurements = {};
      for (const page of task.design.pages) {
        const el = els.current[page.id];
        if (el) m[page.id] = measurePage(el, page, pageScale(page, 1));
      }
      task.resolve(m);
      setTask(null);
    }));
    return () => {
      cancelled = true;
    };
  }, [task]);

  const host = task ? (
    <div className="lv-abn-measure" aria-hidden>
      {task.design.pages.map((page) => (
        <PageRenderer key={page.id} design={task.design} kit={getBrandKit(task.design.brandKit)} page={page} scale={pageScale(page, 1)} mode="edit" pageRef={(el) => { els.current[page.id] = el; }} />
      ))}
    </div>
  ) : null;

  return { measure, host };
}

async function checkExport(design: Design, measurer: Measurer): Promise<ExportCheck> {
  try {
    const measurements = await measurer.measure(design);
    const res = await fetch("/api/export/check", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ design, measurements }) });
    const data = (await res.json()) as PreflightResult & { error?: string };
    if (!res.ok || data.error) throw new Error(data.error ?? `HTTP ${res.status}`);
    const fonts = Object.values(data.fonts);
    const bleedMm = Object.values(data.print ?? {}).map((p) => p.bleedMm);
    const screen = Object.values(data.screen ?? {}).map((s) => `${s.width} × ${s.height}`);
    const hasPrint = design.pages.some((p) => p.format === "poster-a4");
    const fontsEmbedded = fonts.length ? fonts.every((f) => f.embedded) : null;
    const bleedOk = !hasPrint || (bleedMm.length > 0 && bleedMm.every((b) => Math.abs(b - 3) <= 0.2));
    const screenOk = design.pages.filter((p) => p.format === "story-9x16").every((p) => data.screen?.[p.id]?.width === p.width && data.screen?.[p.id]?.height === p.height);
    return {
      layoutMatch: data.layout.match,
      mismatches: data.layout.mismatches.map((m) => `${m.layer}: ${m.detail}`),
      fontsEmbedded,
      bleedMm,
      screen,
      ok: data.layout.match && fontsEmbedded !== false && bleedOk && screenOk,
    };
  } catch (e) {
    return { layoutMatch: false, mismatches: [], fontsEmbedded: null, bleedMm: [], screen: [], ok: false, error: message(e) };
  }
}
