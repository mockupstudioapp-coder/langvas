"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { HistoryEntry } from "@/contract/changes";
import { DesignSchema, type Design } from "@/contract/design";

/**
 * Speichern im Editor: sofort im Browser, und mit Datenbank zusätzlich auf dem Server.
 * Der Server führt eine Versionsnummer. Hat jemand anderes (anderer Tab, anderes Gerät)
 * inzwischen gespeichert, wird nichts überschrieben: Die Person entscheidet.
 */

export interface Snapshot {
  design: Design;
  history: HistoryEntry[];
  dismissed: string[];
}

interface LocalRecord extends Snapshot {
  /** Version auf dem Server, auf der dieser Stand aufbaut (fehlt = nie synchronisiert). */
  serverVersion?: number;
  /** Stand, der zuletzt mit dem Server übereinstimmte (als JSON), um Änderungen zu erkennen. */
  synced?: string;
  /** Zeitstempel der Ausgangsfassung (Job), auf der dieser Stand aufbaut. */
  seedStamp?: number;
}

export type SyncStatus = "loading" | "local" | "saving" | "saved" | "offline" | "conflict";

export const STORAGE_KEY = (id: string) => `langvas:v1:${id}`;
const SAVE_DELAY = 800;

const key = (s: Snapshot) => JSON.stringify({ design: s.design, history: s.history, dismissed: s.dismissed });

function readLocal(id: string): LocalRecord | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY(id));
    if (!raw) return null;
    const rec = JSON.parse(raw) as LocalRecord;
    return { ...rec, design: DesignSchema.parse(rec.design), history: rec.history ?? [], dismissed: rec.dismissed ?? [] };
  } catch {
    localStorage.removeItem(STORAGE_KEY(id));
    return null;
  }
}

interface ServerDesign extends Snapshot {
  version: number;
  updatedAt: string;
}

export function useDesignSync({ id, snapshot, sync, onLoad, seedStamp }: { id: string; snapshot: Snapshot; sync: boolean; onLoad: (s: Snapshot) => void; seedStamp?: number }) {
  const [hydrated, setHydrated] = useState(false);
  const [status, setStatus] = useState<SyncStatus>(sync ? "loading" : "local");
  const [conflict, setConflict] = useState<ServerDesign | null>(null);
  const [tick, setTick] = useState(0);
  const serverVersion = useRef<number | undefined>(undefined);
  const synced = useRef<string | undefined>(undefined);
  const serverOn = useRef(false);
  const saving = useRef(false);
  const onLoadRef = useRef(onLoad);
  onLoadRef.current = onLoad;

  const adopt = useCallback((s: ServerDesign) => {
    const snap = { design: DesignSchema.parse(s.design), history: s.history ?? [], dismissed: s.dismissed ?? [] };
    serverVersion.current = s.version;
    synced.current = key(snap);
    onLoadRef.current(snap);
  }, []);

  // Laden: erst der Browser (sofort), dann der Server
  useEffect(() => {
    let cancelled = false;
    let local = readLocal(id);
    // Neu erzeugte Ausgangsfassung (gleiche ID): der alte Browser-Stand gehört zur vorigen
    if (local && seedStamp !== undefined && (local.seedStamp ?? seedStamp) !== seedStamp) {
      localStorage.removeItem(STORAGE_KEY(id));
      local = null;
    }
    if (local) {
      serverVersion.current = local.serverVersion;
      synced.current = local.synced;
      onLoadRef.current({ design: local.design, history: local.history, dismissed: local.dismissed });
    }
    setHydrated(true);
    if (!sync) return;
    (async () => {
      try {
        const res = await fetch(`/api/designs/${encodeURIComponent(id)}`, { cache: "no-store" });
        if (!res.ok) throw new Error(String(res.status));
        const body = (await res.json()) as { mode: string; stored: ServerDesign | null };
        if (cancelled) return;
        if (body.mode === "browser") return setStatus("local"); // keine Datenbank: nur Browser
        serverOn.current = true;
        const server = body.stored;
        if (!server) {
          setStatus("saving");
          setTick((t) => t + 1); // erster Stand geht auf den Server
          return;
        }
        const localDirty = !!local && key(local) !== local.synced;
        if (!local || (!localDirty && local.serverVersion !== server.version)) {
          adopt(server);
          setStatus("saved");
        } else if (local.serverVersion === server.version) {
          setStatus(localDirty ? "saving" : "saved");
          if (localDirty) setTick((t) => t + 1);
        } else {
          setConflict(server);
          setStatus("conflict");
        }
      } catch {
        if (!cancelled) setStatus("offline");
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, sync, adopt]);

  // Speichern: Browser sofort, Server kurz danach
  useEffect(() => {
    if (!hydrated) return;
    const k = key(snapshot);
    const rec: LocalRecord = { ...snapshot, serverVersion: serverVersion.current, synced: synced.current, seedStamp };
    try {
      localStorage.setItem(STORAGE_KEY(id), JSON.stringify(rec));
    } catch {
      /* Speicher voll: Server bleibt die Sicherung */
    }
    if (!serverOn.current || conflict || saving.current || k === synced.current) {
      if (serverOn.current && !conflict && k === synced.current && !saving.current) setStatus("saved");
      return;
    }
    setStatus("saving");
    const t = setTimeout(async () => {
      saving.current = true;
      try {
        const res = await fetch(`/api/designs/${encodeURIComponent(id)}`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...snapshot, baseVersion: serverVersion.current ?? 0 }),
        });
        if (res.status === 409) {
          const body = (await res.json()) as { current: ServerDesign };
          setConflict(body.current);
          setStatus("conflict");
          return;
        }
        if (!res.ok) throw new Error(String(res.status));
        const { version } = (await res.json()) as { version: number };
        serverVersion.current = version;
        synced.current = k;
        localStorage.setItem(STORAGE_KEY(id), JSON.stringify({ ...snapshot, serverVersion: version, synced: k, seedStamp }));
        setStatus("saved");
      } catch {
        setStatus("offline");
      } finally {
        saving.current = false;
        setTick((n) => n + 1); // falls sich während des Speicherns etwas geändert hat
      }
    }, SAVE_DELAY);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snapshot.design, snapshot.history, snapshot.dismissed, hydrated, id, conflict, tick]);

  /** Konflikt lösen: die gespeicherte Fassung laden oder die eigene darüber speichern. */
  const resolve = useCallback(
    (choice: "server" | "mine") => {
      if (!conflict) return;
      if (choice === "server") {
        adopt(conflict);
        setStatus("saved");
      } else {
        serverVersion.current = conflict.version;
        setStatus("saving");
      }
      setConflict(null);
      setTick((n) => n + 1);
    },
    [conflict, adopt],
  );

  /** Zurücksetzen: lokalen Stand vergessen (der Server bekommt danach den neuen Stand). */
  const clearLocal = useCallback(() => localStorage.removeItem(STORAGE_KEY(id)), [id]);

  return { hydrated, status, conflict, resolve, clearLocal };
}

export const SYNC_LABEL: Record<SyncStatus, string> = {
  loading: "Lädt …",
  local: "Im Browser gespeichert",
  saving: "Speichert …",
  saved: "Gespeichert",
  offline: "Offline · im Browser gespeichert",
  conflict: "Woanders geändert",
};
