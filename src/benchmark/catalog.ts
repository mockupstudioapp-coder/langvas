import { createHash, randomBytes } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { brandManifest, briefingFile, localBrandFiles, type BenchBriefing, type BrandEntry, type LocalBrandFiles } from "./schema";

export const repoRoot = resolve(import.meta.dirname, "../..");
export const sha256 = (data: string | Buffer) => createHash("sha256").update(data).digest("hex");

/** Deterministischer Zufall aus einem Startwert (mulberry32). */
export function rng(seed: string) {
  let h = parseInt(sha256(seed).slice(0, 8), 16) >>> 0;
  return () => {
    h = (h + 0x6d2b79f5) >>> 0;
    let t = h;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle<T>(items: T[], random: () => number) {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Neutrale IDs ohne Bezug zu Briefing, Marke oder Bedingung. */
export const neutralId = (random?: () => number) => random
  ? Array.from({ length: 10 }, () => "abcdefghijkmnpqrstuvwxyz23456789"[Math.floor(random() * 32)]).join("")
  : randomBytes(8).toString("hex").slice(0, 10);

export async function loadManifest(dir = join(repoRoot, "benchmarks")) {
  return brandManifest.parse(JSON.parse(await readFile(join(dir, "brands.json"), "utf8"))).brands;
}

export async function loadBriefings(dir = join(repoRoot, "benchmarks")) {
  const files = (await readdir(join(dir, "briefings"))).filter(f => f.endsWith(".json")).sort();
  const out: (BenchBriefing & { brandId: string })[] = [];
  const seen = new Set<string>();
  for (const f of files) {
    const parsed = briefingFile.parse(JSON.parse(await readFile(join(dir, "briefings", f), "utf8")));
    for (const b of parsed.briefings) {
      if (seen.has(b.id)) throw Error("Doppelte Briefing-ID " + b.id);
      seen.add(b.id);
      out.push({ ...b, brandId: parsed.brand });
    }
  }
  return out;
}

export interface LocalBrand {
  files: LocalBrandFiles;
  dir: string | null;
  /** Inhalte der Materialien, nur gelesen, wenn ein Briefing sie anfordert. */
  read(id: string): Promise<{ id: string; bytes: Buffer; file: string; kind: string; sha256: string } | null>;
  holdoutHashes(): Promise<Set<string>>;
}

/** Lokale, nicht versionierte Materialien einer Marke. Fehlt der Ordner, gibt es nichts. */
export async function loadLocalBrand(root: string | undefined, brandId: string): Promise<LocalBrand> {
  const dir = root ? join(resolve(root), brandId) : null;
  let files: LocalBrandFiles = { materials: [], holdout: [] };
  if (dir) {
    try {
      files = localBrandFiles.parse(JSON.parse(await readFile(join(dir, "freigabe.json"), "utf8")));
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw Error("freigabe.json von " + brandId + " ist ungültig: " + (e as Error).message);
    }
  }
  return {
    files, dir,
    async read(id) {
      const m = files.materials.find(x => x.id === id);
      if (!m || !dir) return null;
      const bytes = await readFile(join(dir, m.file)).catch(() => null);
      return bytes ? { id, bytes, file: m.file, kind: m.kind, sha256: sha256(bytes) } : null;
    },
    async holdoutHashes() {
      const out = new Set<string>();
      if (!dir) return out;
      for (const h of files.holdout) {
        if (!h.file) continue;
        const bytes = await readFile(join(dir, "zurueckgelegt", h.file)).catch(() => null);
        if (bytes) out.add(sha256(bytes));
      }
      return out;
    },
  };
}

export function brandOf(brands: BrandEntry[], id: string) {
  const b = brands.find(x => x.id === id);
  if (!b) throw Error("Marke " + id + " fehlt in benchmarks/brands.json");
  return b;
}
