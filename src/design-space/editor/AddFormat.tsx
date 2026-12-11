"use client";

import { useEffect, useRef, useState } from "react";
import type { Design, Page } from "@/contract/design";
import { DERIVE_MINUTES, DERIVE_USD, DERIVED_FORMATS } from "@/design-space/image-layout/formats";
import { PROBE_CLIENT, PROBE_STEPS, STEP_LABEL, type Probe } from "@/design-space/image-layout/probe-shared";
import { Icon } from "./icons";

/**
 * „Format hinzufügen“ (untere Leiste wie im Figma-Entwurf C): leitet aus dem fertigen
 * Plakat ein weiteres Format ab. Läuft Schritt für Schritt wie die Varianten, übersteht
 * ein Neuladen und hängt das Ergebnis als neue Seite an. Kostet Geld nur per Klick.
 */

type Format = Page["format"];
interface Run { probeId: string; format: Format }

const RUN_KEY = (designId: string) => `langvas:format:${designId}`;
const PROBE_KEY = (id: string) => `langvas:probe:${id}`;
const fmtUsd = (n: number) => `${n.toFixed(2).replace(".", ",")} $`;

function readLocal<T>(key: string): T | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") as T | null;
  } catch {
    return null;
  }
}

async function post<T>(body: unknown): Promise<T> {
  const res = await fetch("/api/probe/step", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((json as { error?: string }).error ?? `HTTP ${res.status}`);
  return json as T;
}

async function loadProbe(id: string): Promise<Probe | null> {
  const res = await fetch(`/api/probe/${encodeURIComponent(id)}`, { cache: "no-store" }).catch(() => null);
  const body = res?.ok ? ((await res.json().catch(() => null)) as { probe: Probe | null } | null) : null;
  return body?.probe ?? readLocal<Probe>(PROBE_KEY(id));
}

function keep(p: Probe) {
  try {
    localStorage.setItem(PROBE_KEY(p.id), JSON.stringify(p));
  } catch {
    /* liegt in der Datenbank */
  }
}

export function AddFormat({ design, sourceProbeId, onDone }: { design: Design; sourceProbeId?: string; onDone: (derived: Design, format: Format) => void }) {
  const [open, setOpen] = useState(false);
  const [run, setRun] = useState<Run | null>(null);
  const [probe, setProbe] = useState<Probe | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<{ live: boolean; db: boolean } | null>(null);
  const active = useRef<string | null>(null);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    let off = false;
    fetch("/api/status", { cache: "no-store" })
      .then((r) => r.json())
      .then((s: { models: string; storage: string }) => !off && setStatus({ live: s.models === "fal", db: s.storage !== "browser" }))
      .catch(() => !off && setStatus({ live: false, db: false }));
    return () => {
      off = true;
      active.current = null;
    };
  }, []);

  // Laufenden Auftrag nach dem Neuladen fortsetzen
  useEffect(() => {
    if (!status) return;
    const saved = readLocal<Run>(RUN_KEY(design.id));
    if (saved && !active.current) {
      setRun(saved);
      void loop(saved, status.db);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, design.id]);

  async function loop(r: Run, db: boolean) {
    if (active.current === r.probeId) return;
    active.current = r.probeId;
    let cur = await loadProbe(r.probeId);
    let failures = 0;
    while (cur && cur.status === "running" && active.current === r.probeId) {
      setProbe(cur);
      try {
        cur = (await post<{ probe: Probe }>(db ? { id: cur.id } : { probe: cur })).probe;
        keep(cur);
        failures = 0;
      } catch (e) {
        if (++failures >= 3) {
          setError(e instanceof Error ? e.message : String(e));
          break;
        }
      }
    }
    if (active.current !== r.probeId) return;
    active.current = null;
    localStorage.removeItem(RUN_KEY(design.id));
    setRun(null);
    setProbe(null);
    if (cur?.status === "done" && cur.routes.A.design) done.current(cur.routes.A.design, r.format);
    else if (cur && cur.status !== "running") setError(cur.routes.A.error ?? Object.values(cur.steps).find((s) => s.error)?.error ?? "Das Format ließ sich nicht erzeugen.");
    else if (!cur) setError("Der Auftrag ist nicht mehr da.");
  }

  async function start(format: Format) {
    if (!sourceProbeId || !status) return;
    setOpen(false);
    setError(null);
    try {
      const parent = status.db ? null : readLocal<Probe>(PROBE_KEY(sourceProbeId));
      const { probe: created } = await post<{ probe: Probe }>({ client: PROBE_CLIENT, derive: { format, ...(status.db ? { from: sourceProbeId } : { parent }) } });
      keep(created);
      const r = { probeId: created.id, format };
      localStorage.setItem(RUN_KEY(design.id), JSON.stringify(r));
      setRun(r);
      setProbe(created);
      void loop(r, status.db);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setOpen(true);
    }
  }

  if (run) {
    const opt = DERIVED_FORMATS.find((f) => f.format === run.format);
    const step = probe ? PROBE_STEPS.find((s) => probe.steps[s].status !== "done") : undefined;
    return (
      <button className="lv-tab is-pending" disabled title="Entsteht aus dem Plakat: gleicher Look, dieselben Texte">
        <Icon name="loader" size={14} className="lv-spin" /> {design.pages.length + 1} · {opt?.label ?? "Neues Format"}
        <small>{step ? STEP_LABEL[step] : "startet …"}</small>
      </button>
    );
  }

  const has = (f: Format) => design.pages.some((p) => p.format === f);
  return (
    <div className="lv-addformat">
      <button
        className="lv-tab"
        disabled={!sourceProbeId}
        title={sourceProbeId ? "Weiteres Format aus diesem Plakat" : "Weitere Formate gibt es für Designs aus „Neues Design“"}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name={error ? "alert" : "plus"} size={14} /> Format hinzufügen
      </button>
      {open && (
        <div className="lv-addformat-menu" role="menu">
          <div className="lv-panel-title">Format hinzufügen</div>
          <div className="lv-panel-sub">Gleicher Look und dieselben Texte, für das Format neu angeordnet. Deine Textänderungen gelten auch dort.</div>
          {DERIVED_FORMATS.map((f) => (
            <button key={f.format} role="menuitem" className="lv-addformat-item" disabled={has(f.format) || !status} onClick={() => void start(f.format)}>
              <Icon name="phone" size={16} />
              <span>
                <b>{f.label}</b>
                <small>
                  {has(f.format) ? "schon im Design" : `${f.detail} · ${status?.live ? `etwa ${fmtUsd(DERIVE_USD)}, ` : status ? "Testbetrieb, " : ""}${DERIVE_MINUTES} Minuten`}
                </small>
              </span>
            </button>
          ))}
          {error && <div className="lv-menu-error">{error}</div>}
        </div>
      )}
    </div>
  );
}
