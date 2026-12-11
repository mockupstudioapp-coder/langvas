"use client";

import { describeExample } from "@/design-system/direction";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/design-space/editor/icons";
import type { Mapping } from "@/design-space/image-layout/mapping";
import { freeFont } from "@/contract/fonts";
import { FREE_BRIEFING, HEADLINE_SWAP_MIN, PROBE_CLIENT, MAX_REFS, MAX_VARIANTS, PROBE_STEPS, ROUTE_LABEL, ROUTES, STEP_LABEL, type ImageRef, type Probe, type RefImage, type RouteId, type RouteResult } from "@/design-space/image-layout/probe-shared";

type Status = { models: "fal" | "test"; storage: string } | null;

export interface KitItem {
  id: string;
  name: string;
  isDesignSystem: boolean;
  /** Grundvorlagen mit Bild für das Plakat. */
  templates: number;
}

const LAST_KEY = "langvas:probe:last";
const PROBE_KEY = (id: string) => `langvas:probe:${id}`;

const SLOT_COLOR: Record<string, string> = {
  eyebrow: "#8B5CF6", headline: "#2447F5", date: "#16A34A", place: "#0EA5E9", program: "#F59E0B", cta: "#DB2777", contact: "#64748B", other: "#DC2626",
};
const SLOT_NAME: Record<string, string> = {
  eyebrow: "Absender", headline: "Headline", date: "Datum", place: "Ort", program: "Programm", cta: "Anmeldung", contact: "Kontakt", other: "Fremder Text",
};

const BATCH_KEY = "langvas:probe:batch";

type Attachment = { key: string; status: "loading" | "ready" | "error"; label: string; ref?: RefImage; error?: string; preview?: string };

/** Bild im Browser verkleinern (lange Seite 1600 px, JPEG), damit der Upload klein bleibt. */
async function shrinkFile(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.88);
}

const isLink = (t: string) => /^https?:\/\/\S+$/i.test(t.trim());

/** Mindestlänge des eigenen Texts, damit Anlass, Datum und Ort drinstehen können. */
const MIN_TEXT = 8;

export function ProbeView({ kits }: { kits: KitItem[] }) {
  const [status, setStatus] = useState<Status>(null);
  const [kitId, setKitId] = useState((kits.find((k) => k.isDesignSystem) ?? kits[0])?.id ?? "");
  const [probes, setProbes] = useState<Probe[]>([]);
  const [focusId, setFocusId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [text, setText] = useState("");
  const [link, setLink] = useState("");
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [variants, setVariants] = useState(2);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const stop = useRef(false);

  const probe = probes.find((p) => p.id === focusId) ?? probes[0] ?? null;
  const withDb = status?.storage === "neon" || status?.storage === "memory";

  useEffect(() => {
    fetch("/api/status", { cache: "no-store" }).then((r) => r.json()).then(setStatus).catch(() => setStatus(null));
    // ?ids=a,b oder ?id=a öffnet bestimmte Läufe, sonst die zuletzt gestarteten
    const params = new URLSearchParams(window.location.search);
    const fromUrl = (params.get("ids") ?? params.get("id") ?? "").split(",").filter((x) => /^[\w-]{1,80}$/.test(x));
    let ids = fromUrl;
    if (!ids.length) {
      try {
        ids = JSON.parse(localStorage.getItem(BATCH_KEY) ?? "null") ?? [];
      } catch {
        ids = [];
      }
      if (!ids.length && localStorage.getItem(LAST_KEY)) ids = [localStorage.getItem(LAST_KEY)!];
    }
    if (!ids.length) return;
    (async () => {
      const loaded = (
        await Promise.all(
          ids.slice(0, MAX_VARIANTS * 2).map(async (id) => {
            const res = await fetch(`/api/probe/${encodeURIComponent(id)}`, { cache: "no-store" }).catch(() => null);
            const body = res?.ok ? ((await res.json()) as { probe: Probe | null }) : null;
            return body?.probe ?? (JSON.parse(localStorage.getItem(PROBE_KEY(id)) ?? "null") as Probe | null);
          }),
        )
      ).filter((p): p is Probe => !!p);
      if (loaded.length) {
        setProbes(loaded);
        setKitId(loaded[0].kitId);
        if (loaded[0].briefingId === FREE_BRIEFING) setText(loaded[0].briefing);
        if (fromUrl.length) localStorage.setItem(BATCH_KEY, JSON.stringify(loaded.map((p) => p.id)));
      }
    })();
  }, []);

  function remember(p: Probe) {
    setProbes((prev) => (prev.some((x) => x.id === p.id) ? prev.map((x) => (x.id === p.id ? p : x)) : [...prev, p]));
    try {
      localStorage.setItem(PROBE_KEY(p.id), JSON.stringify(p));
    } catch {
      /* zu groß für den Browser-Speicher: liegt in der Datenbank */
    }
  }

  async function step(body: unknown): Promise<Probe> {
    const res = await fetch("/api/probe/step", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const json = (await res.json().catch(() => ({}))) as { probe?: Probe; error?: string };
    if (!res.ok || !json.probe) throw new Error(json.error ?? `HTTP ${res.status}`);
    return json.probe;
  }

  async function runOne(p: Probe) {
    let failures = 0;
    let cur = p;
    while (cur.status === "running" && !stop.current) {
      try {
        cur = await step(withDb ? { id: cur.id } : { probe: cur });
        failures = 0;
        remember(cur);
      } catch (e) {
        // Zeitlimit oder Netz: derselbe Schritt noch einmal (FAL-Anfragen laufen weiter)
        if (++failures >= 3) {
          setError(e instanceof Error ? e.message : String(e));
          break;
        }
      }
    }
  }

  async function runAll(list: Probe[]) {
    stop.current = false;
    setBusy(true);
    setError(null);
    await Promise.all(list.map((p) => runOne(p)));
    setBusy(false);
  }

  async function start() {
    setError(null);
    const refs = attachments.filter((a) => a.status === "ready" && a.ref).map((a) => a.ref!);
    const batchId = `b${Date.now().toString(36)}`;
    try {
      const created: Probe[] = [];
      for (let i = 1; i <= variants; i++) {
        created.push(await step({ client: PROBE_CLIENT, text: text.trim(), kitId, refs: refs.length ? refs : undefined, variant: { index: i, of: variants }, batchId }));
      }
      setProbes(created);
      setFocusId(null);
      created.forEach(remember);
      localStorage.setItem(BATCH_KEY, JSON.stringify(created.map((p) => p.id)));
      localStorage.setItem(LAST_KEY, created[0].id);
      await runAll(created);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function recompose() {
    setError(null);
    try {
      if (!withDb) throw new Error("Neu zusammensetzen braucht die Datenbank");
      const fresh = await Promise.all(probes.filter((p) => p.status !== "running").map((p) => step({ id: p.id, recompose: true })));
      fresh.forEach(remember);
      await runAll(fresh);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function copyReport() {
    if (!probes.length) return;
    await navigator.clipboard.writeText(probes.map(probeReport).join("\n\n---\n\n"));
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  // --- Anhänge ---------------------------------------------------------------
  const slotsLeft = MAX_REFS - attachments.length;

  async function attach(kind: "file" | "link", item: File | string) {
    if (attachments.length >= MAX_REFS) return setError(`Höchstens ${MAX_REFS} Referenzen`);
    const key = crypto.randomUUID();
    const label = typeof item === "string" ? item.replace(/^https?:\/\/(www\.)?/, "").slice(0, 60) : item.name;
    setAttachments((prev) => [...prev, { key, status: "loading", label }]);
    try {
      const body = kind === "file" ? { dataUrl: await shrinkFile(item as File), name: (item as File).name } : { url: (item as string).trim() };
      const res = await fetch("/api/refs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const json = (await res.json().catch(() => ({}))) as RefImage & { error?: string };
      if (!res.ok || !json.src) throw new Error(json.error ?? `HTTP ${res.status}`);
      setAttachments((prev) => prev.map((a) => (a.key === key ? { ...a, status: "ready", ref: { src: json.src, width: json.width, height: json.height, source: json.source }, preview: json.src } : a)));
    } catch (e) {
      setAttachments((prev) => prev.map((a) => (a.key === key ? { ...a, status: "error", error: e instanceof Error ? e.message : String(e) } : a)));
    }
  }

  function attachFiles(files: FileList | File[]) {
    [...files].filter((f) => f.type.startsWith("image/")).slice(0, Math.max(0, slotsLeft)).forEach((f) => void attach("file", f));
  }

  function onPaste(e: React.ClipboardEvent) {
    const files = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
    if (files.length) {
      e.preventDefault();
      attachFiles(files);
      return;
    }
    const text = e.clipboardData.getData("text");
    if (isLink(text)) {
      e.preventDefault();
      void attach("link", text);
    }
  }

  const kit = kits.find((k) => k.id === kitId);
  const live = status?.models === "fal";
  const running = probes.some((p) => p.status === "running");
  const loadingRefs = attachments.some((a) => a.status === "loading");
  const totalCost = probes.reduce((n, p) => n + p.costUsd, 0);

  return (
    <div className="lv-abn lv-probe">
      <header className="lv-abn-head">
        <div>
          <div className="lv-abn-brand"><span className="lv-logo-dot" /> Open Canvas</div>
          <h1>Werkstatt: Bild-Pipeline im Detail</h1>
          <p className="lv-abn-sub">
            Dieselbe Pipeline wie unter <Link href="/new">Neues Design</Link>, hier mit allen Zwischenschritten, Masken, Kosten und Bericht zum Kopieren. Nano Banana 3 malt das
            Plakat mit Text, Langvas misst, wo jeder Text steht, malt ihn weg und setzt echte, editierbare Texte an dieselbe Stelle.
          </p>
        </div>
        <div className="lv-abn-status">
          <Link href="/probe/direction">Vorbilder testen →</Link>
          <span className={`lv-abn-badge ${live ? "is-live" : ""}`}>{status ? (live ? "Echte Modelle (FAL)" : "Testbetrieb, ohne FAL-Schlüssel") : "Prüft …"}</span>
          <span className="lv-abn-badge">{status ? (status.storage === "neon" ? "Speichert in Neon" : status.storage === "memory" ? "Speichert im Server-Speicher" : "Speichert nur im Browser") : "…"}</span>
        </div>
      </header>

      <section
        className={`lv-probe-composer ${dragging ? "is-drop" : ""}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          if (e.dataTransfer.files.length) attachFiles(e.dataTransfer.files);
          else {
            const text = e.dataTransfer.getData("text/uri-list") || e.dataTransfer.getData("text");
            if (isLink(text)) void attach("link", text);
          }
        }}
      >
        <textarea
          className="lv-probe-wish"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onPaste={onPaste}
          rows={3}
          maxLength={4000}
          disabled={busy}
          aria-label="Was soll entstehen?"
          placeholder="Was soll entstehen? Zum Beispiel: Poster fürs Oster-Brunch im Loft, Berlin Main Office, 16. März 2027 ab 10 Uhr. Gern mit Referenz: „so ähnlich wie Bild 1, in unserem Stil“. Bilder und Links kannst du hier einfügen oder hineinziehen."
        />
        {attachments.length > 0 && (
          <ul className="lv-probe-refs">
            {attachments.map((a, i) => (
              <li key={a.key} className={`lv-probe-ref is-${a.status}`} title={a.error ?? a.ref?.source ?? a.label}>
                {a.preview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={a.preview} alt={`Referenz ${i + 1}`} />
                ) : (
                  <span className="lv-probe-ref-ph">{a.status === "loading" ? <Icon name="loader" size={14} className="lv-spin" /> : <Icon name="alert" size={14} />}</span>
                )}
                <span className="lv-probe-ref-n">{i + 1}</span>
                {a.status === "error" && <small className="lv-abn-bad">{a.error}</small>}
                <button aria-label="Entfernen" disabled={busy} onClick={() => setAttachments((prev) => prev.filter((x) => x.key !== a.key))}><Icon name="x" size={11} /></button>
              </li>
            ))}
          </ul>
        )}
        <div className="lv-probe-composer-bar">
          <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={(e) => (e.target.files && attachFiles(e.target.files), (e.target.value = ""))} />
          <button className="lv-btn lv-btn-sm" disabled={busy || slotsLeft <= 0} onClick={() => fileInput.current?.click()}><Icon name="plus" size={12} /> Bild</button>
          <form
            className="lv-probe-link"
            onSubmit={(e) => {
              e.preventDefault();
              if (isLink(link)) {
                void attach("link", link);
                setLink("");
              }
            }}
          >
            <Icon name="link" size={12} />
            <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="Link einfügen (Bild oder Seite, z. B. Pinterest)" disabled={busy || slotsLeft <= 0} />
          </form>
          <span className="lv-abn-muted">{attachments.length}/{MAX_REFS}</span>
          <span className="lv-abn-spacer" />
          <label className="lv-probe-ds" title={kit?.isDesignSystem ? (kit.templates ? `${kit.templates} Grundvorlage${kit.templates > 1 ? "n" : ""} laufen automatisch mit` : "Noch keine Grundvorlage hinterlegt") : "Nano Banana wählt Farben und Headline-Schrift frei"}>
            <Icon name="palette" size={12} />
            <select value={kitId} onChange={(e) => setKitId(e.target.value)} disabled={busy} aria-label="Design System">
              {kits.map((k) => (
                <option key={k.id} value={k.id}>{k.isDesignSystem ? k.name : "Ohne Design System"}</option>
              ))}
            </select>
          </label>
          <span className="lv-probe-variants" role="radiogroup" aria-label="Varianten">
            {Array.from({ length: MAX_VARIANTS }, (_, i) => i + 1).map((n) => (
              <button key={n} role="radio" aria-checked={variants === n} className={variants === n ? "is-active" : ""} disabled={busy} onClick={() => setVariants(n)}>{n}</button>
            ))}
            <span className="lv-abn-muted">{variants === 1 ? "Variante" : "Varianten"}</span>
          </span>
          {busy ? (
            <button className="lv-btn" onClick={() => (stop.current = true)}><Icon name="x" size={14} /> Anhalten</button>
          ) : (
            <button className="lv-btn-primary" onClick={() => void start()} disabled={!status || loadingRefs || text.trim().length < MIN_TEXT} title={text.trim().length < MIN_TEXT ? "Schreib kurz, was entstehen soll: Anlass, Datum, Ort" : undefined}><Icon name="sparkle" size={14} /> Erzeugen</button>
          )}
        </div>
      </section>

      <div className="lv-abn-controls">
        <p className="lv-abn-muted lv-abn-note" style={{ margin: 0 }}>
          {live ? `Etwa 0,16 $ und rund 3 Minuten pro Variante; Varianten laufen gleichzeitig. Die Seite kann offen bleiben, ein Neuladen setzt fort.` : "Ohne FAL-Schlüssel läuft ein einfaches Test-Plakat durch die ganze Kette, kostenlos."}
          {probes.length > 0 && <> Bisher {fmtUsd(totalCost)}.</>}
        </p>
        <span className="lv-abn-spacer" />
        {!busy && running && <button className="lv-btn" onClick={() => void runAll(probes.filter((p) => p.status === "running"))}><Icon name="reset" size={14} /> Weiterlaufen lassen</button>}
        {!busy && probes.length > 0 && !running && <button className="lv-btn" onClick={() => void recompose()} title="Bilder bleiben, Texte und Prüfung werden neu gebaut (fast ohne Kosten)"><Icon name="reset" size={14} /> Neu zusammensetzen</button>}
        {probes.length > 0 && <button className="lv-btn" onClick={() => void copyReport()}><Icon name={copied ? "check" : "file"} size={14} /> {copied ? "Kopiert" : "Bericht kopieren"}</button>}
      </div>
      {error && <p className="lv-abn-bad">Fehler: {error}</p>}

      {probes.length > 1 && (
        <section className="lv-probe-variant-grid">
          {probes.map((p) => <VariantCard key={p.id} p={p} active={probe?.id === p.id} busy={busy} onFocus={() => setFocusId(p.id)} />)}
        </section>
      )}

      {probe && <ProbeDetail probe={probe} busy={busy} />}
    </div>
  );
}

/** Nur Weg A; ältere Läufe tragen B und C noch in den Daten, die zeigen wir nicht mehr. */
function wantedRoutes(_p: Probe): RouteId[] {
  return ROUTES;
}

function currentStep(p: Probe): string {
  const s = PROBE_STEPS.find((x) => (p.steps[x]?.status ?? (p.status === "done" ? "done" : "pending")) !== "done");
  return s ? STEP_LABEL[s] : "fertig";
}

function VariantCard({ p, active, busy, onFocus }: { p: Probe; active: boolean; busy: boolean; onFocus: () => void }) {
  const r = wantedRoutes(p).map((id) => p.routes[id]).find((x) => x.status !== "failed") ?? p.routes[wantedRoutes(p)[0]];
  const shown = r.preview ?? p.image?.src;
  return (
    <article className={`lv-abn-card lv-probe-variant ${active ? "is-active" : ""}`}>
      <button className="lv-probe-variant-hit" onClick={onFocus} aria-label={`Variante ${p.variant?.index ?? 1} anzeigen`}>
        <div className="lv-probe-frame">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {shown ? <img src={shown} alt={`Variante ${p.variant?.index ?? 1}`} /> : <span className="lv-abn-muted">{p.status === "running" ? currentStep(p) : "kein Bild"}</span>}
        </div>
      </button>
      <header className="lv-probe-route-head">
        <h2>Variante {p.variant?.index ?? 1}</h2>
        <span className="lv-abn-muted">
          {p.status === "running" ? (busy ? <><Icon name="loader" size={11} className="lv-spin" /> {currentStep(p)}</> : `angehalten: ${currentStep(p)}`) : p.status === "failed" ? "fehlgeschlagen" : fmtUsd(p.costUsd)}
        </span>
      </header>
      {p.art && <p className="lv-probe-text">{p.art.concept}</p>}
      {r.error && r.status === "failed" && <p className="lv-abn-bad lv-probe-text">{r.error}</p>}
      {r.jobId && r.status === "done" && (
        <Link className="lv-btn lv-btn-sm" href={`/editor?job=${encodeURIComponent(r.jobId)}`} target="_blank"><Icon name="arrow" size={12} /> Im Editor öffnen</Link>
      )}
    </article>
  );
}

function ProbeDetail({ probe, busy }: { probe: Probe; busy: boolean }) {
  const totalMs = Object.values(probe.steps).reduce((n, s) => n + (s.finishedAt && s.startedAt ? s.finishedAt - s.startedAt : 0), 0);
  const refs = [...(probe.refs ?? []), ...(probe.templates ?? [])];
  const font = probe.art?.typeface ? freeFont(probe.art.typeface) : null;
  return (
    <div className="lv-abn-grid">
      <aside className="lv-abn-card">
        <h2>Ablauf · {probe.briefingId === FREE_BRIEFING ? "" : `${probe.briefingId} `}{probe.title}{probe.variant && probe.variant.of > 1 ? ` · Variante ${probe.variant.index}` : ""}</h2>
        <ul className="lv-abn-crit">
          {PROBE_STEPS.map((s) => {
            // Ältere Läufe kennen neuere Schritte nicht: fertige Läufe zeigen sie als erledigt
            const st = probe.steps[s] ?? { status: probe.status === "done" ? ("done" as const) : ("pending" as const), attempts: 0 };
            const v = st.status === "done" ? "ok" : st.status === "failed" ? "fail" : "open";
            const runningHere = busy && probe.status === "running" && st.status !== "done" && PROBE_STEPS.find((x) => (probe.steps[x]?.status ?? "pending") !== "done") === s;
            return (
              <li key={s}>
                <span className={`lv-abn-verdict is-${v}`}><Icon name={v === "ok" ? "check" : v === "fail" ? "x" : runningHere ? "loader" : "circle"} size={13} className={runningHere ? "lv-spin" : undefined} /></span>
                <span className="lv-abn-crit-text">
                  {STEP_LABEL[s]}
                  {st.error && <small className="lv-abn-bad">{st.error}</small>}
                </span>
                <b>{st.finishedAt && st.startedAt ? `${Math.round((st.finishedAt - st.startedAt) / 1000)} s` : runningHere ? "läuft" : ""}</b>
              </li>
            );
          })}
        </ul>
        <p className="lv-abn-muted">
          Gesamt {Math.round(totalMs / 1000)} s · Kosten {fmtUsd(probe.costUsd)}{probe.costComplete ? "" : " (nicht jeder Baustein meldet seinen Preis)"}
        </p>
        {(probe.briefingId === FREE_BRIEFING || probe.wish || refs.length > 0) && (
          <>
            <h2 className="lv-probe-h2">{probe.briefingId === FREE_BRIEFING ? "Dein Text, Referenzen und Vorlagen" : "Wunsch, Referenzen und Vorlagen"}</h2>
            {probe.briefingId === FREE_BRIEFING && <p className="lv-probe-text">„{probe.briefing}“</p>}
            {probe.wish && <p className="lv-probe-text">„{probe.wish}“</p>}
            {refs.length > 0 && (
              <ul className="lv-probe-refs is-static">
                {refs.map((r, i) => {
                  const uses = probe.art?.references?.filter((u) => u.image === i + 1) ?? [];
                  const use = uses[0];
                  return (
                    <li key={r.src} className={`lv-probe-ref ${r.template ? "is-template" : ""}`} title={`${r.template ? `Grundvorlage aus dem Design System: ${r.template.name}. ` : ""}${uses.length ? uses.map((u) => `${REF_ROLE[u.role]}: ${u.take}`).join(" ") : (r.source ?? "")}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={r.src} alt={r.template ? `Vorlage ${r.template.name}` : `Referenz ${i + 1}`} />
                      <span className="lv-probe-ref-n">{r.template ? "DS" : i + 1}</span>
                      {use && <small className={`lv-probe-ref-role is-${use.role}`}>{[...new Set(uses.map((u) => REF_ROLE[u.role]))].join(" + ")}</small>}
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
        {probe.direction && <>
          <h2 className="lv-probe-h2">Marke für diesen Auftrag</h2>
          <p className="lv-probe-text">{[probe.direction.style, ...probe.direction.guidance].filter(Boolean).join(" • ")}</p>
          {probe.direction.exemplars.map(e => <p className="lv-probe-text" key={e.id}><b>{e.title}</b> · {describeExample(e)}</p>)}
          {!probe.direction.exemplars.length && <p>Kein passendes Vorbild.</p>}
        </>}
        {probe.art && (
          <>
            <h2 className="lv-probe-h2">Art Direction</h2>
            <p className="lv-probe-text"><b>{probe.art.concept}</b> {probe.art.why}</p>
            {font && <p className="lv-probe-text">Ohne Design System gewählt: Headline in {font.label}, Farben: {probe.art.palette}</p>}
            {probe.art.vibe?.trim() && <p className="lv-probe-text">Look aus der Referenz: {probe.art.vibe}</p>}
            {!!probe.art.references?.length && (
              <ul className="lv-probe-text lv-probe-uses">
                {probe.art.references.map((u, i) => <li key={`${u.image}-${i}`}><b>Bild {u.image} · {REF_ROLE[u.role]}:</b> {u.take}</li>)}
              </ul>
            )}
            <details className="lv-probe-details">
              <summary>Prompt an Nano Banana 3</summary>
              <pre>{probe.prompt}</pre>
            </details>
          </>
        )}
        {probe.log.length > 0 && (
          <details className="lv-probe-details">
            <summary>Protokoll</summary>
            <pre>{probe.log.join("\n")}</pre>
          </details>
        )}
      </aside>

      <section className="lv-probe-routes">
        {wantedRoutes(probe).map((id) => <RouteCard key={id} id={id} r={probe.routes[id]} probe={probe} />)}
        {probe.mapping && <Legend mapping={probe.mapping} />}
      </section>
    </div>
  );
}

const REF_ROLE: Record<string, string> = { layout: "Aufbau", style: "Bildsprache", motif: "Motiv", ignore: "nicht genutzt" };

function RouteCard({ id, r, probe }: { id: RouteId; r: RouteResult; probe: Probe }) {
  const original = r.original ?? probe.image;
  const avgFit = r.fit?.length ? r.fit.reduce((n, f) => n + f.overlap, 0) / r.fit.length : null;
  return (
    <article className="lv-abn-card lv-probe-route">
      <header className="lv-probe-route-head">
        <h2>{id} · {ROUTE_LABEL[id]}</h2>
        <span className="lv-abn-muted">{r.status === "failed" ? "fehlgeschlagen" : r.status === "done" ? `${Math.round(r.ms / 1000)} s · ${fmtUsd(r.costUsd)}${r.costKnown ? "" : "+"}` : "läuft"}</span>
      </header>
      {r.error && <p className="lv-abn-bad lv-probe-text">{r.error}</p>}
      <div className="lv-probe-thumbs">
        <Thumb label="Bild mit Text" image={original} mapping={r.mapping} />
        <Thumb label="Hintergrund ohne Text" src={r.plateRaster ?? r.plate?.src} />
        <Thumb label="Ergebnis mit echtem Text" src={r.preview} />
      </div>
      {r.check && (
        <ul className="lv-abn-checks">
          <Check ok={(r.check.clean && !r.check.artifacts.length) || !!r.check.repaired} text={r.check.clean && !r.check.artifacts.length ? "Hintergrund sauber (Vision-Prüfung)" : `Reste im Hintergrund: ${[...r.check.leftovers, ...r.check.artifacts].join("; ")}${r.check.repaired ? " → nachgebessert" : ""}`} />
          {r.check.diffOutside !== null && <Check ok={r.check.diffOutside < 3} text={`Bild außerhalb der Texte verändert: ${r.check.diffOutside.toFixed(1)} % (Ziel unter 3 %)`} />}
          {avgFit !== null && <Check ok={avgFit >= 0.6} text={`Deckung unserer Schrift mit dem Bild: Ø ${Math.round(avgFit * 100)} % (${r.fit!.map((f) => `${SLOT_NAME[f.slot]} ${Math.round(f.overlap * 100)}`).join(", ")})`} />}
          {r.headline && (
            <Check
              ok={r.headline.decision === "text" || !!r.headline.cutout}
              text={`Headline: ${r.headline.decision === "text" ? "echte DS-Schrift" : r.headline.cutout ? "Artwork-Ebene (ausgeschnitten)" : "Artwork, Ausschnitt fehlt"} · Stil ${r.headline.style ?? "?"}${r.headline.score !== null ? ` · Ähnlichkeit ${r.headline.score.toFixed(2)} (tauschen ab ${HEADLINE_SWAP_MIN})` : ""}`}
            />
          )}
          {!!r.missing?.length && <Check ok={false} text={`Nicht im Bild, an Standardstelle gesetzt: ${r.missing.map((s) => SLOT_NAME[s]).join(", ")}`} />}
          {r.motif && (
            <Check
              ok={!r.motif.weak.length || !!r.motif.repaired}
              text={!r.motif.weak.length ? "Kontrast im Motiv: alles gut zu sehen (Vision-Prüfung)" : `Kontrast im Motiv: ${r.motif.weak.map((w) => w.label).join("; ")}${r.motif.repaired ? ` → umgefärbt (${r.motif.weak.map((w) => w.color).join(", ")})` : r.motif.note ? ` · ${r.motif.note}` : ""}`}
            />
          )}
          {r.adjusted?.map((a) => <Check key={a} ok text={`Nachgebessert: ${a}`} />)}
          {r.score && (
            <Check
              ok={r.score.sendable}
              text={`Bewertung ${r.score.total.toFixed(1).replace(".", ",")} / 5${r.score.sendable ? ", sendefähig" : ", noch nicht sendefähig"} · ${r.score.scores.map((x) => `${x.criterion} ${x.score}`).join(", ")}${r.score.strength ? ` · Stärke: ${r.score.strength}` : ""}${r.score.weakness ? ` · Schwäche: ${r.score.weakness}` : ""}`}
            />
          )}
        </ul>
      )}
      {r.jobId && r.status === "done" && (
        <Link className="lv-btn lv-btn-sm" href={`/editor?job=${encodeURIComponent(r.jobId)}`} target="_blank"><Icon name="arrow" size={12} /> Im Editor öffnen</Link>
      )}
    </article>
  );
}

function Thumb({ label, src, image, mapping }: { label: string; src?: string; image?: ImageRef; mapping?: Mapping }) {
  const url = image?.src ?? src;
  return (
    <figure className="lv-probe-thumb">
      <div className="lv-probe-frame">
        {url ? (
          <a href={url.startsWith("data:") ? undefined : url} target="_blank" rel="noreferrer">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt={label} />
            {mapping?.blocks.map((b, i) => (
              <span
                key={i}
                className="lv-probe-box"
                title={`${SLOT_NAME[b.slot]}: ${b.text}`}
                style={{ left: `${b.box.xmin / 10}%`, top: `${b.box.ymin / 10}%`, width: `${(b.box.xmax - b.box.xmin) / 10}%`, height: `${(b.box.ymax - b.box.ymin) / 10}%`, borderColor: SLOT_COLOR[b.slot] }}
              />
            ))}
          </a>
        ) : (
          <span className="lv-abn-muted">noch nicht da</span>
        )}
      </div>
      <figcaption>{label}</figcaption>
    </figure>
  );
}

function Check({ ok, text }: { ok: boolean; text: string }) {
  return (
    <li>
      <span className={`lv-abn-verdict is-${ok ? "ok" : "fail"}`}><Icon name={ok ? "check" : "x"} size={12} /></span>
      <span>{text}</span>
    </li>
  );
}

function Legend({ mapping }: { mapping: Mapping }) {
  const slots = [...new Set(mapping.blocks.map((b) => b.slot))];
  return (
    <p className="lv-probe-legend">
      {slots.map((s) => (
        <span key={s}><i style={{ borderColor: SLOT_COLOR[s] }} /> {SLOT_NAME[s]}</span>
      ))}
    </p>
  );
}

function fmtUsd(n: number): string {
  return `${n.toFixed(2).replace(".", ",")} $`;
}

export function probeReport(p: Probe): string {
  const lines = [`# Probe Bild nachbauen · ${p.briefingId === FREE_BRIEFING ? "" : `${p.briefingId} `}${p.title}`, "", `${new Date(p.updatedAt).toLocaleString("de-DE")} · ${p.provider === "fal" ? "echte Modelle" : "Testbetrieb"} · Kosten ${fmtUsd(p.costUsd)}${p.costComplete ? "" : " (unvollständig gemeldet)"}`, ""];
  if (p.variant && p.variant.of > 1) lines.push(`Variante ${p.variant.index} von ${p.variant.of}`, "");
  if (p.briefingId === FREE_BRIEFING) lines.push(`Text: ${p.briefing}`, "");
  if (p.wish) lines.push(`Wunsch: ${p.wish}`, "");
  if (p.direction) lines.push("Marke für diesen Auftrag", p.direction.style, ...p.direction.guidance, ...p.direction.exemplars.map(e => e.title + " · " + describeExample(e)), "");
  if (p.kitId) lines.push(`Design System: ${p.kitId}${p.templates?.length ? `, ${p.templates.length} Grundvorlage${p.templates.length > 1 ? "n" : ""}` : ""}${p.art?.typeface ? `, freie Headline-Schrift ${p.art.typeface}` : ""}`, "");
  if (p.refs?.length) lines.push(`Referenzen: ${p.refs.length}${p.art?.references?.length ? ` (${p.art.references.map((u) => `Bild ${u.image} ${REF_ROLE[u.role]}`).join(", ")})` : ""}`, "");
  if (p.art) lines.push(`Art Direction: ${p.art.concept}`, "");
  if (p.art?.vibe?.trim()) lines.push(`Look aus der Referenz: ${p.art.vibe}`, "");
  for (const id of ROUTES) {
    const r = p.routes[id];
    lines.push(`## ${id} · ${ROUTE_LABEL[id]}`);
    if (r.status === "failed") lines.push(`Fehlgeschlagen: ${r.error ?? "?"}`);
    if (r.check) {
      lines.push(`- Hintergrund sauber: ${r.check.clean ? "ja" : "nein"}${r.check.leftovers.length ? ` (${r.check.leftovers.join("; ")})` : ""}`);
      if (r.check.artifacts.length) lines.push(`- Fehler im Bild: ${r.check.artifacts.join("; ")}`);
      if (r.check.repaired) lines.push("- Reste und Fehler: einmal nachgebessert");
      if (r.check.diffOutside !== null) lines.push(`- Verändert außerhalb der Texte: ${r.check.diffOutside.toFixed(1)} %`);
    }
    if (r.fit?.length) lines.push(`- Deckung: ${r.fit.map((f) => `${SLOT_NAME[f.slot]} ${Math.round(f.overlap * 100)} %`).join(", ")}`);
    if (r.headline) lines.push(`- Headline: ${r.headline.decision === "text" ? "echte Schrift" : "Artwork"}, Stil ${r.headline.style ?? "?"}, Ähnlichkeit ${r.headline.score ?? "–"}`);
    if (r.missing?.length) lines.push(`- Nicht im Bild: ${r.missing.map((s) => SLOT_NAME[s]).join(", ")}`);
    if (r.motif) lines.push(`- Kontrast im Motiv: ${r.motif.weak.length ? `${r.motif.weak.map((w) => w.label).join("; ")}${r.motif.repaired ? ` → umgefärbt (${r.motif.weak.map((w) => w.color).join(", ")})` : r.motif.note ? ` (${r.motif.note})` : ""}` : "gut"}`);
    for (const a of r.adjusted ?? []) lines.push(`- Nachgebessert: ${a}`);
    if (r.score) {
      lines.push(`- Bewertung: ${r.score.total.toFixed(2)} / 5, ${r.score.sendable ? "sendefähig" : "nicht sendefähig"} (${r.score.scores.map((x) => `${x.criterion} ${x.score}`).join(", ")})`);
      if (r.score.strength) lines.push(`  Stärke: ${r.score.strength}`);
      if (r.score.weakness) lines.push(`  Schwäche: ${r.score.weakness}`);
    }
    lines.push(`- Zeit ${Math.round(r.ms / 1000)} s, Kosten ${fmtUsd(r.costUsd)}${r.costKnown ? "" : "+"}`, "");
  }
  return lines.join("\n");
}
