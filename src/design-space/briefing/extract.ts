import { MAX_DOC_CHARS, MAX_UPLOAD_BYTES } from "./extract-config";
import type { BriefingDocument } from "./sources";

export { ACCEPT, MAX_DOC_CHARS, MAX_UPLOAD_BYTES } from "./extract-config";

/**
 * Text aus einem angehängten Briefing-Dokument: Word (.docx), PDF, Text oder Markdown.
 * Nur Text, keine Bilder und kein Layout. Läuft auf dem Server.
 */


export class DocumentError extends Error {}

type Kind = "docx" | "pdf" | "text";

function kindOf(name: string, type: string): Kind | null {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  if (ext === "docx" || type === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") return "docx";
  if (ext === "pdf" || type === "application/pdf") return "pdf";
  if (ext === "txt" || ext === "md" || type.startsWith("text/")) return "text";
  return null;
}

/** Leerzeichen und Leerzeilen aufräumen, Zeilen behalten (für die Quellen-Zitate). */
export function tidy(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[\t ]+/g, " ")
    .split("\n")
    .map((l) => l.replace(/ {2,}/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export async function extractDocument(name: string, type: string, bytes: Uint8Array): Promise<BriefingDocument & { kind: Kind; chars: number }> {
  const kind = kindOf(name, type);
  if (!kind) {
    if (/\.doc$/i.test(name)) throw new DocumentError("Alte Word-Dateien (.doc) gehen nicht. Bitte als .docx oder PDF speichern.");
    throw new DocumentError("Dieses Format geht nicht. Möglich sind Word (.docx), PDF, Text (.txt) und Markdown (.md).");
  }
  if (bytes.byteLength > MAX_UPLOAD_BYTES) throw new DocumentError("Die Datei ist größer als 4 MB.");

  let raw = "";
  try {
    if (kind === "docx") {
      const mammoth = await import("mammoth");
      raw = (await mammoth.extractRawText({ buffer: Buffer.from(bytes) })).value;
    } else if (kind === "pdf") {
      const { extractText, getDocumentProxy } = await import("unpdf");
      const pdf = await getDocumentProxy(new Uint8Array(bytes));
      const { text } = await extractText(pdf, { mergePages: false });
      raw = (Array.isArray(text) ? text : [text]).join("\n\n");
    } else {
      raw = new TextDecoder("utf-8").decode(bytes);
    }
  } catch {
    throw new DocumentError(`„${name}“ ließ sich nicht lesen. Ist die Datei beschädigt oder mit Passwort geschützt?`);
  }

  const text = tidy(raw);
  if (!text) {
    throw new DocumentError(kind === "pdf" ? `In „${name}“ steht kein Text. Ist das PDF ein Scan? Dann bitte den Text ins Briefing kopieren.` : `„${name}“ ist leer.`);
  }
  const truncated = text.length > MAX_DOC_CHARS;
  return { name, kind, text: truncated ? text.slice(0, MAX_DOC_CHARS) : text, truncated, chars: text.length };
}
