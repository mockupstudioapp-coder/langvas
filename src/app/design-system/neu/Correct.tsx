"use client";

import { useState } from "react";
import { WEIGHT_LABEL, type BrandEssence } from "@/contract/brand-essence";
import type { DsCorrection, DsTarget } from "@/design-system/extract/feedback";
import type { DsRun } from "@/design-system/extract/run";
import s from "./ds.module.css";

/**
 * Korrigieren mit eigener Erklärung (links, wenn eine Kachel im Board angeklickt ist).
 * Jede Angabe hat „Erklären“: freier Text plus Schnellbausteine. Zurück kommt ein
 * „Gemerkt“-Satz mit „Stimmt“, „Nicht ganz“ und „Rückgängig“.
 */

export type FocusKind = "name" | "haltung" | "logos" | "farben" | "schrift" | "bildstil" | "ton" | "skills";

export const FOCUS_TITLE: Record<FocusKind, string> = {
  name: "Markenname",
  haltung: "Haltung und Prinzipien",
  logos: "Logos",
  farben: "Farben",
  schrift: "Schrift und Titelbau",
  bildstil: "Bildstil",
  ton: "Tonalität",
  skills: "Skills",
};

const CHIPS: Partial<Record<DsTarget["kind"], string[]>> = {
  name: ["Heißt richtig: "],
  color: ["Nur saisonal", "Nur für ein Produkt", "Gehört nicht zur Marke", "Heißt bei uns: "],
  font: ["Heißt bei uns: ", "Nur auf der Website", "Keine Markenschrift"],
  logo: ["Veraltet", "Nur für Social", "Kein Logo von uns"],
  title: ["Titel sind bei uns ", "Eher klein und ruhig"],
  stance: ["Stimmt so nicht, eher: ", "Zu lang"],
  principle: ["Stimmt so nicht", "Wichtiger als gedacht", "Eher selten"],
  world: ["Nur für Produkte", "Nicht mehr aktuell", "Gehört nicht dazu"],
  element: ["Nicht mehr aktuell", "Gehört nicht dazu", "Wichtiger als gedacht"],
  voice: ["Wir duzen", "Auf Deutsch klingt es anders", "Weniger frech"],
  question: ["Keins davon, sondern: "],
};

const PLACEHOLDER: Partial<Record<DsTarget["kind"], string>> = {
  color: "z. B. Dieses Grün nutzen wir nur saisonal, für die Sommer-Sorten.",
  font: "z. B. Die Schrift heißt bei uns Recoleta, „pk-recoleta“ ist nur der Name auf der Website.",
  name: "z. B. Wir schreiben uns Pick’em.",
  question: "Erklär kurz, wie es bei euch ist.",
};

type ExplainResult = { run: DsRun; correction: DsCorrection | null; question: string | null; unsure?: boolean };

export async function postExplain(runId: string, body: { target: DsTarget; text: string; replaceId?: string | null } | { undo: string }): Promise<ExplainResult> {
  const res = await fetch(`/api/ds/runs/${runId}/explain`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok || !j.run) throw new Error(j.error ?? "Hat nicht geklappt");
  return j;
}

const same = (a: DsTarget, b: DsTarget) => JSON.stringify(a) === JSON.stringify(b);

/** Freitext mit Bausteinen. Bei einer Rückfrage bleibt es offen und hängt die Antwort an. */
export function Explainer({ run, target, onRun, onDone, initial = "", replaceId = null, cta = "Übernehmen", autoFocus = true }: { run: DsRun; target: DsTarget; onRun: (r: DsRun) => void; onDone?: (c: DsCorrection | null) => void; initial?: string; replaceId?: string | null; cta?: string; autoFocus?: boolean }) {
  const [text, setText] = useState(initial);
  const [ask, setAsk] = useState<{ q: string; base: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [unsure, setUnsure] = useState(false);
  const send = async () => {
    const full = ask ? `${ask.base}\nAntwort auf die Rückfrage „${ask.q}“: ${text.trim()}` : text.trim();
    if (full.length < 3) return;
    setBusy(true);
    setErr(null);
    try {
      const out = await postExplain(run.id, { target, text: full, replaceId });
      onRun(out.run);
      setUnsure(!!out.unsure);
      if (out.unsure) {
        setAsk(null);
        setText("");
      } else if (out.question) {
        setAsk({ q: out.question, base: full });
        setText("");
      } else {
        setAsk(null);
        setText("");
        onDone?.(out.correction);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Hat nicht geklappt");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={s.editor}>
      {ask && <div className={s.askBack}>Kurze Rückfrage: {ask.q}</div>}
      {unsure && (
        <div className={s.askBack}>
          Kein Problem, ich lege nichts fest. {target.kind === "question" ? "Schau dir die Ausschnitte oben an oder überspring die Frage. Dann gilt die Empfehlung, und du kannst es später auf der Kachel ändern." : "Du kannst es später hier erklären, bis dahin bleibt der gemessene Stand."}
        </div>
      )}
      <textarea
        className={s.textarea}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={ask ? "Deine Antwort" : (PLACEHOLDER[target.kind] ?? "Erklär in eigenen Worten, was nicht stimmt oder was dazugehört.")}
        rows={3}
        autoFocus={autoFocus}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void send();
        }}
      />
      {!ask && (
        <div className={s.chipRow}>
          {(CHIPS[target.kind] ?? []).map((c) => (
            <button key={c} type="button" className={s.chipBtn} onClick={() => setText((t) => (t.trim() ? `${t.trim()} ${c}` : c))}>
              {c.replace(/:\s*$/, " …")}
            </button>
          ))}
        </div>
      )}
      <div className={s.actions}>
        <button className={s.btnPrimary} onClick={() => void send()} disabled={busy || text.trim().length < 3}>
          {busy ? "Versteht …" : cta}
        </button>
        {onDone && (
          <button className={s.btn} onClick={() => onDone(null)} disabled={busy}>
            Abbrechen
          </button>
        )}
      </div>
      {err && <div className={s.error}>{err}</div>}
    </div>
  );
}

/** Ein „Gemerkt“-Satz mit Stimmt / Nicht ganz / Rückgängig. */
export function Learned({ run, c, onRun, onRedo, fresh }: { run: DsRun; c: DsCorrection; onRun: (r: DsRun) => void; onRedo: () => void; fresh?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState(!fresh);
  const undo = async () => {
    setBusy(true);
    try {
      onRun((await postExplain(run.id, { undo: c.id })).run);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={s.learned}>
      <div>
        <span className={s.check}>✓</span> <b>Gemerkt:</b> {c.patch.learned}
        {c.patch.weight && <span className={s.weightTag}>{WEIGHT_LABEL[c.patch.weight]}</span>}
        {c.patch.action === "remove" && <span className={s.weightTag}>entfernt</span>}
      </div>
      <div className={s.learnedActions}>
        {!ok && (
          <button className={s.linkBtn} onClick={() => setOk(true)}>
            Stimmt
          </button>
        )}
        <button className={s.linkBtn} onClick={onRedo} disabled={busy}>
          Nicht ganz
        </button>
        <button className={s.linkBtn} onClick={() => void undo()} disabled={busy}>
          Rückgängig
        </button>
      </div>
    </div>
  );
}

interface Row {
  target: DsTarget;
  title: string;
  sub: string;
  ctx?: string;
  swatch?: string;
  image?: string;
  imageBg?: string;
  aa?: string;
}

function rowsFor(focus: FocusKind, e: BrandEssence, run: DsRun): Row[] {
  const w = (x: keyof typeof WEIGHT_LABEL) => WEIGHT_LABEL[x];
  switch (focus) {
    case "name":
      return [{ target: { kind: "name" }, title: e.name, sub: "So heißt die Marke in allen Entwürfen" }];
    case "haltung":
      return [
        { target: { kind: "stance" }, title: e.stance ? `„${e.stance.statement}“` : "Keine Haltung", sub: e.stance ? (e.stance.origin.method === "confirmed" ? "von euch bestätigt" : "aus euren Texten gelesen") : "Prinzipien und Ausdruck entscheiden" },
        ...e.principles.map((p, i) => ({ target: { kind: "principle" as const, id: p.id }, title: `${i + 1}  ${p.name}`, sub: `${w(p.weight)} · ${p.why}` })),
      ];
    case "logos":
      return e.fixed.logos.map((l) => ({ target: { kind: "logo" as const, id: l.id }, title: l.name, sub: l.note ?? (l.origin.method === "confirmed" ? "hochgeladen" : "von der Website"), image: l.src ?? undefined, imageBg: run.measure?.logos.find((m) => m.src === l.src)?.onColor ?? "#f4f3f0" }));
    case "farben":
      return e.fixed.colors.map((c) => {
        const u = e.color.uses.find((x) => x.color === c.id);
        return { target: { kind: "color" as const, id: c.id }, title: c.name, sub: `${c.hex} · ${u?.uses.map((x) => `${x.as} ${w(x.weight)}`).join(", ") ?? ""}`, ctx: u?.context, swatch: c.hex };
      });
    case "schrift":
      return [
        ...e.fixed.fonts.map((f) => ({ target: { kind: "font" as const, id: f.id ?? f.family }, title: f.family, sub: `${f.role} · ${f.weights.join(", ") || "?"}${f.origin.note ? ` · ${f.origin.note}` : ""}`, aa: run.brand?.fonts.find((b) => b.role === f.role)?.family ?? f.family })),
        { target: { kind: "title" }, title: "Titelbau", sub: `${e.title.font.family} ${e.title.font.weight}, ${e.title.setting.case === "upper" ? "Versalien" : "normale Schreibweise"}, ${e.title.size}` },
      ];
    case "bildstil":
      return [
        ...e.imageWorlds.map((x) => ({ target: { kind: "world" as const, id: x.id }, title: x.name, sub: `${w(x.weight)} · ${x.look}`, ctx: x.origin.method === "confirmed" ? x.when.join(", ") : undefined, image: x.origin.note?.split(" ")[0] })),
        ...e.elements.map((x) => ({ target: { kind: "element" as const, id: x.id }, title: x.name, sub: `${w(x.weight)} · ${x.description}` })),
      ];
    case "ton":
      return [{ target: { kind: "voice" }, title: `${e.voice.address}`, sub: `${e.voice.tone.join(", ")}${e.voice.houseMove ? ` · ${e.voice.houseMove}` : ""}` }];
    case "skills":
      return [];
  }
}

function RowView({ run, row, onRun }: { run: DsRun; row: Row; onRun: (r: DsRun) => void }) {
  const [open, setOpen] = useState<{ initial: string; replaceId: string | null } | null>(null);
  const [fresh, setFresh] = useState<string | null>(null);
  const mine = (run.corrections ?? []).filter((c) => same(c.target, row.target));
  return (
    <div className={s.row}>
      <div className={s.rowHead}>
        {row.swatch && <span className={s.rowSwatch} style={{ background: row.swatch }} />}
        {row.image && (
          <span className={s.rowImg} style={{ background: row.imageBg ?? "#f4f3f0" }}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={row.image} alt="" />
          </span>
        )}
        {row.aa && (
          <span className={s.rowAa} style={{ fontFamily: `"${row.aa}", sans-serif` }}>
            Aa
          </span>
        )}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className={s.rowTitle}>{row.title}</div>
          <div className={s.rowSub}>{row.sub}</div>
          {row.ctx && <span className={s.rowCtx}>gilt: {row.ctx}</span>}
        </div>
        {!open && (
          <button className={s.rowBtn} onClick={() => setOpen({ initial: "", replaceId: null })}>
            Erklären
          </button>
        )}
      </div>
      {mine.map((c) => (
        <Learned key={c.id} run={run} c={c} onRun={onRun} fresh={c.id === fresh} onRedo={() => setOpen({ initial: c.text, replaceId: c.id })} />
      ))}
      {open && (
        <Explainer
          run={run}
          target={row.target}
          onRun={onRun}
          initial={open.initial}
          replaceId={open.replaceId}
          onDone={(c) => {
            setOpen(null);
            if (c) setFresh(c.id);
          }}
        />
      )}
    </div>
  );
}

export function CorrectPanel({ run, focus, onRun, onBack }: { run: DsRun; focus: FocusKind; onRun: (r: DsRun) => void; onBack: () => void }) {
  const e = run.essence;
  const [general, setGeneral] = useState(false);
  if (!e) return null;
  const rows = rowsFor(focus, e, run);
  const generalTarget: DsTarget = { kind: "general", about: FOCUS_TITLE[focus] };
  const generalNotes = (run.corrections ?? []).filter((c) => same(c.target, generalTarget));
  return (
    <>
      <button className={s.back} onClick={onBack}>
        ← Zurück
      </button>
      <span className={s.badge}>Korrigieren</span>
      <h1 className={s.h1}>{FOCUS_TITLE[focus]}</h1>
      <p className={s.sub}>Stimmt etwas nicht oder fehlt Wissen? Erklär es in eigenen Worten. Open Canvas übernimmt es und sagt dir, was es sich merkt.</p>
      {focus === "skills" && <p className={s.evidence}>Welche Formate und Skills es gibt, legst du im nächsten Schritt „Skills & Regeln“ fest. Hinweise dazu kannst du hier schon aufschreiben.</p>}
      <div className={s.rows}>
        {rows.map((r) => (
          <RowView key={JSON.stringify(r.target)} run={run} row={r} onRun={onRun} />
        ))}
      </div>
      <div className={s.row} style={{ borderStyle: "dashed" }}>
        <div className={s.rowHead}>
          <div style={{ flex: 1 }}>
            <div className={s.rowTitle}>Etwas anderes zu {FOCUS_TITLE[focus]}?</div>
            <div className={s.rowSub}>Was fehlt oder wann etwas anders ist</div>
          </div>
          {!general && (
            <button className={s.rowBtn} onClick={() => setGeneral(true)}>
              Erklären
            </button>
          )}
        </div>
        {generalNotes.map((c) => (
          <Learned key={c.id} run={run} c={c} onRun={onRun} onRedo={() => setGeneral(true)} />
        ))}
        {general && <Explainer run={run} target={generalTarget} onRun={onRun} onDone={() => setGeneral(false)} />}
      </div>
    </>
  );
}
