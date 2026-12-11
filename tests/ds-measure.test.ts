import { createServer, type Server } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { aggregate, cleanFamily, measureShapes } from "@/design-system/extract/aggregate";
import { shortAddress } from "@/design-system/extract/essence";
import { measureSite } from "@/design-system/extract/measure";
import { candidates, currentSelections, saveSelections } from "@/design-system/extract/exemplars";
import { answer, explain, newRun, rebuild, runStep, undoCorrection, type DsRun } from "@/design-system/extract/run";
import type { LlmProvider } from "@/pipeline/providers";
import type { SiteMeasure } from "@/design-system/extract/types";
import { createMemoryStore } from "@/storage/store";
import { essenceToKit, substituteFont } from "@/design-system/extract/to-kit";
import { ensureDsKit, publishDs } from "@/design-system/extract/kit-store";
import { newDrive, ratedCount } from "@/design-system/extract/drive";
import { rateDraft, undoRating } from "@/design-system/extract/drive-server";
import { getBrandKit } from "@/design-system/kits";

/**
 * Misst eine erfundene Marke („Kiosk am Eck“, tests/fixtures/ds-site) im echten
 * Headless Chrome. Läuft nur, wenn ein Chrome da ist (CHROME_PATH oder Standardpfad).
 */

const chrome = process.env.CHROME_PATH ?? ["/opt/pw-browsers/chromium-1243/chrome-linux64/chrome", "/usr/bin/chromium", "/usr/bin/google-chrome"].find((p) => require("node:fs").existsSync(p));
const dir = path.join(import.meta.dirname, "fixtures/ds-site");
let server: Server;
let base = "";
let measure: SiteMeasure;

beforeAll(async () => {
  if (!chrome) return;
  process.env.CHROME_PATH = chrome;
  process.env.LANGVAS_ALLOW_LOCAL = "1";
  const photo = (r: number, g: number, b: number) =>
    sharp({ create: { width: 800, height: 600, channels: 3, background: { r, g, b } } }).composite([{ input: Buffer.from(`<svg width="800" height="600"><circle cx="400" cy="300" r="180" fill="rgb(${255 - r},${255 - g},${255 - b})"/></svg>`) }]).jpeg().toBuffer();
  const files: Record<string, Buffer> = { "/foto1.jpg": await photo(180, 120, 60), "/foto2.jpg": await photo(60, 90, 120) };
  server = createServer(async (req, res) => {
    const p = (req.url ?? "/").split("?")[0];
    if (files[p]) return res.writeHead(200, { "content-type": "image/jpeg" }).end(files[p]);
    if (p.startsWith("/fonts/")) {
      try {
        return res.writeHead(200, { "content-type": "font/woff2" }).end(await readFile(path.join(import.meta.dirname, "../public", p)));
      } catch {
        return res.writeHead(404).end();
      }
    }
    try {
      const html = await readFile(path.join(dir, p === "/" ? "index.html" : p.slice(1)));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(html);
    } catch {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", () => r()));
  const addr = server.address();
  base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}/`;
  measure = await measureSite(base, createMemoryStore(), "ds-test");
}, 90_000);

afterAll(() => server?.close());

describe.skipIf(!chrome)("Website messen (Kiosk am Eck)", () => {
  it("findet Bilder, Logo, Bildschirmfoto und die Über-uns-Seite", () => {
    expect(measure.screenshot).toBe("/api/assets/ds-test-shot.jpg");
    expect(measure.images.length).toBe(2);
    expect(measure.logos.length).toBeGreaterThanOrEqual(1);
    expect(measure.logos[0].kind).toBe("svg");
    expect(measure.aboutPages[0]?.text).toContain("Wohnzimmer des Viertels");
  });

  it("schneidet Ausschnitte um Farben und Buttons aus (für die Entscheidungskarten)", () => {
    const crops = measure.crops ?? [];
    if (process.env.DS_PRINT) console.log(JSON.stringify({ crops, spots: measure.raw.spots }));
    expect(crops.some((c) => c.hex === "#F5C400" && c.kind === "bg")).toBe(true);
    expect(crops.some((c) => c.kind === "button" && c.hex === "#1A1A1A")).toBe(true);
    expect(crops.every((c) => c.src.startsWith("/api/assets/ds-test-spot-") && c.w <= 640)).toBe(true);
  });

  it("misst Palette mit Rollen, Schriften und Titelbau", () => {
    const b = aggregate(measure);
    if (process.env.DS_PRINT) console.log(JSON.stringify(b, null, 1));
    expect(b.name).toBe("Kiosk am Eck");
    const yellow = b.colors.find((c) => c.hex === "#F5C400");
    const ink = b.colors.find((c) => c.hex === "#1A1A1A");
    expect(yellow?.surface).toBeGreaterThan(0.1);
    expect(ink?.roles).toContain("Buttons");
    expect(ink?.text).toBeGreaterThan(0.3);
    expect(b.colors.find((c) => c.hex === "#FFFFFF")?.roles).toContain("Seitenhintergrund");
    expect(b.fonts.find((f) => f.role === "Überschriften")?.family).toBe("Georgia");
    expect(b.fonts.find((f) => f.role === "Fließtext")?.family).toBe("Arial");
    expect(b.title?.case).toBe("upper");
    expect(b.title?.leading).toBe("tight");
    expect(b.title?.accentSample?.text).toBe("UM DIE ECKE.");
    expect(b.button?.radius).toBe("999px");
    // Text auf Gelb ist eine echte Kombination
    expect(b.pairings.some((p) => p.bg === yellow?.id && p.fg === ink?.id)).toBe(true);
  });

  it("nimmt die Schrift, die wirklich lädt, wenn der erste Name nur ein Alias ist", () => {
    expect(Object.keys(measure.raw.fonts).some((k) => k.startsWith("Kiosk Stempel Bold|"))).toBe(true);
    expect(Object.keys(measure.raw.fonts).some((k) => k.startsWith("kae-stempel|"))).toBe(false);
    expect(measure.raw.fontAlias?.["Kiosk Stempel Bold"]).toBe("kae-stempel");
  });

  it("klickt den Cookie-Banner weg und blendet übrige Overlays aus", () => {
    expect(Object.keys(measure.raw.textColor)).not.toContain("#123456");
    expect(Object.keys(measure.raw.textColor)).not.toContain("#654321");
    expect(measure.notes.some((n) => /Overlay/.test(n))).toBe(true);
  });

  it("macht aus Alias und Schnitt im Namen eine saubere Familie (wie pk-recoleta bei Pick'em)", () => {
    const m = structuredClone(measure);
    m.raw.fonts = { "Recoleta Bold|700|h": 1200, "Recoleta Bold|700|b": 80, "Inter|500|b": 1600, "Inter|600|b": 3700 };
    m.raw.fontFaces = ["Inter 500", "Inter 600", "recoleta normal", "Recoleta Bold normal"];
    m.raw.fontAlias = { "Recoleta Bold": "pk-recoleta" };
    m.raw.heads = m.raw.heads.map((h) => ({ ...h, family: "Recoleta Bold", weight: 400 }));
    const b = aggregate(m);
    const head = b.fonts.find((f) => f.role === "Überschriften");
    expect(head).toMatchObject({ family: "Recoleta", loaded: true, alias: "pk-recoleta", css: "Recoleta Bold", weights: [700] });
    expect(b.fonts.find((f) => f.role === "Fließtext")?.family).toBe("Inter");
    expect(b.title?.family).toBe("Recoleta");
    expect(b.title?.weight).toBe(700);
  });

  it("behält eine Leseschrift neben der Hausschrift und bestimmt Fließtext über Absätze (wie bei Heukelbach)", () => {
    const m = structuredClone(measure);
    m.raw.fonts = { "Outfit|800|h": 900, "Outfit|500|b": 2400, "Wix Madefor Text|400|p": 256, "Wix Madefor Text|400|b": 256 };
    m.raw.fontFaces = ["Outfit 500", "Outfit 800", "Wix Madefor Text 400"];
    m.raw.fontAlias = {};
    m.raw.heads = m.raw.heads.map((h) => ({ ...h, family: "Outfit", weight: 800 }));
    const b = aggregate(m);
    expect(b.fonts.find((f) => f.role === "Überschriften")?.family).toBe("Outfit");
    expect(b.fonts.find((f) => f.role === "Fließtext")?.family).toBe("Wix Madefor Text");
  });
});

/** Vorgegebene Modellantworten: prüft Zitat-Prüfung, Karten und Antworten ohne echte Modelle. */
const fakeLlm: LlmProvider = {
  name: "fake",
  async json(call) {
    if (call.schemaName === "brand_look")
      return call.schema.parse({
        logo: { index: 0, description: "Gelbes Quadrat mit KIOSK" },
        colorNames: [{ hex: "#F5C400", name: "Kioskgelb" }, { hex: "#1A1A1A", name: "Tinte" }],
        imageWorlds: [{ name: "Tresen-Alltag", kind: "photo", weight: "mostly", look: "nah, warm, ungestellt", when: ["Social", "Website"], never: ["Stockfotos"], prompt: "candid photo at a small kiosk counter, warm light", images: [0, 1] }],
        elements: [{ name: "Pille", kind: "shape", description: "runde Buttons", weight: "mostly" }],
        title: { size: "riesig, füllt die halbe Fläche", decoration: "never", accentHow: "Schlusswort auf schwarzem Balken", accentWeight: "sometimes", wording: "kurz, drei Wörter" },
      });
    return call.schema.parse({
      stance: { statement: "Der Kiosk ist das Wohnzimmer des Viertels.", meaning: "a kiosk as the living room of the neighbourhood", quote: "Er ist das Wohnzimmer des Viertels.", source: "Über uns", feels: ["nah"], neverFeels: ["schick"], confidence: "high" },
      principles: [
        { name: "Ehrlich statt schick", visibleAs: ["Kioskgelb als große Fläche", "Systemschriften ohne Schnickschnack"], why: "Ehrliche Preise, gute Ware.", quote: "ehrliche Preise, gute Ware, kein Schnickschnack", weight: "mostly", confidence: "high" },
        { name: "Laute Titel", visibleAs: ["Versalien, 72px"], why: "Man soll es von der Straße sehen.", quote: "erfundenes Zitat, das nirgends steht", weight: "mostly", confidence: "medium" },
      ],
      voice: { address: "du", tone: ["herzlich", "direkt"], toneNot: ["steif"], houseMove: "kurze Sätze", signoff: "", sample: "Wir duzen alle, die das mögen" },
      pairingsNever: [{ background: "#FFFFFF", foreground: "#F5C400", why: "Gelb auf Weiß ist unlesbar" }],
      questions: [],
      notCovered: [],
      funFact: "Kioskgelb deckt ein Drittel der Fläche.",
    });
  },
};

describe.skipIf(!chrome)("Einlese-Lauf (Schritte, Karten, Modell)", () => {
  it("läuft durch, prüft Zitate und baut ein gültiges Marken-Modell", async () => {
    const store = createMemoryStore();
    let run: DsRun = newRun("ds-kiosk", base, []);
    run = { ...run, measure, steps: { ...run.steps, measure: { status: "done" } }, brand: aggregate(measure) };
    for (const step of ["look", "texts", "decide"] as const) {
      run = await runStep(run, step, store, { llm: fakeLlm });
      expect(run.steps[step].status, run.steps[step].error).toBe("done");
    }
    expect(run.checks).toEqual({ stance: true, principles: [true, false] });
    expect(run.questions[0].kind).toBe("stance");
    expect(run.questions[0].recommended).toBe("yes");
    expect(run.essenceErrors).toEqual([]);
    const e = run.essence!;
    expect(e.stance?.origin.method).toBe("read");
    expect(e.principles[1].origin.method).toBe("inferred");
    expect(e.fixed.colors.find((c) => c.hex === "#F5C400")?.name).toBe("Kioskgelb");
    expect(e.title.setting.case).toBe("upper");
    expect(e.color.pairings.some((p) => p.weight === "never" && p.foreground === "cf5c400" && p.background === "cffffff")).toBe(true);
    // Antwort „ohne Haltung“ nimmt die Haltung raus
    const without = answer(run, "stance", "none");
    expect(without.essence?.stance).toBeNull();
    const confirmed = answer(run, "stance", "yes");
    expect(confirmed.essence?.stance?.origin.method).toBe("confirmed");
  });

  it("übernimmt eigene Erklärungen: saisonale Farbe, Schriftname, Markenname, Rückfrage, Rückgängig", async () => {
    const store = createMemoryStore();
    let run: DsRun = newRun("ds-korr", base, []);
    run = { ...run, measure, steps: { ...run.steps, measure: { status: "done" } }, brand: aggregate(measure) };
    for (const step of ["look", "texts", "decide"] as const) run = await runStep(run, step, store, { llm: fakeLlm });
    // Erklärung → Änderung, wie sie das Modell liefern würde
    const reply = (patch: object): LlmProvider => ({ name: "fake", json: async () => ({ understood: true, question: null, action: "change", name: null, weight: null, context: null, text: null, learned: "x", ...patch }) as never });
    const yellow = run.essence!.fixed.colors.find((c) => c.hex === "#F5C400")!.id;
    let out = await explain(run, { target: { kind: "color", id: yellow }, text: "Das Gelb nutzen wir nur im Sommer." }, { llm: reply({ weight: "rarely", context: "nur im Sommer", learned: "Kioskgelb nur im Sommer, sonst selten." }) });
    const use = out.run.essence!.color.uses.find((u) => u.color === yellow)!;
    expect(use.context).toBe("nur im Sommer");
    expect(use.uses.every((u) => u.weight === "rarely")).toBe(true);
    expect(use.origin.method).toBe("confirmed");
    expect(out.run.essence!.notes.at(-1)?.text).toBe("Kioskgelb nur im Sommer, sonst selten.");
    // Schrift umbenennen: auch der Titelbau zieht nach
    const head = out.run.essence!.fixed.fonts.find((f) => f.role === "Überschriften")!;
    out = await explain(out.run, { target: { kind: "font", id: head.id! }, text: "Heißt bei uns Kiosk Serif." }, { llm: reply({ name: "Kiosk Serif" }) });
    expect(out.run.essence!.fixed.fonts.find((f) => f.id === head.id)?.family).toBe("Kiosk Serif");
    expect(out.run.essence!.title.font.family).toBe("Kiosk Serif");
    // Markenname
    out = await explain(out.run, { target: { kind: "name" }, text: "Wir schreiben uns KIOSK am Eck." }, { llm: reply({ name: "KIOSK am Eck" }) });
    expect(out.run.essence!.name).toBe("KIOSK am Eck");
    // Rückfrage ändert nichts
    const asked = await explain(out.run, { target: { kind: "voice" }, text: "anders" }, { llm: reply({ understood: false, question: "Was genau klingt anders?" }) });
    expect(asked.question).toBe("Was genau klingt anders?");
    expect(asked.correction).toBeNull();
    expect(asked.run.corrections?.length).toBe(3);
    // Rückgängig stellt den gemessenen Stand wieder her
    const undone = undoCorrection(out.run, out.run.corrections![0].id);
    expect(undone.essence!.color.uses.find((u) => u.color === yellow)!.context).toBeUndefined();
    // Entscheidungskarte mit eigener Erklärung beantworten
    const q = run.questions[0];
    const viaQ = await explain(run, { target: { kind: "question", id: q.id }, text: "Keins davon, wir sind einfach der Kiosk." }, { llm: reply({ learned: "Der Kiosk will einfach Kiosk sein." }) });
    expect(viaQ.run.questions[0].answer).toBe("explained");
    expect(viaQ.run.essenceErrors).toEqual([]);
    // „Weiß ich nicht“ legt nichts fest
    const dunno = await explain(run, { target: { kind: "question", id: q.id }, text: "Ich bräuchte ein Bild. Ich weiß es gerade nicht auswendig." });
    expect(dunno.unsure).toBe(true);
    expect(dunno.correction).toBeNull();
    expect(dunno.run.questions[0].answer).toBeNull();
    // Eine Erklärung zur Schrift beantwortet auch eine offene Karte, die nach derselben Schrift fragt
    const withQ: DsRun = structuredClone(run);
    const fam = withQ.essence!.fixed.fonts.find((f) => f.role === "Überschriften")!;
    withQ.questions.push({ id: "open-9", kind: "open", title: `Wird ${fam.family} künftig geladen?`, sub: "", options: [{ id: "o0", label: "Ja", detail: "" }, { id: "o1", label: "Nein", detail: "" }], recommended: "o0", evidence: [], answer: null });
    const byFont = await explain(withQ, { target: { kind: "font", id: fam.id! }, text: "Heißt bei uns Kiosk Serif." }, { llm: reply({ name: "Kiosk Serif" }) });
    expect(byFont.run.questions.find((x) => x.id === "open-9")?.answer).toBe("explained");
    expect(byFont.correction?.alsoAnswers).toContain("open-9");
    expect(undoCorrection(byFont.run, byFont.correction!.id).questions.find((x) => x.id === "open-9")?.answer).toBeNull();
  });

  it("Testbetrieb ohne Modelle liefert trotzdem ein gültiges Modell", async () => {
    const store = createMemoryStore();
    let run: DsRun = newRun("ds-mock", base, []);
    run = { ...run, measure, steps: { ...run.steps, measure: { status: "done" } }, brand: aggregate(measure) };
    const key = process.env.FAL_KEY;
    delete process.env.FAL_KEY;
    for (const step of ["look", "texts", "decide"] as const) run = await runStep(run, step, store);
    if (key) process.env.FAL_KEY = key;
    expect(run.essenceErrors).toEqual([]);
    expect(run.essence?.fixed.colors.length).toBeGreaterThanOrEqual(3);
  });

  it("übernimmt nur bestätigte Bilder des Laufs und behält die Auswahl bei Korrekturen", async () => {
    const store = createMemoryStore();
    let run = newRun("ds-kiosk-choices", base, []);
    run = { ...run, measure, steps: { ...run.steps, measure: { status: "done" } }, brand: aggregate(measure) };
    for (const step of ["look", "texts", "decide"] as const) run = await runStep(run, step, store, { llm: fakeLlm });
    const [image] = candidates(run);
    const item = { id: image.id, focus: ["color"], why: "Nur der Akzent", medium: "any", scope: "" };
    expect(essenceToKit(run.essence!, run.id).examples).toEqual([]);
    expect(() => saveSelections(run, [{ ...item, id: "fremd.png" }])).toThrow();
    expect(() => saveSelections(run, [{ ...item, why: " " }])).toThrow();
    expect(() => saveSelections(run, [{ ...item, focus: [] }])).toThrow();
    expect(() => saveSelections(run, [item, item])).toThrow();
    const next = saveSelections(run, [{ ...item, src: "/api/assets/anderes.jpg" }]);
    rebuild(next);
    expect(currentSelections(next)).toEqual([item]);
    await store.putProbe(run.id, "exemplars", next);
    await ensureDsKit(run.id, store);
    expect(getBrandKit(run.id).examples).toEqual([expect.objectContaining({ src: image.src, why: item.why, focus: item.focus })]);
    expect(saveSelections(next, []).essence?.exemplars).toEqual([]);
  });

  it("Brücke: Modell wird Brand Kit, landet in der Liste und gilt im Generator", async () => {
    const store = createMemoryStore();
    let run: DsRun = newRun("ds-kiosk-kit", base, []);
    run = { ...run, measure, steps: { ...run.steps, measure: { status: "done" } }, brand: aggregate(measure) };
    for (const step of ["look", "texts", "decide"] as const) run = await runStep(run, step, store, { llm: fakeLlm });
    const kit = essenceToKit(run.essence!, run.id);
    expect(kit.id).toBe("ds-kiosk-kit");
    expect(Object.values(kit.colors)).toContain("#F5C400");
    expect(kit.isDesignSystem).toBe(true);
    // weiß auf gelb „nie“ darf nicht als erlaubtes Paar ankommen
    const yellowKey = Object.entries(kit.colors).find(([, v]) => v === "#F5C400")![0];
    const whiteKey = Object.entries(kit.colors).find(([, v]) => v === "#FFFFFF")?.[0];
    if (whiteKey) expect(kit.pairings.find((p) => p.background === whiteKey)?.foreground ?? []).not.toContain(yellowKey);
    expect(kit.essence).toMatch(/Farben/);
    await store.putProbe(run.id, "ds", run);
    expect(await ensureDsKit(run.id, store)).toBe(true);
    expect(getBrandKit(run.id).name).toBe(kit.name);
    const entries = await publishDs(run, store);
    expect(entries[0]).toMatchObject({ id: run.id, name: kit.name });
    const again = await publishDs({ ...run, id: "ds-kiosk-kit2" }, store);
    expect(again.map((e) => e.id)).toEqual(["ds-kiosk-kit2"]);
    expect(await ensureDsKit("ds-gibtsnicht", store)).toBe(false);
  });

  it("Probefahrt: Passt merkt nichts, Nachschärfen wird Erklärung im Modell, Rückgängig nimmt sie raus", async () => {
    const store = createMemoryStore();
    let run: DsRun = newRun("ds-kiosk-drive", base, []);
    run = { ...run, measure, steps: { ...run.steps, measure: { status: "done" } }, brand: aggregate(measure) };
    for (const step of ["look", "texts", "decide"] as const) run = await runStep(run, step, store, { llm: fakeLlm });
    run = { ...run, drive: newDrive(run.essence!) };
    expect(run.drive!.briefings).toHaveLength(3);
    expect(run.drive!.briefings[0].text).toContain(run.essence!.name);
    const key = process.env.FAL_KEY;
    delete process.env.FAL_KEY;
    try {
      run = await rateDraft(run, { briefingId: "event", verdict: "fits", reasons: [] });
      expect(run.corrections ?? []).toHaveLength(0);
      const before = run.essence!.notes.length;
      run = await rateDraft(run, { briefingId: "product", verdict: "sharpen", reasons: ["title", "colors"], text: "Der Titel ist bei uns immer riesig." });
      const r = run.drive!.ratings.product;
      expect(r.correctionIds.length).toBeGreaterThanOrEqual(1);
      expect(run.corrections!.map((c) => c.id)).toEqual(expect.arrayContaining(r.correctionIds));
      expect(run.essence!.notes.length).toBeGreaterThan(before);
      expect(ratedCount(run.drive!)).toBe(2);
      run = undoRating(run, "product");
      expect(run.drive!.ratings.product).toBeUndefined();
      expect(run.corrections ?? []).toHaveLength(0);
      expect(run.essence!.notes.length).toBe(before);
    } finally {
      if (key) process.env.FAL_KEY = key;
    }
  });
});

describe("Schriftnamen säubern", () => {
  it("trennt den Schnitt vom Familiennamen", () => {
    expect(cleanFamily("Recoleta Bold")).toEqual({ family: "Recoleta", weight: 700 });
    expect(cleanFamily("Inter SemiBold")).toEqual({ family: "Inter", weight: 600 });
    expect(cleanFamily("Avenir Next Demi Bold")).toEqual({ family: "Avenir Next", weight: 600 });
    expect(cleanFamily("Playfair Display Black")).toEqual({ family: "Playfair Display", weight: 900 });
    expect(cleanFamily("Inter")).toEqual({ family: "Inter", weight: null });
    expect(cleanFamily("Recoletaalt")).toEqual({ family: "Recoletaalt", weight: null });
    expect(cleanFamily("pk-recoleta")).toEqual({ family: "pk-recoleta", weight: null });
  });
});

describe("Anrede kurz halten", () => {
  it("macht aus einem Satz ein Wort", () => {
    expect(shortAddress("du")).toBe("du");
    expect(shortAddress("Wir sprechen die Kundschaft direkt an, meist im Imperativ („Pop one in“); Englisch, informelles „you/we“.")).toBe("you");
    expect(shortAddress("Wir duzen alle Kundinnen und Kunden")).toBe("du");
    expect(shortAddress("Förmlich, mit Sie und Nachnamen")).toBe("Sie");
    expect(shortAddress("Mal so, mal so je nach Kanal")).toBe("gemischt");
  });
});

describe("Ersatzschrift", () => {
  it("nimmt geladene Schriften direkt und ersetzt fehlende passend", () => {
    expect(substituteFont("Inter", "body")).toMatchObject({ family: "Inter", substitute: false });
    expect(substituteFont("Recoleta", "display")).toMatchObject({ family: "Fraunces", substitute: true });
    expect(substituteFont("Avenir Next", "display")).toMatchObject({ family: "Inter Display", substitute: true });
    expect(substituteFont("Avenir Next", "body")).toMatchObject({ family: "Inter", substitute: true });
  });
});

describe("Formen messen", () => {
  it("erkennt eckig, rund und eine einzelne große Ecke", () => {
    const shapes = measureShapes({ "0 0 0 0|400": 500_000, "0 0 0 120|300": 300_000, "8 8 8 8|200": 100_000, "24 24 24 24|48": 2_000 });
    expect(shapes[0]).toMatchObject({ kind: "eckig" });
    expect(shapes.find((s) => s.kind === "eine Ecke anders")?.sample).toMatch(/^0\/0\/0\/120/);
    expect(shapes.some((s) => s.kind === "leicht gerundet")).toBe(true);
    expect(measureShapes({})).toEqual([]);
  });
});
