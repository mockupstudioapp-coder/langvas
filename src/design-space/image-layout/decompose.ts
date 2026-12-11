import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { NB3, type FalClient, type FalImageFile, type FalPending } from "./fal";

export const layerCount = z.number().int().min(3).max(6);
const result = z.object({
  layers: z.array(z.object({ url: z.url({ protocol: /^https$/ }) })).min(3).max(6),
});

// URLs aus dem Browser dürfen nie ungeprüft mit FAL-Authorization abgerufen werden.
function sign(body: string, key: string) {
  return createHmac("sha256", key).update("layers:v1:" + body).digest("base64url");
}

function ticketFor(job: FalPending, key: string) {
  const body = Buffer.from(JSON.stringify(job)).toString("base64url");
  return body + "." + sign(body, key);
}

function resume(ticket: string, key: string): FalPending {
  const [body, mac] = ticket.split(".");
  const expected = sign(body, key);
  if (!mac || Buffer.byteLength(mac) !== expected.length || !timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) {
    throw new Error("Ungültiger Auftrag");
  }
  const job: FalPending = JSON.parse(Buffer.from(body, "base64url").toString());
  if (job.endpoint !== NB3.decompose || Date.now() - job.submittedAt > 3600000) throw new Error("Auftrag abgelaufen");
  return job;
}

export async function decompose(client: FalClient, key: string, input: { image: string; count: number } | { ticket: string }) {
  if ("image" in input) {
    const job = await client.submit(NB3.decompose, {
      image_url: input.image, num_layers: layerCount.parse(input.count), aspect_ratio: "auto", resolution: "2K",
    });
    return { ticket: ticketFor(job, key) };
  }
  const out = await client.poll<{ layers: FalImageFile[] }>(resume(input.ticket, key), 15000);
  if (!out.done) return { ticket: input.ticket };
  return { urls: result.parse(out.data).layers.map(l => l.url), cost: out.costUsd, ms: out.ms };
}
