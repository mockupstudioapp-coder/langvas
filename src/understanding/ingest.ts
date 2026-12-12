import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, extname, join, relative } from "node:path";
import sharp from "sharp";
import { z } from "zod";
import { BrandEssenceSchema, type BrandEssence, type Weight } from "@/contract/brand-essence";
import { BrandKitSchema, type BrandKit } from "@/contract/brand-kit";
import { deltaE } from "@/design-system/extract/aggregate";
import { DirectionError } from "@/headless/memory";
import { classify } from "@/headless/sources";
import { visualInput, type Visual } from "@/headless/visual-groups";
import { colorMentions, hexes, paletteFromPixels, readFont, readIdml, readPptx, readTokens, svgColors } from "./adapters";
import { scopeIdentities } from "./context";
import { normalize, slug, sourceKind, sourceStatus, type InsightData, type ReferenceData, type Scope, type Source, type SourceStatus, type UnderstandingEvent } from "./schema";
import { contentId, type State, type Understanding } from "./store";

/** A measurement or statement found in one part of one source, before aggregation. */
interface Finding {
  dimension: string; subject?: string; role?: string; statement: string; basis: "observed" | "stated"; by: "langvas" | "document";
  value?: InsightData["value"]; example: string; locator?: string; quote?: string; kind?: InsightData["kind"];
  context?: InsightData["context"]; why?: string; significance?: InsightData["significance"]; scopeId?: string; confidence?: "high" | "medium" | "low"; options?: string[];
}
interface Draft {
  source: Source;
  findings: Finding[];
  excerpt?: string;
  text?: string;
  references?: Omit<ReferenceData, "sourceId">[];
  scopes?: Scope[];
}

export const support: Record<string, { level: "full" | "partial" | "metadata" | "unsupported"; reads: string; missing: string }> = {
  pdf: { level: "partial", reads: "Text je Seite, eingebettete Schriften, Farbflächen je gerenderter Seite, im Text genannte Hex-, CMYK- und Pantone-Werte, Datum aus Metadaten", missing: "Rollen der Farben und Bildinhalte brauchen den Blick des Agenten. Vektorisierte Schrift wird nicht erkannt." },
  illustrator: { level: "partial", reads: "Wie PDF, sofern die Datei mit PDF-Kompatibilität gespeichert ist", missing: "Native Illustrator-Ebenen. Ohne PDF-Kompatibilität nur Metadaten." },
  indesign: { level: "partial", reads: "IDML: Farbfelder mit CMYK oder RGB, Schriftfamilien, Text", missing: ".indd ist proprietär und wird nicht gelesen. Als IDML oder PDF exportieren." },
  figma: { level: "partial", reads: "Mit LANGVAS_FIGMA_TOKEN: Seiten, Frames, Status aus Namen, Schrift und Farben je Frame", missing: "Ohne Token über den verbundenen Figma-Client lesen und als parts übergeben. Versionsverlauf belegt keine Freigabe." },
  website: { level: "partial", reads: "Farben mit Rollen (Fläche, Text, Titel, Buttons), Schriften mit Rollen, Titelbau", missing: "Nur die gemessene Startseite. Bilder und Abschnitte brauchen den Blick des Agenten. Braucht einen lokalen Browser." },
  image: { level: "partial", reads: "Farbflächen mit Anteil, Fingerabdruck für Kopien, Vorschau für Ausschnitte", missing: "Inhalt, Rollen, Bildstil: Blick des Agenten." },
  svg: { level: "full", reads: "Füll- und Konturfarben, Schriftangaben, Datei als Original-Asset", missing: "In Pfade umgewandelte Schrift." },
  font: { level: "full", reads: "TTF, OTF, WOFF: Familie, Schnitt, Gewicht, Lizenzhinweis", missing: "WOFF2 nur über den Dateinamen." },
  document: { level: "partial", reads: "DOCX, TXT, MD: Text und darin genannte Farbwerte", missing: "Aussagen und Begründungen liest der Agent und hält sie als stated fest." },
  interview: { level: "partial", reads: "Text des Gesprächs", missing: "Aussagen trennt der Agent und markiert sie als Aussagen einer Person." },
  presentation: { level: "partial", reads: "PPTX: Theme-Farben und -Schriften, Text und Farben je Folie", missing: "Bilder und Layout der Folien. Keynote: als PPTX oder PDF exportieren." },
  tokens: { level: "full", reads: "W3C Design Tokens, Style Dictionary, Figma-Variablen-Export, flache Farbtabellen", missing: "Bedeutung der Tokens nur, wenn sie beschrieben ist." },
  essence: { level: "full", reads: "Langvas-Markenmodell inklusive Teilmarken, Prinzipien, Vorbilder, offener Fragen", missing: "-" },
  kit: { level: "full", reads: "Langvas Brand Kit: Farben, Schriften, Ton, Vorbilder", missing: "-" },
  video: { level: "metadata", reads: "Nur Dateiname", missing: "Bewegung und Ton. Standbilder als Bilder einlesen." },
  other: { level: "unsupported", reads: "Nichts", missing: "Format unbekannt. Als PDF oder Bild exportieren." },
};

const statusFrom = (bucket: string): { status: SourceStatus; basis: "name" | "default" } => {
  const map: Record<string, SourceStatus> = { external: "external", legacy: "legacy", draft: "draft", guide: "reference", current: "current" };
  return map[bucket] ? { status: map[bucket], basis: "name" } : { status: "unknown", basis: "default" };
};

function yearOf(name: string): string | undefined {
  const m = name.match(/(?:^|[^\d])((?:19[89]\d|20[0-4]\d))(?:[-_.](0[1-9]|1[0-2]))?(?!\d)/);
  return m ? m[1] + (m[2] ? "-" + m[2] : "") : undefined;
}

function newSource(kind: Source["kind"], title: string, locator: string, path: string[], extra: Partial<Source> = {}): Source {
  const { bucket } = classify(path);
  const st = statusFrom(bucket);
  const year = yearOf(path.join(" "));
  return {
    id: contentId("src", locator), kind, title: title.slice(0, 160), locator: locator.slice(0, 1024), scopeIds: [], status: st.status, statusBasis: st.basis,
    ...(year ? { date: year, dateBasis: "filename" as const } : {}), support: support[kind]?.level ?? "partial", parts: 1, ...extra,
  };
}

/** Findings from the shared per-part measurement used by inspect_brand_sources. */
function visualFindings(v: Visual, example: string, locator?: string, areas?: { hex: string; area: number }[]): Finding[] {
  const out: Finding[] = [];
  const color = (hex: string | undefined, role: string | undefined, area?: number) => hex && out.push({
    dimension: "color", subject: "color:" + hex.toLowerCase(), role, statement: hex.toUpperCase() + (role ? " als " + role : " als Fläche"),
    basis: "observed", by: "langvas", value: { hex: hex.toUpperCase(), ...(area !== undefined ? { area } : {}) }, example, locator,
  });
  color(v.ground, "Grundfläche");
  color(v.foreground, "Titelfarbe");
  color(v.accent, "Akzent");
  for (const p of areas ?? []) if (![v.ground, v.foreground, v.accent].some(h => h?.toLowerCase() === p.hex.toLowerCase())) color(p.hex, undefined, p.area);
  if (!areas) for (const hex of v.palette ?? []) if (![v.ground, v.foreground, v.accent].includes(hex)) color(hex, undefined);
  if (v.family) out.push({ dimension: "typography", subject: "font:" + normalize(v.family), role: "Titel",
    statement: "Titel in " + v.family + (v.weight ? " " + v.weight : ""), basis: "observed", by: "langvas",
    value: { family: v.family, ...(v.weight ? { weights: [Math.round(v.weight)] } : {}) }, example, locator });
  return out;
}

async function rasterInfo(bytes: Buffer) {
  const img = sharp(bytes, { limitInputPixels: 64_000_000 }).rotate();
  const pixels = await img.clone().resize(96, 96, { fit: "fill" }).flatten({ background: "#fff" }).toColourspace("srgb").removeAlpha().raw().toBuffer();
  return { palette: paletteFromPixels(pixels, 3, 0.01), preview: await img.resize(1600, 1600, { fit: "inside", withoutEnlargement: true }).flatten({ background: "#fff" }).jpeg({ quality: 82 }).toBuffer() };
}

function run(cmd: string, args: string[], timeout = 20000) {
  return new Promise<Buffer>((resolve, reject) => execFile(cmd, args, { encoding: "buffer", timeout, maxBuffer: 64 * 1024 * 1024 }, (e, out) => e ? reject(e) : resolve(out)));
}

const EXT: Record<string, Source["kind"]> = {
  ".pdf": "pdf", ".ai": "illustrator", ".idml": "indesign", ".indd": "indesign", ".png": "image", ".jpg": "image", ".jpeg": "image", ".webp": "image",
  ".svg": "svg", ".ttf": "font", ".otf": "font", ".woff": "font", ".woff2": "font", ".docx": "document", ".txt": "document", ".md": "document",
  ".pptx": "presentation", ".key": "presentation", ".json": "tokens", ".mp4": "video", ".mov": "video",
};

/** Reads one local file into a draft. Only the local importer may open paths. */
export async function readLocalFile(path: string, files: string, rel: string): Promise<Draft> {
  const ext = extname(path).toLowerCase();
  const name = basename(path);
  const segs = rel.split(/[\\/]/).filter(Boolean);
  let kind: Source["kind"] = EXT[ext] ?? "other";
  if (kind === "document" && /interview|gespr[aä]ch|transcript|transkript|notiz|call/i.test(name)) kind = "interview";
  const meta = await stat(path);
  if (meta.size > 64 * 1024 * 1024) return { source: newSource(kind, name, rel, segs, { support: "unsupported", readNote: "Größer als 64 MiB." }), findings: [] };
  const source = newSource(kind, name, rel, segs);
  const example = (loc: string) => source.id + "#" + loc;
  const findings: Finding[] = [];
  const bytes = await readFile(path);
  const dir = join(files, source.id);
  const keep = async (file: string, data: Buffer) => { await mkdir(dir, { recursive: true }); await writeFile(join(dir, file), data); return relative(join(files, "..", ".."), join(dir, file)); };

  const textFindings = (text: string, loc: string) => {
    for (const m of colorMentions(text)) {
      if (!m.hex && !m.cmyk) continue;
      findings.push({ dimension: "color", subject: m.hex ? "color:" + m.hex.toLowerCase() : undefined, statement: "Im Dokument genannt: " + m.context,
        basis: "stated", by: "document", value: { ...(m.hex ? { hex: m.hex } : {}), ...(m.cmyk ? { cmyk: m.cmyk } : {}), ...(m.pantone ? { pantone: m.pantone } : {}) },
        example: example(loc), locator: loc, quote: m.context, confidence: "low" });
    }
  };

  switch (kind) {
    case "image": {
      const info = await rasterInfo(bytes);
      source.file = await keep("preview.jpg", info.preview);
      findings.push(...visualFindings({}, "img:" + source.id, "Bild", info.palette));
      break;
    }
    case "svg": {
      const svg = bytes.toString("utf8");
      const { colors, fonts } = svgColors(svg);
      const total = colors.reduce((s, c) => s + c.n, 0) || 1;
      for (const c of colors.slice(0, 8)) findings.push({ dimension: /logo|signet|wortmarke|wordmark/i.test(name) ? "logo" : "color", subject: "color:" + c.hex.toLowerCase(),
        statement: c.hex + " in " + name, basis: "observed", by: "langvas", value: { hex: c.hex, area: Math.round(c.n / total * 100) / 100 }, example: example("SVG"), locator: "SVG" });
      for (const f of fonts) findings.push({ dimension: "typography", subject: "font:" + normalize(f), statement: "Schrift " + f + " in " + name, basis: "observed", by: "langvas", value: { family: f }, example: example("SVG") });
      if (/logo|signet|wortmarke|wordmark|bildmarke/i.test(name)) findings.push({ dimension: "logo", subject: "asset:" + slug(name), statement: "Logo-Datei " + name,
        basis: "observed", by: "langvas", value: { assetId: source.id }, example: example("Datei"), kind: "binding", confidence: "medium" });
      try { source.file = await keep("preview.png", await sharp(bytes).resize(1200, 1200, { fit: "inside" }).png().toBuffer()); } catch { /* preview optional */ }
      break;
    }
    case "font": {
      if (ext === ".woff2") {
        const family = name.replace(/\.[^.]+$/, "").replace(/[-_](regular|bold|black|light|medium|semibold|italic|thin|heavy|extrabold|book)\b.*/i, "");
        source.support = "metadata";
        findings.push({ dimension: "typography", subject: "font:" + normalize(family), statement: "Schriftdatei " + name + " (Familie aus Dateinamen geschätzt)",
          basis: "observed", by: "langvas", value: { family, assetId: source.id }, example: example("Datei"), confidence: "low" });
        break;
      }
      const f = readFont(bytes);
      findings.push({ dimension: "typography", subject: "font:" + normalize(f.family), statement: "Schriftdatei " + f.family + " " + f.style + (f.weight ? " (" + f.weight + ")" : ""),
        basis: "observed", by: "langvas", value: { family: f.family, style: f.style, ...(f.weight ? { weights: [f.weight] } : {}), assetId: source.id }, example: example("Datei"), confidence: "high" });
      if (f.license) source.readNote = "Lizenz: " + f.license.slice(0, 200);
      break;
    }
    case "pdf": case "illustrator": {
      if (!bytes.subarray(0, 5).equals(Buffer.from("%PDF-"))) { source.support = "metadata"; source.readNote = "Ohne PDF-Kompatibilität gespeichert. Als PDF exportieren oder Vorschau übergeben."; break; }
      const { getDocumentProxy, getMeta } = await import("unpdf");
      const doc = await getDocumentProxy(new Uint8Array(bytes));
      const texts: string[] = [];
      try {
        const meta = await getMeta(doc).catch(() => null);
        const d = (meta?.info as Record<string, unknown> | undefined)?.CreationDate;
        const iso = typeof d === "string" ? d.match(/D:(\d{4})(\d{2})?/) : null;
        if (iso) { source.date = iso[1] + (iso[2] ? "-" + iso[2] : ""); source.dateBasis = "metadata"; }
        source.parts = doc.numPages;
        for (let n = 1; n <= Math.min(doc.numPages, 400); n++) {
          const page = await doc.getPage(n);
          const content = await page.getTextContent();
          const text = content.items.flatMap(item => "str" in item ? [item.str] : []).join(" ").replace(/\s+/gu, " ").trim();
          texts.push(text);
          textFindings(text, "Seite " + n);
          page.cleanup();
        }
      } finally { await doc.cleanup(); }
      // Render pages for colour areas and crops. Poppler is optional.
      const tmp = await mkdtemp(join(tmpdir(), "langvas-pdf-"));
      try {
        const file = join(tmp, "in.pdf");
        await writeFile(file, bytes);
        const fonts = await run("pdffonts", [file]).then(b => b.toString("utf8")).catch(() => "");
        for (const line of fonts.split("\n").slice(2)) {
          const raw = line.trim().split(/\s+/)[0];
          if (!raw) continue;
          const family = raw.replace(/^[A-Z]{6}\+/, "").replace(/[-,](Bold|Black|Regular|Light|Medium|Semibold|SemiBold|Italic|Heavy|Book|Thin|ExtraBold|Oblique|Roman|BoldItalic).*$/, "").replace(/([a-z])([A-Z])/g, "$1 $2");
          if (/^(\[none\]|Times|Helvetica|Courier|Symbol|ZapfDingbats|Arial|ArialMT)/i.test(family)) continue;
          findings.push({ dimension: "typography", subject: "font:" + normalize(family), statement: "Eingebettete Schrift " + family, basis: "observed", by: "langvas",
            value: { family }, example: example("Datei"), locator: "Datei" });
        }
        const pages = Math.min(source.parts, 60);
        source.pages = [];
        for (let n = 1; n <= pages; n++) {
          const png = await run("pdftoppm", ["-scale-to", "1200", "-f", String(n), "-l", String(n), "-singlefile", "-png", file]).catch(() => null);
          if (!png) break;
          const info = await rasterInfo(png);
          const loc = "Seite " + n;
          source.pages.push({ locator: loc, file: await keep("p" + n + ".jpg", info.preview) });
          findings.push(...visualFindings({}, example(loc), loc, info.palette));
        }
        if (!source.pages.length) { delete source.pages; source.readNote = "Seiten nicht gerendert (Poppler fehlt). Nur Text und Schriften."; }
      } finally { await rm(tmp, { recursive: true, force: true }); }
      const text = texts.map((t, i) => "[Seite " + (i + 1) + "] " + t).join("\n");
      return { source, findings, excerpt: texts.join(" ").slice(0, 1500), text };
    }
    case "indesign": {
      if (ext === ".indd") { source.support = "unsupported"; source.readNote = "InDesign-Dateien bitte als IDML oder PDF exportieren."; break; }
      const idml = readIdml(bytes);
      for (const s of idml.swatches) if (s.hex) findings.push({ dimension: "color", subject: "color:" + s.hex.toLowerCase(), statement: "Farbfeld „" + s.name + "“ " + s.hex,
        basis: "observed", by: "langvas", value: { hex: s.hex, ...(s.cmyk ? { cmyk: s.cmyk } : {}) }, example: example("Farbfelder"), locator: "Farbfelder", why: undefined });
      for (const f of idml.fonts) findings.push({ dimension: "typography", subject: "font:" + normalize(f), statement: "Schrift " + f + " im Dokument", basis: "observed", by: "langvas", value: { family: f }, example: example("Schriften") });
      textFindings(idml.text, "Text");
      return { source, findings, excerpt: idml.text.slice(0, 1500), text: idml.text };
    }
    case "presentation": {
      if (ext === ".key") { source.support = "unsupported"; source.readNote = "Keynote bitte als PPTX oder PDF exportieren."; break; }
      const p = readPptx(bytes);
      source.parts = p.slides.length;
      for (const c of p.theme) findings.push({ dimension: "color", subject: "color:" + c.hex.toLowerCase(), role: c.roles.some(r => r.startsWith("accent")) ? "Akzent" : undefined,
        statement: "Theme-Farbe " + c.hex + " (" + c.roles.join(", ") + ")", basis: "observed", by: "langvas", value: { hex: c.hex }, example: example("Theme"), locator: "Theme" });
      for (const f of p.fonts) findings.push({ dimension: "typography", subject: "font:" + normalize(f), statement: "Schrift " + f + " in der Präsentation", basis: "observed", by: "langvas", value: { family: f }, example: example("Theme") });
      for (const s of p.slides) for (const hex of new Set(s.colors)) findings.push({ dimension: "color", subject: "color:" + hex.toLowerCase(), statement: hex + " auf " + s.locator, basis: "observed", by: "langvas", value: { hex }, example: example(s.locator), locator: s.locator });
      const text = p.slides.map(s => "[" + s.locator + "] " + s.text).join("\n");
      textFindings(text, "Folien");
      return { source, findings, excerpt: text.slice(0, 1500), text };
    }
    case "document": case "interview": {
      const text = ext === ".docx" ? (await (await import("mammoth")).extractRawText({ buffer: bytes })).value : bytes.toString("utf8");
      textFindings(text, "Text");
      return { source, findings, excerpt: text.slice(0, 1500), text: text.slice(0, 200_000) };
    }
    case "tokens": return jsonDraft(source, bytes.toString("utf8"));
    case "video": source.support = "metadata"; source.readNote = "Video wird nicht analysiert. Standbilder als Bilder einlesen."; break;
    default: source.support = "unsupported"; source.readNote = "Format unbekannt.";
  }
  return { source, findings };
}

/** JSON is a token file, a Langvas brand model, a brand kit or a Figma study. */
export function jsonDraft(source: Source, raw: string): Draft {
  let json: unknown;
  try { json = JSON.parse(raw); } catch { return { source: { ...source, support: "unsupported", readNote: "Kein gültiges JSON." }, findings: [] }; }
  const essence = BrandEssenceSchema.safeParse(json);
  if (essence.success) return essenceDraft({ ...source, kind: "essence", support: "full", status: "reference", statusBasis: "document" }, essence.data);
  const kit = BrandKitSchema.safeParse(json);
  if (kit.success && (json as { colors?: unknown }).colors) return kitDraft({ ...source, kind: "kit", support: "full", status: "reference", statusBasis: "document" }, kit.data);
  const tokens = readTokens(json);
  const findings: Finding[] = [];
  for (const t of tokens) {
    if (t.type === "color") {
      const [hex] = hexes(t.value);
      if (!hex) continue;
      findings.push({ dimension: "color", subject: "color:" + hex.toLowerCase(), role: tokenRole(t.path), statement: "Token " + t.path + " = " + hex + (t.description ? ". " + t.description : ""),
        basis: "stated", by: "document", value: { hex }, example: source.id + "#" + t.path, locator: t.path, kind: "binding", confidence: "high", ...(t.description ? { why: t.description } : {}) });
    } else if (t.type === "font") {
      const family = t.value.split(",")[0].replace(/['"]/g, "").trim();
      findings.push({ dimension: "typography", subject: "font:" + normalize(family), role: tokenRole(t.path), statement: "Token " + t.path + " = " + family,
        basis: "stated", by: "document", value: { family }, example: source.id + "#" + t.path, locator: t.path, kind: "binding", confidence: "high" });
    }
  }
  if (!findings.length) return { source: { ...source, support: "unsupported", readNote: "Keine Farb- oder Schrift-Tokens erkannt." }, findings };
  return { source: { ...source, status: source.status === "unknown" ? "reference" : source.status, statusBasis: source.statusBasis === "default" ? "document" : source.statusBasis, parts: tokens.length }, findings };
}

function tokenRole(path: string) {
  const p = path.toLowerCase();
  if (/cta|action|button|interactive|link/.test(p)) return "Handlungsaufforderung";
  if (/background|surface|bg|ground/.test(p)) return "Grundfläche";
  if (/heading|title|display|headline/.test(p)) return "Titel";
  if (/body|text|copy|paragraph/.test(p)) return "Text";
  if (/accent|highlight/.test(p)) return "Akzent";
  if (/primary|brand/.test(p)) return "Primärfarbe";
  return undefined;
}

const weightKind = (w: Weight): InsightData["kind"] => (w === "always" || w === "mostly" ? "tendency" : w === "never" ? "binding" : w === "rarely" ? "exception" : "tendency");
type Origin = BrandEssence["principles"][number]["origin"];
const basisOf = (o: Origin): { basis: "observed" | "stated"; by: "langvas" | "document" } => (o.method === "measured" ? { basis: "observed", by: "document" } : { basis: "stated", by: "document" });
const confOf = (o: Origin) => o.confidence;

/** Imports a Langvas brand model. Sub-brands become scopes with their own design inheritance. */
export function essenceDraft(source: Source, e: BrandEssence): Draft {
  const f: Finding[] = [];
  const ex = (k: string) => source.id + "#" + k;
  const push = (o: Origin, x: Omit<Finding, "basis" | "by" | "example" | "confidence"> & { example?: string }) => {
    const b = basisOf(o);
    // An inferred origin in the model stays an interpretation.
    f.push({ ...x, basis: o.method === "inferred" ? "stated" : b.basis, by: b.by, example: x.example ?? ex(x.locator ?? x.statement.slice(0, 40)),
      confidence: o.method === "inferred" ? "low" : confOf(o), quote: o.quote ?? x.quote, locator: x.locator ?? o.source.slice(0, 200) });
  };
  const colorName = new Map(e.fixed.colors.map(c => [c.id, c]));
  if (e.stance) push(e.stance.origin, { dimension: "philosophy", statement: "Haltung: " + e.stance.statement, why: e.stance.meaning, kind: "signature" });
  if (e.stance?.neverFeels.length) push(e.stance.origin, { dimension: "philosophy", statement: "Fühlt sich nie an wie: " + e.stance.neverFeels.join(", "), kind: "binding" });
  for (const p of e.principles) push(p.origin, { dimension: "principle", subject: "principle:" + p.id, statement: p.name + ". Sichtbar als: " + p.visibleAs.join(", "), why: p.why,
    kind: p.significance === "signature" ? "signature" : weightKind(p.weight), significance: p.significance });
  for (const c of e.fixed.colors) push(c.origin, { dimension: "color", subject: "color:" + c.hex.toLowerCase(), statement: c.name + " " + c.hex.toUpperCase(),
    value: { hex: c.hex.toUpperCase(), ...(c.cmyk ? { cmyk: c.cmyk } : {}), ...(c.pantone ? { pantone: c.pantone } : {}) }, kind: "binding", locator: "Farbwerte" });
  // Stated share, kept as a rough estimate so small-but-important colours can be recognised. Not a measurement.
  const shareArea = { dominant: 0.5, supporting: 0.2, accent: 0.05, rare: 0.01 } as Record<string, number>;
  for (const u of e.color.uses) {
    const c = colorName.get(u.color);
    if (!c) continue;
    for (const use of u.uses) push(u.origin, { dimension: "color", subject: "color:" + c.hex.toLowerCase(), role: use.as,
      statement: c.name + (use.weight === "never" ? " nie als " : " " + ({ always: "immer", mostly: "meist", sometimes: "manchmal", rarely: "selten" } as Record<string, string>)[use.weight] + " als ") + use.as,
      kind: u.significance === "signature" && use.weight !== "never" ? "signature" : u.context ? "contextual" : weightKind(use.weight), significance: u.significance,
      ...(u.context ? { context: { note: u.context } } : {}), value: { hex: c.hex.toUpperCase(), ...(u.share && shareArea[u.share] !== undefined ? { area: shareArea[u.share] } : {}) } });
  }
  for (const p of e.color.pairings) {
    const fg = colorName.get(p.foreground), bg = colorName.get(p.background);
    if (!fg || !bg) continue;
    push(p.origin, { dimension: "color", subject: "pair:" + fg.hex.toLowerCase() + "/" + bg.hex.toLowerCase(), statement: fg.name + " auf " + bg.name + (p.weight === "never" ? ": nie" : ""),
      why: p.why, kind: weightKind(p.weight) });
  }
  for (const font of e.fixed.fonts) push(font.origin, { dimension: "typography", subject: "font:" + normalize(font.family), role: font.role,
    statement: font.family + " für " + font.role, value: { family: font.family, ...(font.weights.length ? { weights: font.weights } : {}) }, kind: "binding", locator: "Schriften" });
  const t = e.title;
  push(t.origin, { dimension: "typography", subject: "font:" + normalize(t.font.family), role: "Titel",
    statement: "Titel in " + t.font.family + " " + t.font.weight + ", " + t.setting.case + ", " + t.setting.align + ". Größe: " + t.size, kind: "tendency", value: { family: t.font.family, weights: [t.font.weight] } });
  if (t.accent.how) push(t.origin, { dimension: "typography", subject: "title-accent", statement: "Titelakzent: " + t.accent.how, kind: weightKind(t.accent.weight) });
  for (const l of e.fixed.logos) push(l.origin, { dimension: "logo", subject: "logo:" + l.id, statement: "Logo „" + l.name + "“" + (l.note ? ": " + l.note : ""), kind: "binding",
    ...(l.minWidthMm ? { value: { number: l.minWidthMm, unit: "mm" } } : {}) });
  for (const w of e.imageWorlds) {
    const always = !w.when.length || w.when.some(x => /^(immer|always|alle)$|standard|default|alle medien|grundsätzlich|überall/i.test(x.trim()));
    push(w.origin, { dimension: w.kind === "photo" ? "photography" : w.kind === "illustration" ? "illustration" : w.kind === "pattern" ? "pattern" : w.kind === "product" ? "product" : "imagery",
      subject: "world:" + w.id, statement: w.name + ": " + w.look + (w.never.length ? " Nie: " + w.never.join(", ") + "." : ""),
      kind: w.significance === "signature" ? "signature" : always ? weightKind(w.weight) : "contextual", significance: w.significance, ...(!always ? { context: { note: w.when.join(", ").slice(0, 300) } } : {}) });
  }
  for (const el of e.elements) push(el.origin, { dimension: el.kind === "pattern" ? "pattern" : "graphic-elements", subject: "element:" + el.id, statement: el.name + ": " + el.description,
    kind: el.significance === "signature" ? "signature" : weightKind(el.weight), significance: el.significance });
  push(e.voice.origin, { dimension: "voice", subject: "voice:address", statement: "Anrede: " + e.voice.address + ". Ton: " + e.voice.tone.join(", "), kind: "tendency" });
  if (e.voice.toneNot.length) push(e.voice.origin, { dimension: "voice", subject: "voice:not", statement: "Nie: " + e.voice.toneNot.join(", "), kind: "binding" });
  for (const m of e.media) for (const [i, d] of m.differences.entries()) if (m.status !== "missing") push(m.origin, { dimension: "composition", subject: "medium:" + m.id + ":" + (i + 1),
    statement: d, kind: "contextual", context: { medium: m.id } });
  for (const n of e.notes) push(n.origin, { dimension: /farb/i.test(n.about) ? "color" : /schrift|titel/i.test(n.about) ? "typography" : "philosophy", statement: n.text, kind: n.weight ? weightKind(n.weight) : undefined });
  for (const q of e.openQuestions) push(q.origin, { dimension: /farb|colou?r|lime|orange|cmyk|pantone/i.test(q.question) ? "color" : /schrift|font|titel/i.test(q.question) ? "typography" : "philosophy",
    subject: "question:" + q.id, statement: q.question, why: "Bisher: " + q.defaultChoice + ". Belege: " + q.evidence.join(" / "), kind: "open", ...(q.options.length >= 2 ? { options: q.options.slice(0, 6) } : {}) });

  const scopes: Scope[] = [];
  for (const s of e.subBrands) {
    const id = slug(s.id, 60).replace(/[^a-z0-9_-]/g, "-");
    const mode = { "own-cd": "no", endorsed: "partial", format: "yes", mode: "yes" }[s.relation] as "no" | "partial" | "yes";
    scopes.push({ id, name: s.name, aliases: [], category: s.relation === "own-cd" ? "Teilmarke mit eigener Gestaltung" : s.relation === "endorsed" ? "Teilmarke mit Absender" : "Format der Dachmarke",
      inherits: { "*": mode, ...(s.relation === "endorsed" ? { philosophy: "yes" as const, voice: "yes" as const } : {}) }, active: true, ...(s.audience ? { note: "Zielgruppe: " + s.audience } : {}) });
    for (const d of s.differs) push(s.origin, { dimension: /farb|palette/i.test(d) ? "color" : /schrift|titel|serif/i.test(d) ? "typography" : /bild|foto|illustr/i.test(d) ? "imagery" : /siez|duz|ton|anrede/i.test(d) ? "voice" : "graphic-elements",
      statement: d, kind: "tendency", scopeId: id });
    for (const c of s.colors) push(c.origin, { dimension: "color", subject: "color:" + c.hex.toLowerCase(), statement: c.name + " " + c.hex.toUpperCase(), value: { hex: c.hex.toUpperCase(), ...(c.cmyk ? { cmyk: c.cmyk } : {}) }, kind: "binding", scopeId: id });
    for (const font of s.fonts) push(font.origin, { dimension: "typography", subject: "font:" + normalize(font.family), role: font.role, statement: font.family + " für " + font.role, value: { family: font.family, weights: font.weights }, kind: "binding", scopeId: id });
    for (const w of s.imageWorlds) push(w.origin, { dimension: "imagery", subject: "world:" + w.id, statement: w.name + ": " + w.look, kind: "tendency", scopeId: id });
  }
  const references: Draft["references"] = e.exemplars.map(x => ({
    id: slug("ref-" + x.id, 60), locator: x.title.slice(0, 200), functions: (x.focus?.length ? x.focus : ["composition"]).map(a => ({ color: "color-use", tone: "voice", product: "product-staging", mood: "mood" } as Record<string, string>)[a] ?? a),
    notFor: [], scopeIds: [], medium: x.medium, quality: x.origin.method === "confirmed" ? "exemplary" as const : "typical" as const, why: x.why.slice(0, 600), by: "langvas" as const,
  }));
  return { source: { ...source, title: source.title || e.name, parts: f.length }, findings: f, scopes, references };
}

export function kitDraft(source: Source, k: BrandKit): Draft {
  const f: Finding[] = [];
  const ex = source.id + "#kit";
  for (const [name, hex] of Object.entries(k.colors)) f.push({ dimension: "color", subject: "color:" + hex.toLowerCase(), statement: name + " " + hex.toUpperCase(), basis: "stated", by: "document", value: { hex: hex.toUpperCase() }, example: ex, kind: "binding", confidence: "high", locator: "colors." + name });
  for (const [role, font] of Object.entries(k.fonts)) f.push({ dimension: "typography", subject: "font:" + normalize(font.family), role: role === "display" ? "Titel" : "Text", statement: font.family + (role === "display" ? " für Titel" : " für Text"), basis: "stated", by: "document", value: { family: font.family, weights: font.weights }, example: ex, kind: "binding", confidence: "high" });
  if (k.voice.length) f.push({ dimension: "voice", subject: "voice:kit", statement: "Ton: " + k.voice.join(", "), basis: "stated", by: "document", example: ex, kind: "tendency" });
  if (k.essence.trim()) f.push({ dimension: "philosophy", statement: k.essence.trim().slice(0, 1200), basis: "stated", by: "document", example: ex });
  if (k.imageStyle) f.push({ dimension: "imagery", statement: k.imageStyle.slice(0, 1200), basis: "stated", by: "document", example: ex, kind: "tendency" });
  for (const u of k.directionProfile?.colors ?? []) for (const use of u.uses) {
    const hex = k.colors[u.color];
    if (hex) f.push({ dimension: "color", subject: "color:" + hex.toLowerCase(), role: use.as, statement: u.name + " als " + use.as, basis: "stated", by: "document", value: { hex }, example: ex, kind: weightKind(use.weight), ...(u.context ? { context: { note: u.context } } : {}) });
  }
  const references: Draft["references"] = k.examples.filter(x => x.focus?.length).map(x => ({ id: slug("ref-" + k.id + "-" + x.id, 60), locator: x.title, functions: x.focus!.map(a => ({ color: "color-use", tone: "voice", product: "product-staging", mood: "mood" } as Record<string, string>)[a] ?? a),
    notFor: [], scopeIds: [], medium: x.format, quality: "exemplary" as const, why: x.why.slice(0, 600), by: "langvas" as const }));
  return { source, findings: f, references };
}

/** Parts measured elsewhere (Figma client, HTTP), in the shape of inspect_brand_sources. */
export const partInput = z.strictObject({
  source: z.string().trim().min(1).max(1024),
  kind: sourceKind.default("other"),
  locator: z.string().trim().min(1).max(256),
  path: z.array(z.string().max(512)).max(24).default([]),
  text: z.string().max(8000).default(""),
  visual: visualInput.optional(),
  date: z.string().regex(/^\d{4}(-\d{2}(-\d{2})?)?$/).optional(),
  status: sourceStatus.optional().describe("Nur bei ausdrücklicher Angabe. Sonst aus Namen geschätzt."),
  scopeId: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,62}$/).optional(),
});

export function partsDrafts(parts: z.infer<typeof partInput>[]): Draft[] {
  const bySource = new Map<string, Draft>();
  for (const p of parts) {
    const { bucket } = classify(p.path);
    // Parts of one file with different status (e.g. an archive page in Figma) become separate sources.
    const key = p.source + "|" + bucket + "|" + (p.kind === "figma" ? p.path.slice(0, 2).join("/") : "");
    let d = bySource.get(key);
    if (!d) {
      const title = p.kind === "figma" ? [p.source.split("/").pop(), ...p.path.slice(0, 2)].filter(Boolean).join(" / ") : p.source.split(/[\\/]/).pop() ?? p.source;
      d = { source: newSource(p.kind, title, key.replace(/\|+$/, ""), p.path, { parts: 0, support: "partial" }), findings: [] };
      if (p.status) { d.source.status = p.status; d.source.statusBasis = "person"; }
      if (p.date) { d.source.date = p.date; d.source.dateBasis = "metadata"; }
      if (p.scopeId) d.source.scopeIds = [p.scopeId];
      bySource.set(key, d);
    }
    d.source.parts++;
    const example = p.visual?.fingerprint ? "fp:" + p.visual.fingerprint.slice(0, 16) : p.visual?.originId ? "tpl:" + p.source + "#" + p.visual.originId : d.source.id + "#" + p.locator;
    if (p.visual) d.findings.push(...visualFindings(p.visual, example, p.locator));
    if (p.text) for (const m of colorMentions(p.text)) if (m.hex) d.findings.push({ dimension: "color", subject: "color:" + m.hex.toLowerCase(), statement: "Im Text genannt: " + m.context,
      basis: "stated", by: "document", value: { hex: m.hex, ...(m.cmyk ? { cmyk: m.cmyk } : {}) }, example, locator: p.locator, quote: m.context, confidence: "low" });
    if (p.text) d.excerpt = ((d.excerpt ?? "") + " " + p.text).trim().slice(0, 1500);
  }
  return [...bySource.values()];
}

/** Walks folders. Hidden entries and links are skipped. */
export async function expand(inputs: string[], limit = 2000) {
  const out: { path: string; rel: string }[] = [];
  const walk = async (path: string, rel: string) => {
    if (out.length >= limit) return;
    const s = await stat(path);
    if (s.isDirectory()) {
      for (const entry of (await readdir(path, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
        if (entry.name.startsWith(".") || entry.isSymbolicLink()) continue;
        await walk(join(path, entry.name), join(rel, entry.name));
      }
    } else if (s.isFile()) out.push({ path, rel });
  };
  for (const i of inputs) await walk(i, basename(i));
  return out;
}

/** Turns drafts into journal events. Near-identical colours share one subject so frequencies add up. */
export function draftsToEvents(state: State, drafts: Draft[], opts: { scopeId?: string; status?: SourceStatus } = {}) {
  const at = new Date().toISOString();
  const events: UnderstandingEvent[] = [];
  const root = [...state.scopes.values()].find(s => !s.parentId);
  const rootId = root?.id ?? state.id;
  if (!state.revision) events.push({ type: "workspace", at, data: { name: state.name } });
  if (!root) events.push({ type: "scope", at, data: { id: rootId, name: state.name, aliases: [], category: "Dachmarke", inherits: {}, active: true } });
  if (opts.scopeId && opts.scopeId !== rootId && !state.scopes.has(opts.scopeId)) throw new DirectionError("Unbekannter Scope „" + opts.scopeId + "“. Erst anlegen.");

  // Scopes from imported brand models come first so sources can point to them.
  const known = new Set(state.scopes.keys());
  for (const d of drafts) for (const s of d.scopes ?? []) if (!known.has(s.id)) {
    known.add(s.id);
    events.push({ type: "scope", at, data: { ...s, parentId: opts.scopeId ?? rootId } });
  }

  const canon: string[] = [...state.insights.values()].flatMap(i => i.value?.hex ? [i.value.hex.toUpperCase()] : []);
  const canonical = (hex: string) => {
    const h = hex.toUpperCase();
    const near = canon.find(c => c === h || deltaE(c, h) < 4);
    if (near) return near;
    canon.push(h);
    return h;
  };
  let router: ReturnType<typeof scopeIdentities> | undefined;
  try { router = state.scopes.size ? scopeIdentities(state) : undefined; } catch { router = undefined; }

  const summary: { id: string; title: string; kind: string; status: string; statusBasis: string; scopeIds: string[]; support: string; date?: string; parts: number; findings: number; note?: string; excerpt?: string }[] = [];
  for (const d of drafts) {
    const src = { ...d.source };
    if (opts.status) { src.status = opts.status; src.statusBasis = "person"; }
    if (!src.scopeIds.length) {
      if (opts.scopeId) src.scopeIds = [opts.scopeId];
      else if (router) {
        const route = router.resolve([src.title, src.locator].join(" "));
        if (route.productIds.length === 1 && route.productIds[0] !== rootId) src.scopeIds = [route.productIds[0]];
      }
    }
    const existing = state.sources.get(src.id);
    if (existing) { // Keep a person's decisions on re-import.
      if (existing.statusBasis === "person") { src.status = existing.status; src.statusBasis = "person"; }
      if (existing.scopeIds.length) src.scopeIds = existing.scopeIds;
    }
    events.push({ type: "source", at, data: src });

    // One insight per subject, role and basis, with all examples as evidence.
    const groups = new Map<string, Finding[]>();
    for (const f of d.findings) {
      if (f.value?.hex) {
        const h = canonical(f.value.hex);
        f.value = { ...f.value, hex: h };
        if (f.subject?.startsWith("color:")) f.subject = "color:" + h.toLowerCase();
      }
      const k = JSON.stringify([f.scopeId, f.dimension, f.subject ?? f.statement, f.role, f.basis, f.kind, f.context]);
      (groups.get(k) ?? groups.set(k, []).get(k)!).push(f);
    }
    for (const list of groups.values()) {
      const f = list[0];
      const areas = list.flatMap(x => x.value?.area !== undefined ? [x.value.area] : []);
      const value = f.value ? { ...f.value, ...(areas.length ? { area: Math.round(areas.reduce((a, b) => a + b, 0) / areas.length * 1000) / 1000 } : {}) } : undefined;
      if (value && value.area === undefined) delete value.area;
      const data = {
        scopeIds: [f.scopeId ?? src.scopeIds[0] ?? rootId], dimension: f.dimension, ...(f.subject ? { subject: f.subject } : {}), ...(f.role ? { role: f.role } : {}),
        statement: f.statement.slice(0, 1200), ...(f.why ? { why: f.why.slice(0, 800) } : {}), ...(f.kind ? { kind: f.kind } : {}), basis: f.basis, by: f.by,
        ...(f.context ? { context: f.context } : {}), ...(value ? { value } : {}), ...(f.significance ? { significance: f.significance } : {}), ...(f.options ? { options: f.options } : {}),
        confidence: f.confidence ?? (f.basis === "observed" ? "high" : "medium"),
        evidence: [...new Map(list.map(x => [x.example, { sourceId: src.id, ...(x.locator ? { locator: x.locator.slice(0, 256) } : {}), example: x.example.slice(0, 160), ...(x.quote ? { quote: x.quote.slice(0, 600) } : {}) }])).values()].slice(0, 40),
      } satisfies Omit<InsightData, "id">;
      events.push({ type: "insight", at, data: { ...data, id: contentId("i", data) } as InsightData & { id: string } });
    }
    for (const r of d.references ?? []) {
      const data = { ...r, sourceId: src.id, scopeIds: r.scopeIds.length ? r.scopeIds : [src.scopeIds[0] ?? rootId] };
      events.push({ type: "reference", at, data: { ...data, id: r.id ?? contentId("r", data) } });
    }
    summary.push({ id: src.id, title: src.title, kind: src.kind, status: src.status, statusBasis: src.statusBasis, scopeIds: src.scopeIds, support: src.support,
      ...(src.date ? { date: src.date } : {}), parts: src.parts, findings: d.findings.length, ...(src.readNote ? { note: src.readNote } : {}), ...(d.excerpt ? { excerpt: d.excerpt.slice(0, 600) } : {}) });
  }
  return { events, summary };
}

/** Local import of files, folders and URLs. */
export async function ingestLocal(u: Understanding, workspace: string, inputs: string[], opts: { scopeId?: string; status?: SourceStatus; name?: string } = {}) {
  if (!u.files) throw new DirectionError("Dieser Zugang liest keine lokalen Dateien. Messwerte als parts übergeben.");
  const state = await u.load(workspace);
  if (opts.name && !state.revision) state.name = opts.name;
  const files = join(u.files.home, "understanding", workspace + ".files");
  const drafts: Draft[] = [];
  const failed: { input: string; reason: string }[] = [];
  const texts = new Map<string, string>();
  for (const input of inputs) {
    if (/^https?:\/\//i.test(input)) {
      try { drafts.push(...await urlDrafts(input)); } catch (e) { failed.push({ input, reason: e instanceof Error ? e.message.slice(0, 200) : "Nicht lesbar" }); }
      continue;
    }
    let list: { path: string; rel: string }[];
    try { list = await expand([input]); } catch { failed.push({ input, reason: "Pfad nicht gefunden oder nicht lesbar." }); continue; }
    for (const f of list) {
      try {
        const d = await readLocalFile(f.path, files, f.rel);
        drafts.push(d);
        if (d.text) texts.set(d.source.id, d.text);
      } catch (e) { failed.push({ input: f.rel, reason: e instanceof Error ? e.message.slice(0, 200) : "Nicht lesbar" }); }
    }
  }
  for (const [id, text] of texts) { await mkdir(join(files, id), { recursive: true }); await writeFile(join(files, id, "text.txt"), text); }
  const { events, summary } = draftsToEvents(state, drafts, opts);
  const written = await u.write(workspace, events);
  return { ...written, sources: summary, failed };
}

async function urlDrafts(url: string): Promise<Draft[]> {
  const { figmaLink } = await import("@/mcp/figma");
  if (figmaLink.safeParse(url).success) {
    const { readParts } = await import("@/mcp/intake");
    const parts = await readParts(url);
    return partsDrafts(parts.map(p => partInput.parse({ ...p, kind: "figma", text: p.text ?? "" })));
  }
  const { measureSite } = await import("@/design-system/extract/measure");
  const { aggregate } = await import("@/design-system/extract/aggregate");
  const { createMemoryStore } = await import("@/storage/store");
  const m = await measureSite(url, createMemoryStore(), "understanding");
  const b = aggregate(m);
  const source = newSource("website", m.title || url, new URL(m.finalUrl).origin + new URL(m.finalUrl).pathname, [m.title], { status: "current", statusBasis: "default", support: "partial" });
  const ex = source.id + "#start";
  const findings: Finding[] = [];
  for (const c of b.colors) {
    const roles: [number, string][] = [[c.buttons, "Handlungsaufforderung"], [c.headings, "Titelfarbe"], [c.text, "Text"], [c.surface, "Grundfläche"]];
    for (const [share, role] of roles) if (share >= 0.15) findings.push({ dimension: "color", subject: "color:" + c.hex.toLowerCase(), role, statement: c.hex.toUpperCase() + " als " + role + " auf der Website",
      basis: "observed", by: "langvas", value: { hex: c.hex.toUpperCase(), area: Math.round(c.surface * 1000) / 1000 }, example: ex, locator: "Startseite" });
  }
  for (const font of b.fonts) findings.push({ dimension: "typography", subject: "font:" + normalize(font.family), role: font.role === "Überschriften" ? "Titel" : font.role === "Fließtext" ? "Text" : font.role,
    statement: font.family + " für " + font.role, basis: "observed", by: "langvas", value: { family: font.family, weights: font.weights.slice(0, 12) }, example: ex, locator: "Startseite" });
  return [{ source, findings, excerpt: m.mainText.slice(0, 1500), text: m.mainText }];
}

export async function sourceText(u: Understanding, workspace: string, sourceId: string, max = 20000) {
  if (!u.files) return null;
  return readFile(join(u.files.home, "understanding", workspace + ".files", sourceId, "text.txt"), "utf8").then(t => t.slice(0, max)).catch(() => null);
}
