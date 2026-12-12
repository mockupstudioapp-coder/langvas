import { mkdir, readdir, readFile, writeFile, appendFile } from "node:fs/promises";
import { join } from "node:path";
import sharp from "sharp";
import { z } from "zod";
import { neutralId, sha256 } from "./catalog";
import { paths, readRuns } from "./run";
import { conditions, type RunRecord } from "./schema";

/**
 * Import echter Ergebnisse aus einer externen Ausführung (Agent mit Figma, Bildmodell, Designer).
 * Erwartet: <quelle>/meta.json und je Briefing <quelle>/<briefing-id>/ohne.png und mit.png
 * (auch .jpg/.webp). Die Aufträge dazu erzeugt `benchmark vorbereiten`.
 */
const cost = z.number().min(0).max(1000).nullable().optional();
export const importMeta = z.strictObject({
  executor: z.strictObject({
    name: z.string().min(1).max(60), model: z.string().min(1).max(120), modelVersion: z.string().max(120).nullable().default(null),
    settings: z.record(z.string(), z.unknown()).default({}), seed: z.number().int().nullable().default(null),
  }).describe("Ein Modell und eine Einstellung für beide Bedingungen."),
  runs: z.record(z.string(), z.strictObject({
    ohne: z.strictObject({ costUsd: cost, attempts: z.number().int().min(1).max(20).optional(), errors: z.array(z.string().max(300)).default([]) }).optional(),
    mit: z.strictObject({ costUsd: cost, attempts: z.number().int().min(1).max(20).optional(), errors: z.array(z.string().max(300)).default([]) }).optional(),
  })).default({}),
});

const exts = [".png", ".jpg", ".jpeg", ".webp"];

export async function importResults(out: string, source: string) {
  const meta = importMeta.parse(JSON.parse(await readFile(join(source, "meta.json"), "utf8")));
  const { latest } = await readRuns(out);
  const prepared = new Map(latest.filter(r => r.status === "vorbereitet" || r.status === "ok").map(r => [r.briefingId + "|" + r.condition, r]));
  const p = paths(out);
  await mkdir(p.outputs, { recursive: true });
  const report = { imported: 0, missing: [] as string[], unknown: [] as string[] };
  const dirs = (await readdir(source, { withFileTypes: true })).filter(d => d.isDirectory()).map(d => d.name);
  for (const dir of dirs) if (!prepared.has(dir + "|ohne")) report.unknown.push(dir);

  for (const [key, prep] of prepared) {
    const [briefingId, condition] = key.split("|") as [string, (typeof conditions)[number]];
    const files = await readdir(join(source, briefingId)).catch(() => [] as string[]);
    const file = files.find(f => exts.some(e => f.toLowerCase() === condition + e));
    const info = meta.runs[briefingId]?.[condition];
    const r: RunRecord = {
      ...prep, runId: neutralId(), status: "fehler", output: undefined, attempts: [], errors: [...(info?.errors ?? [])],
      executor: { ...meta.executor, endpoint: null, seedApplied: meta.executor.seed !== null },
      costUsd: info?.costUsd ?? null, costEstimated: false, startedAt: new Date().toISOString(),
      notes: [...prep.notes, "Importiert aus externer Ausführung."],
    };
    if (!file) {
      r.errors.push("Kein Ergebnis geliefert.");
      report.missing.push(key);
    } else {
      // Neu kodieren entfernt Metadaten des Quellprogramms.
      const png = await sharp(await readFile(join(source, briefingId, file))).png().toBuffer();
      const m = await sharp(png).metadata();
      const name = join("ausgaben", r.runId + ".png");
      await writeFile(join(out, name), png);
      r.output = { file: name, sha256: sha256(png), width: m.width ?? 0, height: m.height ?? 0 };
      r.status = "ok";
      r.attempts = Array.from({ length: info?.attempts ?? 1 }, (_, i) => ({ at: r.startedAt, ok: i === (info?.attempts ?? 1) - 1, ms: 0, costUsd: null }));
      report.imported++;
    }
    await appendFile(p.log, JSON.stringify(r) + "\n");
  }
  return report;
}
