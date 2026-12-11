import { z } from "zod";
import { MAX_DOC_CHARS } from "@/design-space/briefing/extract-config";
import { briefingInput } from "@/design-space/briefing/sources";
import { mockRoute } from "@/pipeline/mock";
import { routerMessages } from "@/pipeline/prompts";
import { FalLlm } from "@/pipeline/providers";
import { cleanFacts, missingFacts } from "@/pipeline/run";
import { RouteSchema, type Route } from "@/pipeline/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const Body = z.object({
  text: z.string().trim().max(4000),
  document: z.object({ name: z.string().min(1).max(200), text: z.string().min(1).max(MAX_DOC_CHARS), truncated: z.boolean().optional() }).optional(),
});

/**
 * Vorabcheck vor dem Start: liest nur die Fakten (ein kurzer Router-Aufruf, kein Bild).
 * Fehlen Datum, Uhrzeit oder Ort, fragt die Startseite nach, bevor Geld für Bilder fließt.
 */
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Briefing fehlt" }, { status: 400 });
  const input = briefingInput({ briefing: parsed.data.text, document: parsed.data.document });
  const key = process.env.FAL_KEY;
  try {
    const route: Route = key
      ? await new FalLlm(key).json({ role: "router", messages: routerMessages(input), schema: RouteSchema, schemaName: "route" })
      : mockRoute(input);
    const facts = cleanFacts(route.facts);
    return Response.json({ missing: missingFacts(facts), facts, paper: route.paper ?? null, occasion: route.occasion, language: route.language });
  } catch {
    // Der Check darf den Start nie blockieren: lieber ohne Rückfrage weiter.
    return Response.json({ missing: [], facts: null, paper: null, skipped: true });
  }
}
