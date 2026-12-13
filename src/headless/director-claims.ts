import { join } from "node:path";
import type { Sql } from "@/storage/sql";
import { publishOnce } from "./local-journal";
import { visualId } from "./visual-id";

/** Reserve the preview digest before a paid call. An uncertain outcome never frees the claim. */
export type DirectorClaim = (id: string) => Promise<boolean>;

export function localDirectorClaim(home: string): DirectorClaim {
  const root = join(home, "director-claims");
  return async id => {
    const digest = visualId.parse(id);
    return publishOnce(root, digest + ".json", digest);
  };
}

export function sqlDirectorClaim(sql: Sql): DirectorClaim {
  let ready: Promise<unknown> | undefined;
  return async id => {
    const digest = visualId.parse(id);
    await (ready ??= sql.query(`create table if not exists langvas_director_claims (
      id text primary key check (id ~ '^[0-9a-f]{64}$')
    )`).catch(error => {
      ready = undefined;
      throw error;
    }));
    const rows = await sql.query(
      "insert into langvas_director_claims (id) values ($1) on conflict (id) do nothing returning id",
      [digest],
    );
    return rows.length === 1;
  };
}
