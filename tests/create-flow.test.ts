import { beforeAll, describe, expect, it } from "vitest";
import { createProbe, FREE_BRIEFING, probeContext, runProbeStep, type Probe } from "@/design-space/image-layout/probe";
import { PROBE_CLIENT } from "@/design-space/image-layout/probe-shared";
import { estimateRenderer } from "@/pipeline/render";
import type { Route } from "@/pipeline/types";
import { createMemoryStore } from "@/storage/store";

/** Normaler Ablauf (/new): eigener Text, Dokument, Varianten mit Namen. */

let POST: (req: Request) => Promise<Response>;
beforeAll(async () => {
  process.env.LANGVAS_STORE = "memory";
  ({ POST } = await import("@/app/api/probe/step/route"));
});

const call = (body: unknown) => POST(new Request("http://localhost/api/probe/step", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

const doc = { name: "Orga Oster-Brunch.docx", text: "Oster-Brunch am 16.03. ab 10 Uhr im Innenhof, mit Musik. Anmeldung bis 01.03." };

describe("Generieren wie im Figma-Entwurf", () => {
  it("Start nur mit Dokument geht, ohne Text und ohne Dokument nicht", async () => {
    const ok = await call({ client: PROBE_CLIENT, text: "", kitId: "nordlicht", document: doc, variant: { index: 1, of: 3 }, batchId: "btest" });
    expect(ok.status).toBe(200);
    const { probe } = (await ok.json()) as { probe: Probe };
    expect(probe.document?.name).toBe(doc.name);
    expect(probe.variant).toEqual({ index: 1, of: 3 });
    const empty = await call({ client: PROBE_CLIENT, text: "", kitId: "nordlicht" });
    expect(empty.status).toBe(400);
  });

  it("Das Dokument geht ins Briefing, Fakten bekommen das Dokument als Quelle", async () => {
    const store = createMemoryStore();
    let p = createProbe({ briefingId: FREE_BRIEFING, title: "Eigener Text", briefing: "Poster dazu, locker", document: doc, kitId: "nordlicht", variant: { index: 2, of: 3 } });
    p = await runProbeStep(p, await probeContext(p, { renderer: estimateRenderer, store }));
    expect(p.steps.brief.status).toBe("done");
    expect(p.job?.document?.name).toBe(doc.name);
    const route = p.job?.steps.route.output as Route;
    expect(route.sources?.date?.from).toBe("document");
    p = await runProbeStep(p, await probeContext(p, { renderer: estimateRenderer, store }));
    // Jede Variante hat einen kurzen Namen für die Liste rechts
    expect(p.art?.direction).toBeTruthy();
    expect(p.art?.direction).toContain("2");
  });
});
