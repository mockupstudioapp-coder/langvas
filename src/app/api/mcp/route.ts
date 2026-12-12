import { serveMcp } from "@/mcp/http";
import { workspace } from "@/mcp/workspace";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  try {
    return await serveMcp(
      request,
      {
        agent: process.env.LANGVAS_MCP_TOKEN,
        reviewer: process.env.LANGVAS_MCP_REVIEW_TOKEN,
        origin: process.env.LANGVAS_MCP_ORIGIN,
      },
      workspace,
    );
  } catch {
    return new Response(null, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
