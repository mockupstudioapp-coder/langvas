"use client";

import { useEffect, useRef, useState } from "react";
import type { BriefingDocument } from "@/design-space/briefing/sources";
import { Icon } from "@/design-space/editor/icons";
import { PROBE_CLIENT, recommendedVariant, type Probe, type RefImage } from "@/design-space/image-layout/probe-shared";
import { PageRenderer } from "@/design-space/renderer/PageRenderer";
import { getBrandKit } from "@/design-system/kits";
import type { Job } from "@/pipeline/types";
import { useAttachments } from "../new/attachments";

/**
 * Blindtest (Schritt 4 des Plans): drei eigene Briefings, je ein Plakat aus der alten
 * Pipeline und zwei aus der neuen (Bild zuerst). Jonny bewertet ohne zu wissen, welches
 * welches ist; danach die Auflösung gegen die Gewinnkriterien der Probe.
 */

interface KitItem { id: string; name: string; isDesignSystem: boolean }

interface Case {
  id: string;
  text: string;
  kitId: string;
  refs: RefImage[];
  document?: BriefingDocument;
  jobId?: string;
  probeIds?: string[];
  /** Reihenfolge der Plakate in der Bewertung: "old" oder Probe-Ids, gemischt. */
  order?: string[];
  pick?: string;
  sendable?: Record<string, boolean>;
}

interface State { phase: "setup" | "running" | "rate" | "reveal"; cases: Case[] }

const KEY = "langvas:blindtest";
const JOB_KEY = (id: string) => `langvas:job:${id}`;
const CASES = 3;
const NEW_PER_CASE = 2;
/** Der alte Weg braucht mindestens 10 Zeichen (oder ein Dokument). */
const MIN_TEXT = 10;
const LETTERS = ["X", "Y", "Z", "W"];
/** Gewinnkriterien aus dem Probe-Plan. */
const MAX_USD_PER_RUN = 1;
const MAX_MIN_PER_RUN = 5;

const emptyCase = (kitId: string): Case => ({ id: crypto.randomUUID().slice(0, 8), text: "", kitId, refs: [] });
const fmtUsd = (n: number) => `${n.toFixed(2).replace(".", ",")} $`;

export function BlindTest({ kits }: { kits: KitItem[] }) {
  const defaultKit = (kits.find((k) => k.isDesignSystem) ?? kits[0]).id;
  const [state, setState] = useState<State | null>(null);
  const [jobs, setJobs] = useState<Record<string, Job>>({});
  const [probes, setProbes] = useState<Record<string, Probe>>({});
  const [status, setStatus] = useState<{ models: string; storage: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const running = useRef(false);

  const withDb = status?.storage === "neon" || status?.storage === "memory";
  const live = status?.models === "fal";

  useEffect(() => {
    fetch("/api/status", { cache: "no-store" }).then((r) => r.json()).then(setStatus).catch(() => setStatus({ models: "test", storage: "browser" }));
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as State | null;
      setState(saved ?? { phase: "setup", cases: Array.from({ length: CASES }, () => emptyCase(defaultKit)) });
    } catch {
      setState({ phase: "setup", cases: Array.from({ length: CASES }, () => emptyCase(defaultKit)) });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (state) localStorage.setItem(KEY, JSON.stringify(state));
  }, [state]);

  // Stand der Läufe laden und offene weiterlaufen lassen
  useEffect(() => {
    if (!state || !status || state.phase === "setup" || running.current) return;
    void (async () => {
      const js: Record<string, Job> = {};
      const ps: Record<string, Probe> = {};
      for (const c of state.cases) {
        if (c.jobId) {
          const local = localStorage.getItem(JOB_KEY(c.jobId));
          if (local) js[c.jobId] = JSON.parse(local);
        }
        for (const id of c.probeIds ?? []) {
          const res = await fetch(`/api/probe/${encodeURIComponent(id)}`, { cache: "no-store" }).catch(() => null);
          const body = res?.ok ? ((await res.json()) as { probe: Probe | null }) : null;
          const local = localStorage.getItem(`langvas:probe:${id}`);
          const p = body?.probe ?? (local ? (JSON.parse(local) as Probe) : null);
          if (p) ps[id] = p;
        }
      }
      setJobs(js);
      setProbes(ps);
      if (state.phase === "running") void runAll(Object.values(js), Object.values(ps));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state?.phase, status]);

  async function post<T>(url: string, body: unknown): Promise<T> {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((json as { error?: string }).error ?? `HTTP ${res.status}`);
    return json as T;
  }

  function keepJob(j: Job) {
    setJobs((prev) => ({ ...prev, [j.id]: j }));
    try {
      localStorage.setItem(JOB_KEY(j.id), JSON.stringify(j));
    } catch {
      /* zu groß */
    }
  }

  function keepProbe(p: Probe) {
    setProbes((prev) => ({ ...prev, [p.id]: p }));
    try {
      localStorage.setItem(`langvas:probe:${p.id}`, JSON.stringify(p));
    } catch {
      /* liegt in der Datenbank */
    }
  }

  async function loop<T extends { status: string }>(start: T, next: (cur: T) => Promise<T>, open: (cur: T) => boolean) {
    let cur = start;
    let failures = 0;
    while (open(cur)) {
      try {
        cur = await next(cur);
        failures = 0;
      } catch (e) {
        if (++failures >= 3) {
          setError(e instanceof Error ? e.message : String(e));
          return;
        }
      }
    }
  }

  async function runAll(js: Job[], ps: Probe[]) {
    running.current = true;
    await Promise.all([
      ...js.map((j) =>
        loop(j, async (cur) => {
          const n = await post<Job>("/api/jobs/step", { job: cur });
          keepJob(n);
          return n;
        }, (cur) => cur.status === "queued" || cur.status === "running"),
      ),
      ...ps.map((p) =>
        loop(p, async (cur) => {
          const { probe } = await post<{ probe: Probe }>("/api/probe/step", withDb ? { id: cur.id } : { probe: cur });
          keepProbe(probe);
          return probe;
        }, (cur) => cur.status === "running"),
      ),
    ]);
    running.current = false;
    setState((s) => (s && s.phase === "running" ? { ...s, phase: "rate" } : s));
  }

  async function start() {
    if (!state) return;
    setError(null);
    try {
      const cases: Case[] = [];
      const js: Job[] = [];
      const ps: Probe[] = [];
      for (const c of state.cases) {
        const document = c.document ? { name: c.document.name, text: c.document.text, truncated: c.document.truncated } : undefined;
        // Alte Pipeline: nur Plakat, kann keine Referenzen lesen
        const job = await post<Job>("/api/jobs/step", { briefing: c.text.trim(), document, kitId: c.kitId, formats: ["poster-a4"] });
        keepJob(job);
        js.push(job);
        const batchId = `bt${Date.now().toString(36)}${c.id}`;
        const created: Probe[] = [];
        for (let i = 1; i <= NEW_PER_CASE; i++) {
          const { probe } = await post<{ probe: Probe }>("/api/probe/step", { client: PROBE_CLIENT, text: c.text.trim(), kitId: c.kitId, refs: c.refs.length ? c.refs : undefined, document, variant: { index: i, of: NEW_PER_CASE }, batchId });
          keepProbe(probe);
          created.push(probe);
        }
        ps.push(...created);
        const order = shuffle(["old", ...created.map((p) => p.id)]);
        cases.push({ ...c, jobId: job.id, probeIds: created.map((p) => p.id), order, sendable: {} });
      }
      setState({ phase: "running", cases });
      void runAll(js, ps);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  if (!state) return null;
  const ready = state.cases.every((c) => c.text.trim().length >= MIN_TEXT || c.document);
  const setCase = (id: string, patch: Partial<Case>) => setState((s) => (s ? { ...s, cases: s.cases.map((c) => (c.id === id ? { ...c, ...patch } : c)) } : s));
  const rated = state.cases.every((c) => c.pick && (c.order ?? []).every((k) => c.sendable?.[k] !== undefined));
  const result = state.phase === "reveal" ? evaluate(state.cases, jobs, probes) : null;

  return (
    <div className="lv-abn lv-blind">
      <header className="lv-abn-head">
        <div>
          <div className="lv-abn-brand"><span className="lv-logo-dot" /> Open Canvas</div>
          <h1>Blindtest: alter Weg gegen Bild zuerst</h1>
          <p className="lv-abn-sub">
            Drei eigene Briefings. Pro Briefing entsteht ein Plakat mit dem alten Weg und {NEW_PER_CASE} mit dem neuen. Du siehst sie gemischt und ohne Namen, wählst pro Briefing
            das, das du nehmen würdest, und sagst bei jedem, ob es mit höchstens drei kleinen Änderungen sendefähig ist. Danach wird aufgelöst.
          </p>
        </div>
        <div className="lv-abn-status">
          <span className={`lv-abn-badge ${live ? "is-live" : ""}`}>{status ? (live ? "Echte Modelle (FAL)" : "Testbetrieb, ohne FAL-Schlüssel") : "Prüft …"}</span>
          {state.phase !== "setup" && (
            <button className="lv-btn lv-btn-sm" onClick={() => { if (confirmReset()) { setState({ phase: "setup", cases: Array.from({ length: CASES }, () => emptyCase(defaultKit)) }); setJobs({}); setProbes({}); } }}>
              <Icon name="reset" size={12} /> Neuer Blindtest
            </button>
          )}
        </div>
      </header>

      {state.phase === "setup" && (
        <>
          <div className="lv-blind-cases">
            {state.cases.map((c, i) => <CaseEditor key={c.id} n={i + 1} c={c} kits={kits} onChange={(patch) => setCase(c.id, patch)} />)}
          </div>
          <div className="lv-abn-controls">
            <p className="lv-abn-muted lv-abn-note" style={{ margin: 0 }}>
              {live ? `Etwa ${fmtUsd(CASES * (NEW_PER_CASE * 0.2 + 0.03))} für alles und rund 5 Minuten; alle Läufe laufen gleichzeitig.` : "Testbetrieb: alles läuft kostenlos mit Testplakaten durch."} Der alte Weg liest keine Referenzen, das gehört zum Vergleich.
            </p>
            <span className="lv-abn-spacer" />
            <button className="lv-btn-primary" disabled={!ready || !status} onClick={() => void start()}><Icon name="sparkle" size={14} /> Blindtest starten</button>
          </div>
        </>
      )}

      {state.phase === "running" && (
        <section className="lv-abn-card" style={{ marginTop: 18 }}>
          <h2>Läuft · danach geht es direkt zur Bewertung</h2>
          <ul className="lv-abn-crit">
            {state.cases.map((c, i) => {
              const job = c.jobId ? jobs[c.jobId] : undefined;
              const ps = (c.probeIds ?? []).map((id) => probes[id]).filter(Boolean);
              return (
                <li key={c.id}>
                  <span className="lv-abn-verdict is-open"><Icon name="loader" size={12} className="lv-spin" /></span>
                  <span className="lv-abn-crit-text">
                    Briefing {i + 1}: {c.text.slice(0, 80) || c.document?.name}
                    <small>Plakate fertig: {[job && (job.status === "done" || job.status === "needs_review" || job.status === "failed") ? 1 : 0, ...ps.map((p) => (p.status !== "running" ? 1 : 0))].reduce((a, b) => a + b, 0)} von {1 + NEW_PER_CASE}</small>
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="lv-abn-muted">Die Seite kann offen bleiben; ein Neuladen setzt fort.</p>
        </section>
      )}

      {(state.phase === "rate" || state.phase === "reveal") && (
        <>
          {state.cases.map((c, i) => (
            <section key={c.id} className="lv-abn-card lv-blind-case">
              <h2>Briefing {i + 1}</h2>
              <p className="lv-abn-brief">{c.text || `Dokument „${c.document?.name}“`}{c.refs.length ? ` · ${c.refs.length} ${c.refs.length === 1 ? "Referenz" : "Referenzen"}` : ""}</p>
              <div className="lv-blind-row">
                {(c.order ?? []).map((k, j) => (
                  <Poster
                    key={k}
                    letter={LETTERS[j]}
                    label={state.phase === "reveal" ? labelOf(k, c, probes) : undefined}
                    job={k === "old" && c.jobId ? jobs[c.jobId] : undefined}
                    probe={k !== "old" ? probes[k] : undefined}
                    picked={c.pick === k}
                    sendable={c.sendable?.[k]}
                    locked={state.phase === "reveal"}
                    onPick={() => setCase(c.id, { pick: k })}
                    onSendable={(v) => setCase(c.id, { sendable: { ...(c.sendable ?? {}), [k]: v } })}
                  />
                ))}
              </div>
            </section>
          ))}
          {state.phase === "rate" && (
            <div className="lv-abn-controls">
              <p className="lv-abn-muted lv-abn-note" style={{ margin: 0 }}>{rated ? "Alles bewertet." : "Pro Briefing ein Plakat wählen und bei jedem sagen, ob es sendefähig ist."}</p>
              <span className="lv-abn-spacer" />
              <button className="lv-btn-primary" disabled={!rated} onClick={() => setState({ ...state, phase: "reveal" })}><Icon name="eye" size={14} /> Auflösen</button>
            </div>
          )}
          {result && (
            <section className="lv-abn-card" style={{ marginTop: 16 }}>
              <h2>Ergebnis gegen die Gewinnkriterien</h2>
              <ul className="lv-abn-crit">
                {result.criteria.map((r) => (
                  <li key={r.label}>
                    <span className={`lv-abn-verdict is-${r.ok ? "ok" : "fail"}`}><Icon name={r.ok ? "check" : "x"} size={12} /></span>
                    <span className="lv-abn-crit-text">{r.label}<small>{r.detail}</small></span>
                    <b>{r.value}</b>
                  </li>
                ))}
              </ul>
              <p className="lv-abn-muted">{result.judgeNote}</p>
              <button className="lv-btn" onClick={async () => { await navigator.clipboard.writeText(report(state.cases, jobs, probes, result)); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
                <Icon name={copied ? "check" : "file"} size={14} /> {copied ? "Kopiert" : "Bericht kopieren"}
              </button>
            </section>
          )}
        </>
      )}
      {error && <p className="lv-abn-bad">Fehler: {error}</p>}
    </div>
  );
}

function confirmReset(): boolean {
  return typeof window !== "undefined" && window.confirm("Neuen Blindtest anfangen? Die Bewertung dieses Tests geht verloren.");
}

function shuffle<T>(list: T[]): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function CaseEditor({ n, c, kits, onChange }: { n: number; c: Case; kits: KitItem[]; onChange: (patch: Partial<Case>) => void }) {
  const att = useAttachments();
  const file = useRef<HTMLInputElement>(null);
  const doc = useRef<HTMLInputElement>(null);
  const refKey = att.refs.map((r) => r.src).join("|");

  useEffect(() => {
    onChange({ refs: att.refs, document: att.doc ? { name: att.doc.name, text: att.doc.text, truncated: att.doc.truncated } : undefined });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refKey, att.doc?.name]);

  return (
    <section className="lv-abn-card lv-blind-input" onDragOver={(e) => e.preventDefault()} onDrop={(e) => att.drop(e)}>
      <h2>Briefing {n}</h2>
      <textarea className="lv-briefing" rows={5} value={c.text} onChange={(e) => onChange({ text: e.target.value })} onPaste={(e) => att.paste(e)} placeholder="Wie im echten Alltag: Anlass, Datum, Ort, Wunsch zum Look. Bilder und Links kannst du einfügen oder hineinziehen." />
      {(att.attachments.length > 0 || att.doc) && (
        <ul className="lv-cmp-atts">
          {att.attachments.map((a, i) => (
            <li key={a.key} className={`lv-cmp-ref is-${a.status}`} title={a.error ?? a.ref?.source ?? a.label}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {a.preview ? <img src={a.preview} alt={`Referenz ${i + 1}`} /> : <span className="lv-cmp-ref-ph"><Icon name={a.status === "loading" ? "loader" : "alert"} size={14} className={a.status === "loading" ? "lv-spin" : undefined} /></span>}
              <span className="lv-cmp-ref-n">{i + 1}</span>
              <button aria-label="Entfernen" onClick={() => att.remove(a.key)}><Icon name="x" size={10} /></button>
            </li>
          ))}
          {att.doc && <li className="lv-doc-chip"><Icon name="file" size={13} /> {att.doc.name}<button className="lv-flag-btn" aria-label="Dokument entfernen" onClick={att.clearDoc}><Icon name="x" size={12} /></button></li>}
        </ul>
      )}
      <div className="lv-blind-tools">
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={(e) => (e.target.files && att.attachFiles(e.target.files), (e.target.value = ""))} />
        <input ref={doc} type="file" accept=".docx,.pdf,.txt,.md" hidden onChange={(e) => (void att.attachDocument(e.target.files?.[0]), (e.target.value = ""))} />
        <button className="lv-btn lv-btn-sm" onClick={() => file.current?.click()}><Icon name="image" size={12} /> Referenz</button>
        <button className="lv-btn lv-btn-sm" onClick={() => doc.current?.click()}><Icon name="file" size={12} /> Dokument</button>
        <span className="lv-abn-spacer" />
        <select className="lv-select" value={c.kitId} onChange={(e) => onChange({ kitId: e.target.value })} aria-label="Design System">
          {kits.map((k) => <option key={k.id} value={k.id}>{k.isDesignSystem ? k.name : "Ohne Design System"}</option>)}
        </select>
      </div>
      {att.error && <small className="lv-abn-bad">{att.error}</small>}
    </section>
  );
}

function Poster({ letter, label, job, probe, picked, sendable, locked, onPick, onSendable }: {
  letter: string; label?: string; job?: Job; probe?: Probe; picked: boolean; sendable?: boolean; locked: boolean; onPick: () => void; onSendable: (v: boolean) => void;
}) {
  const H = 380;
  const design = job?.result?.design;
  const page = design?.pages.find((p) => p.format === "poster-a4") ?? design?.pages[0];
  const src = probe?.routes.A.preview;
  const failed = (job && job.status === "failed") || (probe && probe.status === "failed");
  const reason = job ? Object.values(job.steps).find((st) => st.error)?.error : (probe ? probe.routes.A.error ?? Object.values(probe.steps).find((st) => st.error)?.error : undefined);
  return (
    <figure className={`lv-blind-poster ${picked ? "is-picked" : ""}`}>
      <div className="lv-blind-frame" style={{ height: H, width: Math.round((H * 210) / 297) }}>
        {page && design ? (
          <PageRenderer design={design} kit={getBrandKit(design.brandKit)} page={page} scale={H / page.height} mode="edit" />
        ) : src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt={`Plakat ${letter}`} />
        ) : (
          <span className="lv-abn-muted lv-blind-fail">{failed ? <>Fehlgeschlagen{reason ? <small>{reason}</small> : null}</> : "kein Bild"}</span>
        )}
      </div>
      <figcaption>
        <b>Plakat {letter}{label ? ` · ${label}` : ""}</b>
        <div className="lv-blind-votes">
          <button className={`lv-probe-chip ${picked ? "is-active" : ""}`} disabled={locked} onClick={onPick}><Icon name="check" size={12} /> Würde ich nehmen</button>
          <span className="lv-abn-muted">Sendefähig?</span>
          <button className={`lv-probe-chip ${sendable === true ? "is-active" : ""}`} disabled={locked} onClick={() => onSendable(true)}>Ja</button>
          <button className={`lv-probe-chip ${sendable === false ? "is-active" : ""}`} disabled={locked} onClick={() => onSendable(false)}>Nein</button>
        </div>
      </figcaption>
    </figure>
  );
}

function labelOf(k: string, c: Case, probes: Record<string, Probe>): string {
  if (k === "old") return "alter Weg";
  const p = probes[k];
  const best = recommendedVariant((c.probeIds ?? []).map((id) => probes[id]).filter(Boolean));
  const score = p?.routes.A.score;
  return `neu, Variante ${p?.variant?.index ?? "?"}${score ? ` · Bewertung ${score.total.toFixed(1).replace(".", ",")}` : ""}${best?.id === k ? " · empfohlen" : ""}`;
}

interface Result { criteria: { label: string; detail: string; value: string; ok: boolean }[]; judgeNote: string }

function evaluate(cases: Case[], jobs: Record<string, Job>, probes: Record<string, Probe>): Result {
  const newWins = cases.filter((c) => c.pick && c.pick !== "old").length;
  const newKeys = cases.flatMap((c) => (c.probeIds ?? []).map((id) => ({ c, id })));
  const sendableNew = newKeys.filter(({ c, id }) => c.sendable?.[id]).length;
  const oldSendable = cases.filter((c) => c.sendable?.old).length;
  const runs = cases.map((c) => {
    const ps = (c.probeIds ?? []).map((id) => probes[id]).filter(Boolean);
    const cost = ps.reduce((s, p) => s + p.costUsd, 0);
    const ms = ps.length ? Math.max(...ps.map((p) => p.updatedAt)) - Math.min(...ps.map((p) => p.createdAt)) : 0;
    return { cost, min: ms / 60000, complete: ps.every((p) => p.costComplete) };
  });
  const maxCost = Math.max(0, ...runs.map((r) => r.cost));
  const maxMin = Math.max(0, ...runs.map((r) => r.min));
  const needSendable = Math.ceil((newKeys.length * 2) / 3);
  // Trifft die Bewertung deine Wahl unter den neuen Plakaten?
  const judged = cases.filter((c) => c.pick && c.pick !== "old");
  const agree = judged.filter((c) => recommendedVariant((c.probeIds ?? []).map((id) => probes[id]).filter(Boolean))?.id === c.pick).length;
  void jobs;
  return {
    criteria: [
      { label: "Neu auf Platz 1", detail: `Mindestens in ${Math.ceil((cases.length * 2) / 3)} von ${cases.length} Briefings`, value: `${newWins} von ${cases.length}`, ok: newWins >= Math.ceil((cases.length * 2) / 3) },
      { label: "Neue Plakate sendefähig", detail: `Mindestens ${needSendable} von ${newKeys.length} (alter Weg: ${oldSendable} von ${cases.length})`, value: `${sendableNew} von ${newKeys.length}`, ok: sendableNew >= needSendable },
      { label: "Kosten pro Lauf", detail: `${NEW_PER_CASE} Varianten zusammen, Ziel unter 1 € (streng gerechnet als ${MAX_USD_PER_RUN} $)${runs.every((r) => r.complete) ? "" : "; nicht jeder Baustein meldet seinen Preis"}`, value: `bis ${fmtUsd(maxCost)}`, ok: maxCost < MAX_USD_PER_RUN },
      { label: "Zeit pro Lauf", detail: `Ziel unter ${MAX_MIN_PER_RUN} Minuten, Varianten gleichzeitig`, value: `bis ${maxMin.toFixed(1).replace(".", ",")} Min.`, ok: maxMin < MAX_MIN_PER_RUN },
    ],
    judgeNote: judged.length ? `Die automatische Bewertung hat in ${agree} von ${judged.length} Fällen dieselbe neue Variante empfohlen, die du gewählt hast.` : "Du hast überall den alten Weg gewählt; die automatische Bewertung lässt sich so nicht vergleichen.",
  };
}

function report(cases: Case[], jobs: Record<string, Job>, probes: Record<string, Probe>, result: Result): string {
  const lines = ["# Blindtest: alter Weg gegen Bild zuerst", ""];
  for (const r of result.criteria) lines.push(`- ${r.ok ? "✓" : "✗"} ${r.label}: ${r.value} (${r.detail})`);
  lines.push(`- ${result.judgeNote}`, "");
  cases.forEach((c, i) => {
    lines.push(`## Briefing ${i + 1}`, c.text || `Dokument ${c.document?.name}`, c.refs.length ? `${c.refs.length} Referenz(en)` : "ohne Referenz", `Design System: ${c.kitId}`);
    for (const k of c.order ?? []) {
      const label = labelOf(k, c, probes);
      const p = k === "old" ? undefined : probes[k];
      const j = k === "old" && c.jobId ? jobs[c.jobId] : undefined;
      lines.push(`- ${label}: ${c.pick === k ? "gewählt, " : ""}sendefähig ${c.sendable?.[k] ? "ja" : "nein"}${p ? `, ${fmtUsd(p.costUsd)}${p.routes.A.score?.weakness ? `, Schwäche laut Bewertung: ${p.routes.A.score.weakness}` : ""}` : j?.result?.judge ? `, alter Judge ${j.result.judge.weighted.toFixed(2)}` : ""}`);
    }
    lines.push("");
  });
  return lines.join("\n");
}
