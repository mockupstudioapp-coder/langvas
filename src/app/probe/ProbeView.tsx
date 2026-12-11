"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Icon } from "@/design-space/editor/icons";
import type { Mapping } from "@/design-space/image-layout/mapping";
import { PROBE_STEPS, ROUTE_LABEL, ROUTES, STEP_LABEL, HEADLINE_SWAP_MIN, type ImageRef, type Probe, type RouteId, type RouteResult } from "@/design-space/image-layout/probe-shared";

interface BriefingItem {
  id: string;
  title: string;
  kit: string;
  text: string;
}

type Status = { models: "fal" | "test"; storage: string } | null;

const LAST_KEY = "langvas:probe:last";
const PROBE_KEY = (id: string) => `langvas:probe:${id}`;

const SLOT_COLOR: Record<string, string> = {
  eyebrow: "#8B5CF6", headline: "#2447F5", date: "#16A34A", place: "#0EA5E9", program: "#F59E0B", cta: "#DB2777", contact: "#64748B", other: "#DC2626",
};
const SLOT_NAME: Record<string, string> = {
  eyebrow: "Absender", headline: "Headline", date: "Datum", place: "Ort", program: "Programm", cta: "Anmeldung", contact: "Kontakt", other: "Fremder Text",
};

export function ProbeView({ briefings }: { briefings: BriefingItem[] }) {
  const [status, setStatus] = useState<Status>(null);
  const [selected, setSelected] = useState(briefings[0]?.id ?? "");
  const [probe, setProbe] = useState<Probe | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const stop = useRef(false);

  useEffect(() => {
    fetch("/api/status", { cache: "no-store" }).then((r) => r.json()).then(setStatus).catch(() => setStatus(null));
    // ?id=… öffnet einen bestimmten Lauf (z. B. einen, der über die API gestartet wurde)
    const fromUrl = new URLSearchParams(window.location.search).get("id");
    const last = fromUrl && /^[\w-]{1,80}$/.test(fromUrl) ? fromUrl : localStorage.getItem(LAST_KEY);
    if (!last) return;
    (async () => {
      const res = await fetch(`/api/probe/${encodeURIComponent(last)}`, { cache: "no-store" }).catch(() => null);
      const body = res?.ok ? ((await res.json()) as { probe: Probe | null }) : null;
      const p = body?.probe ?? (JSON.parse(localStorage.getItem(PROBE_KEY(last)) ?? "null") as Probe | null);
      if (p) {
        setProbe(p);
        setSelected(p.briefingId);
        if (fromUrl) localStorage.setItem(LAST_KEY, p.id);
      }
    })();
  }, []);

  function remember(p: Probe) {
    setProbe(p);
    localStorage.setItem(LAST_KEY, p.id);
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

  async function run(p: Probe) {
    stop.current = false;
    setBusy(true);
    setError(null);
    const withDb = status?.storage === "neon" || status?.storage === "memory";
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
    setBusy(false);
  }

  async function start() {
    setError(null);
    try {
      const p = await step({ briefingId: selected });
      remember(p);
      await run(p);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function recompose() {
    if (!probe) return;
    setError(null);
    try {
      const withDb = status?.storage === "neon" || status?.storage === "memory";
      if (!withDb) throw new Error("Neu zusammensetzen braucht die Datenbank");
      const p = await step({ id: probe.id, recompose: true });
      remember(p);
      await run(p);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function copyReport() {
    if (!probe) return;
    await navigator.clipboard.writeText(probeReport(probe));
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  const briefing = briefings.find((b) => b.id === selected);
  const live = status?.models === "fal";
  const totalMs = probe ? Object.values(probe.steps).reduce((n, s) => n + (s.finishedAt && s.startedAt ? s.finishedAt - s.startedAt : 0), 0) : 0;

  return (
    <div className="lv-abn lv-probe">
      <header className="lv-abn-head">
        <div>
          <div className="lv-abn-brand"><span className="lv-logo-dot" /> Open Canvas</div>
          <h1>Probe: Plakat aus dem Bild nachbauen</h1>
          <p className="lv-abn-sub">
            Nano Banana 3 malt das Plakat mit Text. Langvas misst, wo jeder Text steht, holt einen Hintergrund ohne Text und setzt echte, editierbare Texte in den Schriften des
            Design Systems an dieselbe Stelle. Drei Wege im Vergleich: A malt den Text mit Maske weg, B zerlegt das Bild in Ebenen, C lässt direkt ein SVG mit echtem Text erzeugen.
          </p>
        </div>
        <div className="lv-abn-status">
          <span className={`lv-abn-badge ${live ? "is-live" : ""}`}>{status ? (live ? "Echte Modelle (FAL)" : "Testbetrieb, ohne FAL-Schlüssel") : "Prüft …"}</span>
          <span className="lv-abn-badge">{status ? (status.storage === "neon" ? "Speichert in Neon" : status.storage === "memory" ? "Speichert im Server-Speicher" : "Speichert nur im Browser") : "…"}</span>
        </div>
      </header>

      <div className="lv-abn-controls">
        <div className="lv-probe-pick" role="radiogroup" aria-label="Briefing">
          {briefings.map((b) => (
            <button key={b.id} role="radio" aria-checked={selected === b.id} className={`lv-probe-chip ${selected === b.id ? "is-active" : ""}`} disabled={busy} onClick={() => setSelected(b.id)}>
              {b.id} · {b.title}
            </button>
          ))}
        </div>
        <span className="lv-abn-spacer" />
        {busy ? (
          <button className="lv-btn" onClick={() => (stop.current = true)}><Icon name="x" size={14} /> Anhalten</button>
        ) : (
          <>
            {probe?.status === "running" && <button className="lv-btn" onClick={() => void run(probe)}><Icon name="reset" size={14} /> Weiterlaufen lassen</button>}
            {probe && probe.status !== "running" && !busy && <button className="lv-btn" onClick={() => void recompose()} title="Bilder bleiben, Texte und Prüfung werden neu gebaut (fast ohne Kosten)"><Icon name="reset" size={14} /> Neu zusammensetzen</button>}
            <button className="lv-btn-primary" onClick={() => void start()} disabled={!status}><Icon name="sparkle" size={14} /> Probe starten</button>
          </>
        )}
        {probe && <button className="lv-btn" onClick={() => void copyReport()}><Icon name={copied ? "check" : "file"} size={14} /> {copied ? "Kopiert" : "Bericht kopieren"}</button>}
      </div>
      <p className="lv-abn-muted lv-abn-note">
        {live ? "Ein Lauf kostet FAL-Guthaben (Schätzung unter 2 €) und dauert einige Minuten. Die Seite kann offen bleiben, ein Neuladen setzt den Lauf fort." : "Ohne FAL-Schlüssel läuft ein einfaches Test-Plakat durch die ganze Kette, kostenlos."}
        {briefing && <> Briefing: „{briefing.text.slice(0, 140)}{briefing.text.length > 140 ? " …" : ""}“</>}
      </p>
      {error && <p className="lv-abn-bad">Fehler: {error}</p>}

      {probe && (
        <div className="lv-abn-grid">
          <aside className="lv-abn-card">
            <h2>Ablauf · {probe.briefingId} {probe.title}</h2>
            <ul className="lv-abn-crit">
              {PROBE_STEPS.map((s) => {
                const st = probe.steps[s];
                const v = st.status === "done" ? "ok" : st.status === "failed" ? "fail" : "open";
                const running = busy && st.status !== "done" && PROBE_STEPS.find((x) => probe.steps[x].status !== "done") === s;
                return (
                  <li key={s}>
                    <span className={`lv-abn-verdict is-${v}`}><Icon name={v === "ok" ? "check" : v === "fail" ? "x" : running ? "loader" : "circle"} size={13} className={running ? "lv-spin" : undefined} /></span>
                    <span className="lv-abn-crit-text">
                      {STEP_LABEL[s]}
                      {st.error && <small className="lv-abn-bad">{st.error}</small>}
                    </span>
                    <b>{st.finishedAt && st.startedAt ? `${Math.round((st.finishedAt - st.startedAt) / 1000)} s` : running ? "läuft" : ""}</b>
                  </li>
                );
              })}
            </ul>
            <p className="lv-abn-muted">
              Gesamt {Math.round(totalMs / 1000)} s · Kosten {fmtUsd(probe.costUsd)}{probe.costComplete ? "" : " (nicht jeder Baustein meldet seinen Preis)"}
            </p>
            {probe.art && (
              <>
                <h2 className="lv-probe-h2">Art Direction</h2>
                <p className="lv-probe-text"><b>{probe.art.concept}</b> {probe.art.why}</p>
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
            {ROUTES.map((id) => <RouteCard key={id} id={id} r={probe.routes[id]} probe={probe} />)}
            {probe.mapping && <Legend mapping={probe.mapping} />}
          </section>
        </div>
      )}
    </div>
  );
}

function RouteCard({ id, r, probe }: { id: RouteId; r: RouteResult; probe: Probe }) {
  const original = r.original ?? (id === "C" ? probe.svg?.preview : probe.image);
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
          <Check ok={r.check.clean} text={r.check.clean ? "Hintergrund sauber (Vision-Prüfung)" : `Reste im Hintergrund: ${[...r.check.leftovers, ...r.check.artifacts].join("; ")}`} />
          {r.check.diffOutside !== null && <Check ok={r.check.diffOutside < 3} text={`Bild außerhalb der Texte verändert: ${r.check.diffOutside.toFixed(1)} % (Ziel unter 3 %)`} />}
          {avgFit !== null && <Check ok={avgFit >= 0.6} text={`Deckung unserer Schrift mit dem Bild: Ø ${Math.round(avgFit * 100)} % (${r.fit!.map((f) => `${SLOT_NAME[f.slot]} ${Math.round(f.overlap * 100)}`).join(", ")})`} />}
          {r.headline && (
            <Check
              ok={r.headline.decision === "text" || !!r.headline.cutout}
              text={`Headline: ${r.headline.decision === "text" ? "echte DS-Schrift" : r.headline.cutout ? "Artwork-Ebene (ausgeschnitten)" : "Artwork, Ausschnitt fehlt"} · Stil ${r.headline.style ?? "?"}${r.headline.score !== null ? ` · Ähnlichkeit ${r.headline.score.toFixed(2)} (tauschen ab ${HEADLINE_SWAP_MIN})` : ""}`}
            />
          )}
          {!!r.missing?.length && <Check ok={false} text={`Nicht im Bild, an Standardstelle gesetzt: ${r.missing.map((s) => SLOT_NAME[s]).join(", ")}`} />}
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
  const lines = [`# Probe Bild nachbauen · ${p.briefingId} ${p.title}`, "", `${new Date(p.updatedAt).toLocaleString("de-DE")} · ${p.provider === "fal" ? "echte Modelle" : "Testbetrieb"} · Kosten ${fmtUsd(p.costUsd)}${p.costComplete ? "" : " (unvollständig gemeldet)"}`, ""];
  if (p.art) lines.push(`Art Direction: ${p.art.concept}`, "");
  for (const id of ROUTES) {
    const r = p.routes[id];
    lines.push(`## ${id} · ${ROUTE_LABEL[id]}`);
    if (r.status === "failed") lines.push(`Fehlgeschlagen: ${r.error ?? "?"}`);
    if (r.check) {
      lines.push(`- Hintergrund sauber: ${r.check.clean ? "ja" : "nein"}${r.check.leftovers.length ? ` (${r.check.leftovers.join("; ")})` : ""}`);
      if (r.check.artifacts.length) lines.push(`- Fehler im Bild: ${r.check.artifacts.join("; ")}`);
      if (r.check.diffOutside !== null) lines.push(`- Verändert außerhalb der Texte: ${r.check.diffOutside.toFixed(1)} %`);
    }
    if (r.fit?.length) lines.push(`- Deckung: ${r.fit.map((f) => `${SLOT_NAME[f.slot]} ${Math.round(f.overlap * 100)} %`).join(", ")}`);
    if (r.headline) lines.push(`- Headline: ${r.headline.decision === "text" ? "echte Schrift" : "Artwork"}, Stil ${r.headline.style ?? "?"}, Ähnlichkeit ${r.headline.score ?? "–"}`);
    if (r.missing?.length) lines.push(`- Nicht im Bild: ${r.missing.map((s) => SLOT_NAME[s]).join(", ")}`);
    lines.push(`- Zeit ${Math.round(r.ms / 1000)} s, Kosten ${fmtUsd(r.costUsd)}${r.costKnown ? "" : "+"}`, "");
  }
  return lines.join("\n");
}
