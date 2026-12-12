import { publishedCatalog } from "@/headless/brands";
import { CreativeDirection } from "@/headless/creative";
import { sqlProjects } from "@/headless/projects";
import { sqlJournal } from "@/headless/journal";
import { BrandMemory } from "@/headless/memory";
import { sqlVisualStore } from "@/headless/visual-store";
import { visualQueue } from "@/headless/visual-queue";
import { serveMcp } from "@/mcp/http";
import { databaseUrl, neonSql } from "@/storage/sql";
import { createSqlStore } from "@/storage/store";
import { z } from "zod";

export const runtime = "nodejs";

function workspace() {
  const db = databaseUrl();
  const brands = z.record(z.string(), z.string()).parse(JSON.parse(process.env.LANGVAS_MCP_BRANDS ?? "{}"));
  if (!db || !Object.keys(brands).length) throw Error("Keine Marken konfiguriert");
  const sql = neonSql(db.url);
  const core = new CreativeDirection(publishedCatalog(createSqlStore(sql), new Map(Object.entries(brands))), new BrandMemory(sqlJournal(sql)), undefined, sqlProjects(sql));
  return { core, visuals: visualQueue(sqlVisualStore(sql)) };
}

export async function POST(request: Request) {
  try {
    return await serveMcp(request, {
      agent: process.env.LANGVAS_MCP_TOKEN,
      reviewer: process.env.LANGVAS_MCP_REVIEW_TOKEN,
      origin: process.env.LANGVAS_MCP_ORIGIN,
    }, workspace);
  } catch {
    return new Response(null, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
