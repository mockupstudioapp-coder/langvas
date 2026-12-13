import { sqlDirectorClaim } from "@/headless/director-claims";
import { z } from "zod";
import { astraDirector } from "@/headless/astra";
import { CreativeDirection } from "@/headless/creative";
import { sqlProjects } from "@/headless/projects";
import { sqlJournal } from "@/headless/journal";
import { BrandMemory } from "@/headless/memory";
import { sqlVisualStore } from "@/headless/visual-store";
import { visualQueue } from "@/headless/visual-queue";
import { databaseUrl, neonSql, type Sql } from "@/storage/sql";
import { createSqlStore } from "@/storage/store";
import { publishedCatalog } from "@/headless/brands";
import { privateCatalog } from "./private-kits";
import { sqlOnboarding } from "@/onboarding/store";

export function connection() {
  const db = databaseUrl();
  if (!db) throw Error("Keine Datenbank konfiguriert");
  return neonSql(db.url);
}

export function aliases(raw = process.env.LANGVAS_MCP_BRANDS) {
  const brands = z.record(z.string(), z.string()).parse(JSON.parse(raw?.trim() || "{}"));
  return new Map(Object.entries(brands));
}

export function workspace(
  sql: Sql = connection(),
  configured = aliases(),
  env: Record<string, string | undefined> = process.env,
) {
  const published = publishedCatalog(createSqlStore(sql), configured);
  const catalog = privateCatalog(sql, published, configured);
  const core = new CreativeDirection(catalog, new BrandMemory(sqlJournal(sql)), undefined, sqlProjects(sql), sqlOnboarding(sql));
  const generate = astraDirector(env);
  return {
    core, visuals: visualQueue(sqlVisualStore(sql), env),
    director: generate ? { generate, claim: sqlDirectorClaim(sql) } : undefined,
  };
}
