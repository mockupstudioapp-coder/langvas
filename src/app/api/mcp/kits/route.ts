import { matches } from "@/mcp/http";
import { connection, aliases } from "@/mcp/workspace";
import { installKit, validateKit } from "@/mcp/private-kits";

export const runtime = "nodejs";
const maxSize = 3 * 1024 * 1024;
const headers = { "cache-control": "no-store" };
const fail = (status: number) => new Response(null, { status, headers });

// Operator-only provisioning, never registered as an agent tool.
export async function POST(req: Request) {
  const agent = process.env.LANGVAS_MCP_TOKEN;
  const reviewer = process.env.LANGVAS_MCP_REVIEW_TOKEN;
  if (!agent || agent.length < 32 || !reviewer || reviewer.length < 32 || reviewer === agent)
    return fail(404);
  if (req.headers.has("origin") || !matches(req.headers.get("authorization") ?? "", reviewer))
    return fail(403);
  if (req.headers.get("content-type")?.split(";")[0].trim() !== "application/json" || !req.body)
    return fail(415);
  if (Number(req.headers.get("content-length")) > maxSize) return fail(413);
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  let bundle;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxSize) {
        await reader.cancel();
        return fail(413);
      }
      parts.push(value);
    }
    bundle = await validateKit(JSON.parse(Buffer.concat(parts).toString("utf8")));
  } catch {
    return fail(400);
  }
  try {
    const status = await installKit(connection(), aliases(), bundle);
    if (status === "conflict") return fail(409);
    return Response.json(
      { status, id: bundle.kit.id, references: Object.keys(bundle.images).length },
      { headers, status: status === "created" ? 201 : 200 },
    );
  } catch {
    return fail(503);
  }
}
