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
      parts.push({ source, kind, path, locator: "PDF-Seite " + n, text, needsPreview: !text || raw.length > text.length });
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
    return index.pages.flatMap<Part>(p => {
      if (!("section" in p)) return [];
      const path = [p.section ?? "", p.name].filter(Boolean);
      const source = "figma/" + index.file.key;
      if (!p.frames.length) return [{ source, kind: "figma" as const, path, locator: p.id, needsPreview: true }];
      return p.frames.map(f => ({ source, kind: "figma" as const, locator: f.id,
        path: [...path,...f.sections,f.name], needsPreview: false }));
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
      path: [...path, h.text.slice(0,512)], text: h.text.slice(0,4000) }));
  }
  if (!/\.(pdf|ai)$/i.test(input)) throw new DirectionError("PDF, Illustrator-Datei oder URL erwartet.");
  const meta = await stat(input);
  if (!meta.isFile() || meta.size > 64 * 1024 * 1024) throw new DirectionError("Lokale Dateien bis 64 MiB einlesen.");
  return documentParts(input, await readFile(input));
}
