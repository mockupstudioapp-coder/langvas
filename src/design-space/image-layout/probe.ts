import { directionFor, withDirection, describeExample } from "@/design-system/direction";
import type { ExampleView } from "./exemplars";
import type { Browser } from "puppeteer-core";
import { templatesFor } from "@/contract/brand-kit";
import { cssPxPerUnit, type Design } from "@/contract/design";
import { freeFont } from "@/contract/fonts";
import { parseHex, luminance } from "@/design-system/lint/color";
import { getBrandKit } from "@/design-system/kits";
import { buildDesign, type SlotId } from "@/design-system/skills";
import { withPaper } from "@/design-system/skills/paper";
import { briefingInput, type BriefingDocument } from "@/design-space/briefing/sources";
import { FalLlm, MODELS, type LlmProvider, type LlmUsage } from "@/pipeline/providers";
import type { Renderer } from "@/pipeline/render";
import { mockPlan } from "@/pipeline/mock";
import { createJob, runJob, slotSources, slotTexts } from "@/pipeline/run";
import type { CheckResult, Job, Plan, Route } from "@/pipeline/types";
import type { Store } from "@/storage/store";
import { alignToTargets, composeImageDesign, settleLayout, useArtworkHeadline, type FitResult } from "./compose";
import { falClient, NB3, type FalClient, type FalImageFile, type FalOutcome, type FalPending } from "./fal";
import { aspectFor, boxToFrame, boxToPixels, coverTransform, type Box } from "./geometry";
import { imageCheckMessages, ImageCheckSchema, mappingMessages, MappingSchema, type Mapping, type PlateCheck } from "./mapping";
import { MOCK_ART, mockFal, mockPoster } from "./mock";
import { backdropOf, buildMask, bytesToDataUrl, diffByMask, imageSize, inkShape, loadBytes, localCutout, meanColor, shapeSimilarity, toDataUrl, trimAlpha } from "./pixels";
import { artMessages, imageRepairPrompt, pairingRules, ArtSchema, imageText, posterPrompt, reformatPrompt, REMOVE_TEXT_PROMPT, usedRefs, type ArtDirection } from "./prompt";
import { mockScore, rankMessages, RankSchema, scoreOf, type VariantScore } from "./rank";

/**
 * Plakat aus dem Bild: Fakten lesen → Art Direction (Look und Texte) → Nano Banana 3 malt
 * das Plakat mit Text → Vision vermisst die Texte → Text mit Maske wegmalen → Kontrast im
 * Motiv → echte Texte setzen, nachjustieren, Headline tauschen oder als Artwork
 * ausschneiden → prüfen. Jeder Schritt ist ein Serveraufruf (≤ 300 s) und fortsetzbar;
 * lange FAL-Anfragen werden beim nächsten Aufruf weiter abgefragt.
 */

export * from "./probe-shared";
import { FREE_BRIEFING, HEADLINE_SWAP_MIN, MAX_REFS, MAX_TEMPLATES, PROBE_STEPS, ROUTES, type HeadlineDecision, type ImageRef, type Probe, type ProbeStep, type RefImage, type RouteId, type RouteResult } from "./probe-shared";

const POLL_MS = 230_000;
const MAX_ATTEMPTS = 3;

export interface ProbeContext {
  llm: LlmProvider;
  fal: FalClient;
  renderer: Renderer;
  browser?: Browser;
  store: Store | null;
}

export function createProbe(input: {
  id?: string;
  briefingId: string;
  title: string;
  briefing: string;
  kitId: string;
  wish?: string;
  refs?: RefImage[];
  document?: BriefingDocument;
  variant?: { index: number; of: number };
  batchId?: string;
}): Probe {
  const steps = Object.fromEntries(PROBE_STEPS.map((s) => [s, { status: "pending", attempts: 0 }])) as Probe["steps"];
  const kit = getBrandKit(input.kitId);
  const templates: RefImage[] = templatesFor(kit, "poster-a4")
    .slice(0, MAX_TEMPLATES)
    .map((t) => ({ src: t.src!, width: t.width ?? 0, height: t.height ?? 0, source: `Vorlage: ${t.name}`, template: { name: t.name, why: t.why, use: t.use } }));
  return {
    wish: input.wish?.trim() || undefined,
    refs: input.refs?.length ? input.refs.slice(0, MAX_REFS) : undefined,
    document: input.document,
    templates: templates.length ? templates : undefined,
    variant: input.variant,
    batchId: input.batchId,
    id: input.id ?? `probe_${Date.now().toString(36)}${crypto.randomUUID().replaceAll("-", "").slice(0, 8)}`,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    briefingId: input.briefingId,
    title: input.title,
    briefing: input.briefing,
    kitId: kit.id,
    format: "poster-a4",
    provider: process.env.FAL_KEY ? "fal" : "mock",
    status: "running",
    steps,
    pending: {},
    routes: { A: { status: "pending", costUsd: 0, costKnown: true, ms: 0 } },
    costUsd: 0,
    costComplete: true,
    log: [],
  };
}

/**
 * Weiteres Format aus einem fertigen Plakat (Story 9:16): gleiche Fakten, Texte und Art
 * Direction; nur das Bild wird aus dem Plakat für das neue Format neu angeordnet und
 * danach wie jedes Plakat zerlegt (Texte orten, entfernen, prüfen, echte Texte setzen).
 */
export function deriveProbe(parent: Probe, format: Probe["format"]): Probe {
  if (parent.status !== "done" || !parent.image || !parent.art || !parent.job || !parent.slots) throw new Error("Das Plakat ist noch nicht fertig.");
  if (parent.format === format) throw new Error("Dieses Format hat das Design schon.");
  const p = createProbe({ briefingId: parent.briefingId, title: parent.title, briefing: parent.briefing, kitId: parent.kitId, wish: parent.wish, document: parent.document });
  const kit = getBrandKit(p.kitId);
  const route = parent.job.steps.route.output as Route;
  const plan = planFromArt(parent.art);
  p.templates = undefined;
  p.format = format;
  p.from = { probeId: parent.id, jobId: parent.routes.A.jobId, image: parent.image };
  p.job = structuredClone(parent.job);
  p.art = parent.art;
  p.slots = parent.slots;
  p.base = buildDesign({ id: p.id, title: plan.title, kit, formats: [format], slots: p.slots, sources: slotSources(route), choices: { background: plan.background, visual: { kind: "shape" } } });
  p.direction = directionFor(kit, format, [briefingInput(p.job), p.wish].join(" "));
  const guidance = p.direction && [p.direction.style, ...p.direction.guidance, ...p.direction.exemplars.map(describeExample)].filter(Boolean);
  p.prompt = reformatPrompt({ art: parent.art, kit, route, format, slots: p.slots, guidance });
  p.steps.brief = { status: "done", attempts: 0 };
  p.steps.art = { status: "done", attempts: 0 };
  p.log.push(`Abgeleitet aus ${parent.id}: ${format}`);
  return p;
}

export function nextProbeStep(p: Probe): ProbeStep | null {
  // Ältere Läufe kennen neuere Schritte nicht: die gelten als offen
  for (const s of PROBE_STEPS) p.steps[s] ??= { status: "pending", attempts: 0 };
  return PROBE_STEPS.find((s) => p.steps[s].status !== "done") ?? null;
}

/** Werkzeuge für einen Schritt. Ohne FAL_KEY: Testbetrieb mit dem einfachen SVG-Plakat. */
export async function probeContext(p: Probe, opts: { renderer: Renderer; browser?: Browser; store: Store | null }): Promise<ProbeContext> {
  const key = process.env.FAL_KEY;
  const onUsage = (u: LlmUsage) => {
    if (u.costUsd === null) p.costComplete = false;
    else p.costUsd += u.costUsd;
  };
  const llm: LlmProvider = key ? new FalLlm(key, onUsage) : { name: "mock", json: async () => { throw new Error("Testbetrieb ohne LLM"); } };
  let fal: FalClient;
  if (key) fal = falClient(key);
  else {
    const kit = getBrandKit(p.kitId);
    fal = await mockFal(mockPoster(p.slots ?? {}, kit, p.art ?? MOCK_ART));
  }
  return { llm, fal, ...opts };
}

/** Führt den nächsten offenen Schritt aus (oder fragt eine laufende FAL-Anfrage weiter ab). */
/**
 * Nur neu zusammensetzen: Bilder, Hintergründe und Mapping bleiben (keine neuen Bildkosten),
 * Texte, Headline-Entscheidung, Prüfung und Editor-Job werden neu gebaut.
 */
export function recomposeProbe(input: Probe): Probe {
  const p: Probe = structuredClone(input);
  for (const s of ["compose", "cutout", "verify"] as const) p.steps[s] = { status: "pending", attempts: 0 };
  for (const id of ROUTES) {
    const r = p.routes[id];
    if (!r.plate || !r.mapping || !r.original) continue;
    r.status = "pending";
    for (const k of ["error", "design", "fit", "missing", "adjusted", "headline", "preview", "jobId", "score"] as const) delete r[k];
  }
  delete p.pending.cut;
  delete p.pending.cutAB;
  p.status = "running";
  p.log.push("Neu zusammensetzen: Bilder bleiben, Texte und Prüfung neu");
  p.updatedAt = Date.now();
  return p;
}

export async function runProbeStep(input: Probe, ctx: ProbeContext): Promise<Probe> {
  const p: Probe = structuredClone(input);
  const step = nextProbeStep(p);
  if (!step) return p;
  const st = p.steps[step];
  if (st.attempts >= MAX_ATTEMPTS) {
    p.status = "failed";
    return p;
  }
  st.status = "running";
  st.attempts++;
  st.startedAt ??= Date.now();
  try {
    const done = await STEP[step](p, ctx);
    if (done === "more") {
      // Ein Teil (eine Route) ist fertig, der Rest kommt beim nächsten Aufruf: bleibt unter dem Zeitlimit
      st.status = "pending";
      st.attempts--;
    } else if (done) {
      st.status = "done";
      st.finishedAt = Date.now();
      st.error = undefined;
      p.log.push(`${step}: fertig (${Math.round((st.finishedAt - st.startedAt) / 1000)} s)`);
    } else {
      // FAL rechnet noch: kein Fehlversuch, beim nächsten Aufruf weiter abfragen
      st.status = "pending";
      st.attempts--;
      p.log.push(`${step}: wartet auf FAL`);
    }
    if (!nextProbeStep(p)) p.status = "done";
  } catch (e) {
    st.status = "failed";
    st.error = e instanceof Error ? e.message : String(e);
    p.log.push(`${step}: Fehler (Versuch ${st.attempts}): ${st.error}`);
    if (st.attempts >= MAX_ATTEMPTS) p.status = "failed";
  }
  p.updatedAt = Date.now();
  return p;
}

// ---------------------------------------------------------------------------

/** true = fertig, false = wartet auf FAL, "more" = ein Teil fertig, weiter beim nächsten Aufruf. */
type StepFn = (p: Probe, ctx: ProbeContext) => Promise<boolean | "more">;

async function saveAsset(p: Probe, ctx: ProbeContext, name: string, bytes: Buffer, contentType: string): Promise<string> {
  if (!ctx.store) return bytesToDataUrl(bytes, contentType);
  const ext = contentType.includes("svg") ? "svg" : contentType.includes("png") ? "png" : "jpg";
  const id = `${p.id}-${name}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
  await ctx.store.putAsset(id, contentType, bytes);
  return `/api/assets/${id}`;
}

/** FAL lädt nur öffentliche https-Adressen; eigene Assets (/api/assets/…) gehen als data-URI mit. */
async function falSrc(ctx: ProbeContext, src: string): Promise<string> {
  if (/^https:\/\//.test(src) || src.startsWith("data:")) return src;
  const bytes = await bytesOf(ctx, src);
  return bytesToDataUrl(bytes, src.endsWith(".svg") ? "image/svg+xml" : src.endsWith(".jpg") ? "image/jpeg" : "image/png");
}

/** Nummerierte Bilder für das Bildmodell: erst die des Nutzers, dann die Vorlagen des Design Systems. */
export function allRefs(p: Probe): RefImage[] {
  return [...(p.refs ?? []), ...(p.templates ?? [])];
}

/** Die Referenzbilder, die das Bildmodell bekommt (ohne „ignore“), in Prompt-Reihenfolge. */
function refsFor(p: Probe): RefImage[] {
  const refs = allRefs(p);
  if (!refs.length || !p.art) return [];
  return usedRefs(p.art, refs.length).map((u) => refs[u.image - 1]);
}

const reader = (ctx: ProbeContext) => async (id: string) => (ctx.store ? ctx.store.getAsset(id) : null);
const bytesOf = (ctx: ProbeContext, src: string) => loadBytes(src, reader(ctx));

function addCost(p: Probe, r: RouteResult | null, out: { costUsd: number | null; ms?: number }) {
  if (out.costUsd === null) {
    p.costComplete = false;
    if (r) r.costKnown = false;
  } else {
    p.costUsd += out.costUsd;
    if (r) r.costUsd += out.costUsd;
  }
  if (r && out.ms) r.ms += out.ms;
}

/** FAL-Anfrage abschicken (einmal) und abfragen. null = läuft noch. */
type FalInput = Record<string, unknown> | (() => Promise<Record<string, unknown>>);

async function falStep<T>(p: Probe, ctx: ProbeContext, key: string, endpoint: string, input: FalInput): Promise<(FalOutcome<T> & { done: true }) | null> {
  p.pending[key] ??= await ctx.fal.submit(endpoint, typeof input === "function" ? await input() : input);
  const out = await ctx.fal.poll<T>(p.pending[key], POLL_MS);
  if (!out.done) return null;
  delete p.pending[key];
  return out;
}

async function refOf(ctx: ProbeContext, f: FalImageFile): Promise<ImageRef> {
  if (f.width && f.height) return { src: f.url, width: f.width, height: f.height };
  const size = await imageSize(await bytesOf(ctx, f.url));
  return { src: f.url, ...size };
}

async function exampleViews(p: Probe, ctx: ProbeContext, size: number): Promise<ExampleView[]> {
  return Promise.all((p.direction?.exemplars ?? []).map(async example => {
    // Ausschließlich lokale, bestätigte Assets des Kits lesen. Bei fehlendem Bild bleibt das Warum.
    if (!/^\/api\/assets\/[\w.-]+$/.test(example.src)) return { example };
    try {
      return { example, dataUrl: await toDataUrl(await bytesOf(ctx, example.src), size) };
    } catch {
      const note = "Vorbild nur als Beschreibung verfügbar: " + example.title;
      if (!p.log.includes(note)) p.log.push(note);
      return { example };
    }
  }));
}

const STEP: Record<ProbeStep, StepFn> = {
  async brief(p, ctx) {
    // Nur die Fakten (Datum, Ort, Frist, Kontakt) wörtlich lesen; Langvas prüft ihre Quelle nach
    const job = await runJob(createJob({ id: `${p.id}-job`, briefing: p.briefing, document: p.document, kitId: p.kitId, formats: ["poster-a4"], allowMissingFacts: true }), ctx.llm.name === "mock" ? {} : { llm: ctx.llm }, { stopAfter: "route" });
    const route = job.steps.route.output as Route | undefined;
    if (!route) throw new Error(job.steps.route.error ?? "Briefing nicht lesbar");
    p.job = job;
    return true;
  },

  async art(p, ctx) {
    const baseKit = getBrandKit(p.kitId);
    p.direction = directionFor(baseKit, p.format, [briefingInput(p.job!), p.wish].join(" "));
    const kit = withDirection(baseKit, p.direction);
    const route = p.job!.steps.route.output as Route;
    const refs = allRefs(p);
    const templates = (p.templates ?? []).map((t) => t.template!).filter(Boolean);
    // Die Art Direction sieht die Referenzen selbst (verkleinert), damit sie pro Bild entscheiden kann
    const refUrls = ctx.llm.name === "mock" ? [] : await Promise.all(refs.map(async (r) => toDataUrl(await bytesOf(ctx, r.src), 1024)));
    if (ctx.llm.name === "mock") {
      const mp = mockPlan(briefingInput(p.job!), route, kit);
      p.art = { ...MOCK_ART, title: mp.title, direction: p.variant && p.variant.of > 1 ? `${MOCK_ART.direction} ${p.variant.index}` : MOCK_ART.direction, texts: mp.slots };
    } else {
      p.art = await ctx.llm.json({ role: "planner", messages: artMessages(briefingInput(p.job!), route, kit, p.format, { wish: p.wish, refs: refUrls, variant: p.variant, templates, exemplars: await exampleViews(p, ctx, 768) }), schema: ArtSchema, schemaName: "art" });
    }
    // Die Art Direction ist auch der Plan: Texte, Titel und Begründung für Editor und Bericht
    const plan = planFromArt(p.art);
    p.job!.steps.plan = { status: "done", attempts: 1, output: plan };
    if (p.briefingId === FREE_BRIEFING) p.title = plan.title;
    p.slots = slotTexts(route, plan);
    // Papiergröße aus dem Briefing (A3, A2): gleiche Vorlage, nur größer, Beschnitt bleibt 3 mm
    p.base = withPaper(buildDesign({ id: p.id, title: plan.title, kit, formats: [p.format], slots: p.slots, sources: slotSources(route), choices: { background: plan.background, visual: { kind: "shape" } } }), route.paper);
    p.prompt = posterPrompt({ art: p.art, kit, route, format: p.format, slots: p.slots, refCount: refs.length, templateFrom: p.templates?.length ? (p.refs?.length ?? 0) + 1 : undefined });
    return true;
  },

  async generate(p, ctx) {
    if (p.image) return true;
    const aspect = aspectFor(p.format);
    const from = p.from;
    const img = from
      ? // Weiteres Format: das fertige Plakat ist die einzige Vorlage
        await falStep<{ images: FalImageFile[] }>(p, ctx, "image", NB3.edit, async () => ({
          prompt: p.prompt!,
          image_urls: [await falSrc(ctx, from.image.src)],
          aspect_ratio: aspect,
          resolution: "2K",
          output_format: "png",
          num_images: 1,
        }))
      : refsFor(p).length
      ? // Mit Referenzen: Nano Banana 3 Edit bekommt die genutzten Bilder in der Reihenfolge des Prompts
        await falStep<{ images: FalImageFile[] }>(p, ctx, "image", NB3.edit, async () => ({
          prompt: p.prompt!,
          image_urls: await Promise.all(refsFor(p).map((r) => falSrc(ctx, r.src))),
          aspect_ratio: aspect,
          resolution: "2K",
          output_format: "png",
          num_images: 1,
        }))
      : await falStep<{ images: FalImageFile[] }>(p, ctx, "image", NB3.generate, { prompt: p.prompt!, aspect_ratio: aspect, resolution: "2K", output_format: "png", num_images: 1 });
    if (!img) return false;
    const file = img.data.images?.[0];
    if (!file) throw new Error("Nano Banana 3 hat kein Bild geliefert");
    p.image = await refOf(ctx, file);
    addCost(p, null, img);
    p.routes.A.ms += img.ms;
    return true;
  },

  async map(p, ctx) {
    const image = p.image!;
    if (!p.mapping) {
      if (ctx.fal.name === "mock") {
        p.mapping = mockPoster(p.slots!, getBrandKit(p.kitId), p.art!).mapping;
      } else {
        const t0 = Date.now();
        const url = await toDataUrl(await bytesOf(ctx, image.src), 1280);
        p.mapping = await ctx.llm.json({ role: "vision", messages: mappingMessages(url, image.width, image.height, p.slots!), schema: MappingSchema, schemaName: "mapping" });
        p.routes.A.ms += Date.now() - t0;
      }
    }
    p.routes.A.mapping = p.mapping;
    p.routes.A.original = image;
    return true;
  },

  async plates(p, ctx) {
    const image = p.image!;
    const a = p.routes.A;
    if (a.plate || a.status === "failed") return true;
    const boxes = maskBoxes(p.mapping!);
    if (!a.mask) a.mask = await saveAsset(p, ctx, "a-mask", await buildMask(boxes, image.width, image.height), "image/png");
    const out = await falStep<{ images: FalImageFile[] }>(p, ctx, "plateA", NB3.edit, async () => ({
      prompt: REMOVE_TEXT_PROMPT,
      image_urls: [image.src],
      mask_url: bytesToDataUrl(await buildMask(boxes, image.width, image.height), "image/png"),
      resolution: "2K",
      output_format: "png",
      num_images: 1,
    })).catch((e: unknown) => (fail(p, "A", e), "failed" as const));
    if (out === "failed") return true;
    if (!out) return false;
    const f = out.data.images?.[0];
    if (f) {
      a.plate = await refOf(ctx, f);
      a.plateRaster = a.plate.src;
    } else fail(p, "A", "Kein Bild vom Wegmalen");
    addCost(p, a, out);
    return true;
  },

  /**
   * Endprüfung des Bilds, bevor die echten Texte darauf kommen: ein Blick auf Reste vom
   * Wegmalen, Bildfehler und schwachen Kontrast im Motiv. Was gefunden wird, bessert Nano
   * Banana einmal in einer Maske nach (höchstens eine Runde, dann geht es weiter).
   * (Der Schritt heißt aus Kompatibilität mit gespeicherten Läufen weiter „motif“.)
   */
  async motif(p, ctx) {
    const kit = withDirection(getBrandKit(p.kitId), p.direction);
    let waiting = false;
    for (const id of ROUTES) {
      const r = p.routes[id];
      if (r.status === "failed" || !r.plate || r.motif?.done) continue;
      try {
        if (!r.motif) {
          if (ctx.llm.name === "mock") {
            r.motif = { weak: [], done: true };
            r.check = { clean: true, leftovers: [], artifacts: [], diffOutside: null, diffInside: null };
            continue;
          }
          const plate = await bytesOf(ctx, r.plateRaster ?? r.plate.src);
          const colors = Object.entries(kit.colors).map(([k, v]) => `${k} ${v}`).join(", ");
          const found = await ctx.llm.json({ role: "vision", messages: imageCheckMessages(await toDataUrl(plate, 1024), colors, kit.isDesignSystem ? pairingRules(kit) : ""), schema: ImageCheckSchema, schemaName: "image_check" });
          const leftovers = found.leftovers ?? [];
          const artifacts = found.artifacts ?? [];
          const weak = found.weak ?? [];
          r.check = { clean: !leftovers.length, leftovers: leftovers.map((f) => f.label), artifacts: artifacts.map((f) => f.label), diffOutside: null, diffInside: null };
          r.motif = { weak, done: false };
          r.repairBoxes = [...leftovers, ...artifacts].flatMap((f) => f.boxes);
          if (!weak.length && !r.repairBoxes.length) {
            r.motif.done = true;
            continue;
          }
        }
        const plateRef = r.plate;
        const weak = r.motif.weak;
        const boxes = [...(r.repairBoxes ?? []), ...weak.flatMap((w) => w.boxes)];
        const check = r.check;
        const out = await falStep<{ images: FalImageFile[] }>(p, ctx, `motif${id}`, NB3.edit, async () => ({
          prompt: imageRepairPrompt({ leftovers: check?.leftovers ?? [], artifacts: check?.artifacts ?? [], weak }),
          image_urls: [await falSrc(ctx, plateRef.src)],
          mask_url: bytesToDataUrl(await buildMask(boxes, plateRef.width, plateRef.height), "image/png"),
          resolution: "2K",
          output_format: "png",
          num_images: 1,
        }));
        if (!out) {
          waiting = true;
          continue;
        }
        addCost(p, r, out);
        const f = out.data.images?.[0];
        if (!f) throw new Error("Kein Bild vom Nachbessern");
        r.motif = { ...r.motif, done: true, repaired: weak.length > 0, before: plateRef.src };
        if (r.check && (r.check.leftovers.length || r.check.artifacts.length)) r.check.repaired = true;
        r.plate = await refOf(ctx, f);
        r.plateRaster = r.plate.src;
      } catch (e) {
        // Nachbessern ging schief: Hintergrund bleibt, die Funde stehen im Bericht
        r.motif = { weak: r.motif?.weak ?? [], done: true, note: `Nachbessern nicht möglich: ${e instanceof Error ? e.message : e}` };
      }
    }
    return !waiting;
  },

  async compose(p, ctx) {
    const kit = withDirection(getBrandKit(p.kitId), p.direction);
    const todo = ROUTES.filter((id) => { const r = p.routes[id]; return r.status !== "failed" && !r.design && !!r.plate && !!r.mapping && !!r.original; });
    // Eine Route pro Aufruf: jede misst mehrmals im Browser, zusammen könnte das Zeitlimit reißen
    for (const id of todo.slice(0, 1)) {
      const r = p.routes[id];
      if (!r.plate || !r.mapping || !r.original) continue;
      try {
        const t0 = Date.now();
        const rasterBytes = await bytesOf(ctx, r.plateRaster ?? r.plate.src);
        const plateColor = await meanColor(rasterBytes);
        const logoCorner = p.art?.layout.logoCorner ?? "top-left";
        const logoBox = r.mapping.logoArea ?? cornerBox(logoCorner);
        const dark = luminance(parseHex(await meanColor(rasterBytes, logoBox))) < 0.4;
        const logoColor = dark ? (kit.colors.white ? "brand.white" : "#FFFFFF") : kit.colors.navy ? "brand.navy" : "#111111";
        // Ohne Design System: die Headline-Schrift, die die Art Direction gewählt hat
        const free = kit.isDesignSystem ? null : (freeFont(p.art?.typeface) ?? freeFont("inter-display"));
        const backdrop = await backdropOf(rasterBytes, r.plate.src);
        const composed = composeImageDesign({ base: p.base!, kit, format: p.format, plate: r.plate, mapping: r.mapping, plateColor, backdrop, logoColor, logoCorner, displayFont: free ? { family: free.family, weight: free.weight } : undefined });
        const aligned = await alignToTargets(composed.design, composed.targets, ctx.renderer);
        r.design = aligned.design;
        r.fit = aligned.fit;
        r.missing = composed.missing;
        r.headline = await headlineDecision(p, ctx, r);
        r.ms += Date.now() - t0;
        p.log.push(`compose ${id}: ${Math.round((Date.now() - t0) / 1000)} s`);
      } catch (e) {
        fail(p, id, e);
      }
    }
    return todo.length > 1 ? "more" : true;
  },

  async cutout(p, ctx) {
    let waiting = false;
    for (const id of ROUTES) {
      const r = p.routes[id];
      if (r.status === "failed" || !r.design || r.headline?.decision !== "artwork" || r.headline.cutout) continue;
      const block = r.mapping!.blocks.find((b) => b.slot === "headline");
      if (!block) continue;
      try {
        const original = r.original!;
        let png: Buffer, region: { left: number; top: number; width: number; height: number }, fullW = original.width, fullH = original.height;
        if (ctx.fal.name === "mock") {
          const cut = await localCutout(await bytesOf(ctx, original.src), block.box);
          png = cut.png;
          region = cut.region;
        } else {
          const out = await falStep<{ images: FalImageFile[] }>(p, ctx, "cut", NB3.segment, async () => ({
            image_url: await falSrc(ctx, original.src),
            objects: [`the headline lettering "${imageText("headline", p.slots!.headline ?? "")}"`],
            placement: "original",
            resolution: "2K",
          }));
          if (!out) {
            waiting = true;
            continue;
          }
          addCost(p, r, out);
          const file = out.data.images?.[0];
          if (!file) throw new Error("Kein Ausschnitt von FAL");
          const trimmed = await trimAlpha(await bytesOf(ctx, file.url));
          if (!trimmed) throw new Error("Ausschnitt ist leer");
          png = trimmed.png;
          region = trimmed;
          fullW = trimmed.fullW;
          fullH = trimmed.fullH;
        }
        const src = await saveAsset(p, ctx, `${id.toLowerCase()}-headline`, png, "image/png");
        const box: Box = { xmin: (region.left / fullW) * 1000, xmax: ((region.left + region.width) / fullW) * 1000, ymin: (region.top / fullH) * 1000, ymax: ((region.top + region.height) / fullH) * 1000 };
        r.design = useArtworkHeadline(r.design, r.design.pages[0].id, src, artFrame(p, r, box), p.base!.content.headline?.value ?? "");
        r.headline = { ...r.headline, cutout: src, cutoutBox: box };
      } catch (e) {
        // Ohne Ausschnitt bleibt die Headline echter Text: besser als gar keine
        r.headline = { ...r.headline!, decision: "text", note: `Ausschnitt fehlgeschlagen, echte Schrift behalten: ${e instanceof Error ? e.message : e}` };
      }
    }
    return !waiting;
  },

  async verify(p, ctx) {
    const todo = ROUTES.filter((id) => p.routes[id].status !== "failed" && p.routes[id].status !== "done" && !!p.routes[id].design);
    for (const id of todo.slice(0, 1)) {
      const r = p.routes[id];
      if (!r.design) continue;
      try {
        const t0 = Date.now();
        const original = await bytesOf(ctx, r.original!.src);
        const plate = await bytesOf(ctx, r.plateRaster ?? r.plate!.src);
        const mask = await buildMask(maskBoxes(r.mapping!), r.original!.width, r.original!.height);
        const diff = await diffByMask(original, plate, mask);
        // Die Bildprüfung lief schon vor dem Setzen der Texte (Schritt „motif“); hier nur messen
        const check: PlateCheck = r.check ?? { clean: true, leftovers: [], artifacts: [] };
        r.check = { ...r.check, ...check, diffOutside: round1(diff.outside), diffInside: diff.inside === null ? null : round1(diff.inside) };
        // Letzter Schliff: Safe Zone und Kontrast, gemessen am Bild hinter dem Text
        const settled = await settleLayout(r.design, getBrandKit(p.kitId), ctx.renderer);
        r.design = settled.design;
        r.adjusted = settled.notes;
        if (settled.notes.length) p.log.push(`verify ${id}: ${settled.notes.join("; ")}`);
        if (ctx.renderer.screenshot) {
          const shot = await loadBytes(await ctx.renderer.screenshot(r.design, r.design.pages[0].id));
          r.preview = await saveAsset(p, ctx, `${id.toLowerCase()}-preview`, shot, "image/jpeg");
          // Bewertung für die Empfehlung unter den Varianten (eine Runde, keine Reparatur mehr)
          if (!r.score) r.score = await rankVariant(p, ctx, shot).catch((e: unknown) => (p.log.push(`Bewertung fehlgeschlagen: ${e instanceof Error ? e.message : e}`), undefined));
        } else if (ctx.llm.name === "mock") r.score = mockScore(p.variant?.index ?? 1);
        r.jobId = `${p.id}-${id}`;
        if (ctx.store) await ctx.store.putJob(editorJob(p, r, r.jobId));
        r.ms += Date.now() - t0;
        r.status = "done";
      } catch (e) {
        fail(p, id, e);
      }
    }
    return todo.length > 1 ? "more" : true;
  },
};

/** Fertige Variante bewerten (Vorschau, Auftrag, Referenzen). Testbetrieb: feste Werte. */
async function rankVariant(p: Probe, ctx: ProbeContext, preview: Buffer): Promise<VariantScore> {
  if (ctx.llm.name === "mock") return mockScore(p.variant?.index ?? 1);
  const route = p.job!.steps.route.output as Route;
  const facts = [route.facts.date, route.facts.place, route.facts.deadline && `Anmeldung bis ${route.facts.deadline}`, route.facts.contact].filter((x): x is string => !!x);
  const refs = await Promise.all((p.refs ?? []).slice(0, 2).map(async (r) => toDataUrl(await bytesOf(ctx, r.src), 512)));
  const out = await ctx.llm.json({ role: "judge", messages: rankMessages({ preview: await toDataUrl(preview, 1024), briefing: briefingInput(p.job!), kit: withDirection(getBrandKit(p.kitId), p.direction), format: p.format, refs, facts, exemplars: await exampleViews(p, ctx, 512) }), schema: RankSchema, schemaName: "rank" });
  return scoreOf(out, MODELS.judge);
}

/** Die Art Direction in der Form, die Editor und Bericht vom Plan kennen. */
export function planFromArt(art: ArtDirection): Plan {
  return {
    title: art.title,
    slots: { eyebrow: art.texts.eyebrow, headline: art.texts.headline, program: art.texts.program, ctaText: art.texts.ctaText },
    background: "navy",
    visual: { kind: "shape", assetId: null, prompt: null },
    rationale: [art.concept, art.why].filter(Boolean).join(" "),
    declinedWishes: [],
  };
}

function fail(p: Probe, id: RouteId, e: unknown) {
  const r = p.routes[id];
  r.status = "failed";
  r.error = e instanceof Error ? e.message : String(e);
  p.log.push(`${id}: ${r.error}`);
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/** Alles, was weg muss: Texte (auch fremde) und Buttons hinter Texten. */
function maskBoxes(m: Mapping): Box[] {
  return m.blocks.flatMap((b) => (b.pill ? [b.box, b.pill.box] : [b.box]));
}

function cornerBox(c: string): Box {
  const top = c.startsWith("top"), left = c.endsWith("left");
  return { ymin: top ? 40 : 900, ymax: top ? 100 : 960, xmin: left ? 60 : 720, xmax: left ? 280 : 940 };
}

function artFrame(p: Probe, r: RouteResult, box: Box) {
  const page = r.design!.pages[0];
  const t = coverTransform(page, r.original!.width, r.original!.height);
  return boxToFrame(box, t, r.original!.width, r.original!.height);
}

/**
 * Headline: schlichte Schrift und ähnliche Buchstabenformen → echte DS-Schrift.
 * Sonst bleibt sie Artwork (Ausschnitt folgt im nächsten Schritt).
 */
async function headlineDecision(p: Probe, ctx: ProbeContext, r: RouteResult): Promise<HeadlineDecision> {
  const block = r.mapping!.blocks.find((b) => b.slot === "headline");
  if (!block) return { style: null, score: null, decision: "text", note: "Headline im Bild nicht gefunden" };
  let score: number | null = null;
  let note: string | undefined;
  if (ctx.renderer.screenshot) {
    try {
      const design = r.design!;
      const page = design.pages[0];
      const layer = page.layers.find((l) => l.type === "text" && l.contentRef === "headline");
      if (layer && layer.type === "text") {
        // Nur die Headline, schwarz auf weiß, an ihrer justierten Stelle
        const solo: Design = {
          ...design,
          pages: [{ ...page, background: "#FFFFFF", layers: page.layers.filter((l) => l.id === layer.id).map((l) => (l.type === "text" ? { ...l, style: { ...l.style, color: "#000000", background: undefined } } : l)) }],
        };
        const shot = await loadBytes(await ctx.renderer.screenshot(solo, page.id));
        const k = cssPxPerUnit(page);
        const t = coverTransform(page, r.original!.width, r.original!.height);
        const target = boxToFrame(block.box, t, r.original!.width, r.original!.height);
        const size = await imageSize(shot);
        const pad = 0.15 * target.h;
        const region = clip({ left: Math.round((target.x - pad + page.bleed) * k), top: Math.round((target.y - pad + page.bleed) * k), width: Math.round((target.w + 2 * pad) * k), height: Math.round((target.h + 2 * pad) * k) }, size);
        const ours = await inkShape(shot, region, "dark");
        const original = await bytesOf(ctx, r.original!.src);
        const theirs = await inkShape(original, boxToPixels(block.box, r.original!.width, r.original!.height, Math.round(0.004 * r.original!.width)), "auto");
        score = ours && theirs ? Math.round(shapeSimilarity(ours, theirs) * 100) / 100 : null;
      }
    } catch (e) {
      note = `Schriftvergleich nicht möglich: ${e instanceof Error ? e.message : e}`;
    }
  } else note = "Kein Browser: nur die Einschätzung der Vision-KI";
  const swap = block.style === "plain" && (score === null || score >= HEADLINE_SWAP_MIN);
  return { style: block.style, score, decision: swap ? "text" : "artwork", note };
}

function clip(r: { left: number; top: number; width: number; height: number }, size: { width: number; height: number }) {
  const left = Math.max(0, Math.min(size.width - 1, r.left));
  const top = Math.max(0, Math.min(size.height - 1, r.top));
  return { left, top, width: Math.max(1, Math.min(size.width - left, r.width)), height: Math.max(1, Math.min(size.height - top, r.height)) };
}

/** Ein Job, wie ihn der Editor kennt: so lässt sich jeder Weg über /editor?job= öffnen. */
export function editorJob(p: Probe, r: RouteResult, id: string): Job {
  const job = structuredClone(p.job!);
  job.id = id;
  job.updatedAt = Date.now();
  // Eigene Design-ID pro Weg: Editor-Stände von A und B kommen sich nicht in die Quere
  const design: Design = { ...r.design!, id };
  const check: CheckResult = { design, issues: [], rounds: 0, fixesApplied: [] };
  job.steps.visual = { status: "done", attempts: 1, output: { kind: "image", src: r.plate!.src, assetRef: null, note: null } };
  job.steps.compose = { status: "done", attempts: 1, output: design };
  job.steps.check = { status: "done", attempts: 1, output: check };
  job.status = "done";
  job.result = { design, issues: [], judge: null };
  job.log = [...job.log, `Probe ${p.id}, Weg ${id.slice(-1)}: ${MODELS.image}`];
  return job;
}
