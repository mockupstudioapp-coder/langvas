import { splitOutput } from "./layers";
import { z } from "zod";
import type { Sql } from "@/storage/sql";
import { brandId } from "./memory";

import { visualId } from "./visual-id";
export { visualId };
// Outside the valid brand slug alphabet, even if a customer has a brand called "free".
export const freeScope = "@free";
export const visualKey = z.strictObject({
  brandId: z.union([brandId, z.literal(freeScope)]),
  jobId: visualId,
  mode: z.enum(["mock", "fal"]),
});
export type VisualKey = z.infer<typeof visualKey>;

const ticket = z.strictObject({
  endpoint: z.string(),
  statusUrl: z.string(),
  responseUrl: z.string(),
  submittedAt: z.number(),
});
export const visualRecord = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("submitting"), at: z.number() }),
  z.strictObject({ status: z.literal("pending"), ticket, count: z.number().int().min(3).max(6).optional() }),
  z.strictObject({ status: z.literal("split"), result: splitOutput, costUsd: z.number().nullable() }),
  z.strictObject({ status: z.literal("uncertain") }),
  z.strictObject({ status: z.literal("failed") }),
  z.strictObject({
    status: z.literal("ready"),
    url: z.string(),
    width: z.number().nullable(),
    height: z.number().nullable(),
    costUsd: z.number().nullable(),
  }),
]);
export type VisualRecord = z.infer<typeof visualRecord>;
export const stage = (entry: VisualRecord) => (entry.status === "submitting" ? 0 : entry.status === "pending" ? 1 : 2);

/** Claim before submission. A missing provider receipt must never trigger another purchase. */
export interface VisualStore {
  latest(key: VisualKey): Promise<VisualRecord | null>;
  putOnce(key: VisualKey, entry: VisualRecord): Promise<boolean>;
}

export function sqlVisualStore(sql: Sql): VisualStore {
  let ready: Promise<unknown> | undefined;
  const ensure = () =>
    (ready ??= sql
      .query(
        `create table if not exists langvas_visual_jobs (
    brand_id text not null, mode text not null, job_id text not null, stage smallint not null,
    entry jsonb not null, primary key (brand_id, mode, job_id, stage)
  )`,
      )
      .catch((e) => {
        ready = undefined;
        throw e;
      }));
  return {
    async latest(key) {
      await ensure();
      const rows = await sql.query<{ entry: unknown }>(
        `select entry from langvas_visual_jobs
        where brand_id=$1 and mode=$2 and job_id=$3 order by stage desc limit 1`,
        [key.brandId, key.mode, key.jobId],
      );
      return rows.length ? visualRecord.parse(rows[0].entry) : null;
    },
    async putOnce(key, entry) {
      await ensure();
      const rows = await sql.query(
        `insert into langvas_visual_jobs (brand_id,mode,job_id,stage,entry)
        values ($1,$2,$3,$4,$5::jsonb) on conflict do nothing returning stage`,
        [key.brandId, key.mode, key.jobId, stage(entry), JSON.stringify(entry)],
      );
      return rows.length === 1;
    },
  };
}
