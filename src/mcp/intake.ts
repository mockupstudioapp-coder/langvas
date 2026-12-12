import { figmaVisuals, headingVisual, pageVisual, rasterVisual, studyVisual } from "./visual-measure";
import { studyInput } from "@/headless/synthesis";
import { inspectSources } from "@/headless/sources";
import { basename } from "node:path";
import { readFile, stat } from "node:fs/promises";
import type { z } from "zod";
import { getDocumentProxy } from "unpdf";
import { measureSite } from "@/design-system/extract/measure";
import { createMemoryStore } from "@/storage/store";
import { intakeInput } from "@/headless/identity";
import { DirectionError } from "@/headless/memory";
import { figmaLink, readFigmaIndex } from "./figma";

type Part = z.input<typeof intakeInput>["parts"][number];

// Only a user-invoked local command may open paths or arbitrary site URLs.
export async function documentParts(source: string, bytes: Uint8Array): Promise<Part[]> {
  const kind = /\.ai$/i.test(source) ? "illustrator" : "pdf";
  const path = [basename(source).slice(0,512)];
  if (kind === "illustrator" && !Buffer.from(bytes.subarray(0, 5)).equals(Buffer.from("%PDF-"))) {
    return [{ source, kind, path, locator: "Datei", needsPreview: true }];
  }
  const doc = await getDocumentProxy(new Uint8Array(bytes));
  try {
    if (doc.numPages > 2000) throw new DirectionError("Dokument mit mehr als 2000 Seiten aufteilen.");
    const parts: Part[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const raw = content.items.flatMap(item => "str" in item ? [item.str] : []).join(" ").replace(/\s+/gu, " ").trim();
      const text = raw.slice(0,4000);
      const visual = await pageVisual(bytes,n);
      parts.push({ source, kind, path, visual, locator: "PDF-Seite " + n, text, needsPreview: !text || raw.length > text.length });
      page.cleanup();
    }
    return parts;
  } finally { await doc.cleanup(); }
}

export async function readParts(input: string): Promise<Part[]> {
  if (figmaLink.safeParse(input).success) {
    const token = process.env.LANGVAS_FIGMA_TOKEN?.trim();
    if (!token) throw new DirectionError("Figma-Zugang fehlt. Alternativ Frames über den verbundenen Figma-Client lesen.");
    const index = await readFigmaIndex(input, token);
    const ids = index.pages.flatMap(p => p.frames.filter(f =>
      !["legacy","draft","conflict","external"].includes(f.bucket)).map(f => f.id));
    const visuals = await figmaVisuals(index.file.key,ids,token);
    return index.pages.flatMap<Part>(p => {
      if (!("section" in p)) return [];
      const path = [p.section ?? "", p.name].filter(Boolean);
      const source = "figma/" + index.file.key;
      if (!p.frames.length) return [{ source, kind: "figma" as const, path, locator: p.id, needsPreview: true }];
      return p.frames.map(f => ({ source, kind: "figma" as const, locator: f.id,
        path: [...path,...f.sections,f.name], visual:visuals.get(f.id), needsPreview: !visuals.has(f.id) }));
    });
  }
  if (/^https?:\/\//i.test(input)) {
    const site = await measureSite(input, createMemoryStore(), "preview");
    const path = [site.title.slice(0,512)];
    const source = new URL(site.finalUrl);
    const url = source.origin + source.pathname;
    const heads = site.raw.heads;
    if (!heads.length) return [{ source: url, kind: "website", locator: "Seite", path,
      text: site.mainText.slice(0,4000), needsPreview: true }];
    return heads.map((h,i) => ({ source: url, kind: "website", locator: h.tag + "-" + (i+1),
      visual: headingVisual(h), path: [...path, h.text.slice(0,512)], text: h.text.slice(0,4000) }));
  }
  if (!/\.(pdf|ai|png|jpe?g|webp|json)$/i.test(input)) throw new DirectionError("PDF, AI, Bild, Figma-Studie oder URL erwartet.");
  const meta = await stat(input);
  if (!meta.isFile() || meta.size > 64 * 1024 * 1024) throw new DirectionError("Lokale Dateien bis 64 MiB einlesen.");
  const bytes = await readFile(input);
  if (/\.json$/i.test(input)) {
    const study = studyInput.parse(JSON.parse(bytes.toString("utf8")));
    const hashes = new Map(study.pages.flatMap(p => p.frames.map(f => [f.id,f.fingerprint] as const)));
    return inspectSources(study).pages.flatMap<Part>(p => {
      if (!("section" in p)) return [];
      return p.frames.map(f => {
        const visual = studyVisual(study,f.id,hashes.get(f.id));
        return { source: study.fileKey ? "figma/"+study.fileKey : input, kind:"figma", locator:f.id,
          path:[p.section ?? "",p.name,...f.sections,f.name].filter(Boolean), visual, needsPreview:!visual };
      });
    });
  }
  if (/\.(png|jpe?g|webp)$/i.test(input)) {
    return [{ source:input, path:[basename(input).slice(0,512)], kind:"image", locator:"Bild",
      visual:await rasterVisual(bytes), needsPreview:true }];
  }
  return documentParts(input,bytes);
}
