import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { publishOnce } from "@/headless/local-journal";
import { DirectionError } from "@/headless/memory";
import type { Sql } from "@/storage/sql";
import { event, workspaceId, type InsightData, type ReferenceData, type Scope, type Source, type UnderstandingEvent } from "./schema";

/** Append-only events per workspace. Two writers at revision n compete for n+1. */
export interface UnderstandingJournal {
  read(workspace: string): Promise<unknown[]>;
  append(workspace: string, revision: number, event: UnderstandingEvent): Promise<boolean>;
  list(): Promise<string[]>;
}

export type Status = "active" | "confirmed" | "rejected" | "superseded";
type History = { at: string; action: string; reason: string; by: string }[];
export type Insight = InsightData & { id: string; at: string; status: Status; history: History; supersededBy?: string; supersedes?: string; answers?: string };
export type Reference = ReferenceData & { id: string; at: string; status: Status; history: History };
export type Answer = { question: string; answer: string; choice?: string; insightId?: string; at: string };

export interface State {
  id: string;
  name: string;
  revision: number;
  scopes: Map<string, Scope & { at: string }>;
  sources: Map<string, Source & { at: string }>;
  insights: Map<string, Insight>;
  references: Map<string, Reference>;
  answers: Answer[];
}

/** JSON with sorted keys, so stored (parsed) and fresh data compare equal regardless of key order. */
export const stable = (value: unknown): string => JSON.stringify(value, (_k, v) =>
  v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v);

export const contentId = (prefix: string, value: unknown) =>
  prefix + "-" + createHash("sha256").update(stable(value)).digest("hex").slice(0, 12);

export function emptyState(id: string): State {
  return { id, name: id, revision: 0, scopes: new Map(), sources: new Map(), insights: new Map(), references: new Map(), answers: [] };
}

/** Applies one event. Returns false for an exact repeat, throws for an invalid transition. */
export function apply(state: State, e: UnderstandingEvent): boolean {
  switch (e.type) {
    case "workspace":
      if (state.name === e.data.name && state.revision > 0) return false;
      state.name = e.data.name;
      return true;
    case "scope": {
      const prev = state.scopes.get(e.data.id);
      if (prev && stable({ ...prev, at: undefined }) === stable({ ...e.data, at: undefined })) return false;
      if (e.data.parentId) {
        // No cycles: walk up from the new parent.
        let p: string | undefined = e.data.parentId;
        const seen = new Set([e.data.id]);
        while (p) {
          if (seen.has(p)) throw new DirectionError("Zyklus in der Markenarchitektur.");
          seen.add(p);
          const node = state.scopes.get(p);
          if (!node) throw new DirectionError("Unbekannter übergeordneter Scope „" + p + "“.");
          p = node.parentId;
        }
      }
      state.scopes.set(e.data.id, { ...e.data, at: e.at });
      return true;
    }
    case "source": {
      const prev = state.sources.get(e.data.id);
      for (const s of e.data.scopeIds) if (!state.scopes.has(s)) throw new DirectionError("Unbekannter Scope „" + s + "“.");
      if (prev && stable({ ...prev, at: undefined }) === stable({ ...e.data, at: undefined })) return false;
      state.sources.set(e.data.id, { ...e.data, at: e.at });
      return true;
    }
    case "insight": {
      const prev = state.insights.get(e.data.id);
      if (prev) {
        const { status, history, at, supersededBy, supersedes, answers, ...data } = prev;
        void status; void history; void at; void supersededBy; void supersedes; void answers;
        if (stable(data) === stable(e.data)) return false;
        throw new DirectionError("ID „" + e.data.id + "“ ist bereits vergeben. Zum Korrigieren eine neue Erkenntnis anlegen und die alte mit supersede ersetzen.");
      }
      for (const s of e.data.scopeIds) if (!state.scopes.has(s)) throw new DirectionError("Unbekannter Scope „" + s + "“.");
      for (const ev of e.data.evidence) if (!state.sources.has(ev.sourceId)) throw new DirectionError("Unbekannte Quelle „" + ev.sourceId + "“.");
      state.insights.set(e.data.id, { ...e.data, at: e.at, status: "active", history: [] });
      return true;
    }
    case "reference": {
      const prev = state.references.get(e.data.id);
      if (prev) {
        const { status, history, at, ...data } = prev;
        void status; void history; void at;
        if (stable(data) === stable(e.data)) return false;
        throw new DirectionError("Referenz-ID „" + e.data.id + "“ ist bereits vergeben.");
      }
      if (!state.sources.has(e.data.sourceId)) throw new DirectionError("Unbekannte Quelle „" + e.data.sourceId + "“.");
      for (const s of e.data.scopeIds) if (!state.scopes.has(s)) throw new DirectionError("Unbekannter Scope „" + s + "“.");
      state.references.set(e.data.id, { ...e.data, at: e.at, status: "active", history: [] });
      return true;
    }
    case "review": {
      const { target, action, reason, by, replacement } = e.data;
      const item: Insight | Reference | undefined = state.insights.get(target) ?? state.references.get(target);
      if (!item) throw new DirectionError("Unbekannte ID „" + target + "“.");
      const to: Record<typeof action, Status> = { confirm: "confirmed", reject: "rejected", supersede: "superseded", revoke: "active" };
      if (action !== "revoke" && item.status === to[action]) return false;
      if (action === "revoke" && item.status === "active") return false;
      if (item.status === "superseded" && action !== "revoke") throw new DirectionError("Bereits ersetzt. Zuerst die neuere Erkenntnis prüfen.");
      if (action === "supersede") {
        const next = replacement && state.insights.get(replacement);
        if (!next || next === item) throw new DirectionError("Für supersede die ID einer neuen Erkenntnis angeben.");
        (item as Insight).supersededBy = replacement;
        next.supersedes = target;
      }
      if (action === "revoke" && item.status === "superseded") {
        const next = state.insights.get((item as Insight).supersededBy ?? "");
        if (next) delete next.supersedes;
        delete (item as Insight).supersededBy;
      }
      // Revoking a replacement brings the replaced finding back.
      if (action === "revoke" && "supersedes" in item && item.supersedes) {
        const old = state.insights.get(item.supersedes);
        if (old?.supersededBy === target) { old.status = "active"; delete old.supersededBy; old.history.push({ at: e.at, action: "restore", reason, by }); }
        delete item.supersedes;
      }
      item.status = to[action];
      item.history.push({ at: e.at, action, reason, by });
      return true;
    }
    case "answer":
      state.answers.push({ ...e.data, at: e.at });
      if (e.data.insightId) {
        const i = state.insights.get(e.data.insightId);
        if (i) i.answers = e.data.question;
      }
      return true;
  }
}

export class Understanding {
  constructor(readonly journal: UnderstandingJournal, readonly files?: { home: string }) {}

  async load(workspace: string): Promise<State> {
    const id = workspaceId.parse(workspace);
    const state = emptyState(id);
    for (const raw of await this.journal.read(id)) {
      apply(state, event.parse(raw));
      state.revision++;
    }
    return state;
  }

  async list() {
    return this.journal.list();
  }

  /**
   * Appends events in order. Exact repeats are skipped. Retries when another writer
   * claimed the same revision; validation runs against the freshest state each time.
   */
  async write(workspace: string, events: UnderstandingEvent[]) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const state = await this.load(workspace);
      const fresh: UnderstandingEvent[] = [];
      for (const e of events) if (apply(state, e)) fresh.push(e);
      let revision = state.revision - 0;
      let ok = true;
      for (const e of fresh) {
        if (!(await this.journal.append(state.id, ++revision, e))) { ok = false; break; }
      }
      if (ok) return { written: fresh.length, skipped: events.length - fresh.length, revision };
      if (fresh.length > 1) throw new DirectionError("Parallele Änderungen während eines Stapels. Stand neu laden und Rest erneut senden.");
    }
    throw new DirectionError("Parallele Änderungen. Bitte erneut versuchen.");
  }
}

export function localUnderstandingJournal(home: string): UnderstandingJournal {
  const dir = (ws: string) => join(home, "understanding", workspaceId.parse(ws));
  return {
    async read(ws) {
      const root = dir(ws);
      const files = await readdir(root).catch(e => {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") return [] as string[];
        throw e;
      });
      const names = files.filter(f => /^\d{10}\.json$/.test(f)).sort();
      const out: unknown[] = [];
      for (const [i, name] of names.entries()) {
        if (parseInt(name, 10) !== i + 1) throw Error("Unvollständiges Journal");
        out.push(JSON.parse(await readFile(join(root, name), "utf8")));
      }
      return out;
    },
    append: (ws, revision, e) => publishOnce(dir(ws), String(revision).padStart(10, "0") + ".json", e),
    async list() {
      const names = await readdir(join(home, "understanding")).catch(() => [] as string[]);
      return names.filter(n => workspaceId.safeParse(n).success).sort();
    },
  };
}

export function sqlUnderstandingJournal(sql: Sql): UnderstandingJournal {
  let ready: Promise<unknown> | undefined;
  const ensure = () => ready ??= sql.query(`create table if not exists langvas_brand_understanding (
    workspace text not null, revision integer not null check (revision > 0),
    event jsonb not null, primary key (workspace, revision)
  )`).catch(e => { ready = undefined; throw e; });
  return {
    async read(ws) {
      await ensure();
      const rows = await sql.query<{ event: unknown }>(`select event from langvas_brand_understanding where workspace = $1 order by revision`, [ws]);
      return rows.map(r => r.event);
    },
    async append(ws, revision, e) {
      await ensure();
      const rows = await sql.query(`insert into langvas_brand_understanding (workspace, revision, event) values ($1,$2,$3::jsonb)
        on conflict do nothing returning revision`, [ws, revision, JSON.stringify(e)]);
      return rows.length === 1;
    },
    async list() {
      await ensure();
      const rows = await sql.query<{ workspace: string }>(`select distinct workspace from langvas_brand_understanding order by workspace`);
      return rows.map(r => r.workspace);
    },
  };
}
