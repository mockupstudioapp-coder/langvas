import type { HistoryEntry } from "@/contract/changes";
import { DesignSchema, type Design } from "@/contract/design";
import type { Job } from "@/pipeline/types";
import { databaseUrl, neonSql, type Sql } from "./sql";

/**
 * Speichern auf dem Server. Mit Datenbank (Neon) liegen Designs und Jobs dort, mit
 * Versionsnummer gegen stilles Überschreiben. Ohne Datenbank gibt es keinen Store,
 * und der Browser speichert wie bisher lokal.
 */

export interface DesignRecord {
  design: Design;
  history: HistoryEntry[];
  dismissed: string[];
}

export interface StoredDesign extends DesignRecord {
  id: string;
  version: number;
  updatedAt: string;
}

export type PutResult = { ok: true; version: number; updatedAt: string } | { ok: false; current: StoredDesign };

export interface Store {
  kind: "neon" | "memory";
  health(): Promise<void>;
  getDesign(id: string): Promise<StoredDesign | null>;
  /** Speichert nur, wenn baseVersion die aktuelle Version ist (0 = neu). Sonst kommt die aktuelle Fassung zurück. */
  putDesign(id: string, record: DesignRecord, baseVersion: number): Promise<PutResult>;
  getJob(id: string): Promise<Job | null>;
  putJob(job: Job): Promise<void>;
  /** Abgeleitete Bilder (Ausschnitte, Hintergründe ohne Text, Vorschauen). Unveränderlich. */
  getAsset(id: string): Promise<{ contentType: string; bytes: Buffer } | null>;
  putAsset(id: string, contentType: string, bytes: Buffer): Promise<void>;
  /** Läufe der Bild-Probe (frei strukturiertes JSON). */
  getProbe<T>(id: string): Promise<T | null>;
  putProbe(id: string, status: string, data: unknown): Promise<void>;
}

export const SCHEMA = [
  `create table if not exists langvas_designs (
    id text primary key,
    title text not null,
    brand_kit text not null,
    data jsonb not null,
    version integer not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  )`,
  `create table if not exists langvas_jobs (
    id text primary key,
    status text not null,
    data jsonb not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  )`,
  `create table if not exists langvas_assets (
    id text primary key,
    content_type text not null,
    data text not null,
    created_at timestamptz not null default now()
  )`,
  `create table if not exists langvas_probes (
    id text primary key,
    status text not null,
    data jsonb not null,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now()
  )`,
];

export const ID_RE = /^[\w-]{1,80}$/;

type DesignRow = { id: string; data: DesignRecord; version: number; updated_at: string | Date };
const iso = (v: string | Date) => new Date(v).toISOString();
const parseJson = <T,>(v: unknown): T => (typeof v === "string" ? JSON.parse(v) : v) as T;

function toStored(row: DesignRow): StoredDesign {
  const data = parseJson<DesignRecord>(row.data);
  return { id: row.id, design: DesignSchema.parse(data.design), history: data.history ?? [], dismissed: data.dismissed ?? [], version: row.version, updatedAt: iso(row.updated_at) };
}

export function createSqlStore(sql: Sql, kind: Store["kind"] = "neon"): Store {
  let ready: Promise<void> | null = null;
  const ensure = () => (ready ??= (async () => { for (const s of SCHEMA) await sql.query(s); })().catch((e) => { ready = null; throw e; }));

  async function getDesign(id: string) {
    await ensure();
    const rows = await sql.query<DesignRow>("select id, data, version, updated_at from langvas_designs where id = $1", [id]);
    return rows[0] ? toStored(rows[0]) : null;
  }

  return {
    kind,
    async health() {
      await ensure();
      await sql.query("select 1");
    },
    getDesign,
    async putDesign(id, record, baseVersion) {
      await ensure();
      const data = JSON.stringify({ design: record.design, history: record.history, dismissed: record.dismissed });
      const rows = await sql.query<{ version: number; updated_at: string | Date }>(
        `insert into langvas_designs (id, title, brand_kit, data, version) values ($1, $2, $3, $4::jsonb, 1)
         on conflict (id) do update set title = excluded.title, brand_kit = excluded.brand_kit, data = excluded.data,
           version = langvas_designs.version + 1, updated_at = now()
         where langvas_designs.version = $5
         returning version, updated_at`,
        [id, record.design.title, record.design.brandKit, data, baseVersion],
      );
      if (rows[0]) return { ok: true, version: rows[0].version, updatedAt: iso(rows[0].updated_at) };
      const current = await getDesign(id);
      if (!current) throw new Error("Design verschwunden");
      return { ok: false, current };
    },
    async getJob(id) {
      await ensure();
      const rows = await sql.query<{ data: Job }>("select data from langvas_jobs where id = $1", [id]);
      return rows[0] ? parseJson<Job>(rows[0].data) : null;
    },
    async putJob(job) {
      await ensure();
      await sql.query(
        `insert into langvas_jobs (id, status, data) values ($1, $2, $3::jsonb)
         on conflict (id) do update set status = excluded.status, data = excluded.data, updated_at = now()`,
        [job.id, job.status, JSON.stringify(job)],
      );
    },
    async getAsset(id) {
      await ensure();
      const rows = await sql.query<{ content_type: string; data: string }>("select content_type, data from langvas_assets where id = $1", [id]);
      return rows[0] ? { contentType: rows[0].content_type, bytes: Buffer.from(rows[0].data, "base64") } : null;
    },
    async putAsset(id, contentType, bytes) {
      await ensure();
      await sql.query("insert into langvas_assets (id, content_type, data) values ($1, $2, $3) on conflict (id) do nothing", [id, contentType, bytes.toString("base64")]);
    },
    async getProbe<T>(id: string) {
      await ensure();
      const rows = await sql.query<{ data: T }>("select data from langvas_probes where id = $1", [id]);
      return rows[0] ? parseJson<T>(rows[0].data) : null;
    },
    async putProbe(id, status, data) {
      await ensure();
      await sql.query(
        `insert into langvas_probes (id, status, data) values ($1, $2, $3::jsonb)
         on conflict (id) do update set status = excluded.status, data = excluded.data, updated_at = now()`,
        [id, status, JSON.stringify(data)],
      );
    },
  };
}

/** Für lokale Tests ohne Datenbank (LANGVAS_STORE=memory): gleiche Regeln, im Speicher. */
export function createMemoryStore(): Store {
  const designs = new Map<string, StoredDesign>();
  const jobs = new Map<string, Job>();
  const assets = new Map<string, { contentType: string; bytes: Buffer }>();
  const probes = new Map<string, unknown>();
  return {
    kind: "memory",
    async health() {},
    async getDesign(id) {
      const d = designs.get(id);
      return d ? structuredClone(d) : null;
    },
    async putDesign(id, record, baseVersion) {
      const cur = designs.get(id);
      if (cur && cur.version !== baseVersion) return { ok: false, current: structuredClone(cur) };
      const next: StoredDesign = { id, ...structuredClone(record), version: (cur?.version ?? 0) + 1, updatedAt: new Date().toISOString() };
      designs.set(id, next);
      return { ok: true, version: next.version, updatedAt: next.updatedAt };
    },
    async getJob(id) {
      const j = jobs.get(id);
      return j ? structuredClone(j) : null;
    },
    async putJob(job) {
      jobs.set(job.id, structuredClone(job));
    },
    async getAsset(id) {
      return assets.get(id) ?? null;
    },
    async putAsset(id, contentType, bytes) {
      if (!assets.has(id)) assets.set(id, { contentType, bytes });
    },
    async getProbe<T>(id: string) {
      const p = probes.get(id);
      return p ? (structuredClone(p) as T) : null;
    },
    async putProbe(id, _status, data) {
      probes.set(id, structuredClone(data));
    },
  };
}

let cached: { store: Store | null; variable: string | null } | undefined;

/** Der Store dieses Servers: Neon, wenn eine Datenbank verbunden ist, sonst keiner. */
export function serverStore(): { store: Store | null; variable: string | null } {
  if (cached) return cached;
  if (process.env.LANGVAS_STORE === "memory") return (cached = { store: createMemoryStore(), variable: null });
  const db = databaseUrl();
  cached = db ? { store: createSqlStore(neonSql(db.url)), variable: db.name } : { store: null, variable: null };
  return cached;
}
