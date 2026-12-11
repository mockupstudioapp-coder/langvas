import { z } from "zod";
import { MAX_DOC_CHARS } from "@/design-space/briefing/extract";
import { createJob, nextStep, runStep } from "@/pipeline/run";
import { browserRenderer, estimateRenderer, type Renderer } from "@/pipeline/render";
import type { Job } from "@/pipeline/types";
import { serverStore } from "@/storage/store";

export const runtime = "nodejs";
export const maxDuration = 300;

const Body = z.union([
  z.object({ job: z.custom<Job>((v) => !!v && typeof v === "object" && "steps" in (v as object)) }),
  z
    .object({
      briefing: z.string(),
      document: z.object({ name: z.string().min(1).max(200), text: z.string().min(1).max(MAX_DOC_CHARS), truncated: z.boolean().optional() }).optional(),
      kitId: z.string().nullable().optional(),
      formats: z.array(z.enum(["poster-a4", "story-9x16"])).optional(),
    })
    .refine((b) => b.briefing.trim().length >= 10 || !!b.document, "Briefing zu kurz und kein Dokument angehängt"),
]);

/**
 * Zustandslos und fortsetzbar: Der Client schickt den Job, der Server führt genau
 * einen Schritt aus und gibt den Job zurück. Ohne Datenbank, ohne Timeout-Risiko,
 * und nach einem Reload geht es an derselben Stelle weiter.
 */
export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json());
  if (!parsed.success) return Response.json({ error: parsed.error.message }, { status: 400 });
  const job = "job" in parsed.data ? parsed.data.job : createJob(parsed.data);
  if ("briefing" in parsed.data) return Response.json(await persist(job));

  const step = nextStep(job);
  let renderer: Renderer = estimateRenderer;
  if ((step === "check" || step === "judge" || step === "repair") && process.env.LANGVAS_RENDERER !== "estimate") {
    try {
      renderer = await browserRenderer(new URL(req.url).origin);
    } catch (e) {
      job.log.push(`Renderer: Browser nicht verfügbar, Schätzung genutzt (${e instanceof Error ? e.message : e})`);
    }
  }
  try {
    return Response.json(await persist(await runStep(job, { renderer })));
  } finally {
    await renderer.close?.();
  }
}

/** Mit Datenbank: Job nach jedem Schritt auch dort speichern. Klappt das nicht, läuft der Job trotzdem weiter. */
async function persist(job: Job): Promise<Job> {
  const { store } = serverStore();
  if (!store) return job;
  try {
    await store.putJob(job);
  } catch (e) {
    job.log.push(`Speichern in der Datenbank fehlgeschlagen: ${e instanceof Error ? e.message.slice(0, 160) : e}`);
  }
  return job;
}
