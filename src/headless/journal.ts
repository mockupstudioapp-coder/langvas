import type { Sql } from "@/storage/sql";
import type { JournalEvent, Journal } from "./memory";

/** Immutable events. Two writers at revision n compete for the same (brand, n+1) key. */
export function sqlJournal(sql: Sql): Journal {
  let ready: Promise<unknown> | undefined;
  const ensure = () => ready ??= sql.query(`create table if not exists langvas_brand_memory (
    brand_id text not null, revision integer not null check (revision > 0),
    event jsonb not null, primary key (brand_id, revision)
  )`).catch(e => { ready = undefined; throw e; });
  return {
    async read(brand) {
      await ensure();
      const rows = await sql.query<{event: JournalEvent}>(`select event from langvas_brand_memory
        where brand_id = $1 order by revision`, [brand]);
      return rows.map(row => row.event);
    },
    async append(brand, revision, event) {
      await ensure();
      const rows = await sql.query(`insert into langvas_brand_memory (brand_id, revision, event)
        values ($1,$2,$3::jsonb) on conflict do nothing returning revision`, [brand, revision, JSON.stringify(event)]);
      return rows.length === 1;
    },
  };
}
