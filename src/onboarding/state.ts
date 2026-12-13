import { createHash } from "node:crypto";
import type { z } from "zod";
import { eventSchema, type DecisionInput, type OnboardingEvent, type partInput, type sourceInput, type decisionMeta } from "./schema";

export type StoredPart = Omit<z.infer<typeof partInput>, "image"> & { digest: string; image?: string; sourceId: string };
export type SourceMeta = Omit<z.infer<typeof sourceInput>, "parts"> & { digest: string; addedAt: string; updatedAt: string };
export interface Decision {
  id: string; at: string; by: z.infer<typeof decisionMeta>["by"]; reason: string; questionId?: string;
  decision: DecisionInput; revoked?: { at: string; by: string; reason: string };
}
export interface Publication { at: string; nodeId: string; brandId: string; productId?: string; revision: number; memoryIds: string[]; profile: string }

export interface CaseFile {
  workspace: string;
  name?: string;
  revision: number;
  sources: Map<string, SourceMeta>;
  parts: Map<string, StoredPart>;
  decisions: Decision[];
  publications: Publication[];
}

export const partKey = (sourceId: string, partId: string) => sourceId + "\u0000" + partId;
export const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** Replays the journal. A newer copy of a source or part replaces the older one, nothing is lost from history. */
export function replay(workspace: string, raw: unknown[]): CaseFile {
  const file: CaseFile = { workspace, revision: raw.length, sources: new Map(), parts: new Map(), decisions: [], publications: [] };
  for (const item of raw) {
    const event = eventSchema.parse(item);
    applyEvent(file, event);
  }
  return file;
}

export function applyEvent(file: CaseFile, event: OnboardingEvent) {
  switch (event.type) {
    case "open": file.name = event.data.name; break;
    case "source": {
      const old = file.sources.get(event.data.id);
      file.sources.set(event.data.id, { ...event.data, addedAt: old?.addedAt ?? event.at, updatedAt: event.at });
      break;
    }
    case "parts":
      for (const p of event.data.parts) file.parts.set(partKey(event.data.sourceId, p.id), { ...p, sourceId: event.data.sourceId });
      break;
    case "decision":
      if (!file.decisions.some(d => d.id === event.data.id)) file.decisions.push({ ...event.data, at: event.at });
      break;
    case "revoke": {
      const d = file.decisions.find(x => x.id === event.data.decisionId);
      if (d && !d.revoked) d.revoked = { at: event.at, by: event.data.by, reason: event.data.reason };
      break;
    }
    case "publish": file.publications.push({ ...event.data, at: event.at }); break;
  }
}

export const active = (file: CaseFile) => file.decisions.filter(d => !d.revoked);
