import type { Browser } from "puppeteer-core";
import { templatesFor } from "@/contract/brand-kit";
import { cssPxPerUnit, type Design } from "@/contract/design";
import { freeFont } from "@/contract/fonts";
import { parseHex, luminance } from "@/design-system/lint/color";
import { getBrandKit } from "@/design-system/kits";
import { buildDesign, type SlotId } from "@/design-system/skills";
import { briefingInput } from "@/design-space/briefing/sources";
import { FalLlm, MODELS, type LlmProvider, type LlmUsage } from "@/pipeline/providers";
import type { Renderer } from "@/pipeline/render";
import { createJob, runJob, slotSources, slotTexts } from "@/pipeline/run";
import type { CheckResult, Job, Plan, Route } from "@/pipeline/types";
import type { Store } from "@/storage/store";
import { alignToTargets, composeImageDesign, settleLayout, useArtworkHeadline, type FitResult } from "./compose";
import { falClient, NB3, type FalClient, type FalImageFile, type FalOutcome, type FalPending } from "./fal";
import { aspectFor, boxToFrame, boxToPixels, coverTransform, type Box } from "./geometry";
import { mapSvgTexts, mappingMessages, MappingSchema, motifCheckMessages, MotifCheckSchema, plateCheckMessages, PlateCheckSchema, type Mapping, type PlateCheck } from "./mapping";
import { MOCK_ART, mockFal, mockPoster } from "./mock";
import { backdropOf, buildMask, bytesToDataUrl, diffByMask, imageSize, inkShape, loadBytes, localCutout, meanColor, shapeSimilarity, toDataUrl, trimAlpha } from "./pixels";
import { artMessages, contrastRepairPrompt, pairingRules, ArtSchema, DECOMPOSE_PROMPT, imageText, posterPrompt, REMOVE_TEXT_PROMPT, usedRefs, type ArtDirection } from "./prompt";

/**
 * Probe „Plakat aus dem Bild nachbauen“: ein Briefing, drei Wege nebeneinander.
 *   A  Bild mit Text → Vision-Boxen → Text mit Maske wegmalen (Nano Banana 3 edit)
 *   B  Bild mit Text → Vision-Boxen → Ebenen zerlegen, Ebene 0 als Hintergrund
 *   C  SVG mit echtem Text (svg-layering) → Positionen aus dem SVG, Hintergrund = SVG ohne Text
 * Danach je Weg: echte Texte setzen, nachjustieren, Headline tauschen oder als Artwork
 * ausschneiden, Hintergrund prüfen. Jeder Schritt ist ein Serveraufruf (≤ 300 s) und
 * fortsetzbar; lange FAL-Anfragen werden beim nächsten Aufruf weiter abgefragt.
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
  variant?: { index: number; of: number };
  batchId?: string;
  routes?: RouteId[];
}): Probe {
  const steps = Object.fromEntries(PROBE_STEPS.map((s) => [s, { status: "pending", attempts: 0 }])) as Probe["steps"];
  const kit = getBrandKit(input.kitId);
  const templates: RefImage[] = templatesFor(kit, "poster-a4")
    .slice(0, MAX_TEMPLATES)
    .map((t) => ({ src: t.src!, width: t.width ?? 0, height: t.height ?? 0, source: `Vorlage: ${t.name}`, template: { name: t.name, why: t.why, use: t.use } }));
  const wanted = input.routes?.length ? input.routes : ROUTES;
  // Nicht gewählte Wege gelten als erledigt-fehlgeschlagen: jeder Schritt überspringt sie
  const route = (id: RouteId): RouteResult =>
    wanted.includes(id) ? { status: "pending", costUsd: 0, costKnown: true, ms: 0 } : { status: "failed", error: "nicht gewählt", costUsd: 0, costKnown: true, ms: 0 };
  return {
    wish: input.wish?.trim() || undefined,
    refs: input.refs?.length ? input.refs.slice(0, MAX_REFS) : undefined,
    templates: templates.length ? templates : undefined,
    variant: input.variant,
    batchId: input.batchId,
    routesWanted: wanted,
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
    routes: { A: route("A"), B: route("B"), C: route("C") },
    costUsd: 0,
    costComplete: true,
    log: [],
  };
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
    for (const k of ["error", "design", "fit", "missing", "adjusted", "headline", "preview", "jobId", "check"] as const) delete r[k];
  }
  // Weg C liest das SVG neu (kostenlos, im Browser), damit Verbesserungen beim Lesen greifen
  const c = p.routes.C;
  if (p.svg && c.plate) {
    for (const k of ["plate", "plateRaster", "mapping", "original"] as const) delete c[k];
    p.steps.map = { status: "pending", attempts: 0 };
  }
  delete p.pending.cutAB;
  delete p.pending.cutC;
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

/** Alle Bilder, die die Art Direction sieht: erst die des Nutzers, dann die Vorlagen des Design Systems. */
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

const STEP: Record<ProbeStep, StepFn> = {
  async brief(p, ctx) {
    const job = await runJob(createJob({ id: `${p.id}-job`, briefing: p.briefing, kitId: p.kitId, formats: ["poster-a4"] }), ctx.llm.name === "mock" ? {} : { llm: ctx.llm }, { stopAfter: "plan" });
    const route = job.steps.route.output as Route | undefined;
    const plan = job.steps.plan.output as Plan | undefined;
    if (!route || !plan) throw new Error(job.steps.route.error ?? job.steps.plan.error ?? "Briefing nicht lesbar");
    const kit = getBrandKit(p.kitId);
    p.job = job;
    if (p.briefingId === FREE_BRIEFING) p.title = plan.title;
    p.slots = slotTexts(route, plan);
    p.base = buildDesign({ id: p.id, title: plan.title, kit, formats: ["poster-a4"], slots: p.slots, sources: slotSources(route), choices: { background: plan.background, visual: { kind: "shape" } } });
    return true;
  },

  async art(p, ctx) {
    const kit = getBrandKit(p.kitId);
    const route = p.job!.steps.route.output as Route;
    const refs = allRefs(p);
    const templates = (p.templates ?? []).map((t) => t.template!).filter(Boolean);
    // Die Art Direction sieht die Referenzen selbst (verkleinert), damit sie pro Bild entscheiden kann
    const refUrls = ctx.llm.name === "mock" ? [] : await Promise.all(refs.map(async (r) => toDataUrl(await bytesOf(ctx, r.src), 1024)));
    p.art = ctx.llm.name === "mock"
      ? MOCK_ART
      : await ctx.llm.json({ role: "planner", messages: artMessages(briefingInput(p.job!), route, kit, p.format, { wish: p.wish, refs: refUrls, variant: p.variant, templates }), schema: ArtSchema, schemaName: "art" });
    p.prompt = posterPrompt({ art: p.art, kit, route, format: p.format, slots: p.slots!, refCount: refs.length, templateFrom: p.templates?.length ? (p.refs?.length ?? 0) + 1 : undefined });
    p.svgPrompt = posterPrompt({ art: p.art, kit, route, format: p.format, slots: p.slots!, svg: true });
    return true;
  },

  async generate(p, ctx) {
    const aspect = aspectFor(p.format);
    const [img, svg] = await Promise.all([
      p.image
        ? Promise.resolve("ok" as const)
        : refsFor(p).length
          ? // Mit Referenzen: Nano Banana 3 Edit bekommt die genutzten Bilder in der Reihenfolge des Prompts
            falStep<{ images: FalImageFile[] }>(p, ctx, "image", NB3.edit, async () => ({
              prompt: p.prompt!,
              image_urls: await Promise.all(refsFor(p).map((r) => falSrc(ctx, r.src))),
              aspect_ratio: aspect,
              resolution: "2K",
              output_format: "png",
              num_images: 1,
            }))
          : falStep<{ images: FalImageFile[] }>(p, ctx, "image", NB3.generate, { prompt: p.prompt!, aspect_ratio: aspect, resolution: "2K", output_format: "png", num_images: 1 }),
      p.svg || p.routes.C.status === "failed"
        ? Promise.resolve("ok" as const)
        : falStep<{ svg: { url: string }; preview_image?: FalImageFile | null }>(p, ctx, "svg", NB3.svg, { prompt: p.svgPrompt!, aspect_ratio: aspect, resolution: "2K" }).catch((e: unknown) => {
            fail(p, "C", e);
            return "ok" as const;
          }),
    ]);
    if (img && img !== "ok") {
      const file = img.data.images?.[0];
      if (!file) throw new Error("Nano Banana 3 hat kein Bild geliefert");
      p.image = await refOf(ctx, file);
      addCost(p, null, img);
      // Das Bild gehört zu Weg A und B: Kosten und Zeit teilen sie sich
      for (const r of ["A", "B"] as const) p.routes[r].ms += img.ms;
    }
    if (svg && svg !== "ok") {
      p.svg = { url: svg.data.svg.url, preview: svg.data.preview_image ? await refOf(ctx, svg.data.preview_image) : undefined };
      addCost(p, p.routes.C, svg);
    }
    return !!p.image && (!!p.svg || p.routes.C.status === "failed");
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
        for (const r of ["A", "B"] as const) p.routes[r].ms += Date.now() - t0;
      }
      for (const r of ["A", "B"] as const) {
        p.routes[r].mapping = p.mapping;
        p.routes[r].original = image;
      }
    }
    const c = p.routes.C;
    if (p.svg && c.status !== "failed" && !c.plate) {
      try {
        const t0 = Date.now();
        const { inspectSvg, inlineSvgImages } = await import("./svg-dom");
        const svgText = await inlineSvgImages((await bytesOf(ctx, p.svg.url)).toString("utf8"));
        const ins = await inspectSvg(svgText, ctx.browser);
        c.mapping = mapSvgTexts(ins.texts, p.slots!);
        const scale = (p.svg.preview?.width ?? ins.width) / ins.width;
        c.plate = { src: await saveAsset(p, ctx, "c-plate", Buffer.from(ins.stripped), "image/svg+xml"), width: ins.width, height: ins.height };
        c.plateRaster = await saveAsset(p, ctx, "c-plate-raster", ins.raster, "image/png");
        c.original = p.svg.preview && scale > 0 ? p.svg.preview : { src: await saveAsset(p, ctx, "c-full", ins.full, "image/png"), width: ins.width, height: ins.height };
        c.ms += Date.now() - t0;
        if (!c.mapping.blocks.some((b) => b.slot === "headline")) p.log.push("C: Headline im SVG nicht als Text gefunden");
      } catch (e) {
        fail(p, "C", e);
      }
    }
    return true;
  },

  async plates(p, ctx) {
    const image = p.image!;
    const a = p.routes.A, b = p.routes.B;
    const boxes = maskBoxes(p.mapping!);
    if (!a.mask) a.mask = await saveAsset(p, ctx, "a-mask", await buildMask(boxes, image.width, image.height), "image/png");
    const [ra, rb] = await Promise.all([
      a.plate || a.status === "failed"
        ? Promise.resolve("ok" as const)
        : falStep<{ images: FalImageFile[] }>(p, ctx, "plateA", NB3.edit, async () => ({
            prompt: REMOVE_TEXT_PROMPT,
            image_urls: [image.src],
            mask_url: bytesToDataUrl(await buildMask(boxes, image.width, image.height), "image/png"),
            resolution: "2K",
            output_format: "png",
            num_images: 1,
          })).catch((e: unknown) => (fail(p, "A", e), "ok" as const)),
      b.plate || b.status === "failed"
        ? Promise.resolve("ok" as const)
        : falStep<{ layers: FalImageFile[] }>(p, ctx, "plateB", NB3.decompose, { image_url: image.src, prompt: DECOMPOSE_PROMPT, num_layers: 4, resolution: "2K", aspect_ratio: aspectFor(p.format) })
            .catch((e: unknown) => (fail(p, "B", e), "ok" as const)),
    ]);
    if (ra && ra !== "ok") {
      const f = ra.data.images?.[0];
      if (f) a.plate = await refOf(ctx, f);
      else fail(p, "A", "Kein Bild vom Wegmalen");
      addCost(p, a, ra);
    }
    if (rb && rb !== "ok") {
      const f = rb.data.layers?.[0];
      if (f) b.plate = await refOf(ctx, f);
      else fail(p, "B", "Keine Ebenen vom Zerlegen");
      addCost(p, b, { ...rb, costUsd: rb.costUsd });
    }
    for (const r of [a, b]) if (r.plate) r.plateRaster = r.plate.src;
    return (!!a.plate || a.status === "failed") && (!!b.plate || b.status === "failed");
  },

  async motif(p, ctx) {
    const kit = getBrandKit(p.kitId);
    let waiting = false;
    for (const id of ROUTES) {
      const r = p.routes[id];
      if (r.status === "failed" || !r.plate || r.motif?.done) continue;
      try {
        if (!r.motif) {
          if (ctx.llm.name === "mock") {
            r.motif = { weak: [], done: true };
            continue;
          }
          const plate = await bytesOf(ctx, r.plateRaster ?? r.plate.src);
          const colors = Object.entries(kit.colors).map(([k, v]) => `${k} ${v}`).join(", ");
          const check = await ctx.llm.json({ role: "vision", messages: motifCheckMessages(await toDataUrl(plate, 1024), colors, kit.isDesignSystem ? pairingRules(kit) : ""), schema: MotifCheckSchema, schemaName: "motif_check" });
          r.motif = { weak: check.weak, done: !check.weak.length };
          if (!check.weak.length) continue;
        }
        // Weg C hat ein SVG als Hintergrund: dort nur melden
        if (id === "C") {
          r.motif = { ...r.motif, done: true, note: "nur gemeldet (SVG)" };
          continue;
        }
        const plateRef = r.plate;
        const weak = r.motif.weak;
        const out = await falStep<{ images: FalImageFile[] }>(p, ctx, `motif${id}`, NB3.edit, async () => ({
          prompt: contrastRepairPrompt(weak),
          image_urls: [await falSrc(ctx, plateRef.src)],
          mask_url: bytesToDataUrl(await buildMask(weak.flatMap((w) => w.boxes), plateRef.width, plateRef.height), "image/png"),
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
        if (!f) throw new Error("Kein Bild vom Umfärben");
        r.motif = { ...r.motif, done: true, repaired: true, before: plateRef.src };
        r.plate = await refOf(ctx, f);
        r.plateRaster = r.plate.src;
      } catch (e) {
        // Umfärben ging schief: Hintergrund bleibt, der Fund steht im Bericht
        r.motif = { weak: r.motif?.weak ?? [], done: true, note: `Nachbessern nicht möglich: ${e instanceof Error ? e.message : e}` };
      }
    }
    return !waiting;
  },

  async compose(p, ctx) {
    const kit = getBrandKit(p.kitId);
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
          // A und B teilen sich das Bild: ein Ausschnitt reicht für beide
          const key = id === "C" ? "cutC" : "cutAB";
          const shared = id === "B" && p.routes.A.headline?.cutout ? p.routes.A : id === "A" && p.routes.B.headline?.cutout ? p.routes.B : null;
          if (shared?.headline?.cutout) {
            r.design = useArtworkHeadline(r.design, r.design.pages[0].id, shared.headline.cutout, artFrame(p, r, sharedRegion(shared)), p.base!.content.headline?.value ?? "");
            r.headline = { ...r.headline, cutout: shared.headline.cutout, cutoutBox: shared.headline.cutoutBox };
            continue;
          }
          const out = await falStep<{ images: FalImageFile[] }>(p, ctx, key, NB3.segment, async () => ({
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
        const check: PlateCheck = ctx.llm.name === "mock"
          ? { clean: true, leftovers: [], artifacts: [] }
          : await ctx.llm.json({ role: "vision", messages: plateCheckMessages(await toDataUrl(plate, 1024)), schema: PlateCheckSchema, schemaName: "plate_check" });
        r.check = { ...check, diffOutside: round1(diff.outside), diffInside: diff.inside === null ? null : round1(diff.inside) };
        // Letzter Schliff: Safe Zone und Kontrast, gemessen am Bild hinter dem Text
        const settled = await settleLayout(r.design, getBrandKit(p.kitId), ctx.renderer);
        r.design = settled.design;
        r.adjusted = settled.notes;
        if (settled.notes.length) p.log.push(`verify ${id}: ${settled.notes.join("; ")}`);
        if (ctx.renderer.screenshot) {
          const shot = await ctx.renderer.screenshot(r.design, r.design.pages[0].id);
          r.preview = await saveAsset(p, ctx, `${id.toLowerCase()}-preview`, await loadBytes(shot), "image/jpeg");
        }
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

function sharedRegion(r: RouteResult): Box {
  return r.headline?.cutoutBox ?? r.mapping!.blocks.find((b) => b.slot === "headline")!.box;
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
