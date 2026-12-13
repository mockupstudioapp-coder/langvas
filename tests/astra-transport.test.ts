import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { astraDirector, type AstraRequest } from "@/headless/astra";
import { DirectionError } from "@/headless/memory";

const env = { LANGVAS_MCP_DIRECTOR: "astra", OPENAI_API_KEY: "test-key" };
const request: AstraRequest = {
  instructions: "Wähle passende Bausteine.",
  text: "Plakat für das Sommerfest",
  images: [{ id: "summer", dataUrl: "data:image/jpeg;base64,/9j/2Q==" }],
  schema: { type: "object", properties: {}, additionalProperties: false, required: [] },
};
const message = {
  type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: "{}" }],
};
const send = vi.fn<typeof fetch>();
beforeEach(() => {
  send.mockReset();
  vi.stubGlobal("fetch", send);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it("aktiviert Astra nur mit expliziter Auswahl und eigenem Schlüssel", () => {
  expect(astraDirector({ OPENAI_API_KEY: env.OPENAI_API_KEY })).toBeUndefined();
  expect(astraDirector({ ...env, LANGVAS_MCP_DIRECTOR: "other" })).toBeUndefined();
  expect(astraDirector({ ...env, OPENAI_API_KEY: " ", FAL_KEY: "test" })).toBeUndefined();
  expect(astraDirector(env)).toBeTypeOf("function");
  expect(send).not.toHaveBeenCalled();
});

it("sendet genau einen strukturierten Auftrag und beschriftet das Bild direkt mit seiner ID", async () => {
  send.mockResolvedValue(Response.json({ status: "completed", output: [{ type: "reasoning" }, message] }));
  expect(await astraDirector(env)!(request)).toEqual({});
  expect(send).toHaveBeenCalledTimes(1);
  const [url, options] = send.mock.calls[0];
  expect(url).toBe("https://api.openai.com/v1/responses");
  expect(options).toMatchObject({
    method: "POST", cache: "no-store", redirect: "error", signal: expect.any(AbortSignal),
    headers: { authorization: "Bearer test-key", "content-type": "application/json" },
  });
  expect(JSON.parse(String(options?.body))).toEqual({
    model: "gpt-6.3-astra", store: false, tools: [], instructions: request.instructions,
    reasoning: { effort: "low" }, max_output_tokens: 2500,
    text: { format: { type: "json_schema", name: "creative_direction", strict: true, schema: request.schema } },
    input: [{ role: "user", content: [
      { type: "input_text", text: request.text },
      { type: "input_text", text: JSON.stringify({ referenceId: "summer" }) },
      { type: "input_image", image_url: request.images[0].dataUrl, detail: "auto" },
    ] }],
  });
});

it("hält externe Links und andere Datenformate lokal zurück", async () => {
  for (const dataUrl of ["https://example.test/x", "data:image/png;base64,/9j/2Q==", "data:image/jpeg;base64,???"])
    await expect(astraDirector(env)!({ ...request, images: [{ id: "x", dataUrl }] })).rejects.toThrow(DirectionError);
  expect(send).not.toHaveBeenCalled();
});

it.each([
  { status: "incomplete", output: [message] },
  { status: "completed", output: [{ ...message, content: [{ type: "refusal", refusal: "privat" }] }] },
  { status: "completed", output: [{ ...message, content: [{ type: "output_text", text: "privat" }] }] },
  { status: "completed", output: [message, { type: "function_call" }] },
  { status: "completed", output: [message, message] },
])("verwirft unbrauchbare Antworten ohne zweiten Auftrag (%#)", async body => {
  send.mockResolvedValue(Response.json(body));
  await expect(astraDirector(env)!(request)).rejects.toThrow(DirectionError);
  expect(send).toHaveBeenCalledTimes(1);
});

it("gibt weder Fehlertexte noch private Daten aus und wiederholt keinen fehlgeschlagenen Auftrag", async () => {
  send.mockResolvedValueOnce(new Response("privat", { status: 429 })).mockRejectedValueOnce(new Error("privat"));
  const run = astraDirector(env)!;
  for (let count = 1; count <= 2; count++) {
    const result = run({ ...request, images: [] });
    await expect(result).rejects.toThrow(DirectionError);
    await expect(result).rejects.not.toThrow(/privat|test-key/);
    expect(send).toHaveBeenCalledTimes(count);
  }
});
