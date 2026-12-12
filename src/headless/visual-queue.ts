import { conceptPurchase, planConcept } from "./concept";
import sharp from "sharp";
import type { z } from "zod";
import { falClient, FalFailure, type FalClient, type FalImageFile, type FalPending } from "@/design-space/image-layout/fal";
import type { CreativeDirection } from "./creative";
import { DirectionError } from "./memory";
import { generateSpec, lookupSpec, planVisual } from "./visual";
import { freeScope, visualRecord, type VisualKey, type VisualRecord, type VisualStore } from "./visual-store";

// A tiny deterministic PNG fixture exercises the same MCP handoff without a model or network.
const simulated: FalClient = {
  name: "mock",
  async submit(endpoint, input) {
    const url = input.background === "transparent" ? "mock:cutout" : "mock:background";
    return { endpoint, statusUrl: url, responseUrl: url, submittedAt: Date.now() };
  },
  async poll<T>(ticket: FalPending) {
    const cutout = ticket.statusUrl === "mock:cutout";
    const width = 256, height = cutout ? 256 : 384;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
      ${cutout ? "" : '<rect width="100%" height="100%" fill="#202536"/>'}
      <circle cx="128" cy="${height / 2}" r="88" fill="#d9ff4f"/>
      <path d="M92 -36L164 36M92 36L164 -36" transform="translate(0 ${height / 2})" stroke="#202536" stroke-width="14"/>
    </svg>`;
    const image = await sharp(Buffer.from(svg)).png().toBuffer();
    const url = "data:image/png;base64," + image.toString("base64");
    return { done: true, costUsd: 0, ms: 0, data: { images: [{ url, width, height }] } as T };
  },
};

export function visualQueue(store: VisualStore, env: Record<string, string | undefined> = process.env) {
  if (env.LANGVAS_MCP_VISUALS === "mock") return new VisualQueue(store, simulated);
  if (env.LANGVAS_MCP_VISUALS === "fal" && env.FAL_KEY?.trim()) return new VisualQueue(store, falClient(env.FAL_KEY.trim()));
  // A FAL_KEY used elsewhere in the app must never enable paid MCP tools.
  return undefined;
}

function safeTicket(mode: VisualKey["mode"], ticket: FalPending) {
  return [ticket.statusUrl, ticket.responseUrl].every(value => {
    if (mode === "mock") return value.startsWith("mock:");
    const url = new URL(value);
    return url.origin === "https://queue.fal.run" && !url.username && !url.password;
  });
}

function output(key: VisualKey, entry: VisualRecord) {
  if (entry.status === "submitting" && Date.now() - entry.at >= 90_000) entry = { status: "uncertain" };
  const base = { ...key, brandId: key.brandId === freeScope ? undefined : key.brandId, status: entry.status, simulated: key.mode === "mock" };
  switch (entry.status) {
    case "ready":
      return { ...base, width: entry.width, height: entry.height, costUsd: entry.costUsd,
        ...(key.mode === "mock"
          ? { fixture: entry.url, note: "Lokales Testbild. Kein generiertes Markenmotiv." }
          : { imageUrl: entry.url, note: "PNG zeitnah sichern. Verfügbarkeit und Bildwirkung im Zielprogramm prüfen." }) };
    case "pending":
      return { ...base, next: "In einigen Sekunden mit get_visual und derselben jobId abfragen." };
    case "submitting":
      return { ...base, next: "Übermittlung läuft. Mit get_visual erneut abfragen." };
    case "uncertain":
      return { ...base, next: "Eingang unklar. Vor einem neuen Auftrag die fal-Historie prüfen. Keine automatische Wiederholung." };
    case "failed":
      return { ...base, next: "Keine nutzbare Ausgabe. Auftrag und fal-Status prüfen. Keine automatische Wiederholung." };
  }
}

export class VisualQueue {
  constructor(private store: VisualStore, private client: FalClient) {}
  get mode() { return this.client.name; }

  async submit(core: CreativeDirection, raw: z.infer<typeof generateSpec>) {
    const { request, jobId, allowPaid } = generateSpec.parse(raw);
    if (this.mode === "fal" && !allowPaid) throw new DirectionError("Die Zustimmung zum kostenpflichtigen Auftrag fehlt.");
    const { preview, payload } = await planVisual(core, request, this.mode);
    if (preview.jobId !== jobId) throw new DirectionError("Auftrag oder Vorbilder geändert. Bitte mit prepare_visual neu prüfen.");
    return this.enqueue(preview.request.assignment.brandId, jobId, preview.endpoint, payload);
  }

  async submitConcept(core: CreativeDirection, raw: z.infer<typeof conceptPurchase>) {
    const { request, jobId, allowPaid } = conceptPurchase.parse(raw);
    if (this.mode === "fal" && !allowPaid) throw new DirectionError("Kostenfreigabe fehlt.");
    const { preview, payload } = await planConcept(core, request, this.mode);
    if (preview.jobId !== jobId) throw new DirectionError("Entwurf geändert. prepare_concept erneut aufrufen.");
    return this.enqueue(preview.request.briefing.brandId, jobId, preview.endpoint, payload);
  }

  private async enqueue(brand: string | undefined, jobId: string, endpoint:string, payload:Record<string,unknown>) {
    const key = { brandId: brand ?? freeScope, jobId, mode: this.mode };
    if (!await this.store.putOnce(key, { status: "submitting", at: Date.now() })) {
      return output(key, await this.current(key));
    }

    let record: VisualRecord;
    try {
      const ticket = await this.client.submit(endpoint, payload);
      if (!safeTicket(this.mode, ticket)) throw Error("Unexpected queue origin");
      record = visualRecord.parse({ status: "pending", ticket });
    } catch (e) {
      record = { status: e instanceof FalFailure ? "failed" : "uncertain" };
    }
    try {
      await this.store.putOnce(key, record);
    } catch {
      return output(key, { status: "uncertain" });
    }
    return output(key, record);
  }

  private async current(key: VisualKey) {
    const entry = await this.store.latest(key);
    if (!entry) throw new DirectionError("Bildauftrag für diese Marke und diesen Modus nicht gefunden.");
    return entry;
  }

  async get(core: CreativeDirection, raw: z.infer<typeof lookupSpec>) {
    const { brandId, jobId } = lookupSpec.parse(raw);
    if (brandId) await core.brand(brandId);
    const key = { brandId: brandId ?? freeScope, jobId, mode: this.mode };
    const entry = await this.current(key);
    if (entry.status !== "pending") return output(key, entry);
    let next: VisualRecord = { status: "failed" };
    try {
      if (!safeTicket(this.mode, entry.ticket)) throw new FalFailure();
      const out = await this.client.poll<{ images?: FalImageFile[] }>(entry.ticket, 0);
      if (!out.done) return output(key, entry);
      const img = out.data?.images?.[0];
      if (img && typeof img.url === "string" && (this.mode === "mock"
        ? img.url.startsWith("data:image/png;base64,") : /^https:\/\/[^/\s]+\//i.test(img.url))) {
        next = visualRecord.parse({ status: "ready", url: img.url, width: img.width ?? null,
          height: img.height ?? null, costUsd: out.costUsd });
      }
    } catch (e) {
      if (!(e instanceof FalFailure)) {
        return { ...output(key, entry), next: "Status derzeit nicht abrufbar. Nur get_visual wiederholen." };
      }
    }
    if (!await this.store.putOnce(key, next)) next = await this.current(key);
    return output(key, next);
  }
}
