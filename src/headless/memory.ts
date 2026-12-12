import { createHash } from "node:crypto";
import { z } from "zod";
import { reviewLink, variantEvidence } from "./variant-schema";
import { learning } from "./learning-schema";
import { insightFact } from "./insight-schema";
import { aspectSchema } from "@/contract/exemplars";

export const brandId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/);
const label = z.string().trim().min(1).max(100);
const context = {
  application: label.describe("Einsatzort, z. B. Retail, Event oder Recruiting. In Folgeaufträgen denselben Begriff verwenden."),
  campaign: label.optional().describe("Stabile Kampagnenkennung, falls bekannt."),
};
export const assignment = z.strictObject({
  brandId, productId: brandId.optional().describe("Eindeutiges Zielprodukt im konfigurierten Portfolio."), ...context, brief: z.string().trim().min(3).max(4000),
  format: z.literal("poster-a4").default("poster-a4"),
});
export type Assignment = z.infer<typeof assignment>;

// Optional medium: a free label like "E-Mail" or "Messestand". Without it the scope spans all media.
const medium = label.optional().describe("Nur angeben, wenn die Erkenntnis an ein Medium gebunden ist. Freie Bezeichnung wie im Briefing.");
const productId = brandId.optional().describe("Nur für dieses Produkt, auch bei gemeinsamem Designprofil.");
export const scope = z.discriminatedUnion("level", [
  z.strictObject({ level: z.literal("brand"), medium, productId }),
  z.strictObject({ level: z.literal("application"), application: label, medium, productId }),
  z.strictObject({ level: z.literal("campaign"), campaign: label, application: label.optional(), medium, productId }),
]);
const preference = z.enum(["draft", "final", "both", "neither", "unknown"]);
export const feedback = z.strictObject({
  brandId,
  designId: label.describe("Stabile Kennung des Entwurfs, z. B. Figma-Datei und Frame-ID."),
  version: label.describe("Version des beurteilten Entwurfs."),
  aspect: aspectSchema,
  observation: z.string().trim().min(1).max(500).describe("Konkretes menschliches Feedback oder bestätigte Änderung."),
  proposal: z.string().trim().min(1).max(320).describe("Eine übertragbare gestalterische Tendenz als Vorschlag."),
  why: z.string().trim().min(1).max(400),
  scope,
  brandFit: preference.default("unknown").describe("Welche Version passt zur Marke?"),
  designQuality: preference.default("unknown").describe("Welche Version ist gestalterisch besser?"),
  mode: z.enum(["on-brand", "explore"]).optional().describe("explore, wenn der Entwurf aus einer experimentellen Richtung stammt. Bleibt ein Vorschlag bis zur Freigabe."),
});
export const decision = z.strictObject({
  brandId, id: z.string().regex(/^[a-f0-9]{24}$/), action: z.enum(["approve", "reject", "revoke"]),
  reason: z.string().trim().min(1).max(320),
});
export const query = z.strictObject({
  brandId, status: z.enum(["all", "pending", "approved", "rejected", "revoked"]).default("all"),
  offset: z.number().int().nonnegative().default(0),
});

export const variantReview = feedback.pick({brandId:true, designId:true, version:true, scope:true, mode:true})
  .extend({evidence:variantEvidence});
const reviewEvent = z.strictObject({ kind:z.literal("review"), at:z.iso.datetime(), data:variantReview });
type Review = z.infer<typeof variantReview> & { id:string; createdAt:string };

export const rememberedImage = z.strictObject({
  sourceScope:z.string().optional(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  avoid: z.string().trim().min(1).max(320),
  allowModel: z.boolean(),
  source: z.enum(["reference","project","job","onboarding"]),
  takes: z.array(aspectSchema).max(7).optional().describe("Welche Qualitäten das Bild vorgibt."),
  notFor: z.array(aspectSchema).max(7).optional().describe("Wofür das Bild ausdrücklich kein Vorbild ist."),
});
const storedFeedback = feedback.extend({ visual: rememberedImage.optional(), review:reviewLink.optional(), why:z.string().trim().min(1).max(500), learning:learning.optional(), insight:insightFact.optional() });
export const eventSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("propose"), at: z.iso.datetime(), data: storedFeedback }),
  z.strictObject({ kind: z.literal("decide"), at: z.iso.datetime(), data: decision }),
]);
export type Event = z.infer<typeof eventSchema>;
export type JournalEvent = Event | z.infer<typeof reviewEvent>;

/** Separate events per brand. An append must fail if another client claimed the same revision. */
export interface Journal {
  saveImage?(brand:string, digest:string, bytes:Buffer): Promise<unknown>;
  readImage?(brand:string, digest:string): Promise<Buffer|null>;
  read(brand: string): Promise<JournalEvent[]>;
  append(brand: string, revision: number, event: JournalEvent): Promise<boolean>;
}

export class DirectionError extends Error {}
type Status = "pending" | "approved" | "rejected" | "revoked";
export type Entry = z.infer<typeof storedFeedback> & {
  replacedBy?: string;
  id: string; createdAt: string; status: Status;
  history: { at: string; action: z.infer<typeof decision>["action"]; reason: string }[];
};
const transitions = { approve: "approved", reject: "rejected", revoke: "revoked" } as const;

function apply(entries: Map<string, Entry>, event: Event) {
  if (event.kind === "propose") {
    const id = createHash("sha256").update(JSON.stringify(event.data)).digest("hex").slice(0, 24);
    const existing = entries.get(id);
    if (existing) return { entry: existing, duplicate: true };
    const entry: Entry = { ...event.data, id, createdAt: event.at, status: "pending", history: [] };
    entries.set(id, entry);
    return { entry, duplicate: false };
  }
  const { id, action, reason } = event.data;
  const entry = entries.get(id);
  if (!entry) throw new DirectionError("Vorschlag für diese Marke nicht gefunden.");
  if (entry.status === transitions[action]) return { entry, duplicate: true };
  if (entry.status !== (action === "revoke" ? "approved" : "pending")) {
    throw new DirectionError("Status geändert. Erst den aktuellen Stand der Marke abrufen.");
  }
  if (entry.replacedBy) throw new DirectionError("Zuerst die neuere Freigabe widerrufen.");
  if (entry.learning && action === "approve") {
    const { role, value, strength, supersedes } = entry.learning;
    const active = [...entries.values()].filter(e => e.status === "approved" && !e.replacedBy &&
      e.learning?.role === role && scopeKey(e.scope) === scopeKey(entry.scope));
    const previous = active.find(e => e.id === supersedes);
    if (supersedes && !previous) throw new DirectionError("Ersetzte Freigabe fehlt oder hat eine andere Rolle oder Reichweite.");
    const conflict = active.find(e => e !== previous && (e.learning!.value === value ||
      (strength === "fixed" && e.learning!.strength === "fixed")));
    if (conflict) throw new DirectionError("Bereits freigegeben. Zum Ersetzen supersedes angeben für " + conflict.id);
    if (previous) previous.replacedBy = entry.id;
  }
  if (action === "revoke" && entry.learning?.supersedes) {
    const previous = entries.get(entry.learning.supersedes);
    if (previous?.replacedBy === entry.id) {
      const restored = previous.learning!;
      const conflict = [...entries.values()].some(e => e !== entry && e.status === "approved" && !e.replacedBy &&
        scopeKey(e.scope) === scopeKey(previous.scope) && e.learning?.role === restored.role &&
        (e.learning.value === restored.value || (e.learning.strength === "fixed" && restored.strength === "fixed")));
      if (conflict) throw new DirectionError("Die frühere Freigabe widerspricht einer aktiven Aussage. Zuerst klären.");
      delete previous.replacedBy;
    }
  }
  entry.status = transitions[action];
  entry.history.push({ at: event.at, action, reason });
  return { entry, duplicate: false };
}

const key = (s?: string) => s?.trim().toLowerCase().normalize("NFC");
export function scopeKey(s: Entry["scope"]) {
  return JSON.stringify([s.level, s.productId, key(s.medium), s.level !== "brand" && key(s.application),
    s.level === "campaign" && key(s.campaign)]);
}

export function relevant(entries: Entry[], job: Assignment) {
  return entries.filter(e => {
    if (e.visual || e.brandId !== job.brandId || e.status !== "approved") return false;
    const s = e.scope;
    if (e.replacedBy || (s.productId && s.productId !== job.productId)) return false;
    // The A4 path only knows print. Medium-bound decisions for other media stay out.
    if (s.medium && !["print", "plakat", "poster", "druck"].includes(key(s.medium)!)) return false;
    if (s.level === "brand") return true;
    if (s.application && key(s.application) !== key(job.application)) return false;
    return s.level !== "campaign" || key(s.campaign) === key(job.campaign);
  }).map(({ id, aspect, proposal, why, scope, designId, version, history, learning }) =>
    ({ id, aspect, proposal, why, scope, designId, version, ...(learning ? {learning} : {}), approvedAt: history.at(-1)?.at }));
}

// Keep the evidence out of the approval state machine. An identical retry is one vote.
function reviewOf(event: z.infer<typeof reviewEvent>): Review {
  const { evidence, ...rest } = event.data;
  const variants = [...evidence.variants].sort((a,b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const data = { ...rest, evidence:{ ...evidence, variants } };
  const id = createHash("sha256").update("review:"+JSON.stringify(data)).digest("hex").slice(0,24);
  return { ...data, id, createdAt:event.at };
}

export class BrandMemory {
  constructor(private journal: Journal) {}

  async freeze(brand:string, bytes:Buffer) {
    if(!this.journal.saveImage)throw new DirectionError("Kein Bildspeicher eingerichtet.");
    const digest=createHash("sha256").update(bytes).digest("hex");
    await this.journal.saveImage(brandId.parse(brand),digest,bytes);
    return digest;
  }

  async picture(brand:string, digest:string){
    const bytes=await this.journal.readImage?.(brandId.parse(brand),rememberedImage.shape.digest.parse(digest));
    if(!bytes || createHash("sha256").update(bytes).digest("hex")!==digest)
      throw new DirectionError("Gespeichertes Vorbild fehlt oder wurde verändert.");
    return bytes;
  }

  async load(brand: string) {
    const events = await this.journal.read(brandId.parse(brand));
    const entries = new Map<string, Entry>();
    const reviews = new Map<string, Review>();
    for (const raw of events) {
      if (raw.kind === "review") {
        const review = reviewOf(reviewEvent.parse(raw));
        if (review.brandId !== brand) throw new Error("Falsches Markenjournal");
        reviews.set(review.id, review);
        continue;
      }
      // Parsing also restores deterministic key order after Postgres JSONB normalization.
      const event = eventSchema.parse(raw);
      if (event.data.brandId !== brand) throw new Error("Falsches Markenjournal");
      apply(entries, event);
    }
    return { entries, reviews, revision: events.length };
  }

  async list(input: z.infer<typeof query>) {
    const { entries, revision } = await this.load(input.brandId);
    const matches = [...entries.values()].reverse().filter(e => input.status === "all" || e.status === input.status);
    const end = input.offset + 20;
    return { revision, total: matches.length, nextOffset: end < matches.length ? end : null, items: matches.slice(input.offset, end) };
  }

  async recordReview(input: z.infer<typeof variantReview>) {
    const event = reviewEvent.parse({kind:"review", at:new Date().toISOString(), data:input});
    const review = reviewOf(event);
    for (let i = 0; i < 5; i++) {
      const { reviews, revision } = await this.load(review.brandId);
      const existing = reviews.get(review.id);
      if (existing) return { review:existing, revision, duplicate:true };
      if (await this.journal.append(review.brandId, revision + 1, event))
        return { review, revision:revision + 1, duplicate:false };
    }
    throw new DirectionError("Parallele Änderungen. Bitte erneut versuchen.");
  }

  async record(raw: Event) {
    const event = eventSchema.parse(raw);
    const brand = event.data.brandId;
    for (let i = 0; i < 5; i++) {
      const { entries, revision } = await this.load(brand);
      const { entry, duplicate } = apply(entries, event);
      if (duplicate) return { entry, revision, duplicate };
      if (await this.journal.append(brand, revision + 1, event)) return { entry, revision: revision + 1, duplicate };
    }
    throw new DirectionError("Parallele Änderungen. Bitte erneut versuchen.");
  }
}
