import { timingSafeEqual } from "node:crypto";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import type { CreativeDirection } from "@/headless/creative";
import type { VisualQueue } from "@/headless/visual-queue";
import { createMcp } from "./server";

type Access = { agent?: string; reviewer?: string; origin?: string };
export function matches(header: string, token?: string) {
  if (!token || token.length < 32) return false;
  const expected = Buffer.from("Bearer " + token);
  const given = Buffer.from(header);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** One private workspace. No long-lived sessions or listeners in the serverless worker. */
export async function serveMcp(req: Request, access: Access, resolve: () => { core: CreativeDirection; visuals?: VisualQueue }) {
  const headers = { "cache-control": "no-store" };
  if (!access.agent || access.agent.length < 32 || access.agent === access.reviewer) return new Response(null, { status: 404, headers });
  const origin = req.headers.get("origin");
  if (origin !== null && (origin === "null" || origin !== access.origin)) return new Response(null, { status: 403, headers });
  const bearer = req.headers.get("authorization") ?? "";
  const review = matches(bearer, access.reviewer);
  if (!review && !matches(bearer, access.agent)) {
    return new Response(null, { status: 401, headers: { ...headers, "www-authenticate": "Bearer" } });
  }
  if (req.method !== "POST") return new Response(null, { status: 405, headers: { ...headers, allow: "POST" } });
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined, enableJsonResponse: true, maxRequestBodySize: 256 * 1024,
  });
  const { core, visuals } = resolve();
  const server = createMcp(core, review, visuals);
  try {
    await server.connect(transport);
    const res = await transport.handleRequest(req);
    res.headers.set("cache-control", "no-store");
    return res;
  } finally { await server.close(); }
}
