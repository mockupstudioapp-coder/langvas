/**
 * FAL-Queue für die Nano-Banana-3-Bausteine. Bilder dauern bis zu Minuten, Vercel-Funktionen
 * höchstens 300 s: Deshalb kann ein Aufruf „noch nicht fertig“ zurückgeben. Der Schritt
 * merkt sich die Anfrage und fragt beim nächsten Aufruf weiter, statt neu (und doppelt
 * bezahlt) zu starten.
 */

export const NB3 = {
  generate: "google/nano-banana-3",
  edit: "google/nano-banana-3/edit",
  segment: "google/nano-banana-3/segment",
  decompose: "google/nano-banana-3/layer-decomposition",
  upsample: "google/nano-banana-3/upsample",
} as const;

export interface FalImageFile {
  url: string;
  width?: number | null;
  height?: number | null;
  content_type?: string | null;
}

export interface FalPending {
  endpoint: string;
  statusUrl: string;
  responseUrl: string;
  submittedAt: number;
}

export type FalOutcome<T> =
  | { done: true; data: T; costUsd: number | null; ms: number }
  | { done: false; pending: FalPending };

export interface FalClient {
  name: "fal" | "mock";
  submit(endpoint: string, input: Record<string, unknown>): Promise<FalPending>;
  /** Wartet höchstens `waitMs` auf das Ergebnis. */
  poll<T>(pending: FalPending, waitMs: number): Promise<FalOutcome<T>>;
}

/** Abschicken und bis zu `waitMs` warten. */
export async function falRun<T>(client: FalClient, endpoint: string, input: Record<string, unknown>, waitMs: number): Promise<FalOutcome<T>> {
  return client.poll<T>(await client.submit(endpoint, input), waitMs);
}

export function falClient(key: string): FalClient {
  const headers = { "content-type": "application/json", authorization: `Key ${key}` };
  return {
    name: "fal",
    async submit(endpoint, input) {
      const res = await fetch(`https://queue.fal.run/${endpoint}`, { method: "POST", headers, body: JSON.stringify(input) });
      if (!res.ok) throw new Error(`${endpoint}: HTTP ${res.status} ${(await res.text()).slice(0, 300)}`);
      const q = (await res.json()) as { status_url: string; response_url: string };
      return { endpoint, statusUrl: q.status_url, responseUrl: q.response_url, submittedAt: Date.now() };
    },
    async poll<T>(pending: FalPending, waitMs: number): Promise<FalOutcome<T>> {
      const deadline = Date.now() + waitMs;
      for (;;) {
        const st = (await (await fetch(pending.statusUrl, { headers })).json()) as { status: string; error?: string };
        if (st.status === "COMPLETED") {
          const res = await fetch(pending.responseUrl, { headers });
          const body = (await res.json()) as T & { usage?: { cost?: number }; detail?: unknown };
          if (!res.ok) throw new Error(`${pending.endpoint}: ${JSON.stringify(body.detail ?? body).slice(0, 300)}`);
          const cost = typeof body.usage?.cost === "number" ? body.usage.cost : null;
          return { done: true, data: body, costUsd: cost, ms: Date.now() - pending.submittedAt };
        }
        if (st.status === "FAILED" || st.status === "ERROR") throw new Error(`${pending.endpoint}: fehlgeschlagen ${st.error ?? ""}`.trim());
        if (Date.now() + 3000 > deadline) return { done: false, pending };
        await new Promise((r) => setTimeout(r, 2500));
      }
    },
  };
}
