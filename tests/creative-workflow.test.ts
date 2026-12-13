import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it, expect, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { localCore } from "@/mcp/local";
import { CreativeDirection } from "@/headless/creative";
import { Identities } from "@/headless/identity";
import { localVisualStore } from "@/headless/local-journal";
import { visualQueue, type VisualQueue } from "@/headless/visual-queue";
import { snapshot } from "@/headless/projects";
import { jobSpec, planJob, reviewRound, runRound } from "@/headless/workflow";
import { z } from "zod";

let root: string, core: CreativeDirection, queue: VisualQueue;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "lv-workflow-"));
  core = await localCore(root);
  queue = visualQueue(localVisualStore(root), { LANGVAS_MCP_VISUALS: "mock" })!;
});
afterEach(async () => {
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

const key = { brandId: "kiosk", project: "licht" };
const brief = { brandId: key.brandId, brief: "Wir brauchen was Neues für Edeka." };
const objective = { goal: "consideration" };
const audience = { who: "Einkauf des Händlers" };
const briefing = { ...brief, objective, audience, deliverable: { medium: "Leuchtobjekt" } };
const need = {
  field: "start",
  by: "production",
  question: "Wann beginnt der Verkauf?",
  why: "Die Freigabe erfordert einen belegten Termin.",
};
const ideas = [
  { idea: "Eine schimmernde Silhouette aus Licht", ratio: "4:5" },
  { idea: "Ein Schwarm aus Papier", ratio: "4:5" },
];
const job = { project: key.project, briefing: { ...briefing, mode: "explore" }, ideas };
const view = {
  id: "a",
  width: 50,
  height: 50,
  medium: "Lichtwand",
  layers: [{ id: "b", kind: "fill", x: 0, y: 0, width: 50, height: 50, color: "#ffffff" }],
};
async function preview(raw: unknown = job, q = queue, c = core) {
  const plan = await planJob(c, raw, q);
  if (plan.status !== "preview") throw Error(JSON.stringify(plan.ask));
  return plan;
}

it("klärt trotz Stichwort zuerst Zweck und Publikum, dann den Einsatzort, ohne Rückfragen zu wiederholen", async () => {
  const submit = vi.spyOn(queue, "submitRound");
  const a = await planJob(core, { ...job, briefing: brief }, queue);
  expect(a.status).toBe("ask");
  expect(a.ask.map((x) => x.field)).toEqual(["briefing.objective", "briefing.audience.who"]);
  expect(a.outstanding).toBe(3);
  expect(a.assumptions.map((x) => x.field)).not.toContain("objective.goal");
  expect(a).not.toHaveProperty("roundId");
  await expect(runRound(core, { job: a.job, roundId: "0".repeat(64), allowPaid: true }, queue)).rejects.toThrow(
    "Fragen",
  );
  expect(submit).not.toHaveBeenCalled();
  const b = await planJob(core, { ...a.job, briefing: { ...brief, objective, audience } });
  expect(b.ask.map((x) => x.field)).toEqual(["briefing.deliverable.medium"]);
  const c = await planJob(core, { briefing, requirements: [need] });
  expect(c.status).toBe("ready");
  expect(c.later.map((q) => q.field)).toEqual(["requirements.start"]);
});
it("lässt bei einer Idee das Medium offen und überlässt ausdrücklich delegierte Entscheidungen dem Agenten", async () => {
  const idea = await planJob(core, { stage: "concept", briefing: { ...brief, objective, audience } });
  expect(idea.status).toBe("ready");
  expect(idea.later).toMatchObject([{ field: "briefing.deliverable.medium" }]);
  const delegated = ["objective", "audience", "medium"];
  const d = await planJob(core, { stage: "production", briefing: brief, delegated });
  expect(d).toMatchObject({
    status: "decide",
    ask: [],
    decide: ["briefing.objective", "briefing.audience.who", "briefing.deliverable.medium"],
  });
  const e = await planJob(core, { stage: "production", briefing: brief, delegated, requirements: [need] });
  expect(e.status).toBe("ask");
  expect(e.ask[0].field).toBe("requirements.start");
});
it("fordert Quellen für auftragsspezifische Fakten, lässt Entwürfe mit Lücken zu und gibt keine internen Angaben ans Bildmodell", async () => {
  const draft = await preview({ ...job, requirements: [need] });
  const pending = { ...draft.job, stage: "production" };
  const stop = await planJob(core, pending, queue);
  expect(stop.status).toBe("ask");
  expect(stop.ask[0].question).toBe(need.question);
  expect(() => jobSpec.parse({ ...pending, requirements: [{ ...need, answer: { value: "Oktober" } }] })).toThrow();
  const final = await preview({
    ...pending,
    requirements: [{ ...need, answer: { value: "Oktober", source: "Interne Planung" } }],
  });
  expect(JSON.stringify(final.previews)).not.toMatch(/Interne Planung|Oktober|Edeka|payload/);
  expect(final.roundId).not.toBe(draft.roundId);
  const early = await planJob(core, { briefing, requirements: [{ ...need, by: "concept" }] });
  expect(early.status).toBe("ask");
});
it("klärt Widersprüche am Layout vor der Gestaltung und technische Daten vor Übergabe", async () => {
  const print = {
    ...briefing,
    deliverable: { medium: "Plakat", format: { width: 10, height: 20, unit: "cm", aspectRatio: "1:1" } },
  };
  const a = await planJob(core, { briefing: print });
  expect(a.ask[0].field).toContain("aspectRatio");
  const prod = { stage: "production", briefing: { ...print, deliverable: { medium: "Plakat" } } };
  const b = await planJob(core, prod);
  expect(b.ask[0].field).toBe("production.print.0");
  const c = await planJob(core, {
    ...prod,
    productionAnswers: [{ field: b.ask[0].field, value: "A3, Hausdruckerei" }],
  });
  expect(c.status).toBe("ready");
  const asset = { briefing: { ...briefing, content: { assets: ["unknown"] } } };
  expect((await planJob(core, asset)).later[0].field).toBe("briefing.content.assets");
  expect((await planJob(core, { ...asset, stage: "production" })).status).toBe("ask");
});
it("hält Vorlagen bei Korrekturen auseinander und übernimmt alte Absichten nicht ungefragt", async () => {
  const fix = { briefing: brief, task: "correct", project: key.project };
  expect((await planJob(core, fix)).ask.map((q) => q.field)).toEqual(["source"]);
  await core.projects!.insert(key, 1, snapshot.parse({ intent: "Altes Ziel", views: [view] }));
  expect(await planJob(core, fix)).toMatchObject({ status: "ready", job: { source: "a" }, maxImages: 0 });
  await core.projects!.insert(key, 2, snapshot.parse({ intent: "Altes Ziel", views: [view, { ...view, id: "b" }] }));
  expect((await planJob(core, fix)).ask[0].options).toEqual(["a", "b"]);
  expect((await planJob(core, { ...fix, task: "create" })).ask[0].field).toBe("briefing.objective");
  expect(await planJob(core, { task: "advice", briefing: brief })).toMatchObject({ status: "ready", maxImages: 0 });
});
it("überträgt eine benannte oder eindeutige Projektvorlage ohne neues Strategiebriefing", async () => {
  const adapt = {
    task: "adapt",
    project: key.project,
    briefing: { ...brief, mode: "explore", deliverable: { medium: "Leuchtobjekt" } },
  };
  expect((await planJob(core, adapt)).ask[0].field).toBe("source");
  await core.projects!.insert(key, 1, snapshot.parse({ intent: "Altes Ziel", views: [view] }));
  for (const source of [undefined, "a"]) {
    const plan = await planJob(core, { ...adapt, source });
    expect(plan).toMatchObject({ status: "ready", job: { source: "a" }, ask: [] });
    expect(plan.job.briefing.objective).toBeUndefined();
    expect(plan.job.briefing.audience).toBeUndefined();
    expect(plan.next).toContain("Vorlage");
    if (plan.status === "ready") expect(plan.steps.join(" ")).not.toContain("plan_research");
  }
  expect((await planJob(core, { ...adapt, source: "unknown" })).ask[0].field).toBe("source");
  await core.projects!.insert(key, 2, snapshot.parse({ intent: "Altes Ziel", views: [view, { ...view, id: "b" }] }));
  expect((await planJob(core, adapt)).ask[0].options).toEqual(["a", "b"]);
  expect(await planJob(core, { ...adapt, source: "b" })).toMatchObject({ status: "ready", job: { source: "b" } });
});
it("erhält bei externer Vorlage auftragsspezifische Fragen, Delegation und Produktionsprüfungen", async () => {
  const adapt = {
    task: "adapt",
    source: { external: "Layout aus dem Anhang" },
    briefing: { ...brief, deliverable: { medium: "Leuchtobjekt" } },
  };
  expect(await planJob(core, adapt)).toMatchObject({ status: "ready", ask: [] });
  const [image] = (await preview({ ...adapt, project: key.project, ideas: [ideas[0]] })).previews;
  expect(image.settings.system_prompt).toContain("vorgegebenen Aufbau");
  expect(image.sources).toEqual([]);
  expect(image.warnings.join(" ")).toContain("Projektvorlagen");
  expect(JSON.stringify(image.settings)).not.toContain(adapt.source.external);
  expect(await planJob(core, { ...adapt, delegated: ["objective", "audience"] })).toMatchObject({
    status: "decide",
    decide: ["briefing.objective", "briefing.audience.who"],
  });
  const required = await planJob(core, { ...adapt, requirements: [{ ...need, by: "draft" }] });
  expect(required.ask.map((q) => q.field)).toEqual(["requirements.start"]);
  const production = await planJob(core, {
    ...adapt,
    stage: "production",
    briefing: { ...adapt.briefing, content: { assets: ["unknown"] } },
  });
  expect(production.ask[0].field).toBe("briefing.content.assets");
  expect((await planJob(core, { ...adapt, briefing: brief })).ask[0].field).toBe("briefing.deliverable.medium");
});
it("fragt bei offenen Marken und konkurrierenden Produktsprachen und akzeptiert eindeutige Zuordnung", async () => {
  const c = new CreativeDirection(
    core.catalog,
    core.memory,
    new Identities([
      { id: "junior", name: "Junior", brandId: "nordlicht", aliases: [] },
      { id: "classic", name: "Classic", brandId: "kiosk", aliases: [] },
    ]),
    core.projects,
  );
  const task = (text: string) => ({ ...job, briefing: { ...job.briefing, brandId: undefined, brief: text } });
  expect((await planJob(c, task("Neue Idee"))).ask[0].field).toBe("briefing.brandId");
  expect((await planJob(c, task("Classic oder Junior"))).ask[0].field).toBe("briefing.productId");
  const p = await preview(task("Classic entdecken"), queue, c);
  expect(p.job.briefing).toMatchObject({ productId: "classic", brandId: "kiosk" });
  expect((await runRound(c, { job: p.job, roundId: p.roundId }, queue)).jobs).toHaveLength(2);
});
it("hält Free vollständig vom Katalog und von Markenprojekten getrennt", async () => {
  const list = vi.spyOn(core.catalog, "list");
  const projects = vi.spyOn(core.projects!, "latest");
  const free = { ...briefing, mode: "free", brandId: undefined };
  const p = await preview({ ...job, briefing: free, ideas: ideas.slice(0, 1) });
  expect(p.direction.brand).toBeNull();
  expect(list).not.toHaveBeenCalled();
  expect(projects).not.toHaveBeenCalled();
  await expect(planJob(core, { briefing: { ...free, brandId: "kiosk" } })).rejects.toThrow("Free");
});
it("blockiert Doppelbestellungen, neue Projektstände und veränderte Aufträge", async () => {
  await expect(preview({ ...job, ideas: [ideas[0], ideas[0]] })).rejects.toThrow("Doppelte");
  await expect(preview({ ...job, limits: { maxImages: 1 } })).rejects.toThrow("weniger");
  const p = await preview();
  const order = { job: p.job, roundId: p.roundId };
  await expect(runRound(core, { ...order, job: { ...p.job, ideas: [ideas[0]] } }, queue)).rejects.toThrow("geändert");
  await core.projects!.insert(key, 1, snapshot.parse({ intent: "Neue Version" }));
  await expect(runRound(core, order, queue)).rejects.toThrow("geändert");
});
it("startet keine teuren, abgelaufenen oder ungesicherten Aufträge", async () => {
  const paid = visualQueue(localVisualStore(root), { LANGVAS_MCP_VISUALS: "fal", FAL_KEY: "fake" })!;
  const submit = vi.spyOn(paid, "submitRound").mockRejectedValue(Error("never"));
  const blocked = async (limits: object, allowPaid: boolean) => {
    const p = await preview({ ...job, limits }, paid);
    return runRound(core, { job: p.job, roundId: p.roundId, allowPaid }, paid);
  };
  await expect(blocked({}, false)).rejects.toThrow("Kostenfreigabe");
  await expect(blocked({ deadline: "2020-01-01T10:00:00Z" }, true)).rejects.toThrow("Zeitfenster");
  await expect(blocked({ maxCostUsd: 5 }, true)).rejects.toThrow("Preisobergrenze");
  expect(submit).not.toHaveBeenCalled();
});
const critique = {
  impact: "Der Blick folgt der hellen Fläche.",
  brandFit: "Die Kontrastfarbe bleibt klein.",
  originality: "Eine einzige Lichtquelle.",
  execution: "Kontur prüfen.",
  action: "keep",
  reason: "Die Form ist erkennbar.",
};
it("zeigt fertige Varianten vor der letzten und verwechselt unbekannte Kosten nicht mit null Dollar", async () => {
  const p = await preview();
  const jobs = p.previews.map((x) => x.jobId);
  const store = localVisualStore(root);
  const scope = { brandId: key.brandId, mode: "mock" as const };
  await store.putOnce(
    { ...scope, jobId: jobs[0] },
    { status: "ready", url: "data:image/png;base64,abc", width: 12, height: 15, costUsd: 0 },
  );
  await store.putOnce({ ...scope, jobId: jobs[1] }, { status: "submitting", at: Date.now() });
  const args = { brandId: key.brandId, jobs };
  expect(await reviewRound(core, args, queue)).toMatchObject({
    inspect: [jobs[0]],
    waiting: [jobs[1]],
    totalCostUsd: null,
  });
  const failed = { ...critique, jobId:jobs[0], checks:[{id:"purpose",visible:"Schrift verdeckt",verdict:"fail",change:"Text versetzen"}] };
  await expect(reviewRound(core,{...args,observations:[failed]},queue)).rejects.toThrow("Korrektur");
  expect(await reviewRound(core,{...args,observations:[{...failed,action:"revise"}]},queue)).toMatchObject({
    revisions:[{jobId:jobs[0],id:"purpose",change:"Text versetzen"}],
  });
  const observation = { ...critique, jobId: jobs[1] };
  await expect(reviewRound(core, { ...args, observations: [observation] }, queue)).rejects.toThrow("fertige");
  await expect(
    reviewRound(core, { ...args, observations: [{ ...observation, jobId: jobs[0], brandFit: undefined }] }, queue),
  ).rejects.toThrow("Markenpassung");
  await expect(
    reviewRound(core, { ...args, observations: [{ ...observation, jobId: jobs[0], action: "ask" }] }, queue),
  ).rejects.toThrow("Rückfrage");
});

it("startet einen MCP-Prozess ohne Vorgeschichte und führt Rückfrage, Antwort, Vorschau, Bilder, Kritik und Abschlussprüfung aus", async () => {
  const client = new Client({ name: "workflow-test", version: "1" });
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ["--import", "tsx", "src/mcp/stdio.ts"],
        env: { LANGVAS_HOME: root, LANGVAS_MCP_VISUALS: "mock", FAL_KEY: "" },
      }),
    );
    expect(client.getInstructions()).toContain("plan_creative_job");
    const prompt = await client.getPrompt({ name: "direct_creative", arguments: { brief: brief.brief } });
    expect(prompt.messages[0].content).toMatchObject({ type: "text", text: expect.stringContaining("requirements") });
    const call = async (name: string, args: Record<string, unknown>) => {
      const r = await client.callTool({ name, arguments: args });
      expect(r.isError, JSON.stringify(r.content)).not.toBe(true);
      return r.structuredContent;
    };
    const plan = "plan_creative_job";
    const a = z
      .object({ status: z.literal("ask"), job: jobSpec })
      .parse(await call(plan, { briefing: brief, requirements: [need] }));
    const b = z
      .object({ status: z.literal("ready"), job: jobSpec })
      .parse(await call(plan, { ...a.job, briefing: job.briefing, project: job.project }));
    const c = z
      .object({ status: z.literal("preview"), job: jobSpec, roundId: z.string() })
      .parse(await call(plan, { ...b.job, ideas }));
    const order = { job: c.job, roundId: c.roundId };
    const jobs = z
      .object({ jobs: z.array(z.object({ jobId: z.string() })) })
      .parse(await call("run_creative_round", order))
      .jobs.map((r) => r.jobId);
    expect(new Set(jobs).size).toBe(2);
    const scope = { brandId: key.brandId, jobs };
    expect(await call("review_creative_round", scope)).toMatchObject({
      simulated: true,
      inspect: jobs,
      totalCostUsd: 0,
    });
    for (const jobId of jobs) {
      const read = await client.callTool({ name: "get_visual", arguments: { brandId: key.brandId, jobId } });
      expect(read.content).toContainEqual(expect.objectContaining({ type: "image" }));
    }
    expect(await call("run_creative_round", order)).toMatchObject({
      jobs: jobs.map((jobId) => ({ jobId, status: "ready" })),
    });
    const question = "Welche Silhouette ist freigegeben?";
    const observations = [
      { ...critique, jobId: jobs[0] },
      { ...critique, jobId: jobs[1], action: "ask", question },
    ];
    expect(await call("review_creative_round", { ...scope, observations })).toMatchObject({
      ask: [question],
      inspect: [],
    });
    expect(await call(plan, { ...b.job, stage: "production" })).toMatchObject({
      status: "ask",
      ask: [{ field: "requirements.start" }],
    });
    expect((await core.memory.load(key.brandId)).revision).toBe(0);
    expect(await core.projects!.latest(key)).toBeNull();
  } finally {
    await client.close();
  }
}, 15000);
it("übernimmt offene Punkte, fragt bei unbekannter Ansicht und prüft nur Dateien der ausgewählten Fassung", async () => {
  const data = snapshot.parse({
    intent: "Foyer",
    open: ["Veranstaltungsort bestätigen"],
    resources: [{ id: "pending", name: "Foto", source: "pending" }],
    views: [
      view,
      {
        ...view,
        id: "b",
        layers: [{ id: "img", kind: "image", resource: "pending", x: 0, y: 0, width: 40, height: 40 }],
      },
    ],
  });
  await core.projects!.insert(key, 1, data);
  const edit = { briefing: brief, task: "correct", stage: "production", project: key.project };
  expect((await planJob(core, { ...edit, source: "c" })).ask[0].field).toBe("source");
  const p = await planJob(core, { ...edit, source: "a" });
  expect(p.ask).toHaveLength(1);
  expect(p.ask[0].question).toContain("Veranstaltungsort");
  const updated = { ...edit, productionAnswers: [{ field: p.ask[0].field, value: "Halle Süd laut Einladung" }] };
  expect((await planJob(core, { ...updated, source: "a" })).status).toBe("ready");
  expect((await planJob(core, { ...updated, source: "b" })).ask[0].field).toBe("source.resources");
  expect((await planJob(core, { ...edit, source: { external: "Anhang im Gespräch" } })).status).toBe("ready");
});
it("lädt gemeinsame Referenzen und Markenwissen pro Runde einmal und prüft vor dem Start erneut", async () => {
  const reference = vi.spyOn(core.catalog, "reference");
  const memory = vi.spyOn(core.memory, "load");
  const input = {
    ...job,
    briefing: { ...job.briefing, context: { application: "Retail" } },
    ideas: ideas.map((i) => ({ ...i, references: [{ id: "limonade", take: "Silhouette" }] })),
  };
  const a = await preview(input);
  expect(reference).toHaveBeenCalledTimes(1);
  expect(memory).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(a)).not.toContain("data:image");
  await runRound(core, { job: a.job, roundId: a.roundId }, queue);
  expect(reference).toHaveBeenCalledTimes(2);
  expect(memory).toHaveBeenCalledTimes(2);
});
