import { beforeAll, describe, expect, it } from "vitest";
import { textOf } from "@/contract/design";
import { addFormatPage } from "@/design-space/image-layout/formats";
import { createProbe, deriveProbe, FREE_BRIEFING, probeContext, runProbeStep, type Probe } from "@/design-space/image-layout/probe";
import { PROBE_CLIENT } from "@/design-space/image-layout/probe-shared";
import { estimateRenderer } from "@/pipeline/render";
import { createMemoryStore, type Store } from "@/storage/store";

/** Weitere Formate aus dem gewählten Plakat (Story 9:16). */

let POST: (req: Request) => Promise<Response>;
beforeAll(async () => {
  process.env.LANGVAS_STORE = "memory";
  ({ POST } = await import("@/app/api/probe/step/route"));
});

const call = (body: unknown) => POST(new Request("http://localhost/api/probe/step", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

async function finish(p: Probe, store: Store): Promise<Probe> {
  for (let i = 0; i < 30 && p.status === "running"; i++) p = await runProbeStep(p, await probeContext(p, { renderer: estimateRenderer, store }));
  return p;
}

const TEXT = "Oster-Brunch am 16.03. ab 10 Uhr im Innenhof, mit Musik. Anmeldung bis 01.03.";

describe("Format hinzufügen", () => {
  it("leitet die Story aus dem fertigen Plakat ab: gleiche Texte, Plakat als einzige Vorlage", async () => {
    const store = createMemoryStore();
    const poster = await finish(createProbe({ briefingId: FREE_BRIEFING, title: "Eigener Text", briefing: TEXT, kitId: "nordlicht" }), store);
    expect(poster.status).toBe("done");
    expect(() => deriveProbe({ ...poster, status: "running" }, "story-9x16")).toThrow(/noch nicht fertig/);

    const story = deriveProbe(poster, "story-9x16");
    expect(story.format).toBe("story-9x16");
    expect(story.from).toMatchObject({ probeId: poster.id, image: { src: poster.image!.src } });
    expect(story.steps.brief.status).toBe("done");
    expect(story.steps.art.status).toBe("done");
    expect(story.slots).toEqual(poster.slots);
    expect(story.prompt).toMatch(/Image 1 is an approved event poster/);
    expect(story.prompt).toMatch(/9:16/);
    expect(story.prompt).toContain("top 14%");
    expect(story.templates).toBeUndefined();

    const done = await finish(story, store);
    expect(done.status).toBe("done");
    const design = done.routes.A.design!;
    expect(design.pages.map((p) => p.format)).toEqual(["story-9x16"]);
    expect(design.pages[0].unit).toBe("px");
    expect(design.pages[0].layers.some((l) => l.type === "text")).toBe(true);
  });

  it("hängt die Story als Seite an und behält eigene Textänderungen", async () => {
    const store = createMemoryStore();
    const poster = await finish(createProbe({ briefingId: FREE_BRIEFING, title: "Eigener Text", briefing: TEXT, kitId: "nordlicht" }), store);
    const story = await finish(deriveProbe(poster, "story-9x16"), store);
    const current = structuredClone(poster.routes.A.design!);
    const head = current.pages[0].layers.find((l) => l.type === "text" && current.content[l.contentRef]?.label.toLowerCase().includes("headline"));
    if (!head || head.type !== "text") throw new Error("Headline erwartet");
    current.content[head.contentRef].value = "Frühlings-Brunch";

    const { design, pageId } = addFormatPage(current, story.routes.A.design!, "story-9x16");
    expect(design.pages.map((p) => p.format)).toEqual(["poster-a4", "story-9x16"]);
    expect(new Set(design.pages.map((p) => p.id)).size).toBe(2);
    const storyPage = design.pages.find((p) => p.id === pageId)!;
    const storyHead = storyPage.layers.find((l) => l.type === "text" && l.contentRef === head.contentRef);
    if (!storyHead || storyHead.type !== "text") throw new Error("Story-Headline teilt den Inhalt");
    expect(textOf(design, storyHead)).toBe("Frühlings-Brunch");
    // Zweimal anhängen ändert nichts
    expect(addFormatPage(design, story.routes.A.design!, "story-9x16").design.pages).toHaveLength(2);
  });

  it("API: Start mit Datenbank per Id, ohne mit dem Plakat aus dem Browser; alte Seiten bekommen den Hinweis", async () => {
    const created = await call({ client: PROBE_CLIENT, text: TEXT, kitId: "nordlicht" });
    let { probe } = (await created.json()) as { probe: Probe };
    for (let i = 0; i < 30 && probe.status === "running"; i++) probe = ((await (await call({ id: probe.id })).json()) as { probe: Probe }).probe;
    expect(probe.status).toBe("done");

    const byId = await call({ client: PROBE_CLIENT, derive: { format: "story-9x16", from: probe.id } });
    expect(byId.status).toBe(200);
    const derived = ((await byId.json()) as { probe: Probe }).probe;
    expect(derived.from?.probeId).toBe(probe.id);

    const byBody = await call({ client: PROBE_CLIENT, derive: { format: "story-9x16", parent: probe } });
    expect(byBody.status).toBe(200);
    expect((await call({ derive: { format: "story-9x16", from: probe.id } })).status).toBe(409);
    expect((await call({ client: PROBE_CLIENT, derive: { format: "story-9x16", from: "gibtsnicht" } })).status).toBe(404);
  });
});
