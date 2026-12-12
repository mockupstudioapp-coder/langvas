import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPairs, readKey } from "@/benchmark/blind";
import { loadBriefings, loadManifest, repoRoot } from "@/benchmark/catalog";
import { leaks, READ_ONLY_TOOLS } from "@/benchmark/direction";
import { aspectOf, mockExecutor, type Executor } from "@/benchmark/executors";
import { importResults } from "@/benchmark/importer";
import { promptFor, sharedTask } from "@/benchmark/prompt";
import { buildReport, signTest, simulateRatings, wilson } from "@/benchmark/report";
import { readRuns, runBenchmark } from "@/benchmark/run";
import { FalFailure } from "@/design-space/image-layout/fal";
import { briefingSchema } from "@/direction/schema";
import { reviewBriefing } from "@/direction/briefing";

const fixtures = join(repoRoot, "tests/fixtures/benchmark");
let root: string, home: string, material: string;

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    out.push(...(e.isDirectory() ? await walk(p) : [p]));
  }
  return out;
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "langvas-bench-"));
  home = join(root, "home");
  material = join(root, "material");
  await mkdir(join(home, "kits"), { recursive: true });
  await copyFile(join(repoRoot, "examples/hafenkaffee.essence.json"), join(home, "kits", "hafenkaffee.json"));
  await mkdir(join(material, "hafenkaffee", "zurueckgelegt"), { recursive: true });
  const logo = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#123456" } }).png().toBuffer();
  await writeFile(join(material, "hafenkaffee", "logo.png"), logo);
  await writeFile(join(material, "hafenkaffee", "zurueckgelegt", "winter.png"), await sharp({ create: { width: 40, height: 60, channels: 3, background: "#aa5500" } }).png().toBuffer());
  await writeFile(join(material, "hafenkaffee", "freigabe.json"), JSON.stringify({
    materials: [{ id: "logo", file: "logo.png", kind: "logo" }],
    holdout: [{ id: "winterplakat", file: "winter.png" }],
  }));
});
afterAll(async () => { await rm(root, { recursive: true, force: true }); });

describe("Briefings", () => {
  it("haben je Marke zehn Briefings über fünf Medien, davon mindestens eines unbelegt", async () => {
    const all = await loadBriefings();
    const brands = await loadManifest();
    expect(all).toHaveLength(30);
    for (const brand of ["heukelbach", "pickem", "still-human"]) {
      const own = all.filter(b => b.brandId === brand);
      expect(own, brand).toHaveLength(10);
      const media = new Set(own.map(b => b.medium));
      expect(media.size, brand).toBe(5);
      for (const m of media) expect(own.filter(b => b.medium === m), brand + " " + m).toHaveLength(2);
      expect(own.some(b => b.mediumStatus === "unbelegt"), brand).toBe(true);
      expect(brands.some(b => b.id === brand)).toBe(true);
    }
  });

  it("sind gültige Briefings der öffentlichen Schnittstelle", async () => {
    for (const b of await loadBriefings()) {
      const parsed = briefingSchema.parse({ ...b.request, brandId: b.brandId });
      expect(reviewBriefing(parsed).medium.label.length, b.id).toBeGreaterThan(0);
    }
  });

  it("decken Produktsprachen, Kampagne und Retail ab und kennzeichnen dünne Quellen", async () => {
    const all = await loadBriefings();
    const hb = all.filter(b => b.brandId === "heukelbach");
    expect(new Set(hb.map(b => b.productLanguage)).size).toBeGreaterThanOrEqual(4);
    const pk = all.filter(b => b.brandId === "pickem");
    expect(pk.filter(b => b.track === "kampagne").length).toBeGreaterThanOrEqual(3);
    expect(pk.filter(b => b.track === "retail").length).toBeGreaterThanOrEqual(3);
    for (const b of all.filter(x => x.brandId === "still-human")) expect(b.flags.join(" "), b.id).toContain("Identität unbestätigt");
    const sh = (await loadManifest()).find(b => b.id === "still-human")!;
    expect(sh.liveAllowed).toBe(false);
  });

  it("enthalten kein Markenmaterial im Repository", async () => {
    const files = await walk(join(repoRoot, "benchmarks"));
    expect(files.filter(f => !/\.(json|md)$/.test(f))).toEqual([]);
    expect(await readFile(join(repoRoot, ".gitignore"), "utf8")).toContain(".benchmarks/");
  });
});

describe("Bedingungen", () => {
  it("unterscheiden sich nur durch den Abschnitt mit der Creative Direction", async () => {
    const b = (await loadBriefings())[0];
    const task = sharedTask(b, "Marke", [{ id: "logo", kind: "logo" }]);
    const ohne = promptFor("ohne", task), mit = promptFor("mit", task, "# Richtung");
    expect(ohne).toBe(task);
    expect(mit.startsWith(task)).toBe(true);
    expect(mit.slice(task.length)).toContain("## Creative Direction (Langvas)");
    expect(ohne).not.toMatch(/Langvas|Creative Direction/);
    expect(() => promptFor("mit", task)).toThrow();
  });

  it("erkennt zurückgelegte Referenzen im Text", () => {
    expect(leaks("Vorbild `winterplakat` nutzen", ["winterplakat"])).toEqual(["winterplakat"]);
    expect(leaks("winterplakatserie", ["winterplakat"])).toEqual([]);
  });

  it("wählt ein unterstütztes Seitenverhältnis", async () => {
    const all = await loadBriefings();
    expect(aspectOf(all.find(b => b.id === "pk-03")!)).toBe("9:16");
    expect(aspectOf(all.find(b => b.id === "pk-07")!)).toBe("21:9");
  });
});

describe("Durchlauf mit Testbildern", () => {
  let out: string;
  beforeAll(async () => {
    out = join(root, "lauf");
    await runBenchmark({ out, home, material, executor: mockExecutor(), dir: fixtures, seed: "test" });
  });

  it("protokolliert beide Bedingungen mit Modell, Einstellungen, Seed, Profil- und Gedächtnisstand", async () => {
    const { latest } = await readRuns(out);
    expect(latest).toHaveLength(6);
    for (const r of latest) {
      expect(r.status, r.briefingId + r.condition).toBe("ok");
      expect(r.executor.model).toBe("langvas-testbild");
      expect(r.executor.seed).not.toBeNull();
      expect(r.attempts).toHaveLength(1);
    }
    const pair = latest.filter(r => r.briefingId === "t-01");
    expect(pair[0].executor.settings).toEqual(pair[1].executor.settings);
    expect(pair[0].executor.seed).toBe(pair[1].executor.seed);
    expect(pair[0].materials).toEqual(pair[1].materials);
    expect(pair[0].materials.map(m => m.id)).toEqual(["logo"]);
    expect(pair[0].notes.join(" ")).toContain("„fehlt-lokal“ fehlt lokal");
    const mit = pair.find(r => r.condition === "mit")!;
    expect(mit.direction).toMatchObject({ tool: "get_creative_direction", scope: "marke", mode: "on-brand", memoryRevision: 0 });
    expect(mit.direction!.brandProfileSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(pair.find(r => r.condition === "ohne")!.direction).toBeUndefined();
    const leer = latest.find(r => r.briefingId === "t-03" && r.condition === "mit")!;
    expect(leer.direction).toMatchObject({ scope: "nur-medium", mode: "free" });
  });

  it("hält zurückgelegte Referenzen aus beiden Aufträgen heraus", async () => {
    const { latest } = await readRuns(out);
    for (const r of latest) {
      const prompt = await readFile(join(out, r.prompt.file), "utf8");
      expect(prompt, r.briefingId).not.toContain("winterplakat");
    }
    const removed = latest.flatMap(r => r.direction?.holdoutRemoved ?? []);
    expect(removed).toContain("winterplakat");
    for (const r of latest.filter(x => x.direction)) {
      expect(await readFile(join(out, r.direction!.file), "utf8")).not.toContain("winterplakat");
    }
  });

  it("schreibt nichts ins Markengedächtnis", async () => {
    const files = await walk(home);
    expect(files.map(f => f.slice(home.length))).toEqual(["/kits/hafenkaffee.json"]);
  });

  it("erzeugt neutrale Paare ohne verräterische Namen und mit getrennter Zuordnung", async () => {
    const p = await createPairs({ out, round: "r1", seed: "x", material, dir: fixtures });
    expect(p.pairs).toBe(3);
    const blind = await walk(p.dir);
    const names = blind.map(f => f.slice(p.dir.length));
    for (const n of names) expect(n).toMatch(/^\/(index\.html|bewertung-vorlage\.json|paare\/[a-z0-9]{10}\/[AB]\.png|referenzen\/hafenkaffee\/r\d\.png)$/);
    expect(names.some(n => n.includes("referenzen"))).toBe(true);
    const html = await readFile(join(p.dir, "index.html"), "utf8");
    const { all } = await readRuns(out);
    for (const r of all) expect(html).not.toContain(r.runId);
    expect(html).not.toMatch(/"(mit|ohne)"|t-0\d|Creative Direction/);
    const key = await readKey(out, "r1");
    expect(key.pairs).toHaveLength(3);
    expect(new Set(key.pairs.map(k => k.conditionA))).toEqual(new Set(["mit", "ohne"].filter(c => key.pairs.some(k => k.conditionA === c))));
    for (const k of key.pairs) {
      const [a, b] = await Promise.all(["A", "B"].map(s => sharp(join(p.dir, "paare", k.pairId, s + ".png")).metadata()));
      expect([a.width, a.height]).toEqual([b.width, b.height]);
      expect(a.exif ?? a.xmp ?? a.iptc).toBeUndefined();
    }
  });

  it("wertet nach Marke und Medium aus und zeigt fehlende Ergebnisse", async () => {
    await simulateRatings(out, "r1", 2, "s");
    await writeFile(join(out, "bewertungen", "kaputt.json"), "{}");
    const { report, markdown } = await buildReport(out, "r1", fixtures);
    expect(report.simulated).toBe(true);
    expect(markdown).toContain("SIMULIERTE BEWERTUNGEN");
    expect(markdown).toContain("Testbilder");
    expect(Object.keys(report.byBrand).sort()).toEqual(expect.arrayContaining(["hafenkaffee"]));
    expect(report.overall.ratings).toBeGreaterThan(0);
    expect(report.missing.invalidFiles[0]).toContain("kaputt.json");
    expect(markdown).toContain("zu wenige Paare");
  });
});

describe("Kosten, Fehler und Wiederholungen", () => {
  const paid = (fail: (n: number) => Error | null): Executor & { calls: number } => {
    const base = mockExecutor();
    const ex = { ...base, name: "fal" as const, paid: true, estimateUsd: 0.5, calls: 0,
      async generate(input: Parameters<Executor["generate"]>[0]) {
        ex.calls++;
        const e = fail(ex.calls);
        if (e) throw e;
        return { ...(await base.generate(input)), costUsd: 0.5 };
      } };
    return ex;
  };

  it("verweigert kostenpflichtige Läufe ohne Limit und für gesperrte Marken", async () => {
    await expect(runBenchmark({ out: join(root, "x"), home, executor: paid(() => null), dir: fixtures, only: ["t-01"] })).rejects.toThrow(/Kostenlimit/);
    await expect(runBenchmark({ out: join(root, "x"), home, executor: paid(() => null), dir: fixtures, only: ["t-03"], limitUsd: 5 })).rejects.toThrow(/gesperrt/);
  });

  it("startet kein Paar, das das Limit überschreiten würde", async () => {
    const ex = paid(() => null);
    const s = await runBenchmark({ out: join(root, "budget"), home, material, executor: ex, dir: fixtures, only: ["t-01", "t-02"], limitUsd: 1.2 });
    expect(s.ok).toBe(2);
    expect(s.stoppedByBudget).toHaveLength(1);
    expect(s.spentUsd).toBeCloseTo(1);
    expect(ex.calls).toBe(2);
  });

  it("wiederholt vorübergehende Fehler gleich oft, endgültige nie", async () => {
    const flaky = paid(n => (n === 1 ? Error("HTTP 503") : null));
    await runBenchmark({ out: join(root, "retry"), home, executor: flaky, dir: fixtures, only: ["t-02"], limitUsd: 5, maxAttempts: 2 });
    const { latest } = await readRuns(join(root, "retry"));
    const first = latest.find(r => r.attempts.length === 2)!;
    expect(first.status).toBe("ok");
    expect(first.attempts[0]).toMatchObject({ ok: false, error: "HTTP 503" });
    expect(first.costEstimated).toBe(true);

    const broken = paid(() => new FalFailure("422 abgelehnt"));
    await runBenchmark({ out: join(root, "final"), home, executor: broken, dir: fixtures, only: ["t-02"], limitUsd: 5, maxAttempts: 3 });
    const res = await readRuns(join(root, "final"));
    for (const r of res.latest) { expect(r.status).toBe("fehler"); expect(r.attempts).toHaveLength(1); }
  });
});

describe("Import echter Ergebnisse", () => {
  it("übernimmt Bilder, meldet fehlende und erzeugt Paare nur aus vollständigen", async () => {
    const out = join(root, "extern");
    const s = await runBenchmark({ out, home, material, executor: null, dir: fixtures });
    expect(s.prepared).toBe(6);
    const src = join(root, "quelle");
    const png = await sharp({ create: { width: 300, height: 400, channels: 3, background: "#ffffff" } }).withMetadata().jpeg().toBuffer();
    for (const [id, conds] of [["t-01", ["ohne", "mit"]], ["t-02", ["ohne"]]] as const) {
      await mkdir(join(src, id), { recursive: true });
      for (const c of conds) await writeFile(join(src, id, c + ".jpg"), png);
    }
    await writeFile(join(src, "meta.json"), JSON.stringify({ executor: { name: "agent", model: "beispielmodell-1" }, runs: { "t-01": { mit: { costUsd: 0.1 } } } }));
    const r = await importResults(out, src);
    expect(r.imported).toBe(3);
    expect(r.missing.sort()).toEqual(["t-02|mit", "t-03|mit", "t-03|ohne"]);
    const p = await createPairs({ out, round: "r1", seed: "y", dir: fixtures });
    expect(p.pairs).toBe(1);
    expect(p.incomplete).toEqual(["t-02"]);
    const { latest } = await readRuns(out);
    expect(latest.find(x => x.briefingId === "t-01" && x.condition === "mit")!.executor.model).toBe("beispielmodell-1");
  });
});

describe("Statistik", () => {
  it("rechnet Wilson-Intervall und Vorzeichentest", () => {
    const [lo, hi] = wilson(8, 10);
    expect(lo).toBeCloseTo(0.49, 2);
    expect(hi).toBeCloseTo(0.943, 2);
    expect(signTest(8, 10)).toBeCloseTo(0.109, 3);
    expect(signTest(5, 10)).toBe(1);
    expect(signTest(0, 0)).toBe(1);
  });
});

describe("Schnittstelle", () => {
  it("ruft nur get_creative_direction auf", async () => {
    expect(READ_ONLY_TOOLS).toEqual(["get_creative_direction"]);
    const files = (await walk(join(repoRoot, "src/benchmark"))).filter(f => f.endsWith(".ts"));
    const calls = (await Promise.all(files.map(f => readFile(f, "utf8")))).flatMap(code => code.match(/callTool\(\{ name: [^,]+/g) ?? []);
    expect(calls).toEqual(["callTool({ name: READ_ONLY_TOOLS[0]"]);
  });
});
