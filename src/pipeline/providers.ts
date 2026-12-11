import { z } from "zod";

/**
 * Modell-Anbindung. Alles über FAL: LLMs über den OpenRouter-Router von FAL
 * (OpenAI-kompatibel), Bilder über Nano Banana 3. Ohne FAL_KEY läuft die Pipeline mit
 * dem deterministischen Test-Provider (siehe mock.ts), damit Tests und Demo ohne Key gehen.
 */

export type ContentPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string | ContentPart[];
}

export interface LlmCall<T> {
  role: "router" | "planner" | "judge" | "editor" | "vision";
  messages: ChatMessage[];
  schema: z.ZodType<T>;
  schemaName: string;
}

export interface LlmProvider {
  name: string;
  json<T>(call: LlmCall<T>): Promise<T>;
}

export interface ImageProvider {
  name: string;
  /** Liefert eine Bild-URL oder null, wenn kein Bild erzeugt werden kann. */
  generate(input: { prompt: string; aspectRatio: "1:1" | "9:16" | "3:4"; transparent: boolean }): Promise<string | null>;
}

export const MODELS = {
  router: process.env.LANGVAS_ROUTER_MODEL ?? "google/gemini-3.5-flash-lite",
  planner: process.env.LANGVAS_PLANNER_MODEL ?? "anthropic/claude-sonnet-5.5",
  judge: process.env.LANGVAS_JUDGE_MODEL ?? "google/gemini-3.7-flash",
  editor: process.env.LANGVAS_EDITOR_MODEL ?? "anthropic/claude-sonnet-5.5",
  /** Liest Bilder aus: Textblöcke mit Koordinaten, Reste im Hintergrund. Gemini kann Boxen. */
  vision: process.env.LANGVAS_VISION_MODEL ?? "google/gemini-3.7-flash",
  image: process.env.LANGVAS_IMAGE_MODEL ?? "google/nano-banana-3",
};

const FAL_LLM_URL = "https://fal.run/openrouter/router/openai/v1/chat/completions";

export interface LlmUsage {
  promptTokens: number;
  completionTokens: number;
  costUsd: number | null;
}

export class FalLlm implements LlmProvider {
  name = "fal-openrouter";
  constructor(private key: string, private onUsage?: (u: LlmUsage) => void, private plannerModel?: string) {}

  async json<T>(call: LlmCall<T>): Promise<T> {
    const model = call.role === "planner" && this.plannerModel ? this.plannerModel : MODELS[call.role];
    const body = {
      model,
      messages: call.messages,
      temperature: call.role === "judge" || call.role === "vision" ? 0 : 0.4,
      response_format: {
        type: "json_schema",
        json_schema: { name: call.schemaName, strict: true, schema: z.toJSONSchema(call.schema, { target: "draft-7" }) },
      },
    };
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch(FAL_LLM_URL, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Key ${this.key}` },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        lastError = new Error(`${model}: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
        if (res.status >= 500 || res.status === 429) continue;
        throw lastError;
      }
      const data = (await res.json()) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number } };
      // OpenRouter meldet Tokens und meist auch Kosten; auch eine unbrauchbare Antwort hat gekostet
      this.onUsage?.({ promptTokens: data.usage?.prompt_tokens ?? 0, completionTokens: data.usage?.completion_tokens ?? 0, costUsd: typeof data.usage?.cost === "number" ? data.usage.cost : null });
      const text = data.choices?.[0]?.message?.content ?? "";
      try {
        return call.schema.parse(JSON.parse(stripFences(text)));
      } catch (e) {
        lastError = new Error(`${model}: Antwort passt nicht zum Schema ${call.schemaName}: ${e instanceof Error ? e.message : e}`);
      }
    }
    throw lastError;
  }
}

function stripFences(s: string) {
  return s.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "");
}

/** Nano Banana 3 über die FAL-Queue (Bilder dauern ~60 s). */
export class FalImage implements ImageProvider {
  name = "fal-nano-banana-3";
  constructor(private key: string, private onImage?: () => void) {}

  async generate(input: { prompt: string; aspectRatio: "1:1" | "9:16" | "3:4"; transparent: boolean }): Promise<string | null> {
    const headers = { "content-type": "application/json", authorization: `Key ${this.key}` };
    const submit = await fetch(`https://queue.fal.run/${MODELS.image}`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        prompt: input.prompt,
        aspect_ratio: input.aspectRatio,
        resolution: "2K",
        output_format: "png",
        background: input.transparent ? "transparent" : "auto",
        num_images: 1,
      }),
    });
    if (!submit.ok) throw new Error(`Bild: HTTP ${submit.status} ${(await submit.text()).slice(0, 300)}`);
    this.onImage?.();
    const { status_url, response_url } = (await submit.json()) as { status_url: string; response_url: string };
    const deadline = Date.now() + 150_000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 2500));
      const st = (await (await fetch(status_url, { headers })).json()) as { status: string };
      if (st.status === "COMPLETED") {
        const out = (await (await fetch(response_url, { headers })).json()) as { images?: { url: string }[] };
        return out.images?.[0]?.url ?? null;
      }
      if (st.status === "FAILED" || st.status === "ERROR") throw new Error("Bildgenerierung fehlgeschlagen");
    }
    throw new Error("Bildgenerierung: Zeitüberschreitung");
  }
}
