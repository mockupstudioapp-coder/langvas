"use client";

import { useEffect, useRef, useState } from "react";
import { MAX_VARIANTS, PROBE_CLIENT, type Probe, type RefImage } from "@/design-space/image-layout/probe-shared";
import type { BriefingDocument } from "@/design-space/briefing/sources";

/**
 * Varianten erzeugen und laufen lassen. Jede Variante ist ein Lauf der Bild-Pipeline
 * (Schritt für Schritt über /api/probe/step, nach jedem Schritt gespeichert). Ein Lauf
 * wird nur von einem Tab vorangetrieben, damit nichts doppelt bezahlt wird; andere Tabs
 * schauen nur zu.
 */

export const PROBE_KEY = (id: string) => `langvas:probe:${id}`;
const LOCK_KEY = (batch: string) => `langvas:runlock:${batch}`;
const RECENT_KEY = "langvas:recent";
const TAB = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : String(Math.random());
const LOCK_FRESH_MS = 40_000;

export interface Recent {
  ids: string[];
  title: string;
  at: number;
  kitId: string;
}

export function readRecent(): Recent[] {
  try {
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]") as Recent[];
    return Array.isArray(list) ? list.filter((r) => Array.isArray(r.ids) && r.ids.length) : [];
  } catch {
    return [];
  }
}

function saveRecent(entry: Recent) {
  const rest = readRecent().filter((r) => r.ids[0] !== entry.ids[0]);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([entry, ...rest].slice(0, 12)));
  } catch {
    /* Browser-Speicher voll: Liste ist nur eine Abkürzung */
  }
}

export interface StartInput {
  text: string;
  kitId: string;
  refs: RefImage[];
  document?: BriefingDocument;
  count: number;
}

export function useVariants(withDb: boolean) {
  const [probes, setProbes] = useState<Probe[]>([]);
  const [busy, setBusy] = useState(false);
  const [watching, setWatching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stop = useRef(false);
  const active = useRef(0);
  /** Zählt hoch, wenn die Seite einen anderen Stapel zeigt: alte Schleifen hören dann auf. */
  const generation = useRef(0);
  const list = useRef<Probe[]>([]);
  list.current = probes;

  const batchKey = probes[0]?.id ?? "";

  function remember(p: Probe) {
    setProbes((prev) => (prev.some((x) => x.id === p.id) ? prev.map((x) => (x.id === p.id ? p : x)) : [...prev, p]));
    try {
      localStorage.setItem(PROBE_KEY(p.id), JSON.stringify(p));
    } catch {
      /* zu groß für den Browser-Speicher: liegt in der Datenbank */
    }
  }

  // Titel in „Zuletzt“ nachziehen, sobald die Art Direction einen hat
  useEffect(() => {
    const first = probes[0];
    if (!first) return;
    saveRecent({ ids: probes.map((p) => p.id), title: first.title, at: first.createdAt, kitId: first.kitId });
  }, [probes]);

  // Solange dieser Tab Läufe vorantreibt, hält er die Sperre frisch
  useEffect(() => {
    if (!busy || !batchKey) return;
    const beat = () => localStorage.setItem(LOCK_KEY(batchKey), JSON.stringify({ tab: TAB, at: Date.now() }));
    beat();
    const t = setInterval(beat, 10_000);
    return () => {
      clearInterval(t);
      const raw = localStorage.getItem(LOCK_KEY(batchKey));
      if (raw && JSON.parse(raw).tab === TAB) localStorage.removeItem(LOCK_KEY(batchKey));
    };
  }, [busy, batchKey]);

  async function step(body: unknown): Promise<Probe> {
    const res = await fetch("/api/probe/step", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const json = (await res.json().catch(() => ({}))) as { probe?: Probe; error?: string };
    if (!res.ok || !json.probe) throw new Error(json.error ?? `HTTP ${res.status}`);
    return json.probe;
  }

  async function runOne(p: Probe, gen: number) {
    let failures = 0;
    let cur = p;
    while (cur.status === "running" && !stop.current && gen === generation.current) {
      try {
        cur = await step(withDb ? { id: cur.id } : { probe: cur });
        failures = 0;
        if (gen !== generation.current) break;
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

  async function run(ps: Probe[]) {
    if (!ps.length) return;
    const gen = generation.current;
    stop.current = false;
    active.current += ps.length;
    setBusy(true);
    await Promise.all(ps.map((p) => runOne(p, gen)));
    if (gen !== generation.current) return;
    active.current -= ps.length;
    if (active.current <= 0) setBusy(false);
  }

  /** Läuft der Stapel gerade in einem anderen Tab? */
  function lockedElsewhere(key: string): boolean {
    try {
      const lock = JSON.parse(localStorage.getItem(LOCK_KEY(key)) ?? "null") as { tab: string; at: number } | null;
      return !!lock && lock.tab !== TAB && Date.now() - lock.at < LOCK_FRESH_MS;
    } catch {
      return false;
    }
  }

  async function fetchProbe(id: string): Promise<Probe | null> {
    const res = await fetch(`/api/probe/${encodeURIComponent(id)}`, { cache: "no-store" }).catch(() => null);
    const body = res?.ok ? ((await res.json().catch(() => null)) as { probe: Probe | null } | null) : null;
    if (body?.probe) return body.probe;
    try {
      return JSON.parse(localStorage.getItem(PROBE_KEY(id)) ?? "null") as Probe | null;
    } catch {
      return null;
    }
  }

  /** Gespeicherte Varianten laden; offene laufen weiter (oder werden beobachtet). */
  async function load(ids: string[]): Promise<Probe[]> {
    const gen = generation.current;
    const loaded = (await Promise.all(ids.slice(0, MAX_VARIANTS).map(fetchProbe))).filter((p): p is Probe => !!p);
    if (gen !== generation.current) return loaded;
    setProbes(loaded);
    const open = loaded.filter((p) => p.status === "running");
    if (open.length && loaded[0]) {
      if (lockedElsewhere(loaded[0].id)) void watch(loaded.map((p) => p.id));
      else void run(open);
    }
    return loaded;
  }

  /** Ein anderer Tab treibt den Lauf: hier nur den Stand nachladen. */
  async function watch(ids: string[]) {
    const gen = generation.current;
    setWatching(true);
    for (;;) {
      await new Promise((r) => setTimeout(r, 6000));
      if (gen !== generation.current) return;
      const fresh = (await Promise.all(ids.map(fetchProbe))).filter((p): p is Probe => !!p);
      if (fresh.length) setProbes(fresh);
      if (!fresh.some((p) => p.status === "running")) break;
      if (!lockedElsewhere(ids[0])) {
        // Der andere Tab ist weg: hier weitermachen
        setWatching(false);
        return run(fresh.filter((p) => p.status === "running"));
      }
    }
    setWatching(false);
  }

  async function create(input: StartInput, variant: { index: number; of: number }, batchId: string): Promise<Probe> {
    return step({
      client: PROBE_CLIENT,
      text: input.text.trim(),
      kitId: input.kitId,
      refs: input.refs.length ? input.refs : undefined,
      document: input.document ? { name: input.document.name, text: input.document.text, truncated: input.document.truncated } : undefined,
      variant,
      batchId,
    });
  }

  /** Neue Varianten starten; gibt die angelegten Läufe zurück (die Bilder laufen danach weiter). */
  async function start(input: StartInput): Promise<Probe[]> {
    setError(null);
    const batchId = `b${Date.now().toString(36)}`;
    const created: Probe[] = [];
    for (let i = 1; i <= input.count; i++) created.push(await create(input, { index: i, of: input.count }, batchId));
    setProbes(created);
    created.forEach(remember);
    void run(created);
    return created;
  }

  /** Noch eine Richtung mit denselben Angaben. */
  async function more(): Promise<Probe | null> {
    const first = list.current[0];
    if (!first || list.current.length >= MAX_VARIANTS) return null;
    setError(null);
    const n = list.current.length + 1;
    try {
      const p = await create({ text: first.briefing, kitId: first.kitId, refs: first.refs ?? [], document: first.document, count: n }, { index: n, of: n }, first.batchId ?? `b${Date.now().toString(36)}`);
      remember(p);
      void run([p]);
      return p;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  return {
    probes,
    busy,
    watching,
    error,
    setError,
    load,
    start,
    more,
    resume: () => run(list.current.filter((p) => p.status === "running")),
    halt: () => (stop.current = true),
    /** Anderen Stapel zeigen: laufende Schleifen hören auf (der Lauf setzt beim Öffnen fort). */
    reset: () => {
      generation.current++;
      active.current = 0;
      setBusy(false);
      setWatching(false);
      setProbes([]);
      setError(null);
    },
  };
}
