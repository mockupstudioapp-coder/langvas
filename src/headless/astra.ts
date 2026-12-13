import { z } from "zod";
import { DirectionError } from "./memory";

export const astraModel = "gpt-6.3-astra";
export type AstraRequest = {
  instructions: string;
  text: string;
  images: { id: string; dataUrl: string }[];
  schema: Record<string, unknown>;
};
export type AstraDirector = (request: AstraRequest) => Promise<unknown>;

// A response may include reasoning items before its single structured answer.
// Reject partial responses, refusals and tool calls, including mixed responses.
const reply = z.object({
  status: z.literal("completed"),
  error: z.null().optional(),
  output: z.array(z.discriminatedUnion("type", [
    z.object({ type: z.literal("reasoning") }),
    z.object({
      type: z.literal("message"),
      role: z.literal("assistant"),
      status: z.literal("completed"),
      content: z.tuple([z.object({ type: z.literal("output_text"), text: z.string() })]),
    }),
  ])),
});

export function astraDirector(
  env: Record<string, string | undefined> = process.env,
): AstraDirector | undefined {
  const key = env.OPENAI_API_KEY?.trim();
  if (env.LANGVAS_MCP_DIRECTOR !== "astra" || !key) return undefined;
  return async ({ instructions, text, images, schema }) => {
    const content: Record<string, string>[] = [{ type: "input_text", text }];
    for (const { id, dataUrl } of images) {
      // Only normalized inline JPEGs from the reference loader. Never follow a project URL.
      if (!/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(dataUrl))
        throw new DirectionError("Astra benötigt ein eingebettetes JPEG als Bildreferenz.");
      content.push(
        { type: "input_text", text: JSON.stringify({ referenceId: id }) },
        { type: "input_image", image_url: dataUrl, detail: "auto" },
      );
    }
    try {
      const res = await fetch("https://api.openai.com/v1/responses", {
        method: "POST",
        headers: { authorization: "Bearer " + key, "content-type": "application/json" },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(35_000),
        body: JSON.stringify({
          model: astraModel,
          store: false,
          tools: [],
          instructions,
          input: [{ role: "user", content }],
          reasoning: { effort: "low" },
          max_output_tokens: 2500,
          text: { format: { type: "json_schema", name: "creative_direction", strict: true, schema } },
        }),
      });
      if (!res.ok) throw new Error();
      const { output } = reply.parse(await res.json());
      const messages = output.filter(item => item.type === "message");
      if (messages.length !== 1) throw new Error();
      return JSON.parse(messages[0].content[0].text);
    } catch {
      // Provider bodies, parsing diagnostics and transport errors may contain private content.
      throw new DirectionError("Keine verwertbare Antwort von Astra. Der Auftrag wurde nicht automatisch wiederholt.");
    }
  };
}
