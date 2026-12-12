import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateRawSync } from "node:zlib";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkEssence } from "@/contract/brand-essence";
import { colorMentions, paletteFromPixels, readFont, readIdml, readPptx, readTokens, readZip, svgColors } from "@/understanding/adapters";
import { compileEssence } from "@/understanding/compile";
import { brandContext } from "@/understanding/context";
import { ingestLocal } from "@/understanding/ingest";
import { localUnderstandingJournal, Understanding } from "@/understanding/store";

// ---------- Synthetic files, built in memory so no brand material is needed ----------

function zip(entries: Record<string, string>) {
  const locals: Buffer[] = [], central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(entries)) {
    const raw = Buffer.from(text, "utf8"), data = deflateRawSync(raw), n = Buffer.from(name, "utf8");
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18); local.writeUInt32LE(raw.length, 22); local.writeUInt16LE(n.length, 26);
    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(8, 10);
    dir.writeUInt32LE(data.length, 20); dir.writeUInt32LE(raw.length, 24); dir.writeUInt16LE(n.length, 28); dir.writeUInt32LE(offset, 42);
    locals.push(local, n, data); central.push(dir, n);
    offset += 30 + n.length + data.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(central.length / 2, 8); end.writeUInt16LE(central.length / 2, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

function ttf(names: Record<number, string>, weight: number) {
  const strs = Object.entries(names).map(([id, s]) => {
    const b = Buffer.from(s, "utf16le");
    for (let i = 0; i < b.length; i += 2) { const t = b[i]; b[i] = b[i + 1]; b[i + 1] = t; }
    return { id: Number(id), b };
  });
  const head = Buffer.alloc(6 + strs.length * 12);
  head.writeUInt16BE(0, 0); head.writeUInt16BE(strs.length, 2); head.writeUInt16BE(head.length, 4);
  let off = 0;
  strs.forEach((s, i) => {
    const o = 6 + i * 12;
    head.writeUInt16BE(3, o); head.writeUInt16BE(1, o + 2); head.writeUInt16BE(0x409, o + 4); head.writeUInt16BE(s.id, o + 6);
    head.writeUInt16BE(s.b.length, o + 8); head.writeUInt16BE(off, o + 10); off += s.b.length;
  });
  const name = Buffer.concat([head, ...strs.map(s => s.b)]);
  const os2 = Buffer.alloc(8); os2.writeUInt16BE(weight, 4);
  const dir = Buffer.alloc(12 + 2 * 16);
  dir.writeUInt32BE(0x00010000, 0); dir.writeUInt16BE(2, 4);
  [["OS/2", os2], ["name", name]].forEach(([tag, data], i) => {
    const o = 12 + i * 16;
    dir.write(tag as string, o, "latin1"); dir.writeUInt32BE(i === 0 ? dir.length : dir.length + os2.length, o + 8); dir.writeUInt32BE((data as Buffer).length, o + 12);
  });
  return Buffer.concat([dir, os2, name]);
}

function pdf(text: string) {
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    null,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    "<< /CreationDate (D:20240315120000) >>",
  ];
  const stream = "0.043 0.145 0.27 rg 0 0 300 300 re f 0.784 0.941 0 rg 200 20 80 30 re f BT /F1 12 Tf 1 1 1 rg 20 250 Td (" + text + ") Tj ET";
  objs[3] = "<< /Length " + stream.length + " >>\nstream\n" + stream + "\nendstream";
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += (i + 1) + " 0 obj\n" + o + "\nendobj\n"; });
  const xref = out.length;
  out += "xref\n0 " + (objs.length + 1) + "\n0000000000 65535 f \n" + offsets.map(o => String(o).padStart(10, "0") + " 00000 n \n").join("");
  out += "trailer\n<< /Size " + (objs.length + 1) + " /Root 1 0 R /Info 6 0 R >>\nstartxref\n" + xref + "\n%%EOF\n";
  return Buffer.from(out, "latin1");
}

const pptx = () => zip({
  "ppt/theme/theme1.xml": `<a:theme><a:themeElements><a:clrScheme name="X"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1>
    <a:lt1><a:srgbClr val="FFFFFF"/></a:lt1><a:accent1><a:srgbClr val="0B2545"/></a:accent1><a:accent2><a:srgbClr val="C8F000"/></a:accent2></a:clrScheme>
    <a:fontScheme><a:majorFont><a:latin typeface="Hafen Sans"/></a:majorFont><a:minorFont><a:latin typeface="Hafen Text"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`,
  "ppt/slides/slide2.xml": `<p:sld><a:r><a:rPr><a:latin typeface="+mj-lt"/><a:solidFill><a:srgbClr val="0b2545"/></a:solidFill></a:rPr><a:t>Zweite &amp; letzte</a:t></a:r></p:sld>`,
  "ppt/slides/slide1.xml": `<p:sld><a:r><a:t>Hallo</a:t></a:r><a:r><a:t>Hafen</a:t></a:r></p:sld>`,
});

const idml = () => zip({
  "Resources/Graphic.xml": `<idPkg:Graphic><Color Self="Color/Hafenblau" Name="Hafenblau" Model="Process" Space="CMYK" ColorValue="100 70 0 60"/>
    <Color Self="Color/Lime" Name="Lime" Space="RGB" ColorValue="200 240 0"/><Color Self="Color/Black" Name="Black" Space="CMYK" ColorValue="0 0 0 100"/></idPkg:Graphic>`,
  "Resources/Fonts.xml": `<idPkg:Fonts><FontFamily Self="di1" Name="Hafen Sans"><Font FontFamily="Hafen Sans"/></FontFamily></idPkg:Fonts>`,
  "Stories/Story_u1.xml": `<idPkg:Story><Content>Gemeinsam &amp; mutig.</Content><Content>Akzent: Pantone 375 C</Content></idPkg:Story>`,
});

describe("Adapter", () => {
  it("liest ZIP-Einträge und lässt Pfade mit .. aus", () => {
    const files = readZip(zip({ "a.txt": "eins", "../b.txt": "böse", "c/d.xml": "<x/>" }), () => true);
    expect([...files.keys()].sort()).toEqual(["a.txt", "c/d.xml"]);
    expect(files.get("a.txt")!.toString()).toBe("eins");
  });

  it("liest Familie, Schnitt und Gewicht aus einer TrueType-Datei", () => {
    const f = readFont(ttf({ 1: "Hafen Sans", 2: "Black", 4: "Hafen Sans Black", 13: "SIL Open Font License" }, 900));
    expect(f).toMatchObject({ family: "Hafen Sans", style: "Black", weight: 900, fullName: "Hafen Sans Black" });
    expect(f.license).toMatch(/Open Font/);
    expect(readFont(ttf({ 1: "Hafen", 16: "Hafen Display", 17: "Bold" }, 700))).toMatchObject({ family: "Hafen Display", style: "Bold" });
  });

  it("findet Farben in SVG, Text und Tokens", () => {
    const svg = svgColors(`<svg><rect fill="#0b2545"/><path fill="#0B2545"/><circle style="stroke: rgb(200, 240, 0)"/><text font-family="'Hafen Sans', sans-serif">H</text></svg>`);
    expect(svg.colors).toEqual([{ hex: "#0B2545", n: 2 }, { hex: "#C8F000", n: 1 }]);
    expect(svg.fonts).toEqual(["Hafen Sans"]);
    const m = colorMentions("Hafenblau #0B2545, CMYK 100/70/0/60, Pantone 2955 C.\nFließtext ohne Farbe.\nLime: C 25 M 0 Y 100 K 0");
    expect(m[0]).toMatchObject({ hex: "#0B2545", cmyk: [100, 70, 0, 60], pantone: "Pantone 2955" });
    expect(m[1]).toMatchObject({ cmyk: [25, 0, 100, 0] });
    expect(m).toHaveLength(2);
    const t = readTokens({ color: { $type: "color", primary: { $value: "#0B2545", $description: "Hauptfarbe" } }, font: { "font-family": { heading: { value: "Hafen Sans" } } }, flat: { lime: "#C8F000" } });
    expect(t).toEqual(expect.arrayContaining([
      { path: "color.primary", type: "color", value: "#0B2545", description: "Hauptfarbe" },
      expect.objectContaining({ path: "font.font-family.heading", type: "font", value: "Hafen Sans" }),
      { path: "flat.lime", type: "color", value: "#C8F000" },
    ]));
  });

  it("liest PowerPoint-Theme, Folien in Reihenfolge und IDML-Farbfelder", () => {
    const p = readPptx(pptx());
    expect(p.theme).toEqual(expect.arrayContaining([{ hex: "#0B2545", roles: ["accent1"] }, { hex: "#C8F000", roles: ["accent2"] }, { hex: "#000000", roles: ["dk1"] }]));
    expect(p.fonts).toEqual(["Hafen Sans", "Hafen Text"]);
    expect(p.slides.map(s => s.locator)).toEqual(["Folie 1", "Folie 2"]);
    expect(p.slides[1]).toMatchObject({ text: "Zweite & letzte", colors: ["#0B2545"] });
    const i = readIdml(idml());
    expect(i.swatches.map(s => s.name)).toEqual(["Hafenblau", "Lime"]);
    expect(i.swatches[0]).toMatchObject({ cmyk: [100, 70, 0, 60], hex: "#001F66" });
    expect(i.swatches[1].hex).toBe("#C8F000");
    expect(i.fonts).toEqual(["Hafen Sans"]);
    expect(i.text).toMatch(/Gemeinsam & mutig/);
  });

  it("misst Flächenanteile im Bild", () => {
    const px = Buffer.alloc(100 * 3);
    for (let i = 0; i < 100; i++) px.set(i < 98 ? [11, 37, 69] : [200, 240, 0], i * 3);
    const pal = paletteFromPixels(px);
    expect(pal[0]).toEqual({ hex: "#0B2545", area: 0.98 });
    expect(pal[1]).toEqual({ hex: "#C8F000", area: 0.02 });
  });
});

describe("Lokales Einlesen", () => {
  let root: string, brand: string, u: Understanding;
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), "langvas-ingest-"));
    brand = join(root, "Hafenhaus");
    await mkdir(join(brand, "Archiv", "CI 2012"), { recursive: true });
    await mkdir(join(brand, "Entwürfe"), { recursive: true });
    await writeFile(join(brand, "Hafenhaus Logo.svg"), `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><rect width="40" height="20" fill="#0B2545"/><circle cx="30" cy="10" r="4" fill="#C8F000"/></svg>`);
    await writeFile(join(brand, "tokens.json"), JSON.stringify({ color: { $type: "color", hafenblau: { $value: "#0B2545" }, lime: { $value: "#C8F000" } }, font: { family: { $type: "fontFamily", title: { $value: "Hafen Sans" } } } }));
    await writeFile(join(brand, "Interview Gründerin.md"), "Unser Lime #C8F000 ist nur für den einen Knopf da.\nWir wollen Mut machen, nicht predigen.");
    await writeFile(join(brand, "Hafen Sans Black.ttf"), ttf({ 1: "Hafen Sans", 2: "Black" }, 900));
    await writeFile(join(brand, "Jahresbericht.pptx"), pptx());
    await writeFile(join(brand, "Broschüre.idml"), idml());
    await writeFile(join(brand, "Kampagne.pdf"), pdf("Hafenblau 0B2545 Kampagne"));
    await writeFile(join(brand, "Alt.indd"), Buffer.from("not really"));
    await writeFile(join(brand, "Archiv", "CI 2012", "Briefbogen.png"), await sharp({ create: { width: 60, height: 40, channels: 3, background: "#8B1E2D" } }).png().toBuffer());
    await writeFile(join(brand, "Entwürfe", "Idee pink.png"), await sharp({ create: { width: 60, height: 40, channels: 3, background: "#FF4FA3" } }).png().toBuffer());
    u = new Understanding(localUnderstandingJournal(root), { home: root });
  });
  afterAll(async () => { await rm(root, { recursive: true, force: true }); });

  it("liest einen Markenordner ehrlich ein, mit Status aus Ordnernamen", async () => {
    const r = await ingestLocal(u, "hafenhaus", [brand, join(root, "fehlt")], { name: "Hafenhaus" });
    const by = (t: RegExp) => r.sources.find(s => t.test(s.title))!;
    expect(r.failed).toEqual([{ input: join(root, "fehlt"), reason: expect.any(String) }]);
    expect(r.sources).toHaveLength(10);
    expect(by(/Briefbogen/)).toMatchObject({ status: "legacy", statusBasis: "name", kind: "image" });
    expect(by(/Idee pink/)).toMatchObject({ status: "draft", kind: "image" });
    expect(by(/Alt\.indd/)).toMatchObject({ support: "unsupported", findings: 0 });
    expect(by(/Interview/)).toMatchObject({ kind: "interview" });
    expect(by(/Hafen Sans Black/)).toMatchObject({ kind: "font", support: "full" });
    const p = by(/Kampagne\.pdf/);
    expect(p).toMatchObject({ kind: "pdf", parts: 1, date: "2024-03" });

    const state = await u.load("hafenhaus");
    const all = [...state.insights.values()];
    // The interview mention is a statement by a document, the measured colour is an observation. Both stay separate.
    expect(all.some(i => i.basis === "stated" && i.value?.hex === "#C8F000" && i.evidence.some(e => /Knopf/.test(e.quote ?? "")))).toBe(true);
    expect(all.some(i => i.basis === "observed" && i.value?.hex === "#C8F000")).toBe(true);
    expect(all.some(i => i.dimension === "logo" && i.kind === "binding")).toBe(true);
    expect(all.some(i => i.dimension === "typography" && i.value?.family === "Hafen Sans" && i.value.weights?.includes(900))).toBe(true);
    expect(all.some(i => i.value?.cmyk?.join("/") === "100/70/0/60")).toBe(true);

    // Previews and text are kept beside the journal, not in the repository.
    const pdfSrc = state.sources.get(p.id)!;
    if (pdfSrc.pages?.length) expect((await readFile(join(root, pdfSrc.pages[0].file))).length).toBeGreaterThan(100);
    expect(await readFile(join(root, "understanding", "hafenhaus.files", p.id, "text.txt"), "utf8")).toMatch(/Kampagne/);

    // A second import of the same folder changes nothing.
    const again = await ingestLocal(u, "hafenhaus", [brand]);
    expect((await u.load("hafenhaus")).revision).toBe(state.revision);
    expect(again.sources).toHaveLength(10);
  });

  it("verwendet alte CI und Entwürfe nicht als Marke", async () => {
    const ctx = brandContext(await u.load("hafenhaus"), {});
    const current = JSON.stringify([ctx.binding, ctx.signatures, ctx.tendencies]);
    expect(current).not.toMatch(/#8B1E2D|#FF4FA3/);
    expect(JSON.stringify(ctx.history)).toMatch(/#8B1E2D/);
  });

  it("übernimmt ein bestehendes Marken-Modell und kompiliert es zurück", async () => {
    const r = await ingestLocal(u, "hafenkaffee", [join(process.cwd(), "examples", "hafenkaffee.essence.json")]);
    expect(r.sources[0]).toMatchObject({ kind: "essence", support: "full" });
    const state = await u.load("hafenkaffee");
    const out = compileEssence(state, "hafenkaffee");
    expect(out.missing).toEqual([]);
    expect(out.ready).toBe(true);
    const e = out.essence!;
    expect(checkEssence(e)).toEqual([]);
    const original = JSON.parse(await readFile(join(process.cwd(), "examples", "hafenkaffee.essence.json"), "utf8"));
    for (const c of original.fixed.colors) expect(e.fixed.colors.map(x => x.hex.toUpperCase())).toContain(c.hex.toUpperCase());
    expect(e.title.font.family).toBe(original.title.font.family);
    expect(e.stance?.statement).toBe(original.stance.statement);
  });

  it("übernimmt offene Fragen aus dem Modell und fragt nach kleinen, festen Farben", async () => {
    const e = JSON.parse(await readFile(join(process.cwd(), "examples", "hafenkaffee.essence.json"), "utf8"));
    e.id = "hafenkaffee-fragen";
    e.color.uses.find((u: { color: string }) => u.color === "signal").uses = [{ as: "Button", weight: "always" }];
    e.openQuestions = [{ id: "kupfer-druck", question: "Kupfer als Heißfolie drucken?", evidence: ["Leitfaden: Kupfer metallisch", "Druckdaten: nur CMYK"],
      options: ["Ja, bei Verpackung", "Nein, CMYK reicht"], defaultChoice: "CMYK, Hinweis auf Folie", origin: { source: "Fiktiv", method: "read", confidence: "high", verifiableFrom: [] } }];
    const file = join(root, "hafenkaffee-fragen.json");
    await writeFile(file, JSON.stringify(e));
    await ingestLocal(u, "fragen", [file]);
    const { questions } = await import("@/understanding/questions");
    const q = questions(await u.load("fragen"));
    expect(q.ask.find(x => x.key.startsWith("open:"))).toMatchObject({ question: "Kupfer als Heißfolie drucken?", options: ["Ja, bei Verpackung", "Nein, CMYK reicht"], assumedMeanwhile: "CMYK, Hinweis auf Folie" });
    const sig = q.ask.find(x => x.key.startsWith("signature:"));
    expect(sig?.question).toMatch(/^„Signalgrün #3DFF8A“ hat wenig Fläche \(etwa 1 %\), ist aber fest für „Button“ gesetzt/);
    // The open question is not knowledge: it is listed as unclear, not as philosophy.
    const ctx = brandContext(await u.load("fragen"), {});
    expect(JSON.stringify(ctx.philosophy)).not.toMatch(/Heißfolie/);
    expect(ctx.uncertain.some(i => /Heißfolie/.test(i.statement))).toBe(true);
  });

  it("kompiliert nicht, wenn das Minimum fehlt, und sagt was fehlt", async () => {
    const state = await u.load("hafenhaus");
    const out = compileEssence(state, "hafenhaus");
    expect(out.ready).toBe(false);
    expect(out.missing.join(" ")).toMatch(/Bildwelt/);
    expect(out.essence).toBeUndefined();
  });
});
