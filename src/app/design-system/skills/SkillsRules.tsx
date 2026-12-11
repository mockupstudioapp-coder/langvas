"use client";

import { RunReferences } from "./References";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { WeightSchema, type Weight } from "@/contract/brand-essence";
import type { DsRun } from "@/design-system/extract/run";
import { applySaved, deriveRules, deriveSkills, diffSetup, previewTheme, WEIGHT_WORD, type DsSetupSaved, type RuleCard, type SkillCard } from "@/design-system/setup/skills-rules";
import { RuleVisualView, SkillPreview } from "./Previews";
import s from "./skills.module.css";

/**
 * Flow 3 v2, N4 „Skills & Regeln“ (Figma 51:1512). Alles ist aus dem Marken-Modell
 * vorausgewählt; man kann einfach weiter oder einzelne Karten anpassen.
 * Feste Regeln setzt der Code um, alles andere ist ein Gewicht (immer … nie).
 */

const FLOW = ["Quelle", "Lesen", "Entscheiden", "Skills & Regeln", "Testen"];
const AT = 3;
const FONT_HOSTS = /^https:\/\/(fonts\.googleapis\.com|use\.typekit\.net|fonts\.bunny\.net|p\.typekit\.net)\//;

type State = { skills: SkillCard[]; rules: RuleCard[] };

export function SkillsRules({ id }: { id: string | null }) {
  const [run, setRun] = useState<DsRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<State | null>(null);
  const [pending, setPending] = useState(false);
  const [more, setMore] = useState(false);
  const [weightFor, setWeightFor] = useState<string | null>(null);
  const [saved, setSaved] = useState<"idle" | "saving" | "saved" | "failed">("idle");
  const dirty = useRef(false);

  const essence = run?.essence ?? null;
  const base = useMemo<State | null>(() => (essence ? { skills: deriveSkills(essence), rules: deriveRules(essence) } : null), [essence]);
  const theme = useMemo(() => (essence ? previewTheme(essence) : null), [essence]);

  useEffect(() => {
    if (!id) return;
    let off = false;
    (async () => {
      const [r, st] = await Promise.all([fetch(`/api/ds/runs/${id}`).then((x) => x.json().then((j) => ({ ok: x.ok, j }))), fetch(`/api/ds/runs/${id}/setup`).then((x) => (x.ok ? x.json() : { setup: null }))]);
      if (off) return;
      if (!r.ok) return setError(r.j.error ?? "Dieses Design System wurde nicht gefunden.");
      const runJ = r.j.run as DsRun;
      if (!runJ.essence) return setError("Dieses Design System ist noch nicht fertig eingelesen.");
      setRun(runJ);
      const b = { skills: deriveSkills(runJ.essence), rules: deriveRules(runJ.essence) };
      setState(applySaved(b.skills, b.rules, (st.setup as DsSetupSaved | null) ?? null));
    })().catch(() => !off && setError("Laden hat nicht geklappt. Bitte die Seite neu laden."));
    return () => {
      off = true;
    };
  }, [id]);

  // Hausschrift für die Vorschauen laden, nur von bekannten Schrift-Diensten
  const fontCss = (run?.brand?.fontCss ?? []).filter((u) => FONT_HOSTS.test(u)).slice(0, 3);
  useEffect(() => {
    const added: HTMLLinkElement[] = [];
    for (const href of fontCss) {
      if (document.querySelector(`link[data-ds-font="${CSS.escape(href)}"]`)) continue;
      const l = document.createElement("link");
      l.rel = "stylesheet";
      l.href = href;
      l.dataset.dsFont = href;
      document.head.appendChild(l);
      added.push(l);
    }
    return () => added.forEach((l) => l.remove());
  }, [fontCss.join("|")]); // eslint-disable-line react-hooks/exhaustive-deps

  // Änderungen kurz gesammelt speichern
  useEffect(() => {
    if (!dirty.current || !state || !base || !id) return;
    setSaved("saving");
    const t = setTimeout(async () => {
      const d = diffSetup(id, base, state);
      const res = await fetch(`/api/ds/runs/${id}/setup`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ skills: d.skills, rules: d.rules }) }).catch(() => null);
      setSaved(res?.ok ? "saved" : "failed");
    }, 400);
    return () => clearTimeout(t);
  }, [state, base, id]);

  const update = (fn: (st: State) => State) => {
    dirty.current = true;
    setState((st) => (st ? fn(st) : st));
  };
  const toggleSkill = (sid: string) => update((st) => ({ ...st, skills: st.skills.map((x) => (x.id === sid ? { ...x, on: !x.on } : x)) }));
  const toggleRule = (rid: string) => update((st) => ({ ...st, rules: st.rules.map((x) => (x.id === rid ? { ...x, on: !x.on } : x)) }));
  const setWeight = (rid: string, w: Weight) => {
    update((st) => ({ ...st, rules: st.rules.map((x) => (x.id === rid ? { ...x, weight: w } : x)) }));
    setWeightFor(null);
  };

  const name = essence?.name ?? "deiner Marke";
  const backHref = id ? `/design-system/neu?id=${id}` : "/design-system/neu";
  const mains = state?.rules.filter((r) => r.main) ?? [];
  const extras = state?.rules.filter((r) => !r.main) ?? [];
  const nSkills = state?.skills.filter((x) => x.on).length ?? 0;
  const nRules = state?.rules.filter((x) => x.on).length ?? 0;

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
              <span className={`${s.step} ${i < AT ? s.stepDone : i === AT ? s.stepNow : ""}`}>
                <span className={s.stepNum}>{i < AT ? "✓" : i + 1}</span>
                {label}
              </span>
            </span>
          ))}
        </nav>
        <Link href="/new" className={s.topRight}>
          Später fortsetzen
        </Link>
      </header>

      <main className={s.body}>
        <div className={s.page}>
          {!id && (
            <div className={s.empty}>
              <h1 className={s.h1}>Erst eine Marke einlesen</h1>
              <p className={s.sub}>Skills und Regeln entstehen aus dem eingelesenen Design System.</p>
              <Link href="/design-system/neu" className={s.btnPrimary}>
                Zur Quelle
              </Link>
            </div>
          )}
          {error && (
            <div className={s.empty}>
              <h1 className={s.h1}>Das geht so noch nicht</h1>
              <p className={s.sub}>{error}</p>
              <Link href={backHref} className={s.btn}>
                Zurück
              </Link>
            </div>
          )}
          {id && !error && (!state || !theme) && <div className={s.loading}>Lädt …</div>}

          {state && theme && (
            <>
              <h1 className={s.h1}>So arbeitet Open Canvas mit {name}</h1>
              <p className={s.sub}>Skills und Regeln sind vorausgewählt. Du entscheidest, welche Bilder als Vorbilder gelten.</p>

              <div className={s.section}>Skills · welcher Inhalt in welchem Format entsteht</div>
              <div className={s.skills}>
                {state.skills.map((k) => (
                  <div key={k.id} className={`${s.card} ${s.skill} ${k.on ? "" : s.off}`} title={k.why}>
                    <div className={s.preview}>
                      <SkillPreview id={k.id} t={theme} />
                    </div>
                    <div className={s.cardHead}>
                      <span className={s.cardTitle}>{k.name}</span>
                      <Toggle on={k.on} label={k.name} onClick={() => toggleSkill(k.id)} />
                    </div>
                    <div className={s.pills}>
                      <span className={s.pill}>{k.medium}</span>
                      {!k.ready && <span className={`${s.pill} ${s.pillGrey}`}>bald</span>}
                    </div>
                  </div>
                ))}
              </div>

              {run && <RunReferences run={run} onPending={setPending} />}

              <div className={s.sectionRow}>
                <div className={s.section} style={{ margin: 0 }}>
                  Regeln · darauf achtet Open Canvas automatisch
                </div>
                <div className={s.legend}>
                  <b>Fest</b> setzt Open Canvas genau so um. <b>Gewichte</b> wie „meist“ sind Tendenzen, keine Pflicht.
                </div>
              </div>
              <div className={s.rules}>
                {mains.map((r) => (
                  <Rule key={r.id} r={r} theme={theme} weightOpen={weightFor === r.id} onWeightOpen={() => setWeightFor((x) => (x === r.id ? null : r.id))} onWeight={(w) => setWeight(r.id, w)} onToggle={() => toggleRule(r.id)} />
                ))}
              </div>
              {more && extras.length > 0 && (
                <div className={s.rules} style={{ marginTop: 16 }}>
                  {extras.map((r) => (
                    <Rule key={r.id} r={r} theme={theme} weightOpen={weightFor === r.id} onWeightOpen={() => setWeightFor((x) => (x === r.id ? null : r.id))} onWeight={(w) => setWeight(r.id, w)} onToggle={() => toggleRule(r.id)} />
                  ))}
                </div>
              )}

              <div className={s.foot}>
                <div className={s.count}>
                  <span>
                    {nSkills} Skill{nSkills === 1 ? "" : "s"} · {nRules} Regel{nRules === 1 ? "" : "n"} aktiv
                  </span>
                  {extras.length > 0 && (
                    <button className={s.link} onClick={() => setMore((m) => !m)}>
                      {more ? "Weitere Regeln ausblenden" : `+ ${extras.length} weitere Regel${extras.length === 1 ? "" : "n"} ansehen`}
                    </button>
                  )}
                  {saved === "saving" && <span className={s.saved}>Speichert …</span>}
                  {saved === "saved" && <span className={s.saved}>Gespeichert</span>}
                  {saved === "failed" && <span className={s.savedFail}>Nicht gespeichert</span>}
                </div>
                <div className={s.actions}>
                  <Link href={backHref} className={s.btn}>
                    Zurück
                  </Link>
                  {pending ? <button className={s.btn} disabled>Bitte Vorbilder speichern</button> : <Link href={`/design-system/probefahrt?id=${id}`} className={s.btnPrimary}>
                    Weiter zur Probefahrt
                  </Link>}
                </div>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
}

function Toggle({ on, label, onClick }: { on: boolean; label: string; onClick: () => void }) {
  return <button type="button" role="switch" aria-checked={on} aria-label={label} className={`${s.toggle} ${on ? s.toggleOn : ""}`} onClick={onClick} />;
}

function Rule({ r, theme, weightOpen, onWeightOpen, onWeight, onToggle }: { r: RuleCard; theme: ReturnType<typeof previewTheme>; weightOpen: boolean; onWeightOpen: () => void; onWeight: (w: Weight) => void; onToggle: () => void }) {
  return (
    <div className={`${s.card} ${s.rule} ${r.on ? "" : s.off}`}>
      <div className={s.visual} title={r.says}>
        <RuleVisualView v={r.visual} t={theme} />
      </div>
      <div className={s.cardHead}>
        <span className={s.cardTitle} title={r.title}>
          {r.title}
        </span>
        <Toggle on={r.on} label={r.title} onClick={onToggle} />
      </div>
      {weightOpen && r.weight ? (
        <div className={s.weights}>
          {WeightSchema.options.map((w) => (
            <button key={w} className={`${s.weight} ${w === r.weight ? s.weightOn : ""}`} onClick={() => onWeight(w)}>
              {WEIGHT_WORD[w]}
            </button>
          ))}
        </div>
      ) : (
        <div className={s.pills}>
          {r.kind === "fixed" ? (
            <span className={`${s.pill} ${s.pillGrey}`} title="Setzt Open Canvas genau so um, die KI ändert das nicht.">
              Fest
            </span>
          ) : (
            <button className={`${s.pill} ${s.pillBtn}`} onClick={onWeightOpen} title="Gewicht ändern">
              {WEIGHT_WORD[r.weight ?? "mostly"]}
            </button>
          )}
          <span className={s.says}>{r.says}</span>
        </div>
      )}
    </div>
  );
}
