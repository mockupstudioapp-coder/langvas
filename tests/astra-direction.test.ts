import { feedback } from "@/headless/memory";
import { localDirectorClaim } from "@/headless/director-claims";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { localCore } from "@/mcp/local";
import { serveMcp } from "@/mcp/http";
import { type AstraDirector, type AstraRequest, astraModel } from "@/headless/astra";
import { prepareDirector, runDirector } from "@/headless/director";
import { proposeImage, proposalInput } from "@/headless/recall";

let root: string, core: Awaited<ReturnType<typeof localCore>>;
const request = {
  job: {
    briefing: {
      brief: "Betriebsinterna aus der Planung",
      brandId: "kiosk",
      context: { application: "Retail" },
      objective: { goal: "inform" },
      audience: { who: "Geschäftspartner" },
      deliverable: { medium: "Fensterglas" },
      references: [{ note: "Nur für uns", url: "https://example.test/privat" }],
    },
    project: "vertraulich",
  },
  modelBrief: "Zeig Passanten im Vorbeigehen, dass es hier Limonade gibt.",
  references: [{ id: "limonade", take: "Schatten als Anregung" }],
};
const idea = {
  idea: "Die schräge Silhouette wirkt wie eine geöffnete Tür.",
  ratio: "2:3", purpose: "composition", brandCues: ["palette"],
  references: [{ id: "limonade", take: "Verhältnis von Schatten und Objekt" }],
};
const proposal = {
  focus: "Die Silhouette macht den Eingang zum Blickfang.",
  direction: "Schräge in Tür und Dose aufgreifen.",
  experiments: ["Die Tür als Teil des Motivs ausprobieren."],
  choices: [{ id: "palette", use: "Nur die Signalfarbe am Eingang" }],
  ideas: [idea],
};
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "lv-director-"));
  core = await localCore(root);
  vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network not expected"));
});
afterEach(async () => {
  expect(fetch).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  await rm(root, { recursive: true, force: true });
});

async function call(name: string, args: object, director?: AstraDirector) {
  const agent = "a".repeat(36);
  const req = new Request("https://example.test/api/mcp", {
    method: "POST",
    headers: { authorization: "Bearer " + agent, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", method: "tools/call", id: 1, params: { name, arguments: args } }),
  });
  const result = await (await serveMcp(req, { agent }, () => ({ core, director: director && { generate: director, claim: localDirectorClaim(root) } }))).json();
  return result.result;
}

it("lässt Vorschau und freie Auswahl ohne API-Zugang zu", async () => {
  expect((await call("get_capabilities", {})).structuredContent.director.configured).toBe(false);
  const preview = (await call("prepare_astra_direction", request)).structuredContent;
  expect(preview.stop).toContain("nicht konfiguriert");
  expect(preview.model).toBe(astraModel);
  expect(JSON.stringify(preview)).not.toMatch(/vertraulich|privat|Nur für uns|Betriebsinterna|base64/);
  const free = { job: { ...request.job, project: undefined, briefing: { ...request.job.briefing, brandId: undefined, mode: "free" } },
    modelBrief: request.modelBrief };
  const lookup = vi.spyOn(core, "brand");
  expect((await prepareDirector(core, free, true)).input.brand).toBeNull();
  expect(lookup).not.toHaveBeenCalled();
});

it("übergibt einen bearbeitbaren Vorschlag über HTTP an die Bildvorschau, ohne Bildauftrag oder Markenänderung", async () => {
  const director = vi.fn(async (_payload: AstraRequest) => proposal);
  expect((await call("get_capabilities", {}, director)).structuredContent.director.configured).toBe(true);
  const preview = (await call("prepare_astra_direction", request, director)).structuredContent;
  expect(preview).toMatchObject({ status: "preview", stop: null, sources: [{ id: "limonade" }] });
  expect(director).not.toHaveBeenCalled();
  const order = { request, requestId: preview.requestId, allowPaid: true };
  const answer = (await call("run_astra_direction", order, director)).structuredContent;
  expect(answer).toMatchObject({ ...proposal, status: "proposal" });
  expect(director).toHaveBeenCalledTimes(1);
  const sent = director.mock.calls[0][0];
  expect(JSON.parse(sent.text)).toEqual(preview.input);
  expect(sent.text).not.toMatch(/vertraulich|privat|Nur für uns|Betriebsinterna|\.svg/);
  expect(sent.images).toMatchObject([{ id: "limonade", dataUrl: expect.stringMatching(/^data:image\/jpeg;base64,/) }]);
  const edited = { ...answer.ideas[0], idea: "Eine eigene Bildidee", brandCues: ["type:display"] };
  const next = await call("plan_creative_job", { ...request.job, ideas: [edited] }, director);
  expect(next.structuredContent.status).toBe("preview");
  expect(next.structuredContent.previews[0].settings.prompt).toContain("Archivo Black");
  expect(next.structuredContent.previews[0].settings.prompt).not.toContain("Signalfarbe");
  expect(director).toHaveBeenCalledTimes(1);
  expect((await core.memory.load("kiosk")).revision).toBe(0);
  expect(await core.projects!.latest({ brandId: "kiosk", project: "vertraulich" })).toBeNull();
});

it("stoppt vor Übermittlung bei fehlender Freigabe, offenen Punkten, Änderung oder Budgetgrenze", async () => {
  const director = { generate: vi.fn(async () => proposal), claim: localDirectorClaim(root) };
  const { requestId } = await prepareDirector(core, request, true);
  const order = { request, requestId, allowPaid: true };
  await expect(runDirector(core, { ...order, allowPaid: false }, director)).rejects.toThrow("Kostenfreigabe");
  await expect(runDirector(core, { ...order, request: { ...request, modelBrief: "Anderer Zweck" } }, director)).rejects.toThrow("geändert");
  for (const limits of [{ maxCostUsd: 1 }, { deadline: "2000-01-01T00:00:00Z" }]) {
    const limited = { ...request, job: { ...request.job, limits } };
    const plan = await prepareDirector(core, limited, true);
    expect(plan.stop).toBeTruthy();
    await expect(runDirector(core, { ...order, request: limited, requestId: plan.requestId }, director)).rejects.toThrow(plan.stop!);
  }
  await expect(prepareDirector(core, { ...request, job: { briefing: { brandId: "kiosk", brief: "Entwurf" } } }, true)).rejects.toThrow("klären");
  await expect(prepareDirector(core, { ...request, modelBrief: "Sieh https://example.test" }, true)).rejects.toThrow("Links");
  await expect(prepareDirector(core, { ...request, references: [{ id: "abend", take: "Farbe" }] }, true)).rejects.toThrow("Vorbilder");
  expect(director.generate).not.toHaveBeenCalled();
});

it("sendet keine internen Bildbeispiele an Astra", async () => {
  const brandId = "kiosk";
  const { event } = await proposeImage(core, proposalInput.parse({
    brandId, scope: { level: "application", application: "Retail" }, aspect: "composition",
    observation: "Intern", proposal: "Klare Silhouette", why: "Im Vorbeigehen", avoid: "Preis",
    source: { kind: "reference", id: "limonade" },
  }), async () => undefined);
  const id = event.entry.id;
  await core.memory.record({ kind: "decide", at: new Date().toISOString(), data: { brandId, id, action: "approve", reason: "intern" } });
  await expect(prepareDirector(core, { ...request, references: [{ id: "memory:" + id, take: "Silhouette" }] }, true)).rejects.toThrow("intern");
});

it("übernimmt nur echte Bausteine und erlaubte Bildquellen, akzeptiert auch reine Beratung", async () => {
  const { requestId } = await prepareDirector(core, request, true);
  const order = { request, requestId, allowPaid: true };
  for (const changes of [
    { choices: [{ id: "nicht-bekannt", use: "Akzent" }] },
    { ideas: [{ ...idea, brandCues: ["type:unknown"] }] },
    { ideas: [{ ...idea, references: [{ id: "schrift", take: "Schrift" }] }] },
    { ideas: [idea, idea] },
  ]) {
    const { requestId } = await prepareDirector(core, request, true);
    const result = await runDirector(core, { ...order, requestId }, {
      generate: async () => ({ ...proposal, ...changes }), claim: localDirectorClaim(root),
    });
    expect(result.focus).toBe(proposal.focus);
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(JSON.stringify(result)).not.toMatch(/type:unknown|nicht-bekannt|schrift/);
  }
  expect(await runDirector(core, order, {
    generate: async () => ({ ...proposal, ideas: [] }), claim: localDirectorClaim(root),
  })).toMatchObject({ status: "proposal", ideas: [] });
});

it("übermittelt eine Freigabe selbst bei gleichzeitiger Wiederholung und Timeout höchstens einmal", async () => {
  const { requestId } = await prepareDirector(core, request, true);
  const generate = vi.fn().mockRejectedValue(new Error("timeout"));
  const run = () => runDirector(core, { request, requestId, allowPaid: true }, { generate, claim: localDirectorClaim(root) });
  const result = await Promise.allSettled([run(), run()]);
  expect(result.every(r => r.status === "rejected")).toBe(true);
  await expect(run()).rejects.toThrow("bereits verwendet");
  expect(generate).toHaveBeenCalledTimes(1);
  expect((await prepareDirector(core, request, true)).requestId).not.toBe(requestId);
});

it("überträgt bestätigte Erfahrungen nur auf Auswahl und ohne die interne Begründung", async () => {
  const brandId = "kiosk", at = new Date().toISOString();
  const { entry } = await core.memory.record({ kind: "propose", at, data: feedback.parse({
    brandId, designId: "file/frame-9", version: "2", aspect: "product",
    observation: "Interne Beobachtung", proposal: "Anschnitt schafft Nähe.", why: "Interne Begründung",
    scope: { level: "application", application: "Retail" }, brandFit: "final", designQuality: "both",
  }) });
  const selected = { ...request, learningIds: ["m-" + entry.id] };
  await expect(prepareDirector(core, selected, true)).rejects.toThrow("Hinweise");
  await core.memory.record({ kind: "decide", at, data: { brandId, id: entry.id, action: "approve", reason: "OK" } });
  expect((await prepareDirector(core, request, true)).input.brand?.learnings).toEqual([]);
  const preview = await prepareDirector(core, selected, true);
  expect(preview.input.brand?.learnings).toMatchObject([{ statement: "Anschnitt schafft Nähe." }]);
  expect(JSON.stringify(preview)).not.toMatch(/Interne|frame-9/);
  await core.memory.record({ kind: "decide", at, data: { brandId, id: entry.id, action: "revoke", reason: "Zurück" } });
  const generate = vi.fn();
  await expect(runDirector(core, { request: selected, requestId: preview.requestId, allowPaid: true },
    { generate, claim: localDirectorClaim(root) })).rejects.toThrow("Hinweise");
  expect(generate).not.toHaveBeenCalled();
});
