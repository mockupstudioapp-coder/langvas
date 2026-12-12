import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { UniversalDirection } from "@/direction/compose";
import { renderDirection } from "@/direction/render";
import { localCore } from "@/mcp/local";
import { createMcp } from "@/mcp/server";
import { repoRoot } from "./catalog";

/**
 * Holt die Creative Direction ausschließlich über das MCP-Werkzeug get_creative_direction.
 * Der Benchmark ruft kein schreibendes Werkzeug auf (kein record_feedback, kein confirm_learning).
 */
export interface DirectionSource {
  get(args: Record<string, unknown>): Promise<{ ok: true; direction: UniversalDirection; markdown: string } | { ok: false; error: string }>;
  tools(): Promise<string[]>;
  close(): Promise<void>;
}

/** Erlaubte Werkzeuge. Alles andere ruft der Benchmark nie auf. */
export const READ_ONLY_TOOLS = ["get_creative_direction"] as const;

async function connect(client: Client, transport: "memory" | "stdio", home: string) {
  if (transport === "stdio") {
    // Startet denselben Server wie `npm run mcp`, ohne Bildwerkzeuge und ohne Figma-Token.
    const env = Object.fromEntries(Object.entries(process.env).filter(([k, v]) =>
      v !== undefined && !["LANGVAS_MCP_VISUALS", "FAL_KEY", "LANGVAS_FIGMA_TOKEN"].includes(k))) as Record<string, string>;
    await client.connect(new StdioClientTransport({
      command: process.execPath, args: ["--import", "tsx", "src/mcp/stdio.ts"], cwd: repoRoot, env: { ...env, LANGVAS_HOME: home }, stderr: "pipe",
    }));
    return async () => {};
  }
  const server = createMcp(await localCore(home));
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  return () => server.close();
}

export async function directionSource(home: string, transport: "memory" | "stdio" = "memory"): Promise<DirectionSource> {
  const client = new Client({ name: "langvas-benchmark", version: "1" });
  const stop = await connect(client, transport, home);
  return {
    async tools() { return (await client.listTools()).tools.map(t => t.name); },
    async get(args) {
      const res = await client.callTool({ name: READ_ONLY_TOOLS[0], arguments: { ...args, view: "both", includeImages: false } });
      const texts = (res.content as { type: string; text?: string }[]).filter(c => c.type === "text").map(c => c.text ?? "");
      if (res.isError) return { ok: false, error: texts.join(" ").slice(0, 400) || "Unbekannter Fehler" };
      return { ok: true, direction: res.structuredContent as unknown as UniversalDirection, markdown: texts[1] ?? "" };
    },
    async close() { await client.close(); await stop(); },
  };
}

/**
 * Entfernt zurückgelegte Referenzdesigns aus der Richtung. Wenn etwas entfernt wurde,
 * wird der Text aus dem bereinigten JSON neu gesetzt (gleiche Darstellung wie die Schnittstelle).
 */
export function withoutHoldout(direction: UniversalDirection, markdown: string, holdoutIds: string[]) {
  const ids = new Set(holdoutIds);
  const removed = direction.references.filter(r => ids.has(r.id)).map(r => r.id);
  if (!removed.length) return { direction, markdown, removed };
  const clean = {
    ...direction,
    references: direction.references.filter(r => !ids.has(r.id)),
    decisions: direction.decisions.map(d => ({ ...d, evidence: d.evidence.filter(e => !(e.kind === "exemplar" && ids.has(e.ref))) })),
  };
  return { direction: clean, markdown: renderDirection(clean), removed };
}

/** Findet IDs zurückgelegter Referenzen in einem Text. Treffer machen den Lauf ungültig. */
export function leaks(text: string, holdoutIds: string[]) {
  return holdoutIds.filter(id => id.length >= 3 && new RegExp("(^|[^\\w-])" + id.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "([^\\w-]|$)").test(text));
}
