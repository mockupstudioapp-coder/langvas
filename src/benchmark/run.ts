import { execFileSync } from "node:child_process";
import { appendFile, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { FalFailure } from "@/design-space/image-layout/fal";
import { brandOf, loadBriefings, loadLocalBrand, loadManifest, neutralId, repoRoot, rng, sha256, shuffle } from "./catalog";
import { directionSource, leaks, withoutHoldout, type DirectionSource } from "./direction";
import { aspectOf, type Executor, type Material } from "./executors";
import { promptFor, sharedTask } from "./prompt";
import { BENCHMARK_SCHEMA, conditions, type BenchBriefing, type Condition, type RunRecord } from "./schema";

export interface RunOptions {
  out: string;
  /** LANGVAS_HOME mit kits/ und Gedächtnis. Wird nur gelesen. */
  home: string;
  /** Lokale Materialien: <material>/<marke>/freigabe.json */
  material?: string;
  /** null = nur Aufträge vorbereiten (für externe Ausführung und späteren Import). */
  executor: Executor | null;
  only?: string[];
  brands?: string[];
  seed?: string;
  maxAttempts?: number;
  limitUsd?: number;
  transport?: "memory" | "stdio";
  log?: (line: string) => void;
  /** Für Tests: eigene Richtungsquelle. */
  source?: DirectionSource;
  /** Ordner mit brands.json und briefings/ (Standard: benchmarks/). */
  dir?: string;
}

export interface RunSummary { planned: number; ok: number; failed: number; skipped: number; prepared: number; spentUsd: number; stoppedByBudget: string[]; out: string }

function gitCommit() {
  try { return execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd: repoRoot, stdio: ["ignore", "pipe", "ignore"] }).toString().trim() || null; }
  catch { return null; }
}

async function fileHash(path: string) {
  try { await stat(path); return sha256(await readFile(path)); } catch { return null; }
}

export const paths = (out: string) => ({
  log: join(out, "protokoll", "laeufe.jsonl"),
  run: join(out, "protokoll", "durchlauf.json"),
  outputs: join(out, "ausgaben"),
  tasks: join(out, "auftraege"),
  directions: join(out, "richtungen"),
  blind: join(out, "blind"),
  secret: join(out, "geheim"),
  ratings: join(out, "bewertungen"),
});

export async function readRuns(out: string) {
  const text = await readFile(paths(out).log, "utf8").catch(() => "");
  const all = text.split("\n").filter(Boolean).map(l => JSON.parse(l) as RunRecord);
  // Der jüngste Eintrag je Briefing und Bedingung gilt.
  const latest = new Map<string, RunRecord>();
  for (const r of all) latest.set(r.briefingId + "|" + r.condition, r);
  return { all, latest: [...latest.values()] };
}

export async function runBenchmark(o: RunOptions): Promise<RunSummary> {
  const log = o.log ?? (() => {});
  const p = paths(resolve(o.out));
  for (const d of [p.outputs, p.tasks, p.directions, join(o.out, "protokoll")]) await mkdir(d, { recursive: true });
  const brands = await loadManifest(o.dir);
  let briefings = await loadBriefings(o.dir);
  if (o.brands?.length) briefings = briefings.filter(b => o.brands!.includes(b.brandId));
  if (o.only?.length) briefings = briefings.filter(b => o.only!.includes(b.id));
  const ex = o.executor;
  const maxAttempts = o.maxAttempts ?? (ex?.paid ? 1 : 2);
  if (ex?.paid) {
    if (!(o.limitUsd && o.limitUsd > 0)) throw Error("Kostenpflichtiger Lauf ohne Kostenlimit. --limit-usd angeben.");
    const blocked = briefings.filter(b => !brandOf(brands, b.brandId).liveAllowed);
    if (blocked.length) throw Error("Für Live-Läufe gesperrt (Marke unbestätigt): " + blocked.map(b => b.id).join(", "));
  }
  const commit = gitCommit();
  const seedBase = o.seed ?? "langvas-benchmark";
  const source = o.source ?? await directionSource(o.home, o.transport);
  const summary: RunSummary = { planned: briefings.length * 2, ok: 0, failed: 0, skipped: 0, prepared: 0, spentUsd: 0, stoppedByBudget: [], out: o.out };
  const started = new Date().toISOString();

  const write = async (r: RunRecord) => {
    await appendFile(p.log, JSON.stringify(r) + "\n");
    if (r.status === "ok") summary.ok++;
    else if (r.status === "fehler") summary.failed++;
    else if (r.status === "vorbereitet") summary.prepared++;
    else summary.skipped++;
  };

  try {
    for (const b of briefings) {
      const brand = brandOf(brands, b.brandId);
      const local = await loadLocalBrand(o.material, b.brandId);
      const notes: string[] = [...b.flags];
      const base = (condition: Condition, runId: string): RunRecord => ({
        schema: BENCHMARK_SCHEMA, runId, briefingId: b.id, brandId: b.brandId, medium: b.medium, mediumStatus: b.mediumStatus,
        productLanguage: b.productLanguage, condition,
        executor: { name: ex?.name ?? "extern", model: ex?.model ?? "offen", modelVersion: ex?.modelVersion ?? null, endpoint: null, settings: {}, seed: null, seedApplied: false },
        prompt: { sha256: "", chars: 0, file: "" }, materials: [], langvasCommit: commit,
        status: "uebersprungen", costUsd: null, costEstimated: false, attempts: [], errors: [], notes: [...notes], startedAt: new Date().toISOString(),
      });
      const skipBoth = async (why: string) => {
        log(b.id + ": übersprungen. " + why);
        for (const c of conditions) await write({ ...base(c, neutralId()), errors: [why] });
      };

      // Budget: ein Paar nur starten, wenn beide Hälften ins Limit passen.
      if (ex?.paid && summary.spentUsd + 2 * ex.estimateUsd > o.limitUsd!) {
        summary.stoppedByBudget.push(b.id);
        await skipBoth("Kostenlimit erreicht (" + summary.spentUsd.toFixed(2) + " von " + o.limitUsd!.toFixed(2) + " $). Nicht gestartet.");
        continue;
      }

      // Rohmaterial: dieselbe Auswahl für beide Bedingungen.
      const materials: Material[] = [];
      for (const id of b.materials) {
        const m = await local.read(id);
        if (m) materials.push(m);
        else notes.push("Material „" + id + "“ fehlt lokal. Beide Bedingungen arbeiten ohne.");
      }
      const holdoutHashes = await local.holdoutHashes();
      const holdoutIds = local.files.holdout.map(h => h.id);
      if (materials.some(m => holdoutHashes.has(m.sha256))) { await skipBoth("Ein Rohmaterial ist zugleich zurückgelegte Referenz."); continue; }

      // Creative Direction über die öffentliche Schnittstelle.
      const profilePath = join(o.home, "kits", brand.profile.file);
      const profileHash = await fileHash(profilePath);
      const branded = profileHash !== null;
      if (!branded) notes.push("Kein Markenprofil: Bedingung „mit“ erhält nur Medien- und Gestaltungswissen (mode free).");
      const args = branded
        ? { ...b.request, mode: "on-brand", brandId: b.brandId, ...(b.productId ? { productId: b.productId } : {}) }
        : { ...b.request, mode: "free" };
      if (b.productLanguage && b.productLanguage !== "dachmarke" && !b.productId) notes.push("Produktsprache „" + b.productLanguage + "“ nicht gezielt angesteuert. Richtung der Dachmarke.");
      const got = await source.get(args);
      if (!got.ok) { await skipBoth("get_creative_direction: " + got.error); continue; }
      const clean = withoutHoldout(got.direction, got.markdown, holdoutIds);

      const task = sharedTask(b, brand.name, materials.map(m => ({ id: m.id, kind: m.kind })));
      const prompts = { ohne: promptFor("ohne", task), mit: promptFor("mit", task, clean.markdown) };
      const leaked = [...leaks(prompts.ohne, holdoutIds), ...leaks(prompts.mit, holdoutIds)];
      if (leaked.length) { await skipBoth("Zurückgelegte Referenz im Auftrag: " + [...new Set(leaked)].join(", ")); continue; }

      const aspect = aspectOf(b);
      const seed = parseInt(sha256(seedBase + "|" + b.id).slice(0, 8), 16) % 2_147_483_647;
      // Reihenfolge je Briefing zufällig, damit keine Bedingung systematisch zuerst läuft.
      const order = shuffle([...conditions], rng(seedBase + "|order|" + b.id));
      const dirJson = JSON.stringify(clean.direction);
      log(b.id + " (" + b.brandId + ", " + b.medium + ")" + (branded ? "" : " ohne Markenprofil") + ": " + order.join(" → "));

      for (const c of order) {
        const runId = neutralId();
        const r = base(c, runId);
        r.notes = [...notes, "Reihenfolge im Paar: " + order.join(" → ")];
        r.materials = materials.map(m => ({ id: m.id, sha256: m.sha256 }));
        const prompt = prompts[c];
        r.prompt = { sha256: sha256(prompt), chars: prompt.length, file: join("auftraege", runId + ".md") };
        await writeFile(join(p.tasks, runId + ".md"), prompt);
        if (c === "mit") {
          const file = join("richtungen", runId + ".json");
          await writeFile(join(o.out, file), dirJson);
          r.direction = {
            tool: "get_creative_direction", schema: clean.direction.schema, mode: clean.direction.mode, scope: branded ? "marke" : "nur-medium",
            reviewContext: {
              medium: clean.direction.medium.label, productId: clean.direction.brand?.productId ?? b.productId,
              application: b.request.context?.application, campaign: b.request.context?.campaign,
            },
            brandProfileSha256: profileHash, memoryRevision: clean.direction.memory.revision, memoryApplied: clean.direction.memory.applied,
            decisions: clean.direction.decisions.length, holdoutRemoved: clean.removed, sha256: sha256(dirJson), file,
          };
        }
        if (!ex) { r.status = "vorbereitet"; await write(r); continue; }

        r.executor = { name: ex.name, model: ex.model, modelVersion: ex.modelVersion, endpoint: ex.endpoint(materials.length), settings: ex.settings(aspect), seed: ex.seedSupported ? seed : null, seedApplied: ex.seedSupported };
        if (prompt.length > ex.maxPromptChars) { r.status = "fehler"; r.errors.push("Auftrag zu lang für das Modell (" + prompt.length + " Zeichen)."); await write(r); continue; }
        for (let attempt = 1; attempt <= maxAttempts; attempt++) {
          const t0 = Date.now();
          try {
            const res = await ex.generate({ prompt, materials, aspect, seed: ex.seedSupported ? seed : null });
            const cost = res.costUsd ?? (ex.paid ? ex.estimateUsd : 0);
            r.attempts.push({ at: new Date().toISOString(), ok: true, ms: res.ms || Date.now() - t0, costUsd: res.costUsd });
            r.costUsd = (r.costUsd ?? 0) + cost;
            r.costEstimated ||= res.costUsd === null && ex.paid;
            summary.spentUsd += cost;
            const { default: sharp } = await import("sharp");
            const meta = await sharp(res.png).metadata();
            const file = join("ausgaben", runId + ".png");
            await writeFile(join(o.out, file), res.png);
            r.output = { file, sha256: sha256(res.png), width: meta.width ?? 0, height: meta.height ?? 0 };
            r.status = "ok";
            break;
          } catch (e) {
            const msg = (e as Error).message.slice(0, 300);
            // Ein unklarer Ausgang kann trotzdem kosten: konservativ mit der Schätzung buchen.
            const charged = ex.paid ? ex.estimateUsd : 0;
            r.attempts.push({ at: new Date().toISOString(), ok: false, error: msg, ms: Date.now() - t0, costUsd: null });
            r.errors.push(msg);
            r.costUsd = (r.costUsd ?? 0) + charged;
            r.costEstimated ||= ex.paid;
            summary.spentUsd += charged;
            r.status = "fehler";
            const definitive = e instanceof FalFailure;
            const mayRetry = attempt < maxAttempts && !definitive && !(ex.paid && summary.spentUsd + ex.estimateUsd > o.limitUsd!);
            log("  " + c + ": Fehler (Versuch " + attempt + "): " + msg + (mayRetry ? ", wiederhole" : ""));
            if (!mayRetry) break;
          }
        }
        await write(r);
      }
    }
  } finally {
    if (!o.source) await source.close();
  }

  await writeFile(p.run, JSON.stringify({
    schema: BENCHMARK_SCHEMA, startedAt: started, finishedAt: new Date().toISOString(), langvasCommit: commit,
    executor: ex ? { name: ex.name, model: ex.model, modelVersion: ex.modelVersion, paid: ex.paid, estimateUsd: ex.estimateUsd } : null,
    seed: seedBase, maxAttempts, limitUsd: o.limitUsd ?? null, transport: o.transport ?? "memory",
    definitions: o.dir ?? "benchmarks", briefings: briefings.map(b => b.id), summary,
  }, null, 2));
  return summary;
}

export type { BenchBriefing };
