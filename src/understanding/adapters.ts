import { inflateRawSync, inflateSync } from "node:zlib";

/**
 * Small, dependency-free readers for brand material Langvas can parse itself.
 * Every reader returns measured facts only; interpretation stays with the agent.
 */

// ---------- ZIP (PPTX, IDML, DOCX, Figma tokens exports) ----------

/** Reads entries of a ZIP archive. Stored and deflated entries only, which covers Office and IDML. */
export function readZip(buf: Buffer, wanted: (name: string) => boolean, maxBytes = 32 * 1024 * 1024): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("Keine ZIP-Datei");
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  let total = 0;
  for (let n = 0; n < count && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const size = buf.readUInt32LE(p + 20);
    const rawSize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString("utf8");
    p += 46 + nameLen + extraLen + commentLen;
    if (!wanted(name) || name.includes("..")) continue;
    total += rawSize;
    if (total > maxBytes) throw new Error("ZIP-Inhalt zu groß");
    const lNameLen = buf.readUInt16LE(local + 26), lExtraLen = buf.readUInt16LE(local + 28);
    const start = local + 30 + lNameLen + lExtraLen;
    const data = buf.subarray(start, start + size);
    if (method === 0) out.set(name, Buffer.from(data));
    else if (method === 8) out.set(name, inflateRawSync(data, { maxOutputLength: Math.max(rawSize, 1) }));
  }
  return out;
}

// ---------- Fonts (TTF, OTF, WOFF) ----------

export interface FontInfo { family: string; style: string; weight?: number; fullName?: string; license?: string }

function sfntTables(buf: Buffer) {
  const sig = buf.readUInt32BE(0);
  const tables = new Map<string, Buffer>();
  if (sig === 0x774f4646) { // WOFF 1
    const num = buf.readUInt16BE(12);
    for (let i = 0; i < num; i++) {
      const o = 44 + i * 20;
      const tag = buf.toString("latin1", o, o + 4);
      const off = buf.readUInt32BE(o + 4), comp = buf.readUInt32BE(o + 8), orig = buf.readUInt32BE(o + 12);
      const raw = buf.subarray(off, off + comp);
      tables.set(tag, comp < orig ? inflateSync(raw) : Buffer.from(raw));
    }
    return tables;
  }
  if (sig !== 0x00010000 && sig !== 0x4f54544f && sig !== 0x74727565) throw new Error("Unbekanntes Schriftformat");
  const num = buf.readUInt16BE(4);
  for (let i = 0; i < num; i++) {
    const o = 12 + i * 16;
    const tag = buf.toString("latin1", o, o + 4);
    const off = buf.readUInt32BE(o + 8), len = buf.readUInt32BE(o + 12);
    tables.set(tag, buf.subarray(off, off + len));
  }
  return tables;
}

export function readFont(buf: Buffer): FontInfo {
  const tables = sfntTables(buf);
  const name = tables.get("name");
  if (!name) throw new Error("Schrift ohne Namenstabelle");
  const count = name.readUInt16BE(2), strings = name.readUInt16BE(4);
  const names = new Map<number, string>();
  for (let i = 0; i < count; i++) {
    const o = 6 + i * 12;
    const platform = name.readUInt16BE(o), lang = name.readUInt16BE(o + 4), id = name.readUInt16BE(o + 6);
    const len = name.readUInt16BE(o + 8), off = name.readUInt16BE(o + 10);
    const raw = name.subarray(strings + off, strings + off + len);
    let value: string;
    if (platform === 3 || platform === 0) {
      const swapped = Buffer.alloc(raw.length);
      for (let j = 0; j + 1 < raw.length; j += 2) { swapped[j] = raw[j + 1]; swapped[j + 1] = raw[j]; }
      value = swapped.toString("utf16le");
    } else value = raw.toString("latin1");
    // Prefer English Windows names, but take anything if that is all there is.
    if (!names.has(id) || (platform === 3 && lang === 0x409)) names.set(id, value.replace(/\0/g, "").trim());
  }
  const os2 = tables.get("OS/2");
  const weight = os2 && os2.length >= 6 ? os2.readUInt16BE(4) : undefined;
  return {
    family: names.get(16) || names.get(1) || "Unbekannt", style: names.get(17) || names.get(2) || "Regular",
    weight: weight && weight >= 1 && weight <= 1000 ? weight : undefined, fullName: names.get(4), license: names.get(13)?.slice(0, 300),
  };
}

// ---------- Colors in text, SVG, XML ----------

const HEX = /#([0-9a-f]{6}|[0-9a-f]{3})\b/gi;
export function hexes(text: string): string[] {
  return [...text.matchAll(HEX)].map(m => {
    const h = m[1].length === 3 ? m[1].split("").map(c => c + c).join("") : m[1];
    return "#" + h.toUpperCase();
  });
}

/** Fill and stroke colours of an SVG with a rough area weight (count of shapes). */
export function svgColors(svg: string) {
  const counts = new Map<string, number>();
  const re = /(?:fill|stroke|stop-color)\s*[:=]\s*["']?\s*(#[0-9a-f]{3,6}|rgb\([^)]*\))/gi;
  for (const m of svg.matchAll(re)) {
    let hex = m[1];
    if (hex.startsWith("rgb")) {
      const n = hex.match(/\d+/g)?.map(Number) ?? [];
      if (n.length < 3) continue;
      hex = "#" + n.slice(0, 3).map(v => Math.min(255, v).toString(16).padStart(2, "0")).join("");
    }
    const [h] = hexes(hex);
    if (h) counts.set(h, (counts.get(h) ?? 0) + 1);
  }
  const fonts = [...new Set([...svg.matchAll(/font-family\s*[:=]\s*["']*\s*([^;"'>]+)/gi)].map(m => m[1].split(",")[0].trim().replace(/['"]/g, "")))];
  return { colors: [...counts].sort((a, b) => b[1] - a[1]).map(([hex, n]) => ({ hex, n })), fonts };
}

/** Mentions in guideline text: hex, CMYK, Pantone, near a name. */
export function colorMentions(text: string) {
  const out: { hex?: string; cmyk?: [number, number, number, number]; pantone?: string; context: string }[] = [];
  const lines = text.split(/\n|(?<=\.)\s+/).map(l => l.trim()).filter(Boolean);
  for (const line of lines) {
    const hs = hexes(line);
    const cmyk = line.match(/c\s*[:=]?\s*(\d{1,3})\s*[,/ ]\s*m\s*[:=]?\s*(\d{1,3})\s*[,/ ]\s*y\s*[:=]?\s*(\d{1,3})\s*[,/ ]\s*k\s*[:=]?\s*(\d{1,3})/i)
      ?? line.match(/cmyk\s*[:(]?\s*(\d{1,3})\s*[,/ ]\s*(\d{1,3})\s*[,/ ]\s*(\d{1,3})\s*[,/ ]\s*(\d{1,3})/i);
    const pantone = line.match(/\b(?:pantone|pms)\s+([0-9a-z -]{2,20}?)(?=[,.;)]|$| c\b| u\b)/i)?.[1]?.trim();
    if (!hs.length && !cmyk && !pantone) continue;
    for (const hex of hs.length ? hs : [undefined]) out.push({
      hex, ...(cmyk ? { cmyk: cmyk.slice(1, 5).map(Number) as [number, number, number, number] } : {}),
      ...(pantone ? { pantone: "Pantone " + pantone } : {}), context: line.slice(0, 240),
    });
  }
  return out;
}

// ---------- Design tokens (W3C, Style Dictionary, Figma variables, flat maps) ----------

export interface Token { path: string; type: "color" | "font" | "other"; value: string; description?: string }

export function readTokens(json: unknown): Token[] {
  const out: Token[] = [];
  const walk = (node: unknown, path: string[], inheritedType?: string) => {
    if (!node || typeof node !== "object" || out.length > 2000) return;
    const o = node as Record<string, unknown>;
    const type = (o.$type ?? o.type ?? inheritedType) as string | undefined;
    const raw = o.$value ?? o.value;
    if (raw !== undefined && (typeof raw === "string" || typeof raw === "number" || Array.isArray(raw))) {
      const value = Array.isArray(raw) ? String(raw[0]) : String(raw);
      const isColor = /colou?r/i.test(type ?? "") || /^#[0-9a-f]{3,8}$/i.test(value);
      const isFont = /font ?family|fontfamily/i.test(type ?? "") || /font.?family/i.test(path.join("."));
      out.push({ path: path.join("."), type: isColor ? "color" : isFont ? "font" : "other", value: value.slice(0, 200),
        description: typeof (o.$description ?? o.description) === "string" ? String(o.$description ?? o.description).slice(0, 300) : undefined });
      return;
    }
    for (const [k, v] of Object.entries(o)) {
      if (k.startsWith("$")) continue;
      if (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v)) { out.push({ path: [...path, k].join("."), type: "color", value: v }); continue; }
      walk(v, [...path, k], type);
    }
  };
  walk(json, []);
  return out;
}

// ---------- PPTX and IDML ----------

const attrs = (xml: string, tag: string, attr: string) =>
  [...xml.matchAll(new RegExp("<" + tag + "\\b[^>]*\\b" + attr + "=\"([^\"]+)\"", "g"))].map(m => m[1]);

export function readPptx(buf: Buffer) {
  const files = readZip(buf, n => /^ppt\/(theme\/theme\d+\.xml|slides\/slide\d+\.xml)$/.test(n));
  const colors = new Map<string, string[]>();
  const fonts = new Set<string>();
  for (const [name, data] of files) {
    if (!name.includes("theme")) continue;
    const xml = data.toString("utf8");
    const scheme = xml.match(/<a:clrScheme[\s\S]*?<\/a:clrScheme>/)?.[0] ?? "";
    for (const m of scheme.matchAll(/<a:(dk1|lt1|dk2|lt2|accent\d|hlink|folHlink)>[\s\S]*?(?:srgbClr val="([0-9A-Fa-f]{6})"|lastClr="([0-9A-Fa-f]{6})")/g)) {
      const hex = "#" + (m[2] ?? m[3]).toUpperCase();
      colors.set(hex, [...(colors.get(hex) ?? []), m[1]]);
    }
    for (const f of [...attrs(xml.match(/<a:majorFont>[\s\S]*?<\/a:majorFont>/)?.[0] ?? "", "a:latin", "typeface"),
      ...attrs(xml.match(/<a:minorFont>[\s\S]*?<\/a:minorFont>/)?.[0] ?? "", "a:latin", "typeface")]) if (f) fonts.add(f);
  }
  const slides = [...files].filter(([n]) => n.includes("slides/")).sort(([a], [b]) => parseInt(a.match(/\d+/)![0]) - parseInt(b.match(/\d+/)![0]))
    .map(([n, d]) => {
      const xml = d.toString("utf8");
      const text = [...xml.matchAll(/<a:t>([^<]*)<\/a:t>/g)].map(m => m[1]).join(" ").replace(/\s+/g, " ").trim();
      for (const f of attrs(xml, "a:latin", "typeface")) if (!f.startsWith("+")) fonts.add(f);
      const used = attrs(xml, "a:srgbClr", "val").map(v => "#" + v.toUpperCase());
      return { locator: "Folie " + n.match(/slide(\d+)/)![1], text: decodeXml(text).slice(0, 4000), colors: used };
    });
  return { theme: [...colors].map(([hex, roles]) => ({ hex, roles })), fonts: [...fonts], slides };
}

export function readIdml(buf: Buffer) {
  const files = readZip(buf, n => n === "Resources/Graphic.xml" || n === "Resources/Fonts.xml" || /^Stories\/Story_.*\.xml$/.test(n));
  const graphic = files.get("Resources/Graphic.xml")?.toString("utf8") ?? "";
  const swatches: { name: string; space: string; values: number[]; hex?: string; cmyk?: [number, number, number, number] }[] = [];
  for (const m of graphic.matchAll(/<Color\b([^>]*)>/g)) {
    const a = m[1];
    const name = a.match(/\bName="([^"]+)"/)?.[1] ?? "";
    const space = a.match(/\bSpace="([^"]+)"/)?.[1] ?? "";
    const values = (a.match(/\bColorValue="([^"]+)"/)?.[1] ?? "").split(/\s+/).map(Number).filter(n => !Number.isNaN(n));
    if (!name || /^(Registration|Paper|Black|None)$/.test(name) || name.startsWith("Color/u")) continue;
    const swatch: (typeof swatches)[number] = { name: decodeXml(name.replace(/^Color\//, "")), space, values };
    if (space === "RGB" && values.length === 3) swatch.hex = "#" + values.map(v => Math.round(v).toString(16).padStart(2, "0")).join("").toUpperCase();
    if (space === "CMYK" && values.length === 4) {
      swatch.cmyk = values.map(v => Math.round(v)) as [number, number, number, number];
      const [c, mm, y, k] = values.map(v => v / 100);
      swatch.hex = "#" + [c, mm, y].map(v => Math.round(255 * (1 - v) * (1 - k)).toString(16).padStart(2, "0")).join("").toUpperCase();
    }
    swatches.push(swatch);
  }
  const fontsXml = files.get("Resources/Fonts.xml")?.toString("utf8") ?? "";
  const fonts = [...new Set(attrs(fontsXml, "FontFamily", "Name").map(decodeXml))];
  const text = [...files].filter(([n]) => n.startsWith("Stories/")).map(([, d]) =>
    [...d.toString("utf8").matchAll(/<Content>([^<]*)<\/Content>/g)].map(m => m[1]).join(" ")).join("\n").replace(/[ \t]+/g, " ").trim();
  return { swatches, fonts, text: decodeXml(text).slice(0, 8000) };
}

const decodeXml = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&amp;/g, "&");

// ---------- Raster palette with area shares ----------

export function paletteFromPixels(pixels: Buffer, channels = 3, min = 0.004) {
  const bins = new Map<number, number[]>();
  const total = pixels.length / channels;
  for (let i = 0; i < pixels.length; i += channels) {
    const r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
    const bin = (r >> 4) * 256 + (g >> 4) * 16 + (b >> 4);
    const s = bins.get(bin) ?? [0, 0, 0, 0];
    s[0] += r; s[1] += g; s[2] += b; s[3]++;
    bins.set(bin, s);
  }
  return [...bins.values()].filter(b => b[3] / total >= min).sort((a, b) => b[3] - a[3]).slice(0, 10).map(b => ({
    hex: "#" + b.slice(0, 3).map(n => Math.round(n / b[3]).toString(16).padStart(2, "0")).join("").toUpperCase(),
    area: Math.round((b[3] / total) * 1000) / 1000,
  }));
}
