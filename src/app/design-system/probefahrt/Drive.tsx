"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { PROBE_CLIENT, PROBE_STEPS, STEP_LABEL, type Probe } from "@/design-space/image-layout/probe-shared";
import { ratedCount, REASONS, type DriveBriefing, type ReasonId } from "@/design-system/extract/drive";
import type { DsRun } from "@/design-system/extract/run";
import s from "../neu/ds.module.css";
import d from "./drive.module.css";

const FLOW = ["Quelle", "Lesen", "Entscheiden", "Skills & Regeln", "Testen"];
const TAB = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Math.random());
const LOCK = (id: string) => `langvas:drive-lock:${id}`;

/**
 * Probefahrt (Figma N5). Drei Pflicht-Entwürfe laufen durch die normale Bild-Pipeline mit dem
 * neuen Design System als Kit. Jeder wird bewertet; „Nachschärfen“ geht als Erklärung ins Modell.
 * Veröffentlichen erst, wenn alle drei bewertet sind. Nur ein Tab treibt die Entwürfe an.
 */
export function Drive({ id }: { id: string | null }) {
  const [run, setRun] = useState<DsRun | null>(null);
  const [probes, setProbes] = useState<Record<string, Probe>>({});
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const driving = useRef(false);

  const call = useCallback(
    async (body: unknown): Promise<DsRun | null> => {
      if (!id) return null;
      const res = await fetch(`/api/ds/runs/${id}/drive`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
      const j = res ? await res.json().catch(() => ({})) : {};
      if (!res?.ok || !j.run) {
        setError(j.error ?? "Das hat nicht geklappt");
        return null;
      }
      setRun(j.run);
      return j.run as DsRun;
    },
    [id],
  );

  // Laden und Probefahrt anlegen
  useEffect(() => {
    if (!id) return;
    void (async () => {
      const g = await fetch(`/api/ds/runs/${id}`, { cache: "no-store" }).then((r) => r.json()).catch(() => null);
      const r: DsRun | null = g?.run ?? null;
      if (!r) return setError("Diesen Lauf gibt es nicht (mehr).");
      if (!r.essence) return setError("Das Einlesen ist noch nicht fertig.");
      setRun(r.drive ? r : await call({ action: "init" }));
    })();
  }, [id, call]);

  useEffect(() => {
    if (run?.drive) setTexts((t) => (Object.keys(t).length ? t : Object.fromEntries(run.drive!.briefings.map((b) => [b.id, b.text]))));
  }, [run]);

  const probeIds = (run?.drive?.probes ?? []).filter((p): p is string => !!p);
  const idsKey = probeIds.join(",");

  // Entwürfe antreiben (oder zusehen, wenn ein anderer Tab das tut)
  useEffect(() => {
    if (!id || !idsKey || driving.current) return;
    const ids = idsKey.split(",");
    let stop = false;
    const locked = () => {
      try {
        const l = JSON.parse(localStorage.getItem(LOCK(id)) ?? "null") as { tab: string; at: number } | null;
        return !!l && l.tab !== TAB && Date.now() - l.at < 40_000;
      } catch {
        return false;
      }
    };
    const beat = () => localStorage.setItem(LOCK(id), JSON.stringify({ tab: TAB, at: Date.now() }));
    const fetchProbe = async (pid: string) => ((await fetch(`/api/probe/${pid}`, { cache: "no-store" }).then((r) => r.json()).catch(() => null)) as { probe?: Probe } | null)?.probe ?? null;
    const drive = async (pid: string) => {
      let p = await fetchProbe(pid);
      let fails = 0;
      while (p && p.status === "running" && !stop) {
        if (p) setProbes((x) => ({ ...x, [pid]: p! }));
        if (locked()) {
          await new Promise((r) => setTimeout(r, 6000));
          p = await fetchProbe(pid);
          continue;
        }
        beat();
        const res = await fetch("/api/probe/step", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: pid }) }).catch(() => null);
        const j = res ? await res.json().catch(() => ({})) : {};
        if (res?.ok && j.probe) {
          p = j.probe as Probe;
          fails = 0;
        } else if (++fails >= 3) {
          setError(j.error ?? "Ein Entwurf hängt. Neu laden setzt fort.");
          break;
        } else p = await fetchProbe(pid);
      }
      if (p) setProbes((x) => ({ ...x, [pid]: p! }));
    };
    driving.current = true;
    void Promise.all(ids.map(drive)).finally(() => {
      driving.current = false;
      try {
        const l = JSON.parse(localStorage.getItem(LOCK(id)) ?? "null");
        if (l?.tab === TAB) localStorage.removeItem(LOCK(id));
      } catch {
        /* egal */
      }
    });
    return () => {
      stop = true;
      driving.current = false;
    };
  }, [id, idsKey]);

  const create = async (b: DriveBriefing, text: string): Promise<string | null> => {
    const res = await fetch("/api/probe/step", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ client: PROBE_CLIENT, text, kitId: id, variant: { index: 1, of: 1 }, batchId: `drive-${id}-${b.id}` }),
    }).catch(() => null);
    const j = res ? await res.json().catch(() => ({})) : {};
    if (!res?.ok || !j.probe) {
      setError(j.error ?? `${b.label}: konnte nicht starten`);
      return null;
    }
    setProbes((x) => ({ ...x, [j.probe.id]: j.probe }));
    return j.probe.id as string;
  };

  const startAll = async () => {
    if (!run?.drive) return;
    setError(null);
    setBusy("start");
    const briefings = run.drive.briefings.map((b) => ({ id: b.id, text: (texts[b.id] ?? b.text).trim() }));
    if (briefings.some((b) => b.text.length < 10)) {
      setBusy(null);
      return setError("Bitte jeden Entwurf kurz beschreiben (mindestens ein Satz).");
    }
    const saved = await call({ action: "briefings", briefings });
    if (saved?.drive) {
      const ids = await Promise.all(saved.drive.briefings.map((b) => create(b, b.text)));
      await call({ action: "probes", probes: ids });
    }
    setBusy(null);
  };

  const redo = async (i: number) => {
    if (!run?.drive) return;
    setBusy(`redo-${i}`);
    const b = run.drive.briefings[i];
    if (run.drive.ratings[b.id]) await call({ action: "undo", briefingId: b.id });
    const pid = await create(b, b.text);
    if (pid) await call({ action: "probes", probes: run.drive.probes.map((p, k) => (k === i ? pid : p)) });
    setBusy(null);
  };

  if (!id) {
    return (
      <Shell>
        <p className={s.sub}>Öffne die Probefahrt aus dem Einlesen heraus (am Ende von „Entscheiden“).</p>
        <Link className={s.btnPrimary} href="/design-system/neu">
          Design System einrichten
        </Link>
      </Shell>
    );
  }

  const drive = run?.drive;
  const started = !!drive?.probes.some(Boolean);
  const rated = drive ? ratedCount(drive) : 0;
  const all = drive ? drive.briefings.length : 3;

  return (
    <Shell name={run?.essence?.name}>
      <div className={d.head}>
        <div>
          <span className={s.badge}>Schritt 5 von 5 · Probefahrt</span>
          <h1 className={s.h1}>{run?.essence ? `${run.essence.name} auf Probe` : "Probefahrt"}</h1>
          <p className={s.sub} style={{ maxWidth: 640, marginBottom: 0 }}>
            {started
              ? "Bewerte jeden Entwurf. „Nachschärfen“ mit einem Grund geht als Erklärung ins Design System, das nächste Mal macht Open Canvas es besser."
              : "Drei Pflicht-Entwürfe zeigen, ob Open Canvas die Marke richtig verstanden hat. Die Anlässe kannst du vorher ändern."}
          </p>
        </div>
        <div className={s.actions}>
          {started && <span className={`${s.pill} ${rated === all ? s.pillOk : s.pillBlue}`}>Pflicht: {rated} von {all} bewertet</span>}
          {drive?.publishedAt ? (
            <Link className={s.btnPrimary} href="/new">
              Veröffentlicht ✓ Jetzt gestalten
            </Link>
          ) : started ? (
            <button className={s.btnPrimary} disabled={rated < all || busy === "publish"} onClick={async () => (setBusy("publish"), await call({ action: "publish" }), setBusy(null))} title={rated < all ? "Erst alle drei Entwürfe bewerten" : undefined}>
              {busy === "publish" ? "Speichert …" : "Veröffentlichen"}
            </button>
          ) : (
            <button className={s.btnPrimary} disabled={!drive || busy === "start"} onClick={() => void startAll()}>
              {busy === "start" ? "Startet …" : "Drei Entwürfe erzeugen"}
            </button>
          )}
        </div>
      </div>
      {!started && drive && <p className={s.next} style={{ maxWidth: 1240, margin: "-12px auto 20px" }}>Etwa 0,50 $ und 3 Minuten, die drei laufen gleichzeitig.</p>}
      {error && (
        <div className={s.error} style={{ maxWidth: 1240, margin: "0 auto 20px" }}>
          {error}
          <button className={s.btn} onClick={() => setError(null)}>
            Ausblenden
          </button>
        </div>
      )}
      <div className={d.cards}>
        {drive?.briefings.map((b, i) => {
          const pid = drive.probes[i];
          return (
            <DraftCard
              key={b.id}
              briefing={b}
              text={texts[b.id] ?? b.text}
              onText={(t) => setTexts((x) => ({ ...x, [b.id]: t }))}
              probe={pid ? (probes[pid] ?? null) : null}
              started={started}
              rating={drive.ratings[b.id]}
              locked={!!drive.publishedAt}
              busy={busy === `rate-${b.id}` || busy === `redo-${i}`}
              onRate={async (verdict, reasons, text) => {
                setBusy(`rate-${b.id}`);
                await call({ action: "rate", briefingId: b.id, verdict, reasons, text });
                setBusy(null);
              }}
              onUndo={async () => {
                setBusy(`rate-${b.id}`);
                await call({ action: "undo", briefingId: b.id });
                setBusy(null);
              }}
              onRedo={() => void redo(i)}
            />
          );
        })}
      </div>
      {started && (
        <div className={d.banner}>
          <div>
            <div className={d.bannerTitle}>
              Erweiterter Stiltest <span className={s.pill}>Bald</span>
            </div>
            <div className={d.bannerText}>Runden mit vier Titel- oder Farbvarianten, du wählst die passende und sagst warum. Daraus werden Gewichte von „immer“ bis „nie“. Optional, etwa 6 Minuten, später auch aus dem Design System heraus.</div>
          </div>
        </div>
      )}
      <p className={s.meta} style={{ maxWidth: 1240, margin: "18px auto 0" }}>
        Lauf {id}
        {run ? ` · Einlesen ${run.costUsd.toFixed(2).replace(".", ",")} $` : ""} ·{" "}
        <Link href={`/design-system/neu?id=${id}`}>Zurück zum Brand Board</Link>
      </p>
    </Shell>
  );
}

function Shell({ children, name }: { children: React.ReactNode; name?: string }) {
  return (
    <div className={s.app}>
      <header className={s.top}>
        <div className={s.topLeft}>
          <Link href="/new" className={s.close} aria-label="Schließen">
            ✕
          </Link>
          Design System einrichten{name ? ` · ${name}` : ""}
        </div>
        <nav className={s.stepper}>
          {FLOW.map((label, i) => (
            <span key={label} style={{ display: "contents" }}>
              {i > 0 && <span className={s.stepLine} />}
              <span className={`${s.step} ${i < 4 ? s.stepDone : s.stepNow}`}>
                <span className={s.stepNum}>{i < 4 ? "✓" : i + 1}</span>
                {label}
              </span>
            </span>
          ))}
        </nav>
        <Link href="/new" className={s.topRight}>
          Später fortsetzen
        </Link>
      </header>
      <div className={d.body}>{children}</div>
    </div>
  );
}

function progress(p: Probe): string {
  const now = PROBE_STEPS.find((k) => p.steps[k].status === "running") ?? PROBE_STEPS.find((k) => p.steps[k].status === "pending");
  const n = PROBE_STEPS.filter((k) => p.steps[k].status === "done").length;
  return now ? `${STEP_LABEL[now]} (${n + 1} von ${PROBE_STEPS.length})` : "Fast fertig";
}

function DraftCard(props: {
  briefing: DriveBriefing;
  text: string;
  onText: (t: string) => void;
  probe: Probe | null;
  started: boolean;
  rating: NonNullable<DsRun["drive"]>["ratings"][string] | undefined;
  locked: boolean;
  busy: boolean;
  onRate: (verdict: "fits" | "sharpen", reasons: ReasonId[], text?: string) => Promise<void>;
  onUndo: () => Promise<void>;
  onRedo: () => void;
}) {
  const { briefing: b, probe: p, rating } = props;
  const [open, setOpen] = useState(false);
  const [reasons, setReasons] = useState<ReasonId[]>([]);
  const [why, setWhy] = useState("");
  const shown = p?.routes.A.preview ?? p?.image?.src;
  const done = p?.status === "done";
  const failed = p?.status === "failed";
  const editor = done && p?.routes.A.jobId ? `/editor?job=${encodeURIComponent(p.routes.A.jobId)}&v=${p.id}` : null;

  return (
    <div className={`${d.card} ${rating?.verdict === "fits" ? d.cardOk : rating ? d.cardSharpen : ""}`}>
      <div className={d.cardHead}>
        <span className={d.cardLabel}>{b.label}</span>
        {rating ? <span className={`${s.pill} ${rating.verdict === "fits" ? s.pillOk : ""}`}>{rating.verdict === "fits" ? "Passt" : "Nachgeschärft"}</span> : props.started ? <span className={s.pill}>{done ? "Bitte bewerten" : failed ? "Fehlgeschlagen" : "Entsteht"}</span> : null}
      </div>

      {!props.started ? (
        <textarea className={d.brief} value={props.text} onChange={(e) => props.onText(e.target.value)} maxLength={600} />
      ) : (
        <>
          <div className={d.stage}>
            {shown ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={shown} alt={`Entwurf ${b.label}`} />
            ) : failed ? (
              <div className={d.stageNote}>{p?.log.at(-1) ?? "Dieser Entwurf ist nicht fertig geworden."}</div>
            ) : (
              <div className={d.stageNote}>
                <div className={d.spin} />
                {p ? progress(p) : "Startet …"}
              </div>
            )}
          </div>
          <div className={d.briefText}>{b.text}</div>
        </>
      )}

      {failed && !props.locked && (
        <button className={s.btn} disabled={props.busy} onClick={props.onRedo}>
          Neu erzeugen
        </button>
      )}

      {done && !rating && !open && (
        <div className={d.row}>
          <button className={s.btnPrimary} disabled={props.busy} onClick={() => void props.onRate("fits", [])}>
            Passt
          </button>
          <button className={s.btn} disabled={props.busy} onClick={() => setOpen(true)}>
            Nachschärfen
          </button>
          {editor && (
            <Link className={s.btn} href={editor} target="_blank">
              Ansehen
            </Link>
          )}
        </div>
      )}

      {done && !rating && open && (
        <>
          <div className={d.row}>
            {REASONS.map((r) => (
              <button key={r.id} className={`${d.reason} ${reasons.includes(r.id) ? d.reasonOn : ""}`} onClick={() => setReasons((x) => (x.includes(r.id) ? x.filter((y) => y !== r.id) : [...x, r.id]))}>
                {r.label}
              </button>
            ))}
          </div>
          <textarea className={d.brief} style={{ minHeight: 64 }} placeholder="Was genau? Zum Beispiel: Der Titel ist zu brav, bei uns ist er immer groß und schräg." value={why} onChange={(e) => setWhy(e.target.value)} maxLength={800} />
          <div className={d.row}>
            <button className={s.btnPrimary} disabled={props.busy || (!reasons.length && why.trim().length < 3)} onClick={() => void props.onRate("sharpen", reasons, why)}>
              {props.busy ? "Merkt sich …" : "Merken"}
            </button>
            <button className={s.btn} disabled={props.busy} onClick={() => setOpen(false)}>
              Abbrechen
            </button>
          </div>
        </>
      )}

      {rating && (
        <>
          {rating.verdict === "sharpen" && (
            <div className={d.learned}>
              {rating.learned.length ? rating.learned.map((l, i) => <div key={i}>Gemerkt: {l}</div>) : "Notiert, ohne etwas am Modell zu ändern."}
            </div>
          )}
          {!props.locked && (
            <div className={d.row}>
              <button className={s.btn} disabled={props.busy} onClick={() => (setOpen(false), setReasons([]), setWhy(""), void props.onUndo())}>
                Bewertung ändern
              </button>
              {editor && (
                <Link className={s.btn} href={editor} target="_blank">
                  Ansehen
                </Link>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
