"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DsQuestion } from "@/design-system/extract/decide";
import type { DsRun, DsStep } from "@/design-system/extract/run";
import type { DsImage, SiteCrop } from "@/design-system/extract/types";
import { Board, lum, weightName } from "./Board";
import { CorrectPanel, Explainer, Learned, type FocusKind } from "./Correct";
import s from "./ds.module.css";

/**
 * Design System einrichten, Flow 3 v2 (Figma N1 bis N3):
 *   N1 Quelle wählen → N2 Open Canvas liest (Board wächst live) → N3 kurz entscheiden.
 * Der Browser stößt die Schritte nacheinander an; jeder Schritt speichert den Lauf,
 * deshalb geht ein Neuladen (?id=ds-…) an derselben Stelle weiter.
 */

const STEPS: DsStep[] = ["measure", "look", "texts", "decide"];
const WEIGHT: Record<DsStep, number> = { measure: 40, look: 25, texts: 25, decide: 10 };
const EXPECT_MS: Record<DsStep, number> = { measure: 25_000, look: 22_000, texts: 22_000, decide: 1_500 };
const FLOW = ["Quelle", "Lesen", "Entscheiden", "Skills & Regeln", "Testen"];

const nextStep = (r: DsRun) => STEPS.find((k) => r.steps[k].status !== "done") ?? null;
const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

async function fileToDataUrl(file: File, asLogo: boolean): Promise<string> {
  if (file.type === "image/svg+xml") {
    return await new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(String(fr.result));
      fr.onerror = () => rej(new Error("Datei nicht lesbar"));
      fr.readAsDataURL(file);
    });
  }
  const bmp = await createImageBitmap(file);
  const max = 1600;
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k);
  c.height = Math.round(bmp.height * k);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  return asLogo ? c.toDataURL("image/png") : c.toDataURL("image/jpeg", 0.88);
}

export function DsSetup({ initialId }: { initialId: string | null }) {
  const [run, setRun] = useState<DsRun | null>(null);
  const [url, setUrl] = useState("");
  const [uploads, setUploads] = useState<DsImage[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [halted, setHalted] = useState(false);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [tick, setTick] = useState(0);
  const [last, setLast] = useState<{ id: string; host: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [focus, setFocus] = useState<FocusKind | null>(null);
  const [explainQ, setExplainQ] = useState<string | null>(null);
  const [generalOpen, setGeneralOpen] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const urlRef = useRef<HTMLInputElement>(null);
  const driving = useRef(false);
  const [active, setActive] = useState<{ step: DsStep; at: number } | null>(null);

  // Lauf laden (Neuladen oder Link)
  useEffect(() => {
    try {
      const l = JSON.parse(localStorage.getItem("langvas:ds:last") ?? "null");
      if (l?.id && l.id !== initialId) setLast(l);
    } catch {}
    if (!initialId) return;
    fetch(`/api/ds/runs/${initialId}`)
      .then((r) => r.json())
      .then((j) => (j.run ? setRun(j.run) : setError(j.error ?? "Lauf nicht gefunden")))
      .catch(() => setError("Lauf konnte nicht geladen werden"));
    try {
      setSkipped(new Set(JSON.parse(localStorage.getItem(`langvas:ds:skip:${initialId}`) ?? "[]")));
    } catch {}
  }, [initialId]);

  // Schritte nacheinander ausführen
  const drive = useCallback(async (start: DsRun) => {
    if (driving.current) return;
    driving.current = true;
    let r = start;
    try {
      for (let guard = 0; guard < 40; guard++) {
        const step = nextStep(r);
        if (!step) break;
        setActive((a) => (a?.step === step ? a : { step, at: Date.now() }));
        const res = await fetch(`/api/ds/runs/${r.id}/step`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ step }) });
        const j = await res.json().catch(() => ({}));
        if (j.run) {
          r = j.run;
          setRun(r);
        }
        if (res.status === 409) {
          // Läuft in einer anderen Registerkarte: nachfragen statt doppelt bezahlen
          await sleep(2000);
          const g = await fetch(`/api/ds/runs/${r.id}`).then((x) => x.json()).catch(() => null);
          if (g?.run) {
            r = g.run;
            setRun(r);
          }
          continue;
        }
        if (!res.ok) {
          setError(
            res.status === 504 || res.status === 502
              ? `${labelOf(step)} hat zu lange gedauert. „Nochmal versuchen“ startet den Schritt neu (nach spätestens zwei Minuten).`
              : r.steps[step]?.error ? `${labelOf(step)} hat nicht geklappt: ${r.steps[step].error}` : (j.error ?? "Das hat nicht geklappt"),
          );
          setHalted(true);
          break;
        }
      }
    } catch {
      setError("Verbindung unterbrochen. Neu laden setzt an derselben Stelle fort.");
      setHalted(true);
    } finally {
      driving.current = false;
    }
  }, []);

  useEffect(() => {
    if (run && nextStep(run) && !halted && !driving.current) void drive(run);
  }, [run, halted, drive]);

  const reading = !!run && !!nextStep(run);
  useEffect(() => {
    if (!reading) return;
    const t = setInterval(() => setTick((x) => x + 1), 500);
    return () => clearInterval(t);
  }, [reading]);

  const start = async () => {
    setError(null);
    if (/figma\.com/i.test(url)) return setError("Figma als Quelle kommt bald. Gib fürs Erste die Website der Marke an.");
    if (url.trim().length < 4) return setError("Bitte die Website der Marke angeben, z. B. marke.de");
    setBusy("start");
    try {
      const res = await fetch("/api/ds/runs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ url: url.trim(), uploads }) });
      const j = await res.json();
      if (!res.ok || !j.run) throw new Error(j.error ?? "Konnte nicht starten");
      const r: DsRun = j.run;
      localStorage.setItem("langvas:ds:last", JSON.stringify({ id: r.id, host: hostOf(r.input.url) }));
      window.history.replaceState(null, "", `/design-system/neu?id=${r.id}`);
      setHalted(false);
      setRun(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Konnte nicht starten");
    } finally {
      setBusy(null);
    }
  };

  const addFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setError(null);
    for (const f of Array.from(files).slice(0, 12 - uploads.length)) {
      if (!/^image\//.test(f.type)) {
        setError(`${f.name}: PDF und Guidelines kommen bald. Fürs Erste gehen Bilder und Logos (PNG, JPG, SVG).`);
        continue;
      }
      setBusy(`upload:${f.name}`);
      try {
        const asLogo = /logo/i.test(f.name) || f.type === "image/svg+xml";
        const dataUrl = await fileToDataUrl(f, asLogo);
        const res = await fetch("/api/ds/upload", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dataUrl, name: f.name, logo: asLogo }) });
        const j = await res.json();
        if (!res.ok || !j.image) throw new Error(j.error ?? "Upload fehlgeschlagen");
        setUploads((u) => [...u, j.image]);
      } catch (e) {
        setError(`${f.name}: ${e instanceof Error ? e.message : "Upload fehlgeschlagen"}`);
      }
    }
    setBusy(null);
  };

  const retry = () => {
    setError(null);
    setHalted(false);
  };

  // Entscheidungen
  const allDone = !!run && !nextStep(run);
  const open = useMemo(() => (allDone && run ? run.questions.filter((q) => !q.answer && !skipped.has(q.id)) : []), [allDone, run, skipped]);
  const deciding = open.length > 0;
  const q: DsQuestion | null = open[0] ?? null;
  const qIndex = q && run ? run.questions.indexOf(q) : -1;

  const choose = async (qq: DsQuestion) => {
    if (!run) return;
    const optionId = picked[qq.id] ?? qq.recommended;
    setBusy(`answer:${qq.id}`);
    setError(null);
    try {
      const res = await fetch(`/api/ds/runs/${run.id}/answer`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ questionId: qq.id, optionId }) });
      const j = await res.json();
      if (!res.ok || !j.run) throw new Error(j.error ?? "Antwort nicht gespeichert");
      setRun(j.run);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Antwort nicht gespeichert");
    } finally {
      setBusy(null);
    }
  };

  const skip = (qq: DsQuestion) => {
    if (!run) return;
    const next = new Set(skipped).add(qq.id);
    setSkipped(next);
    localStorage.setItem(`langvas:ds:skip:${run.id}`, JSON.stringify([...next]));
  };

  const [published, setPublished] = useState<"idle" | "busy" | "done">("idle");
  const publish = async () => {
    if (!run) return;
    setPublished("busy");
    const res = await fetch(`/api/ds/runs/${run.id}/publish`, { method: "POST" }).catch(() => null);
    setPublished(res?.ok ? "done" : "idle");
  };
  const copyModel = async () => {
    if (!run?.essence) return;
    await navigator.clipboard.writeText(JSON.stringify(run.essence, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const restart = () => {
    window.history.replaceState(null, "", "/design-system/neu");
    setRun(null);
    setUploads([]);
    setUrl("");
    setError(null);
    setHalted(false);
    setPicked({});
    setSkipped(new Set());
    setFocus(null);
  };

  // Fortschritt in Prozent: fertige Schritte voll, laufender nach erwarteter Dauer (höchstens 90 %)
  const percent = useMemo(() => {
    if (!run) return 0;
    let p = 0;
    for (const k of STEPS) {
      const st = run.steps[k];
      if (st.status === "done") p += WEIGHT[k];
      else if (k === nextStep(run) && !halted) {
        const since = active?.step === k ? active.at : st.startedAt ? Date.parse(st.startedAt) : Date.now();
        p += WEIGHT[k] * Math.min(0.9, Math.max(0.03, (Date.now() - since) / EXPECT_MS[k]));
      }
    }
    return Math.min(100, Math.round(p));
  }, [run, tick, halted, active]); // eslint-disable-line react-hooks/exhaustive-deps

  const flowAt = !run ? 0 : reading || halted && !allDone ? 1 : deciding ? 2 : 3;
  const name = run?.brand?.name ?? (run ? hostOf(run.input.url) : "");

  return (
    <div className={s.app}>
      <header className={s.top}>
        <div className={s.topLeft}>
          <Link href="/new" className={s.close} aria-label="Schließen">
            ✕
          </Link>
          Design System einrichten
        </div>
        <nav className={s.stepper}>
          {FLOW.map((label, i) => (
            <span key={label} style={{ display: "contents" }}>
              {i > 0 && <span className={s.stepLine} />}
              <span className={`${s.step} ${i < flowAt ? s.stepDone : i === flowAt ? s.stepNow : ""}`}>
                <span className={s.stepNum}>{i < flowAt ? "✓" : i + 1}</span>
                {label}
              </span>
            </span>
          ))}
        </nav>
        <Link href="/new" className={s.topRight} title={run ? "Der Lauf bleibt gespeichert. Über den Link dieser Seite geht es weiter." : undefined}>
          Später fortsetzen
        </Link>
      </header>

      <div className={s.body}>
        <section className={s.left}>
          {run && focus && run.essence && <CorrectPanel run={run} focus={focus} onRun={setRun} onBack={() => setFocus(null)} />}

          {!focus && !run && !initialId && (
            <>
              <span className={s.badge}>Schritt 1 von 5 · ca. 3 Minuten</span>
              <h1 className={s.h1}>Wo lebt deine Marke?</h1>
              <p className={s.sub}>Gib eine Quelle an. Open Canvas baut daraus dein Design System, du musst nichts abtippen.</p>
              <form
                className={s.urlRow}
                onSubmit={(e) => {
                  e.preventDefault();
                  void start();
                }}
              >
                <input ref={urlRef} className={s.urlInput} value={url} onChange={(e) => setUrl(e.target.value)} placeholder="website-deiner-marke.de" autoFocus />
                <button className={s.send} disabled={!!busy || url.trim().length < 4} aria-label="Einlesen starten">
                  {busy === "start" ? <span className={s.spinner} style={{ width: 16, height: 16, borderWidth: 2, borderColor: "rgba(255,255,255,.4)", borderTopColor: "#fff" }} /> : "→"}
                </button>
              </form>
              <div className={s.label}>Oder Quelle wählen</div>
              <div className={s.sources}>
                <button className={s.source} disabled>
                  <span className={s.soon}>bald</span>
                  <div className={s.sourceIcon}>◆</div>
                  <div className={s.sourceName}>Figma</div>
                  <div className={s.sourceHint}>am genauesten</div>
                </button>
                <button className={`${s.source} ${s.sourceOn}`} onClick={() => urlRef.current?.focus()}>
                  <div className={s.sourceIcon}>◎</div>
                  <div className={s.sourceName}>Website</div>
                  <div className={s.sourceHint}>Schnellstart</div>
                </button>
                <button className={s.source} disabled>
                  <span className={s.soon}>bald</span>
                  <div className={s.sourceIcon}>{"</>"}</div>
                  <div className={s.sourceName}>Code</div>
                  <div className={s.sourceHint}>GitHub, GitLab</div>
                </button>
                <button className={s.source} disabled>
                  <span className={s.soon}>bald</span>
                  <div className={s.sourceIcon}>⇄</div>
                  <div className={s.sourceName}>MCP</div>
                  <div className={s.sourceHint}>eigener Server</div>
                </button>
                <button className={`${s.source} ${uploads.length ? s.sourceOn : ""}`} onClick={() => fileRef.current?.click()} disabled={!!busy}>
                  <div className={s.sourceIcon}>▤</div>
                  <div className={s.sourceName}>Dateien</div>
                  <div className={s.sourceHint}>Logos und Bilder</div>
                </button>
              </div>
              <input ref={fileRef} type="file" accept="image/*,.svg" multiple hidden onChange={(e) => void addFiles(e.target.files).then(() => (e.target.value = ""))} />
              {(uploads.length > 0 || busy?.startsWith("upload:")) && (
                <div className={s.files}>
                  {uploads.map((u) => (
                    <span key={u.id} className={s.file}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={u.src} alt="" />
                      {u.origin.replace(/^Logo: /, "").slice(0, 28)}
                      {/logo/i.test(u.origin) && <span className={s.rec} style={{ margin: 0 }}>Logo</span>}
                      <button className={s.fileX} onClick={() => setUploads((x) => x.filter((y) => y.id !== u.id))} aria-label="Entfernen">
                        ✕
                      </button>
                    </span>
                  ))}
                  {busy?.startsWith("upload:") && <span className={s.file}>lädt {busy.slice(7, 30)} …</span>}
                </div>
              )}
              <p className={s.tip}>Tipp: Du kannst mehrere Quellen kombinieren. Website plus Logo-Datei und ein paar typische Bilder ergeben das genaueste Bild. Dateien mit „logo“ im Namen gelten als Logo.</p>
              {last && (
                <p className={s.tip} style={{ marginTop: 8 }}>
                  <a href={`/design-system/neu?id=${last.id}`}>Letztes Einlesen öffnen ({last.host})</a>
                </p>
              )}
            </>
          )}

          {!run && initialId && !error && <span className={s.spinner} />}

          {!focus && run && (reading || (halted && !allDone)) && (
            <>
              <h1 className={s.h1}>
                Open Canvas lernt
                <br />
                {name} kennen …
              </h1>
              <p className={s.sub}>Das dauert etwa eine Minute. Du kannst zusehen oder schon mal Kaffee holen.</p>
              <div className={s.chips}>
                <span className={s.chip}>
                  {hostOf(run.input.url)} {run.steps.measure.status === "done" ? <span className={s.check}>✓</span> : <span className={s.spinner} style={{ width: 10, height: 10, borderWidth: 2 }} />}
                </span>
                {run.input.uploads.length > 0 && (
                  <span className={s.chip}>
                    {run.input.uploads.length} Datei{run.input.uploads.length > 1 ? "en" : ""} <span className={s.check}>✓</span>
                  </span>
                )}
              </div>
              <div className={s.percent}>
                <span className={s.percentNum}>{percent} %</span>
                <span className={s.percentLabel}>gelesen</span>
              </div>
              <div className={s.bar}>
                <div className={s.barFill} style={{ width: `${percent}%` }} />
              </div>
              <div className={s.findings}>
                {findings(run, halted).map((f, i) => (
                  <div key={i} className={`${s.finding} ${f.done ? "" : s.findingRun}`}>
                    <span className={`${s.dot} ${f.done ? s.dotDone : s.dotRun}`}>{f.done ? "✓" : "…"}</span>
                    {f.text}
                  </div>
                ))}
              </div>
              {funFact(run) && (
                <div className={s.fact}>
                  <span className={s.factIcon}>✦</span>
                  <div>
                    <div className={s.factTitle}>Schon gewusst?</div>
                    <div className={s.factText}>{funFact(run)}</div>
                  </div>
                </div>
              )}
            </>
          )}

          {!focus && run && deciding && q && (
            <>
              <span className={s.badge}>
                Entscheidung {qIndex + 1} von {run.questions.length}
              </span>
              <h1 className={s.h1}>{q.title}</h1>
              <p className={s.sub}>{q.sub}</p>
              <QuestionPictures q={q} run={run} />
              <div className={s.options} style={{ gridTemplateColumns: q.options.length === 2 || q.options.some((o) => o.swatch || o.image) ? "repeat(2, 1fr)" : "1fr" }}>
                {q.options.map((o) => {
                  const on = explainQ !== q.id && (picked[q.id] ?? q.recommended) === o.id;
                  return (
                    <button key={o.id} className={`${s.option} ${on ? s.optionOn : ""}`} onClick={() => { setPicked((p) => ({ ...p, [q.id]: o.id })); setExplainQ(null); }}>
                      <OptionPreview o={o} run={run} />
                      <div className={s.optionBody}>
                        <div className={s.optionLabel}>{o.label}</div>
                        {o.detail && o.detail !== o.text && <div className={s.optionDetail}>{o.detail}</div>}
                        {o.id === q.recommended && <span className={s.rec}>Empfehlung</span>}
                      </div>
                      <span className={s.radio}>{on ? "✓" : ""}</span>
                    </button>
                  );
                })}
                <button className={`${s.option} ${explainQ === q.id ? s.optionOn : ""}`} onClick={() => setExplainQ(explainQ === q.id ? null : q.id)} style={{ gridColumn: "1 / -1" }}>
                  <div className={s.optionBody}>
                    <div className={s.optionLabel}>Anders, ich erkläre es</div>
                    <div className={s.optionDetail}>Keine Antwort passt? Sag in eigenen Worten, wie es bei euch ist.</div>
                  </div>
                  <span className={s.radio}>{explainQ === q.id ? "✓" : ""}</span>
                </button>
              </div>
              {explainQ === q.id && (
                <div style={{ marginBottom: 18 }}>
                  <Explainer key={q.id} run={run} target={{ kind: "question", id: q.id }} onRun={setRun} cta="Übernehmen und weiter" onDone={() => setExplainQ(null)} />
                </div>
              )}
              {q.evidence.length > 0 && <div className={s.evidence}>Beleg: {q.evidence.join(" · ")}</div>}
              <div className={s.actions} style={explainQ === q.id ? { display: "none" } : undefined}>
                <button className={s.btnPrimary} onClick={() => void choose(q)} disabled={!!busy}>
                  {busy === `answer:${q.id}` ? "Speichert …" : "Weiter"}
                </button>
                <button className={s.btn} onClick={() => skip(q)} disabled={!!busy} title="Die Empfehlung gilt, bis du es später änderst.">
                  Überspringen
                </button>
              </div>
              {open[1] && <div className={s.next}>Nächste: {open[1].title}</div>}
              <p className={s.next}>Stimmt im Board rechts etwas nicht? Klick auf die Kachel und erklär es.</p>
            </>
          )}

          {!focus && run && allDone && !deciding && (
            <>
              <span className={`${s.badge} ${run.essenceErrors.length ? s.badgeAmber : ""}`}>Eingelesen · {Math.round(totalMs(run) / 1000)} Sekunden</span>
              <h1 className={s.h1}>{name} ist eingelesen</h1>
              <p className={s.sub}>Das Brand Board rechts ist euer Marken-Modell. Jede Angabe weiß, woher sie kommt: gemessen, gelesen oder von dir bestätigt.</p>
              <div className={s.summary}>
                {summary(run).map((line, i) => (
                  <div key={i} className={s.finding}>
                    <span className={`${s.dot} ${line.warn ? s.dotRun : s.dotDone}`}>{line.warn ? "!" : "✓"}</span>
                    {line.text}
                  </div>
                ))}
              </div>
              <p className={s.boardHint}>Stimmt etwas nicht? Klick rechts auf eine Kachel und erklär es in eigenen Worten, z. B. dass eine Farbe nur saisonal ist.</p>
              {(run.corrections ?? []).length > 0 && (
                <div className={s.notes}>
                  <div className={s.label} style={{ margin: 0 }}>Von euch erklärt ({(run.corrections ?? []).length})</div>
                  {(run.corrections ?? []).map((c) => (
                    <Learned key={c.id} run={run} c={c} onRun={setRun} onRedo={() => setGeneralOpen(true)} />
                  ))}
                </div>
              )}
              {generalOpen ? (
                <div style={{ marginBottom: 20 }}>
                  <Explainer run={run} target={{ kind: "general", about: "Allgemein" }} onRun={setRun} onDone={() => setGeneralOpen(false)} />
                </div>
              ) : (
                <button className={s.rowBtn} style={{ marginBottom: 20, alignSelf: "flex-start" }} onClick={() => setGeneralOpen(true)}>
                  Etwas anderes erklären
                </button>
              )}
              <div className={s.actions}>
                <Link className={s.btnPrimary} href={`/design-system/skills?id=${run.id}`}>
                  Weiter: Skills & Regeln
                </Link>
                <Link className={s.btn} href={`/design-system/probefahrt?id=${run.id}`}>
                  Probefahrt
                </Link>
                <button className={s.btn} onClick={() => void publish()} disabled={!run.essence || published === "busy"} title="Erscheint dann in der Design-System-Auswahl beim Generieren">
                  {published === "done" ? "In Open Canvas ✓" : published === "busy" ? "Speichert …" : "In Open Canvas nutzen"}
                </button>
                <button className={s.btn} onClick={() => void copyModel()} disabled={!run.essence}>
                  {copied ? "Kopiert" : "Modell kopieren"}
                </button>
                <button className={s.btn} onClick={restart}>
                  Neue Quelle
                </button>
              </div>
              <p className={s.next}>{published === "done" ? <>Steht jetzt in der Auswahl auf <Link href="/new">Neues Design</Link>. Vorher prüfen? Die Probefahrt erzeugt drei Pflicht-Entwürfe zum Bewerten.</> : "Die Probefahrt erzeugt drei Pflicht-Entwürfe zum Bewerten und veröffentlicht danach. Mit „In Open Canvas nutzen“ geht es auch direkt."}</p>
              <p className={s.meta}>
                Kosten {run.costUsd.toFixed(2).replace(".", ",")} $ · {run.models === "fal" ? "echte Modelle" : "Testmodus ohne Modelle"} · Lauf {run.id}
              </p>
            </>
          )}

          {error && (
            <div className={s.error}>
              <span>{error}</span>
              {halted && (
                <span style={{ display: "flex", gap: 8 }}>
                  <button className={s.btn} onClick={retry}>
                    Nochmal versuchen
                  </button>
                  {run?.steps.measure.status !== "done" && (
                    <button className={s.btn} onClick={restart}>
                      Andere Adresse
                    </button>
                  )}
                </span>
              )}
            </div>
          )}
        </section>

        <Board run={run} skipped={skipped} deciding={deciding} focus={focus} onFocus={(k) => setFocus((f) => (f === k ? null : k))} />
      </div>
    </div>
  );
}

function labelOf(step: DsStep) {
  return { measure: "Das Messen der Website", look: "Das Ansehen der Bilder", texts: "Das Lesen der Texte", decide: "Das Zuordnen" }[step];
}

function totalMs(r: DsRun) {
  return STEPS.reduce((a, k) => a + (r.steps[k].ms ?? 0), 0);
}

function findings(r: DsRun, halted: boolean): { text: string; done: boolean }[] {
  const out: { text: string; done: boolean }[] = [];
  const st = (k: DsStep) => r.steps[k].status;
  const b = r.brand;
  const m = r.measure;
  const now = nextStep(r);
  const running = (k: DsStep) => now === k && !halted;
  if (st("measure") === "done" && b && m) {
    const logoUploads = r.input.uploads.filter((u) => /logo/i.test(u.origin)).length;
    const nLogos = m.logos.length + logoUploads;
    out.push({ text: nLogos > 1 ? `${nLogos} Logos gefunden${logoUploads ? `, ${logoUploads} davon hochgeladen` : ""}` : nLogos ? "Logo gefunden" : "Kein Logo im Seitenkopf gefunden", done: true });
    const accents = b.colors.filter((c) => c.share === "accent" || c.share === "rare").length;
    out.push({ text: `${b.colors.length} Farben gemessen${accents ? `, ${accents} davon nur als Akzent` : ""}`, done: true });
    const head = b.fonts.find((f) => f.role === "Überschriften");
    const styles = new Set(b.fonts.flatMap((f) => f.weights.map((w) => `${f.family}|${w}`))).size;
    out.push({ text: head ? `${head.family} in ${styles} Stil${styles > 1 ? "en" : ""} und Titelbau erkannt` : "Schriften erkannt, keine klaren Überschriften", done: true });
  } else if (running("measure")) {
    out.push({ text: "Website wird gemessen: Farben, Schriften, Logos", done: false });
  }
  if (st("look") === "done") {
    const n = (m?.images.length ?? 0) + r.input.uploads.filter((u) => !/logo/i.test(u.origin)).length;
    out.push({ text: n ? `Bildstil aus ${n} Bild${n === 1 ? "" : "ern"} abgeleitet` : "Keine Bilder gefunden, Bildstil bleibt offen", done: true });
  } else if (running("look")) out.push({ text: "Bilder und Logos werden angesehen", done: false });
  const pages = 1 + (m?.aboutPages.length ?? 0);
  if (st("texts") === "done") {
    out.push({ text: r.texts?.stance ? "Haltung und Prinzipien abgeleitet" : "Prinzipien abgeleitet, keine klare Haltung", done: true });
    out.push({ text: `Tonalität aus ${pages} Seite${pages > 1 ? "n" : ""} gelesen`, done: true });
  } else if (running("texts")) {
    out.push({ text: "Haltung und Prinzipien werden abgeleitet", done: false });
    out.push({ text: `Tonalität wird aus ${pages} Seite${pages > 1 ? "n" : ""} gelesen`, done: false });
  }
  if (st("decide") === "done") out.push({ text: "Skills zugeordnet", done: true });
  else if (running("decide")) out.push({ text: "Skills werden zugeordnet", done: false });
  return out;
}

function funFact(r: DsRun): string | null {
  if (r.texts?.funFact) return r.texts.funFact;
  const b = r.brand;
  if (!b) return null;
  const accent = b.colors.find((c) => c.surface > 0.003 && c.surface < 0.1 && !/Weiß|grau|Schwarz/i.test(c.name));
  if (accent) return `${b.name} nutzt ${accent.name} auf nur ${Math.max(1, Math.round(accent.surface * 100))} % der Fläche. Das wird gleich eine Gewichtung.`;
  if (b.title) return `Die Überschriften sind ${Math.round(b.title.sizePx / Math.max(1, b.title.bodyPx))}-mal so groß wie der Fließtext.`;
  if (b.imageShare > 0.2) return `Bilder bedecken ${Math.round(b.imageShare * 100)} % der Startseite.`;
  return null;
}

function summary(r: DsRun): { text: string; warn?: boolean }[] {
  const e = r.essence;
  const out: { text: string; warn?: boolean }[] = [];
  if (!e) {
    out.push({ text: `Das Modell ist noch unvollständig: ${r.essenceErrors.slice(0, 2).join("; ") || "zu wenig Material"}`, warn: true });
    return out;
  }
  const head = e.fixed.fonts[0];
  out.push({ text: `${e.fixed.colors.length} Farben, ${e.fixed.fonts.length} Schrift${e.fixed.fonts.length > 1 ? "en" : ""}, ${e.fixed.logos.length} Logo${e.fixed.logos.length === 1 ? "" : "s"}` });
  out.push({ text: e.stance ? `Haltung: „${e.stance.statement.replace(/^„|“$/g, "")}“` : "Ohne Haltung, Prinzipien entscheiden" });
  out.push({ text: `${e.principles.length} Prinzip${e.principles.length > 1 ? "ien" : ""}, ${e.imageWorlds.length} Bildwelt${e.imageWorlds.length > 1 ? "en" : ""}` });
  if (head) out.push({ text: `Titel: ${e.title.font.family} ${weightName(e.title.font.weight)}, ${e.title.size}` });
  if (e.openQuestions.length) out.push({ text: `${e.openQuestions.length} Punkt${e.openQuestions.length > 1 ? "e" : ""} offen, die Empfehlung gilt so lange`, warn: true });
  if (e.notCovered.length) out.push({ text: `Nicht abgedeckt: ${e.notCovered.slice(0, 2).join(", ")}`, warn: true });
  return out;
}

/** Worum geht es? Website-Ausschnitte (blau umrahmt) und Farbfelder zu den Farben und Buttons, die die Frage nennt. */
function QuestionPictures({ q, run }: { q: DsQuestion; run: DsRun }) {
  if (q.kind === "stance" || q.kind === "logo") return null;
  const text = [q.title, q.sub, ...q.evidence, ...q.options.map((o) => `${o.label} ${o.detail}`)].join(" ");
  const palette = run.brand?.colors ?? [];
  const hexes = [...new Set([...(text.match(/#[0-9a-f]{6}\b/gi) ?? []).map((h) => h.toUpperCase()), ...q.options.flatMap((o) => (o.swatch ? [o.swatch.toUpperCase()] : []))])];
  for (const c of palette) if (c.name.length >= 4 && text.toLowerCase().includes(c.name.toLowerCase()) && !hexes.includes(c.hex.toUpperCase())) hexes.push(c.hex.toUpperCase());
  const crops: SiteCrop[] = run.measure?.crops ?? [];
  const near = (a: string, b: string) => {
    const n = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const [x, y] = [n(a), n(b)];
    return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]) < 36;
  };
  const shown: SiteCrop[] = [];
  const wantsButton = /button|knopf|cta/i.test(q.title);
  if (wantsButton) for (const c of crops.filter((c) => c.kind === "button")) if (shown.length < 2 && !shown.some((x) => near(x.hex, c.hex))) shown.push(c);
  for (const h of hexes) {
    if (shown.length >= 3) break;
    const c = crops.find((c) => near(c.hex, h) && !shown.includes(c) && (wantsButton ? true : c.kind !== "button"));
    if (c && !shown.some((x) => x.src === c.src)) shown.push(c);
  }
  if (!shown.length && !hexes.length) return null;
  const KIND = { bg: "als Fläche", text: "als Schrift", button: "als Button" } as const;
  return (
    <div className={s.qPics}>
      {shown.map((c) => (
        <figure key={c.src} className={s.qPic}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={c.src} alt={`Ausschnitt der Website: ${c.hex} ${KIND[c.kind]}`} />
          <figcaption>
            <span className={s.qSwatch} style={{ background: c.hex }} />
            {c.hex} {KIND[c.kind]}
          </figcaption>
        </figure>
      ))}
      {!shown.length && (
        <div className={s.qSwatches}>
          {hexes.slice(0, 4).map((h) => (
            <span key={h} className={s.qSwatchBig}>
              <span className={s.qSwatch} style={{ background: h }} />
              {palette.find((c) => near(c.hex, h))?.name ?? h} {h}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function OptionPreview({ o, run }: { o: DsQuestion["options"][number]; run: DsRun }) {
  const b = run.brand;
  if (o.swatch) {
    return (
      <div className={s.optionPreview} style={{ background: "#fff", border: "1px solid var(--line)", flexDirection: "column", gap: 10, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <span style={{ fontSize: 18, fontWeight: 700, fontFamily: b?.title ? `"${b.title.family}", sans-serif` : undefined, color: "#1c1c1e" }}>{b?.name ?? "Beispiel"}</span>
        <span style={{ background: o.swatch, color: "#fff", fontSize: 11, fontWeight: 600, borderRadius: 999, padding: "6px 12px" }}>Jetzt ansehen</span>
      </div>
    );
  }
  if (o.image) {
    const logo = run.measure?.logos.find((l) => l.src === o.image);
    return (
      <div className={s.optionPreview} style={{ background: logo?.onColor ?? "#f4f3f0" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={o.image} alt="" />
      </div>
    );
  }
  if (o.text) {
    const dark = [...(b?.colors ?? [])].sort((x, y) => lum(x.hex) - lum(y.hex))[0];
    return (
      <div className={s.optionPreview} style={{ background: dark && lum(dark.hex) < 0.12 ? dark.hex : "#1c1c1e", placeItems: "start", height: "auto", minHeight: 96 }}>
        <span className={s.optionQuote}>„{o.text.replace(/^„|“$/g, "")}“</span>
      </div>
    );
  }
  if (o.id === "none") {
    return (
      <div className={s.optionPreview} style={{ height: "auto", minHeight: 96, placeItems: "start" }}>
        <span className={s.optionQuote} style={{ color: "var(--muted)", fontWeight: 500 }}>
          Nur Prinzipien und Ausdruck
        </span>
      </div>
    );
  }
  return null;
}

