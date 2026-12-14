"use client";

import { useEffect, useRef, useState } from "react";
import { ACCEPT } from "@/design-space/briefing/extract-config";
import { FACT_LABEL, unsupportedFacts } from "@/design-space/briefing/sources";
import { Icon } from "@/design-space/editor/icons";
import { DEFAULT_VARIANTS, MAX_REFS, MAX_VARIANTS, PROBE_STEPS, recommendedVariant, STEP_LABEL, type Probe, type ProbeStep } from "@/design-space/image-layout/probe-shared";
import type { Route } from "@/pipeline/types";
import { useAttachments } from "./attachments";
import { readRecent, useVariants, type Recent, type StartInput } from "./useVariants";

/**
 * Generieren wie im Figma-Entwurf (Seite 01 Screen H, Seite 04 E1, Seite 01 Screen C):
 * Startseite mit Eingabefeld, Referenzen, Dokument, Design-System-Auswahl und Varianten.
 * Danach der Fortschritt im Rahmen des Editors, rechts die Varianten. Ist alles fertig,
 * öffnet sich Variante 1 im Editor, die anderen stehen dort rechts zur Wahl.
 */

export interface KitInfo {
  id: string;
  name: string;
  isDesignSystem: boolean;
  /** Zeile unter dem Namen im Menü, z. B. „2 Skills · 9 Regeln“. */
  detail: string;
  colors: string[];
  templates: number;
  /** Legt das Design System eine eigene Bildsprache fest? */
  imageStyle: boolean;
}

type Status = { models: "fal" | "test"; storage: string } | null;

const MIN_TEXT = 8;
/** Gemessen (Weihnachtsmarkt, Oster-Brunch): 0,16 bis 0,25 $ und rund 3 Minuten pro Variante. */
const USD_PER_VARIANT = 0.2;
const MINUTES = 3;

export function CreateFlow({ kits, initialBatch, more: moreHint }: { kits: KitInfo[]; initialBatch: string[]; more?: boolean }) {
  const [status, setStatus] = useState<Status>(null);
  const [batch, setBatch] = useState<string[]>(initialBatch);
  const withDb = status?.storage === "neon" || status?.storage === "memory";
  const v = useVariants(withDb);
  const loadedFor = useRef<string>("");

  useEffect(() => {
    fetch("/api/status", { cache: "no-store" }).then((r) => r.json()).then(setStatus).catch(() => setStatus({ models: "test", storage: "browser" }));
    const onPop = () => setBatch(batchFromUrl());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Stapel aus der Adresse laden (erst wenn klar ist, ob es eine Datenbank gibt)
  useEffect(() => {
    if (!status) return;
    const key = batch.join(",");
    if (!key || loadedFor.current === key || v.probes.some((p) => p.id === batch[0])) return;
    loadedFor.current = key;
    v.reset();
    void v.load(batch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, batch]);

  function openBatch(ids: string[], push = true) {
    if (push) window.history.pushState(null, "", `/new?batch=${ids.join(",")}`);
    setBatch(ids);
  }

  function goHome() {
    v.reset();
    loadedFor.current = "";
    window.history.pushState(null, "", "/new");
    setBatch([]);
  }

  if (!batch.length) {
    return (
      <Home
        kits={kits}
        status={status}
        onStart={async (input) => {
          v.reset();
          const created = await v.start(input);
          loadedFor.current = created.map((p) => p.id).join(",");
          openBatch(created.map((p) => p.id));
        }}
        onOpen={(r) => openBatch(r.ids)}
      />
    );
  }

  return (
    <Generation
      kits={kits}
      status={status}
      probes={v.probes}
      busy={v.busy}
      watching={v.watching}
      error={v.error}
      moreHint={!!moreHint}
      onHome={goHome}
      onResume={() => void v.resume()}
      onHalt={v.halt}
      onMore={async () => {
        const p = await v.more();
        if (!p) return null;
        const ids = [...v.probes.map((x) => x.id).filter((id) => id !== p.id), p.id];
        loadedFor.current = ids.join(",");
        window.history.replaceState(null, "", `/new?batch=${ids.join(",")}`);
        setBatch(ids);
        return p.id;
      }}
    />
  );
}

function batchFromUrl(): string[] {
  return (new URLSearchParams(window.location.search).get("batch") ?? "").split(",").filter((x) => /^[\w-]{1,80}$/.test(x));
}

const fmtUsd = (n: number) => `${n.toFixed(2).replace(".", ",")} $`;

// ---------------------------------------------------------------------------
// Startseite (Screen H)
// ---------------------------------------------------------------------------

function Home({ kits, status, onStart, onOpen }: {
  kits: KitInfo[];
  status: Status;
  onStart: (input: StartInput) => Promise<void>;
  onOpen: (r: Recent) => void;
}) {
  const [text, setText] = useState("");
  const [kitId, setKitId] = useState((kits.find((k) => k.isDesignSystem) ?? kits[0])?.id ?? "");
  const [count, setCount] = useState(DEFAULT_VARIANTS);
  const [menu, setMenu] = useState<null | "plus" | "ds" | "count">(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [link, setLink] = useState("");
  const [drag, setDrag] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<Recent[]>([]);
  // Rückfrage vor dem Start, wenn Datum, Uhrzeit oder Ort fehlen (für genau diesen Text)
  const [ask, setAsk] = useState<{ missing: string[]; key: string } | null>(null);
  const att = useAttachments();
  const imageInput = useRef<HTMLInputElement>(null);
  const docInput = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);

  const kit = kits.find((k) => k.id === kitId) ?? kits[0];
  const live = status?.models === "fal";
  const ready = !!status && !att.loading && !starting && (text.trim().length >= MIN_TEXT || !!att.doc);

  useEffect(() => {
    setRecent(readRecent());
    field.current?.focus();
    const close = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest?.("[data-menu]")) setMenu(null);
    };
    window.addEventListener("mousedown", close);
    return () => window.removeEventListener("mousedown", close);
  }, []);

  // Textfeld wächst mit dem Inhalt
  useEffect(() => {
    const el = field.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  }, [text]);

  async function submit(withoutMissing = false) {
    if (!ready) return;
    setStarting(true);
    setError(null);
    try {
      // Erst die Fakten lesen (ein kurzer Textaufruf, kein Bild). Fehlt etwas, fragen wir einmal nach.
      // Wer denselben Text nach der Frage nochmal abschickt, startet bewusst ohne.
      const key = `${text.trim()}¦${att.doc?.name ?? ""}`;
      if (!withoutMissing && ask?.key !== key) {
        const missing = await checkBriefing(text, att.doc ?? undefined);
        if (missing.length) {
          setAsk({ missing, key });
          setStarting(false);
          return;
        }
      }
      setAsk(null);
      await onStart({ text, kitId, refs: att.refs, document: att.doc ?? undefined, count });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStarting(false);
    }
  }

  return (
    <div className="lv-home">
      <Sidebar recent={recent} kits={kits} onOpen={onOpen} />

      <main className="lv-home-main">
        <div className="lv-home-center">
          <h1 className="lv-home-title">Was gestalten wir heute?</h1>

          <div
            className={`lv-cmp ${drag ? "is-drop" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              if (!drag) setDrag(true);
            }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              setDrag(false);
              att.drop(e);
            }}
          >
            {(att.attachments.length > 0 || att.doc || att.docState.busy) && (
              <ul className="lv-cmp-atts">
                {att.attachments.map((a, i) => (
                  <li key={a.key} className={`lv-cmp-ref is-${a.status}`} title={a.error ?? a.ref?.source ?? a.label}>
                    {a.preview ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={a.preview} alt={`Referenz ${i + 1}`} />
                    ) : (
                      <span className="lv-cmp-ref-ph">{a.status === "loading" ? <Icon name="loader" size={14} className="lv-spin" /> : <Icon name="alert" size={14} />}</span>
                    )}
                    <span className="lv-cmp-ref-n">{i + 1}</span>
                    <button aria-label="Referenz entfernen" onClick={() => att.remove(a.key)}><Icon name="x" size={10} /></button>
                  </li>
                ))}
                {att.docState.busy && <li className="lv-doc-chip"><Icon name="loader" size={13} className="lv-spin" /> Dokument wird gelesen …</li>}
                {att.doc && (
                  <li className="lv-doc-chip" title={att.doc.truncated ? "Sehr langes Dokument: die ersten 20.000 Zeichen werden gelesen." : undefined}>
                    <Icon name="file" size={13} /> {att.doc.name}
                    <small>{att.doc.chars.toLocaleString("de-DE")} Zeichen{att.doc.truncated ? ", gekürzt" : ""}</small>
                    <button className="lv-flag-btn" aria-label="Dokument entfernen" onClick={att.clearDoc}><Icon name="x" size={12} /></button>
                  </li>
                )}
              </ul>
            )}
            <textarea
              ref={field}
              className="lv-cmp-field"
              value={text}
              rows={1}
              maxLength={4000}
              onChange={(e) => setText(e.target.value)}
              onPaste={(e) => att.paste(e)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void submit();
                }
              }}
              aria-label="Was soll entstehen?"
              placeholder="Poster fürs Oster-Brunch im Loft, Berlin Main Office, 16. März ab 10 Uhr. Gern mit Referenz: „so wie Bild 1, in unserem Stil“."
            />
            {linkOpen && (
              <form
                className="lv-cmp-link"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (/^https?:\/\/\S+$/i.test(link.trim())) {
                    void att.attach("link", link);
                    setLink("");
                    setLinkOpen(false);
                  }
                }}
              >
                <Icon name="link" size={13} />
                <input autoFocus value={link} onChange={(e) => setLink(e.target.value)} placeholder="Link zu einem Bild oder einer Seite, z. B. Pinterest" />
                <button type="submit" className="lv-btn lv-btn-sm" disabled={!/^https?:\/\/\S+$/i.test(link.trim())}>Anhängen</button>
                <button type="button" className="lv-flag-btn" aria-label="Schließen" onClick={() => setLinkOpen(false)}><Icon name="x" size={12} /></button>
              </form>
            )}
            <div className="lv-cmp-bar">
              <div className="lv-cmp-menu-wrap" data-menu>
                <button className="lv-cmp-round" aria-label="Anhängen" onClick={() => setMenu(menu === "plus" ? null : "plus")}><Icon name="plus" size={15} /></button>
                {menu === "plus" && (
                  <div className="lv-dsmenu is-left">
                    <div className="lv-dsmenu-head">Anhängen · auch per Einfügen oder Hineinziehen</div>
                    <button className="lv-dsmenu-row" disabled={att.slotsLeft <= 0} onClick={() => (setMenu(null), imageInput.current?.click())}>
                      <span className="lv-dsmenu-icon is-ghost"><Icon name="image" size={14} /></span>
                      <span className="lv-dsmenu-text"><b>Bilder als Referenz</b><small>Bis zu {MAX_REFS}, z. B. Screenshots oder Moodboards</small></span>
                    </button>
                    <button className="lv-dsmenu-row" disabled={att.slotsLeft <= 0} onClick={() => (setMenu(null), setLinkOpen(true))}>
                      <span className="lv-dsmenu-icon is-ghost"><Icon name="link" size={14} /></span>
                      <span className="lv-dsmenu-text"><b>Link als Referenz</b><small>Bild oder Seite, z. B. Pinterest</small></span>
                    </button>
                    <button className="lv-dsmenu-row" onClick={() => (setMenu(null), docInput.current?.click())}>
                      <span className="lv-dsmenu-icon is-ghost"><Icon name="file" size={14} /></span>
                      <span className="lv-dsmenu-text"><b>Dokument</b><small>Word, PDF oder Text, Fakten bekommen eine Quelle</small></span>
                    </button>
                  </div>
                )}
              </div>
              <input ref={imageInput} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={(e) => (e.target.files && att.attachFiles(e.target.files), (e.target.value = ""))} />
              <input ref={docInput} type="file" accept={ACCEPT} hidden onChange={(e) => (void att.attachDocument(e.target.files?.[0]), (e.target.value = ""))} />
              <span className="lv-cmp-chip is-design"><Icon name="palette" size={13} /> Design</span>

              <div className="lv-cmp-menu-wrap" data-menu>
                <button className={`lv-cmp-chip is-ds ${kit?.isDesignSystem ? "" : "is-off"}`} onClick={() => setMenu(menu === "ds" ? null : "ds")} aria-haspopup="menu" aria-expanded={menu === "ds"}>
                  <Icon name={kit?.isDesignSystem ? "layers" : "x"} size={13} /> {kit?.isDesignSystem ? kit.name : "Ohne Design System"} <Icon name="chevron" size={12} />
                </button>
                {menu === "ds" && (
                  <div className="lv-dsmenu" role="menu">
                    <div className="lv-dsmenu-head">Design System wählen</div>
                    {kits.filter((k) => k.isDesignSystem).map((k, i) => (
                      <button key={k.id} role="menuitemradio" aria-checked={k.id === kitId} className={`lv-dsmenu-row ${k.id === kitId ? "is-active" : ""}`} onClick={() => (setKitId(k.id), setMenu(null))}>
                        <span className="lv-dsmenu-icon"><Icon name="layers" size={14} /></span>
                        <span className="lv-dsmenu-text"><b>{k.name}</b><small>{i === 0 ? "Standard · " : ""}{k.detail}</small></span>
                        <span className="lv-dsmenu-dots">{k.colors.map((c) => <i key={c} style={{ background: c }} />)}</span>
                      </button>
                    ))}
                    <div className="lv-dsmenu-sep" />
                    {kits.filter((k) => !k.isDesignSystem).map((k) => (
                      <button key={k.id} role="menuitemradio" aria-checked={k.id === kitId} className={`lv-dsmenu-row ${k.id === kitId ? "is-active" : ""}`} onClick={() => (setKitId(k.id), setMenu(null))}>
                        <span className="lv-dsmenu-icon is-ghost"><Icon name="x" size={13} /></span>
                        <span className="lv-dsmenu-text"><b>Ohne Design System</b><small>Freier Stil nach Prompt</small></span>
                      </button>
                    ))}
                    <button className="lv-dsmenu-row" disabled title="Kommt mit dem Design-System-Teil">
                      <span className="lv-dsmenu-icon is-ghost"><Icon name="plus" size={13} /></span>
                      <span className="lv-dsmenu-text"><b>Add design system</b><small>MCP, Figma-Library oder tokens.css · bald</small></span>
                    </button>
                  </div>
                )}
              </div>

              <span className="lv-spacer" />
              <div className="lv-cmp-menu-wrap" data-menu>
                <button className="lv-cmp-plain" onClick={() => setMenu(menu === "count" ? null : "count")} aria-haspopup="menu">
                  <Icon name="grid" size={13} /> {count} {count === 1 ? "Variante" : "Varianten"} <Icon name="chevron" size={12} />
                </button>
                {menu === "count" && (
                  <div className="lv-dsmenu is-small" role="menu">
                    {Array.from({ length: MAX_VARIANTS }, (_, i) => i + 1).map((n) => (
                      <button key={n} role="menuitemradio" aria-checked={n === count} className={`lv-dsmenu-row ${n === count ? "is-active" : ""}`} onClick={() => (setCount(n), setMenu(null))}>
                        <span className="lv-dsmenu-text"><b>{n} {n === 1 ? "Variante" : "Varianten"}</b>{live && <small>ca. {fmtUsd(n * USD_PER_VARIANT)}</small>}</span>
                        {n === DEFAULT_VARIANTS && <span className="lv-dsmenu-badge">Standard</span>}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button className="lv-send lv-cmp-send" aria-label="Erzeugen" disabled={!ready} onClick={() => void submit()} title={text.trim().length < MIN_TEXT && !att.doc ? "Schreib kurz, was entstehen soll: Anlass, Datum, Ort" : undefined}>
                {starting ? <Icon name="loader" size={14} className="lv-spin" /> : <Icon name="send" size={15} />}
              </button>
            </div>
          </div>
          {(error || att.error) && <div className="lv-menu-error">{error ?? att.error}</div>}
          {ask && (
            <div className="lv-ask" role="status">
              <span className="lv-ask-icon"><Icon name="sparkle" size={14} /></span>
              <div className="lv-ask-body">
                <b>{ask.key === `${text.trim()}¦${att.doc?.name ?? ""}` ? `Bevor ich loslege: ${missingSentence(ask.missing)}` : "Danke. Beim Abschicken prüfe ich nochmal."}</b>
                <p>Schreib das einfach oben dazu, dann steht es wörtlich auf dem Plakat. Oder starte ohne: Dann bleibt die Zeile weg, erfunden wird nichts.</p>
                <div className="lv-ask-actions">
                  <button className="lv-btn-primary lv-btn-sm" onClick={() => field.current?.focus()}>Ergänzen</button>
                  <button className="lv-btn lv-btn-sm" disabled={!ready} onClick={() => void submit(true)}>Ohne starten</button>
                </div>
              </div>
            </div>
          )}

          <HowCard kit={kit} refs={att.refs.length} doc={att.doc?.name} count={count} live={live} status={status} paper={paperIn(text)} />
        </div>
      </main>
    </div>
  );
}

/** Vorabcheck: welche Pflichtangaben fehlen. Fehler zählen als „nichts fehlt“, der Start geht dann normal weiter. */
async function checkBriefing(text: string, document?: { name: string; text: string; truncated?: boolean }): Promise<string[]> {
  try {
    const res = await fetch("/api/briefing/check", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, document: document ? { name: document.name, text: document.text, truncated: document.truncated } : undefined }),
    });
    if (!res.ok) return [];
    const out = (await res.json()) as { missing?: string[] };
    return Array.isArray(out.missing) ? out.missing : [];
  } catch {
    return [];
  }
}

const ARTICLE: Record<string, string> = { Datum: "das Datum", Uhrzeit: "die Uhrzeit", Ort: "der Ort" };

/** „Mir fehlt noch die Uhrzeit.“ / „Mir fehlen noch Datum, Uhrzeit und Ort.“ */
function missingSentence(items: string[]): string {
  if (items.length === 1) return `Mir fehlt noch ${ARTICLE[items[0]] ?? items[0]}.`;
  return `Mir fehlen noch ${items.slice(0, -1).join(", ")} und ${items[items.length - 1]}.`;
}

function Sidebar({ recent, kits, onOpen }: { recent: Recent[]; kits: KitInfo[]; onOpen: (r: Recent) => void }) {
  return (
    <aside className="lv-side">
      <div className="lv-side-brand"><span className="lv-logo-dot" /> Open Canvas</div>
      <a className="lv-side-item is-active" href="/new"><Icon name="compose" size={15} /> Neues Design</a>
      <a className="lv-side-item" href="/import"><Icon name="upload" size={15} /> Markenmaterial</a>
      <a className="lv-side-item" href="/probe"><Icon name="flask" size={15} /> Werkstatt</a>
      <a className="lv-side-item" href="/abnahme"><Icon name="check" size={15} /> Abnahme</a>
      <a className="lv-side-item" href="/blindtest"><Icon name="eye" size={15} /> Blindtest</a>
      {recent.length > 0 && <div className="lv-side-label">Zuletzt</div>}
      {recent.slice(0, 10).map((r) => (
        <button key={r.ids[0]} className="lv-side-item is-recent" onClick={() => onOpen(r)} title={`${r.ids.length} ${r.ids.length === 1 ? "Variante" : "Varianten"} · ${new Date(r.at).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" })}`}>
          <span>{r.title === "Eigener Text" ? "Entwurf" : r.title}</span>
          <small>{r.ids.length}×{kits.find((k) => k.id === r.kitId)?.isDesignSystem === false ? " · frei" : ""}</small>
        </button>
      ))}
    </aside>
  );
}

/** „So wird das gebaut“: was das System aus Eingabe, Design System und Referenzen macht. */
/** Papiergröße, wie der Text sie nennt (nur für die Vorschau; entscheiden tut der Router). */
function paperIn(text: string): "A4" | "A3" | "A2" {
  const m = text.match(/\b(?:DIN[\s-]?)?(A[2-4])\b/i);
  const p = m?.[1].toUpperCase();
  return p === "A3" || p === "A2" ? p : "A4";
}

const PAPER_SIZE = { A4: "210 × 297 mm", A3: "297 × 420 mm", A2: "420 × 594 mm" } as const;

function HowCard({ kit, refs, doc, count, live, status, paper = "A4" }: { kit?: KitInfo; refs: number; doc?: string; count: number; live: boolean; status: Status; paper?: "A4" | "A3" | "A2" }) {
  if (!kit) return null;
  return (
    <section className="lv-how">
      <div className="lv-how-title"><Icon name="sparkle" size={14} /> So wird Open Canvas das bauen</div>
      <div className="lv-how-row">
        <div className="lv-how-box">
          <div className="lv-how-box-main"><Icon name="file" size={14} /> {paper}-Poster · {PAPER_SIZE[paper]}</div>
          <div className="lv-how-box-sub"><span className="lv-how-tag">Skill Print</span> {count} {count === 1 ? "Variante" : "Varianten"} · Nano Banana 3 · echte Texte</div>
        </div>
        {(refs > 0 || doc) && (
          <div className="lv-how-box">
            <div className="lv-how-box-main"><Icon name={refs ? "image" : "file"} size={14} /> {refs ? `${refs} ${refs === 1 ? "Referenz" : "Referenzen"}` : "Dokument"}</div>
            <div className="lv-how-box-sub">
              {refs ? (kit.isDesignSystem && kit.imageStyle ? "Aufbau aus der Referenz, Bildsprache aus dem Design System" : "Look der Referenz bleibt, das Motiv passt sich an") : `Fakten aus „${doc}“`}
            </div>
          </div>
        )}
      </div>
      <p className="lv-how-text">
        {kit.isDesignSystem
          ? `Regeln aktiv: Schriften, Logo und Markenfarben für die Texte aus ${kit.name}. ${kit.imageStyle ? "Die Bildsprache legt das Design System fest." : "Motiv, Bildstil und Hintergrund sind frei."}`
          : "Ohne Design System: Nano Banana wählt Farben und Headline-Schrift frei, passend zu deinem Text."}{" "}
        Datum, Ort und Frist setzt Open Canvas wörtlich und prüft ihre Quelle.
      </p>
      <p className="lv-how-foot">
        {!status ? "Prüft …" : live ? `Etwa ${fmtUsd(count * USD_PER_VARIANT)} und rund ${MINUTES} Minuten, die Varianten laufen gleichzeitig.` : "Testbetrieb ohne FAL-Schlüssel: ein einfaches Testplakat läuft durch die ganze Kette, kostenlos."}
      </p>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Fortschritt (E1) mit Varianten rechts (Screen C)
// ---------------------------------------------------------------------------

type RowStatus = "pending" | "running" | "done" | "failed";

interface Row {
  label: string;
  steps: ProbeStep[];
  detail: (doneOf: string) => string;
}

function Generation({ kits, status, probes, busy, watching, error, moreHint, onHome, onResume, onHalt, onMore }: {
  kits: KitInfo[];
  status: Status;
  probes: Probe[];
  busy: boolean;
  watching: boolean;
  error: string | null;
  moreHint: boolean;
  onHome: () => void;
  onResume: () => void;
  onHalt: () => void;
  onMore: () => Promise<string | null>;
}) {
  const [focusId, setFocusId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const sawRunning = useRef(false);
  const first = probes[0];
  const recommended = probes.length > 1 ? recommendedVariant(probes) : null;
  const chosen = probes.find((p) => p.id === focusId);
  // Ohne eigene Wahl steht die empfohlene Variante im Canvas, sobald alle fertig sind
  const focus = chosen ?? (probes.every((p) => p.status !== "running") ? recommended : null) ?? probes[0];
  const paperRoute = probes.map((p) => p.job?.steps.route.output as Route | undefined).find((r) => r?.paper);
  const posterName = `${paperRoute?.paper ?? "A4"} Poster`;
  const kit = kits.find((k) => k.id === first?.kitId) ?? kits[0];
  const n = probes.length;
  const running = probes.some((p) => p.status === "running");
  const allDone = n > 0 && probes.every((p) => p.status !== "running");
  const doneOnes = probes.filter((p) => p.status === "done" && p.routes.A.jobId);
  const ids = probes.map((p) => p.id).join(",");
  const editorHref = (p: Probe) => `/editor?job=${encodeURIComponent(p.routes.A.jobId!)}&v=${ids}`;
  const cost = probes.reduce((s, p) => s + p.costUsd, 0);
  const route = first?.job?.steps.route.output as Route | undefined;
  const refs = first?.refs ?? [];
  const doc = first?.document;
  const live = status?.models === "fal";

  // Fertig geworden, während die Seite offen war: weiter in den Editor (Variante 1 im Canvas)
  useEffect(() => {
    if (running) sawRunning.current = true;
    if (allDone && sawRunning.current && doneOnes.length) {
      sawRunning.current = false;
      const target = chosen?.status === "done" && chosen.routes.A.jobId ? chosen : (recommended ?? doneOnes[0]);
      const t = setTimeout(() => window.location.assign(editorHref(target)), 1200);
      return () => clearTimeout(t);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, allDone, doneOnes.length]);

  if (!first) {
    return (
      <div className="lv-home">
        <Sidebar recent={[]} kits={kits} onOpen={() => {}} />
        <main className="lv-home-main">
          <div className="lv-home-center">
            {error ? <div className="lv-menu-error">{error}</div> : <p className="lv-footnote"><Icon name="loader" size={13} className="lv-spin" /> Lädt …</p>}
            <button className="lv-btn" onClick={onHome}><Icon name="compose" size={14} /> Neues Design</button>
          </div>
        </main>
      </div>
    );
  }

  const rows: Row[] = [
    { label: "Briefing gelesen, Fakten gesichert", steps: ["brief"], detail: (d) => (route ? factLabels(route).join(", ") || "keine Fakten" : `Datum, Ort, Frist mit Quelle${d}`) },
    { label: "Art Direction und Texte", steps: ["art"], detail: (d) => `${refs.length ? "Look der Referenz, " : ""}Richtung, Texte${d}` },
    { label: "Plakat malen", steps: ["generate"], detail: (d) => `Nano Banana 3${d}` },
    { label: "Gemalte Texte entfernen", steps: ["map", "plates"], detail: (d) => `vermessen, wegmalen${d}` },
    { label: "Bild prüfen, einmal nachbessern", steps: ["motif"], detail: (d) => `Reste, Kontrast, nur wenn nötig${d}` },
    { label: "Echte Texte setzen", steps: ["compose", "cutout"], detail: (d) => `${kit?.isDesignSystem ? `Schriften von ${kit.name}` : "freie Headline-Schrift"}${d}` },
    { label: "Prüfen und bewerten", steps: ["verify"], detail: (d) => `Safe Zone, Lesbarkeit, Bewertung${d}` },
  ];
  const rowState = rows.map((r) => aggregate(probes, r.steps, busy || watching));
  const currentRow = rowState.findIndex((s) => s.status === "running");
  const missing = unsupportedFacts(route?.sources);
  const failed = probes.filter((p) => p.status === "failed");
  const title = first.title === "Eigener Text" ? "Entwurf wird erstellt" : first.title;

  return (
    <div className="lv-app">
      <aside className="lv-assistant">
        <div className="lv-assistant-head">
          <button className="lv-icon-btn" title="Neues Design" onClick={onHome}><Icon name="compose" size={16} /></button>
          <span className="lv-logo-dot" /> Open Canvas
        </div>
        <div className="lv-assistant-body">
          {first.briefing.trim() && <div className="lv-bubble-user">{first.briefing}</div>}
          {refs.length > 0 && (
            <div className="lv-bubble-refs">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {refs.map((r, i) => <img key={r.src} src={r.src} alt={`Referenz ${i + 1}`} title={r.source} />)}
            </div>
          )}
          {doc && <div className="lv-bubble-doc"><Icon name="file" size={13} /> {doc.name} <small>{doc.text.length.toLocaleString("de-DE")} Zeichen{doc.truncated ? ", gekürzt" : ""}</small></div>}
          <span className="lv-chip"><Icon name="layers" size={12} /> Skill „Print“ gewählt · {kit?.isDesignSystem ? kit.name : "ohne Design System"}</span>
          {route && doc && <span className="lv-chip"><Icon name="file" size={12} /> „{doc.name}“ gelesen</span>}
          {route && factLabels(route).length > 0 && <span className="lv-chip"><Icon name="lock" size={12} /> Fakten gesichert: {factLabels(route).join(", ")}</span>}
          {refs.length > 0 && probes.some((p) => p.art) && (
            <span className="lv-chip"><Icon name="image" size={12} /> {probes.some((p) => p.art?.vibe) ? "Look der Referenz übernommen" : `${refs.length === 1 ? "Referenz" : "Referenzen"} gelesen`}</span>
          )}
          <span className="lv-chip">
            <Icon name="grid" size={12} /> {n} {n === 1 ? "Variante" : "Varianten"} · {allDone ? (doneOnes.length ? <>Design-System-Check <Icon name="check" size={12} /></> : "nicht fertig") : "laufen gleichzeitig"}
          </span>
          <p className="lv-assistant-text">
            {allDone
              ? doneOnes.length
                ? `Ich habe ${n === 1 ? "einen Entwurf" : `${doneOnes.length} Richtungen`} fertig. Rechts wählst du eine Variante, sie öffnet sich im Editor. Alle Texte sind echte, editierbare Ebenen.`
                : "Leider ist keine Variante fertig geworden. Unten siehst du, wo es gehakt hat."
              : `Ich entwerfe ${n === 1 ? "das Plakat" : `${n} Richtungen gleichzeitig`}: Nano Banana 3 malt jedes Plakat, dann ersetze ich die gemalten Texte durch echte, editierbare Texte${kit?.isDesignSystem ? ` in den Schriften von ${kit.name}` : ""}. Das dauert rund ${MINUTES} Minuten. Du kannst den Tab schließen, der Stand wird nach jedem Schritt gespeichert.`}
          </p>
          {missing.length > 0 && (
            <div className="lv-issue">
              <div className="lv-issue-title"><Icon name="alert" size={15} /> Bitte prüfen</div>
              <div className="lv-issue-detail">
                {missing.map((k) => FACT_LABEL[k]).join(", ")} {missing.length === 1 ? "steht" : "stehen"} so weder im Text{doc ? ` noch in „${doc.name}“` : ""}. Bitte im Editor mit dem Original vergleichen.
              </div>
            </div>
          )}
          {allDone && recommended && (
            <div className="lv-issue">
              <div className="lv-issue-title"><Icon name="sparkle" size={15} /> Empfohlen: Variante {recommended.variant?.index ?? 1}{recommended.art?.direction ? ` „${recommended.art.direction}“` : ""}</div>
              {recommended.routes.A.score?.strength && <div className="lv-issue-detail">{recommended.routes.A.score.strength}</div>}
            </div>
          )}
          {focus?.art && (
            <>
              <div className="lv-section-label">Variante {focus.variant?.index ?? 1}{focus.art.direction ? ` · ${focus.art.direction}` : ""}</div>
              <p className="lv-assistant-text">{focus.art.concept} {focus.art.why}</p>
            </>
          )}
          {failed.length > 0 && (
            <div className="lv-issue is-block">
              <div className="lv-issue-title"><Icon name="alert" size={15} /> {failed.length === 1 ? "Eine Variante ist" : `${failed.length} Varianten sind`} fehlgeschlagen</div>
              {failed.map((p) => <div key={p.id} className="lv-issue-detail">Variante {p.variant?.index ?? 1}: {failure(p)}</div>)}
            </div>
          )}
          {error && <div className="lv-menu-error">{error}</div>}
        </div>
        <div className="lv-composer">
          <textarea className="lv-composer-field" rows={1} disabled placeholder="Ändere etwas am Design, @ für Kontext" aria-label="Ändern geht im Editor" />
          <div className="lv-composer-row">
            <span className="lv-cmp-chip is-design"><Icon name="palette" size={13} /> Design</span>
            <span className="lv-composer-note">Ändern geht, sobald eine Variante im Editor liegt.</span>
            <button className="lv-send" disabled aria-label="Senden"><Icon name="send" size={14} /></button>
          </div>
        </div>
      </aside>

      <div className="lv-main">
        <header className="lv-topbar">
          <button className="lv-icon-btn" title="Zur Startseite" onClick={onHome}><Icon name="x" size={18} /></button>
          <div className="lv-title">
            <div className="lv-title-main">{title}</div>
            <div className="lv-title-sub">
              {allDone ? `${doneOnes.length} von ${n} fertig` : watching ? "läuft in einem anderen Tab" : busy ? "läuft" : "angehalten"}
              {!allDone && currentRow >= 0 ? ` · Schritt ${currentRow + 1} von ${rows.length}` : ""} · nach jedem Schritt gespeichert
            </div>
          </div>
          <span className="lv-pill"><Icon name="grid" size={14} /> {posterName}</span>
          <div className="lv-spacer" />
          <span className="lv-pill lv-pill-ds"><Icon name={kit?.isDesignSystem ? "layers" : "x"} size={14} /> {kit?.isDesignSystem ? kit.name : "Ohne Design System"}</span>
          {focus?.status === "done" && focus.routes.A.jobId ? (
            <a className="lv-btn-primary" href={editorHref(focus)}>Im Editor öffnen</a>
          ) : (
            <button className="lv-btn-primary" disabled>Im Editor öffnen</button>
          )}
        </header>

        <div className="lv-workspace lv-gen-workspace">
          <nav className="lv-rail">
            {[["sparkle", "KI"], ["grid", "Vorlagen"], ["shape", "Elemente"], ["text", "Text"], ["bookmark", "Brand"], ["download", "Uploads"], ["image", "Bilder"]].map(([icon, label]) => (
              <button key={label} className={`lv-rail-item ${label === "KI" ? "is-active" : ""}`} disabled={label !== "KI"}><Icon name={icon} size={18} /><span>{label}</span></button>
            ))}
          </nav>

          <div className="lv-canvas lv-job-canvas">
            <div className="lv-pages">
              {focus && (
                <div className="lv-page-col">
                  <div className="lv-page-label">{posterName} · Variante {focus.variant?.index ?? 1}{focus.art?.direction ? ` · ${focus.art.direction}` : ""}</div>
                  <PosterStage p={focus} n={n} busy={busy || watching} />
                </div>
              )}
            </div>

            <div className="lv-jobcard is-floating">
              <div className="lv-job-head">
                <div className="lv-issue-title">
                  <Icon name={allDone ? (doneOnes.length ? "check" : "alert") : busy || watching ? "loader" : "alert"} size={16} className={!allDone && (busy || watching) ? "lv-spin" : undefined} />
                  {allDone ? (doneOnes.length ? `${n === 1 ? "Entwurf" : "Varianten"} fertig` : "Nicht fertig geworden") : busy || watching ? `${n === 1 ? "Entwurf wird" : `${n} Varianten werden`} erstellt` : "Angehalten"}
                </div>
                <span className="lv-title-sub">{live ? fmtUsd(cost) : "Testbetrieb"} · ca. {MINUTES} Min.</span>
              </div>
              <ol className="lv-steps">
                {rows.map((r, i) => {
                  const st = rowState[i];
                  const doneOf = n > 1 && st.status !== "done" && st.done > 0 ? ` · ${st.done} von ${n}` : n > 1 && st.status === "running" ? ` · 0 von ${n}` : "";
                  return (
                    <li key={r.label} className={`is-${st.status}`}>
                      <Icon name={st.status === "done" ? "check" : st.status === "running" ? "loader" : st.status === "failed" ? "alert" : "circle"} size={15} className={st.status === "running" ? "lv-spin" : undefined} />
                      <span>{r.label}</span>
                      <small>{r.detail(doneOf)}</small>
                    </li>
                  );
                })}
                <li className={`is-${allDone ? (doneOnes.length ? "done" : "failed") : "pending"}`}>
                  <Icon name={allDone ? (doneOnes.length ? "check" : "alert") : "circle"} size={15} />
                  <span>Varianten im Canvas</span>
                  <small>{allDone ? `${doneOnes.length} von ${n}, du wählst` : "du wählst rechts"}</small>
                </li>
              </ol>
              <div className="lv-job-foot">
                {allDone && doneOnes.length > 0 && (() => {
                  const target = focus?.status === "done" && focus.routes.A.jobId ? focus : (recommended ?? doneOnes[0]);
                  return <a className="lv-btn-primary" href={editorHref(target)}>Variante {target.variant?.index ?? 1} im Editor öffnen</a>;
                })()}
                {!allDone && !busy && !watching && (
                  <button className="lv-btn-primary" onClick={onResume}><Icon name="reset" size={14} /> Weiterlaufen lassen</button>
                )}
                {!allDone && busy && <button className="lv-btn lv-btn-sm" onClick={onHalt}><Icon name="x" size={12} /> Anhalten</button>}
                <p className="lv-footnote">Nach jedem Schritt gespeichert. Schlägt ein Schritt fehl, steigt der Lauf dort wieder ein. Du kannst den Tab schließen.</p>
              </div>
            </div>
          </div>

          <aside className="lv-right lv-variants">
            <div className="lv-panel-title">Varianten</div>
            {probes.map((p) => (
              <VariantCard key={p.id} p={p} active={p.id === focus?.id} recommended={p.id === recommended?.id} busy={busy || watching} onFocus={() => setFocusId(p.id)} href={p.status === "done" && p.routes.A.jobId ? editorHref(p) : undefined} />
            ))}
            <button
              className={`lv-btn lv-var-more ${moreHint && allDone ? "is-hint" : ""}`}
              disabled={adding || n >= MAX_VARIANTS || !status}
              title={n >= MAX_VARIANTS ? `Höchstens ${MAX_VARIANTS} Varianten` : live ? `Noch eine Richtung, etwa ${fmtUsd(USD_PER_VARIANT)} und ${MINUTES} Minuten` : "Noch eine Richtung"}
              onClick={async () => {
                setAdding(true);
                const id = await onMore();
                // Die neue Richtung steht im Canvas und öffnet sich, sobald sie fertig ist
                if (id) setFocusId(id);
                setAdding(false);
              }}
            >
              <Icon name={adding ? "loader" : "sparkle"} size={13} className={adding ? "lv-spin" : undefined} /> Mehr Varianten
            </button>
          </aside>
        </div>
        <div className="lv-bottombar">
          <span className="lv-tab is-active"><Icon name="file" size={14} /> 1 · {posterName}</span>
          <button className="lv-tab" disabled title="Story und weitere Formate entstehen als Nächstes aus der gewählten Variante"><Icon name="plus" size={14} /> Format hinzufügen</button>
        </div>
      </div>
    </div>
  );
}

/** Plakat einer Variante: fertige Vorschau, sonst das gemalte Bild, sonst ein Platzhalter. */
function PosterStage({ p, n, busy }: { p: Probe; n: number; busy: boolean }) {
  // Höhe passt sich dem Fenster an, damit die Job-Karte das Plakat nicht verdeckt
  const size = { height: "clamp(260px, calc(100vh - 540px), 640px)", aspectRatio: "210 / 297" } as const;
  const preview = p.routes.A.preview;
  const step = currentStep(p);
  if (preview) {
    return (
      <div className="lv-page-frame" style={size}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="lv-stage-img" src={preview} alt={`Variante ${p.variant?.index ?? 1}`} />
      </div>
    );
  }
  if (p.image) {
    return (
      <div className="lv-page-frame is-growing" style={size}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="lv-stage-img" src={p.image.src} alt="Gemaltes Plakat" />
        {p.status === "running" && <span className="lv-skel-chip"><Icon name={busy ? "loader" : "text"} size={12} className={busy ? "lv-spin" : undefined} /> {step ? STEP_LABEL[step] : "Echte Texte setzen"}</span>}
      </div>
    );
  }
  return (
    <div className="lv-skeleton" style={size}>
      {p.status === "running" && (
        <span className="lv-skel-chip">
          <Icon name="image" size={12} /> {step === "generate" ? `Bild ${p.variant?.index ?? 1} von ${n} · Nano Banana 3` : step ? STEP_LABEL[step] : "wartet"}
        </span>
      )}
      <b style={{ width: "34%", top: "8%" }} />
      <b className="is-big" style={{ width: "72%", top: "45%" }} />
      <b className="is-big" style={{ width: "55%", top: "56%" }} />
      <b style={{ width: "50%", top: "72%" }} />
      <b style={{ width: "64%", top: "77%" }} />
      <b className="is-pill" style={{ width: "46%", top: "86%" }} />
    </div>
  );
}

function VariantCard({ p, active, recommended, busy, onFocus, href }: { p: Probe; active: boolean; recommended: boolean; busy: boolean; onFocus: () => void; href?: string }) {
  const shown = p.routes.A.preview ?? p.image?.src;
  const step = currentStep(p);
  const label = `${p.variant?.index ?? 1} · ${p.art?.direction || (p.art ? p.title : "Variante")}`;
  return (
    <div className={`lv-var ${active ? "is-active" : ""}`}>
      <button className="lv-var-thumb" onClick={onFocus} onDoubleClick={() => href && window.location.assign(href)} aria-label={`Variante ${p.variant?.index ?? 1} anzeigen`}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {shown ? <img src={shown} alt="" /> : <span className="lv-var-ph" />}
        {p.status === "running" && (
          <span className="lv-var-state"><Icon name={busy ? "loader" : "circle"} size={11} className={busy ? "lv-spin" : undefined} /> {step ? STEP_LABEL[step] : ""}</span>
        )}
        {p.status === "failed" && <span className="lv-var-state is-failed"><Icon name="alert" size={11} /> fehlgeschlagen</span>}
        {recommended && <span className="lv-var-badge" title={p.routes.A.score?.strength}>Empfohlen</span>}
      </button>
      <div className="lv-var-caption">
        <span>{label}</span>
        {href && <a href={href} title="Im Editor öffnen"><Icon name="arrow" size={12} /></a>}
      </div>
    </div>
  );
}

function currentStep(p: Probe): ProbeStep | null {
  if (p.status !== "running") return null;
  return PROBE_STEPS.find((s) => (p.steps[s]?.status ?? "pending") !== "done") ?? null;
}

function failure(p: Probe): string {
  const s = PROBE_STEPS.find((x) => p.steps[x]?.status === "failed");
  const msg = (s && p.steps[s].error) || p.routes.A.error || "unbekannter Fehler";
  return `${s ? `${STEP_LABEL[s]}: ` : ""}${msg}`.slice(0, 220);
}

/** Zeile der Job-Karte über alle Varianten: erledigt, läuft, offen oder fehlgeschlagen. */
function aggregate(probes: Probe[], steps: ProbeStep[], moving: boolean): { status: RowStatus; done: number } {
  const done = probes.filter((p) => p.status === "done" || steps.every((s) => p.steps[s]?.status === "done")).length;
  const failed = probes.filter((p) => p.status === "failed" && steps.some((s) => p.steps[s]?.status === "failed")).length;
  const here = probes.filter((p) => {
    const cur = currentStep(p);
    return !!cur && steps.includes(cur);
  }).length;
  if (done === probes.length) return { status: "done", done };
  if (here > 0) return { status: moving ? "running" : "pending", done };
  if (failed > 0 && done + failed >= probes.length) return { status: "failed", done };
  if (failed > 0 && !probes.some((p) => p.status === "running")) return { status: "failed", done };
  return { status: "pending", done };
}

function factLabels(route: Route): string[] {
  const f = route.facts;
  return [f.date && "Datum", f.place && "Ort", f.deadline && "Anmeldefrist", f.contact && "Kontakt"].filter(Boolean) as string[];
}
