import { mkdir, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { publishBytes, publishOnce } from "@/headless/local-journal";
import type { Sql } from "@/storage/sql";
import { workspaceId, type OnboardingEvent } from "./schema";

/**
 * Append-only journal per workspace. Same concurrency contract as the brand memory:
 * two writers at revision n compete for n+1, the loser re-reads and retries.
 * Images are stored by content digest, so a repeated upload is free.
 */
export interface OnboardingJournal {
  read(workspace: string): Promise<unknown[]>;
  append(workspace: string, revision: number, event: OnboardingEvent): Promise<boolean>;
  saveImage(workspace: string, digest: string, bytes: Buffer): Promise<unknown>;
  readImage(workspace: string, digest: string): Promise<Buffer | null>;
  list?(): Promise<string[]>;
}

const digest = /^[a-f0-9]{64}$/;
function check(workspace: string, image?: string) {
  workspaceId.parse(workspace);
  if (image !== undefined && !digest.test(image)) throw Error("Ungültige Bildkennung");
}

export function localOnboarding(home: string): OnboardingJournal {
  const dir = (ws: string) => join(home, "onboarding", ws);
  return {
    async read(ws) {
      check(ws);
      const files = await readdir(dir(ws)).catch(e => {
        if (e.code === "ENOENT") return [] as string[];
        throw e;
      });
      const names = files.filter(f => /^\d{10}\.json$/.test(f)).sort();
      const out: unknown[] = [];
      for (const [i, name] of names.entries()) {
        if (parseInt(name, 10) !== i + 1) throw Error("Unvollständige Onboarding-Akte");
        out.push(JSON.parse(await readFile(join(dir(ws), name), "utf8")));
      }
      return out;
    },
    append(ws, revision, event) {
      check(ws);
      return publishOnce(dir(ws), String(revision).padStart(10, "0") + ".json", event);
    },
    async saveImage(ws, d, bytes) {
      check(ws, d);
      await mkdir(join(dir(ws), "images"), { recursive: true, mode: 0o700 });
      return publishBytes(join(dir(ws), "images"), d + ".jpg", bytes);
    },
    async readImage(ws, d) {
      check(ws, d);
      return readFile(join(dir(ws), "images", d + ".jpg")).catch(e => {
        if (e.code === "ENOENT") return null;
        throw e;
      });
    },
    async list() {
      const names = await readdir(join(home, "onboarding")).catch(() => [] as string[]);
      return names.filter(n => workspaceId.safeParse(n).success).sort();
    },
  };
}

export function sqlOnboarding(sql: Sql): OnboardingJournal {
  let ready: Promise<unknown> | undefined;
  const ensure = () => ready ??= Promise.all([
    sql.query(`create table if not exists langvas_onboarding (
      workspace text not null, revision integer not null check (revision > 0),
      event jsonb not null, primary key (workspace, revision))`),
    sql.query(`create table if not exists langvas_onboarding_images (
      workspace text not null, digest text not null, jpeg text not null, primary key (workspace, digest))`),
  ]).catch(e => { ready = undefined; throw e; });
  return {
    async read(ws) {
      check(ws);
      await ensure();
      const rows = await sql.query<{ event: unknown }>("select event from langvas_onboarding where workspace=$1 order by revision", [ws]);
      return rows.map(r => r.event);
    },
    async append(ws, revision, event) {
      check(ws);
      await ensure();
      const rows = await sql.query(`insert into langvas_onboarding (workspace, revision, event) values ($1,$2,$3::jsonb)
        on conflict do nothing returning revision`, [ws, revision, JSON.stringify(event)]);
      return rows.length === 1;
    },
    async saveImage(ws, d, bytes) {
      check(ws, d);
      await ensure();
      await sql.query("insert into langvas_onboarding_images values ($1,$2,$3) on conflict do nothing", [ws, d, bytes.toString("base64")]);
    },
    async readImage(ws, d) {
      check(ws, d);
      await ensure();
      const [row] = await sql.query<{ jpeg: string }>("select jpeg from langvas_onboarding_images where workspace=$1 and digest=$2", [ws, d]);
      return row ? Buffer.from(row.jpeg, "base64") : null;
    },
    async list() {
      await ensure();
      const rows = await sql.query<{ workspace: string }>("select distinct workspace from langvas_onboarding order by workspace");
      return rows.map(r => r.workspace);
    },
  };
}
