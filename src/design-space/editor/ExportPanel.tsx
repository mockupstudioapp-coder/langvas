"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { printSource, type Design, type Measurements, type Page } from "@/contract/design";
import type { PreflightResult } from "@/design-space/export/preflight";
import { MIN_PRINT_PPI, needsUpscale, PRINT_PPI, printImages, UPSCALE_USD, type ImageSize, type PrintVersionInput } from "@/design-space/export/print-res";
import type { ContentCheck } from "@/design-space/review/content-check";
import { Icon } from "./icons";

/**
 * Export (E3): selber Renderer und dieselben Schriftdateien wie im Editor. Vor dem
 * Export wird geprüft (Umbruch gleich, Schriften eingebettet, Inhalt unverändert,
 * offene Stellen). Gibt es offene Stellen, wartet der Export, bis sie gelöst sind.
 */
export function ExportPanel({
  design, openSpots, measurements, content, onPrintVersions,
}: {
  design: Design;
  openSpots: number[];
  measurements: Measurements;
  content: ContentCheck;
  /** Hochgerechnete Druckfassungen übernehmen (Schlüssel: Bildquelle im Editor). */
  onPrintVersions?: (versions: Record<string, PrintVersionInput>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>(() => design.pages.map((p) => p.id));
  const [pending, setPending] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [check, setCheck] = useState<{ key: string; state: "running" | "done" | "error"; result?: PreflightResult; error?: string } | null>(null);
  const designKey = useMemo(() => JSON.stringify(design), [design]);
  const latest = useRef({ design, measurements });
  latest.current = { design, measurements };

  // Prüfen, sobald das Panel offen ist und sich das Design seit der letzten Prüfung geändert hat
  // (kurz entprellt, damit nicht jeder Zwischenschritt beim Ziehen eine Prüfung startet)
  const checkedKey = useRef<string | null>(null);
  useEffect(() => {
    if (!open || checkedKey.current === designKey || !Object.keys(measurements).length) return;
    const key = designKey;
    const t = setTimeout(async () => {
      checkedKey.current = key;
      setCheck({ key, state: "running" });
      try {
        const res = await fetch("/api/export/check", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ design: latest.current.design, measurements: latest.current.measurements }),
        });
        const out = await res.json();
        if (!res.ok) throw new Error(out.error ?? res.statusText);
        setCheck((c) => (c?.key === key ? { key, state: "done", result: out } : c));
      } catch (e) {
        setCheck((c) => (c?.key === key ? { key, state: "error", error: e instanceof Error ? e.message : String(e) } : c));
      }
    }, 400);
    return () => clearTimeout(t);
  }, [open, designKey, measurements]);

  const runExport = async () => {
    setError(null);
    for (const page of design.pages.filter((p) => selected.includes(p.id))) {
      const format = page.format === "poster-a4" ? "pdf" : "png";
      setBusy(page.id);
      try {
        const res = await fetch("/api/export", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ design, pageId: page.id, format }) });
        if (!res.ok) throw new Error((await res.text()) || res.statusText);
        download(await res.blob(), `${design.id}-${page.id}.${format}`);
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        break;
      }
    }
    setBusy(null);
  };

  // Der wartende Export läuft los, sobald die letzte offene Stelle gelöst ist
  useEffect(() => {
    if (pending && openSpots.length === 0 && !busy) {
      setPending(false);
      void runExport();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, openSpots.length]);

  const pdfPages = design.pages.filter((p) => p.format === "poster-a4" && selected.includes(p.id));
  const print = usePrintResolution(design, pdfPages.map((p) => p.id), open, onPrintVersions);
  const fontReports = pdfPages.map((p) => check?.result?.fonts[p.id]).filter(Boolean);
  const fontNames = [...new Set(fontReports.flatMap((f) => f!.names.map(prettyFont)))];
  const running = check?.state === "running" || (open && check?.key !== designKey);

  return (
    <div className="lv-export-wrap">
      <button className="lv-btn-primary" onClick={() => setOpen((o) => !o)}>Exportieren</button>
      {open && (
        <div className="lv-export-panel">
          <div className="lv-panel-title">Export</div>
          <div className="lv-panel-sub">Selber Renderer und dieselben Schriftdateien wie im Editor</div>
          {design.pages.map((p) => (
            <label key={p.id} className="lv-export-row">
              <input type="checkbox" checked={selected.includes(p.id)} onChange={(e) => setSelected((s) => (e.target.checked ? [...s, p.id] : s.filter((x) => x !== p.id)))} />
              <Icon name={busy === p.id ? "loader" : p.format === "poster-a4" ? "file" : "phone"} size={14} className={busy === p.id ? "lv-spin" : undefined} />
              <span>
                <strong>{p.name}</strong>
                <small>{formatLabel(p)}</small>
              </span>
            </label>
          ))}

          <div className="lv-section-label">Vor dem Export geprüft</div>
          <CheckRow
            state={running ? "running" : check?.state === "error" ? "warn" : check?.result ? (check.result.layout.match ? "ok" : "warn") : "running"}
            label="Editor = Export, Umbruch gleich"
            detail={check?.state === "error" ? `Prüfung nicht möglich: ${check.error}` : check?.result && !check.result.layout.match ? check.result.layout.mismatches.map((m) => `${m.layer}: ${m.detail}`).join(" · ") : undefined}
          />
          <CheckRow
            state={pdfPages.length === 0 ? "ok" : running || !check?.result ? "running" : fontReports.every((f) => f!.embedded) ? "ok" : "warn"}
            label="Schriften eingebettet"
            detail={pdfPages.length === 0 ? "Nur PNG ausgewählt, Schrift ist im Bild" : fontNames.length ? fontNames.join(", ") : undefined}
          />
          {print.row && (
            <>
              <CheckRow state={print.row.state} label={print.row.label} detail={print.row.detail} />
              {print.row.action && (
                <button className="lv-btn lv-btn-sm lv-export-upscale" onClick={print.run}>
                  <Icon name="sparkle" size={12} /> {print.row.action}
                </button>
              )}
            </>
          )}
          <CheckRow
            state={content.missing.length ? "warn" : content.changed.length ? "info" : "ok"}
            label={content.unchanged ? "Inhalt unverändert" : content.missing.length ? "Fakten fehlen" : "Inhalt mit deiner Zustimmung geändert"}
            detail={[
              content.missing.length ? `Fehlt: ${content.missing.join(", ")}` : "",
              content.changed.length ? `Geändert: ${content.changed.join(", ")}` : content.protectedLabels.length ? content.protectedLabels.join(", ") : "",
              content.shortened.length ? `Gekürzt nur hier, von dir freigegeben: ${content.shortened.join(", ")}` : "",
            ].filter(Boolean).join(" · ")}
          />
          <CheckRow
            state={openSpots.length ? "warn" : "ok"}
            label={openSpots.length ? `${openSpots.length} offene ${openSpots.length === 1 ? "Stelle" : "Stellen"}` : "Keine offenen Stellen"}
            detail={openSpots.length ? "Links im Assistenten lösen oder bewusst so lassen" : undefined}
          />

          {pending ? (
            <div className="lv-export-wait">
              <Icon name="loader" size={14} className="lv-spin" /> Export-Job wartet auf {openSpots.length === 1 ? "Stelle" : "Stellen"} {openSpots.join(", ")}
              <button className="lv-link" onClick={() => setPending(false)}>Abbrechen</button>
            </div>
          ) : (
            <button
              className="lv-btn-primary lv-export-go"
              disabled={!!busy || selected.length === 0}
              onClick={() => (openSpots.length ? setPending(true) : void runExport())}
            >
              {busy ? "Exportiere …" : openSpots.length ? `Exportieren, sobald ${openSpots.length === 1 ? "Stelle" : "Stellen"} ${openSpots.join(", ")} gelöst ${openSpots.length === 1 ? "ist" : "sind"}` : `${selected.length === design.pages.length && selected.length > 1 ? "Beides" : "Auswahl"} exportieren`}
            </button>
          )}
          <button className="lv-link" onClick={() => download(new Blob([JSON.stringify(design, null, 2)], { type: "application/json" }), `${design.id}.json`)}>
            Design-JSON herunterladen
          </button>
          {error && <div className="lv-menu-error">{error}</div>}
        </div>
      )}
    </div>
  );
}

const fmtUsd = (n: number) => `${n.toFixed(2).replace(".", ",")} $`;

/**
 * Druckauflösung der Bilder auf den Druckseiten. Zu kleine Bilder (Entwürfe in 2K) lassen
 * sich hier einmal hochrechnen; das kostet mit echten Modellen Geld und startet nur per Klick.
 */
function usePrintResolution(design: Design, pageIds: string[], open: boolean, onPrintVersions?: (v: Record<string, PrintVersionInput>) => void) {
  const [sizes, setSizes] = useState<Record<string, ImageSize>>({});
  const [live, setLive] = useState<boolean | null>(null);
  const [job, setJob] = useState<{ state: "running" | "error" | "done"; done: number; total: number; costUsd: number; costKnown: boolean; error?: string } | null>(null);
  const pageKey = pageIds.join(",");

  // Quellen, deren Größe noch fehlt (fertige Druckfassungen bringen ihre Größe mit)
  const sources = useMemo(() => {
    const set = new Set<string>();
    for (const page of design.pages) {
      if (!pageIds.includes(page.id)) continue;
      for (const l of page.layers) if (l.type === "image" && !l.hidden && printSource(l) === l.src) set.add(l.src);
    }
    return [...set];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [design, pageKey]);

  useEffect(() => {
    if (!open) return;
    if (live === null) fetch("/api/status", { cache: "no-store" }).then((r) => r.json()).then((s) => setLive(s.models === "fal")).catch(() => setLive(false));
    for (const src of sources) {
      if (sizes[src]) continue;
      const img = new Image();
      img.onload = () => setSizes((prev) => ({ ...prev, [src]: { width: img.naturalWidth, height: img.naturalHeight } }));
      img.src = src;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sources]);

  const images = printImages(design, sizes, pageIds);
  const low = needsUpscale(images);
  const loading = sources.some((s) => !sizes[s]);

  const run = async () => {
    const targets = low.map((i) => i.src);
    setJob({ state: "running", done: 0, total: targets.length, costUsd: 0, costKnown: true });
    const versions: Record<string, PrintVersionInput> = {};
    try {
      await Promise.all(targets.map(async (src) => {
        let pending: unknown = undefined;
        for (let round = 0; round < 12; round++) {
          const res = await fetch("/api/print", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ src, pending }) });
          const out = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
          if (!res.ok) throw new Error(out.error ?? `HTTP ${res.status}`);
          if (out.done) {
            versions[src] = { src: out.print.src, width: out.print.width, height: out.print.height };
            setJob((j) => j && { ...j, done: j.done + 1, costUsd: j.costUsd + (out.costUsd ?? 0), costKnown: j.costKnown && out.costUsd !== null });
            return;
          }
          pending = out.pending;
        }
        throw new Error("Hochrechnen dauert zu lange, bitte später noch einmal.");
      }));
      onPrintVersions?.(versions);
      setJob((j) => j && { ...j, state: "done" });
    } catch (e) {
      if (Object.keys(versions).length) onPrintVersions?.(versions);
      setJob((j) => j && { ...j, state: "error", error: e instanceof Error ? e.message : String(e) });
    }
  };

  let row: { state: "ok" | "warn" | "info" | "running"; label: string; detail?: string; action?: string } | null = null;
  if (pageIds.length && sources.length + images.length > 0) {
    const minPpi = images.length ? Math.round(Math.min(...images.map((i) => i.ppi))) : 0;
    const cost = job && job.costUsd > 0 ? ` · ${fmtUsd(job.costUsd)}${job.costKnown ? "" : " (nicht jeder Preis gemeldet)"}` : "";
    if (job?.state === "running") row = { state: "running", label: `Bilder werden für den Druck hochgerechnet (${job.done} von ${job.total})`, detail: "dauert bis zu einer Minute" };
    else if (loading) row = { state: "running", label: "Druckauflösung der Bilder" };
    else if (!low.length) row = { state: "ok", label: "Druckauflösung der Bilder", detail: `mindestens ${minPpi} ppi${images.some((i) => i.upgraded) ? ", hochgerechnet" : ""}${cost}` };
    else
      row = {
        state: "warn",
        label: job?.state === "error" ? "Hochrechnen fehlgeschlagen" : "Bilder für den Druck zu klein",
        detail: job?.state === "error" ? job.error : `${low.map((i) => `${i.layers[0].name}: ${Math.round(i.ppi)} ppi`).join(" · ")}. Für den Druck sind ${PRINT_PPI} ppi gut, ab ${MIN_PRINT_PPI} sieht man keinen Unterschied.`,
        action: `Für Druck hochrechnen${live ? ` (etwa ${fmtUsd(low.length * UPSCALE_USD)})` : live === false ? " (Testbetrieb, kostenlos)" : ""}`,
      };
  }
  return { row, run };
}

function CheckRow({ state, label, detail }: { state: "ok" | "warn" | "info" | "running"; label: string; detail?: string }) {
  const icon = state === "ok" ? "check" : state === "running" ? "loader" : state === "info" ? "info" : "alert";
  return (
    <div className={`lv-check is-${state}`}>
      <Icon name={icon} size={14} className={state === "running" ? "lv-spin" : undefined} />
      <span>
        {label}
        {state === "running" ? <small>wird geprüft …</small> : detail ? <small>{detail}</small> : null}
      </span>
    </div>
  );
}

function formatLabel(p: Page): string {
  return p.format === "poster-a4" ? "PDF · Druck · 3 mm Beschnitt" : `PNG · ${p.width} × ${p.height}`;
}

/** „InterDisplay-Black“ → „Inter Display Black“ */
function prettyFont(name: string): string {
  return name.replace(/-/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2");
}

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
