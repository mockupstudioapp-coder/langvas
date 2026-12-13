/**
 * What Langvas can actually read, what the connected agent has to read, and what needs
 * an external conversion first. This table is the honest contract: the onboarding never
 * claims to have looked at a format that is listed as "convert" or "unsupported".
 */
export type Support = "langvas" | "agent" | "convert" | "unsupported";
export interface FormatInfo { support: Support; reads: string; convert?: string; note?: string }

const table: Record<string, FormatInfo> = {
  pdf: { support: "langvas", reads: "Text je Seite, Seitenbild (mit Poppler), Farben und Helligkeitsraster je Seite über das lokale Kommando brand:onboard." },
  ai: { support: "langvas", reads: "Wie PDF, wenn die Datei mit PDF-Kompatibilität gespeichert wurde.", convert: "Sonst in Illustrator als PDF speichern.", note: "Native Ebenen werden nicht gelesen." },
  png: { support: "langvas", reads: "Palette, Helligkeitsraster und Fingerabdruck für Dubletten. Inhalt und Stil beschreibt der Agent." },
  jpg: { support: "langvas", reads: "Wie PNG." },
  jpeg: { support: "langvas", reads: "Wie PNG." },
  webp: { support: "langvas", reads: "Wie PNG." },
  figma: { support: "agent", reads: "Seiten, Abschnitte, Frames, Styles und Komponenten über den verbundenen Figma-Client. Mit LANGVAS_FIGMA_TOKEN liest brand:onboard auch selbst.", note: "Versionsverlauf nur, wenn der Agent ihn mitliefert. Datumsangaben sonst weglassen." },
  website: { support: "agent", reads: "Abschnitte, Farben und Überschriften über einen Browser des Agenten. brand:onboard misst lokal die Startseite." },
  svg: { support: "agent", reads: "Farben und Formen liest der Agent aus dem Quelltext.", note: "In Pfade umgewandelte Schrift ist nicht als Schrift erkennbar." },
  docx: { support: "agent", reads: "Text und Aussagen des Leitfadens. Zitate als stated übergeben." },
  pptx: { support: "agent", reads: "Folien als Bilder oder Text über den Agenten.", convert: "Alternativ als PDF exportieren." },
  md: { support: "agent", reads: "Text und Aussagen." },
  txt: { support: "agent", reads: "Text und Aussagen." },
  json: { support: "agent", reads: "Design Tokens oder Figma-Studien als strukturierte Werte." },
  ttf: { support: "langvas", reads: "Familie, Schnitte und Lizenzfelder über check_brand_fonts.", note: "Schriftdateien selbst werden nicht in die Akte kopiert." },
  otf: { support: "langvas", reads: "Wie TTF." },
  woff: { support: "langvas", reads: "Wie TTF." },
  woff2: { support: "agent", reads: "Nur Name aus Dateiname oder Metadaten des Agenten.", convert: "Für eine Prüfung die TTF- oder OTF-Datei verwenden." },
  indd: { support: "convert", reads: "Nichts. Proprietäres Format.", convert: "Als PDF (Druck) oder IDML exportieren." },
  idml: { support: "agent", reads: "Farbfelder, Schriften und Text liest der Agent aus dem XML.", convert: "Alternativ als PDF exportieren." },
  key: { support: "convert", reads: "Nichts.", convert: "In Keynote als PDF oder Bilder exportieren." },
  sketch: { support: "convert", reads: "Nichts.", convert: "Zeichenflächen als PDF oder PNG exportieren." },
  psd: { support: "convert", reads: "Nichts.", convert: "Als PNG oder PDF exportieren. Ebenen gehen dabei verloren." },
  eps: { support: "convert", reads: "Nichts.", convert: "Als PDF speichern." },
  tif: { support: "convert", reads: "Nichts.", convert: "Als PNG oder JPEG exportieren." },
  tiff: { support: "convert", reads: "Nichts.", convert: "Als PNG oder JPEG exportieren." },
  heic: { support: "convert", reads: "Nichts.", convert: "Als JPEG exportieren." },
  mp4: { support: "convert", reads: "Nur Metadaten.", convert: "Prägende Standbilder als PNG übergeben." },
  mov: { support: "convert", reads: "Nur Metadaten.", convert: "Prägende Standbilder als PNG übergeben." },
  zip: { support: "convert", reads: "Nichts.", convert: "Entpacken und die Dateien einzeln übergeben." },
};

const mime: Record<string, string> = {
  "application/pdf": "pdf", "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/svg+xml": "svg",
  "text/html": "website", "text/markdown": "md", "text/plain": "txt", "application/json": "json", "video/mp4": "mp4",
};

/** By declared format, file extension of the locator, then source kind. Unknown stays unknown. */
export function formatOf(source: { kind: string; format?: string; locator?: string }): { format: string; info: FormatInfo } {
  const declared = source.format && (mime[source.format] ?? source.format.replace(/^\./, ""));
  const ext = source.locator && !/^https?:\/\//i.test(source.locator) ? /\.([a-z0-9]{1,8})$/i.exec(source.locator)?.[1]?.toLowerCase() : undefined;
  const byKind = source.kind === "figma" ? "figma" : source.kind === "website" ? "website" : undefined;
  const format = declared ?? ext ?? byKind ?? "unknown";
  return { format, info: table[format] ?? { support: "unsupported", reads: "Nichts. Format unbekannt.", convert: "Als PDF, PNG oder Text exportieren und erneut übergeben." } };
}

export const formatTable = () => Object.entries(table).map(([format, info]) => ({ format, ...info }));
